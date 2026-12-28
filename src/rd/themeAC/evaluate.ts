/**
 * テーマAC 検証ランナー。
 * skilledNoHire で always-pacedown / always-temp-reviewer / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeACPair,
  formatThemeACRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeACCondition,
  type ThemeACDifficulty,
  type ThemeACPairResult,
  type ThemeACRunResult,
} from './compare';
import {
  THEME_AC_PACEDOWN_TASK_COUNT_MUL,
  THEME_AC_TEMP_BUDGET_MIN_EXCLUSIVE,
  THEME_AC_TEMP_COST,
  THEME_AC_TEMP_ID,
  type ThemeACInspect,
  type ThemeACMode,
  type ThemeACSprintLogEntry,
} from './runtime';

export { formatThemeACRun } from './compare';

export const THEME_AC_HAND_SEEDS = ['rd-tac-1', 'rd-tac-2', 'rd-tac-3'] as const;
export const THEME_AC_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tac-eval-${i + 1}`);
export const THEME_AC_DIFFICULTIES: ThemeACDifficulty[] = ['easy', 'normal'];
export const THEME_AC_CONDITIONS: ThemeACCondition[] = [
  'always-pacedown',
  'always-temp-reviewer',
  'neither',
];
export const THEME_AC_POLICY = 'skilledNoHire';
export const THEME_AC_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AC_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tac-1:always-pacedown': 'lost/seniorBurnout/Q2/9/7228/2',
  'easy:rd-tac-1:always-temp-reviewer': 'lost/seniorBurnout/Q2/9/8518/2',
  'easy:rd-tac-1:neither': 'lost/seniorBurnout/Q2/9/8438/0',
  'normal:rd-tac-1:always-pacedown': 'lost/seniorBurnout/Q2/9/6324/2',
  'normal:rd-tac-1:always-temp-reviewer': 'won/-/Q3/18/14376/2',
  'normal:rd-tac-1:neither': 'lost/seniorBurnout/Q2/9/6967/0',
  'easy:rd-tac-2:always-pacedown': 'lost/seniorBurnout/Q1/6/4318/1',
  'easy:rd-tac-2:always-temp-reviewer': 'lost/seniorBurnout/Q1/1/761/1',
  'easy:rd-tac-2:neither': 'lost/seniorBurnout/Q1/1/715/0',
  'normal:rd-tac-2:always-pacedown': 'lost/seniorBurnout/Q1/6/3594/1',
  'normal:rd-tac-2:always-temp-reviewer': 'lost/seniorBurnout/Q1/1/529/1',
  'normal:rd-tac-2:neither': 'lost/seniorBurnout/Q1/1/573/0',
  'easy:rd-tac-3:always-pacedown': 'won/-/Q2/12/10008/2',
  'easy:rd-tac-3:always-temp-reviewer': 'lost/seniorBurnout/Q3/18/17510/3',
  'easy:rd-tac-3:neither': 'lost/seniorBurnout/Q2/12/11150/0',
  'normal:rd-tac-3:always-pacedown': 'lost/seniorBurnout/Q3/13/9179/3',
  'normal:rd-tac-3:always-temp-reviewer': 'lost/seniorBurnout/Q3/13/10780/2',
  'normal:rd-tac-3:neither': 'won/-/Q4/24/19246/0',
};

export interface ThemeACFingerprint {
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

export interface ThemeACIntegrityIssue {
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
    | 'tempRule'
    | 'rosterLeak'
    | 'exclusive'
    | 'activationOnNeither'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeACGate1Result {
  matched: number;
  total: number;
  fingerprints: ThemeACFingerprint[];
}

export interface ThemeACGate2Result {
  violations: number;
  pacedownViolations: number;
  tempViolations: number;
  exclusiveViolations: number;
  rngRosterViolations: number;
  rosterLeak: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeACIntegrityIssue[];
}

export interface ThemeACGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function conditionMode(condition: ThemeACCondition): ThemeACMode {
  return condition;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[]; rosterNextId: number },
): ThemeACFingerprint {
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

export function fingerprintsEqual(a: ThemeACFingerprint, b: ThemeACFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeACCondition,
  inspect: ThemeACInspect,
): ThemeACRunResult {
  const win = log.status === 'won';
  const pacedownCount = inspect.pacedownCount;
  const tempCount = inspect.tempCount;
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeACDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    incidents: Math.round(log.totals.incidents ?? 0),
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    pacedownCount,
    tempCount,
    triggerCount:
      condition === 'always-pacedown'
        ? pacedownCount
        : condition === 'always-temp-reviewer'
          ? tempCount
          : 0,
  };
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

function contractorMustBeGone(phase: string, status: string, quarterReview: unknown): boolean {
  if (status !== 'playing') return true;
  if (phase === 'quarterReview' || phase === 'won' || phase === 'lost') return true;
  return phase === 'result' && quarterReview != null;
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeACDifficulty,
  condition: ThemeACCondition,
  inspect: ThemeACInspect,
  snap: {
    phase: string;
    status: string;
    quarterReview: unknown;
    roster: {
      members: { id: string; assignment: string; aiAssigned: boolean; onLeave: boolean }[];
    };
  },
): ThemeACIntegrityIssue[] {
  const issues: ThemeACIntegrityIssue[] = [];
  const push = (kind: ThemeACIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.mode !== conditionMode(condition)) {
    push('s1Decision', `mode が ${inspect.mode} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の判定が sprintRng を消費した`);
  }
  if (inspect.pacedownActive && inspect.tempPresent) {
    push('exclusive', 'ペースダウンと臨時契約メンバーが同一時点で同時に有効');
  }
  if (condition === 'neither' && (inspect.pacedownCount > 0 || inspect.tempCount > 0)) {
    push('activationOnNeither', 'neither なのに発動または契約が発生した');
  }
  if (condition !== 'always-pacedown' && inspect.pacedownCount > 0) {
    push('exclusive', `${condition} なのにペースダウンが発生した`);
  }
  if (condition !== 'always-temp-reviewer' && inspect.tempCount > 0) {
    push('exclusive', `${condition} なのに臨時契約が発生した`);
  }
  if (
    contractorMustBeGone(snap.phase, snap.status, snap.quarterReview) &&
    (inspect.tempPresent ||
      inspect.rosterIds.includes(THEME_AC_TEMP_ID) ||
      inspect.teamRosterIds.includes(THEME_AC_TEMP_ID) ||
      snap.roster.members.some((member) => member.id === THEME_AC_TEMP_ID))
  ) {
    push(
      'rosterLeak',
      `終端または四半期境界で臨時メンバーが残留 phase=${snap.phase} status=${snap.status}`,
    );
  }

  const liveTemp = snap.roster.members.find((member) => member.id === THEME_AC_TEMP_ID);
  if (liveTemp) {
    if (liveTemp.aiAssigned) {
      push('tempRule', `臨時メンバーの aiAssigned が true phase=${snap.phase}`);
    }
    if (!liveTemp.onLeave && liveTemp.assignment !== 'review' && snap.phase === 'sprint') {
      push(
        'tempRule',
        `非休職の臨時メンバーが sprint 中に review 以外 assignment=${liveTemp.assignment}`,
      );
    }
  }

  let pacedownDecidedCount = 0;
  let tempBoughtCount = 0;
  const boughtByQuarter = new Map<number, number>();
  for (const entry of inspect.sprintLog) {
    const counted = checkSprintInvariants(condition, entry, push);
    pacedownDecidedCount += counted.pacedownDecided;
    tempBoughtCount += counted.tempBought;
    if (counted.tempBought) {
      boughtByQuarter.set(entry.quarter, (boughtByQuarter.get(entry.quarter) ?? 0) + 1);
    }
  }
  for (const [quarter, count] of boughtByQuarter) {
    if (count > 1) {
      push('tempRule', `Q${quarter} で臨時契約が ${count} 回発生した`);
    }
  }

  if (condition === 'always-pacedown' && inspect.pacedownCount !== pacedownDecidedCount) {
    push(
      's1Decision',
      `pacedownCount=${inspect.pacedownCount} と s1 判定回数=${pacedownDecidedCount} が不一致`,
    );
  }
  if (condition === 'always-temp-reviewer' && inspect.tempCount !== tempBoughtCount) {
    push('tempRule', `tempCount=${inspect.tempCount} と契約回数=${tempBoughtCount} が不一致`);
  }
  if (condition === 'neither' && inspect.sprintLog.length > 0) {
    push('activationOnNeither', 'neither なのに実験ログが残った');
  }

  return issues;
}

function checkSprintInvariants(
  condition: ThemeACCondition,
  entry: ThemeACSprintLogEntry,
  push: (kind: ThemeACIntegrityIssue['kind'], detail: string) => void,
): { pacedownDecided: number; tempBought: number } {
  const loc = `Q${entry.quarter}s${entry.index}/${entry.kind}`;

  if (entry.rngBefore !== entry.rngAfter) {
    push('rngChanged', `${loc} 判定が sprintRng を消費した`);
  }
  if (entry.rosterNextIdBefore !== entry.rosterNextIdAfter) {
    push('rosterChanged', `${loc} 判定前後で roster.nextId が変わった`);
  }

  if (entry.index === 1 && entry.pacedownQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに pacedownQuarterBefore=${entry.pacedownQuarterBefore}`,
    );
  }

  if (entry.pacedownActive && entry.tempPresentAfter) {
    push('exclusive', `${loc} 同一スプリントで Z と T が同時に有効`);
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
    if (entry.zBudgetBefore !== entry.zBudgetAfter || entry.tBudgetBefore !== entry.tBudgetAfter) {
      push(
        'budgetChanged',
        `${loc} 判定前後で予算が変わった z=${entry.zBudgetBefore}->${entry.zBudgetAfter} t=${entry.tBudgetBefore}->${entry.tBudgetAfter}`,
      );
      push('costNonZero', `${loc} コスト 0 違反`);
    }
    if (
      entry.pacedownActive &&
      !almostEqual(entry.modAfter, entry.modBefore * THEME_AC_PACEDOWN_TASK_COUNT_MUL)
    ) {
      push(
        'taskCountMul',
        `${loc} taskCountMul が ${entry.modBefore} -> ${entry.modAfter}（期待 ${entry.modBefore * THEME_AC_PACEDOWN_TASK_COUNT_MUL}）`,
      );
    }
    if (!entry.pacedownActive && !almostEqual(entry.modAfter, entry.modBefore)) {
      push('taskCountMul', `${loc} 無効なのに taskCountMul が変わった`);
    }
    if (JSON.stringify(entry.rosterIdsBefore) !== JSON.stringify(entry.rosterIdsAfter)) {
      push('rosterChanged', `${loc} always-pacedown なのにロスター ID が変わった`);
    }
    if (entry.tempBought || entry.tempPresentAfter) {
      push('exclusive', `${loc} always-pacedown なのに臨時契約が発生した`);
    }
  } else if (condition === 'always-temp-reviewer') {
    if (entry.pacedownDecided || entry.pacedownActive) {
      push('exclusive', `${loc} always-temp-reviewer なのにペースダウン判定が発生した`);
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push(
        'taskCountMul',
        `${loc} always-temp-reviewer なのに taskCountMul が ${entry.modBefore} -> ${entry.modAfter}`,
      );
    }
    if (entry.tempBought) {
      if (!(entry.tBudgetBefore > THEME_AC_TEMP_BUDGET_MIN_EXCLUSIVE)) {
        push('tempRule', `${loc} 契約条件違反 budgetBefore=${entry.tBudgetBefore}`);
      }
      if (entry.tBudgetBefore - entry.tBudgetAfter !== THEME_AC_TEMP_COST) {
        push(
          'tempRule',
          `${loc} 支払が 10 ではない before=${entry.tBudgetBefore} after=${entry.tBudgetAfter}`,
        );
      }
      if (entry.tempRentedThisQuarterBefore) {
        push('tempRule', `${loc} 当四半期契約済みなら再契約してはならない`);
      }
      if (!entry.tempPresentAfter) {
        push('tempRule', `${loc} 契約したのに臨時メンバーが不在`);
      }
    } else if (entry.tBudgetBefore !== entry.tBudgetAfter) {
      push(
        'tempRule',
        `${loc} 未契約なのに予算が変わった ${entry.tBudgetBefore} -> ${entry.tBudgetAfter}`,
      );
    }
    if (
      !entry.tempRentedThisQuarterBefore &&
      entry.tBudgetBefore > THEME_AC_TEMP_BUDGET_MIN_EXCLUSIVE &&
      !entry.tempBought
    ) {
      push(
        'tempRule',
        `${loc} 未契約かつ budget>25 なのに臨時契約しなかった budgetBefore=${entry.tBudgetBefore}`,
      );
    }
    if (entry.tempPresentAfter) {
      if (entry.tempAiAssigned) {
        push('tempRule', `${loc} 臨時メンバーの aiAssigned が true`);
      }
      if (!entry.tempOnLeave && entry.tempAssignment !== 'review') {
        push(
          'tempRule',
          `${loc} 非休職の臨時メンバーが review 以外 assignment=${entry.tempAssignment}`,
        );
      }
    }
    if (entry.tempRentedThisQuarterBefore && !entry.tempBought && !entry.tempPresentAfter) {
      // 契約済み四半期で離脱後に再配置できなかった場合。ホーム以外へ移動した可能性もあるが、
      // スプリント開始時点ではホームでプレイするため残留を要求する。
      push('tempRule', `${loc} 契約済み四半期なのに臨時メンバーが不在`);
    }
  } else {
    if (
      entry.pacedownDecided ||
      entry.pacedownActive ||
      entry.tempBought ||
      entry.tempPresentAfter
    ) {
      push('activationOnNeither', `${loc} neither なのに判定が発生した`);
    }
    if (entry.zBudgetBefore !== entry.zBudgetAfter || entry.tBudgetBefore !== entry.tBudgetAfter) {
      push('budgetChanged', `${loc} neither なのに予算が変わった`);
    }
    if (!almostEqual(entry.modAfter, entry.modBefore)) {
      push('taskCountMul', `${loc} neither なのに taskCountMul が変わった`);
    }
    if (JSON.stringify(entry.rosterIdsBefore) !== JSON.stringify(entry.rosterIdsAfter)) {
      push('rosterChanged', `${loc} neither なのにロスター ID が変わった`);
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
    tempBought: entry.tempBought ? 1 : 0,
  };
}

export function playThemeACRun(
  seed: string,
  difficulty: ThemeACDifficulty,
  condition: ThemeACCondition,
): {
  log: RunLog;
  result: ThemeACRunResult;
  fingerprint: ThemeACFingerprint;
  inspect: ThemeACInspect;
  issues: ThemeACIntegrityIssue[];
} {
  const issues: ThemeACIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeACInspect | null;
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
    this.setThemeACMode(conditionMode(condition));
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    captured.rosterNextId = snap.roster.nextId;
    const inspect = this.themeACInspect();
    captured.inspect = inspect;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, {
        phase: snap.phase,
        status: snap.status,
        quarterReview: snap.quarterReview,
        roster: snap.roster,
      }),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AC_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (inspect.rngConsumed) {
      issues.push({
        kind: 'rngChanged',
        seed,
        difficulty,
        detail: 'ラン終了時に実験 RNG 消費フラグが立っていた',
      });
    }
    if (
      inspect.tempPresent ||
      inspect.rosterIds.includes(THEME_AC_TEMP_ID) ||
      inspect.teamRosterIds.includes(THEME_AC_TEMP_ID) ||
      captured.rosterIds.includes(THEME_AC_TEMP_ID)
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

function uniqueIssues(issues: ThemeACIntegrityIssue[]): ThemeACIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeACIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function runThemeACGate1(baselineFingerprints: ThemeACFingerprint[]): ThemeACGate1Result {
  const issues: ThemeACIntegrityIssue[] = [];
  const fingerprints: ThemeACFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  const total = THEME_AC_DIFFICULTIES.length * THEME_AC_EVAL_SEEDS.length;

  for (const difficulty of THEME_AC_DIFFICULTIES) {
    for (const seed of THEME_AC_EVAL_SEEDS) {
      const played = playThemeACRun(seed, difficulty, 'neither');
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

  throwIfIssues('テーマAC 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAC 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, fingerprints };
}

export function runThemeACGate2(): ThemeACGate2Result {
  const issues: ThemeACIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AC_DIFFICULTIES) {
    for (const seed of THEME_AC_HAND_SEEDS) {
      for (const condition of THEME_AC_CONDITIONS) {
        const played = playThemeACRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAC 必須ゲート2（不変条件）に失敗した', unique);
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
    tempViolations: unique.filter((issue) => issue.kind === 'tempRule').length,
    exclusiveViolations: unique.filter(
      (issue) => issue.kind === 'exclusive' || issue.kind === 'activationOnNeither',
    ).length,
    rngRosterViolations: unique.filter(
      (issue) => issue.kind === 'rngChanged' || issue.kind === 'rosterChanged',
    ).length,
    rosterLeak: unique.filter((issue) => issue.kind === 'rosterLeak').length,
    checkedRuns,
    checkedSprints,
    issues: unique,
  };
}

export function runThemeACGate3(): ThemeACGate3Result {
  const issues: ThemeACIntegrityIssue[] = [];
  const lines: ThemeACGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AC_DIFFICULTIES.length * THEME_AC_HAND_SEEDS.length * THEME_AC_CONDITIONS.length;

  for (const difficulty of THEME_AC_DIFFICULTIES) {
    for (const seed of THEME_AC_HAND_SEEDS) {
      for (const condition of THEME_AC_CONDITIONS) {
        const played = playThemeACRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AC_HAND_EXPECTED[key];
        const actual = formatThemeACRun(played.result);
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

  throwIfIssues('テーマAC 必須ゲート3（手計算シード rd-tac-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAC 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAC(): {
  runs: ThemeACRunResult[];
  pairsAvB: ThemeACPairResult[];
  pairsAvNeither: ThemeACPairResult[];
  pairsBvNeither: ThemeACPairResult[];
} {
  const runs: ThemeACRunResult[] = [];
  const pairsAvB: ThemeACPairResult[] = [];
  const pairsAvNeither: ThemeACPairResult[] = [];
  const pairsBvNeither: ThemeACPairResult[] = [];
  const issues: ThemeACIntegrityIssue[] = [];

  for (const difficulty of THEME_AC_DIFFICULTIES) {
    for (const seed of THEME_AC_EVAL_SEEDS) {
      const pacedown = playThemeACRun(seed, difficulty, 'always-pacedown');
      const temp = playThemeACRun(seed, difficulty, 'always-temp-reviewer');
      const neither = playThemeACRun(seed, difficulty, 'neither');
      issues.push(...pacedown.issues, ...temp.issues, ...neither.issues);
      runs.push(pacedown.result, temp.result, neither.result);
      pairsAvB.push(compareThemeACPair(pacedown.result, temp.result));
      pairsAvNeither.push(compareThemeACPair(pacedown.result, neither.result));
      pairsBvNeither.push(compareThemeACPair(temp.result, neither.result));
    }
  }

  throwIfIssues('テーマAC 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAC(
  runs: ThemeACRunResult[],
  pairsAvB: ThemeACPairResult[],
  pairsAvNeither: ThemeACPairResult[],
  pairsBvNeither: ThemeACPairResult[],
) {
  const byDifficulty = (difficulty: ThemeACDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeACCondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeACCondition) =>
      of(condition).filter((run) => run.outcome === 'win').length;
    return {
      difficulty,
      wins: {
        alwaysPacedown: wins('always-pacedown'),
        alwaysTempReviewer: wins('always-temp-reviewer'),
        neither: wins('neither'),
        n: THEME_AC_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'always-temp-reviewer',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-temp-reviewer',
        'neither',
      ),
      loseReasons: {
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        alwaysTempReviewer: loseReasonDistribution(of('always-temp-reviewer')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        alwaysPacedown: {
          sprints: average(of('always-pacedown').map((run) => run.survivedSprints)),
          delivered: average(of('always-pacedown').map((run) => run.totalDelivered)),
          incidents: average(of('always-pacedown').map((run) => run.incidents)),
          pacedownCount: average(of('always-pacedown').map((run) => run.pacedownCount)),
        },
        alwaysTempReviewer: {
          sprints: average(of('always-temp-reviewer').map((run) => run.survivedSprints)),
          delivered: average(of('always-temp-reviewer').map((run) => run.totalDelivered)),
          incidents: average(of('always-temp-reviewer').map((run) => run.incidents)),
          tempCount: average(of('always-temp-reviewer').map((run) => run.tempCount)),
        },
        neither: {
          sprints: average(of('neither').map((run) => run.survivedSprints)),
          delivered: average(of('neither').map((run) => run.totalDelivered)),
          incidents: average(of('neither').map((run) => run.incidents)),
        },
      },
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
