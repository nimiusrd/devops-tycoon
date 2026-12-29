import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import {
  compareThemeAIPair,
  excludeDeliveredTiebreaks,
  probabilityBothSidesAtLeast,
  type ThemeAIPairResult,
  type ThemeAIRunResult,
} from './compare';

function sampleRun(
  partial: Partial<ThemeAIRunResult> & Pick<ThemeAIRunResult, 'condition'>,
): ThemeAIRunResult {
  return {
    seed: 'rd-tai-1',
    difficulty: 'easy',
    status: 'lost',
    winType: null,
    loseReason: 'seniorBurnout',
    quarterNumber: 1,
    sprintsPlayed: 4,
    totalDelivered: 3500,
    incidents: 4,
    triggerCount: 0,
    dutySprintCount: 0,
    oncallPurchaseCount: 0,
    ...partial,
  };
}

function pairFrom(left: ThemeAIRunResult, right: ThemeAIRunResult): ThemeAIPairResult {
  return compareThemeAIPair(left, right);
}

describe('themeAI exclusive junior on-call vs paid on-call prototype', () => {
  it('既定 neither では snapshot を汚染せず、発動もしない', () => {
    const engine = new RunEngine({ seed: 'rd-tai-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeAIInspect();
    expect(inspect.mode).toBe('neither');
    expect(inspect.dutySprintCount).toBe(0);
    expect(inspect.oncallPurchaseCount).toBe(0);
    expect(inspect.sprintLog[0]?.incidentHpMul).toBe(1);
    expect(engine.snapshot()).not.toHaveProperty('themeAIMode');
    expect(engine.snapshot()).not.toHaveProperty('taiJuniorQuarter');
    expect(engine.snapshot()).not.toHaveProperty('tuOncallQuarter');
    expect(engine.snapshot().sprint).not.toHaveProperty('themeAIIncidentHpMul');
  });

  it('always-junior-oncall は四半期初回で当番を決め、コスト 0 で HP 倍率 0.5 を掛ける', () => {
    const control = new RunEngine({
      seed: 'rd-tai-1',
      difficulty: 'easy',
      themeAIMode: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const junior = new RunEngine({
      seed: 'rd-tai-1',
      difficulty: 'easy',
      themeAIMode: 'always-junior-oncall',
    });
    junior.startRun();
    junior.beginSetupSprint();
    const inspect = junior.themeAIInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.dutySprintCount).toBe(1);
    expect(inspect.oncallPurchaseCount).toBe(0);
    expect(first?.decided).toBe(true);
    expect(first?.taiJuniorActive).toBe(true);
    expect(first?.dutyId).toBe('m1');
    expect(first?.incidentHpMul).toBe(0.5);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(
      (first?.codingSlotsAfter ?? 0) === Math.max(1, (first?.codingSlotsBefore ?? 1) - 1),
    ).toBe(true);
    expect(junior.snapshot().budget).toBe(control.snapshot().budget);
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(junior.snapshot()).not.toHaveProperty('themeAIMode');
    expect(junior.snapshot().sprint).not.toHaveProperty('themeAIIncidentHpMul');
  });

  it('always-oncall は budget > 27 のとき 12 を払い、HP 倍率 0 にする', () => {
    const oncall = new RunEngine({
      seed: 'rd-tai-1',
      difficulty: 'easy',
      themeAIMode: 'always-oncall',
    });
    oncall.startRun();
    oncall.beginSetupSprint();
    const inspect = oncall.themeAIInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.oncallPurchaseCount).toBe(1);
    expect(inspect.dutySprintCount).toBe(0);
    expect(first?.tuBought).toBe(true);
    expect(first?.tuOncallActive).toBe(true);
    expect(first?.incidentHpMul).toBe(0);
    expect((first?.budgetBefore ?? 0) - (first?.budgetAfter ?? 0)).toBe(12);
    expect(oncall.snapshot()).not.toHaveProperty('tuOncallQuarter');
  });

  it('ペア優劣は勝敗差、勝利Q、到達Q、スプリント、総出荷の順で決める', () => {
    const winEarly = sampleRun({
      condition: 'always-junior-oncall',
      status: 'won',
      loseReason: null,
      winType: 'chaos',
      quarterNumber: 3,
      sprintsPlayed: 18,
      totalDelivered: 16000,
    });
    const winLate = sampleRun({
      condition: 'always-oncall',
      status: 'won',
      loseReason: null,
      winType: 'chaos',
      quarterNumber: 8,
      sprintsPlayed: 48,
      totalDelivered: 33000,
    });
    expect(compareThemeAIPair(winEarly, winLate).reason).toBe('win_quarter');
    expect(compareThemeAIPair(winEarly, winLate).winner).toBe('always-junior-oncall');

    const loseFar = sampleRun({
      condition: 'always-junior-oncall',
      quarterNumber: 3,
      sprintsPlayed: 13,
      totalDelivered: 10824,
    });
    const loseNear = sampleRun({
      condition: 'always-oncall',
      quarterNumber: 1,
      sprintsPlayed: 4,
      totalDelivered: 3524,
    });
    expect(compareThemeAIPair(loseFar, loseNear).reason).toBe('loss_quarter');
    expect(compareThemeAIPair(loseFar, loseNear).winner).toBe('always-junior-oncall');
  });

  it('③ は totalDelivered タイブレーカー決着を差の大きさに関係なくすべて除外する', () => {
    const deliveredClose = pairFrom(
      sampleRun({
        condition: 'always-junior-oncall',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 100,
      }),
      sampleRun({
        condition: 'always-oncall',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 97,
      }),
    );
    const deliveredFar = pairFrom(
      sampleRun({
        seed: 'rd-tai-2',
        condition: 'always-junior-oncall',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 200,
      }),
      sampleRun({
        seed: 'rd-tai-2',
        condition: 'always-oncall',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 100,
      }),
    );
    const quarterWin = pairFrom(
      sampleRun({
        seed: 'rd-tai-3',
        condition: 'always-junior-oncall',
        quarterNumber: 4,
        sprintsPlayed: 20,
        totalDelivered: 1000,
      }),
      sampleRun({
        seed: 'rd-tai-3',
        condition: 'always-oncall',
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
      'always-junior-oncall',
      'always-oncall',
    );
    expect(exclusion.excluded).toBe(2);
    expect(exclusion.leftBetter).toBe(1);
    expect(exclusion.rightBetter).toBe(0);
    expect(exclusion.minority).toBe(0);
  });

  it('P(両側>=4) は観測比率の正確多項分布で計算する', () => {
    const pairs: ThemeAIPairResult[] = [];
    for (let i = 0; i < 10; i += 1) {
      pairs.push(
        pairFrom(
          sampleRun({
            seed: `a-${i}`,
            condition: 'always-junior-oncall',
            quarterNumber: 3,
            sprintsPlayed: 12,
            totalDelivered: 1000,
          }),
          sampleRun({
            seed: `a-${i}`,
            condition: 'always-oncall',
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
            condition: 'always-junior-oncall',
            quarterNumber: 2,
            sprintsPlayed: 8,
            totalDelivered: 900,
          }),
          sampleRun({
            seed: `b-${i}`,
            condition: 'always-oncall',
            quarterNumber: 3,
            sprintsPlayed: 12,
            totalDelivered: 1000,
          }),
        ),
      );
    }
    const p = probabilityBothSidesAtLeast(pairs, 'always-junior-oncall', 'always-oncall', 4);
    expect(p).toBeGreaterThan(0.9);
    expect(p).toBeLessThan(0.91);
  });
});
