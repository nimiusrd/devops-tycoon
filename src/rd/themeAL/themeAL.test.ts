import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import {
  compareThemeALPair,
  excludeDeliveredTiebreaks,
  probabilityBothSidesAtLeast,
  type ThemeALPairResult,
  type ThemeALRunResult,
} from './compare';

function sampleRun(
  partial: Partial<ThemeALRunResult> & Pick<ThemeALRunResult, 'condition'>,
): ThemeALRunResult {
  return {
    seed: 'rd-tal-1',
    difficulty: 'easy',
    status: 'lost',
    winType: null,
    loseReason: 'seniorBurnout',
    quarterNumber: 1,
    sprintsPlayed: 4,
    totalDelivered: 3500,
    incidents: 4,
    triggerCount: 0,
    aiAllInSprintCount: 0,
    pacedownSprintCount: 0,
    ...partial,
  };
}

function pairFrom(left: ThemeALRunResult, right: ThemeALRunResult): ThemeALPairResult {
  return compareThemeALPair(left, right);
}

describe('themeAL exclusive AI all-in vs pacedown prototype', () => {
  it('既定 neither では snapshot を汚染せず、発動もしない', () => {
    const engine = new RunEngine({ seed: 'rd-tal-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeALInspect();
    expect(inspect.mode).toBe('neither');
    expect(inspect.aiAllInSprintCount).toBe(0);
    expect(inspect.pacedownSprintCount).toBe(0);
    expect(inspect.sprintLog[0]?.talAActive).toBe(false);
    expect(inspect.sprintLog[0]?.talZActive).toBe(false);
    expect(engine.snapshot()).not.toHaveProperty('themeALMode');
    expect(engine.snapshot()).not.toHaveProperty('talAiQuarter');
    expect(engine.snapshot()).not.toHaveProperty('talPacedownQuarter');
  });

  it('ai-all-in は四半期初回で有効化し、share=1 と incidentRateMul ×1.25 を掛ける', () => {
    const control = new RunEngine({
      seed: 'rd-tal-1',
      difficulty: 'easy',
      themeALMode: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();
    const controlInspect = control.themeALInspect();

    const ai = new RunEngine({
      seed: 'rd-tal-1',
      difficulty: 'easy',
      themeALMode: 'ai-all-in',
    });
    ai.startRun();
    ai.beginSetupSprint();
    const inspect = ai.themeALInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.aiAllInSprintCount).toBe(1);
    expect(inspect.pacedownSprintCount).toBe(0);
    expect(first?.decided).toBe(true);
    expect(first?.talAActive).toBe(true);
    expect(first?.talZActive).toBe(false);
    expect(first?.shareAfter).toBe(1);
    expect(first?.incidentAfter).toBeCloseTo((first?.incidentBefore ?? 0) * 1.25, 12);
    expect(first?.modBefore).toBe(first?.modAfter);
    expect(first?.budgetBefore).toBe(first?.budgetAfterBlock);
    expect(ai.snapshot().budget).toBe(control.snapshot().budget);
    expect(first?.rngBefore).toBe(first?.rngAfterBlock);
    expect(first?.codingSpeed).toBe(controlInspect.sprintLog[0]?.codingSpeed);
    expect(ai.snapshot().sprint?.aiAdoption).toBeCloseTo(0.85, 12);
    expect(ai.snapshot()).not.toHaveProperty('themeALMode');
    expect(ai.snapshot()).not.toHaveProperty('talAiQuarter');
  });

  it('always-pacedown は Theme Z どおり taskCountMul ×0.85 を掛け、share と incident は変えない', () => {
    const pacedown = new RunEngine({
      seed: 'rd-tal-1',
      difficulty: 'easy',
      themeALMode: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeALInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownSprintCount).toBe(1);
    expect(inspect.aiAllInSprintCount).toBe(0);
    expect(first?.decided).toBe(true);
    expect(first?.talZActive).toBe(true);
    expect(first?.talAActive).toBe(false);
    expect(first?.modAfter).toBeCloseTo((first?.modBefore ?? 1) * 0.85, 12);
    expect(first?.shareAfter).toBe(first?.shareBefore);
    expect(first?.incidentAfter).toBe(first?.incidentBefore);
    expect(first?.budgetBefore).toBe(first?.budgetAfterBlock);
    expect(pacedown.snapshot()).not.toHaveProperty('talPacedownQuarter');
  });

  it('ペア優劣は勝敗差、勝利Q、到達Q、スプリント、総出荷の順で決める', () => {
    const winEarly = sampleRun({
      condition: 'ai-all-in',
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
    expect(compareThemeALPair(winEarly, winLate).reason).toBe('win_quarter');
    expect(compareThemeALPair(winEarly, winLate).winner).toBe('ai-all-in');

    const loseFar = sampleRun({
      condition: 'ai-all-in',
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
    expect(compareThemeALPair(loseFar, loseNear).reason).toBe('loss_quarter');
    expect(compareThemeALPair(loseFar, loseNear).winner).toBe('ai-all-in');
  });

  it('③ は totalDelivered タイブレーカー決着を差の大きさに関係なくすべて除外する', () => {
    const deliveredClose = pairFrom(
      sampleRun({
        condition: 'ai-all-in',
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
        seed: 'rd-tal-2',
        condition: 'ai-all-in',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 200,
      }),
      sampleRun({
        seed: 'rd-tal-2',
        condition: 'always-pacedown',
        quarterNumber: 2,
        sprintsPlayed: 7,
        totalDelivered: 100,
      }),
    );
    const quarterWin = pairFrom(
      sampleRun({
        seed: 'rd-tal-3',
        condition: 'ai-all-in',
        quarterNumber: 4,
        sprintsPlayed: 20,
        totalDelivered: 1000,
      }),
      sampleRun({
        seed: 'rd-tal-3',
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
      'ai-all-in',
      'always-pacedown',
    );
    expect(exclusion.excluded).toBe(2);
    expect(exclusion.leftBetter).toBe(1);
    expect(exclusion.rightBetter).toBe(0);
    expect(exclusion.minority).toBe(0);
  });

  it('P(両側>=4) は観測比率の正確多項分布で計算する', () => {
    const pairs: ThemeALPairResult[] = [];
    for (let i = 0; i < 10; i += 1) {
      pairs.push(
        pairFrom(
          sampleRun({
            seed: `a-${i}`,
            condition: 'ai-all-in',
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
            condition: 'ai-all-in',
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
    const p = probabilityBothSidesAtLeast(pairs, 'ai-all-in', 'always-pacedown', 4);
    expect(p).toBeGreaterThan(0.9);
    expect(p).toBeLessThan(0.91);
  });
});
