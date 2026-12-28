import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';

describe('themeW quarterly contract menu prototype', () => {
  it('always-temp-reviewer は予算条件を満たす初回スプリントで 10 を支払い、review 末尾へ追加する', () => {
    const control = new RunEngine({ seed: 'rd-tw-1', difficulty: 'easy', themeWMenu: 'neither' });
    control.startRun();
    control.beginSetupSprint();

    const rented = new RunEngine({
      seed: 'rd-tw-1',
      difficulty: 'easy',
      themeWMenu: 'always-temp-reviewer',
    });
    rented.startRun();
    rented.beginSetupSprint();
    const inspect = rented.themeWInspect();
    const roster = rented.snapshot().roster;
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.tempCount).toBe(1);
    expect(inspect.oncallCount).toBe(0);
    expect(rented.snapshot().budget).toBe(control.snapshot().budget - 10);
    const last = roster.members[roster.members.length - 1];
    expect(last?.id).toBe('theme-t-temp');
    expect(last?.assignment).toBe('review');
    expect(last?.aiAssigned).toBe(false);
    expect(roster.nextId).toBe(control.snapshot().roster.nextId);
  });

  it('always-oncall は予算条件を満たす初回スプリントで 12 を支払い、ロスターは変えない', () => {
    const control = new RunEngine({ seed: 'rd-tw-1', difficulty: 'easy', themeWMenu: 'neither' });
    control.startRun();
    control.beginSetupSprint();

    const bought = new RunEngine({
      seed: 'rd-tw-1',
      difficulty: 'easy',
      themeWMenu: 'always-oncall',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeWInspect();
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.oncallCount).toBe(1);
    expect(inspect.tempCount).toBe(0);
    expect(inspect.oncallActive).toBe(true);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(bought.snapshot().sprint?.themeWOncallActive).toBe(true);
  });

  it('既定 neither では予算もロスターも変えない', () => {
    const baseline = new RunEngine({ seed: 'rd-tw-1', difficulty: 'easy' });
    baseline.startRun();
    baseline.beginSetupSprint();
    expect(baseline.themeWInspect().menu).toBe('neither');
    expect(baseline.themeWInspect().tempCount).toBe(0);
    expect(baseline.themeWInspect().oncallCount).toBe(0);
    expect(baseline.snapshot().sprint?.themeWOncallActive).toBeUndefined();
    expect(baseline.snapshot().roster.members.some((member) => member.id === 'theme-t-temp')).toBe(
      false,
    );
  });
});
