/**
 * テーマAI 検証ランナー。
 * skilledNoHire で always-junior-oncall / always-oncall / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { MEMBER_BALANCE } from '../../data/balance';
import { clamp } from '../../sim/clamp';
import { effectiveImpl, effectiveReview, foldFormationEffects } from '../../sim/member/roster';
import type { Member, RosterState, TraitId } from '../../sim/member/types';
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeAIPair,
  formatThemeAIRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeAICondition,
  type ThemeAIDifficulty,
  type ThemeAIPairResult,
  type ThemeAIRunResult,
} from './compare';
import {
  THEME_AI_JUNIOR_HP_MUL,
  THEME_AI_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE,
  THEME_AI_ONCALL_COST,
  THEME_AI_ONCALL_HP_MUL,
  type ThemeAIInspect,
  type ThemeAIMode,
  type ThemeAIRosterMemberLog,
  type ThemeAISprintLogEntry,
} from './runtime';

export { formatThemeAIRun } from './compare';

export const THEME_AI_HAND_SEEDS = ['rd-tai-1', 'rd-tai-2', 'rd-tai-3'] as const;
export const THEME_AI_GATE1_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tai-${i + 1}`);
export const THEME_AI_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tai-eval-${i + 1}`);
export const THEME_AI_DIFFICULTIES: ThemeAIDifficulty[] = ['easy', 'normal'];
export const THEME_AI_CONDITIONS: ThemeAICondition[] = [
  'always-junior-oncall',
  'always-oncall',
  'neither',
];
export const THEME_AI_POLICY = 'skilledNoHire';
export const THEME_AI_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AI_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tai-1:always-junior-oncall': 'lost/seniorBurnout/2/7/6593/7',
  'easy:rd-tai-1:always-oncall': 'lost/seniorBurnout/2/7/6354/2',
  'easy:rd-tai-1:neither': 'lost/seniorBurnout/2/7/6352/0',
  'easy:rd-tai-2:always-junior-oncall': 'lost/seniorBurnout/4/23/21007/18',
  'easy:rd-tai-2:always-oncall': 'lost/seniorBurnout/4/23/20043/2',
  'easy:rd-tai-2:neither': 'lost/seniorBurnout/4/23/19957/0',
  'easy:rd-tai-3:always-junior-oncall': 'lost/seniorBurnout/2/9/8202/9',
  'easy:rd-tai-3:always-oncall': 'lost/seniorBurnout/4/19/16835/3',
  'easy:rd-tai-3:neither': 'lost/seniorBurnout/2/9/7976/0',
  'normal:rd-tai-1:always-junior-oncall': 'lost/seniorBurnout/2/7/5536/7',
  'normal:rd-tai-1:always-oncall': 'lost/seniorBurnout/2/7/5260/1',
  'normal:rd-tai-1:neither': 'lost/seniorBurnout/2/7/5265/0',
  'normal:rd-tai-2:always-junior-oncall': 'lost/seniorBurnout/4/23/17656/18',
  'normal:rd-tai-2:always-oncall': 'lost/seniorBurnout/4/23/15847/1',
  'normal:rd-tai-2:neither': 'lost/seniorBurnout/4/23/17028/0',
  'normal:rd-tai-3:always-junior-oncall': 'lost/seniorBurnout/2/9/6980/9',
  'normal:rd-tai-3:always-oncall': 'lost/seniorBurnout/3/16/12554/2',
  'normal:rd-tai-3:neither': 'lost/seniorBurnout/1/2/1456/0',
};

export interface ThemeAIFingerprint {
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

export interface ThemeAIIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'dutyRule'
    | 'hpMul'
    | 'codingPenalty'
    | 'codingSlots'
    | 'oncallRule'
    | 'costNonZero'
    | 'quarterNotCleared'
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

export interface ThemeAIGate1Result {
  matched: number;
  total: number;
  sprintCount: number;
  fingerprints: ThemeAIFingerprint[];
}

export interface ThemeAIGate2Result {
  violations: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeAIIntegrityIssue[];
}

export interface ThemeAIGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

interface AutoContainSample {
  sprintId: string | null;
  hpCost: number;
  incidentHpMul: number;
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

export function fingerprintFromLog(log: RunLog): ThemeAIFingerprint {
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

export function fingerprintsEqual(a: ThemeAIFingerprint, b: ThemeAIFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function triggerCountOf(condition: ThemeAICondition, inspect: ThemeAIInspect): number {
  if (condition === 'always-junior-oncall') return inspect.dutySprintCount;
  if (condition === 'always-oncall') return inspect.oncallPurchaseCount;
  return 0;
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeAICondition,
  inspect: ThemeAIInspect,
): ThemeAIRunResult {
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeAIDifficulty,
    condition,
    status: log.status === 'won' ? 'won' : 'lost',
    winType: log.winType ?? null,
    loseReason: log.status === 'won' ? null : (log.loseReason ?? 'unknown'),
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    incidents: log.sprints.reduce((sum, sprint) => sum + (sprint.incidents ?? 0), 0),
    triggerCount: triggerCountOf(condition, inspect),
    dutySprintCount: inspect.dutySprintCount,
    oncallPurchaseCount: inspect.oncallPurchaseCount,
  };
}

function expectedDuty(members: ThemeAIRosterMemberLog[]): ThemeAIRosterMemberLog | null {
  const rankOrd: Record<string, number> = { junior: 0, middle: 1, senior: 2 };
  const cands = members
    .map((member, i) => ({ member, i }))
    .filter(
      ({ member }) => !member.onLeave && member.assignment !== 'bench' && member.rank !== 'senior',
    );
  if (cands.length === 0) return null;
  cands.sort(
    (a, b) =>
      (rankOrd[a.member.rank] ?? 9) - (rankOrd[b.member.rank] ?? 9) ||
      a.member.implementation - b.member.implementation ||
      a.member.index - b.member.index ||
      a.i - b.i,
  );
  return cands[0]?.member ?? null;
}

function rosterFromLog(members: ThemeAIRosterMemberLog[]): RosterState {
  return {
    nextId: members.length,
    members: members.map(
      (member) =>
        ({
          id: member.id,
          name: member.id,
          rank: member.rank,
          level: 1,
          xp: 0,
          stats: {
            implementation: member.implementation,
            review: member.review,
            aiMastery: member.aiMastery,
          },
          stamina: 1,
          staminaMax: 1,
          traits: member.traits as TraitId[],
          assignment: member.assignment,
          aiAssigned: member.aiAssigned,
          onLeave: member.onLeave,
        }) as Member,
    ),
  };
}

function expectedCodingPenalty(
  entry: ThemeAISprintLogEntry,
  duty: ThemeAIRosterMemberLog,
): { codingSpeedAfter: number; codingSlotsAfter: number } {
  const roster = rosterFromLog(entry.rosterMembers);
  const form = foldFormationEffects(roster);
  const dutyMember = roster.members.find((member) => member.id === duty.id);
  if (!dutyMember) {
    return {
      codingSpeedAfter: entry.codingSpeedBefore,
      codingSlotsAfter: entry.codingSlotsBefore,
    };
  }
  const coders = roster.members.filter(
    (member) => !member.onLeave && member.assignment === 'coding',
  );
  const codingPower = coders.reduce((sum, member) => sum + effectiveImpl(member), 0);
  const reducedPower = Math.max(0, codingPower - effectiveImpl(dutyMember));
  const baseFormSpeed = form.effects.codingSpeedMul ?? 1;
  const reducedFormSpeed = clamp(
    MEMBER_BALANCE.codingSpeedBase.value + reducedPower / MEMBER_BALANCE.codingPowerDivisor.value,
    MEMBER_BALANCE.codingSpeedMinimum.value,
    MEMBER_BALANCE.codingSpeedMaximum.value,
  );
  const ratio = baseFormSpeed > 0 ? reducedFormSpeed / baseFormSpeed : 1;
  const codingSlotsAfter =
    entry.codingSlotsBefore > 0 ? Math.max(1, entry.codingSlotsBefore - 1) : 0;
  return {
    codingSpeedAfter: entry.codingSpeedBefore * ratio,
    codingSlotsAfter,
  };
}

function expectedReviewPenalty(entry: ThemeAISprintLogEntry, duty: ThemeAIRosterMemberLog): number {
  const roster = rosterFromLog(entry.rosterMembers);
  const form = foldFormationEffects(roster);
  const dutyMember = roster.members.find((member) => member.id === duty.id);
  if (!dutyMember) return entry.reviewEfficiencyBefore;
  const reviewers = roster.members.filter(
    (member) => !member.onLeave && member.assignment === 'review',
  );
  const reviewPower = reviewers.reduce((sum, member) => sum + effectiveReview(member), 0);
  const reducedPower = Math.max(0, reviewPower - effectiveReview(dutyMember));
  const baseFormRev = form.effects.reviewEfficiencyMul ?? 1;
  const reducedFormRev = clamp(
    MEMBER_BALANCE.reviewEfficiencyBase.value +
      reducedPower / MEMBER_BALANCE.reviewPowerDivisor.value,
    MEMBER_BALANCE.reviewEfficiencyMinimum.value,
    MEMBER_BALANCE.reviewEfficiencyMaximum.value,
  );
  const ratio = baseFormRev > 0 ? reducedFormRev / baseFormRev : 1;
  return entry.reviewEfficiencyBefore * ratio;
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeAIDifficulty,
  condition: ThemeAICondition,
  inspect: ThemeAIInspect,
  autoContains: AutoContainSample[],
): ThemeAIIntegrityIssue[] {
  const issues: ThemeAIIntegrityIssue[] = [];
  const push = (kind: ThemeAIIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.mode !== condition) {
    push('exclusive', `mode が ${inspect.mode} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の実験フックが sprintRng を消費した`);
  }
  if (condition !== 'always-junior-oncall' && inspect.dutySprintCount > 0) {
    push('exclusive', `${condition} なのにジュニア当番が発生した`);
  }
  if (condition !== 'always-oncall' && inspect.oncallPurchaseCount > 0) {
    push('exclusive', `${condition} なのに有料オンコールが発生した`);
  }
  if (inspect.dutySprintCount > 0 && inspect.oncallPurchaseCount > 0) {
    push('exclusive', 'ジュニア当番と有料オンコールが同一ランで同時に発生した');
  }
  if (condition === 'neither' && (inspect.dutySprintCount > 0 || inspect.oncallPurchaseCount > 0)) {
    push('activationOnNeither', 'neither なのに発動が発生した');
  }

  let dutyCount = 0;
  let boughtCount = 0;
  for (const entry of inspect.sprintLog) {
    checkSprintInvariants(condition, entry, push);
    if (entry.dutyId) dutyCount += 1;
    if (entry.tuBought) boughtCount += 1;
  }
  if (inspect.dutySprintCount !== dutyCount) {
    push(
      'dutyRule',
      `dutySprintCount=${inspect.dutySprintCount} と当番成立数=${dutyCount} が不一致`,
    );
  }
  if (inspect.oncallPurchaseCount !== boughtCount) {
    push(
      'oncallRule',
      `oncallPurchaseCount=${inspect.oncallPurchaseCount} と契約回数=${boughtCount} が不一致`,
    );
  }

  const mulBySprint = new Map(
    inspect.sprintLog.map((entry) => [entry.sprintId, entry.incidentHpMul]),
  );
  for (const sample of autoContains) {
    const expectedMul = mulBySprint.get(sample.sprintId) ?? sample.incidentHpMul;
    if (expectedMul === THEME_AI_ONCALL_HP_MUL && sample.hpCost !== 0) {
      push(
        'hpMul',
        `${sample.sprintId} 有料オンコール中の自動鎮火 hpCost=${sample.hpCost}（期待 0）`,
      );
    }
  }

  return issues;
}

function checkSprintInvariants(
  condition: ThemeAICondition,
  entry: ThemeAISprintLogEntry,
  push: (kind: ThemeAIIntegrityIssue['kind'], detail: string) => void,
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
  if (JSON.stringify(entry.aiAssignedBefore) !== JSON.stringify(entry.aiAssignedAfter)) {
    push('rosterChanged', `${loc} 判定前後で aiAssigned が変わった`);
  }
  if (JSON.stringify(entry.assignmentBefore) !== JSON.stringify(entry.assignmentAfter)) {
    push('rosterChanged', `${loc} 判定前後で assignment が変わった`);
  }
  if (!almostEqual(entry.aiAdoptionShareBefore, entry.aiAdoptionShareAfter)) {
    push(
      'rosterChanged',
      `${loc} 判定前後で aiAdoptionShare が ${entry.aiAdoptionShareBefore} -> ${entry.aiAdoptionShareAfter}`,
    );
  }
  if (entry.taiJuniorActive && entry.tuOncallActive) {
    push('exclusive', `${loc} ジュニア当番と有料オンコールが同時に有効`);
  }
  if (entry.index === 1 && entry.taiJuniorQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに taiJuniorQuarterBefore=${entry.taiJuniorQuarterBefore}`,
    );
  }
  if (entry.index === 1 && entry.tuOncallQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに tuOncallQuarterBefore=${entry.tuOncallQuarterBefore}`,
    );
  }

  if (condition === 'always-junior-oncall') {
    if (entry.tuOncallActive || entry.tuBought) {
      push('exclusive', `${loc} always-junior-oncall なのに有料オンコールが発生した`);
    }
    if (entry.budgetBefore !== entry.budgetAfter) {
      push(
        'costNonZero',
        `${loc} ジュニア当番なのに予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
      );
    }
    const shouldDecide = entry.index === 1;
    if (entry.decided !== shouldDecide) {
      push('dutyRule', `${loc} A の s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`);
    }
    if (shouldDecide && entry.taiJuniorQuarterAfter !== entry.quarter) {
      push(
        'dutyRule',
        `${loc} s1 判定後の taiJuniorQuarter=${entry.taiJuniorQuarterAfter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.taiJuniorActive) {
      push('dutyRule', `${loc} always-junior-oncall なのに当四半期が無効`);
    }
    const duty = expectedDuty(entry.rosterMembers);
    if ((duty?.id ?? null) !== entry.dutyId) {
      push('dutyRule', `${loc} 当番が ${entry.dutyId}（期待 ${duty?.id ?? 'null'}）`);
    }
    if (!duty) {
      if (entry.incidentHpMul !== 1) {
        push('hpMul', `${loc} 当番不成立なのに incidentHpMul=${entry.incidentHpMul}`);
      }
      if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
        push('codingPenalty', `${loc} 当番不成立なのに codingSpeedMul が変わった`);
      }
      if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
        push('codingSlots', `${loc} 当番不成立なのに codingSlots が変わった`);
      }
    } else {
      if (entry.incidentHpMul !== THEME_AI_JUNIOR_HP_MUL) {
        push('hpMul', `${loc} 当番成立なのに incidentHpMul=${entry.incidentHpMul}（期待 0.5）`);
      }
      if (duty.assignment === 'coding') {
        const expected = expectedCodingPenalty(entry, duty);
        if (!almostEqual(entry.codingSpeedAfter, expected.codingSpeedAfter)) {
          push(
            'codingPenalty',
            `${loc} codingSpeedMul が ${entry.codingSpeedAfter}（期待 ${expected.codingSpeedAfter}）`,
          );
        }
        if (entry.codingSlotsAfter !== expected.codingSlotsAfter) {
          push(
            'codingSlots',
            `${loc} codingSlots が ${entry.codingSlotsAfter}（期待 ${expected.codingSlotsAfter}）`,
          );
        }
        if (entry.codingSlotsAfter < 1 && entry.codingSlotsBefore > 0) {
          push('codingSlots', `${loc} codingSlots 下限 1 を割った ${entry.codingSlotsAfter}`);
        }
      } else if (duty.assignment === 'review') {
        const expected = expectedReviewPenalty(entry, duty);
        if (!almostEqual(entry.reviewEfficiencyAfter, expected)) {
          push(
            'codingPenalty',
            `${loc} reviewEfficiencyMul が ${entry.reviewEfficiencyAfter}（期待 ${expected}）`,
          );
        }
        if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
          push('codingSlots', `${loc} review 当番なのに codingSlots が変わった`);
        }
      }
    }
  } else if (condition === 'always-oncall') {
    if (entry.taiJuniorActive || entry.dutyId) {
      push('exclusive', `${loc} always-oncall なのにジュニア当番が発生した`);
    }
    if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
      push('codingPenalty', `${loc} 有料オンコールなのに codingSpeedMul が変わった`);
    }
    if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
      push('codingSlots', `${loc} 有料オンコールなのに codingSlots が変わった`);
    }
    const shouldDecide = entry.index === 1;
    if (entry.decided !== shouldDecide) {
      push('oncallRule', `${loc} B の s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`);
    }
    if (shouldDecide) {
      const canBuy =
        entry.budgetBefore - THEME_AI_ONCALL_COST > THEME_AI_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE;
      if (entry.tuBought !== canBuy) {
        push(
          'oncallRule',
          `${loc} 契約判定が tuBought=${entry.tuBought} budgetBefore=${entry.budgetBefore}（期待 ${canBuy}）`,
        );
      }
      if (entry.tuBought) {
        if (entry.budgetBefore - entry.budgetAfter !== THEME_AI_ONCALL_COST) {
          push(
            'oncallRule',
            `${loc} 支払が 12 ではない ${entry.budgetBefore} -> ${entry.budgetAfter}`,
          );
        }
        if (entry.tuOncallQuarterAfter !== entry.quarter) {
          push(
            'oncallRule',
            `${loc} 契約後 tuOncallQuarter=${entry.tuOncallQuarterAfter}（期待 ${entry.quarter}）`,
          );
        }
      } else if (entry.budgetBefore !== entry.budgetAfter) {
        push(
          'oncallRule',
          `${loc} 未契約なのに予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
        );
      }
    } else if (entry.budgetBefore !== entry.budgetAfter) {
      push(
        'oncallRule',
        `${loc} s1 以外で予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
      );
    }
    if (entry.tuOncallActive) {
      if (entry.incidentHpMul !== THEME_AI_ONCALL_HP_MUL) {
        push('hpMul', `${loc} 契約中なのに incidentHpMul=${entry.incidentHpMul}（期待 0）`);
      }
    } else if (entry.incidentHpMul !== 1) {
      push('hpMul', `${loc} 未契約なのに incidentHpMul=${entry.incidentHpMul}`);
    }
  } else {
    if (
      entry.decided ||
      entry.taiJuniorActive ||
      entry.tuOncallActive ||
      entry.tuBought ||
      entry.dutyId
    ) {
      push('activationOnNeither', `${loc} neither なのに判定が発生した`);
    }
    if (entry.budgetBefore !== entry.budgetAfter) {
      push('activationOnNeither', `${loc} neither なのに予算が変わった`);
    }
    if (entry.incidentHpMul !== 1) {
      push('hpMul', `${loc} neither なのに incidentHpMul=${entry.incidentHpMul}`);
    }
    if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
      push('codingPenalty', `${loc} neither なのに codingSpeedMul が変わった`);
    }
    if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
      push('codingSlots', `${loc} neither なのに codingSlots が変わった`);
    }
  }
}

export function playThemeAIRun(
  seed: string,
  difficulty: ThemeAIDifficulty,
  condition: ThemeAICondition,
): {
  log: RunLog;
  result: ThemeAIRunResult;
  fingerprint: ThemeAIFingerprint;
  inspect: ThemeAIInspect;
  issues: ThemeAIIntegrityIssue[];
} {
  const issues: ThemeAIIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeAIInspect | null;
    snapKeys: string[];
    autoContains: AutoContainSample[];
    seenAuto: Set<string>;
  } = {
    inspect: null,
    snapKeys: [],
    autoContains: [],
    seenAuto: new Set(),
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeAIMode(condition as ThemeAIMode);
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.snapKeys = Object.keys(snap);
    const inspect = this.themeAIInspect();
    captured.inspect = inspect;
    if (snap.sprint && 'themeAIIncidentHpMul' in snap.sprint) {
      issues.push({
        kind: 'snapshotLeak',
        seed,
        difficulty,
        detail: 'snapshot.sprint に themeAIIncidentHpMul が漏れた',
      });
    }
    const last = inspect.sprintLog[inspect.sprintLog.length - 1];
    const events = [...(snap.sprint?.fireEvents ?? []), ...(snap.sprint?.events ?? [])];
    for (const event of events) {
      if (event.kind !== 'auto-contain') continue;
      const key = `${snap.currentSprintId}:${event.tick}:${event.taskId}:${event.hpCost}`;
      if (captured.seenAuto.has(key)) continue;
      captured.seenAuto.add(key);
      captured.autoContains.push({
        sprintId: snap.currentSprintId,
        hpCost: event.hpCost,
        incidentHpMul: last?.incidentHpMul ?? 1,
      });
    }
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AI_POLICY, 'fresh');
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, captured.autoContains),
    );
    const leakKeys = captured.snapKeys.filter((key) => {
      const lower = key.toLowerCase();
      return (
        lower.includes('themeai') ||
        lower.includes('taijunior') ||
        lower.includes('tuoncall') ||
        lower.includes('tai')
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

function uniqueIssues(issues: ThemeAIIntegrityIssue[]): ThemeAIIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeAIIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .slice(0, 40)
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label} (${unique.length} 件)\n${summary}`);
}

export function runThemeAIGate1(baselineFingerprints: ThemeAIFingerprint[]): ThemeAIGate1Result {
  const issues: ThemeAIIntegrityIssue[] = [];
  const fingerprints: ThemeAIFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  let sprintCount = 0;
  const total = THEME_AI_DIFFICULTIES.length * THEME_AI_GATE1_SEEDS.length;

  for (const difficulty of THEME_AI_DIFFICULTIES) {
    for (const seed of THEME_AI_GATE1_SEEDS) {
      const played = playThemeAIRun(seed, difficulty, 'neither');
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

  throwIfIssues('テーマAI 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAI 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, sprintCount, fingerprints };
}

export function runThemeAIGate2(): ThemeAIGate2Result {
  const issues: ThemeAIIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AI_DIFFICULTIES) {
    for (const seed of THEME_AI_HAND_SEEDS) {
      for (const condition of THEME_AI_CONDITIONS) {
        const played = playThemeAIRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAI 必須ゲート2（不変条件）に失敗した', unique);
  return {
    violations: unique.length,
    checkedRuns,
    checkedSprints,
    issues: unique,
  };
}

export function runThemeAIGate3(): ThemeAIGate3Result {
  const issues: ThemeAIIntegrityIssue[] = [];
  const lines: ThemeAIGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AI_DIFFICULTIES.length * THEME_AI_HAND_SEEDS.length * THEME_AI_CONDITIONS.length;

  for (const difficulty of THEME_AI_DIFFICULTIES) {
    for (const seed of THEME_AI_HAND_SEEDS) {
      for (const condition of THEME_AI_CONDITIONS) {
        const played = playThemeAIRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AI_HAND_EXPECTED[key];
        const actual = formatThemeAIRun(played.result);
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

  throwIfIssues('テーマAI 必須ゲート3（手計算シード rd-tai-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAI 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAI(): {
  runs: ThemeAIRunResult[];
  pairsAvB: ThemeAIPairResult[];
  pairsAvNeither: ThemeAIPairResult[];
  pairsBvNeither: ThemeAIPairResult[];
} {
  const runs: ThemeAIRunResult[] = [];
  const pairsAvB: ThemeAIPairResult[] = [];
  const pairsAvNeither: ThemeAIPairResult[] = [];
  const pairsBvNeither: ThemeAIPairResult[] = [];
  const issues: ThemeAIIntegrityIssue[] = [];

  for (const difficulty of THEME_AI_DIFFICULTIES) {
    for (const seed of THEME_AI_EVAL_SEEDS) {
      const junior = playThemeAIRun(seed, difficulty, 'always-junior-oncall');
      const oncall = playThemeAIRun(seed, difficulty, 'always-oncall');
      const neither = playThemeAIRun(seed, difficulty, 'neither');
      issues.push(...junior.issues, ...oncall.issues, ...neither.issues);
      runs.push(junior.result, oncall.result, neither.result);
      pairsAvB.push(compareThemeAIPair(junior.result, oncall.result));
      pairsAvNeither.push(compareThemeAIPair(junior.result, neither.result));
      pairsBvNeither.push(compareThemeAIPair(oncall.result, neither.result));
    }
  }

  throwIfIssues('テーマAI 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAI(
  runs: ThemeAIRunResult[],
  pairsAvB: ThemeAIPairResult[],
  pairsAvNeither: ThemeAIPairResult[],
  pairsBvNeither: ThemeAIPairResult[],
) {
  const byDifficulty = (difficulty: ThemeAIDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeAICondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeAICondition) =>
      of(condition).filter((run) => run.status === 'won').length;
    const avgOf = (condition: ThemeAICondition) => ({
      sprints: average(of(condition).map((run) => run.sprintsPlayed)),
      delivered: average(of(condition).map((run) => run.totalDelivered)),
      incidents: average(of(condition).map((run) => run.incidents)),
      triggerCount: average(of(condition).map((run) => run.triggerCount)),
    });
    return {
      difficulty,
      wins: {
        alwaysJuniorOncall: wins('always-junior-oncall'),
        alwaysOncall: wins('always-oncall'),
        neither: wins('neither'),
        n: THEME_AI_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'always-junior-oncall',
        'always-oncall',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-junior-oncall',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-oncall',
        'neither',
      ),
      loseReasons: {
        alwaysJuniorOncall: loseReasonDistribution(of('always-junior-oncall')),
        alwaysOncall: loseReasonDistribution(of('always-oncall')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        alwaysJuniorOncall: avgOf('always-junior-oncall'),
        alwaysOncall: avgOf('always-oncall'),
        neither: avgOf('neither'),
      },
      activationTotals: {
        dutySprintCount: of('always-junior-oncall').reduce(
          (sum, run) => sum + run.dutySprintCount,
          0,
        ),
        oncallPurchaseCount: of('always-oncall').reduce(
          (sum, run) => sum + run.oncallPurchaseCount,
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
