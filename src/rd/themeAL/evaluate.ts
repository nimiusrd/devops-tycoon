/**
 * テーマAL 検証ランナー。
 * skilledNoHire で ai-all-in / always-pacedown / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeALPair,
  formatThemeALRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeALCondition,
  type ThemeALDifficulty,
  type ThemeALPairResult,
  type ThemeALRunResult,
} from './compare';
import {
  THEME_AL_AI_ADOPTION_SHARE,
  THEME_AL_INCIDENT_RATE_MUL,
  THEME_AL_PACEDOWN_TASK_COUNT_MUL,
  type ThemeALInspect,
  type ThemeALMode,
  type ThemeALSprintLogEntry,
} from './runtime';

export { formatThemeALRun } from './compare';

export const THEME_AL_HAND_SEEDS = ['rd-tal-1', 'rd-tal-2', 'rd-tal-3'] as const;
export const THEME_AL_GATE1_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tal-${i + 1}`);
export const THEME_AL_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tal-eval-${i + 1}`);
export const THEME_AL_DIFFICULTIES: ThemeALDifficulty[] = ['easy', 'normal'];
export const THEME_AL_CONDITIONS: ThemeALCondition[] = ['ai-all-in', 'always-pacedown', 'neither'];
export const THEME_AL_POLICY = 'skilledNoHire';
export const THEME_AL_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AL_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tal-1:ai-all-in': 'won/management/2/12/11966/14/12/0',
  'easy:rd-tal-1:always-pacedown': 'won/management/2/12/9762/7/0/12',
  'easy:rd-tal-1:neither': 'won/happiness/1/6/5456/6/0/0',
  'normal:rd-tal-1:ai-all-in': 'won/management/2/12/10118/18/12/0',
  'normal:rd-tal-1:always-pacedown': 'won/management/2/12/8627/14/0/12',
  'normal:rd-tal-1:neither': 'won/management/2/12/9463/13/0/0',
  'easy:rd-tal-2:ai-all-in': 'won/chaos/4/24/22966/51/24/0',
  'easy:rd-tal-2:always-pacedown': 'lost/kpiMissed/7/42/30005/48/0/42',
  'easy:rd-tal-2:neither': 'lost/seniorBurnout/5/29/24254/47/0/0',
  'normal:rd-tal-2:ai-all-in': 'lost/seniorBurnout/1/3/2151/14/3/0',
  'normal:rd-tal-2:always-pacedown': 'lost/seniorBurnout/1/4/2600/11/0/4',
  'normal:rd-tal-2:neither': 'lost/seniorBurnout/1/4/2967/11/0/0',
  'easy:rd-tal-3:ai-all-in': 'lost/seniorBurnout/1/3/2452/13/3/0',
  'easy:rd-tal-3:always-pacedown': 'won/normal/3/18/14555/15/0/18',
  'easy:rd-tal-3:neither': 'won/normal/3/18/16174/19/0/0',
  'normal:rd-tal-3:ai-all-in': 'lost/seniorBurnout/2/12/9324/22/12/0',
  'normal:rd-tal-3:always-pacedown': 'won/normal/2/12/7811/12/0/12',
  'normal:rd-tal-3:neither': 'won/normal/2/12/8894/18/0/0',
};

export interface ThemeALFingerprint {
  seed: string;
  difficulty: string;
  status: string;
  winType: string | null;
  loseReason: string | null;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  sprints: {
    quarter: number;
    index: number;
    delivered: number;
    seniorHpAfter: number;
    budgetAfter: number;
    incidents: number;
  }[];
}

export interface ThemeALIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'aiAllInRule'
    | 'pacedownRule'
    | 'costNonZero'
    | 'quarterNotCleared'
    | 'exclusive'
    | 'rngChanged'
    | 'rosterChanged'
    | 'activationOnNeither'
    | 'snapshotLeak'
    | 'handMismatch'
    | 'codingSpeedChanged'
    | 'shareOrIncidentChanged';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeALGate1Result {
  matched: number;
  total: number;
  sprintCount: number;
  fingerprints: ThemeALFingerprint[];
}

export interface ThemeALGate2Result {
  violations: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeALIntegrityIssue[];
}

export interface ThemeALGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

export function fingerprintFromLog(log: RunLog): ThemeALFingerprint {
  return {
    seed: log.seed,
    difficulty: log.difficulty,
    status: log.status,
    winType: log.winType ?? null,
    loseReason: log.loseReason ?? null,
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    sprints: log.sprints.map((sprint) => ({
      quarter: sprint.quarter,
      index: sprint.index,
      delivered: sprint.delivered,
      seniorHpAfter: sprint.seniorHpAfter,
      budgetAfter: sprint.budgetAfter,
      incidents: sprint.incidents,
    })),
  };
}

export function fingerprintsEqual(a: ThemeALFingerprint, b: ThemeALFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function triggerCountOf(condition: ThemeALCondition, inspect: ThemeALInspect): number {
  if (condition === 'ai-all-in') return inspect.aiAllInSprintCount;
  if (condition === 'always-pacedown') return inspect.pacedownSprintCount;
  return 0;
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeALCondition,
  inspect: ThemeALInspect,
): ThemeALRunResult {
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeALDifficulty,
    condition,
    status: log.status === 'won' ? 'won' : 'lost',
    winType: log.winType ?? null,
    loseReason: log.status === 'won' ? null : (log.loseReason ?? 'unknown'),
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    incidents: log.sprints.reduce((sum, sprint) => sum + (sprint.incidents ?? 0), 0),
    triggerCount: triggerCountOf(condition, inspect),
    aiAllInSprintCount: inspect.aiAllInSprintCount,
    pacedownSprintCount: inspect.pacedownSprintCount,
  };
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeALDifficulty,
  condition: ThemeALCondition,
  inspect: ThemeALInspect,
): ThemeALIntegrityIssue[] {
  const issues: ThemeALIntegrityIssue[] = [];
  const push = (kind: ThemeALIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.mode !== condition) {
    push('exclusive', `inspect.mode=${inspect.mode}（期待 ${condition}）`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', '実験フックが sprintRng を消費した');
  }

  let prevQuarter: number | null = null;
  for (const entry of inspect.sprintLog) {
    const loc = `q${entry.quarter}-s${entry.index}`;
    if (entry.budgetBefore !== entry.budgetAfterBlock) {
      push(
        'costNonZero',
        `${loc} 介入ブロックで予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfterBlock}`,
      );
    }
    if (entry.rngBefore !== entry.rngAfterBlock) {
      push('rngChanged', `${loc} 介入ブロックで sprintRng が変わった`);
    }
    if (entry.rosterBefore !== entry.rosterAfterBlock) {
      push('rosterChanged', `${loc} 介入ブロックでロスター署名が変わった`);
    }
    if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeed)) {
      push('codingSpeedChanged', `${loc} codingSpeedMul が変わった`);
    }
    if (prevQuarter !== null && entry.quarter !== prevQuarter && entry.index !== 1) {
      push('quarterNotCleared', `${loc} 四半期切替後の最初の記録が s1 ではない`);
    }
    if (entry.index === 1 && prevQuarter !== null && entry.quarter !== prevQuarter) {
      // 前四半期の記録は startNextQuarter で null に戻る。s1 で再有効化される。
      if (condition === 'ai-all-in' && entry.aiQuarter !== entry.quarter) {
        push('quarterNotCleared', `${loc} 新四半期 s1 で A が再有効化されていない`);
      }
      if (condition === 'always-pacedown' && entry.pacedownQuarter !== entry.quarter) {
        push('quarterNotCleared', `${loc} 新四半期 s1 で B が再有効化されていない`);
      }
    }
    prevQuarter = entry.quarter;
    collectEntryIssues(condition, entry, loc, push);
  }

  if (condition === 'ai-all-in') {
    const active = inspect.sprintLog.filter((entry) => entry.talAActive).length;
    if (active !== inspect.aiAllInSprintCount) {
      push(
        'aiAllInRule',
        `aiAllInSprintCount=${inspect.aiAllInSprintCount} だが talAActive=${active}`,
      );
    }
    if (inspect.pacedownSprintCount !== 0) {
      push('exclusive', `ai-all-in なのに pacedownSprintCount=${inspect.pacedownSprintCount}`);
    }
  } else if (condition === 'always-pacedown') {
    const active = inspect.sprintLog.filter((entry) => entry.talZActive).length;
    if (active !== inspect.pacedownSprintCount) {
      push(
        'pacedownRule',
        `pacedownSprintCount=${inspect.pacedownSprintCount} だが talZActive=${active}`,
      );
    }
    if (inspect.aiAllInSprintCount !== 0) {
      push('exclusive', `always-pacedown なのに aiAllInSprintCount=${inspect.aiAllInSprintCount}`);
    }
  } else if (inspect.aiAllInSprintCount !== 0 || inspect.pacedownSprintCount !== 0) {
    push(
      'activationOnNeither',
      `neither なのに A=${inspect.aiAllInSprintCount} B=${inspect.pacedownSprintCount}`,
    );
  }

  return issues;
}

function collectEntryIssues(
  condition: ThemeALCondition,
  entry: ThemeALSprintLogEntry,
  loc: string,
  push: (kind: ThemeALIntegrityIssue['kind'], detail: string) => void,
): void {
  const shouldDecide = entry.index === 1;
  if (condition === 'ai-all-in') {
    if (entry.talZActive || entry.pacedownQuarter !== null) {
      push('exclusive', `${loc} ai-all-in なのにペースダウンが発生した`);
    }
    if (entry.decided !== shouldDecide) {
      push('aiAllInRule', `${loc} A の s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`);
    }
    if (entry.aiQuarter !== entry.quarter) {
      push('aiAllInRule', `${loc} talAiQuarter=${entry.aiQuarter}（期待 ${entry.quarter}）`);
    }
    if (!entry.talAActive) {
      push('aiAllInRule', `${loc} 当四半期なのに A が無効`);
    } else {
      if (!almostEqual(entry.shareAfter, THEME_AL_AI_ADOPTION_SHARE)) {
        push('aiAllInRule', `${loc} aiAdoptionShare=${entry.shareAfter}（期待 1）`);
      }
      if (!almostEqual(entry.incidentAfter, entry.incidentBefore * THEME_AL_INCIDENT_RATE_MUL)) {
        push(
          'aiAllInRule',
          `${loc} incidentRateMul ${entry.incidentBefore} -> ${entry.incidentAfter}（期待 ×1.25）`,
        );
      }
      if (!almostEqual(entry.modBefore, entry.modAfter)) {
        push('aiAllInRule', `${loc} A なのに taskCountMul が変わった`);
      }
    }
  } else if (condition === 'always-pacedown') {
    if (entry.talAActive || entry.aiQuarter !== null) {
      push('exclusive', `${loc} always-pacedown なのに AI 全面活用が発生した`);
    }
    if (entry.decided !== shouldDecide) {
      push(
        'pacedownRule',
        `${loc} B の s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`,
      );
    }
    if (entry.pacedownQuarter !== entry.quarter) {
      push(
        'pacedownRule',
        `${loc} talPacedownQuarter=${entry.pacedownQuarter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.talZActive) {
      push('pacedownRule', `${loc} 当四半期なのに B が無効`);
    } else {
      if (!almostEqual(entry.modAfter, entry.modBefore * THEME_AL_PACEDOWN_TASK_COUNT_MUL)) {
        push(
          'pacedownRule',
          `${loc} taskCountMul ${entry.modBefore} -> ${entry.modAfter}（期待 ×0.85）`,
        );
      }
      if (!almostEqual(entry.shareBefore, entry.shareAfter)) {
        push('shareOrIncidentChanged', `${loc} B なのに aiAdoptionShare が変わった`);
      }
      if (!almostEqual(entry.incidentBefore, entry.incidentAfter)) {
        push('shareOrIncidentChanged', `${loc} B なのに incidentRateMul が変わった`);
      }
    }
  } else {
    if (entry.decided || entry.talAActive || entry.talZActive) {
      push('activationOnNeither', `${loc} neither なのに判定が発生した`);
    }
    if (entry.aiQuarter !== null || entry.pacedownQuarter !== null) {
      push('activationOnNeither', `${loc} neither なのに四半期記録が残っている`);
    }
    if (!almostEqual(entry.modBefore, entry.modAfter)) {
      push('activationOnNeither', `${loc} neither なのに taskCountMul が変わった`);
    }
    if (!almostEqual(entry.shareBefore, entry.shareAfter)) {
      push('shareOrIncidentChanged', `${loc} neither なのに aiAdoptionShare が変わった`);
    }
    if (!almostEqual(entry.incidentBefore, entry.incidentAfter)) {
      push('shareOrIncidentChanged', `${loc} neither なのに incidentRateMul が変わった`);
    }
  }
}

export function playThemeALRun(
  seed: string,
  difficulty: ThemeALDifficulty,
  condition: ThemeALCondition,
): {
  log: RunLog;
  result: ThemeALRunResult;
  fingerprint: ThemeALFingerprint;
  inspect: ThemeALInspect;
  issues: ThemeALIntegrityIssue[];
} {
  const issues: ThemeALIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeALInspect | null;
    snapKeys: string[];
  } = {
    inspect: null,
    snapKeys: [],
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeALMode(condition as ThemeALMode);
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.snapKeys = Object.keys(snap);
    captured.inspect = this.themeALInspect();
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AL_POLICY, 'fresh');
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    issues.push(...collectInspectIssues(seed, difficulty, condition, inspect));
    const leakKeys = captured.snapKeys.filter((key) => {
      const lower = key.toLowerCase();
      return (
        lower.includes('themeal') ||
        lower.includes('talai') ||
        lower.includes('talpacedown') ||
        lower.includes('__tal')
      );
    });
    if (leakKeys.length > 0) {
      issues.push({
        kind: 'snapshotLeak',
        seed,
        difficulty,
        detail: `snapshot に実験キーが漏れた: ${leakKeys.join(',')}`,
      });
    }
    if (inspect.rngConsumed) {
      issues.push({
        kind: 'rngChanged',
        seed,
        difficulty,
        detail: 'ラン終了時に実験 RNG 消費フラグが立っていた',
      });
    }
    return {
      log,
      result: runResultFromLog(log, condition, inspect),
      fingerprint: fingerprintFromLog(log),
      inspect,
      issues,
    };
  } finally {
    proto.startRun = originalStartRun;
    proto.snapshot = originalSnapshot;
  }
}

function uniqueIssues(issues: ThemeALIntegrityIssue[]): ThemeALIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeALIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .slice(0, 40)
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label} (${unique.length} 件)\n${summary}`);
}

export function runThemeALGate1(baselineFingerprints: ThemeALFingerprint[]): ThemeALGate1Result {
  const issues: ThemeALIntegrityIssue[] = [];
  const fingerprints: ThemeALFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  let sprintCount = 0;
  const total = THEME_AL_DIFFICULTIES.length * THEME_AL_GATE1_SEEDS.length;

  for (const difficulty of THEME_AL_DIFFICULTIES) {
    for (const seed of THEME_AL_GATE1_SEEDS) {
      const played = playThemeALRun(seed, difficulty, 'neither');
      issues.push(...played.issues);
      fingerprints.push(played.fingerprint);
      sprintCount += played.fingerprint.sprints.length;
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
          detail: `neither が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('テーマAL 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAL 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, sprintCount, fingerprints };
}

export function runThemeALGate2(): ThemeALGate2Result {
  const issues: ThemeALIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AL_DIFFICULTIES) {
    for (const seed of THEME_AL_HAND_SEEDS) {
      for (const condition of THEME_AL_CONDITIONS) {
        const played = playThemeALRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAL 必須ゲート2（不変条件）に失敗した', unique);
  return {
    violations: unique.length,
    checkedRuns,
    checkedSprints,
    issues: unique,
  };
}

export function runThemeALGate3(): ThemeALGate3Result {
  const issues: ThemeALIntegrityIssue[] = [];
  const lines: ThemeALGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AL_DIFFICULTIES.length * THEME_AL_HAND_SEEDS.length * THEME_AL_CONDITIONS.length;

  for (const difficulty of THEME_AL_DIFFICULTIES) {
    for (const seed of THEME_AL_HAND_SEEDS) {
      for (const condition of THEME_AL_CONDITIONS) {
        const played = playThemeALRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AL_HAND_EXPECTED[key];
        const actual = formatThemeALRun(played.result);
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

  throwIfIssues('テーマAL 必須ゲート3（手計算シード rd-tal-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAL 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAL(): {
  runs: ThemeALRunResult[];
  pairsAvB: ThemeALPairResult[];
  pairsAvNeither: ThemeALPairResult[];
  pairsBvNeither: ThemeALPairResult[];
} {
  const runs: ThemeALRunResult[] = [];
  const pairsAvB: ThemeALPairResult[] = [];
  const pairsAvNeither: ThemeALPairResult[] = [];
  const pairsBvNeither: ThemeALPairResult[] = [];
  const issues: ThemeALIntegrityIssue[] = [];

  for (const difficulty of THEME_AL_DIFFICULTIES) {
    for (const seed of THEME_AL_EVAL_SEEDS) {
      const ai = playThemeALRun(seed, difficulty, 'ai-all-in');
      const pacedown = playThemeALRun(seed, difficulty, 'always-pacedown');
      const neither = playThemeALRun(seed, difficulty, 'neither');
      issues.push(...ai.issues, ...pacedown.issues, ...neither.issues);
      runs.push(ai.result, pacedown.result, neither.result);
      pairsAvB.push(compareThemeALPair(ai.result, pacedown.result));
      pairsAvNeither.push(compareThemeALPair(ai.result, neither.result));
      pairsBvNeither.push(compareThemeALPair(pacedown.result, neither.result));
    }
  }

  throwIfIssues('テーマAL 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAL(
  runs: ThemeALRunResult[],
  pairsAvB: ThemeALPairResult[],
  pairsAvNeither: ThemeALPairResult[],
  pairsBvNeither: ThemeALPairResult[],
) {
  const byDifficulty = (difficulty: ThemeALDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeALCondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeALCondition) =>
      of(condition).filter((run) => run.status === 'won').length;
    const avgOf = (condition: ThemeALCondition) => ({
      sprints: average(of(condition).map((run) => run.sprintsPlayed)),
      delivered: average(of(condition).map((run) => run.totalDelivered)),
      incidents: average(of(condition).map((run) => run.incidents)),
      triggerCount: average(of(condition).map((run) => run.triggerCount)),
    });
    return {
      difficulty,
      wins: {
        aiAllIn: wins('ai-all-in'),
        alwaysPacedown: wins('always-pacedown'),
        neither: wins('neither'),
        n: THEME_AL_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'ai-all-in',
        'always-pacedown',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'ai-all-in',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'neither',
      ),
      loseReasons: {
        aiAllIn: loseReasonDistribution(of('ai-all-in')),
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        aiAllIn: avgOf('ai-all-in'),
        alwaysPacedown: avgOf('always-pacedown'),
        neither: avgOf('neither'),
      },
      activationTotals: {
        aiAllInSprintCount: of('ai-all-in').reduce((sum, run) => sum + run.aiAllInSprintCount, 0),
        pacedownSprintCount: of('always-pacedown').reduce(
          (sum, run) => sum + run.pacedownSprintCount,
          0,
        ),
      },
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
