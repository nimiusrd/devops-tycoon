/** テーマAH: always-emergency-leave vs always-pacedown のペア優劣。本番マージ禁止の R&D 捨てプロトタイプ。 */

export type ThemeAHCondition = 'always-emergency-leave' | 'always-pacedown' | 'neither';
export type ThemeAHDifficulty = 'easy' | 'normal';
export type PairWinner = ThemeAHCondition | 'tie';
export type PairReason =
  | 'win_vs_loss'
  | 'win_quarter'
  | 'win_deliv'
  | 'loss_quarter'
  | 'loss_sprints'
  | 'loss_deliv'
  | 'tie';

export interface ThemeAHRunResult {
  seed: string;
  difficulty: ThemeAHDifficulty;
  condition: ThemeAHCondition;
  status: 'won' | 'lost';
  winType: string | null;
  loseReason: string | null;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  incidents: number;
  leaveCount: number;
  pacedownQuarterCount: number;
  pacedownActiveSprintCount: number;
}

export interface ThemeAHPairResult {
  seed: string;
  difficulty: ThemeAHDifficulty;
  leftCondition: ThemeAHCondition;
  rightCondition: ThemeAHCondition;
  winner: PairWinner;
  reason: PairReason;
  closeDelivered: boolean | null;
  deliveredDiff: number;
  left: ThemeAHRunResult;
  right: ThemeAHRunResult;
}

/** 総出荷差がこの値以下なら僅差とみなす。 */
export const THEME_AH_CLOSE_DELIVERED = 5;

export function formatThemeAHRun(run: ThemeAHRunResult): string {
  const reason = run.loseReason ?? run.winType ?? '-';
  return `${run.status}/${reason}/${run.quarterNumber}/${run.sprintsPlayed}/${run.totalDelivered}/${run.leaveCount}/${run.pacedownActiveSprintCount}`;
}

export function compareThemeAHPair(
  left: ThemeAHRunResult,
  right: ThemeAHRunResult,
): ThemeAHPairResult {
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
      closeDelivered: null,
    };
  }

  if (left.status === 'won' && right.status === 'won') {
    if (left.quarterNumber !== right.quarterNumber) {
      return {
        ...base,
        winner: left.quarterNumber < right.quarterNumber ? left.condition : right.condition,
        reason: 'win_quarter',
        closeDelivered: null,
      };
    }
    if (left.totalDelivered !== right.totalDelivered) {
      return {
        ...base,
        winner: left.totalDelivered > right.totalDelivered ? left.condition : right.condition,
        reason: 'win_deliv',
        closeDelivered: Math.abs(deliveredDiff) <= THEME_AH_CLOSE_DELIVERED,
      };
    }
    return { ...base, winner: 'tie', reason: 'tie', closeDelivered: null };
  }

  if (left.quarterNumber !== right.quarterNumber) {
    return {
      ...base,
      winner: left.quarterNumber > right.quarterNumber ? left.condition : right.condition,
      reason: 'loss_quarter',
      closeDelivered: null,
    };
  }
  if (left.sprintsPlayed !== right.sprintsPlayed) {
    return {
      ...base,
      winner: left.sprintsPlayed > right.sprintsPlayed ? left.condition : right.condition,
      reason: 'loss_sprints',
      closeDelivered: null,
    };
  }
  if (left.totalDelivered !== right.totalDelivered) {
    return {
      ...base,
      winner: left.totalDelivered > right.totalDelivered ? left.condition : right.condition,
      reason: 'loss_deliv',
      closeDelivered: Math.abs(deliveredDiff) <= THEME_AH_CLOSE_DELIVERED,
    };
  }
  return { ...base, winner: 'tie', reason: 'tie', closeDelivered: null };
}

export function summarizePairs(
  pairs: ThemeAHPairResult[],
  left: ThemeAHCondition,
  right: ThemeAHCondition,
) {
  const count = (winner: PairWinner) => pairs.filter((pair) => pair.winner === winner).length;
  const decided = (reason: PairReason) =>
    pairs.filter((pair) => pair.winner !== 'tie' && pair.reason === reason);
  const delivered = [...decided('win_deliv'), ...decided('loss_deliv')];
  const reasons: Record<string, number> = {};
  for (const pair of pairs) {
    reasons[pair.reason] = (reasons[pair.reason] ?? 0) + 1;
  }
  return {
    leftBetter: count(left),
    rightBetter: count(right),
    tie: count('tie'),
    reasons,
    deliveredClose: delivered.filter((pair) => pair.closeDelivered).length,
    deliveredNotClose: delivered.filter((pair) => pair.closeDelivered === false).length,
  };
}

export function loseReasonDistribution(runs: ThemeAHRunResult[]): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const run of runs) {
    if (run.status === 'won') continue;
    const reason = run.loseReason ?? 'unknown';
    dist[reason] = (dist[reason] ?? 0) + 1;
  }
  return dist;
}
