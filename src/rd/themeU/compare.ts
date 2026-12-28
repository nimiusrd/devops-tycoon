/** テーマU: always-oncall と no-oncall のペア優劣。 */

export type ThemeUCondition = 'always-oncall' | 'no-oncall';
export type ThemeUDifficulty = 'easy' | 'normal';
export type PairWinner = 'always-oncall' | 'no-oncall' | 'tie';
export type PairReason = 'winLoss' | 'quarterOrSurvival' | 'delivered' | 'equal';

export interface ThemeURunResult {
  seed: string;
  difficulty: ThemeUDifficulty;
  condition: ThemeUCondition;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  survivedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  loseReason: string | null;
  oncallCount: number;
}

export interface ThemeUPairResult {
  seed: string;
  difficulty: ThemeUDifficulty;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  alwaysOncall: ThemeURunResult;
  noOncall: ThemeURunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_U_CLOSE_DELIVERED = 5;

function rank(run: ThemeURunResult): [number, number, number, number] {
  if (run.outcome === 'win') {
    // 勝利同士は早い勝利四半期を上位、同四半期なら生存スプリントが少ない方を上位とする。
    return [1, -(run.winQuarter ?? run.survivedQuarter), -run.survivedSprints, run.totalDelivered];
  }
  return [0, run.survivedQuarter, run.survivedSprints, run.totalDelivered];
}

export function compareThemeUPair(
  alwaysOncall: ThemeURunResult,
  noOncall: ThemeURunResult,
): ThemeUPairResult {
  const deliveredDiff = alwaysOncall.totalDelivered - noOncall.totalDelivered;
  if (alwaysOncall.outcome !== noOncall.outcome) {
    return {
      seed: alwaysOncall.seed,
      difficulty: alwaysOncall.difficulty,
      winner: alwaysOncall.outcome === 'win' ? 'always-oncall' : 'no-oncall',
      reason: 'winLoss',
      closeDelivered: null,
      deliveredDiff,
      alwaysOncall,
      noOncall,
    };
  }

  const left = rank(alwaysOncall);
  const right = rank(noOncall);
  if (left[1] !== right[1] || left[2] !== right[2]) {
    const winner: PairWinner =
      left[1] !== right[1]
        ? left[1] > right[1]
          ? 'always-oncall'
          : 'no-oncall'
        : left[2] > right[2]
          ? 'always-oncall'
          : 'no-oncall';
    return {
      seed: alwaysOncall.seed,
      difficulty: alwaysOncall.difficulty,
      winner,
      reason: 'quarterOrSurvival',
      closeDelivered: null,
      deliveredDiff,
      alwaysOncall,
      noOncall,
    };
  }

  if (left[3] !== right[3]) {
    return {
      seed: alwaysOncall.seed,
      difficulty: alwaysOncall.difficulty,
      winner: left[3] > right[3] ? 'always-oncall' : 'no-oncall',
      reason: 'delivered',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_U_CLOSE_DELIVERED,
      deliveredDiff,
      alwaysOncall,
      noOncall,
    };
  }

  return {
    seed: alwaysOncall.seed,
    difficulty: alwaysOncall.difficulty,
    winner: 'tie',
    reason: 'equal',
    closeDelivered: null,
    deliveredDiff,
    alwaysOncall,
    noOncall,
  };
}

export function summarizePairs(pairs: ThemeUPairResult[]) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const decided = (reason: PairReason) =>
    pairs.filter((pair) => pair.winner !== 'tie' && pair.reason === reason);
  const delivered = decided('delivered');
  return {
    alwaysOncallBetter: count('always-oncall'),
    noOncallBetter: count('no-oncall'),
    tie: count('tie'),
    reasons: {
      winLoss: decided('winLoss').length,
      quarterOrSurvival: decided('quarterOrSurvival').length,
      delivered: delivered.length,
      deliveredClose: delivered.filter((pair) => pair.closeDelivered).length,
      deliveredNotClose: delivered.filter((pair) => pair.closeDelivered === false).length,
    },
  };
}

export function formatHandCalcLine(run: ThemeURunResult): string {
  const status = run.outcome === 'win' ? 'won' : 'lost';
  const reason = run.loseReason ?? '-';
  const quarter =
    run.outcome === 'win' ? (run.winQuarter ?? run.survivedQuarter) : run.survivedQuarter;
  return `${status}/${reason}/Q${quarter}/sp${run.survivedSprints}/${run.totalDelivered}/cnt${run.oncallCount}`;
}
