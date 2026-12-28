/**
 * テーマV 検証ランナー。
 * skilledNoHire で always-qa / no-qa を回し、必須ゲート違反があれば例外で止める。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeVPair,
  formatHandCalcLine,
  summarizePairs,
  type ThemeVCondition,
  type ThemeVDifficulty,
  type ThemeVPairResult,
  type ThemeVRunResult,
} from './compare';
import type { ThemeVQaMode } from './runtime';

export const THEME_V_HAND_SEEDS = ['rd-tv-1', 'rd-tv-2', 'rd-tv-3'] as const;
export const THEME_V_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tv-eval-${i + 1}`);
export const THEME_V_DIFFICULTIES: ThemeVDifficulty[] = ['easy', 'normal'];
export const THEME_V_CONDITIONS: ThemeVCondition[] = ['always-qa', 'no-qa'];
export const THEME_V_POLICY = 'skilledNoHire';

/** 手計算シード先頭 3 件の期待値。独立 16 seed の前に全項目一致を要求する。 */
export const THEME_V_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tv-1:always-qa': 'won/-/Q1/sp6/5768/cnt1',
  'easy:rd-tv-1:no-qa': 'lost/seniorBurnout/Q2/sp8/7683/cnt0',
  'easy:rd-tv-2:always-qa': 'lost/seniorBurnout/Q1/sp2/1691/cnt1',
  'easy:rd-tv-2:no-qa': 'lost/seniorBurnout/Q1/sp2/1691/cnt0',
  'easy:rd-tv-3:always-qa': 'won/-/Q2/sp12/10500/cnt2',
  'easy:rd-tv-3:no-qa': 'lost/seniorBurnout/Q1/sp4/3580/cnt0',
  'normal:rd-tv-1:always-qa': 'won/-/Q1/sp6/4741/cnt1',
  'normal:rd-tv-1:no-qa': 'won/-/Q3/sp18/14306/cnt0',
  'normal:rd-tv-2:always-qa': 'lost/seniorBurnout/Q1/sp5/3627/cnt1',
  'normal:rd-tv-2:no-qa': 'lost/seniorBurnout/Q1/sp5/3605/cnt0',
  'normal:rd-tv-3:always-qa': 'won/-/Q2/sp12/8909/cnt2',
  'normal:rd-tv-3:no-qa': 'won/-/Q2/sp12/9178/cnt0',
};

