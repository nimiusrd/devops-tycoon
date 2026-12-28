/** テーマAC: Theme Z vs Theme T のペア優劣。本番マージ禁止の R&D 捨てプロトタイプ。 */

export type ThemeACCondition = 'always-pacedown' | 'always-temp-reviewer' | 'neither';
export type ThemeACDifficulty = 'easy' | 'normal';
export type PairWinner = ThemeACCondition | 'tie';
export type PairReason = 'winLoss' | 'quarterOrSurvival' | 'delivered' | 'equal';

export interface ThemeACRunResult {
  seed: string;
  difficulty: ThemeACDifficulty;
  condition: ThemeACCondition;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  survivedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  incidents: number;
  loseReason: string | null;
  pacedownCount: number;
  tempCount: number;
  triggerCount: number;
}

export interface ThemeACPairResult {
  seed: string;
  difficulty: ThemeACDifficulty;
  leftCondition: ThemeACCondition;
  rightCondition: ThemeACCondition;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  left: ThemeACRunResult;
  right: ThemeACRunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_AC_CLOSE_DELIVERED = 5;

export function formatThemeACRun(run: ThemeACRunResult): string {
  const outcome = run.outcome === 'win' ? 'won' : 'lost';
  const reason = run.loseReason ?? '-';
  const quarter =
    run.outcome === 'win' ? (run.winQuarter ?? run.survivedQuarter) : run.survivedQuarter;
  return `${outcome}/${reason}/Q${quarter}/${run.survivedSprints}/${run.totalDelivered}/${run.triggerCount}`;
}

export function compareThemeACPair(
  left: ThemeACRunResult,
  right: ThemeACRunResult,
): ThemeACPairResult {
  const deliveredDiff = left.totalDelivered - right.totalDelivered;
  if (left.outcome !== right.outcome) {
    return {
      seed: left.seed,
      difficulty: left.difficulty,
      leftCondition: left.condition,
      rightCondition: right.condition,
      winner: left.outcome === 'win' ? left.condition : right.condition,
      reason: 'winLoss',
      closeDelivered: null,
      deliveredDiff,
      left,
      right,
    };
  }

  if (left.outcome === 'win') {
    const leftQuarter = left.winQuarter ?? left.survivedQuarter;
    const rightQuarter = right.winQuarter ?? right.survivedQuarter;
    if (leftQuarter !== rightQuarter) {
      return {
        seed: left.seed,
        difficulty: left.difficulty,
        leftCondition: left.condition,
        rightCondition: right.condition,
        winner: leftQuarter < rightQuarter ? left.condition : right.condition,
        reason: 'quarterOrSurvival',
        closeDelivered: null,
        deliveredDiff,
        left,
        right,
      };
    }
  } else {
    if (left.survivedQuarter !== right.survivedQuarter) {
      return {
        seed: left.seed,
        difficulty: left.difficulty,
        leftCondition: left.condition,
        rightCondition: right.condition,
        winner: left.survivedQuarter > right.survivedQuarter ? left.condition : right.condition,
        reason: 'quarterOrSurvival',
        closeDelivered: null,
        deliveredDiff,
        left,
        right,
      };
    }
    if (left.survivedSprints !== right.survivedSprints) {
      return {
        seed: left.seed,
        difficulty: left.difficulty,
        leftCondition: left.condition,
        rightCondition: right.condition,
        winner: left.survivedSprints > right.survivedSprints ? left.condition : right.condition,
        reason: 'quarterOrSurvival',
        closeDelivered: null,
        deliveredDiff,
        left,
        right,
      };
    }
  }

  if (left.totalDelivered !== right.totalDelivered) {
    return {
      seed: left.seed,
      difficulty: left.difficulty,
      leftCondition: left.condition,
      rightCondition: right.condition,
      winner: left.totalDelivered > right.totalDelivered ? left.condition : right.condition,
      reason: 'delivered',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_AC_CLOSE_DELIVERED,
      deliveredDiff,
      left,
      right,
    };
  }

  return {
    seed: left.seed,
    difficulty: left.difficulty,
    leftCondition: left.condition,
    rightCondition: right.condition,
    winner: 'tie',
    reason: 'equal',
    closeDelivered: null,
    deliveredDiff,
    left,
    right,
  };
}

export function summarizePairs(
  pairs: ThemeACPairResult[],
  left: ThemeACCondition,
  right: ThemeACCondition,
) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const decided = (reason: PairReason) =>
    pairs.filter((pair) => pair.winner !== 'tie' && pair.reason === reason);
  const delivered = decided('delivered');
  return {
    leftBetter: count(left),
    rightBetter: count(right),
    tie: count('tie'),
    reasons: {
      winLoss: decided('winLoss').length,
      quarterOrSurvival: decided('quarterOrSurvival').length,
      delivered: delivered.length,
      deliveredClose: delivered.filter((pair) => pair.closeDelivered).length,
      deliveredNotClose: delivered.filter((pair) => pair.closeDelivered === false).length,
      equal: count('tie'),
    },
  };
}

export function loseReasonDistribution(runs: ThemeACRunResult[]): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const run of runs) {
    if (run.outcome === 'win') continue;
    const reason = run.loseReason ?? 'unknown';
    dist[reason] = (dist[reason] ?? 0) + 1;
  }
  return dist;
}
