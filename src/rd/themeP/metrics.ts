/**
 * テーマP評価ランから収集項目を抜き出す。ハーネス本体は変更しない。
 */

export interface ThemePSprintSlice {
  quarter: number;
  index: number;
  seniorHpAfter: number;
  delivered: number;
  completed: boolean;
}

export interface ThemePRunSlice {
  status: string;
  winType?: string;
  loseReason?: string;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  totals: {
    delivered: number;
    done: number;
    rework: number;
    incidents: number;
    contained: number;
    spread: number;
    aiAssisted: number;
    completed: number;
    reviewQueuePeak: number;
  };
  sprints: ThemePSprintSlice[];
  finalOrg: { seniorHp: number };
}

export interface ThemePEvalRow {
  seed: string;
  difficulty: string;
  condition: string;
  outcome: 'win' | 'loss';
  winQuarter: number | null;
  reachedQuarter: number;
  survivedSprints: number;
  totalDelivered: number;
  loseReason: string | null;
  q1s1SeniorHp: number | null;
}

export function q1s1SeniorHp(run: ThemePRunSlice): number | null {
  const sprint = run.sprints.find((entry) => entry.quarter === 1 && entry.index === 1);
  if (!sprint) return null;
  return sprint.seniorHpAfter;
}

export function toEvalRow(
  seed: string,
  difficulty: string,
  condition: string,
  run: ThemePRunSlice,
): ThemePEvalRow {
  const won = run.status === 'won';
  return {
    seed,
    difficulty,
    condition,
    outcome: won ? 'win' : 'loss',
    winQuarter: won ? run.quarterNumber : null,
    reachedQuarter: run.quarterNumber,
    survivedSprints: run.sprintsPlayed,
    totalDelivered: run.totalDelivered,
    loseReason: won ? null : (run.loseReason ?? null),
    q1s1SeniorHp: q1s1SeniorHp(run),
  };
}

/** skip-invest と無改造 engine の完全一致に使う指紋。 */
export function identityFingerprint(run: ThemePRunSlice): string {
  return JSON.stringify({
    status: run.status,
    winType: run.winType ?? null,
    loseReason: run.loseReason ?? null,
    quarterNumber: run.quarterNumber,
    sprintsPlayed: run.sprintsPlayed,
    totalDelivered: run.totalDelivered,
    totals: run.totals,
    finalSeniorHp: run.finalOrg.seniorHp,
    sprints: run.sprints.map((sprint) => ({
      quarter: sprint.quarter,
      index: sprint.index,
      seniorHpAfter: sprint.seniorHpAfter,
      delivered: sprint.delivered,
      completed: sprint.completed,
    })),
  });
}
