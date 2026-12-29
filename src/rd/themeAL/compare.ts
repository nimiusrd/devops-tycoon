/** テーマAL: ai-all-in vs always-pacedown のペア優劣。本番マージ禁止の R&D 捨てプロトタイプ。 */

export type ThemeALCondition = 'ai-all-in' | 'always-pacedown' | 'neither';
export type ThemeALDifficulty = 'easy' | 'normal';
export type PairWinner = ThemeALCondition | 'tie';
export type PairReason =
  | 'win_vs_loss'
  | 'win_quarter'
  | 'win_deliv'
  | 'loss_quarter'
  | 'loss_sprints'
  | 'loss_deliv'
  | 'tie';

export interface ThemeALRunResult {
  seed: string;
  difficulty: ThemeALDifficulty;
  condition: ThemeALCondition;
  status: 'won' | 'lost';
  winType: string | null;
  loseReason: string | null;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  incidents: number;
  triggerCount: number;
  aiAllInSprintCount: number;
  pacedownSprintCount: number;
}

export interface ThemeALPairResult {
  seed: string;
  difficulty: ThemeALDifficulty;
  leftCondition: ThemeALCondition;
  rightCondition: ThemeALCondition;
  winner: PairWinner;
  reason: PairReason;
  deliveredDiff: number;
  left: ThemeALRunResult;
  right: ThemeALRunResult;
}

export interface DeliveredTiebreakExclusion {
  excluded: number;
  leftBetter: number;
  rightBetter: number;
  tie: number;
  minority: number;
}

export function formatThemeALRun(run: ThemeALRunResult): string {
  const reason = run.loseReason ?? run.winType ?? '-';
  return `${run.status}/${reason}/${run.quarterNumber}/${run.sprintsPlayed}/${run.totalDelivered}/${run.incidents}/${run.aiAllInSprintCount}/${run.pacedownSprintCount}`;
}

export function compareThemeALPair(
  left: ThemeALRunResult,
  right: ThemeALRunResult,
): ThemeALPairResult {
  const deliveredDiff = left.totalDelivered - right.totalDelivered;
  const base = {
    seed: left.seed,
    difficulty: left.difficulty,
    leftCondition: left.condition,
    rightCondition: right.condition,
    deliveredDiff,
    left,
    right,
  };

  if (left.status !== right.status) {
    return {
      ...base,
      winner: left.status === 'won' ? left.condition : right.condition,
      reason: 'win_vs_loss',
    };
  }

  if (left.status === 'won' && right.status === 'won') {
    if (left.quarterNumber !== right.quarterNumber) {
      return {
        ...base,
        winner: left.quarterNumber < right.quarterNumber ? left.condition : right.condition,
        reason: 'win_quarter',
      };
    }
    if (left.totalDelivered !== right.totalDelivered) {
      return {
        ...base,
        winner: left.totalDelivered > right.totalDelivered ? left.condition : right.condition,
        reason: 'win_deliv',
      };
    }
    return { ...base, winner: 'tie', reason: 'tie' };
  }

  if (left.quarterNumber !== right.quarterNumber) {
    return {
      ...base,
      winner: left.quarterNumber > right.quarterNumber ? left.condition : right.condition,
      reason: 'loss_quarter',
    };
  }
  if (left.sprintsPlayed !== right.sprintsPlayed) {
    return {
      ...base,
      winner: left.sprintsPlayed > right.sprintsPlayed ? left.condition : right.condition,
      reason: 'loss_sprints',
    };
  }
  if (left.totalDelivered !== right.totalDelivered) {
    return {
      ...base,
      winner: left.totalDelivered > right.totalDelivered ? left.condition : right.condition,
      reason: 'loss_deliv',
    };
  }
  return { ...base, winner: 'tie', reason: 'tie' };
}

function isDeliveredTiebreak(reason: PairReason): boolean {
  return reason === 'win_deliv' || reason === 'loss_deliv';
}

/**
 * PREREG ③: totalDelivered タイブレーカーで決着したペアを差の大きさに関係なくすべて除外する。
 * `|差| ≤ 5` の僅差定義は使わない。
 */
export function excludeDeliveredTiebreaks(
  pairs: ThemeALPairResult[],
  left: ThemeALCondition,
  right: ThemeALCondition,
): DeliveredTiebreakExclusion {
  const remaining = pairs.filter((pair) => !isDeliveredTiebreak(pair.reason));
  const leftBetter = remaining.filter((pair) => pair.winner === left).length;
  const rightBetter = remaining.filter((pair) => pair.winner === right).length;
  const tie = remaining.filter((pair) => pair.winner === 'tie').length;
  return {
    excluded: pairs.length - remaining.length,
    leftBetter,
    rightBetter,
    tie,
    minority: Math.min(leftBetter, rightBetter),
  };
}

function factorial(n: number): number {
  let value = 1;
  for (let i = 2; i <= n; i += 1) value *= i;
  return value;
}

function multinomial(n: number, a: number, b: number, t: number): number {
  return factorial(n) / (factorial(a) * factorial(b) * factorial(t));
}

/**
 * 観測比率を使った正確多項分布で P(両側 >= 4)。
 * ペア結果を A 優位 / B 優位 / 同着 の 3 カテゴリとする。
 */
export function probabilityBothSidesAtLeast(
  pairs: ThemeALPairResult[],
  left: ThemeALCondition,
  right: ThemeALCondition,
  threshold = 4,
): number {
  const n = pairs.length;
  if (n === 0) return 0;
  const leftCount = pairs.filter((pair) => pair.winner === left).length;
  const rightCount = pairs.filter((pair) => pair.winner === right).length;
  const tieCount = n - leftCount - rightCount;
  const pLeft = leftCount / n;
  const pRight = rightCount / n;
  const pTie = tieCount / n;
  let probability = 0;
  for (let a = 0; a <= n; a += 1) {
    for (let b = 0; b <= n - a; b += 1) {
      const t = n - a - b;
      if (a < threshold || b < threshold) continue;
      const leftTerm = pLeft === 0 ? (a === 0 ? 1 : 0) : pLeft ** a;
      const rightTerm = pRight === 0 ? (b === 0 ? 1 : 0) : pRight ** b;
      const tieTerm = pTie === 0 ? (t === 0 ? 1 : 0) : pTie ** t;
      probability += multinomial(n, a, b, t) * leftTerm * rightTerm * tieTerm;
    }
  }
  return probability;
}

export function summarizePairs(
  pairs: ThemeALPairResult[],
  left: ThemeALCondition,
  right: ThemeALCondition,
) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const reasons: Record<string, number> = {};
  for (const pair of pairs) {
    reasons[pair.reason] = (reasons[pair.reason] ?? 0) + 1;
  }
  const exclusion = excludeDeliveredTiebreaks(pairs, left, right);
  return {
    leftBetter: count(left),
    rightBetter: count(right),
    tie: count('tie'),
    reasons,
    deliveredTiebreakExcluded: exclusion.excluded,
    afterDeliveredExclusion: {
      leftBetter: exclusion.leftBetter,
      rightBetter: exclusion.rightBetter,
      tie: exclusion.tie,
      minority: exclusion.minority,
    },
    pBothSidesAtLeast4: probabilityBothSidesAtLeast(pairs, left, right, 4),
  };
}

export function loseReasonDistribution(runs: ThemeALRunResult[]): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const run of runs) {
    if (run.status === 'won') continue;
    const reason = run.loseReason ?? 'unknown';
    dist[reason] = (dist[reason] ?? 0) + 1;
  }
  return dist;
}
