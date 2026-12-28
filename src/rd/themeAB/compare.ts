/** テーマAB: Theme Z vs Theme V のペア優劣。本番マージ禁止の R&D 捨てプロトタイプ。 */

export type ThemeABCondition = 'always-pacedown' | 'always-external-qa' | 'neither';
export type ThemeABDifficulty = 'easy' | 'normal';
export type PairWinner = ThemeABCondition | 'tie';
export type PairReason = 'winLoss' | 'quarterOrSurvival' | 'delivered' | 'equal';

export interface ThemeABRunResult {
  seed: string;
  difficulty: ThemeABDifficulty;
  condition: ThemeABCondition;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  survivedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  loseReason: string | null;
  pacedownCount: number;
  qaCount: number;
  activationCount: number;
}

export interface ThemeABPairResult {
  seed: string;
  difficulty: ThemeABDifficulty;
  leftCondition: ThemeABCondition;
  rightCondition: ThemeABCondition;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  left: ThemeABRunResult;
  right: ThemeABRunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_AB_CLOSE_DELIVERED = 5;

export function formatThemeABRun(run: ThemeABRunResult): string {
  const outcome = run.outcome === 'win' ? 'won' : 'lost';
  const reason = run.loseReason ?? '-';
  const quarter =
    run.outcome === 'win' ? (run.winQuarter ?? run.survivedQuarter) : run.survivedQuarter;
  return `${outcome}/${reason}/Q${quarter}/sp${run.survivedSprints}/${run.totalDelivered}/cnt${run.activationCount}`;
}

function rank(run: ThemeABRunResult): [number, number, number, number] {
  if (run.outcome === 'win') {
    // 勝利同士は早い勝利四半期を上位、同四半期なら生存スプリントが少ない方を上位とする。
    return [1, -(run.winQuarter ?? run.survivedQuarter), -run.survivedSprints, run.totalDelivered];
  }
  return [0, run.survivedQuarter, run.survivedSprints, run.totalDelivered];
}

export function compareThemeABPair(
  left: ThemeABRunResult,
  right: ThemeABRunResult,
): ThemeABPairResult {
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

  const leftRank = rank(left);
  const rightRank = rank(right);
  if (leftRank[1] !== rightRank[1] || leftRank[2] !== rightRank[2]) {
    const winner: PairWinner =
      leftRank[1] !== rightRank[1]
        ? leftRank[1] > rightRank[1]
          ? left.condition
          : right.condition
        : leftRank[2] > rightRank[2]
          ? left.condition
          : right.condition;
    return {
      seed: left.seed,
      difficulty: left.difficulty,
      leftCondition: left.condition,
      rightCondition: right.condition,
      winner,
      reason: 'quarterOrSurvival',
      closeDelivered: null,
      deliveredDiff,
      left,
      right,
    };
  }

  if (leftRank[3] !== rightRank[3]) {
    return {
      seed: left.seed,
      difficulty: left.difficulty,
      leftCondition: left.condition,
      rightCondition: right.condition,
      winner: leftRank[3] > rightRank[3] ? left.condition : right.condition,
      reason: 'delivered',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_AB_CLOSE_DELIVERED,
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
  pairs: ThemeABPairResult[],
  left: ThemeABCondition,
  right: ThemeABCondition,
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

export function loseReasonDistribution(runs: ThemeABRunResult[]): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const run of runs) {
    if (run.outcome === 'win') continue;
    const reason = run.loseReason ?? 'unknown';
    dist[reason] = (dist[reason] ?? 0) + 1;
  }
  return dist;
}
