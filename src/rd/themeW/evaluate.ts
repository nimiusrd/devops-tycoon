/**
 * テーマW 検証ランナー。
 * skilledNoHire で always-temp-reviewer / always-oncall / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine, type ThemeWInspect, type ThemeWMenu } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeWPair,
  formatThemeWRun,
  summarizePairs,
  type ThemeWCondition,
  type ThemeWDifficulty,
  type ThemeWPairResult,
  type ThemeWRunResult,
} from './compare';

export { formatThemeWRun } from './compare';

export const THEME_W_HAND_SEEDS = ['rd-tw-1', 'rd-tw-2', 'rd-tw-3'] as const;
export const THEME_W_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tw-eval-${i + 1}`);
export const THEME_W_DIFFICULTIES: ThemeWDifficulty[] = ['easy', 'normal'];
export const THEME_W_CONDITIONS: ThemeWCondition[] = [
  'always-temp-reviewer',
  'always-oncall',
  'neither',
];
export const THEME_W_POLICY = 'skilledNoHire';
export const THEME_W_MEMBER_ID = 'theme-t-temp';
export const THEME_W_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';
export const THEME_W_TEMP_COST = 10;
export const THEME_W_ONCALL_COST = 12;

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_W_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tw-1:always-temp-reviewer': 'lost/seniorBurnout/Q1/sp6/5489/cnt1',
  'easy:rd-tw-1:always-oncall': 'lost/seniorBurnout/Q3/sp15/12693/cnt2',
  'easy:rd-tw-1:neither': 'lost/seniorBurnout/Q1/sp2/1719/cnt0',
  'easy:rd-tw-2:always-temp-reviewer': 'lost/seniorBurnout/Q1/sp6/5684/cnt1',
  'easy:rd-tw-2:always-oncall': 'lost/seniorBurnout/Q3/sp13/11599/cnt3',
  'easy:rd-tw-2:neither': 'lost/seniorBurnout/Q3/sp13/11384/cnt0',
  'easy:rd-tw-3:always-temp-reviewer': 'lost/seniorBurnout/Q1/sp4/3527/cnt1',
  'easy:rd-tw-3:always-oncall': 'lost/seniorBurnout/Q4/sp21/17825/cnt3',
  'easy:rd-tw-3:neither': 'lost/seniorBurnout/Q3/sp15/12777/cnt0',
  'normal:rd-tw-1:always-temp-reviewer': 'lost/seniorBurnout/Q2/sp8/6033/cnt2',
  'normal:rd-tw-1:always-oncall': 'lost/seniorBurnout/Q2/sp12/8967/cnt1',
  'normal:rd-tw-1:neither': 'lost/seniorBurnout/Q1/sp3/2057/cnt0',
  'normal:rd-tw-2:always-temp-reviewer': 'lost/seniorBurnout/Q3/sp13/10038/cnt2',
  'normal:rd-tw-2:always-oncall': 'lost/seniorBurnout/Q3/sp13/9516/cnt2',
  'normal:rd-tw-2:neither': 'lost/seniorBurnout/Q3/sp13/9614/cnt0',
  'normal:rd-tw-3:always-temp-reviewer': 'lost/seniorBurnout/Q5/sp29/18996/cnt3',
  'normal:rd-tw-3:always-oncall': 'lost/seniorBurnout/Q3/sp16/11881/cnt2',
  'normal:rd-tw-3:neither': 'lost/seniorBurnout/Q4/sp21/15474/cnt0',
};

export interface ThemeWFingerprint {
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

export interface ThemeWIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'rngConsumed'
    | 'rosterLeak'
    | 'oncallRule'
    | 'tempRule'
    | 'exclusive'
    | 'contractOnNeither'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeWGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeWFingerprint[];
}

export interface ThemeWGate2Result {
  rosterLeak: number;
  rngConsumed: number;
  oncallViolations: number;
  exclusiveViolations: number;
  issues: ThemeWIntegrityIssue[];
}

export interface ThemeWGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMenu(condition: ThemeWCondition): ThemeWMenu {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeWFingerprint {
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

export function fingerprintsEqual(a: ThemeWFingerprint, b: ThemeWFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeWCondition,
  contractCount: number,
): ThemeWRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeWDifficulty,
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
  difficulty: ThemeWDifficulty,
  condition: ThemeWCondition,
  inspect: ThemeWInspect,
  snap: {
    phase: string;
    status: string;
    quarterReview: unknown;
  },
): ThemeWIntegrityIssue[] {
  const issues: ThemeWIntegrityIssue[] = [];
  if (inspect.rngConsumed) {
    issues.push({
      kind: 'rngConsumed',
      seed,
      difficulty,
      detail: `${condition} の契約判定が sprintRng を消費した`,
    });
  }
  if (inspect.tempPresent && inspect.oncallActive) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: '臨時契約メンバーとオンコール外注が同一時点で同時に有効',
    });
  }
  if (condition === 'neither' && (inspect.tempCount > 0 || inspect.oncallCount > 0)) {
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
  if (condition !== 'always-oncall' && inspect.oncallCount > 0) {
    issues.push({
      kind: 'exclusive',
      seed,
      difficulty,
      detail: `${condition} なのにオンコール外注が発生した`,
    });
  }
  if (
    contractorMustBeGone(snap.phase, snap.status, snap.quarterReview) &&
    (inspect.tempPresent ||
      inspect.rosterIds.includes(THEME_W_MEMBER_ID) ||
      inspect.teamRosterIds.includes(THEME_W_MEMBER_ID))
  ) {
    issues.push({
      kind: 'rosterLeak',
      seed,
      difficulty,
      detail: `終端または四半期境界で臨時メンバーが残留 phase=${snap.phase} status=${snap.status}`,
    });
  }
  for (const decision of inspect.decisions) {
    if (decision.kind === 'oncall' && decision.bought) {
      if (decision.sprintIndex !== 1) {
        issues.push({
          kind: 'oncallRule',
          seed,
          difficulty,
          detail: `オンコール購入が s1 以外で発生 q=${decision.quarter} s=${decision.sprintIndex}`,
        });
      }
      if (decision.budgetBefore - decision.budgetAfter !== THEME_W_ONCALL_COST) {
        issues.push({
          kind: 'oncallRule',
          seed,
          difficulty,
          detail: `オンコール支払が 12 ではない before=${decision.budgetBefore} after=${decision.budgetAfter}`,
        });
      }
      if (!(decision.budgetBefore - THEME_W_ONCALL_COST > 15)) {
        issues.push({
          kind: 'oncallRule',
          seed,
          difficulty,
          detail: `オンコール購入条件違反 budgetBefore=${decision.budgetBefore}`,
        });
      }
    }
    if (
      decision.kind === 'oncall' &&
      decision.decided &&
      decision.budgetBefore - THEME_W_ONCALL_COST > 15 &&
      !decision.bought
    ) {
      issues.push({
        kind: 'oncallRule',
        seed,
        difficulty,
        detail: `budget>27 なのにオンコール未購入 q=${decision.quarter}`,
      });
    }
    if (decision.kind === 'temp' && decision.bought) {
      if (decision.budgetBefore - decision.budgetAfter !== THEME_W_TEMP_COST) {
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
  }
  return issues;
}

export function playThemeWRun(
  seed: string,
  difficulty: ThemeWDifficulty,
  condition: ThemeWCondition,
): {
  log: RunLog;
  result: ThemeWRunResult;
  fingerprint: ThemeWFingerprint;
  issues: ThemeWIntegrityIssue[];
} {
  const issues: ThemeWIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeWInspect | null;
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
    this.setThemeWMenu(conditionMenu(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeWInspect();
    captured.inspect = inspect;
    captured.contractCount =
      condition === 'always-temp-reviewer'
        ? inspect.tempCount
        : condition === 'always-oncall'
          ? inspect.oncallCount
          : 0;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, {
        phase: snap.phase,
        status: snap.status,
        quarterReview: snap.quarterReview,
      }),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_W_POLICY);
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
      inspect.rosterIds.includes(THEME_W_MEMBER_ID) ||
      inspect.teamRosterIds.includes(THEME_W_MEMBER_ID) ||
      captured.rosterIds.includes(THEME_W_MEMBER_ID)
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

function throwIfIssues(label: string, issues: ThemeWIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeWGate1(baselineFingerprints: ThemeWFingerprint[]): ThemeWGate1Result {
  const issues: ThemeWIntegrityIssue[] = [];
  const fingerprints: ThemeWFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_W_DIFFICULTIES.length * THEME_W_EVAL_SEEDS.length;

  for (const difficulty of THEME_W_DIFFICULTIES) {
    for (const seed of THEME_W_EVAL_SEEDS) {
      const played = playThemeWRun(seed, difficulty, 'neither');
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

export function runThemeWGate2(): ThemeWGate2Result {
  const issues: ThemeWIntegrityIssue[] = [];
  for (const difficulty of THEME_W_DIFFICULTIES) {
    for (const seed of THEME_W_HAND_SEEDS) {
      for (const condition of THEME_W_CONDITIONS) {
        const played = playThemeWRun(seed, difficulty, condition);
        issues.push(...played.issues);
      }
    }
  }
  const unique = [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
  const rosterLeak = unique.filter((issue) => issue.kind === 'rosterLeak').length;
  const rngConsumed = unique.filter((issue) => issue.kind === 'rngConsumed').length;
  const oncallViolations = unique.filter((issue) => issue.kind === 'oncallRule').length;
  const exclusiveViolations = unique.filter(
    (issue) => issue.kind === 'exclusive' || issue.kind === 'contractOnNeither',
  ).length;
  throwIfIssues('gate2 failed', unique);
  return {
    rosterLeak,
    rngConsumed,
    oncallViolations,
    exclusiveViolations,
    issues: unique,
  };
}

export function runThemeWGate3(): ThemeWGate3Result {
  const issues: ThemeWIntegrityIssue[] = [];
  const lines: { key: string; expected: string; actual: string }[] = [];
  let matched = 0;
  const total = THEME_W_DIFFICULTIES.length * THEME_W_HAND_SEEDS.length * THEME_W_CONDITIONS.length;

  for (const difficulty of THEME_W_DIFFICULTIES) {
    for (const seed of THEME_W_HAND_SEEDS) {
      for (const condition of THEME_W_CONDITIONS) {
        const played = playThemeWRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_W_HAND_EXPECTED[key];
        const actual = formatThemeWRun(played.result);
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

export function evaluateThemeW(): {
  runs: ThemeWRunResult[];
  pairsTvU: ThemeWPairResult[];
  pairsTvNeither: ThemeWPairResult[];
  pairsUvNeither: ThemeWPairResult[];
} {
  const runs: ThemeWRunResult[] = [];
  const pairsTvU: ThemeWPairResult[] = [];
  const pairsTvNeither: ThemeWPairResult[] = [];
  const pairsUvNeither: ThemeWPairResult[] = [];
  const issues: ThemeWIntegrityIssue[] = [];

  for (const difficulty of THEME_W_DIFFICULTIES) {
    for (const seed of THEME_W_EVAL_SEEDS) {
      const temp = playThemeWRun(seed, difficulty, 'always-temp-reviewer');
      const oncall = playThemeWRun(seed, difficulty, 'always-oncall');
      const neither = playThemeWRun(seed, difficulty, 'neither');
      issues.push(...temp.issues, ...oncall.issues, ...neither.issues);
      runs.push(temp.result, oncall.result, neither.result);
      pairsTvU.push(compareThemeWPair(temp.result, oncall.result));
      pairsTvNeither.push(compareThemeWPair(temp.result, neither.result));
      pairsUvNeither.push(compareThemeWPair(oncall.result, neither.result));
    }
  }

  throwIfIssues('eval integrity failed', issues);
  return { runs, pairsTvU, pairsTvNeither, pairsUvNeither };
}

export function summarizeThemeW(
  runs: ThemeWRunResult[],
  pairsTvU: ThemeWPairResult[],
  pairsTvNeither: ThemeWPairResult[],
  pairsUvNeither: ThemeWPairResult[],
) {
  const byDifficulty = (difficulty: ThemeWDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const wins = (condition: ThemeWCondition) =>
      subset.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const avgContracts = (condition: ThemeWCondition) => {
      const rows = subset.filter((run) => run.condition === condition);
      if (rows.length === 0) return 0;
      return rows.reduce((sum, run) => sum + run.contractCount, 0) / rows.length;
    };
    return {
      tempWins: wins('always-temp-reviewer'),
      oncallWins: wins('always-oncall'),
      neitherWins: wins('neither'),
      tVsU: summarizePairs(
        pairsTvU.filter((pair) => pair.difficulty === difficulty),
        'always-temp-reviewer',
        'always-oncall',
      ),
      tVsNeither: summarizePairs(
        pairsTvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-temp-reviewer',
        'neither',
      ),
      uVsNeither: summarizePairs(
        pairsUvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-oncall',
        'neither',
      ),
      avgTempContracts: avgContracts('always-temp-reviewer'),
      avgOncallContracts: avgContracts('always-oncall'),
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
