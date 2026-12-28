/** テーマV: always-qa と no-qa のペア優劣。 */

export type ThemeVCondition = 'always-qa' | 'no-qa';
export type ThemeVDifficulty = 'easy' | 'normal';
export type PairWinner = 'always-qa' | 'no-qa' | 'tie';
export type PairReason = 'winLoss' | 'quarterOrSurvival' | 'delivered' | 'equal';

export interface ThemeVRunResult {
  seed: string;
  difficulty: ThemeVDifficulty;
  condition: ThemeVCondition;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  survivedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  loseReason: string | null;
  qaCount: number;
}

export interface ThemeVPairResult {
  seed: string;
  difficulty: ThemeVDifficulty;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  alwaysQa: ThemeVRunResult;
  noQa: ThemeVRunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_V_CLOSE_DELIVERED = 5;

function rank(run: ThemeVRunResult): [number, number, number, number] {
  if (run.outcome === 'win') {
    // 勝利同士は早い勝利四半期を上位、同四半期なら生存スプリントが少ない方を上位とする。
    return [1, -(run.winQuarter ?? run.survivedQuarter), -run.survivedSprints, run.totalDelivered];
  }
  return [0, run.survivedQuarter, run.survivedSprints, run.totalDelivered];
}

export function compareThemeVPair(
  alwaysQa: ThemeVRunResult,
  noQa: ThemeVRunResult,
): ThemeVPairResult {
  const deliveredDiff = alwaysQa.totalDelivered - noQa.totalDelivered;
  if (alwaysQa.outcome !== noQa.outcome) {
    return {
      seed: alwaysQa.seed,
      difficulty: alwaysQa.difficulty,
      winner: alwaysQa.outcome === 'win' ? 'always-qa' : 'no-qa',
      reason: 'winLoss',
      closeDelivered: null,
      deliveredDiff,
      alwaysQa,
      noQa,
    };
  }

  const left = rank(alwaysQa);
  const right = rank(noQa);
  if (left[1] !== right[1] || left[2] !== right[2]) {
    const winner: PairWinner =
      left[1] !== right[1]
        ? left[1] > right[1]
          ? 'always-qa'
          : 'no-qa'
        : left[2] > right[2]
          ? 'always-qa'
          : 'no-qa';
    return {
      seed: alwaysQa.seed,
      difficulty: alwaysQa.difficulty,
      winner,
      reason: 'quarterOrSurvival',
      closeDelivered: null,
      deliveredDiff,
      alwaysQa,
      noQa,
    };
  }

  if (left[3] !== right[3]) {
    return {
      seed: alwaysQa.seed,
      difficulty: alwaysQa.difficulty,
      winner: left[3] > right[3] ? 'always-qa' : 'no-qa',
      reason: 'delivered',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_V_CLOSE_DELIVERED,
      deliveredDiff,
      alwaysQa,
      noQa,
    };
  }

  return {
    seed: alwaysQa.seed,
    difficulty: alwaysQa.difficulty,
    winner: 'tie',
    reason: 'equal',
    closeDelivered: null,
    deliveredDiff,
    alwaysQa,
    noQa,
  };
}

export function summarizePairs(pairs: ThemeVPairResult[]) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const decided = (reason: PairReason) =>
    pairs.filter((pair) => pair.winner !== 'tie' && pair.reason === reason);
  const delivered = decided('delivered');
  return {
    alwaysQaBetter: count('always-qa'),
    noQaBetter: count('no-qa'),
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

export function formatHandCalcLine(run: ThemeVRunResult): string {
  const status = run.outcome === 'win' ? 'won' : 'lost';
  const reason = run.loseReason ?? '-';
  const quarter =
    run.outcome === 'win' ? (run.winQuarter ?? run.survivedQuarter) : run.survivedQuarter;
  return `${status}/${reason}/Q${quarter}/sp${run.survivedSprints}/${run.totalDelivered}/cnt${run.qaCount}`;
}
