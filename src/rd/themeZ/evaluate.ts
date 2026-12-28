/**
 * テーマZ 検証ランナー。
 * skilledNoHire で always-pacedown / baseline を回し、必須ゲート違反があれば例外で止める。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeZPair,
  formatHandCalcLine,
  loseReasonDistribution,
  summarizePairs,
  type ThemeZCondition,
  type ThemeZDifficulty,
  type ThemeZPairResult,
  type ThemeZRunResult,
} from './compare';
import {
  THEME_Z_TASK_COUNT_MUL,
  type ThemeZPacedownMode,
  type ThemeZSprintLogEntry,
} from './runtime';

export const THEME_Z_HAND_SEEDS = ['rd-tz-1', 'rd-tz-2', 'rd-tz-3'] as const;
export const THEME_Z_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tz-eval-${i + 1}`);
export const THEME_Z_DIFFICULTIES: ThemeZDifficulty[] = ['easy', 'normal'];
export const THEME_Z_CONDITIONS: ThemeZCondition[] = ['always-pacedown', 'baseline'];
export const THEME_Z_POLICY = 'skilledNoHire';

/** 手計算シード先頭 3 件の期待値。独立 16 seed の前に全項目一致を要求する。 */
export const THEME_Z_HAND_EXPECTED: Record<string, { line: string; incidents: number }> = {
  'easy:rd-tz-1:always-pacedown': { line: 'lost/kpiMissed/Q7/sp42/33504/cnt7', incidents: 45 },
  'easy:rd-tz-1:baseline': { line: 'lost/kpiMissed/Q7/sp42/38463/cnt0', incidents: 56 },
  'normal:rd-tz-1:always-pacedown': {
    line: 'lost/seniorBurnout/Q1/sp3/1654/cnt1',
    incidents: 10,
  },
  'normal:rd-tz-1:baseline': { line: 'lost/seniorBurnout/Q5/sp30/22110/cnt0', incidents: 52 },
  'easy:rd-tz-2:always-pacedown': {
    line: 'lost/seniorBurnout/Q1/sp6/4676/cnt1',
    incidents: 8,
  },
  'easy:rd-tz-2:baseline': { line: 'won/-/Q4/sp24/20036/cnt0', incidents: 35 },
  'normal:rd-tz-2:always-pacedown': { line: 'won/-/Q3/sp18/11947/cnt3', incidents: 28 },
  'normal:rd-tz-2:baseline': { line: 'won/-/Q5/sp30/23190/cnt0', incidents: 54 },
  'easy:rd-tz-3:always-pacedown': {
    line: 'lost/seniorBurnout/Q3/sp17/14215/cnt3',
    incidents: 20,
  },
  'easy:rd-tz-3:baseline': { line: 'lost/reviewFreeze/Q4/sp24/20182/cnt0', incidents: 29 },
  'normal:rd-tz-3:always-pacedown': {
    line: 'lost/budgetExhausted/Q5/sp29/17958/cnt5',
    incidents: 38,
  },
  'normal:rd-tz-3:baseline': { line: 'lost/seniorBurnout/Q2/sp9/7227/cnt0', incidents: 18 },
};

export interface ThemeZFingerprint {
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

export interface ThemeZIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 's1Decision'
    | 'costNonZero'
    | 'quarterNotCleared'
    | 'rngChanged'
    | 'rosterChanged'
    | 'budgetChanged'
    | 'taskCountMul'
    | 'bossFloor'
    | 'pacedownOnBaseline'
    | 'handCalcMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeZGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeZFingerprint[];
}

export interface ThemeZGate2Result {
  violations: number;
  checkedRuns: number;
  checkedSprints: number;
}

