/**
 * テーマX 検証ランナー。
 * skilledNoHire で always-qa / always-oncall / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine, type ThemeXInspect, type ThemeXMenu } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeXPair,
  formatThemeXRun,
  summarizePairs,
  type ThemeXCondition,
  type ThemeXDifficulty,
  type ThemeXPairResult,
  type ThemeXRunResult,
} from './compare';

export { formatThemeXRun } from './compare';

export const THEME_X_HAND_SEEDS = ['rd-tx-1', 'rd-tx-2', 'rd-tx-3'] as const;
export const THEME_X_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tx-eval-${i + 1}`);
export const THEME_X_DIFFICULTIES: ThemeXDifficulty[] = ['easy', 'normal'];
export const THEME_X_CONDITIONS: ThemeXCondition[] = ['always-qa', 'always-oncall', 'neither'];
export const THEME_X_POLICY = 'skilledNoHire';
export const THEME_X_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';
export const THEME_X_CONTRACT_COST = 12;
export const THEME_X_QA_INCIDENT_RATE_MUL = 0.65;

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_X_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tx-1:always-qa': 'lost/kpiMissed/Q7/sp42/29950/cnt4',
  'easy:rd-tx-1:always-oncall': 'lost/kpiMissed/Q7/sp42/29763/cnt4',
  'easy:rd-tx-1:neither': 'lost/seniorBurnout/Q1/sp5/4464/cnt0',
  'easy:rd-tx-2:always-qa': 'lost/seniorBurnout/Q6/sp35/29993/cnt3',
  'easy:rd-tx-2:always-oncall': 'lost/seniorBurnout/Q3/sp14/12827/cnt3',
  'easy:rd-tx-2:neither': 'lost/seniorBurnout/Q8/sp48/34846/cnt0',
  'easy:rd-tx-3:always-qa': 'won/-/Q1/sp6/5413/cnt1',
  'easy:rd-tx-3:always-oncall': 'lost/kpiMissed/Q5/sp30/27766/cnt2',
  'easy:rd-tx-3:neither': 'lost/seniorBurnout/Q8/sp45/35391/cnt0',
  'normal:rd-tx-1:always-qa': 'lost/seniorBurnout/Q3/sp13/9949/cnt2',
  'normal:rd-tx-1:always-oncall': 'lost/seniorBurnout/Q3/sp14/10398/cnt2',
  'normal:rd-tx-1:neither': 'lost/seniorBurnout/Q1/sp6/4311/cnt0',
  'normal:rd-tx-2:always-qa': 'lost/kpiMissed/Q5/sp30/20578/cnt2',
  'normal:rd-tx-2:always-oncall': 'lost/kpiMissed/Q5/sp30/20492/cnt2',
  'normal:rd-tx-2:neither': 'lost/seniorBurnout/Q3/sp14/11173/cnt0',
  'normal:rd-tx-3:always-qa': 'lost/seniorBurnout/Q1/sp3/2178/cnt1',
  'normal:rd-tx-3:always-oncall': 'lost/seniorBurnout/Q5/sp25/16110/cnt1',
  'normal:rd-tx-3:neither': 'lost/seniorBurnout/Q1/sp3/2187/cnt0',
};

export interface ThemeXFingerprint {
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

export interface ThemeXIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'rngConsumed'
    | 'qaRule'
    | 'oncallRule'
    | 'qaMul'
    | 'autoContainHp'
    | 'exclusive'
    | 'contractOnNeither'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeXGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeXFingerprint[];
}

export interface ThemeXGate2Result {
  qaViolations: number;
  oncallViolations: number;
  qaMulViolations: number;
  autoContainHpViolations: number;
  rngConsumed: number;
  exclusiveViolations: number;
  issues: ThemeXIntegrityIssue[];
}

export interface ThemeXGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMenu(condition: ThemeXCondition): ThemeXMenu {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeXFingerprint {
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

export function fingerprintsEqual(a: ThemeXFingerprint, b: ThemeXFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeXCondition,
  contractCount: number,
): ThemeXRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeXDifficulty,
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

function collectInspectIssues(
  seed: string,
  difficulty: ThemeXDifficulty,
  condition: ThemeXCondition,
  inspect: ThemeXInspect,
  snap: {
    sprint: {
      themeXOncallActive?: boolean;
      fireEvents: { kind: string; hpCost?: number }[];
      cardEffects: { incidentRateMul: number };
    } | null;
  },
): ThemeXIntegrityIssue[] {
  const issues: ThemeXIntegrityIssue[] = [];
  if (inspect.rngConsumed) {
    issues.push({
      kind: 'rngConsumed',
      seed,
      difficulty,
      detail: `${condition} の契約判定が sprintRng を消費した`,
    });
  }
  if (inspect.qaActive && inspect.oncallActive) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: '外部 QA 支援とオンコール外注が同一時点で同時に有効',
    });
  }
  if (
    inspect.qaQuarter !== null &&
    inspect.oncallQuarter !== null &&
    inspect.qaQuarter === inspect.oncallQuarter
  ) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: `同一四半期に QA とオンコールが両方有効 q=${inspect.qaQuarter}`,
    });
  }
  if (condition === 'neither' && (inspect.qaCount > 0 || inspect.oncallCount > 0)) {
    issues.push({
      kind: 'contractOnNeither',
      seed,
      difficulty,
      detail: 'neither なのに契約が発生した',
    });
  }
  if (condition !== 'always-qa' && inspect.qaCount > 0) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: `${condition} なのに外部 QA 支援が発生した`,
    });
  }
  if (condition !== 'always-oncall' && inspect.oncallCount > 0) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: `${condition} なのにオンコール外注が発生した`,
    });
  }
  if (snap.sprint) {
    if (inspect.oncallActive && snap.sprint.themeXOncallActive !== true) {
      issues.push({
        kind: 'oncallRule',
        seed,
        difficulty,
        detail: 'オンコール有効なのにスプリントへフラグが載っていない',
      });
    }
    if (!inspect.oncallActive && snap.sprint.themeXOncallActive) {
      issues.push({
        kind: 'exclusive',
        seed,
        difficulty,
        detail: 'オンコール無効なのにスプリントフラグが立っている',
      });
    }
    if (inspect.oncallActive) {
      for (const event of snap.sprint.fireEvents) {
        if (event.kind === 'auto-contain' && event.hpCost !== 0) {
          issues.push({
            kind: 'autoContainHp',
            seed,
            difficulty,
            detail: `オンコール中の自動鎮火 HP が 0 ではない hpCost=${event.hpCost}`,
          });
        }
      }
    }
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
    const ruleKind = decision.kind === 'qa' ? 'qaRule' : 'oncallRule';
    if (decision.bought) {
      if (decision.sprintIndex !== 1) {
        issues.push({
          kind: ruleKind,
          seed,
          difficulty,
          detail: `${decision.kind} 購入が s1 以外で発生 q=${decision.quarter} s=${decision.sprintIndex}`,
        });
      }
      if (decision.budgetBefore - decision.budgetAfter !== THEME_X_CONTRACT_COST) {
        issues.push({
          kind: ruleKind,
          seed,
          difficulty,
          detail: `${decision.kind} 支払が 12 ではない before=${decision.budgetBefore} after=${decision.budgetAfter}`,
        });
      }
      if (!(decision.budgetBefore - THEME_X_CONTRACT_COST > 15)) {
        issues.push({
          kind: ruleKind,
          seed,
          difficulty,
          detail: `${decision.kind} 購入条件違反 budgetBefore=${decision.budgetBefore}`,
        });
      }
    }
    if (
      decision.decided &&
      decision.budgetBefore - THEME_X_CONTRACT_COST > 15 &&
      !decision.bought
    ) {
      issues.push({
        kind: ruleKind,
        seed,
        difficulty,
        detail: `budget>27 なのに ${decision.kind} 未購入 q=${decision.quarter}`,
      });
    }
    if (decision.decided && decision.sprintIndex !== 1) {
      issues.push({
        kind: ruleKind,
        seed,
        difficulty,
        detail: `${decision.kind} 判定が s1 以外で発生 q=${decision.quarter} s=${decision.sprintIndex}`,
      });
    }
  }
  for (const mul of inspect.sprintMuls) {
    if (mul.qaActive) {
      if (mul.mulAfter !== mul.mulBefore * THEME_X_QA_INCIDENT_RATE_MUL) {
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

export function playThemeXRun(
  seed: string,
  difficulty: ThemeXDifficulty,
  condition: ThemeXCondition,
): {
  log: RunLog;
  result: ThemeXRunResult;
  fingerprint: ThemeXFingerprint;
  issues: ThemeXIntegrityIssue[];
} {
  const issues: ThemeXIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeXInspect | null;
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
    this.setThemeXMenu(conditionMenu(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeXInspect();
    captured.inspect = inspect;
    captured.contractCount =
      condition === 'always-qa'
        ? inspect.qaCount
        : condition === 'always-oncall'
          ? inspect.oncallCount
          : 0;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, {
        sprint: snap.sprint
          ? {
              themeXOncallActive: snap.sprint.themeXOncallActive,
              fireEvents: snap.sprint.fireEvents,
              cardEffects: snap.sprint.cardEffects,
            }
          : null,
      }),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_X_POLICY);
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

function throwIfIssues(label: string, issues: ThemeXIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeXGate1(baselineFingerprints: ThemeXFingerprint[]): ThemeXGate1Result {
  const issues: ThemeXIntegrityIssue[] = [];
  const fingerprints: ThemeXFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_X_DIFFICULTIES.length * THEME_X_EVAL_SEEDS.length;

  for (const difficulty of THEME_X_DIFFICULTIES) {
    for (const seed of THEME_X_EVAL_SEEDS) {
      const played = playThemeXRun(seed, difficulty, 'neither');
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

export function runThemeXGate2(): ThemeXGate2Result {
  const issues: ThemeXIntegrityIssue[] = [];
  for (const difficulty of THEME_X_DIFFICULTIES) {
    for (const seed of THEME_X_HAND_SEEDS) {
      for (const condition of THEME_X_CONDITIONS) {
        const played = playThemeXRun(seed, difficulty, condition);
        issues.push(...played.issues);
      }
    }
  }
  const unique = [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
  const qaViolations = unique.filter((issue) => issue.kind === 'qaRule').length;
  const oncallViolations = unique.filter((issue) => issue.kind === 'oncallRule').length;
  const qaMulViolations = unique.filter((issue) => issue.kind === 'qaMul').length;
  const autoContainHpViolations = unique.filter((issue) => issue.kind === 'autoContainHp').length;
  const rngConsumed = unique.filter((issue) => issue.kind === 'rngConsumed').length;
  const exclusiveViolations = unique.filter(
    (issue) => issue.kind === 'exclusive' || issue.kind === 'contractOnNeither',
  ).length;
  throwIfIssues('gate2 failed', unique);
  return {
    qaViolations,
    oncallViolations,
    qaMulViolations,
    autoContainHpViolations,
    rngConsumed,
    exclusiveViolations,
    issues: unique,
  };
}

export function runThemeXGate3(): ThemeXGate3Result {
  const issues: ThemeXIntegrityIssue[] = [];
  const lines: { key: string; expected: string; actual: string }[] = [];
  let matched = 0;
  const total = THEME_X_DIFFICULTIES.length * THEME_X_HAND_SEEDS.length * THEME_X_CONDITIONS.length;

  for (const difficulty of THEME_X_DIFFICULTIES) {
    for (const seed of THEME_X_HAND_SEEDS) {
      for (const condition of THEME_X_CONDITIONS) {
        const played = playThemeXRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_X_HAND_EXPECTED[key];
        const actual = formatThemeXRun(played.result);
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

export function evaluateThemeX(): {
  runs: ThemeXRunResult[];
  pairsVvU: ThemeXPairResult[];
  pairsVvNeither: ThemeXPairResult[];
  pairsUvNeither: ThemeXPairResult[];
} {
  const runs: ThemeXRunResult[] = [];
  const pairsVvU: ThemeXPairResult[] = [];
  const pairsVvNeither: ThemeXPairResult[] = [];
  const pairsUvNeither: ThemeXPairResult[] = [];
  const issues: ThemeXIntegrityIssue[] = [];

  for (const difficulty of THEME_X_DIFFICULTIES) {
    for (const seed of THEME_X_EVAL_SEEDS) {
      const qa = playThemeXRun(seed, difficulty, 'always-qa');
      const oncall = playThemeXRun(seed, difficulty, 'always-oncall');
      const neither = playThemeXRun(seed, difficulty, 'neither');
      issues.push(...qa.issues, ...oncall.issues, ...neither.issues);
      runs.push(qa.result, oncall.result, neither.result);
      pairsVvU.push(compareThemeXPair(qa.result, oncall.result));
      pairsVvNeither.push(compareThemeXPair(qa.result, neither.result));
      pairsUvNeither.push(compareThemeXPair(oncall.result, neither.result));
    }
  }

  throwIfIssues('eval integrity failed', issues);
  return { runs, pairsVvU, pairsVvNeither, pairsUvNeither };
}

export function summarizeThemeX(
  runs: ThemeXRunResult[],
  pairsVvU: ThemeXPairResult[],
  pairsVvNeither: ThemeXPairResult[],
  pairsUvNeither: ThemeXPairResult[],
) {
  const byDifficulty = (difficulty: ThemeXDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const wins = (condition: ThemeXCondition) =>
      subset.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const avgContracts = (condition: ThemeXCondition) => {
      const rows = subset.filter((run) => run.condition === condition);
      if (rows.length === 0) return 0;
      return rows.reduce((sum, run) => sum + run.contractCount, 0) / rows.length;
    };
    return {
      qaWins: wins('always-qa'),
      oncallWins: wins('always-oncall'),
      neitherWins: wins('neither'),
      vVsU: summarizePairs(
        pairsVvU.filter((pair) => pair.difficulty === difficulty),
        'always-qa',
        'always-oncall',
      ),
      vVsNeither: summarizePairs(
        pairsVvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-qa',
        'neither',
      ),
      uVsNeither: summarizePairs(
        pairsUvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-oncall',
        'neither',
      ),
      avgQaContracts: avgContracts('always-qa'),
      avgOncallContracts: avgContracts('always-oncall'),
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
