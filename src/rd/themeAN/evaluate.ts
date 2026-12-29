/**
 * テーマAN 検証ランナー。
 * skilledNoHire で junior-shadowing / always-pacedown / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { MEMBER_BALANCE } from '../../data/balance';
import { clamp } from '../../sim/clamp';
import { effectiveImpl, effectiveReview, foldFormationEffects } from '../../sim/member/roster';
import type { Member, RosterState, TraitId } from '../../sim/member/types';
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeANPair,
  formatThemeANRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeANCondition,
  type ThemeANDifficulty,
  type ThemeANPairResult,
  type ThemeANRunResult,
} from './compare';
import {
  THEME_AN_PACEDOWN_TASK_MUL,
  THEME_AN_REVIEW_HP_RELIEF,
  type ThemeANInspect,
  type ThemeANMode,
  type ThemeANRosterMemberLog,
  type ThemeANSprintLogEntry,
} from './runtime';

export { formatThemeANRun } from './compare';

export const THEME_AN_HAND_SEEDS = ['rd-tan-1', 'rd-tan-2', 'rd-tan-3'] as const;
export const THEME_AN_GATE1_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tan-${i + 1}`);
export const THEME_AN_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tan-eval-${i + 1}`);
export const THEME_AN_DIFFICULTIES: ThemeANDifficulty[] = ['easy', 'normal'];
export const THEME_AN_CONDITIONS: ThemeANCondition[] = [
  'junior-shadowing',
  'always-pacedown',
  'neither',
];
export const THEME_AN_POLICY = 'skilledNoHire';
export const THEME_AN_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AN_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-tan-1:junior-shadowing': 'won/chaos/3/18/16033/9/9/0',
  'easy:rd-tan-1:always-pacedown': 'lost/seniorBurnout/1/6/4666/0/0/6',
  'easy:rd-tan-1:neither': 'lost/seniorBurnout/1/6/5003/0/0/0',
  'normal:rd-tan-1:junior-shadowing': 'lost/seniorBurnout/4/24/18196/11/9/0',
  'normal:rd-tan-1:always-pacedown': 'lost/kpiMissed/5/30/20308/0/0/30',
  'normal:rd-tan-1:neither': 'lost/kpiMissed/5/30/23332/0/0/0',
  'easy:rd-tan-2:junior-shadowing': 'lost/seniorBurnout/2/8/7527/5/3/0',
  'easy:rd-tan-2:always-pacedown': 'lost/seniorBurnout/2/8/6511/0/0/8',
  'easy:rd-tan-2:neither': 'lost/seniorBurnout/1/4/3871/0/0/0',
  'normal:rd-tan-2:junior-shadowing': 'won/chaos/5/30/20234/11/9/0',
  'normal:rd-tan-2:always-pacedown': 'won/chaos/3/18/12959/0/0/18',
  'normal:rd-tan-2:neither': 'lost/seniorBurnout/2/8/5855/0/0/0',
  'easy:rd-tan-3:junior-shadowing': 'lost/seniorBurnout/1/3/2595/3/0/0',
  'easy:rd-tan-3:always-pacedown': 'lost/seniorBurnout/1/5/3853/0/0/5',
  'easy:rd-tan-3:neither': 'lost/seniorBurnout/1/5/4349/0/0/0',
  'normal:rd-tan-3:junior-shadowing': 'lost/seniorBurnout/1/2/1381/2/0/0',
  'normal:rd-tan-3:always-pacedown': 'lost/seniorBurnout/1/5/3224/0/0/5',
  'normal:rd-tan-3:neither': 'lost/seniorBurnout/1/3/2096/0/0/0',
};

export interface ThemeANFingerprint {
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

export interface ThemeANIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'traineeRule'
    | 'frontRule'
    | 'backRule'
    | 'codingPenalty'
    | 'codingSlots'
    | 'reviewRelief'
    | 'pacedownRule'
    | 'taskCountMul'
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

export interface ThemeANGate1Result {
  matched: number;
  total: number;
  sprintCount: number;
  neitherMatched: number;
  unsetMatched: number;
  fingerprints: ThemeANFingerprint[];
}

export interface ThemeANGate2Result {
  violations: number;
  checkedRuns: number;
  checkedSprints: number;
  issues: ThemeANIntegrityIssue[];
}

export interface ThemeANGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

type PlayCondition = ThemeANCondition | 'unset';

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12;
}

export function fingerprintFromLog(log: RunLog): ThemeANFingerprint {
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

export function fingerprintsEqual(a: ThemeANFingerprint, b: ThemeANFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeANCondition,
  inspect: ThemeANInspect,
): ThemeANRunResult {
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeANDifficulty,
    condition,
    status: log.status === 'won' ? 'won' : 'lost',
    winType: log.winType ?? null,
    loseReason: log.status === 'won' ? null : (log.loseReason ?? 'unknown'),
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    incidents: log.sprints.reduce((sum, sprint) => sum + (sprint.incidents ?? 0), 0),
    frontApplied: inspect.frontAppliedCount,
    backApplied: inspect.backAppliedCount,
    pacedownSp: inspect.pacedownSprintCount,
  };
}

function expectedTrainee(members: ThemeANRosterMemberLog[]): ThemeANRosterMemberLog | null {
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

function rosterFromLog(members: ThemeANRosterMemberLog[]): RosterState {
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
  entry: ThemeANSprintLogEntry,
  duty: ThemeANRosterMemberLog,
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

function expectedReviewPenalty(entry: ThemeANSprintLogEntry, duty: ThemeANRosterMemberLog): number {
  const roster = rosterFromLog(entry.rosterMembers);
  const form = foldFormationEffects(roster);
  const dutyMember = roster.members.find((member) => member.id === duty.id);
  if (!dutyMember) return entry.reviewEffBefore;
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
  return entry.reviewEffBefore * ratio;
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeANDifficulty,
  condition: PlayCondition,
  inspect: ThemeANInspect,
): ThemeANIntegrityIssue[] {
  const issues: ThemeANIntegrityIssue[] = [];
  const push = (kind: ThemeANIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };
  const expectedMode: ThemeANMode = condition === 'unset' ? 'neither' : condition;

  if (inspect.mode !== expectedMode) {
    push('exclusive', `mode が ${inspect.mode} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の実験フックが sprintRng を消費した`);
  }
  if (
    condition !== 'junior-shadowing' &&
    (inspect.frontAppliedCount > 0 || inspect.backAppliedCount > 0)
  ) {
    push('exclusive', `${condition} なのにシャドーイング効果が発生した`);
  }
  if (condition !== 'always-pacedown' && inspect.pacedownSprintCount > 0) {
    push('exclusive', `${condition} なのにペースダウンが発生した`);
  }
  if (
    (inspect.frontAppliedCount > 0 || inspect.backAppliedCount > 0) &&
    inspect.pacedownSprintCount > 0
  ) {
    push('exclusive', 'シャドーイングとペースダウンが同一ランで同時に発生した');
  }
  if (
    (condition === 'neither' || condition === 'unset') &&
    (inspect.frontAppliedCount > 0 ||
      inspect.backAppliedCount > 0 ||
      inspect.pacedownSprintCount > 0)
  ) {
    push('activationOnNeither', `${condition} なのに発動が発生した`);
  }

  let frontCount = 0;
  let backCount = 0;
  let pacedownCount = 0;
  for (const entry of inspect.sprintLog) {
    checkSprintInvariants(condition, entry, push);
    if (entry.frontApplied) frontCount += 1;
    if (entry.backApplied) backCount += 1;
    if (entry.tanZActive) pacedownCount += 1;
  }
  if (inspect.frontAppliedCount !== frontCount) {
    push(
      'frontRule',
      `frontAppliedCount=${inspect.frontAppliedCount} とログ=${frontCount} が不一致`,
    );
  }
  if (inspect.backAppliedCount !== backCount) {
    push('backRule', `backAppliedCount=${inspect.backAppliedCount} とログ=${backCount} が不一致`);
  }
  if (inspect.pacedownSprintCount !== pacedownCount) {
    push(
      'pacedownRule',
      `pacedownSprintCount=${inspect.pacedownSprintCount} とログ=${pacedownCount} が不一致`,
    );
  }

  return issues;
}

function checkSprintInvariants(
  condition: PlayCondition,
  entry: ThemeANSprintLogEntry,
  push: (kind: ThemeANIntegrityIssue['kind'], detail: string) => void,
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
  if (entry.tanA && entry.tanZActive) {
    push('exclusive', `${loc} シャドーイングとペースダウンが同時に有効`);
  }
  if (entry.budgetBefore !== entry.budgetAfter) {
    push(
      'costNonZero',
      `${loc} 介入ブロック前後で予算が変わった ${entry.budgetBefore} -> ${entry.budgetAfter}`,
    );
  }
  if (entry.index === 1 && entry.tanShadowQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに tanShadowQuarterBefore=${entry.tanShadowQuarterBefore}`,
    );
  }
  if (entry.index === 1 && entry.tanPacedownQuarterBefore !== null) {
    push(
      'quarterNotCleared',
      `${loc} 四半期初回なのに tanPacedownQuarterBefore=${entry.tanPacedownQuarterBefore}`,
    );
  }

  if (condition === 'junior-shadowing') {
    if (entry.tanZActive) {
      push('exclusive', `${loc} junior-shadowing なのにペースダウンが発生した`);
    }
    const shouldDecide = entry.index === 1;
    if (entry.decided !== shouldDecide) {
      push('traineeRule', `${loc} A の s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`);
    }
    if (shouldDecide && entry.tanShadowQuarterAfter !== entry.quarter) {
      push(
        'traineeRule',
        `${loc} s1 判定後の tanShadowQuarter=${entry.tanShadowQuarterAfter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.tanA) {
      push('traineeRule', `${loc} junior-shadowing なのに当四半期が無効`);
    }
    if (!almostEqual(entry.taskCountMulBefore, entry.taskCountMulAfter)) {
      push('taskCountMul', `${loc} A なのに taskCountMul が変わった`);
    }
    const expectFront = entry.index <= 3;
    const expectBack = entry.index >= 4;
    if (entry.front !== expectFront || entry.back !== expectBack) {
      push(
        'traineeRule',
        `${loc} front/back が ${entry.front}/${entry.back}（期待 ${expectFront}/${expectBack}）`,
      );
    }
    const trainee = expectedTrainee(entry.rosterMembers);
    if ((trainee?.id ?? null) !== entry.traineeId) {
      push('traineeRule', `${loc} 対象が ${entry.traineeId}（期待 ${trainee?.id ?? 'null'}）`);
    }
    if (!trainee) {
      if (entry.frontApplied || entry.backApplied) {
        push('traineeRule', `${loc} 対象不在なのに効果が適用された`);
      }
      if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
        push('codingPenalty', `${loc} 対象不在なのに codingSpeedMul が変わった`);
      }
      if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
        push('codingSlots', `${loc} 対象不在なのに codingSlots が変わった`);
      }
      if (!almostEqual(entry.reviewBefore, entry.reviewAfter)) {
        push('reviewRelief', `${loc} 対象不在なのに reviewHpCostMul が変わった`);
      }
      if (!almostEqual(entry.reviewEffBefore, entry.reviewEffAfter)) {
        push('codingPenalty', `${loc} 対象不在なのに reviewEfficiencyMul が変わった`);
      }
    } else if (expectFront) {
      if (entry.backApplied) {
        push('backRule', `${loc} 前半なのに後半軽減が適用された`);
      }
      if (!almostEqual(entry.reviewBefore, entry.reviewAfter)) {
        push('reviewRelief', `${loc} 前半なのに reviewHpCostMul が変わった`);
      }
      if (trainee.assignment === 'coding') {
        const expected = expectedCodingPenalty(entry, trainee);
        if (!entry.frontApplied) {
          push('frontRule', `${loc} coding 対象がいるのに frontApplied=false`);
        }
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
        if (!almostEqual(entry.reviewEffBefore, entry.reviewEffAfter)) {
          push('codingPenalty', `${loc} coding 対象なのに reviewEfficiencyMul が変わった`);
        }
      } else if (trainee.assignment === 'review') {
        const expected = expectedReviewPenalty(entry, trainee);
        if (!entry.frontApplied) {
          push('frontRule', `${loc} review 対象がいるのに frontApplied=false`);
        }
        if (!almostEqual(entry.reviewEffAfter, expected)) {
          push(
            'codingPenalty',
            `${loc} reviewEfficiencyMul が ${entry.reviewEffAfter}（期待 ${expected}）`,
          );
        }
        if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
          push('codingSlots', `${loc} review 対象なのに codingSlots が変わった`);
        }
        if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
          push('codingPenalty', `${loc} review 対象なのに codingSpeedMul が変わった`);
        }
      }
    } else if (expectBack) {
      if (entry.frontApplied) {
        push('frontRule', `${loc} 後半なのに寄与除外が適用された`);
      }
      if (!entry.backApplied) {
        push('backRule', `${loc} 対象がいる後半なのに backApplied=false`);
      }
      if (!almostEqual(entry.reviewAfter, entry.reviewBefore * THEME_AN_REVIEW_HP_RELIEF)) {
        push(
          'reviewRelief',
          `${loc} reviewHpCostMul が ${entry.reviewAfter}（期待 ${entry.reviewBefore * THEME_AN_REVIEW_HP_RELIEF}）`,
        );
      }
      if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
        push('codingPenalty', `${loc} 後半なのに codingSpeedMul が変わった`);
      }
      if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
        push('codingSlots', `${loc} 後半なのに codingSlots が変わった`);
      }
      if (!almostEqual(entry.reviewEffBefore, entry.reviewEffAfter)) {
        push('codingPenalty', `${loc} 後半なのに reviewEfficiencyMul が変わった`);
      }
    }
  } else if (condition === 'always-pacedown') {
    if (entry.tanA || entry.traineeId || entry.frontApplied || entry.backApplied) {
      push('exclusive', `${loc} always-pacedown なのにシャドーイングが発生した`);
    }
    const shouldDecide = entry.index === 1;
    if (entry.decided !== shouldDecide) {
      push(
        'pacedownRule',
        `${loc} B の s1 判定が decided=${entry.decided}（期待 ${shouldDecide}）`,
      );
    }
    if (shouldDecide && entry.tanPacedownQuarterAfter !== entry.quarter) {
      push(
        'pacedownRule',
        `${loc} s1 判定後の tanPacedownQuarter=${entry.tanPacedownQuarterAfter}（期待 ${entry.quarter}）`,
      );
    }
    if (!entry.tanZActive) {
      push('pacedownRule', `${loc} always-pacedown なのに当四半期が無効`);
    }
    if (
      !almostEqual(entry.taskCountMulAfter, entry.taskCountMulBefore * THEME_AN_PACEDOWN_TASK_MUL)
    ) {
      push(
        'taskCountMul',
        `${loc} taskCountMul が ${entry.taskCountMulAfter}（期待 ${entry.taskCountMulBefore * THEME_AN_PACEDOWN_TASK_MUL}）`,
      );
    }
    if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
      push('codingPenalty', `${loc} ペースダウンなのに codingSpeedMul が変わった`);
    }
    if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
      push('codingSlots', `${loc} ペースダウンなのに codingSlots が変わった`);
    }
    if (!almostEqual(entry.reviewBefore, entry.reviewAfter)) {
      push('reviewRelief', `${loc} ペースダウンなのに reviewHpCostMul が変わった`);
    }
    if (!almostEqual(entry.reviewEffBefore, entry.reviewEffAfter)) {
      push('codingPenalty', `${loc} ペースダウンなのに reviewEfficiencyMul が変わった`);
    }
  } else {
    if (
      entry.decided ||
      entry.tanA ||
      entry.tanZActive ||
      entry.traineeId ||
      entry.frontApplied ||
      entry.backApplied
    ) {
      push('activationOnNeither', `${loc} ${condition} なのに判定が発生した`);
    }
    if (!almostEqual(entry.taskCountMulBefore, entry.taskCountMulAfter)) {
      push('taskCountMul', `${loc} ${condition} なのに taskCountMul が変わった`);
    }
    if (!almostEqual(entry.codingSpeedBefore, entry.codingSpeedAfter)) {
      push('codingPenalty', `${loc} ${condition} なのに codingSpeedMul が変わった`);
    }
    if (entry.codingSlotsBefore !== entry.codingSlotsAfter) {
      push('codingSlots', `${loc} ${condition} なのに codingSlots が変わった`);
    }
    if (!almostEqual(entry.reviewBefore, entry.reviewAfter)) {
      push('reviewRelief', `${loc} ${condition} なのに reviewHpCostMul が変わった`);
    }
  }
}

export function playThemeANRun(
  seed: string,
  difficulty: ThemeANDifficulty,
  condition: PlayCondition,
): {
  log: RunLog;
  result: ThemeANRunResult | null;
  fingerprint: ThemeANFingerprint;
  inspect: ThemeANInspect;
  issues: ThemeANIntegrityIssue[];
} {
  const issues: ThemeANIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeANInspect | null;
    snapKeys: string[];
  } = {
    inspect: null,
    snapKeys: [],
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    if (condition !== 'unset') {
      this.setThemeANMode(condition as ThemeANMode);
    }
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.snapKeys = Object.keys(snap);
    captured.inspect = this.themeANInspect();
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AN_POLICY, 'fresh');
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    issues.push(...collectInspectIssues(seed, difficulty, condition, inspect));
    const leakKeys = captured.snapKeys.filter((key) => {
      const lower = key.toLowerCase();
      return (
        lower.includes('themean') ||
        lower.includes('tanshadow') ||
        lower.includes('tanpacedown') ||
        lower.includes('themean')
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
    const resultCondition: ThemeANCondition = condition === 'unset' ? 'neither' : condition;
    return {
      log,
      result: condition === 'unset' ? null : runResultFromLog(log, resultCondition, inspect),
      fingerprint: fingerprintFromLog(log),
      inspect,
      issues,
    };
  } finally {
    proto.startRun = originalStartRun;
    proto.snapshot = originalSnapshot;
  }
}

function uniqueIssues(issues: ThemeANIntegrityIssue[]): ThemeANIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeANIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .slice(0, 40)
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label} (${unique.length} 件)\n${summary}`);
}

export function runThemeANGate1(baselineFingerprints: ThemeANFingerprint[]): ThemeANGate1Result {
  const issues: ThemeANIntegrityIssue[] = [];
  const fingerprints: ThemeANFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let neitherMatched = 0;
  let unsetMatched = 0;
  let sprintCount = 0;
  const perMode = THEME_AN_DIFFICULTIES.length * THEME_AN_GATE1_SEEDS.length;

  for (const difficulty of THEME_AN_DIFFICULTIES) {
    for (const seed of THEME_AN_GATE1_SEEDS) {
      const expected = baseline.get(`${difficulty}:${seed}`);
      for (const condition of ['neither', 'unset'] as const) {
        const played = playThemeANRun(seed, difficulty, condition);
        issues.push(...played.issues);
        fingerprints.push(played.fingerprint);
        sprintCount += played.fingerprint.sprints.length;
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
            detail: `${condition} が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
          });
          continue;
        }
        if (condition === 'neither') neitherMatched += 1;
        else unsetMatched += 1;
      }
    }
  }

  throwIfIssues('テーマAN 必須ゲート1（無改造一致）に失敗した', issues);
  if (neitherMatched !== perMode || unsetMatched !== perMode) {
    throw new Error(
      `テーマAN 必須ゲート1 が neither ${neitherMatched}/${perMode} unset ${unsetMatched}/${perMode} で停止した`,
    );
  }
  return {
    matched: neitherMatched + unsetMatched,
    total: perMode * 2,
    sprintCount,
    neitherMatched,
    unsetMatched,
    fingerprints,
  };
}

export function runThemeANGate2(): ThemeANGate2Result {
  const issues: ThemeANIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;

  for (const difficulty of THEME_AN_DIFFICULTIES) {
    for (const seed of THEME_AN_GATE1_SEEDS) {
      for (const condition of [...THEME_AN_CONDITIONS, 'unset'] as const) {
        const played = playThemeANRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.sprintLog.length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAN 必須ゲート2（不変条件）に失敗した', unique);
  return {
    violations: unique.length,
    checkedRuns,
    checkedSprints,
    issues: unique,
  };
}

export function runThemeANGate3(): ThemeANGate3Result {
  const issues: ThemeANIntegrityIssue[] = [];
  const lines: ThemeANGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AN_DIFFICULTIES.length * THEME_AN_HAND_SEEDS.length * THEME_AN_CONDITIONS.length;

  for (const difficulty of THEME_AN_DIFFICULTIES) {
    for (const seed of THEME_AN_HAND_SEEDS) {
      for (const condition of THEME_AN_CONDITIONS) {
        const played = playThemeANRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AN_HAND_EXPECTED[key];
        const actual = played.result ? formatThemeANRun(played.result) : '';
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

  throwIfIssues('テーマAN 必須ゲート3（手計算シード rd-tan-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAN 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAN(): {
  runs: ThemeANRunResult[];
  pairsAvB: ThemeANPairResult[];
  pairsAvNeither: ThemeANPairResult[];
  pairsBvNeither: ThemeANPairResult[];
} {
  const runs: ThemeANRunResult[] = [];
  const pairsAvB: ThemeANPairResult[] = [];
  const pairsAvNeither: ThemeANPairResult[] = [];
  const pairsBvNeither: ThemeANPairResult[] = [];
  const issues: ThemeANIntegrityIssue[] = [];

  for (const difficulty of THEME_AN_DIFFICULTIES) {
    for (const seed of THEME_AN_EVAL_SEEDS) {
      const shadow = playThemeANRun(seed, difficulty, 'junior-shadowing');
      const pacedown = playThemeANRun(seed, difficulty, 'always-pacedown');
      const neither = playThemeANRun(seed, difficulty, 'neither');
      issues.push(...shadow.issues, ...pacedown.issues, ...neither.issues);
      if (!shadow.result || !pacedown.result || !neither.result) {
        throw new Error(`本検証の結果が欠落した: ${difficulty} ${seed}`);
      }
      runs.push(shadow.result, pacedown.result, neither.result);
      pairsAvB.push(compareThemeANPair(shadow.result, pacedown.result));
      pairsAvNeither.push(compareThemeANPair(shadow.result, neither.result));
      pairsBvNeither.push(compareThemeANPair(pacedown.result, neither.result));
    }
  }

  throwIfIssues('テーマAN 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAN(
  runs: ThemeANRunResult[],
  pairsAvB: ThemeANPairResult[],
  pairsAvNeither: ThemeANPairResult[],
  pairsBvNeither: ThemeANPairResult[],
) {
  const byDifficulty = (difficulty: ThemeANDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeANCondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeANCondition) =>
      of(condition).filter((run) => run.status === 'won').length;
    const avgOf = (condition: ThemeANCondition) => ({
      sprints: average(of(condition).map((run) => run.sprintsPlayed)),
      delivered: average(of(condition).map((run) => run.totalDelivered)),
      incidents: average(of(condition).map((run) => run.incidents)),
      frontApplied: average(of(condition).map((run) => run.frontApplied)),
      backApplied: average(of(condition).map((run) => run.backApplied)),
      pacedownSp: average(of(condition).map((run) => run.pacedownSp)),
    });
    return {
      difficulty,
      wins: {
        juniorShadowing: wins('junior-shadowing'),
        alwaysPacedown: wins('always-pacedown'),
        neither: wins('neither'),
        n: THEME_AN_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'junior-shadowing',
        'always-pacedown',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'junior-shadowing',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-pacedown',
        'neither',
      ),
      loseReasons: {
        juniorShadowing: loseReasonDistribution(of('junior-shadowing')),
        alwaysPacedown: loseReasonDistribution(of('always-pacedown')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        juniorShadowing: avgOf('junior-shadowing'),
        alwaysPacedown: avgOf('always-pacedown'),
        neither: avgOf('neither'),
      },
      activationTotals: {
        frontApplied: of('junior-shadowing').reduce((sum, run) => sum + run.frontApplied, 0),
        backApplied: of('junior-shadowing').reduce((sum, run) => sum + run.backApplied, 0),
        pacedownSp: of('always-pacedown').reduce((sum, run) => sum + run.pacedownSp, 0),
      },
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
