/** テーマZ: always-pacedown と baseline のペア優劣。 */

export type ThemeZCondition = 'always-pacedown' | 'baseline';
export type ThemeZDifficulty = 'easy' | 'normal';
export type PairWinner = 'always-pacedown' | 'baseline' | 'tie';
export type PairReason = 'winLoss' | 'quarterOrSurvival' | 'delivered' | 'equal';

export interface ThemeZRunResult {
  seed: string;
  difficulty: ThemeZDifficulty;
  condition: ThemeZCondition;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  survivedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  loseReason: string | null;
  pacedownCount: number;
  incidents: number;
}

export interface ThemeZPairResult {
  seed: string;
  difficulty: ThemeZDifficulty;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  alwaysPacedown: ThemeZRunResult;
  baseline: ThemeZRunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_Z_CLOSE_DELIVERED = 5;

function rank(run: ThemeZRunResult): [number, number, number, number] {
  if (run.outcome === 'win') {
    // 勝利同士は早い勝利四半期を上位、同四半期なら生存スプリントが少ない方を上位とする。
    return [1, -(run.winQuarter ?? run.survivedQuarter), -run.survivedSprints, run.totalDelivered];
  }
  return [0, run.survivedQuarter, run.survivedSprints, run.totalDelivered];
}

export function compareThemeZPair(
  alwaysPacedown: ThemeZRunResult,
  baseline: ThemeZRunResult,
): ThemeZPairResult {
  const deliveredDiff = alwaysPacedown.totalDelivered - baseline.totalDelivered;
  if (alwaysPacedown.outcome !== baseline.outcome) {
    return {
      seed: alwaysPacedown.seed,
      difficulty: alwaysPacedown.difficulty,
      winner: alwaysPacedown.outcome === 'win' ? 'always-pacedown' : 'baseline',
      reason: 'winLoss',
      closeDelivered: null,
      deliveredDiff,
      alwaysPacedown,
      baseline,
    };
  }

  const left = rank(alwaysPacedown);
  const right = rank(baseline);
  if (left[1] !== right[1] || left[2] !== right[2]) {
    const winner: PairWinner =
      left[1] !== right[1]
        ? left[1] > right[1]
          ? 'always-pacedown'
          : 'baseline'
        : left[2] > right[2]
          ? 'always-pacedown'
          : 'baseline';
    return {
      seed: alwaysPacedown.seed,
      difficulty: alwaysPacedown.difficulty,
      winner,
      reason: 'quarterOrSurvival',
      closeDelivered: null,
      deliveredDiff,
      alwaysPacedown,
      baseline,
    };
  }

  if (left[3] !== right[3]) {
    return {
      seed: alwaysPacedown.seed,
      difficulty: alwaysPacedown.difficulty,
      winner: left[3] > right[3] ? 'always-pacedown' : 'baseline',
      reason: 'delivered',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_Z_CLOSE_DELIVERED,
      deliveredDiff,
      alwaysPacedown,
      baseline,
    };
  }

  return {
    seed: alwaysPacedown.seed,
    difficulty: alwaysPacedown.difficulty,
    winner: 'tie',
    reason: 'equal',
    closeDelivered: null,
    deliveredDiff,
    alwaysPacedown,
    baseline,
  };
}

export function summarizePairs(pairs: ThemeZPairResult[]) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const decided = (reason: PairReason) =>
    pairs.filter((pair) => pair.winner !== 'tie' && pair.reason === reason);
  const delivered = decided('delivered');
  return {
    alwaysPacedownBetter: count('always-pacedown'),
    baselineBetter: count('baseline'),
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

export function formatHandCalcLine(run: ThemeZRunResult): string {
  const status = run.outcome === 'win' ? 'won' : 'lost';
  const reason = run.loseReason ?? '-';
  const quarter =
    run.outcome === 'win' ? (run.winQuarter ?? run.survivedQuarter) : run.survivedQuarter;
  return `${status}/${reason}/Q${quarter}/sp${run.survivedSprints}/${run.totalDelivered}/cnt${run.pacedownCount}`;
}

export function loseReasonDistribution(runs: ThemeZRunResult[]): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const run of runs) {
    if (run.outcome === 'win') continue;
    const reason = run.loseReason ?? 'unknown';
    dist[reason] = (dist[reason] ?? 0) + 1;
  }
  return dist;
}
