import { describe, expect, it } from 'vitest';
import { RunEngine } from '../../sim/run/engine';

describe('themeX quarterly contract menu prototype', () => {
  it('always-qa は予算条件を満たす初回スプリントで 12 を支払い、incidentRateMul に 0.65 を掛ける', () => {
    const control = new RunEngine({ seed: 'rd-tx-1', difficulty: 'easy', themeXMenu: 'neither' });
    control.startRun();
    control.beginSetupSprint();

    const bought = new RunEngine({
      seed: 'rd-tx-1',
      difficulty: 'easy',
      themeXMenu: 'always-qa',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeXInspect();
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.qaCount).toBe(1);
    expect(inspect.oncallCount).toBe(0);
    expect(inspect.qaActive).toBe(true);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(inspect.lastMulBefore).not.toBeNull();
    expect(inspect.lastMulAfter).toBe((inspect.lastMulBefore ?? 0) * 0.65);
    expect(bought.snapshot().sprint?.cardEffects.incidentRateMul).toBe(inspect.lastMulAfter);
    expect(bought.snapshot().sprint?.themeXOncallActive).toBeUndefined();
  });

  it('always-oncall は予算条件を満たす初回スプリントで 12 を支払い、ロスターは変えない', () => {
    const control = new RunEngine({ seed: 'rd-tx-1', difficulty: 'easy', themeXMenu: 'neither' });
    control.startRun();
    control.beginSetupSprint();

    const bought = new RunEngine({
      seed: 'rd-tx-1',
      difficulty: 'easy',
      themeXMenu: 'always-oncall',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeXInspect();
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.oncallCount).toBe(1);
    expect(inspect.qaCount).toBe(0);
    expect(inspect.oncallActive).toBe(true);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(bought.snapshot().sprint?.themeXOncallActive).toBe(true);
    expect(inspect.lastMulAfter).toBe(inspect.lastMulBefore);
  });

  it('always-qa は開始時の ×0.65 をカード再合成の基準係数へ残す', () => {
    const bought = new RunEngine({
      seed: 'rd-tx-1',
      difficulty: 'easy',
      themeXMenu: 'always-qa',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeXInspect();
    expect(inspect.qaActive).toBe(true);
    expect(inspect.oncallActive).toBe(false);
    expect(inspect.sprintPassiveIncidentRateMul).toBe(inspect.lastMulAfter);
    expect(inspect.lastMulAfter).toBe((inspect.lastMulBefore ?? 0) * 0.65);
  });

  it('既定 neither では予算も係数もオンコールフラグも変えない', () => {
    const baseline = new RunEngine({ seed: 'rd-tx-1', difficulty: 'easy' });
    baseline.startRun();
    baseline.beginSetupSprint();
    expect(baseline.themeXInspect().menu).toBe('neither');
    expect(baseline.themeXInspect().qaCount).toBe(0);
    expect(baseline.themeXInspect().oncallCount).toBe(0);
    expect(baseline.snapshot().sprint?.themeXOncallActive).toBeUndefined();
    expect(baseline.themeXInspect().sprintMuls).toEqual([]);
  });
});
