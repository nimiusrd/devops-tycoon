/**
 * テーマY 検証ランナー。
 * skilledNoHire で always-temp-reviewer / always-external-qa / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine, type ThemeYInspect, type ThemeYMenu } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeYPair,
  formatThemeYRun,
  summarizePairs,
  type ThemeYCondition,
  type ThemeYDifficulty,
  type ThemeYPairResult,
  type ThemeYRunResult,
} from './compare';

export { formatThemeYRun } from './compare';

export const THEME_Y_HAND_SEEDS = ['rd-ty-1', 'rd-ty-2', 'rd-ty-3'] as const;
export const THEME_Y_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-ty-eval-${i + 1}`);
export const THEME_Y_DIFFICULTIES: ThemeYDifficulty[] = ['easy', 'normal'];
export const THEME_Y_CONDITIONS: ThemeYCondition[] = [
  'always-temp-reviewer',
  'always-external-qa',
  'neither',
];
export const THEME_Y_POLICY = 'skilledNoHire';
export const THEME_Y_MEMBER_ID = 'theme-t-temp';
export const THEME_Y_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';
export const THEME_Y_TEMP_COST = 10;
export const THEME_Y_QA_COST = 12;
export const THEME_Y_QA_INCIDENT_RATE_MUL = 0.65;

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_Y_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-ty-1:always-temp-reviewer': 'won/-/Q2/sp12/11063/cnt2',
  'easy:rd-ty-1:always-external-qa': 'won/-/Q2/sp12/10765/cnt2',
  'easy:rd-ty-1:neither': 'lost/seniorBurnout/Q2/sp12/10399/cnt0',
  'easy:rd-ty-2:always-temp-reviewer': 'lost/seniorBurnout/Q6/sp36/31171/cnt3',
  'easy:rd-ty-2:always-external-qa': 'lost/kpiMissed/Q5/sp30/24183/cnt3',
  'easy:rd-ty-2:neither': 'lost/kpiMissed/Q8/sp48/33384/cnt0',
  'easy:rd-ty-3:always-temp-reviewer': 'lost/seniorBurnout/Q3/sp18/17089/cnt3',
  'easy:rd-ty-3:always-external-qa': 'won/-/Q4/sp24/22975/cnt4',
  'easy:rd-ty-3:neither': 'lost/seniorBurnout/Q7/sp38/34241/cnt0',
  'normal:rd-ty-1:always-temp-reviewer': 'lost/seniorBurnout/Q3/sp14/10994/cnt2',
  'normal:rd-ty-1:always-external-qa': 'won/-/Q2/sp12/8910/cnt1',
  'normal:rd-ty-1:neither': 'won/-/Q2/sp12/8879/cnt0',
  'normal:rd-ty-2:always-temp-reviewer': 'lost/seniorBurnout/Q3/sp14/10553/cnt2',
  'normal:rd-ty-2:always-external-qa': 'lost/seniorBurnout/Q3/sp14/10309/cnt2',
  'normal:rd-ty-2:neither': 'lost/seniorBurnout/Q3/sp18/13161/cnt0',
  'normal:rd-ty-3:always-temp-reviewer': 'lost/seniorBurnout/Q2/sp10/8166/cnt2',
  'normal:rd-ty-3:always-external-qa': 'lost/seniorBurnout/Q4/sp20/13934/cnt2',
  'normal:rd-ty-3:neither': 'lost/kpiMissed/Q6/sp36/28435/cnt0',
};

export interface ThemeYFingerprint {
  seed: string;
  difficulty: string;
  status: string;
  winType: string | null;
  loseReason: string | null;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  diagnosis: string;
  budget: number;
  rosterIds: string[];
  rosterNextId: number;
  sprints: { quarter: number; index: number; delivered: number; grade: string; ticks: number }[];
}

export interface ThemeYIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'rngConsumed'
    | 'rosterLeak'
    | 'tempRule'
    | 'qaRule'
    | 'qaMul'
    | 'exclusive'
    | 'contractOnNeither'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeYGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeYFingerprint[];
}

export interface ThemeYGate2Result {
  rosterLeak: number;
  rngConsumed: number;
  tempViolations: number;
  qaViolations: number;
  qaMulViolations: number;
  exclusiveViolations: number;
  issues: ThemeYIntegrityIssue[];
}

export interface ThemeYGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMenu(condition: ThemeYCondition): ThemeYMenu {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeYFingerprint {
  return {
    seed: log.seed,
    difficulty: log.difficulty,
    status: log.status,
    winType: log.winType ?? null,
    loseReason: log.loseReason ?? null,
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    diagnosis: log.diagnosis,
    budget: extras.budget,
    rosterIds: extras.rosterIds,
    rosterNextId: extras.rosterNextId,
    sprints: log.sprints.map((sprint) => ({
      quarter: sprint.quarter,
      index: sprint.index,
      delivered: sprint.delivered,
      grade: sprint.grade,
      ticks: sprint.ticks,
    })),
  };
}

export function fingerprintsEqual(a: ThemeYFingerprint, b: ThemeYFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeYCondition,
  contractCount: number,
): ThemeYRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeYDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    contractCount,
  };
}

function contractorMustBeGone(phase: string, status: string, quarterReview: unknown): boolean {
  if (status !== 'playing') return true;
  if (phase === 'quarterReview' || phase === 'won' || phase === 'lost') return true;
  return phase === 'result' && quarterReview != null;
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeYDifficulty,
  condition: ThemeYCondition,
  inspect: ThemeYInspect,
  snap: {
    phase: string;
    status: string;
    quarterReview: unknown;
    sprint: { cardEffects: { incidentRateMul: number } } | null;
  },
): ThemeYIntegrityIssue[] {
  const issues: ThemeYIntegrityIssue[] = [];
  if (inspect.rngConsumed) {
    issues.push({
      kind: 'rngConsumed',
      seed,
      difficulty,
      detail: `${condition} の契約判定が sprintRng を消費した`,
    });
  }
  if (inspect.tempPresent && inspect.qaActive) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: '臨時契約メンバーと外部 QA 支援が同一時点で同時に有効',
    });
  }
  if (condition === 'neither' && (inspect.tempCount > 0 || inspect.qaCount > 0)) {
    issues.push({
      kind: 'contractOnNeither',
      seed,
      difficulty,
      detail: 'neither なのに契約が発生した',
    });
  }
  if (condition !== 'always-temp-reviewer' && inspect.tempCount > 0) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: `${condition} なのに臨時契約が発生した`,
    });
  }
  if (condition !== 'always-external-qa' && inspect.qaCount > 0) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: `${condition} なのに外部 QA 支援が発生した`,
    });
  }
  if (
    contractorMustBeGone(snap.phase, snap.status, snap.quarterReview) &&
    (inspect.tempPresent ||
      inspect.rosterIds.includes(THEME_Y_MEMBER_ID) ||
      inspect.teamRosterIds.includes(THEME_Y_MEMBER_ID))
  ) {
    issues.push({
      kind: 'rosterLeak',
      seed,
      difficulty,
      detail: `終端または四半期境界で臨時メンバーが残留 phase=${snap.phase} status=${snap.status}`,
    });
  }
  if (snap.sprint) {
    if (
      inspect.qaActive &&
      inspect.sprintPassiveIncidentRateMul !== null &&
      inspect.lastMulAfter !== null &&
      inspect.sprintPassiveIncidentRateMul !== inspect.lastMulAfter
    ) {
      issues.push({
        kind: 'qaMul',
        seed,
        difficulty,
        detail: `カード再合成の基準係数が開始時 ×0.65 から外れた passive=${inspect.sprintPassiveIncidentRateMul} start=${inspect.lastMulAfter}`,
      });
    }
  }
  for (const decision of inspect.decisions) {
    if (decision.kind === 'qa' && decision.bought) {
      if (decision.sprintIndex !== 1) {
        issues.push({
          kind: 'qaRule',
          seed,
          difficulty,
          detail: `外部 QA 購入が s1 以外で発生 q=${decision.quarter} s=${decision.sprintIndex}`,
        });
      }
      if (decision.budgetBefore - decision.budgetAfter !== THEME_Y_QA_COST) {
        issues.push({
          kind: 'qaRule',
          seed,
          difficulty,
          detail: `外部 QA 支払が 12 ではない before=${decision.budgetBefore} after=${decision.budgetAfter}`,
        });
      }
      if (!(decision.budgetBefore - THEME_Y_QA_COST > 15)) {
        issues.push({
          kind: 'qaRule',
          seed,
          difficulty,
          detail: `外部 QA 購入条件違反 budgetBefore=${decision.budgetBefore}`,
        });
      }
    }
    if (
      decision.kind === 'qa' &&
      decision.decided &&
      decision.budgetBefore - THEME_Y_QA_COST > 15 &&
      !decision.bought
    ) {
      issues.push({
        kind: 'qaRule',
        seed,
        difficulty,
        detail: `budget>27 なのに外部 QA 未購入 q=${decision.quarter}`,
      });
    }
    if (decision.kind === 'qa' && decision.decided && decision.sprintIndex !== 1) {
      issues.push({
        kind: 'qaRule',
        seed,
        difficulty,
        detail: `外部 QA 判定が s1 以外で発生 q=${decision.quarter} s=${decision.sprintIndex}`,
      });
    }
    if (decision.kind === 'temp' && decision.bought) {
      if (decision.budgetBefore - decision.budgetAfter !== THEME_Y_TEMP_COST) {
        issues.push({
          kind: 'tempRule',
          seed,
          difficulty,
          detail: `臨時契約支払が 10 ではない before=${decision.budgetBefore} after=${decision.budgetAfter}`,
        });
      }
      if (!(decision.budgetBefore > 25)) {
        issues.push({
          kind: 'tempRule',
          seed,
          difficulty,
          detail: `臨時契約購入条件違反 budgetBefore=${decision.budgetBefore}`,
        });
      }
    }
    if (
      decision.kind === 'temp' &&
      decision.decided &&
      decision.budgetBefore > 25 &&
      !decision.bought &&
      !inspect.tempPresent
    ) {
      issues.push({
        kind: 'tempRule',
        seed,
        difficulty,
        detail: `budget>25 なのに臨時契約未購入 q=${decision.quarter} s=${decision.sprintIndex}`,
      });
    }
  }
  for (const mul of inspect.sprintMuls) {
    if (mul.qaActive) {
      if (mul.mulAfter !== mul.mulBefore * THEME_Y_QA_INCIDENT_RATE_MUL) {
        issues.push({
          kind: 'qaMul',
          seed,
          difficulty,
          detail: `×0.65 未適用 q=${mul.quarter} s=${mul.sprintIndex} before=${mul.mulBefore} after=${mul.mulAfter}`,
        });
      }
    } else if (mul.mulAfter !== mul.mulBefore) {
      issues.push({
        kind: 'qaMul',
        seed,
        difficulty,
        detail: `QA 無効なのに incidentRateMul が変わった q=${mul.quarter} s=${mul.sprintIndex}`,
      });
    }
  }
  return issues;
}

export function playThemeYRun(
  seed: string,
  difficulty: ThemeYDifficulty,
  condition: ThemeYCondition,
): {
  log: RunLog;
  result: ThemeYRunResult;
  fingerprint: ThemeYFingerprint;
  issues: ThemeYIntegrityIssue[];
} {
  const issues: ThemeYIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeYInspect | null;
    budget: number;
    rosterIds: string[];
    rosterNextId: number;
    contractCount: number;
  } = {
    inspect: null,
    budget: 0,
    rosterIds: [],
    rosterNextId: 0,
    contractCount: 0,
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeYMenu(conditionMenu(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeYInspect();
    captured.inspect = inspect;
    captured.contractCount =
      condition === 'always-temp-reviewer'
        ? inspect.tempCount
        : condition === 'always-external-qa'
          ? inspect.qaCount
          : 0;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, {
        phase: snap.phase,
        status: snap.status,
        quarterReview: snap.quarterReview,
        sprint: snap.sprint
          ? {
              cardEffects: snap.sprint.cardEffects,
            }
          : null,
      }),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_Y_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (inspect.rngConsumed) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: 'ラン終了時に契約 RNG 消費フラグが立っていた',
      });
    }
    if (
      inspect.tempPresent ||
      inspect.rosterIds.includes(THEME_Y_MEMBER_ID) ||
      inspect.teamRosterIds.includes(THEME_Y_MEMBER_ID) ||
      captured.rosterIds.includes(THEME_Y_MEMBER_ID)
    ) {
      issues.push({
        kind: 'rosterLeak',
        seed,
        difficulty,
        detail: 'ラン終了時に臨時メンバーが永続ロスターへ残留した',
      });
    }
    return {
      log,
      result: runResultFromLog(log, condition, captured.contractCount),
      fingerprint: fingerprintFromLog(log, {
        budget: captured.budget,
        rosterIds: captured.rosterIds,
        rosterNextId: captured.rosterNextId,
      }),
      issues,
    };
  } finally {
    proto.startRun = originalStartRun;
    proto.snapshot = originalSnapshot;
  }
}

function throwIfIssues(label: string, issues: ThemeYIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeYGate1(baselineFingerprints: ThemeYFingerprint[]): ThemeYGate1Result {
  const issues: ThemeYIntegrityIssue[] = [];
  const fingerprints: ThemeYFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_Y_DIFFICULTIES.length * THEME_Y_EVAL_SEEDS.length;

  for (const difficulty of THEME_Y_DIFFICULTIES) {
    for (const seed of THEME_Y_EVAL_SEEDS) {
      const played = playThemeYRun(seed, difficulty, 'neither');
      issues.push(...played.issues);
      fingerprints.push(played.fingerprint);
      const expected = baseline.get(`${difficulty}:${seed}`);
      if (!expected) {
        issues.push({
          kind: 'baselineMismatch',
          seed,
          difficulty,
          detail: 'origin/main の指紋が無い',
        });
        continue;
      }
      if (!fingerprintsEqual(played.fingerprint, expected)) {
        issues.push({
          kind: 'baselineMismatch',
          seed,
          difficulty,
          detail: `neither が origin/main と不一致\nexpected=${JSON.stringify(expected)}\nactual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('gate1 failed', issues);
  if (matched !== total) {
    throw new Error(`gate1 failed: ${matched}/${total}`);
  }
  return { matched, total, fingerprints };
}

export function runThemeYGate2(): ThemeYGate2Result {
  const issues: ThemeYIntegrityIssue[] = [];
  for (const difficulty of THEME_Y_DIFFICULTIES) {
    for (const seed of THEME_Y_HAND_SEEDS) {
      for (const condition of THEME_Y_CONDITIONS) {
        const played = playThemeYRun(seed, difficulty, condition);
        issues.push(...played.issues);
      }
    }
  }
  const unique = [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
  const rosterLeak = unique.filter((issue) => issue.kind === 'rosterLeak').length;
  const rngConsumed = unique.filter((issue) => issue.kind === 'rngConsumed').length;
  const tempViolations = unique.filter((issue) => issue.kind === 'tempRule').length;
  const qaViolations = unique.filter((issue) => issue.kind === 'qaRule').length;
  const qaMulViolations = unique.filter((issue) => issue.kind === 'qaMul').length;
  const exclusiveViolations = unique.filter(
    (issue) => issue.kind === 'exclusive' || issue.kind === 'contractOnNeither',
  ).length;
  throwIfIssues('gate2 failed', unique);
  return {
    rosterLeak,
    rngConsumed,
    tempViolations,
    qaViolations,
    qaMulViolations,
    exclusiveViolations,
    issues: unique,
  };
}

export function runThemeYGate3(): ThemeYGate3Result {
  const issues: ThemeYIntegrityIssue[] = [];
  const lines: { key: string; expected: string; actual: string }[] = [];
  let matched = 0;
  const total = THEME_Y_DIFFICULTIES.length * THEME_Y_HAND_SEEDS.length * THEME_Y_CONDITIONS.length;

  for (const difficulty of THEME_Y_DIFFICULTIES) {
    for (const seed of THEME_Y_HAND_SEEDS) {
      for (const condition of THEME_Y_CONDITIONS) {
        const played = playThemeYRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_Y_HAND_EXPECTED[key];
        const actual = formatThemeYRun(played.result);
        lines.push({ key, expected: expected ?? '', actual });
        if (!expected || actual !== expected) {
          issues.push({
            kind: 'handMismatch',
            seed,
            difficulty,
            detail: `${condition} expected=${expected ?? '(missing)'} actual=${actual}`,
          });
          continue;
        }
        matched += 1;
      }
    }
  }

  throwIfIssues('gate3 failed', issues);
  if (matched !== total) {
    throw new Error(`gate3 failed: ${matched}/${total}`);
  }
  return { matched, total, lines };
}

export function evaluateThemeY(): {
  runs: ThemeYRunResult[];
  pairsTvV: ThemeYPairResult[];
  pairsTvNeither: ThemeYPairResult[];
  pairsVvNeither: ThemeYPairResult[];
} {
  const runs: ThemeYRunResult[] = [];
  const pairsTvV: ThemeYPairResult[] = [];
  const pairsTvNeither: ThemeYPairResult[] = [];
  const pairsVvNeither: ThemeYPairResult[] = [];
  const issues: ThemeYIntegrityIssue[] = [];

  for (const difficulty of THEME_Y_DIFFICULTIES) {
    for (const seed of THEME_Y_EVAL_SEEDS) {
      const temp = playThemeYRun(seed, difficulty, 'always-temp-reviewer');
      const qa = playThemeYRun(seed, difficulty, 'always-external-qa');
      const neither = playThemeYRun(seed, difficulty, 'neither');
      issues.push(...temp.issues, ...qa.issues, ...neither.issues);
      runs.push(temp.result, qa.result, neither.result);
      pairsTvV.push(compareThemeYPair(temp.result, qa.result));
      pairsTvNeither.push(compareThemeYPair(temp.result, neither.result));
      pairsVvNeither.push(compareThemeYPair(qa.result, neither.result));
    }
  }

  throwIfIssues('eval integrity failed', issues);
  return { runs, pairsTvV, pairsTvNeither, pairsVvNeither };
}

export function summarizeThemeY(
  runs: ThemeYRunResult[],
  pairsTvV: ThemeYPairResult[],
  pairsTvNeither: ThemeYPairResult[],
  pairsVvNeither: ThemeYPairResult[],
) {
  const byDifficulty = (difficulty: ThemeYDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const wins = (condition: ThemeYCondition) =>
      subset.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const avgContracts = (condition: ThemeYCondition) => {
      const rows = subset.filter((run) => run.condition === condition);
      if (rows.length === 0) return 0;
      return rows.reduce((sum, run) => sum + run.contractCount, 0) / rows.length;
    };
    return {
      tempWins: wins('always-temp-reviewer'),
      qaWins: wins('always-external-qa'),
      neitherWins: wins('neither'),
      tVsV: summarizePairs(
        pairsTvV.filter((pair) => pair.difficulty === difficulty),
        'always-temp-reviewer',
        'always-external-qa',
      ),
      tVsNeither: summarizePairs(
        pairsTvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-temp-reviewer',
        'neither',
      ),
      vVsNeither: summarizePairs(
        pairsVvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-external-qa',
        'neither',
      ),
      avgTempContracts: avgContracts('always-temp-reviewer'),
      avgQaContracts: avgContracts('always-external-qa'),
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
