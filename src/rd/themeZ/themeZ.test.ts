import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import { THEME_Z_TASK_COUNT_MUL } from './runtime';

describe('themeZ quarterly pacedown prototype', () => {
  it('always-pacedown は四半期初回で有効化し、taskCountMul に 0.85 を掛け、コストは 0', () => {
    const control = new RunEngine({
      seed: 'rd-tz-1',
      difficulty: 'easy',
      themeZPacedownMode: 'baseline',
    });
    control.startRun();
    const budgetBefore = control.snapshot().budget;
    control.beginSetupSprint();
    const controlInspect = control.themeZInspect();
    expect(controlInspect.pacedownCount).toBe(0);
    expect(controlInspect.sprintLog[0]?.modAfter).toBe(controlInspect.sprintLog[0]?.modBefore);

    const pacedown = new RunEngine({
      seed: 'rd-tz-1',
      difficulty: 'easy',
      themeZPacedownMode: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeZInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownCount).toBe(1);
    expect(inspect.pacedownQuarter).toBe(1);
    expect(first?.decided).toBe(true);
    expect(first?.active).toBe(true);
    expect(first?.modAfter).toBe((first?.modBefore ?? 1) * THEME_Z_TASK_COUNT_MUL);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(pacedown.snapshot().budget).toBe(control.snapshot().budget);
    expect(budgetBefore).toBeGreaterThan(0);
    expect(pacedown.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(pacedown.snapshot()).not.toHaveProperty('themeZPacedownMode');
    expect(pacedown.snapshot()).not.toHaveProperty('tzPacedownQuarter');
  });

  it('既定 baseline では判定も係数変更もしない', () => {
    const engine = new RunEngine({ seed: 'rd-tz-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeZInspect();
    expect(inspect.mode).toBe('baseline');
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.pacedownQuarter).toBeNull();
    expect(inspect.sprintLog[0]?.active).toBe(false);
    expect(inspect.sprintLog[0]?.modAfter).toBe(inspect.sprintLog[0]?.modBefore);
  });
});
