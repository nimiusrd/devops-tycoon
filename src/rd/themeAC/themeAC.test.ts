import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';
import { THEME_AC_PACEDOWN_TASK_COUNT_MUL, THEME_AC_TEMP_ID } from './runtime';

describe('themeAC exclusive Z vs T prototype', () => {
  it('always-pacedown は四半期初回で有効化し、taskCountMul に 0.85 を掛け、コストは 0', () => {
    const control = new RunEngine({
      seed: 'rd-tac-1',
      difficulty: 'easy',
      themeACMode: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const pacedown = new RunEngine({
      seed: 'rd-tac-1',
      difficulty: 'easy',
      themeACMode: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeACInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownCount).toBe(1);
    expect(inspect.tempCount).toBe(0);
    expect(inspect.pacedownQuarter).toBe(1);
    expect(inspect.tempPresent).toBe(false);
    expect(first?.pacedownDecided).toBe(true);
    expect(first?.pacedownActive).toBe(true);
    expect(first?.modAfter).toBe((first?.modBefore ?? 1) * THEME_AC_PACEDOWN_TASK_COUNT_MUL);
    expect(first?.zBudgetBefore).toBe(first?.zBudgetAfter);
    expect(pacedown.snapshot().budget).toBe(control.snapshot().budget);
    expect(pacedown.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(pacedown.snapshot()).not.toHaveProperty('themeACMode');
    expect(pacedown.snapshot()).not.toHaveProperty('tzPacedownQuarter');
  });

  it('always-temp-reviewer は予算条件を満たすスプリントで 10 を支払い、review 末尾へ追加する', () => {
    const control = new RunEngine({
      seed: 'rd-tac-1',
      difficulty: 'easy',
      themeACMode: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const rented = new RunEngine({
      seed: 'rd-tac-1',
      difficulty: 'easy',
      themeACMode: 'always-temp-reviewer',
    });
    rented.startRun();
    rented.beginSetupSprint();
    const inspect = rented.themeACInspect();
    const roster = rented.snapshot().roster;
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.tempCount).toBe(1);
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.pacedownActive).toBe(false);
    expect(rented.snapshot().budget).toBe(control.snapshot().budget - 10);
    const last = roster.members[roster.members.length - 1];
    expect(last?.id).toBe(THEME_AC_TEMP_ID);
    expect(last?.assignment).toBe('review');
    expect(last?.aiAssigned).toBe(false);
    expect(roster.nextId).toBe(control.snapshot().roster.nextId);
    expect(inspect.sprintLog[0]?.modAfter).toBe(inspect.sprintLog[0]?.modBefore);
  });

  it('既定 neither では判定も係数もロスターも変えない', () => {
    const engine = new RunEngine({ seed: 'rd-tac-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeACInspect();
    expect(inspect.mode).toBe('neither');
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.tempCount).toBe(0);
    expect(inspect.pacedownQuarter).toBeNull();
    expect(inspect.tempPresent).toBe(false);
    expect(inspect.sprintLog).toEqual([]);
    expect(engine.snapshot()).not.toHaveProperty('themeACMode');
    expect(engine.snapshot().roster.members.some((member) => member.id === THEME_AC_TEMP_ID)).toBe(
      false,
    );
  });
});
