import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import { THEME_AA_PACEDOWN_TASK_COUNT_MUL } from './runtime';

describe('themeAA exclusive Z vs U prototype', () => {
  it('always-pacedown は四半期初回で有効化し、taskCountMul に 0.85 を掛け、コストは 0', () => {
    const control = new RunEngine({
      seed: 'rd-taa-1',
      difficulty: 'easy',
      themeAAMenu: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const pacedown = new RunEngine({
      seed: 'rd-taa-1',
      difficulty: 'easy',
      themeAAMenu: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeAAInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownCount).toBe(1);
    expect(inspect.oncallCount).toBe(0);
    expect(inspect.pacedownQuarter).toBe(1);
    expect(inspect.oncallActive).toBe(false);
    expect(first?.pacedownDecided).toBe(true);
    expect(first?.pacedownActive).toBe(true);
    expect(first?.modAfter).toBe((first?.modBefore ?? 1) * THEME_AA_PACEDOWN_TASK_COUNT_MUL);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(pacedown.snapshot().budget).toBe(control.snapshot().budget);
    expect(pacedown.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(pacedown.snapshot()).not.toHaveProperty('themeAAMenu');
    expect(pacedown.snapshot()).not.toHaveProperty('tzPacedownQuarter');
    expect(pacedown.snapshot().sprint?.themeAAOncallActive).toBeUndefined();
  });

  it('always-oncall は予算条件を満たす初回スプリントで 12 を支払い、ロスターは変えない', () => {
    const control = new RunEngine({
      seed: 'rd-taa-1',
      difficulty: 'easy',
      themeAAMenu: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const bought = new RunEngine({
      seed: 'rd-taa-1',
      difficulty: 'easy',
      themeAAMenu: 'always-oncall',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeAAInspect();
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.oncallCount).toBe(1);
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.oncallActive).toBe(true);
    expect(inspect.pacedownActive).toBe(false);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(bought.snapshot().sprint?.themeAAOncallActive).toBe(true);
    expect(inspect.sprintLog[0]?.modAfter).toBe(inspect.sprintLog[0]?.modBefore);
  });

  it('既定 neither では判定も係数もオンコールフラグも変えない', () => {
    const engine = new RunEngine({ seed: 'rd-taa-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeAAInspect();
    expect(inspect.menu).toBe('neither');
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.oncallCount).toBe(0);
    expect(inspect.pacedownQuarter).toBeNull();
    expect(inspect.oncallQuarter).toBeNull();
    expect(inspect.sprintLog).toEqual([]);
    expect(engine.snapshot().sprint?.themeAAOncallActive).toBeUndefined();
    expect(engine.snapshot()).not.toHaveProperty('themeAAMenu');
  });
});
