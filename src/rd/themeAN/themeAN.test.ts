import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import {
  compareThemeANPair,
  excludeDeliveredTiebreaks,
  probabilityBothSidesAtLeast,
  type ThemeANPairResult,
  type ThemeANRunResult,
} from './compare';

function sampleRun(
  partial: Partial<ThemeANRunResult> & Pick<ThemeANRunResult, 'condition'>,
): ThemeANRunResult {
  return {
    seed: 'rd-tan-1',
    difficulty: 'easy',
    status: 'lost',
    winType: null,
    loseReason: 'seniorBurnout',
    quarterNumber: 1,
    sprintsPlayed: 4,
    totalDelivered: 3500,
    incidents: 4,
    frontApplied: 0,
    backApplied: 0,
    pacedownSp: 0,
    ...partial,
  };
}

function pairFrom(left: ThemeANRunResult, right: ThemeANRunResult): ThemeANPairResult {
  return compareThemeANPair(left, right);
}

describe('themeAN exclusive junior shadowing vs pacedown prototype', () => {
  it('既定 neither では snapshot を汚染せず、発動もしない', () => {
    const engine = new RunEngine({ seed: 'rd-tan-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeANInspect();
    expect(inspect.mode).toBe('neither');
    expect(inspect.frontAppliedCount).toBe(0);
    expect(inspect.backAppliedCount).toBe(0);
    expect(inspect.pacedownSprintCount).toBe(0);
    expect(inspect.sprintLog[0]?.taskCountMulAfter).toBe(inspect.sprintLog[0]?.taskCountMulBefore);
    expect(engine.snapshot()).not.toHaveProperty('themeANMode');
    expect(engine.snapshot()).not.toHaveProperty('tanShadowQuarter');
    expect(engine.snapshot()).not.toHaveProperty('tanPacedownQuarter');
  });

  it('junior-shadowing は s1 で対象を選び、coding 寄与を除外し reviewHpCostMul は変えない', () => {
    const control = new RunEngine({
      seed: 'rd-tan-1',
      difficulty: 'easy',
      themeANMode: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const shadow = new RunEngine({
      seed: 'rd-tan-1',
      difficulty: 'easy',
      themeANMode: 'junior-shadowing',
    });
    shadow.startRun();
    shadow.beginSetupSprint();
    const inspect = shadow.themeANInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.frontAppliedCount).toBe(1);
    expect(inspect.backAppliedCount).toBe(0);
    expect(inspect.pacedownSprintCount).toBe(0);
    expect(first?.decided).toBe(true);
    expect(first?.tanA).toBe(true);
    expect(first?.traineeId).toBe('m1');
    expect(first?.front).toBe(true);
    expect(first?.frontApplied).toBe(true);
    expect(first?.reviewAfter).toBe(first?.reviewBefore);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(
      (first?.codingSlotsAfter ?? 0) === Math.max(1, (first?.codingSlotsBefore ?? 1) - 1),
    ).toBe(true);
    expect(shadow.snapshot().budget).toBe(control.snapshot().budget);
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(shadow.snapshot()).not.toHaveProperty('themeANMode');
  });

  it('always-pacedown は s1 で当四半期を有効化し taskCountMul を 0.85 倍する', () => {
    const pacedown = new RunEngine({
      seed: 'rd-tan-1',
      difficulty: 'easy',
      themeANMode: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeANInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownSprintCount).toBe(1);
    expect(inspect.frontAppliedCount).toBe(0);
    expect(first?.tanZActive).toBe(true);
    expect(first?.taskCountMulAfter).toBe((first?.taskCountMulBefore ?? 1) * 0.85);
    expect(first?.reviewAfter).toBe(first?.reviewBefore);
    expect(first?.codingSlotsAfter).toBe(first?.codingSlotsBefore);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(pacedown.snapshot()).not.toHaveProperty('tanPacedownQuarter');
  });

  it('ペア優劣は勝敗差、勝利Q、到達Q、スプリント、総出荷の順で決める', () => {
    const winEarly = sampleRun({
      condition: 'junior-shadowing',
      status: 'won',
      loseReason: null,
      winType: 'chaos',
      quarterNumber: 3,
      sprintsPlayed: 18,
      totalDelivered: 16000,
    });
    const winLate = sampleRun({
      condition: 'always-pacedown',
      status: 'won',
      loseReason: null,
      winType: 'chaos',
      quarterNumber: 8,
      sprintsPlayed: 48,
      totalDelivered: 33000,
    });
    expect(compareThemeANPair(winEarly, winLate).reason).toBe('win_quarter');
    expect(compareThemeANPair(winEarly, winLate).winner).toBe('junior-shadowing');

    const loseFar = sampleRun({
      condition: 'junior-shadowing',
      quarterNumber: 3,
      sprintsPlayed: 13,
      totalDelivered: 10824,
    });
    const loseNear = sampleRun({
      condition: 'always-pacedown',
      quarterNumber: 1,
      sprintsPlayed: 4,
      totalDelivered: 3524,
    });
    expect(compareThemeANPair(loseFar, loseNear).reason).toBe('loss_quarter');
    expect(compareThemeANPair(loseFar, loseNear).winner).toBe('junior-shadowing');
  });

  it('③ は totalDelivered タイブレーカー決着を差の大きさに関係なくすべて除外する', () => {
    const deliveredClose = pairFrom(
      sampleRun({
        condition: 'junior-shadowing',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 100,
      }),
      sampleRun({
        condition: 'always-pacedown',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 97,
      }),
    );
    const deliveredFar = pairFrom(
      sampleRun({
        seed: 'rd-tan-2',
        condition: 'junior-shadowing',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 200,
      }),
      sampleRun({
        seed: 'rd-tan-2',
        condition: 'always-pacedown',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 100,
      }),
    );
    const quarterWin = pairFrom(
      sampleRun({
        seed: 'rd-tan-3',
        condition: 'junior-shadowing',
        quarterNumber: 4,
        sprintsPlayed: 20,
        totalDelivered: 1000,
      }),
      sampleRun({
        seed: 'rd-tan-3',
        condition: 'always-pacedown',
        quarterNumber: 2,
        sprintsPlayed: 10,
        totalDelivered: 2000,
      }),
    );
    expect(deliveredClose.reason).toBe('loss_deliv');
    expect(deliveredFar.reason).toBe('loss_deliv');
    expect(quarterWin.reason).toBe('loss_quarter');

    const exclusion = excludeDeliveredTiebreaks(
      [deliveredClose, deliveredFar, quarterWin],
      'junior-shadowing',
      'always-pacedown',
    );
    expect(exclusion.excluded).toBe(2);
    expect(exclusion.leftBetter).toBe(1);
    expect(exclusion.rightBetter).toBe(0);
    expect(exclusion.minority).toBe(0);
  });

  it('P(両側>=4) は観測比率の正確多項分布で計算する', () => {
    const pairs: ThemeANPairResult[] = [];
    for (let i = 0; i < 10; i += 1) {
      pairs.push(
        pairFrom(
          sampleRun({
            seed: `a-${i}`,
            condition: 'junior-shadowing',
            quarterNumber: 3,
            sprintsPlayed: 12,
            totalDelivered: 1000,
          }),
          sampleRun({
            seed: `a-${i}`,
            condition: 'always-pacedown',
            quarterNumber: 2,
            sprintsPlayed: 8,
            totalDelivered: 900,
          }),
        ),
      );
    }
    for (let i = 0; i < 6; i += 1) {
      pairs.push(
        pairFrom(
          sampleRun({
            seed: `b-${i}`,
            condition: 'junior-shadowing',
            quarterNumber: 2,
            sprintsPlayed: 8,
            totalDelivered: 900,
          }),
          sampleRun({
            seed: `b-${i}`,
            condition: 'always-pacedown',
            quarterNumber: 3,
            sprintsPlayed: 12,
            totalDelivered: 1000,
          }),
        ),
      );
    }
    const p = probabilityBothSidesAtLeast(pairs, 'junior-shadowing', 'always-pacedown', 4);
    expect(p).toBeGreaterThan(0.9);
    expect(p).toBeLessThan(0.91);
  });
});
