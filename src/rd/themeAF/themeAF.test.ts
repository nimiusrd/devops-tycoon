import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import { compareThemeAFPair, type ThemeAFRunResult } from './compare';

function sampleRun(
  partial: Partial<ThemeAFRunResult> & Pick<ThemeAFRunResult, 'condition'>,
): ThemeAFRunResult {
  return {
    seed: 'rd-taf-1',
    difficulty: 'easy',
    status: 'lost',
    winType: null,
    loseReason: 'seniorBurnout',
    quarterNumber: 1,
    sprintsPlayed: 4,
    totalDelivered: 3500,
    incidents: 4,
    triggerCount: 0,
    firefightActivations: 0,
    autoContainActivations: 0,
    ...partial,
  };
}

describe('themeAF exclusive hotfix vs rootcause prototype', () => {
  it('既定 neither では snapshot を汚染せず、発動もしない', () => {
    const engine = new RunEngine({ seed: 'rd-taf-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeAFInspect();
    expect(inspect.mode).toBe('neither');
    expect(inspect.triggerCount).toBe(0);
    expect(inspect.tafIncidentRateMul).toBe(1);
    expect(engine.snapshot()).not.toHaveProperty('themeAFMode');
    expect(engine.snapshot()).not.toHaveProperty('tafIncidentRateMul');
    expect(engine.snapshot()).not.toHaveProperty('tafQuarter');
  });

  it('always-hotfix はスプリント開始時に四半期倍率を 1 にリセットする', () => {
    const engine = new RunEngine({
      seed: 'rd-taf-1',
      difficulty: 'easy',
      themeAFMode: 'always-hotfix',
    });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeAFInspect();
    expect(inspect.mode).toBe('always-hotfix');
    expect(inspect.tafQuarter).toBe(1);
    expect(inspect.tafIncidentRateMul).toBe(1);
    expect(inspect.log[0]).toMatchObject({ type: 'sprintStart', idx: 1, tafMul: 1 });
    expect(engine.snapshot()).not.toHaveProperty('themeAFMode');
  });

  it('ペア優劣は勝敗差、勝利Q、到達Q、スプリント、総出荷の順で決める', () => {
    const winEarly = sampleRun({
      condition: 'always-hotfix',
      status: 'won',
      loseReason: null,
      winType: 'chaos',
      quarterNumber: 3,
      sprintsPlayed: 18,
      totalDelivered: 16000,
    });
    const winLate = sampleRun({
      condition: 'always-rootcause',
      status: 'won',
      loseReason: null,
      winType: 'chaos',
      quarterNumber: 8,
      sprintsPlayed: 48,
      totalDelivered: 33000,
    });
    expect(compareThemeAFPair(winEarly, winLate).reason).toBe('win_quarter');
    expect(compareThemeAFPair(winEarly, winLate).winner).toBe('always-hotfix');

    const loseFar = sampleRun({
      condition: 'always-hotfix',
      quarterNumber: 3,
      sprintsPlayed: 13,
      totalDelivered: 10824,
    });
    const loseNear = sampleRun({
      condition: 'always-rootcause',
      quarterNumber: 1,
      sprintsPlayed: 4,
      totalDelivered: 3524,
    });
    expect(compareThemeAFPair(loseFar, loseNear).reason).toBe('loss_quarter');
    expect(compareThemeAFPair(loseFar, loseNear).winner).toBe('always-hotfix');
  });
});
