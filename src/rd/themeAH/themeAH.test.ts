import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import { compareThemeAHPair, type ThemeAHRunResult } from './compare';
import { THEME_AH_PACEDOWN_TASK_COUNT_MUL } from './runtime';

function sampleRun(
  partial: Partial<ThemeAHRunResult> & Pick<ThemeAHRunResult, 'condition'>,
): ThemeAHRunResult {
  return {
    seed: 'rd-tah-1',
    difficulty: 'easy',
    status: 'lost',
    winType: null,
    loseReason: 'seniorBurnout',
    quarterNumber: 1,
    sprintsPlayed: 4,
    totalDelivered: 3500,
    incidents: 4,
    leaveCount: 0,
    pacedownQuarterCount: 0,
    pacedownActiveSprintCount: 0,
    ...partial,
  };
}

describe('themeAH exclusive emergency leave vs pacedown prototype', () => {
  it('既定 neither では snapshot を汚染せず、発動もしない', () => {
    const engine = new RunEngine({ seed: 'rd-tah-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeAHInspect();
    expect(inspect.mode).toBe('neither');
    expect(inspect.leaveCount).toBe(0);
    expect(inspect.pacedownQuarterCount).toBe(0);
    expect(inspect.sprintLog[0]?.leaveFired).toBe(false);
    expect(inspect.sprintLog[0]?.pacedownActive).toBe(false);
    expect(engine.snapshot()).not.toHaveProperty('themeAHMode');
    expect(engine.snapshot()).not.toHaveProperty('tahLeaveQuarter');
    expect(engine.snapshot()).not.toHaveProperty('tahPacedownQuarter');
  });

  it('always-pacedown は四半期初回で有効化し、taskCountMul に 0.85 を掛け、コストは 0', () => {
    const control = new RunEngine({
      seed: 'rd-tah-1',
      difficulty: 'easy',
      themeAHMode: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const pacedown = new RunEngine({
      seed: 'rd-tah-1',
      difficulty: 'easy',
      themeAHMode: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeAHInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownQuarterCount).toBe(1);
    expect(inspect.leaveCount).toBe(0);
    expect(inspect.pacedownQuarter).toBe(1);
    expect(first?.pacedownDecided).toBe(true);
    expect(first?.pacedownActive).toBe(true);
    expect(first?.modAfter).toBe((first?.modBefore ?? 1) * THEME_AH_PACEDOWN_TASK_COUNT_MUL);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(pacedown.snapshot().budget).toBe(control.snapshot().budget);
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(pacedown.snapshot()).not.toHaveProperty('themeAHMode');
  });

  it('always-emergency-leave は Q1 s1 の健全 HP では発動しない', () => {
    const engine = new RunEngine({
      seed: 'rd-tah-1',
      difficulty: 'easy',
      themeAHMode: 'always-emergency-leave',
    });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeAHInspect();
    expect(inspect.mode).toBe('always-emergency-leave');
    expect(inspect.leaveCount).toBe(0);
    expect(inspect.pacedownQuarterCount).toBe(0);
    expect(inspect.sprintLog[0]?.hpBefore).toBeGreaterThanOrEqual(65);
    expect(inspect.sprintLog[0]?.leaveFired).toBe(false);
    expect(engine.snapshot()).not.toHaveProperty('tahLeaveQuarter');
  });

  it('ペア優劣は勝敗差、勝利Q、到達Q、スプリント、総出荷の順で決める', () => {
    const winEarly = sampleRun({
      condition: 'always-emergency-leave',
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
    expect(compareThemeAHPair(winEarly, winLate).reason).toBe('win_quarter');
    expect(compareThemeAHPair(winEarly, winLate).winner).toBe('always-emergency-leave');

    const loseFar = sampleRun({
      condition: 'always-emergency-leave',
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
    expect(compareThemeAHPair(loseFar, loseNear).reason).toBe('loss_quarter');
    expect(compareThemeAHPair(loseFar, loseNear).winner).toBe('always-emergency-leave');
  });
});
