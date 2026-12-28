/** テーマQ: always-rent と no-rent のペア優劣。 */

export type ThemeQCondition = 'always-rent' | 'no-rent';
export type ThemeQDifficulty = 'easy' | 'normal';
export type PairWinner = 'always-rent' | 'no-rent' | 'tie';
export type PairReason = 'winLoss' | 'quarterOrSurvival' | 'delivered' | 'equal';

export interface ThemeQRunResult {
  seed: string;
  difficulty: ThemeQDifficulty;
  condition: ThemeQCondition;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  survivedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  loseReason: string | null;
  rentalCount: number;
}

export interface ThemeQPairResult {
  seed: string;
  difficulty: ThemeQDifficulty;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  alwaysRent: ThemeQRunResult;
  noRent: ThemeQRunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_Q_CLOSE_DELIVERED = 5;

function rank(run: ThemeQRunResult): [number, number, number, number] {
  if (run.outcome === 'win') {
    // 勝利同士は早い勝利四半期を上位、同四半期なら生存スプリントが少ない方を上位とする。
    return [1, -(run.winQuarter ?? run.survivedQuarter), -run.survivedSprints, run.totalDelivered];
  }
  return [0, run.survivedQuarter, run.survivedSprints, run.totalDelivered];
}

export function compareThemeQPair(
  alwaysRent: ThemeQRunResult,
  noRent: ThemeQRunResult,
): ThemeQPairResult {
  const deliveredDiff = alwaysRent.totalDelivered - noRent.totalDelivered;
  if (alwaysRent.outcome !== noRent.outcome) {
    return {
      seed: alwaysRent.seed,
      difficulty: alwaysRent.difficulty,
      winner: alwaysRent.outcome === 'win' ? 'always-rent' : 'no-rent',
      reason: 'winLoss',
      closeDelivered: null,
      deliveredDiff,
      alwaysRent,
      noRent,
    };
  }

  const left = rank(alwaysRent);
  const right = rank(noRent);
  if (left[1] !== right[1] || left[2] !== right[2]) {
    const winner: PairWinner =
      left[1] !== right[1]
        ? left[1] > right[1]
          ? 'always-rent'
          : 'no-rent'
        : left[2] > right[2]
          ? 'always-rent'
          : 'no-rent';
    return {
      seed: alwaysRent.seed,
      difficulty: alwaysRent.difficulty,
      winner,
      reason: 'quarterOrSurvival',
      closeDelivered: null,
      deliveredDiff,
      alwaysRent,
      noRent,
    };
  }

  if (left[3] !== right[3]) {
    return {
      seed: alwaysRent.seed,
      difficulty: alwaysRent.difficulty,
      winner: left[3] > right[3] ? 'always-rent' : 'no-rent',
      reason: 'delivered',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_Q_CLOSE_DELIVERED,
      deliveredDiff,
      alwaysRent,
      noRent,
    };
  }

  return {
    seed: alwaysRent.seed,
    difficulty: alwaysRent.difficulty,
    winner: 'tie',
    reason: 'equal',
    closeDelivered: null,
    deliveredDiff,
    alwaysRent,
    noRent,
  };
}

export function summarizePairs(pairs: ThemeQPairResult[]) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const decided = (reason: PairReason) =>
    pairs.filter((pair) => pair.winner !== 'tie' && pair.reason === reason);
  const delivered = decided('delivered');
  return {
    alwaysRentBetter: count('always-rent'),
    noRentBetter: count('no-rent'),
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