export interface ThemeZGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMode(condition: ThemeZCondition): ThemeZPacedownMode {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeZFingerprint {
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

export function fingerprintsEqual(a: ThemeZFingerprint, b: ThemeZFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeZCondition,
  pacedownCount: number,
): ThemeZRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeZDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    pacedownCount,
    incidents: Math.round(log.totals.incidents ?? 0),
  };
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

export function collectInvariantIssues(
  seed: string,
  difficulty: string,
  condition: ThemeZCondition,
  inspect: ReturnType<RunEngine['themeZInspect']>,
): ThemeZIntegrityIssue[] {
  const issues: ThemeZIntegrityIssue[] = [];
  const push = (kind: ThemeZIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.mode !== conditionMode(condition)) {
    push('s1Decision', `mode が ${inspect.mode} で条件 ${condition} と不一致`);
  }

  if (condition === 'baseline') {
    if (inspect.pacedownCount !== 0) {
      push('pacedownOnBaseline', `baseline なのに pacedownCount=${inspect.pacedownCount}`);
    }
    if (inspect.pacedownQuarter !== null) {
      push('pacedownOnBaseline', `baseline なのに pacedownQuarter=${inspect.pacedownQuarter}`);
    }
  }

  let decidedCount = 0;
  for (const entry of inspect.sprintLog) {
    decidedCount += checkSprintInvariants(condition, entry, push);
  }

  if (condition === 'always-pacedown' && inspect.pacedownCount !== decidedCount) {
    push(
      's1Decision',
      `pacedownCount=${inspect.pacedownCount} と s1 判定回数=${decidedCount} が不一致`,
    );
  }
  if (condition === 'baseline' && decidedCount !== 0) {
    push('pacedownOnBaseline', `baseline なのに s1 判定が ${decidedCount} 回発生した`);
  }

  return issues;
}

function checkSprintInvariants(
  condition: ThemeZCondition,
  entry: ThemeZSprintLogEntry,
  push: (kind: ThemeZIntegrityIssue['kind'], detail: string) => void,
): number {
  const loc = `Q${entry.quarter}s${entry.index}/${entry.kind}`;

  if (entry.budgetBefore !== entry.budgetAfter) {
    push(
      'budgetChanged',
      `${loc} 判定前後で予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
    );
    push('costNonZero', `${loc} コスト 0 違反`);
  }
  if (JSON.stringify(entry.rosterIdsBefore) !== JSON.stringify(entry.rosterIdsAfter)) {
    push('rosterChanged', `${loc} 判定前後でロスター ID が変わった`);
  }
  if (entry.rosterNextIdBefore !== entry.rosterNextIdAfter) {
    push('rosterChanged', `${loc} 判定前後で roster.nextId が変わった`);
  }
  if (entry.rngBefore !== entry.rngAfter) {
    push('rngChanged', `${loc} 判定が sprintRng を消費した`);
  }

  if (entry.index === 1 && entry.pacedownQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに pacedownQuarterBefore=${entry.pacedownQuarterBefore}`,
    );
  }

  if (condition === 'baseline') {
    if (entry.decided || entry.active) {
      push(
        'pacedownOnBaseline',
        `${loc} baseline なのに decided=${entry.decided} active=${entry.active}`,
      );
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push(
        'taskCountMul',
        `${loc} baseline なのに taskCountMul が ${entry.modBefore} -> ${entry.modAfter}`,
      );
    }
  } else {
    const shouldDecide = entry.index === 1;
    if (entry.decided !== shouldDecide) {
      push('s1Decision', `${loc} s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`);
    }
    if (shouldDecide && entry.pacedownQuarterAfter !== entry.quarter) {
      push(
        's1Decision',
        `${loc} s1 判定後の pacedownQuarter=${entry.pacedownQuarterAfter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.active) {
      push('s1Decision', `${loc} always-pacedown なのに当四半期が無効`);
    }
    if (entry.active && !almostEqual(entry.modAfter, entry.modBefore * THEME_Z_TASK_COUNT_MUL)) {
      push(
        'taskCountMul',
        `${loc} taskCountMul が ${entry.modBefore} -> ${entry.modAfter}（期待 ${entry.modBefore * THEME_Z_TASK_COUNT_MUL}）`,
      );
    }
    if (!entry.active && !almostEqual(entry.modAfter, entry.modBefore)) {
      push('taskCountMul', `${loc} 無効なのに taskCountMul が変わった`);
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

  return entry.decided ? 1 : 0;
}

export function playThemeZRun(
  seed: string,
  difficulty: ThemeZDifficulty,
  condition: ThemeZCondition,
): {
  log: RunLog;
  result: ThemeZRunResult;
  fingerprint: ThemeZFingerprint;
  inspect: ReturnType<RunEngine['themeZInspect']>;
  issues: ThemeZIntegrityIssue[];
} {
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ReturnType<RunEngine['themeZInspect']> | null;
    budget: number;
    rosterIds: string[];
    rosterNextId: number;
    pacedownCount: number;
  } = {
    inspect: null,
    budget: 0,
    rosterIds: [],
    rosterNextId: 0,
    pacedownCount: 0,
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeZPacedownMode(conditionMode(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeZInspect();
    captured.inspect = inspect;
    captured.pacedownCount = inspect.pacedownCount;
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_Z_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    return {
      log,
      result: runResultFromLog(log, condition, captured.pacedownCount),
      fingerprint: fingerprintFromLog(log, {
        budget: captured.budget,
        rosterIds: captured.rosterIds,
        rosterNextId: captured.rosterNextId,
      }),
      inspect,
      issues: collectInvariantIssues(seed, difficulty, condition, inspect),
    };
  } finally {
    proto.startRun = originalStartRun;
    proto.snapshot = originalSnapshot;
  }
}

function throwIfIssues(label: string, issues: ThemeZIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const summary = issues
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeZGate1(baselineFingerprints: ThemeZFingerprint[]): ThemeZGate1Result {
  const issues: ThemeZIntegrityIssue[] = [];
  const fingerprints: ThemeZFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_Z_DIFFICULTIES.length * THEME_Z_SEEDS.length;

  for (const difficulty of THEME_Z_DIFFICULTIES) {
    for (const seed of THEME_Z_SEEDS) {
      const played = playThemeZRun(seed, difficulty, 'baseline');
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
          detail: `baseline が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('テーマZ 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマZ 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, fingerprints };
}

export function runThemeZGate2(): ThemeZGate2Result {
  const issues: ThemeZIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_Z_DIFFICULTIES) {
    for (const seed of THEME_Z_HAND_SEEDS) {
      for (const condition of THEME_Z_CONDITIONS) {
        const played = playThemeZRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  throwIfIssues('テーマZ 必須ゲート2（不変条件）に失敗した', issues);
  return { violations: 0, checkedRuns, checkedSprints };
}

export function runThemeZGate3(): ThemeZGate3Result {
  const issues: ThemeZIntegrityIssue[] = [];
  const lines: ThemeZGate3Result['lines'] = [];
  let matched = 0;
  const total = THEME_Z_DIFFICULTIES.length * THEME_Z_HAND_SEEDS.length * THEME_Z_CONDITIONS.length;

  for (const difficulty of THEME_Z_DIFFICULTIES) {
    for (const seed of THEME_Z_HAND_SEEDS) {
      for (const condition of THEME_Z_CONDITIONS) {
        const played = playThemeZRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_Z_HAND_EXPECTED[key];
        const actualLine = formatHandCalcLine(played.result);
        const actual = `${actualLine} (incidents ${played.result.incidents})`;
        const expectedText = expected ? `${expected.line} (incidents ${expected.incidents})` : '';
        lines.push({ key, expected: expectedText, actual });
        if (!expected) {
          issues.push({
            kind: 'handCalcMismatch',
            seed,
            difficulty,
            detail: `期待値が未定義: ${key}`,
          });
          continue;
        }
        if (actualLine !== expected.line || played.result.incidents !== expected.incidents) {
          issues.push({
            kind: 'handCalcMismatch',
            seed,
            difficulty,
            detail: `${condition} 期待=${expectedText} 実際=${actual}`,
          });
          continue;
        }
        matched += 1;
      }
    }
  }

  throwIfIssues('テーマZ 必須ゲート3（手計算シード rd-tz-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマZ 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeZ(options: { baselineFingerprints: ThemeZFingerprint[] }): {
  gate1: ThemeZGate1Result;
  gate2: ThemeZGate2Result;
  gate3: ThemeZGate3Result;
  runs: ThemeZRunResult[];
  pairs: ThemeZPairResult[];
} {
  const gate1 = runThemeZGate1(options.baselineFingerprints);
  const gate2 = runThemeZGate2();
  const gate3 = runThemeZGate3();

  const runs: ThemeZRunResult[] = [];
  const byKey = new Map<string, ThemeZRunResult>();
  const issues: ThemeZIntegrityIssue[] = [];

  for (const difficulty of THEME_Z_DIFFICULTIES) {
    for (const seed of THEME_Z_SEEDS) {
      for (const condition of THEME_Z_CONDITIONS) {
        const played = playThemeZRun(seed, difficulty, condition);
        issues.push(...played.issues);
        runs.push(played.result);
        byKey.set(`${difficulty}:${seed}:${condition}`, played.result);
      }
    }
  }
  throwIfIssues('テーマZ 本検証の整合性確認に失敗した', issues);

  const pairs: ThemeZPairResult[] = [];
  for (const difficulty of THEME_Z_DIFFICULTIES) {
    for (const seed of THEME_Z_SEEDS) {
      const alwaysPacedown = byKey.get(`${difficulty}:${seed}:always-pacedown`);
      const baseline = byKey.get(`${difficulty}:${seed}:baseline`);
      if (!alwaysPacedown || !baseline) {
        throw new Error(`ペアが欠落: ${difficulty} ${seed}`);
      }
      pairs.push(compareThemeZPair(alwaysPacedown, baseline));
    }
  }

  return { gate1, gate2, gate3, runs, pairs };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeZ(runs: ThemeZRunResult[], pairs: ThemeZPairResult[]) {
  const byDifficulty = (difficulty: ThemeZDifficulty) => {
    const subsetRuns = runs.filter((run) => run.difficulty === difficulty);
    const subsetPairs = pairs.filter((pair) => pair.difficulty === difficulty);
    const of = (condition: ThemeZCondition) =>
      subsetRuns.filter((run) => run.condition === condition);
    const wins = (condition: ThemeZCondition) =>
      of(condition).filter((run) => run.outcome === 'win').length;
    const pacedown = of('always-pacedown');
    return {
      difficulty,
      wins: {
        alwaysPacedown: wins('always-pacedown'),
        baseline: wins('baseline'),
        n: THEME_Z_SEEDS.length,
      },
      pairs: summarizePairs(subsetPairs),
      loseReasons: {
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        baseline: loseReasonDistribution(of('baseline')),
      },
      averages: {
        alwaysPacedown: {
          sprints: average(of('always-pacedown').map((run) => run.survivedSprints)),
          delivered: average(of('always-pacedown').map((run) => run.totalDelivered)),
          incidents: average(of('always-pacedown').map((run) => run.incidents)),
          pacedownCount: average(pacedown.map((run) => run.pacedownCount)),
        },
        baseline: {
          sprints: average(of('baseline').map((run) => run.survivedSprints)),
          delivered: average(of('baseline').map((run) => run.totalDelivered)),
          incidents: average(of('baseline').map((run) => run.incidents)),
          pacedownCount: average(of('baseline').map((run) => run.pacedownCount)),
        },
      },
    };
  };
  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
