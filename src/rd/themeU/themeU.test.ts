import { afterEach, describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import { resetThemeURuntime, setThemeUOncallMode } from './runtime';

afterEach(() => {
  resetThemeURuntime();
});

describe('themeU on-call outsource prototype', () => {
  it('always-oncall は予算条件を満たす初回スプリントで 12 を支払い、no-oncall では払わない', () => {
    setThemeUOncallMode('no-oncall');
    const control = new RunEngine({ seed: 'rd-tu-1', difficulty: 'easy' });
    control.startRun();
    control.beginSetupSprint();
    expect(control.themeUInspect().purchaseCount).toBe(0);

    setThemeUOncallMode('always-oncall');
    const bought = new RunEngine({ seed: 'rd-tu-1', difficulty: 'easy' });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeUInspect();
    expect(inspect.rngConsumedByOncall).toBe(false);
    expect(inspect.purchaseCount).toBe(1);
    expect(inspect.oncallQuarter).toBe(1);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(bought.snapshot().roster.nextId).toBe(control.snapshot().roster.nextId);
  });

  it('既定 off では予算もロスターも変えない', () => {
    resetThemeURuntime();
    const engine = new RunEngine({ seed: 'rd-tu-1', difficulty: 'easy' });
    engine.startRun();
    const budgetBefore = engine.snapshot().budget;
    engine.beginSetupSprint();
    expect(engine.themeUInspect().purchaseCount).toBe(0);
    expect(engine.themeUInspect().mode).toBe('off');
    expect(engine.snapshot().budget).toBeLessThanOrEqual(budgetBefore);
  });
});
