/**
 * テーマAA 検証ランナー。
 * skilledNoHire で always-pacedown / always-oncall / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeAAPair,
  formatThemeAARun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeAACondition,
  type ThemeAADifficulty,
  type ThemeAAPairResult,
  type ThemeAARunResult,
} from './compare';
import {
  THEME_AA_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE,
  THEME_AA_ONCALL_COST,
  THEME_AA_PACEDOWN_TASK_COUNT_MUL,
  type ThemeAAInspect,
  type ThemeAAMenu,
  type ThemeAASprintLogEntry,
} from './runtime';

export { formatThemeAARun } from './compare';

export const THEME_AA_HAND_SEEDS = ['rd-taa-1', 'rd-taa-2', 'rd-taa-3'] as const;
export const THEME_AA_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-taa-eval-${i + 1}`);
export const THEME_AA_DIFFICULTIES: ThemeAADifficulty[] = ['easy', 'normal'];
export const THEME_AA_CONDITIONS: ThemeAACondition[] = [
  'always-pacedown',
  'always-oncall',
  'neither',
];
export const THEME_AA_POLICY = 'skilledNoHire';
export const THEME_AA_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AA_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-taa-1:always-pacedown': 'lost/seniorBurnout/Q2/sp7/5674',
  'easy:rd-taa-1:always-oncall': 'lost/seniorBurnout/Q2/sp7/6385',
  'easy:rd-taa-1:neither': 'lost/seniorBurnout/Q1/sp2/1726',
  'easy:rd-taa-2:always-pacedown': 'lost/seniorBurnout/Q2/sp11/8133',
  'easy:rd-taa-2:always-oncall': 'lost/seniorBurnout/Q2/sp11/9447',
  'easy:rd-taa-2:neither': 'lost/seniorBurnout/Q2/sp11/9417',
  'easy:rd-taa-3:always-pacedown': 'lost/seniorBurnout/Q7/sp40/32471',
  'easy:rd-taa-3:always-oncall': 'lost/seniorBurnout/Q1/sp5/4047',
  'easy:rd-taa-3:neither': 'lost/seniorBurnout/Q1/sp5/4107',
  'normal:rd-taa-1:always-pacedown': 'lost/seniorBurnout/Q2/sp8/5417',
  'normal:rd-taa-1:always-oncall': 'lost/seniorBurnout/Q2/sp7/5572',
  'normal:rd-taa-1:neither': 'lost/seniorBurnout/Q1/sp2/1318',
  'normal:rd-taa-2:always-pacedown': 'lost/seniorBurnout/Q2/sp11/6976',
  'normal:rd-taa-2:always-oncall': 'lost/seniorBurnout/Q2/sp11/8132',
  'normal:rd-taa-2:neither': 'lost/seniorBurnout/Q2/sp11/7892',
  'normal:rd-taa-3:always-pacedown': 'lost/seniorBurnout/Q1/sp3/1705',
  'normal:rd-taa-3:always-oncall': 'lost/seniorBurnout/Q1/sp3/2051',
  'normal:rd-taa-3:neither': 'lost/seniorBurnout/Q1/sp3/2001',
};

export interface ThemeAAFingerprint {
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

export interface ThemeAAIntegrityIssue {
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
    | 'oncallRule'
    | 'autoContainHp'
    | 'exclusive'
    | 'activationOnNeither'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeAAGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeAAFingerprint[];
}

export interface ThemeAAGate2Result {
  violations: number;
  pacedownViolations: number;
  oncallViolations: number;
  autoContainHpViolations: number;
  exclusiveViolations: number;
  rngRosterViolations: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeAAIntegrityIssue[];
}

export interface ThemeAAGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMenu(condition: ThemeAACondition): ThemeAAMenu {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeAAFingerprint {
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

export function fingerprintsEqual(a: ThemeAAFingerprint, b: ThemeAAFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeAACondition,
  inspect: ThemeAAInspect,
): ThemeAARunResult {
  const win = log.status === 'won';
  const pacedownCount = inspect.pacedownCount;
  const oncallCount = inspect.oncallCount;
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeAADifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    pacedownCount,
    oncallCount,
    activationCount:
      condition === 'always-pacedown'
        ? pacedownCount
        : condition === 'always-oncall'
          ? oncallCount
          : 0,
  };
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeAADifficulty,
  condition: ThemeAACondition,
  inspect: ThemeAAInspect,
  snap: {
    sprint: {
      themeAAOncallActive?: boolean;
      fireEvents: { kind: string; hpCost?: number }[];
    } | null;
  },
): ThemeAAIntegrityIssue[] {
  const issues: ThemeAAIntegrityIssue[] = [];
  const push = (kind: ThemeAAIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.menu !== conditionMenu(condition)) {
    push('s1Decision', `menu が ${inspect.menu} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の判定が sprintRng を消費した`);
  }
  if (inspect.pacedownActive && inspect.oncallActive) {
    push('exclusive', 'ペースダウンとオンコール外注が同一時点で同時に有効');
  }
  if (
    inspect.pacedownQuarter !== null &&
    inspect.oncallQuarter !== null &&
    inspect.pacedownQuarter === inspect.oncallQuarter
  ) {
    push('exclusive', `同一四半期に Z と U が両方有効 q=${inspect.pacedownQuarter}`);
  }
  if (condition === 'neither' && (inspect.pacedownCount > 0 || inspect.oncallCount > 0)) {
    push('activationOnNeither', 'neither なのに発動または購入が発生した');
  }
  if (condition !== 'always-pacedown' && inspect.pacedownCount > 0) {
    push('exclusive', `${condition} なのにペースダウンが発生した`);
  }
  if (condition !== 'always-oncall' && inspect.oncallCount > 0) {
    push('exclusive', `${condition} なのにオンコール外注が発生した`);
  }
  if (snap.sprint) {
    if (inspect.oncallActive && snap.sprint.themeAAOncallActive !== true) {
      push('oncallRule', 'オンコール有効なのにスプリントへフラグが載っていない');
    }
    if (!inspect.oncallActive && snap.sprint.themeAAOncallActive) {
      push('exclusive', 'オンコール無効なのにスプリントフラグが立っている');
    }
    if (inspect.oncallActive) {
      for (const event of snap.sprint.fireEvents) {
        if (event.kind === 'auto-contain' && event.hpCost !== 0) {
          push('autoContainHp', `オンコール中の自動鎮火 HP が 0 ではない hpCost=${event.hpCost}`);
        }
      }
    }
  }

  let pacedownDecidedCount = 0;
  let oncallBoughtCount = 0;
  for (const entry of inspect.sprintLog) {
    const counted = checkSprintInvariants(condition, entry, push);
    pacedownDecidedCount += counted.pacedownDecided;
    oncallBoughtCount += counted.oncallBought;
  }

  if (condition === 'always-pacedown' && inspect.pacedownCount !== pacedownDecidedCount) {
    push(
      's1Decision',
      `pacedownCount=${inspect.pacedownCount} と s1 判定回数=${pacedownDecidedCount} が不一致`,
    );
  }
  if (condition === 'always-oncall' && inspect.oncallCount !== oncallBoughtCount) {
    push(
      'oncallRule',
      `oncallCount=${inspect.oncallCount} と購入回数=${oncallBoughtCount} が不一致`,
    );
  }
  if (condition === 'neither' && inspect.sprintLog.length > 0) {
    push('activationOnNeither', 'neither なのに実験ログが残った');
  }

  return issues;
}

function checkSprintInvariants(
  condition: ThemeAACondition,
  entry: ThemeAASprintLogEntry,
  push: (kind: ThemeAAIntegrityIssue['kind'], detail: string) => void,
): { pacedownDecided: number; oncallBought: number } {
  const loc = `Q${entry.quarter}s${entry.index}/${entry.kind}`;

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
  if (entry.index === 1 && entry.oncallQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに oncallQuarterBefore=${entry.oncallQuarterBefore}`,
    );
  }

  if (entry.pacedownActive && entry.oncallActive) {
    push('exclusive', `${loc} 同一スプリントで Z と U が同時に有効`);
  }

  if (condition === 'always-pacedown') {
    const shouldDecide = entry.index === 1;
    if (entry.pacedownDecided !== shouldDecide) {
      push(
        's1Decision',
        `${loc} Z の s1 判定が decided=${entry.pacedownDecided}（期待 ${shouldDecide}）`,
      );
    }
    if (shouldDecide && entry.pacedownQuarterAfter !== entry.quarter) {
      push(
        's1Decision',
        `${loc} s1 判定後の pacedownQuarter=${entry.pacedownQuarterAfter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.pacedownActive) {
      push('s1Decision', `${loc} always-pacedown なのに当四半期が無効`);
    }
    if (entry.budgetBefore !== entry.budgetAfter) {
      push(
        'budgetChanged',
        `${loc} 判定前後で予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
      );
      push('costNonZero', `${loc} コスト 0 違反`);
    }
    if (
      entry.pacedownActive &&
      !almostEqual(entry.modAfter, entry.modBefore * THEME_AA_PACEDOWN_TASK_COUNT_MUL)
    ) {
      push(
        'taskCountMul',
        `${loc} taskCountMul が ${entry.modBefore} -> ${entry.modAfter}（期待 ${entry.modBefore * THEME_AA_PACEDOWN_TASK_COUNT_MUL}）`,
      );
    }
    if (!entry.pacedownActive && !almostEqual(entry.modAfter, entry.modBefore)) {
      push('taskCountMul', `${loc} 無効なのに taskCountMul が変わった`);
    }
    if (entry.oncallDecided || entry.oncallBought || entry.oncallActive) {
      push('exclusive', `${loc} always-pacedown なのにオンコール判定が発生した`);
    }
  } else if (condition === 'always-oncall') {
    const shouldDecide = entry.index === 1;
    if (entry.oncallDecided !== shouldDecide) {
      push(
        'oncallRule',
        `${loc} U の s1 判定が decided=${entry.oncallDecided}（期待 ${shouldDecide}）`,
      );
    }
    if (entry.oncallBought) {
      if (entry.index !== 1) {
        push('oncallRule', `${loc} 購入が s1 以外で発生`);
      }
      if (entry.budgetBefore - entry.budgetAfter !== THEME_AA_ONCALL_COST) {
        push(
          'oncallRule',
          `${loc} 支払が 12 ではない before=${entry.budgetBefore} after=${entry.budgetAfter}`,
        );
      }
      if (
        !(
          entry.budgetBefore - THEME_AA_ONCALL_COST >
          THEME_AA_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE
        )
      ) {
        push('oncallRule', `${loc} 購入条件違反 budgetBefore=${entry.budgetBefore}`);
      }
    }
    if (
      entry.oncallDecided &&
      entry.budgetBefore - THEME_AA_ONCALL_COST > THEME_AA_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE &&
      !entry.oncallBought
    ) {
      push('oncallRule', `${loc} budget>27 なのにオンコール未購入`);
    }
    if (
      entry.oncallDecided &&
      !(
        entry.budgetBefore - THEME_AA_ONCALL_COST >
        THEME_AA_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE
      ) &&
      entry.oncallBought
    ) {
      push('oncallRule', `${loc} budget<=27 なのにオンコール購入`);
    }
    if (!entry.oncallBought && entry.budgetBefore !== entry.budgetAfter) {
      push(
        'oncallRule',
        `${loc} 未購入なのに予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
      );
    }
    if (entry.oncallActive && !entry.oncallBought && entry.index === 1) {
      // s1 で未購入なら当四半期は無効であるべき。前四半期の持ち越しは startNextQuarter で解除する。
      push('oncallRule', `${loc} s1 未購入なのにオンコールが有効`);
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push(
        'taskCountMul',
        `${loc} always-oncall なのに taskCountMul が ${entry.modBefore} -> ${entry.modAfter}`,
      );
    }
    if (entry.pacedownDecided || entry.pacedownActive) {
      push('exclusive', `${loc} always-oncall なのにペースダウン判定が発生した`);
    }
  } else {
    if (
      entry.pacedownDecided ||
      entry.pacedownActive ||
      entry.oncallDecided ||
      entry.oncallBought
    ) {
      push('activationOnNeither', `${loc} neither なのに判定が発生した`);
    }
    if (entry.budgetBefore !== entry.budgetAfter) {
      push('budgetChanged', `${loc} neither なのに予算が変わった`);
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

  return {
    pacedownDecided: entry.pacedownDecided ? 1 : 0,
    oncallBought: entry.oncallBought ? 1 : 0,
  };
}

export function playThemeAARun(
  seed: string,
  difficulty: ThemeAADifficulty,
  condition: ThemeAACondition,
): {
  log: RunLog;
  result: ThemeAARunResult;
  fingerprint: ThemeAAFingerprint;
  inspect: ThemeAAInspect;
  issues: ThemeAAIntegrityIssue[];
} {
  const issues: ThemeAAIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeAAInspect | null;
    budget: number;
    rosterIds: string[];
    rosterNextId: number;
  } = {
    inspect: null,
    budget: 0,
    rosterIds: [],
    rosterNextId: 0,
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeAAMenu(conditionMenu(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeAAInspect();
    captured.inspect = inspect;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, {
        sprint: snap.sprint
          ? {
              themeAAOncallActive: snap.sprint.themeAAOncallActive,
              fireEvents: snap.sprint.fireEvents,
            }
          : null,
      }),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AA_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    return {
      log,
      result: runResultFromLog(log, condition, inspect),
      fingerprint: fingerprintFromLog(log, {
        budget: captured.budget,
        rosterIds: captured.rosterIds,
        rosterNextId: captured.rosterNextId,
      }),
      inspect,
      issues,
    };
  } finally {
    proto.startRun = originalStartRun;
    proto.snapshot = originalSnapshot;
  }
}

function uniqueIssues(issues: ThemeAAIntegrityIssue[]): ThemeAAIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeAAIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeAAGate1(baselineFingerprints: ThemeAAFingerprint[]): ThemeAAGate1Result {
  const issues: ThemeAAIntegrityIssue[] = [];
  const fingerprints: ThemeAAFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_AA_DIFFICULTIES.length * THEME_AA_EVAL_SEEDS.length;

  for (const difficulty of THEME_AA_DIFFICULTIES) {
    for (const seed of THEME_AA_EVAL_SEEDS) {
      const played = playThemeAARun(seed, difficulty, 'neither');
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
          detail: `neither が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('テーマAA 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAA 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, fingerprints };
}

export function runThemeAAGate2(): ThemeAAGate2Result {
  const issues: ThemeAAIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AA_DIFFICULTIES) {
    for (const seed of THEME_AA_HAND_SEEDS) {
      for (const condition of THEME_AA_CONDITIONS) {
        const played = playThemeAARun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAA 必須ゲート2（不変条件）に失敗した', unique);
  const pacedownKinds = new Set([
    's1Decision',
    'costNonZero',
    'quarterNotCleared',
    'budgetChanged',
    'taskCountMul',
    'bossFloor',
  ]);
  return {
    violations: unique.length,
    pacedownViolations: unique.filter((issue) => pacedownKinds.has(issue.kind)).length,
    oncallViolations: unique.filter((issue) => issue.kind === 'oncallRule').length,
    autoContainHpViolations: unique.filter((issue) => issue.kind === 'autoContainHp').length,
    exclusiveViolations: unique.filter(
      (issue) => issue.kind === 'exclusive' || issue.kind === 'activationOnNeither',
    ).length,
    rngRosterViolations: unique.filter(
      (issue) => issue.kind === 'rngChanged' || issue.kind === 'rosterChanged',
    ).length,
    checkedRuns,
    checkedSprints,
    issues: unique,
  };
}

export function runThemeAAGate3(): ThemeAAGate3Result {
  const issues: ThemeAAIntegrityIssue[] = [];
  const lines: ThemeAAGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AA_DIFFICULTIES.length * THEME_AA_HAND_SEEDS.length * THEME_AA_CONDITIONS.length;

  for (const difficulty of THEME_AA_DIFFICULTIES) {
    for (const seed of THEME_AA_HAND_SEEDS) {
      for (const condition of THEME_AA_CONDITIONS) {
        const played = playThemeAARun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AA_HAND_EXPECTED[key];
        const actual = formatThemeAARun(played.result);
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

  throwIfIssues('テーマAA 必須ゲート3（手計算シード rd-taa-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAA 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAA(): {
  runs: ThemeAARunResult[];
  pairsAvB: ThemeAAPairResult[];
  pairsAvNeither: ThemeAAPairResult[];
  pairsBvNeither: ThemeAAPairResult[];
} {
  const runs: ThemeAARunResult[] = [];
  const pairsAvB: ThemeAAPairResult[] = [];
  const pairsAvNeither: ThemeAAPairResult[] = [];
  const pairsBvNeither: ThemeAAPairResult[] = [];
  const issues: ThemeAAIntegrityIssue[] = [];

  for (const difficulty of THEME_AA_DIFFICULTIES) {
    for (const seed of THEME_AA_EVAL_SEEDS) {
      const pacedown = playThemeAARun(seed, difficulty, 'always-pacedown');
      const oncall = playThemeAARun(seed, difficulty, 'always-oncall');
      const neither = playThemeAARun(seed, difficulty, 'neither');
      issues.push(...pacedown.issues, ...oncall.issues, ...neither.issues);
      runs.push(pacedown.result, oncall.result, neither.result);
      pairsAvB.push(compareThemeAAPair(pacedown.result, oncall.result));
      pairsAvNeither.push(compareThemeAAPair(pacedown.result, neither.result));
      pairsBvNeither.push(compareThemeAAPair(oncall.result, neither.result));
    }
  }

  throwIfIssues('テーマAA 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAA(
  runs: ThemeAARunResult[],
  pairsAvB: ThemeAAPairResult[],
  pairsAvNeither: ThemeAAPairResult[],
  pairsBvNeither: ThemeAAPairResult[],
) {
  const byDifficulty = (difficulty: ThemeAADifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeAACondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeAACondition) =>
      of(condition).filter((run) => run.outcome === 'win').length;
    return {
      difficulty,
      wins: {
        alwaysPacedown: wins('always-pacedown'),
        alwaysOncall: wins('always-oncall'),
        neither: wins('neither'),
        n: THEME_AA_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'always-oncall',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-oncall',
        'neither',
      ),
      loseReasons: {
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        alwaysOncall: loseReasonDistribution(of('always-oncall')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        alwaysPacedown: {
          sprints: average(of('always-pacedown').map((run) => run.survivedSprints)),
          delivered: average(of('always-pacedown').map((run) => run.totalDelivered)),
          pacedownCount: average(of('always-pacedown').map((run) => run.pacedownCount)),
        },
        alwaysOncall: {
          sprints: average(of('always-oncall').map((run) => run.survivedSprints)),
          delivered: average(of('always-oncall').map((run) => run.totalDelivered)),
          oncallCount: average(of('always-oncall').map((run) => run.oncallCount)),
        },
        neither: {
          sprints: average(of('neither').map((run) => run.survivedSprints)),
          delivered: average(of('neither').map((run) => run.totalDelivered)),
        },
      },
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
