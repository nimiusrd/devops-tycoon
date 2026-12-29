/**
 * テーマAH 検証ランナー。
 * skilledNoHire で always-emergency-leave / always-pacedown / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeAHPair,
  formatThemeAHRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeAHCondition,
  type ThemeAHDifficulty,
  type ThemeAHPairResult,
  type ThemeAHRunResult,
} from './compare';
import {
  THEME_AH_LEAVE_BUDGET_MIN_EXCLUSIVE,
  THEME_AH_LEAVE_COST,
  THEME_AH_LEAVE_HP_CAP,
  THEME_AH_LEAVE_HP_RECOVER,
  THEME_AH_LEAVE_HP_THRESHOLD,
  THEME_AH_PACEDOWN_TASK_COUNT_MUL,
  type ThemeAHInspect,
  type ThemeAHMode,
  type ThemeAHSprintLogEntry,
} from './runtime';

export { formatThemeAHRun } from './compare';

export const THEME_AH_HAND_SEEDS = ['rd-tah-1', 'rd-tah-2', 'rd-tah-3'] as const;
export const THEME_AH_GATE1_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tah-${i + 1}`);
export const THEME_AH_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tah-eval-${i + 1}`);
export const THEME_AH_DIFFICULTIES: ThemeAHDifficulty[] = ['easy', 'normal'];
export const THEME_AH_CONDITIONS: ThemeAHCondition[] = [
  'always-emergency-leave',
  'always-pacedown',
  'neither',
];
export const THEME_AH_POLICY = 'skilledNoHire';
export const THEME_AH_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AH_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tah-1:always-emergency-leave': 'lost/seniorBurnout/1/2/1958/0/0',
  'easy:rd-tah-1:always-pacedown': 'lost/seniorBurnout/1/2/1632/0/2',
  'easy:rd-tah-1:neither': 'lost/seniorBurnout/1/2/1958/0/0',
  'normal:rd-tah-1:always-emergency-leave': 'lost/seniorBurnout/3/13/10211/2/0',
  'normal:rd-tah-1:always-pacedown': 'lost/seniorBurnout/3/18/13273/0/18',
  'normal:rd-tah-1:neither': 'lost/seniorBurnout/3/13/10412/0/0',
  'easy:rd-tah-2:always-emergency-leave': 'lost/kpiMissed/7/42/35744/3/0',
  'easy:rd-tah-2:always-pacedown': 'lost/kpiMissed/8/48/33064/0/48',
  'easy:rd-tah-2:neither': 'lost/seniorBurnout/5/30/24077/0/0',
  'normal:rd-tah-2:always-emergency-leave': 'lost/seniorBurnout/1/3/1984/0/0',
  'normal:rd-tah-2:always-pacedown': 'lost/kpiMissed/7/42/23052/0/42',
  'normal:rd-tah-2:neither': 'lost/seniorBurnout/1/3/1984/0/0',
  'easy:rd-tah-3:always-emergency-leave': 'lost/seniorBurnout/1/6/5559/1/0',
  'easy:rd-tah-3:always-pacedown': 'lost/seniorBurnout/1/6/4899/0/6',
  'easy:rd-tah-3:neither': 'lost/seniorBurnout/1/6/5515/0/0',
  'normal:rd-tah-3:always-emergency-leave': 'lost/seniorBurnout/1/2/1269/0/0',
  'normal:rd-tah-3:always-pacedown': 'lost/seniorBurnout/1/6/4153/0/6',
  'normal:rd-tah-3:neither': 'lost/seniorBurnout/1/2/1269/0/0',
};

export interface ThemeAHFingerprint {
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

export interface ThemeAHIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'leaveRule'
    | 'pacedownRule'
    | 'costNonZero'
    | 'quarterNotCleared'
    | 'taskCountMul'
    | 'bossFloor'
    | 'exclusive'
    | 'rngChanged'
    | 'rosterChanged'
    | 'activationOnNeither'
    | 'snapshotLeak'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeAHGate1Result {
  matched: number;
  total: number;
  sprintCount: number;
  fingerprints: ThemeAHFingerprint[];
}

export interface ThemeAHGate2Result {
  violations: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeAHIntegrityIssue[];
}

export interface ThemeAHGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

export function fingerprintFromLog(log: RunLog): ThemeAHFingerprint {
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

export function fingerprintsEqual(a: ThemeAHFingerprint, b: ThemeAHFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeAHCondition,
  inspect: ThemeAHInspect,
): ThemeAHRunResult {
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeAHDifficulty,
    condition,
    status: log.status === 'won' ? 'won' : 'lost',
    winType: log.winType ?? null,
    loseReason: log.status === 'won' ? null : (log.loseReason ?? 'unknown'),
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    incidents: log.sprints.reduce((sum, sprint) => sum + (sprint.incidents ?? 0), 0),
    leaveCount: inspect.leaveCount,
    pacedownQuarterCount: inspect.pacedownQuarterCount,
    pacedownActiveSprintCount: inspect.pacedownActiveSprintCount,
  };
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeAHDifficulty,
  condition: ThemeAHCondition,
  inspect: ThemeAHInspect,
): ThemeAHIntegrityIssue[] {
  const issues: ThemeAHIntegrityIssue[] = [];
  const push = (kind: ThemeAHIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.mode !== condition) {
    push('exclusive', `mode が ${inspect.mode} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の実験フックが sprintRng を消費した`);
  }
  if (condition !== 'always-emergency-leave' && inspect.leaveCount > 0) {
    push('exclusive', `${condition} なのに緊急休暇が発生した`);
  }
  if (condition !== 'always-pacedown' && inspect.pacedownQuarterCount > 0) {
    push('exclusive', `${condition} なのにペースダウンが発生した`);
  }
  if (inspect.leaveCount > 0 && inspect.pacedownQuarterCount > 0) {
    push('exclusive', '緊急休暇とペースダウンが同一ランで同時に発生した');
  }
  if (
    condition === 'neither' &&
    (inspect.leaveCount > 0 ||
      inspect.pacedownQuarterCount > 0 ||
      inspect.pacedownActiveSprintCount > 0)
  ) {
    push('activationOnNeither', 'neither なのに発動が発生した');
  }

  const leaveByQuarter = new Map<number, number>();
  let leaveFiredCount = 0;
  let pacedownDecidedCount = 0;
  let pacedownActiveCount = 0;
  for (const entry of inspect.sprintLog) {
    checkSprintInvariants(condition, entry, push);
    if (entry.leaveFired) {
      leaveFiredCount += 1;
      leaveByQuarter.set(entry.quarter, (leaveByQuarter.get(entry.quarter) ?? 0) + 1);
    }
    if (entry.pacedownDecided) pacedownDecidedCount += 1;
    if (entry.pacedownActive) pacedownActiveCount += 1;
  }
  for (const [quarter, count] of leaveByQuarter) {
    if (count > 1) {
      push('leaveRule', `Q${quarter} で緊急休暇が ${count} 回発生した`);
    }
  }
  if (inspect.leaveCount !== leaveFiredCount) {
    push('leaveRule', `leaveCount=${inspect.leaveCount} と発動回数=${leaveFiredCount} が不一致`);
  }
  if (inspect.pacedownQuarterCount !== pacedownDecidedCount) {
    push(
      'pacedownRule',
      `pacedownQuarterCount=${inspect.pacedownQuarterCount} と s1 判定回数=${pacedownDecidedCount} が不一致`,
    );
  }
  if (inspect.pacedownActiveSprintCount !== pacedownActiveCount) {
    push(
      'pacedownRule',
      `pacedownActiveSprintCount=${inspect.pacedownActiveSprintCount} と有効スプリント数=${pacedownActiveCount} が不一致`,
    );
  }

  return issues;
}

function checkSprintInvariants(
  condition: ThemeAHCondition,
  entry: ThemeAHSprintLogEntry,
  push: (kind: ThemeAHIntegrityIssue['kind'], detail: string) => void,
): void {
  const loc = `Q${entry.quarter}s${entry.index}/${entry.kind}`;

  if (entry.rngBefore !== entry.rngAfter) {
    push('rngChanged', `${loc} 判定が sprintRng を消費した`);
  }
  if (JSON.stringify(entry.rosterIdsBefore) !== JSON.stringify(entry.rosterIdsAfter)) {
    push('rosterChanged', `${loc} 判定前後でロスター ID が変わった`);
  }
  if (entry.rosterNextIdBefore !== entry.rosterNextIdAfter) {
    push('rosterChanged', `${loc} 判定前後で roster.nextId が変わった`);
  }
  if (entry.leaveFired && entry.pacedownActive) {
    push('exclusive', `${loc} 同一スプリントで休暇とペースダウンが同時に有効`);
  }
  if (entry.index === 1 && entry.leaveQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに leaveQuarterBefore=${entry.leaveQuarterBefore}`,
    );
  }
  if (entry.index === 1 && entry.pacedownQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに pacedownQuarterBefore=${entry.pacedownQuarterBefore}`,
    );
  }

  if (condition === 'always-emergency-leave') {
    if (entry.pacedownDecided || entry.pacedownActive) {
      push('exclusive', `${loc} always-emergency-leave なのにペースダウンが発生した`);
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push(
        'taskCountMul',
        `${loc} always-emergency-leave なのに taskCountMul が ${entry.modBefore} -> ${entry.modAfter}`,
      );
    }
    const eligible =
      entry.leaveQuarterBefore !== entry.quarter &&
      entry.hpBefore < THEME_AH_LEAVE_HP_THRESHOLD &&
      entry.budgetBefore > THEME_AH_LEAVE_BUDGET_MIN_EXCLUSIVE;
    if (eligible && !entry.leaveFired) {
      push(
        'leaveRule',
        `${loc} hp=${entry.hpBefore} budget=${entry.budgetBefore} なのに緊急休暇しなかった`,
      );
    }
    if (entry.leaveFired) {
      if (!eligible) {
        push(
          'leaveRule',
          `${loc} 発動条件違反 hpBefore=${entry.hpBefore} budgetBefore=${entry.budgetBefore} leaveQuarterBefore=${entry.leaveQuarterBefore}`,
        );
      }
      if (entry.costPaid !== THEME_AH_LEAVE_COST) {
        push('leaveRule', `${loc} 支払が 12 ではない costPaid=${entry.costPaid}`);
      }
      if (entry.budgetBefore - entry.budgetAfter !== THEME_AH_LEAVE_COST) {
        push(
          'leaveRule',
          `${loc} 予算差分が 12 ではない ${entry.budgetBefore} -> ${entry.budgetAfter}`,
        );
      }
      const expectedHp = Math.min(
        THEME_AH_LEAVE_HP_CAP,
        entry.hpBefore + THEME_AH_LEAVE_HP_RECOVER,
      );
      if (!almostEqual(entry.hpAfter, expectedHp)) {
        push(
          'leaveRule',
          `${loc} HP 回復が ${entry.hpBefore} -> ${entry.hpAfter}（期待 ${expectedHp}）`,
        );
      }
      if (entry.hpAfter > THEME_AH_LEAVE_HP_CAP) {
        push('leaveRule', `${loc} HP 上限 100 を超えた hpAfter=${entry.hpAfter}`);
      }
      if (entry.leaveQuarterAfter !== entry.quarter) {
        push(
          'leaveRule',
          `${loc} 発動後 leaveQuarter=${entry.leaveQuarterAfter}（期待 ${entry.quarter}）`,
        );
      }
    } else {
      if (entry.budgetBefore !== entry.budgetAfter) {
        push(
          'leaveRule',
          `${loc} 未発動なのに予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
        );
      }
      if (!almostEqual(entry.hpBefore, entry.hpAfter)) {
        push(
          'leaveRule',
          `${loc} 未発動なのに HP が変わった ${entry.hpBefore} -> ${entry.hpAfter}`,
        );
      }
    }
  } else if (condition === 'always-pacedown') {
    if (entry.leaveFired) {
      push('exclusive', `${loc} always-pacedown なのに緊急休暇が発生した`);
    }
    if (entry.budgetBefore !== entry.budgetAfter) {
      push(
        'costNonZero',
        `${loc} ペースダウンなのに予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
      );
    }
    if (!almostEqual(entry.hpBefore, entry.hpAfter)) {
      push('pacedownRule', `${loc} ペースダウンなのに HP が変わった`);
    }
    const shouldDecide = entry.index === 1;
    if (entry.pacedownDecided !== shouldDecide) {
      push(
        'pacedownRule',
        `${loc} Z の s1 判定が decided=${entry.pacedownDecided}（期待 ${shouldDecide}）`,
      );
    }
    if (shouldDecide && entry.pacedownQuarterAfter !== entry.quarter) {
      push(
        'pacedownRule',
        `${loc} s1 判定後の pacedownQuarter=${entry.pacedownQuarterAfter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.pacedownActive) {
      push('pacedownRule', `${loc} always-pacedown なのに当四半期が無効`);
    }
    if (
      entry.pacedownActive &&
      !almostEqual(entry.modAfter, entry.modBefore * THEME_AH_PACEDOWN_TASK_COUNT_MUL)
    ) {
      push(
        'taskCountMul',
        `${loc} taskCountMul が ${entry.modBefore} -> ${entry.modAfter}（期待 ${entry.modBefore * THEME_AH_PACEDOWN_TASK_COUNT_MUL}）`,
      );
    }
  } else {
    if (entry.leaveFired || entry.pacedownDecided || entry.pacedownActive) {
      push('activationOnNeither', `${loc} neither なのに判定が発生した`);
    }
    if (entry.budgetBefore !== entry.budgetAfter) {
      push('activationOnNeither', `${loc} neither なのに予算が変わった`);
    }
    if (!almostEqual(entry.hpBefore, entry.hpAfter)) {
      push('activationOnNeither', `${loc} neither なのに HP が変わった`);
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push('taskCountMul', `${loc} neither なのに taskCountMul が変わった`);
    }
  }

  if (entry.kind === 'boss') {
    if (entry.taskCountBaseline === null || entry.taskCountBaseline < entry.bossTaskFloor) {
      push(
        'bossFloor',
        `${loc} ボス床保護違反 baseline=${entry.taskCountBaseline} floor=${entry.bossTaskFloor}`,
      );
    }
    if (entry.taskCountFinal === null || entry.taskCountFinal < entry.bossTaskFloor) {
      push(
        'bossFloor',
        `${loc} ボス床保護違反 final=${entry.taskCountFinal} floor=${entry.bossTaskFloor}`,
      );
    }
  }
}

export function playThemeAHRun(
  seed: string,
  difficulty: ThemeAHDifficulty,
  condition: ThemeAHCondition,
): {
  log: RunLog;
  result: ThemeAHRunResult;
  fingerprint: ThemeAHFingerprint;
  inspect: ThemeAHInspect;
  issues: ThemeAHIntegrityIssue[];
} {
  const issues: ThemeAHIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeAHInspect | null;
    snapKeys: string[];
  } = {
    inspect: null,
    snapKeys: [],
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeAHMode(condition as ThemeAHMode);
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.snapKeys = Object.keys(snap);
    const inspect = this.themeAHInspect();
    captured.inspect = inspect;
    issues.push(...collectInspectIssues(seed, difficulty, condition, inspect));
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AH_POLICY, 'fresh');
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (
      captured.snapKeys.includes('themeAHMode') ||
      captured.snapKeys.includes('tahLeaveQuarter') ||
      captured.snapKeys.includes('tahPacedownQuarter')
    ) {
      issues.push({
        kind: 'snapshotLeak',
        seed,
        difficulty,
        detail: `snapshot に実験キーが漏れた: ${captured.snapKeys.join(',')}`,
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

function uniqueIssues(issues: ThemeAHIntegrityIssue[]): ThemeAHIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeAHIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .slice(0, 40)
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label} (${unique.length} 件)\n${summary}`);
}

export function runThemeAHGate1(baselineFingerprints: ThemeAHFingerprint[]): ThemeAHGate1Result {
  const issues: ThemeAHIntegrityIssue[] = [];
  const fingerprints: ThemeAHFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  let sprintCount = 0;
  const total = THEME_AH_DIFFICULTIES.length * THEME_AH_GATE1_SEEDS.length;

  for (const difficulty of THEME_AH_DIFFICULTIES) {
    for (const seed of THEME_AH_GATE1_SEEDS) {
      const played = playThemeAHRun(seed, difficulty, 'neither');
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

  throwIfIssues('テーマAH 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAH 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, sprintCount, fingerprints };
}

export function runThemeAHGate2(): ThemeAHGate2Result {
  const issues: ThemeAHIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AH_DIFFICULTIES) {
    for (const seed of THEME_AH_HAND_SEEDS) {
      for (const condition of THEME_AH_CONDITIONS) {
        const played = playThemeAHRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAH 必須ゲート2（不変条件）に失敗した', unique);
  return {
    violations: unique.length,
    checkedRuns,
    checkedSprints,
    issues: unique,
  };
}

export function runThemeAHGate3(): ThemeAHGate3Result {
  const issues: ThemeAHIntegrityIssue[] = [];
  const lines: ThemeAHGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AH_DIFFICULTIES.length * THEME_AH_HAND_SEEDS.length * THEME_AH_CONDITIONS.length;

  for (const difficulty of THEME_AH_DIFFICULTIES) {
    for (const seed of THEME_AH_HAND_SEEDS) {
      for (const condition of THEME_AH_CONDITIONS) {
        const played = playThemeAHRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AH_HAND_EXPECTED[key];
        const actual = formatThemeAHRun(played.result);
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

  throwIfIssues('テーマAH 必須ゲート3（手計算シード rd-tah-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAH 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAH(): {
  runs: ThemeAHRunResult[];
  pairsAvB: ThemeAHPairResult[];
  pairsAvNeither: ThemeAHPairResult[];
  pairsBvNeither: ThemeAHPairResult[];
} {
  const runs: ThemeAHRunResult[] = [];
  const pairsAvB: ThemeAHPairResult[] = [];
  const pairsAvNeither: ThemeAHPairResult[] = [];
  const pairsBvNeither: ThemeAHPairResult[] = [];
  const issues: ThemeAHIntegrityIssue[] = [];

  for (const difficulty of THEME_AH_DIFFICULTIES) {
    for (const seed of THEME_AH_EVAL_SEEDS) {
      const leave = playThemeAHRun(seed, difficulty, 'always-emergency-leave');
      const pacedown = playThemeAHRun(seed, difficulty, 'always-pacedown');
      const neither = playThemeAHRun(seed, difficulty, 'neither');
      issues.push(...leave.issues, ...pacedown.issues, ...neither.issues);
      runs.push(leave.result, pacedown.result, neither.result);
      pairsAvB.push(compareThemeAHPair(leave.result, pacedown.result));
      pairsAvNeither.push(compareThemeAHPair(leave.result, neither.result));
      pairsBvNeither.push(compareThemeAHPair(pacedown.result, neither.result));
    }
  }

  throwIfIssues('テーマAH 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAH(
  runs: ThemeAHRunResult[],
  pairsAvB: ThemeAHPairResult[],
  pairsAvNeither: ThemeAHPairResult[],
  pairsBvNeither: ThemeAHPairResult[],
) {
  const byDifficulty = (difficulty: ThemeAHDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeAHCondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeAHCondition) =>
      of(condition).filter((run) => run.status === 'won').length;
    const avgOf = (condition: ThemeAHCondition) => ({
      sprints: average(of(condition).map((run) => run.sprintsPlayed)),
      delivered: average(of(condition).map((run) => run.totalDelivered)),
      incidents: average(of(condition).map((run) => run.incidents)),
      leaveCount: average(of(condition).map((run) => run.leaveCount)),
      pacedownQuarterCount: average(of(condition).map((run) => run.pacedownQuarterCount)),
      pacedownActiveSprintCount: average(of(condition).map((run) => run.pacedownActiveSprintCount)),
    });
    return {
      difficulty,
      wins: {
        alwaysEmergencyLeave: wins('always-emergency-leave'),
        alwaysPacedown: wins('always-pacedown'),
        neither: wins('neither'),
        n: THEME_AH_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'always-emergency-leave',
        'always-pacedown',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-emergency-leave',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'neither',
      ),
      loseReasons: {
        alwaysEmergencyLeave: loseReasonDistribution(of('always-emergency-leave')),
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        alwaysEmergencyLeave: avgOf('always-emergency-leave'),
        alwaysPacedown: avgOf('always-pacedown'),
        neither: avgOf('neither'),
      },
      activationTotals: {
        leaveCount: of('always-emergency-leave').reduce((sum, run) => sum + run.leaveCount, 0),
        pacedownQuarterCount: of('always-pacedown').reduce(
          (sum, run) => sum + run.pacedownQuarterCount,
          0,
        ),
        pacedownActiveSprintCount: of('always-pacedown').reduce(
          (sum, run) => sum + run.pacedownActiveSprintCount,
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
