import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';

describe('themeY quarterly contract menu prototype', () => {
  it('always-temp-reviewer は予算条件を満たす初回スプリントで 10 を支払い、review 末尾へ追加する', () => {
    const control = new RunEngine({ seed: 'rd-ty-1', difficulty: 'easy', themeYMenu: 'neither' });
    control.startRun();
    control.beginSetupSprint();

    const rented = new RunEngine({
      seed: 'rd-ty-1',
      difficulty: 'easy',
      themeYMenu: 'always-temp-reviewer',
    });
    rented.startRun();
    rented.beginSetupSprint();
    const inspect = rented.themeYInspect();
    const roster = rented.snapshot().roster;
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.tempCount).toBe(1);
    expect(inspect.qaCount).toBe(0);
    expect(rented.snapshot().budget).toBe(control.snapshot().budget - 10);
    const last = roster.members[roster.members.length - 1];
    expect(last?.id).toBe('theme-t-temp');
    expect(last?.assignment).toBe('review');
    expect(last?.aiAssigned).toBe(false);
    expect(roster.nextId).toBe(control.snapshot().roster.nextId);
  });

  it('always-external-qa は予算条件を満たす初回スプリントで 12 を支払い、incidentRateMul に 0.65 を掛ける', () => {
    const control = new RunEngine({ seed: 'rd-ty-1', difficulty: 'easy', themeYMenu: 'neither' });
    control.startRun();
    control.beginSetupSprint();

    const bought = new RunEngine({
      seed: 'rd-ty-1',
      difficulty: 'easy',
      themeYMenu: 'always-external-qa',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeYInspect();
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.qaCount).toBe(1);
    expect(inspect.tempCount).toBe(0);
    expect(inspect.qaActive).toBe(true);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(inspect.lastMulBefore).not.toBeNull();
    expect(inspect.lastMulAfter).toBe((inspect.lastMulBefore ?? 0) * 0.65);
    expect(bought.snapshot().sprint?.cardEffects.incidentRateMul).toBe(inspect.lastMulAfter);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
  });

  it('always-external-qa は開始時の ×0.65 をカード再合成の基準係数へ残す', () => {
    const bought = new RunEngine({
      seed: 'rd-ty-1',
      difficulty: 'easy',
      themeYMenu: 'always-external-qa',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeYInspect();
    expect(inspect.qaActive).toBe(true);
    expect(inspect.tempCount).toBe(0);
    expect(inspect.sprintPassiveIncidentRateMul).toBe(inspect.lastMulAfter);
    expect(inspect.lastMulAfter).toBe((inspect.lastMulBefore ?? 0) * 0.65);
  });

  it('既定 neither では予算もロスターも係数も変えない', () => {
    const baseline = new RunEngine({ seed: 'rd-ty-1', difficulty: 'easy' });
    baseline.startRun();
    baseline.beginSetupSprint();
    expect(baseline.themeYInspect().menu).toBe('neither');
    expect(baseline.themeYInspect().tempCount).toBe(0);
    expect(baseline.themeYInspect().qaCount).toBe(0);
    expect(baseline.themeYInspect().sprintMuls).toEqual([]);
    expect(baseline.snapshot().roster.members.some((member) => member.id === 'theme-t-temp')).toBe(
      false,
    );
  });
});