export interface ThemeVFingerprint {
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

export interface ThemeVIntegrityIssue {
  kind: 'baselineMismatch' | 'rngConsumed' | 'rosterChanged' | 'qaOnNoQa' | 'handCalcMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeVGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeVFingerprint[];
}

export interface ThemeVGate2Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMode(condition: ThemeVCondition): ThemeVQaMode {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeVFingerprint {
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

export function fingerprintsEqual(a: ThemeVFingerprint, b: ThemeVFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeVCondition,
  qaCount: number,
): ThemeVRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeVDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    qaCount,
  };
}

export function playThemeVRun(
  seed: string,
  difficulty: ThemeVDifficulty,
  condition: ThemeVCondition,
): {
  log: RunLog;
  result: ThemeVRunResult;
  fingerprint: ThemeVFingerprint;
  issues: ThemeVIntegrityIssue[];
} {
  const issues: ThemeVIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ReturnType<RunEngine['themeVInspect']> | null;
    budget: number;
    rosterIds: string[];
    rosterNextId: number;
    qaCount: number;
  } = {
    inspect: null,
    budget: 0,
    rosterIds: [],
    rosterNextId: 0,
    qaCount: 0,
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeVQaMode(conditionMode(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeVInspect();
    captured.inspect = inspect;
    captured.qaCount = inspect.purchaseCount;
    if (inspect.rngConsumedByQa) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: '契約判定が sprintRng を消費した',
      });
    }
    if (condition === 'no-qa' && inspect.purchaseCount > 0) {
      issues.push({
        kind: 'qaOnNoQa',
        seed,
        difficulty,
        detail: 'no-qa なのに外部 QA 支援が発生した',
      });
    }
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_V_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (inspect.rngConsumedByQa) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: 'ラン終了時に契約 RNG 消費フラグが立っていた',
      });
    }
    return {
      log,
      result: runResultFromLog(log, condition, captured.qaCount),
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

function throwIfIssues(label: string, issues: ThemeVIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const summary = issues
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeVGate1(baselineFingerprints: ThemeVFingerprint[]): ThemeVGate1Result {
  const issues: ThemeVIntegrityIssue[] = [];
  const fingerprints: ThemeVFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_V_DIFFICULTIES.length * THEME_V_SEEDS.length;

  for (const difficulty of THEME_V_DIFFICULTIES) {
    for (const seed of THEME_V_SEEDS) {
      const played = playThemeVRun(seed, difficulty, 'no-qa');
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
          detail: `no-qa が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      if (JSON.stringify(expected.rosterIds) !== JSON.stringify(played.fingerprint.rosterIds)) {
        issues.push({
          kind: 'rosterChanged',
          seed,
          difficulty,
          detail: 'no-qa の最終ロスターが origin/main と不一致',
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('テーマV 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマV 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, fingerprints };
}

export function runThemeVGate2(): ThemeVGate2Result {
  const issues: ThemeVIntegrityIssue[] = [];
  const lines: ThemeVGate2Result['lines'] = [];
  let matched = 0;
  const total = THEME_V_DIFFICULTIES.length * THEME_V_HAND_SEEDS.length * THEME_V_CONDITIONS.length;

  for (const difficulty of THEME_V_DIFFICULTIES) {
    for (const seed of THEME_V_HAND_SEEDS) {
      for (const condition of THEME_V_CONDITIONS) {
        const played = playThemeVRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_V_HAND_EXPECTED[key];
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

  throwIfIssues('テーマV 必須ゲート2（手計算シード rd-tv-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマV 必須ゲート2 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeV(options: { baselineFingerprints: ThemeVFingerprint[] }): {
  gate1: ThemeVGate1Result;
  gate2: ThemeVGate2Result;
  runs: ThemeVRunResult[];
  pairs: ThemeVPairResult[];
} {
  const gate1 = runThemeVGate1(options.baselineFingerprints);
  const gate2 = runThemeVGate2();

  const runs: ThemeVRunResult[] = [];
  const byKey = new Map<string, ThemeVRunResult>();
  const issues: ThemeVIntegrityIssue[] = [];

  for (const difficulty of THEME_V_DIFFICULTIES) {
    for (const seed of THEME_V_SEEDS) {
      for (const condition of THEME_V_CONDITIONS) {
        const played = playThemeVRun(seed, difficulty, condition);
        issues.push(...played.issues);
        runs.push(played.result);
        byKey.set(`${difficulty}:${seed}:${condition}`, played.result);
      }
    }
  }
  throwIfIssues('テーマV 本検証の整合性確認に失敗した', issues);

  const pairs: ThemeVPairResult[] = [];
  for (const difficulty of THEME_V_DIFFICULTIES) {
    for (const seed of THEME_V_SEEDS) {
      const alwaysQa = byKey.get(`${difficulty}:${seed}:always-qa`);
      const noQa = byKey.get(`${difficulty}:${seed}:no-qa`);
      if (!alwaysQa || !noQa) {
        throw new Error(`ペアが欠落: ${difficulty} ${seed}`);
      }
      pairs.push(compareThemeVPair(alwaysQa, noQa));
    }
  }

  return { gate1, gate2, runs, pairs };
}

export function summarizeThemeV(runs: ThemeVRunResult[], pairs: ThemeVPairResult[]) {
  const byDifficulty = (difficulty: ThemeVDifficulty) => {
    const subsetRuns = runs.filter((run) => run.difficulty === difficulty);
    const subsetPairs = pairs.filter((pair) => pair.difficulty === difficulty);
    const wins = (condition: ThemeVCondition) =>
      subsetRuns.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const qas = subsetRuns.filter((run) => run.condition === 'always-qa');
    const avgQa = qas.reduce((sum, run) => sum + run.qaCount, 0) / Math.max(1, qas.length);
    return {
      difficulty,
      wins: {
        alwaysQa: wins('always-qa'),
        noQa: wins('no-qa'),
        n: THEME_V_SEEDS.length,
      },
      pairs: summarizePairs(subsetPairs),
      averageQaCount: Math.round(avgQa * 1000) / 1000,
    };
  };
  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
