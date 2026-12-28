/**
 * テーマU 検証ランナー。
 * skilledNoHire で always-oncall / no-oncall を回し、必須ゲート違反があれば例外で止める。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeUPair,
  formatHandCalcLine,
  summarizePairs,
  type ThemeUCondition,
  type ThemeUDifficulty,
  type ThemeUPairResult,
  type ThemeURunResult,
} from './compare';
import { setThemeUOncallMode, type ThemeUOncallMode } from './runtime';

export const THEME_U_HAND_SEEDS = ['rd-tu-1', 'rd-tu-2', 'rd-tu-3'] as const;
export const THEME_U_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tu-eval-${i + 1}`);
export const THEME_U_DIFFICULTIES: ThemeUDifficulty[] = ['easy', 'normal'];
export const THEME_U_CONDITIONS: ThemeUCondition[] = ['always-oncall', 'no-oncall'];
export const THEME_U_POLICY = 'skilledNoHire';

/** 手計算シード先頭 3 件の期待値。独立 16 seed の前に全項目一致を要求する。 */
export const THEME_U_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tu-1:always-oncall': 'won/-/Q2/sp12/10539/cnt2',
  'easy:rd-tu-1:no-oncall': 'won/-/Q2/sp12/10594/cnt0',
  'easy:rd-tu-2:always-oncall': 'lost/seniorBurnout/Q5/sp28/25148/cnt3',
  'easy:rd-tu-2:no-oncall': 'lost/seniorBurnout/Q8/sp44/30863/cnt0',
  'easy:rd-tu-3:always-oncall': 'won/-/Q1/sp6/5427/cnt1',
  'easy:rd-tu-3:no-oncall': 'lost/seniorBurnout/Q3/sp14/12803/cnt0',
  'normal:rd-tu-1:always-oncall': 'won/-/Q2/sp12/9420/cnt2',
  'normal:rd-tu-1:no-oncall': 'won/-/Q2/sp12/9247/cnt0',
  'normal:rd-tu-2:always-oncall': 'lost/seniorBurnout/Q5/sp28/18196/cnt2',
  'normal:rd-tu-2:no-oncall': 'lost/seniorBurnout/Q1/sp3/1936/cnt0',
  'normal:rd-tu-3:always-oncall': 'lost/seniorBurnout/Q2/sp8/6052/cnt2',
  'normal:rd-tu-3:no-oncall': 'lost/seniorBurnout/Q2/sp8/6034/cnt0',
};

export interface ThemeUFingerprint {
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

export interface ThemeUIntegrityIssue {
  kind:
    'baselineMismatch' | 'rngConsumed' | 'rosterChanged' | 'oncallOnNoOncall' | 'handCalcMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeUGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeUFingerprint[];
}

export interface ThemeUGate2Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMode(condition: ThemeUCondition): ThemeUOncallMode {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeUFingerprint {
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

export function fingerprintsEqual(a: ThemeUFingerprint, b: ThemeUFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeUCondition,
  oncallCount: number,
): ThemeURunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeUDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    oncallCount,
  };
}

export function playThemeURun(
  seed: string,
  difficulty: ThemeUDifficulty,
  condition: ThemeUCondition,
): {
  log: RunLog;
  result: ThemeURunResult;
  fingerprint: ThemeUFingerprint;
  issues: ThemeUIntegrityIssue[];
} {
  setThemeUOncallMode(conditionMode(condition));
  const issues: ThemeUIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ReturnType<RunEngine['themeUInspect']> | null;
    budget: number;
    rosterIds: string[];
    rosterNextId: number;
    initialRosterIds: string[] | null;
    initialRosterNextId: number | null;
    oncallCount: number;
  } = {
    inspect: null,
    budget: 0,
    rosterIds: [],
    rosterNextId: 0,
    initialRosterIds: null,
    initialRosterNextId: null,
    oncallCount: 0,
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    if (captured.initialRosterIds === null) {
      captured.initialRosterIds = [...captured.rosterIds];
      captured.initialRosterNextId = captured.rosterNextId;
    }
    const inspect = this.themeUInspect();
    captured.inspect = inspect;
    captured.oncallCount = inspect.purchaseCount;
    if (inspect.rngConsumedByOncall) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: '外注判定が sprintRng を消費した',
      });
    }
    if (condition === 'no-oncall' && inspect.purchaseCount > 0) {
      issues.push({
        kind: 'oncallOnNoOncall',
        seed,
        difficulty,
        detail: 'no-oncall なのに外注が発生した',
      });
    }
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_U_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (inspect.rngConsumedByOncall) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: 'ラン終了時に外注 RNG 消費フラグが立っていた',
      });
    }
    return {
      log,
      result: runResultFromLog(log, condition, captured.oncallCount),
      fingerprint: fingerprintFromLog(log, {
        budget: captured.budget,
        rosterIds: captured.rosterIds,
        rosterNextId: captured.rosterNextId,
      }),
      issues,
    };
  } finally {
    proto.snapshot = originalSnapshot;
    setThemeUOncallMode('off');
  }
}

