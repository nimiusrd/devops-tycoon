/**
 * テーマAB 検証ランナー。
 * skilledNoHire で always-pacedown / always-external-qa / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeABPair,
  formatThemeABRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeABCondition,
  type ThemeABDifficulty,
  type ThemeABPairResult,
  type ThemeABRunResult,
} from './compare';
import {
  THEME_AB_INCIDENT_RATE_CLAMP_MAX,
  THEME_AB_INCIDENT_RATE_CLAMP_MIN,
  THEME_AB_PACEDOWN_TASK_COUNT_MUL,
  THEME_AB_QA_BUDGET_REMAINING_MIN_EXCLUSIVE,
  THEME_AB_QA_COST,
  THEME_AB_QA_INCIDENT_RATE_MUL,
  type ThemeABInspect,
  type ThemeABMenu,
  type ThemeABSprintLogEntry,
} from './runtime';

export { formatThemeABRun } from './compare';

export const THEME_AB_HAND_SEEDS = ['rd-tab-1', 'rd-tab-2', 'rd-tab-3'] as const;
export const THEME_AB_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tab-eval-${i + 1}`);
export const THEME_AB_DIFFICULTIES: ThemeABDifficulty[] = ['easy', 'normal'];
export const THEME_AB_CONDITIONS: ThemeABCondition[] = [
  'always-pacedown',
  'always-external-qa',
  'neither',
];
export const THEME_AB_POLICY = 'skilledNoHire';
export const THEME_AB_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AB_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tab-1:always-pacedown': 'lost/seniorBurnout/Q3/sp15/12421/cnt3',
  'easy:rd-tab-1:always-external-qa': 'lost/seniorBurnout/Q2/sp9/8150/cnt2',
  'easy:rd-tab-1:neither': 'lost/seniorBurnout/Q1/sp4/3232/cnt0',
  'easy:rd-tab-2:always-pacedown': 'lost/seniorBurnout/Q1/sp6/5121/cnt1',
  'easy:rd-tab-2:always-external-qa': 'lost/seniorBurnout/Q1/sp6/5432/cnt1',
  'easy:rd-tab-2:neither': 'lost/seniorBurnout/Q1/sp6/5558/cnt0',
  'easy:rd-tab-3:always-pacedown': 'lost/seniorBurnout/Q1/sp3/1954/cnt1',
  'easy:rd-tab-3:always-external-qa': 'lost/seniorBurnout/Q1/sp3/2405/cnt1',
  'easy:rd-tab-3:neither': 'lost/seniorBurnout/Q1/sp3/2535/cnt0',
  'normal:rd-tab-1:always-pacedown': 'lost/seniorBurnout/Q2/sp9/5993/cnt2',
  'normal:rd-tab-1:always-external-qa': 'lost/seniorBurnout/Q2/sp9/6978/cnt2',
  'normal:rd-tab-1:neither': 'lost/seniorBurnout/Q2/sp9/6877/cnt0',
  'normal:rd-tab-2:always-pacedown': 'lost/seniorBurnout/Q1/sp6/4230/cnt1',
  'normal:rd-tab-2:always-external-qa': 'won/-/Q2/sp12/9560/cnt2',
  'normal:rd-tab-2:neither': 'lost/seniorBurnout/Q1/sp3/2058/cnt0',
  'normal:rd-tab-3:always-pacedown': 'lost/seniorBurnout/Q1/sp2/1004/cnt1',
  'normal:rd-tab-3:always-external-qa': 'lost/seniorBurnout/Q1/sp3/1871/cnt1',
  'normal:rd-tab-3:neither': 'lost/seniorBurnout/Q1/sp3/1893/cnt0',
};

export interface ThemeABFingerprint {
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

export interface ThemeABIntegrityIssue {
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
    | 'qaRule'
    | 'qaMul'
    | 'qaClamp'
    | 'exclusive'
    | 'activationOnNeither'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeABGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeABFingerprint[];
}

export interface ThemeABGate2Result {
  violations: number;
  pacedownViolations: number;
  qaViolations: number;
  qaMulViolations: number;
  qaClampViolations: number;
  exclusiveViolations: number;
  rngRosterViolations: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeABIntegrityIssue[];
}

export interface ThemeABGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMenu(condition: ThemeABCondition): ThemeABMenu {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeABFingerprint {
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

export function fingerprintsEqual(a: ThemeABFingerprint, b: ThemeABFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeABCondition,
  inspect: ThemeABInspect,
): ThemeABRunResult {
  const win = log.status === 'won';
  const pacedownCount = inspect.pacedownCount;
  const qaCount = inspect.qaCount;
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeABDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    pacedownCount,
    qaCount,
    activationCount:
      condition === 'always-pacedown'
        ? pacedownCount
        : condition === 'always-external-qa'
          ? qaCount
          : 0,
  };
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeABDifficulty,
  condition: ThemeABCondition,
  inspect: ThemeABInspect,
  snap: {
    sprint: {
      cardEffects: { incidentRateMul: number };
      cardPiles: { played: number[] };
    } | null;
  },
): ThemeABIntegrityIssue[] {
  const issues: ThemeABIntegrityIssue[] = [];
  const push = (kind: ThemeABIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.menu !== conditionMenu(condition)) {
    push('s1Decision', `menu が ${inspect.menu} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の判定が sprintRng を消費した`);
  }
  if (inspect.pacedownActive && inspect.qaActive) {
    push('exclusive', 'ペースダウンと外部 QA 支援が同一時点で同時に有効');
  }
  if (
    inspect.pacedownQuarter !== null &&
    inspect.qaQuarter !== null &&
    inspect.pacedownQuarter === inspect.qaQuarter
  ) {
    push('exclusive', `同一四半期に Z と V が両方有効 q=${inspect.pacedownQuarter}`);
  }
  if (condition === 'neither' && (inspect.pacedownCount > 0 || inspect.qaCount > 0)) {
    push('activationOnNeither', 'neither なのに発動または購入が発生した');
  }
  if (condition !== 'always-pacedown' && inspect.pacedownCount > 0) {
    push('exclusive', `${condition} なのにペースダウンが発生した`);
  }
  if (condition !== 'always-external-qa' && inspect.qaCount > 0) {
    push('exclusive', `${condition} なのに外部 QA 支援が発生した`);
  }
  if (snap.sprint) {
    if (
      inspect.qaActive &&
      inspect.sprintPassiveIncidentRateMul !== null &&
      inspect.lastMulAfter !== null &&
      !almostEqual(inspect.sprintPassiveIncidentRateMul, inspect.lastMulAfter)
    ) {
      push(
        'qaMul',
        `カード再合成の基準係数が開始時 ×0.65 から外れた passive=${inspect.sprintPassiveIncidentRateMul} start=${inspect.lastMulAfter}`,
      );
    }
    if (inspect.qaActive && snap.sprint.cardPiles.played.length > 0) {
      const mul = snap.sprint.cardEffects.incidentRateMul;
      if (mul < THEME_AB_INCIDENT_RATE_CLAMP_MIN || mul > THEME_AB_INCIDENT_RATE_CLAMP_MAX) {
        push('qaClamp', `カード発動後の incidentRateMul が [0.3, 3] 外 mul=${mul}`);
      }
    }
  }

  let pacedownDecidedCount = 0;
  let qaBoughtCount = 0;
  for (const entry of inspect.sprintLog) {
    const counted = checkSprintInvariants(condition, entry, push);
    pacedownDecidedCount += counted.pacedownDecided;
    qaBoughtCount += counted.qaBought;
  }

  if (condition === 'always-pacedown' && inspect.pacedownCount !== pacedownDecidedCount) {
    push(
      's1Decision',
      `pacedownCount=${inspect.pacedownCount} と s1 判定回数=${pacedownDecidedCount} が不一致`,
    );
  }
  if (condition === 'always-external-qa' && inspect.qaCount !== qaBoughtCount) {
    push('qaRule', `qaCount=${inspect.qaCount} と購入回数=${qaBoughtCount} が不一致`);
  }
  if (condition === 'neither' && inspect.sprintLog.length > 0) {
    push('activationOnNeither', 'neither なのに実験ログが残った');
  }

  return issues;
}

function checkSprintInvariants(
  condition: ThemeABCondition,
  entry: ThemeABSprintLogEntry,
  push: (kind: ThemeABIntegrityIssue['kind'], detail: string) => void,
): { pacedownDecided: number; qaBought: number } {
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
  if (entry.index === 1 && entry.qaQuarterBefore !== null) {
    push('quarterNotCleared', `${loc} 四半期初回なのに qaQuarterBefore=${entry.qaQuarterBefore}`);
  }

  if (entry.pacedownActive && entry.qaActive) {
    push('exclusive', `${loc} 同一スプリントで Z と V が同時に有効`);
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
      !almostEqual(entry.modAfter, entry.modBefore * THEME_AB_PACEDOWN_TASK_COUNT_MUL)
    ) {
      push(
        'taskCountMul',
        `${loc} taskCountMul が ${entry.modBefore} -> ${entry.modAfter}（期待 ${entry.modBefore * THEME_AB_PACEDOWN_TASK_COUNT_MUL}）`,
      );
    }
    if (!entry.pacedownActive && !almostEqual(entry.modAfter, entry.modBefore)) {
      push('taskCountMul', `${loc} 無効なのに taskCountMul が変わった`);
    }
    if (entry.qaDecided || entry.qaBought || entry.qaActive) {
      push('exclusive', `${loc} always-pacedown なのに外部 QA 判定が発生した`);
    }
    if (
      entry.mulBefore !== null &&
      entry.mulAfter !== null &&
      !almostEqual(entry.mulAfter, entry.mulBefore)
    ) {
      push('qaMul', `${loc} always-pacedown なのに incidentRateMul が変わった`);
    }
  } else if (condition === 'always-external-qa') {
    const shouldDecide = entry.index === 1;
    if (entry.qaDecided !== shouldDecide) {
      push('qaRule', `${loc} V の s1 判定が decided=${entry.qaDecided}（期待 ${shouldDecide}）`);
    }
    if (entry.qaBought) {
      if (entry.index !== 1) {
        push('qaRule', `${loc} 購入が s1 以外で発生`);
      }
      if (entry.budgetBefore - entry.budgetAfter !== THEME_AB_QA_COST) {
        push(
          'qaRule',
          `${loc} 支払が 12 ではない before=${entry.budgetBefore} after=${entry.budgetAfter}`,
        );
      }
      if (!(entry.budgetBefore - THEME_AB_QA_COST > THEME_AB_QA_BUDGET_REMAINING_MIN_EXCLUSIVE)) {
        push('qaRule', `${loc} 購入条件違反 budgetBefore=${entry.budgetBefore}`);
      }
    }
    if (
      entry.qaDecided &&
      entry.budgetBefore - THEME_AB_QA_COST > THEME_AB_QA_BUDGET_REMAINING_MIN_EXCLUSIVE &&
      !entry.qaBought
    ) {
      push('qaRule', `${loc} budget>27 なのに外部 QA 未購入`);
    }
    if (
      entry.qaDecided &&
      !(entry.budgetBefore - THEME_AB_QA_COST > THEME_AB_QA_BUDGET_REMAINING_MIN_EXCLUSIVE) &&
      entry.qaBought
    ) {
      push('qaRule', `${loc} budget<=27 なのに外部 QA 購入`);
    }
    if (!entry.qaBought && entry.budgetBefore !== entry.budgetAfter) {
      push(
        'qaRule',
        `${loc} 未購入なのに予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
      );
    }
    if (entry.qaActive && !entry.qaBought && entry.index === 1) {
      push('qaRule', `${loc} s1 未購入なのに外部 QA が有効`);
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push(
        'taskCountMul',
        `${loc} always-external-qa なのに taskCountMul が ${entry.modBefore} -> ${entry.modAfter}`,
      );
    }
    if (entry.pacedownDecided || entry.pacedownActive) {
      push('exclusive', `${loc} always-external-qa なのにペースダウン判定が発生した`);
    }
    if (entry.mulBefore === null || entry.mulAfter === null) {
      push('qaMul', `${loc} incidentRateMul ログが欠落`);
    } else if (entry.qaActive) {
      if (!almostEqual(entry.mulAfter, entry.mulBefore * THEME_AB_QA_INCIDENT_RATE_MUL)) {
        push('qaMul', `${loc} ×0.65 未適用 before=${entry.mulBefore} after=${entry.mulAfter}`);
      }
      if (entry.passiveMul !== null && !almostEqual(entry.passiveMul, entry.mulAfter)) {
        push(
          'qaMul',
          `${loc} カード再合成基準が開始時係数と不一致 passive=${entry.passiveMul} after=${entry.mulAfter}`,
        );
      }
    } else if (!almostEqual(entry.mulAfter, entry.mulBefore)) {
      push('qaMul', `${loc} QA 無効なのに incidentRateMul が変わった`);
    }
  } else {
    if (entry.pacedownDecided || entry.pacedownActive || entry.qaDecided || entry.qaBought) {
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
    qaBought: entry.qaBought ? 1 : 0,
  };
}

export function playThemeABRun(
  seed: string,
  difficulty: ThemeABDifficulty,
  condition: ThemeABCondition,
): {
  log: RunLog;
  result: ThemeABRunResult;
  fingerprint: ThemeABFingerprint;
  inspect: ThemeABInspect;
  issues: ThemeABIntegrityIssue[];
} {
  const issues: ThemeABIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeABInspect | null;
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
    this.setThemeABMenu(conditionMenu(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeABInspect();
    captured.inspect = inspect;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, {
        sprint: snap.sprint
          ? {
              cardEffects: snap.sprint.cardEffects,
              cardPiles: snap.sprint.cardPiles,
            }
          : null,
      }),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AB_POLICY);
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

function uniqueIssues(issues: ThemeABIntegrityIssue[]): ThemeABIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeABIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeABGate1(baselineFingerprints: ThemeABFingerprint[]): ThemeABGate1Result {
  const issues: ThemeABIntegrityIssue[] = [];
  const fingerprints: ThemeABFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_AB_DIFFICULTIES.length * THEME_AB_EVAL_SEEDS.length;

  for (const difficulty of THEME_AB_DIFFICULTIES) {
    for (const seed of THEME_AB_EVAL_SEEDS) {
      const played = playThemeABRun(seed, difficulty, 'neither');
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

  throwIfIssues('テーマAB 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAB 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, fingerprints };
}

export function runThemeABGate2(): ThemeABGate2Result {
  const issues: ThemeABIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AB_DIFFICULTIES) {
    for (const seed of THEME_AB_HAND_SEEDS) {
      for (const condition of THEME_AB_CONDITIONS) {
        const played = playThemeABRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAB 必須ゲート2（不変条件）に失敗した', unique);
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
    qaViolations: unique.filter((issue) => issue.kind === 'qaRule').length,
    qaMulViolations: unique.filter((issue) => issue.kind === 'qaMul').length,
    qaClampViolations: unique.filter((issue) => issue.kind === 'qaClamp').length,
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

export function runThemeABGate3(): ThemeABGate3Result {
  const issues: ThemeABIntegrityIssue[] = [];
  const lines: ThemeABGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AB_DIFFICULTIES.length * THEME_AB_HAND_SEEDS.length * THEME_AB_CONDITIONS.length;

  for (const difficulty of THEME_AB_DIFFICULTIES) {
    for (const seed of THEME_AB_HAND_SEEDS) {
      for (const condition of THEME_AB_CONDITIONS) {
        const played = playThemeABRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AB_HAND_EXPECTED[key];
        const actual = formatThemeABRun(played.result);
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

  throwIfIssues('テーマAB 必須ゲート3（手計算シード rd-tab-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAB 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAB(): {
  runs: ThemeABRunResult[];
  pairsAvB: ThemeABPairResult[];
  pairsAvNeither: ThemeABPairResult[];
  pairsBvNeither: ThemeABPairResult[];
} {
  const runs: ThemeABRunResult[] = [];
  const pairsAvB: ThemeABPairResult[] = [];
  const pairsAvNeither: ThemeABPairResult[] = [];
  const pairsBvNeither: ThemeABPairResult[] = [];
  const issues: ThemeABIntegrityIssue[] = [];

  for (const difficulty of THEME_AB_DIFFICULTIES) {
    for (const seed of THEME_AB_EVAL_SEEDS) {
      const pacedown = playThemeABRun(seed, difficulty, 'always-pacedown');
      const qa = playThemeABRun(seed, difficulty, 'always-external-qa');
      const neither = playThemeABRun(seed, difficulty, 'neither');
      issues.push(...pacedown.issues, ...qa.issues, ...neither.issues);
      runs.push(pacedown.result, qa.result, neither.result);
      pairsAvB.push(compareThemeABPair(pacedown.result, qa.result));
      pairsAvNeither.push(compareThemeABPair(pacedown.result, neither.result));
      pairsBvNeither.push(compareThemeABPair(qa.result, neither.result));
    }
  }

  throwIfIssues('テーマAB 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAB(
  runs: ThemeABRunResult[],
  pairsAvB: ThemeABPairResult[],
  pairsAvNeither: ThemeABPairResult[],
  pairsBvNeither: ThemeABPairResult[],
) {
  const byDifficulty = (difficulty: ThemeABDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeABCondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeABCondition) =>
      of(condition).filter((run) => run.outcome === 'win').length;
    return {
      difficulty,
      wins: {
        alwaysPacedown: wins('always-pacedown'),
        alwaysExternalQa: wins('always-external-qa'),
        neither: wins('neither'),
        n: THEME_AB_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'always-external-qa',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-external-qa',
        'neither',
      ),
      loseReasons: {
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        alwaysExternalQa: loseReasonDistribution(of('always-external-qa')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        alwaysPacedown: {
          sprints: average(of('always-pacedown').map((run) => run.survivedSprints)),
          delivered: average(of('always-pacedown').map((run) => run.totalDelivered)),
          pacedownCount: average(of('always-pacedown').map((run) => run.pacedownCount)),
        },
        alwaysExternalQa: {
          sprints: average(of('always-external-qa').map((run) => run.survivedSprints)),
          delivered: average(of('always-external-qa').map((run) => run.totalDelivered)),
          qaCount: average(of('always-external-qa').map((run) => run.qaCount)),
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