function throwIfIssues(label: string, issues: ThemeUIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const summary = issues
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeUGate1(baselineFingerprints: ThemeUFingerprint[]): ThemeUGate1Result {
  const issues: ThemeUIntegrityIssue[] = [];
  const fingerprints: ThemeUFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_U_DIFFICULTIES.length * THEME_U_SEEDS.length;

  for (const difficulty of THEME_U_DIFFICULTIES) {
    for (const seed of THEME_U_SEEDS) {
      const played = playThemeURun(seed, difficulty, 'no-oncall');
      issues.push(...played.issues);
      fingerprints.push(played.fingerprint);
      const expected = baseline.get(`${difficulty}:${seed}`);
      if (!expected) {
        issues.push({
          kind: 'baselineMismatch',
          seed,
          difficulty,
          detail: 'origin/main の指紋が欠落',
        });
        continue;
      }
      if (!fingerprintsEqual(expected, played.fingerprint)) {
        issues.push({
          kind: 'baselineMismatch',
          seed,
          difficulty,
          detail: `no-oncall が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      if (JSON.stringify(expected.rosterIds) !== JSON.stringify(played.fingerprint.rosterIds)) {
        issues.push({
          kind: 'rosterChanged',
          seed,
          difficulty,
          detail: 'no-oncall の最終ロスターが origin/main と不一致',
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('テーマU 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマU 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, fingerprints };
}

export function runThemeUGate2(): ThemeUGate2Result {
  const issues: ThemeUIntegrityIssue[] = [];
  const lines: ThemeUGate2Result['lines'] = [];
  let matched = 0;
  const total = THEME_U_DIFFICULTIES.length * THEME_U_HAND_SEEDS.length * THEME_U_CONDITIONS.length;

  for (const difficulty of THEME_U_DIFFICULTIES) {
    for (const seed of THEME_U_HAND_SEEDS) {
      for (const condition of THEME_U_CONDITIONS) {
        const played = playThemeURun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_U_HAND_EXPECTED[key];
        const actual = formatHandCalcLine(played.result);
        lines.push({ key, expected: expected ?? '', actual });
        if (!expected) {
          issues.push({
            kind: 'handCalcMismatch',
            seed,
            difficulty,
            detail: `期待値が未定義: ${key}`,
          });
          continue;
        }
        if (actual !== expected) {
          issues.push({
            kind: 'handCalcMismatch',
            seed,
            difficulty,
            detail: `${condition} 期待=${expected} 実際=${actual}`,
          });
          continue;
        }
        matched += 1;
      }
    }
  }

  throwIfIssues('テーマU 必須ゲート2（手計算シード rd-tu-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマU 必須ゲート2 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeU(options: { baselineFingerprints: ThemeUFingerprint[] }): {
  gate1: ThemeUGate1Result;
  gate2: ThemeUGate2Result;
  runs: ThemeURunResult[];
  pairs: ThemeUPairResult[];
} {
  const gate1 = runThemeUGate1(options.baselineFingerprints);
  const gate2 = runThemeUGate2();

  const runs: ThemeURunResult[] = [];
  const byKey = new Map<string, ThemeURunResult>();
  const issues: ThemeUIntegrityIssue[] = [];

  for (const difficulty of THEME_U_DIFFICULTIES) {
    for (const seed of THEME_U_SEEDS) {
      for (const condition of THEME_U_CONDITIONS) {
        const played = playThemeURun(seed, difficulty, condition);
        issues.push(...played.issues);
        runs.push(played.result);
        byKey.set(`${difficulty}:${seed}:${condition}`, played.result);
      }
    }
  }
  throwIfIssues('テーマU 本検証の整合性確認に失敗した', issues);

  const pairs: ThemeUPairResult[] = [];
  for (const difficulty of THEME_U_DIFFICULTIES) {
    for (const seed of THEME_U_SEEDS) {
      const alwaysOncall = byKey.get(`${difficulty}:${seed}:always-oncall`);
      const noOncall = byKey.get(`${difficulty}:${seed}:no-oncall`);
      if (!alwaysOncall || !noOncall) {
        throw new Error(`ペアが欠落: ${difficulty} ${seed}`);
      }
      pairs.push(compareThemeUPair(alwaysOncall, noOncall));
    }
  }

  return { gate1, gate2, runs, pairs };
}

export function summarizeThemeU(runs: ThemeURunResult[], pairs: ThemeUPairResult[]) {
  const byDifficulty = (difficulty: ThemeUDifficulty) => {
    const subsetRuns = runs.filter((run) => run.difficulty === difficulty);
    const subsetPairs = pairs.filter((pair) => pair.difficulty === difficulty);
    const wins = (condition: ThemeUCondition) =>
      subsetRuns.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const oncalls = subsetRuns.filter((run) => run.condition === 'always-oncall');
    const avgOncall =
      oncalls.reduce((sum, run) => sum + run.oncallCount, 0) / Math.max(1, oncalls.length);
    return {
      difficulty,
      wins: {
        alwaysOncall: wins('always-oncall'),
        noOncall: wins('no-oncall'),
        n: THEME_U_SEEDS.length,
      },
      pairs: summarizePairs(subsetPairs),
      averageOncallCount: Math.round(avgOncall * 1000) / 1000,
    };
  };
  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
