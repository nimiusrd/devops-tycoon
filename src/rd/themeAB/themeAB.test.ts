import { describe, expect, it } from 'vitest';
import { clampCardEffects, combineEffects, scaleEffects } from '../../sim/cards';
import { getCard } from '../../data/cards';
import { RunEngine } from '../../sim/run/engine';
import { advance } from '../../../tests/unit/helpers/runFlow';
import { THEME_AB_PACEDOWN_TASK_COUNT_MUL, THEME_AB_QA_INCIDENT_RATE_MUL } from './runtime';

function startSprintWithHand(engine: RunEngine): void {
  engine.startRun();
  for (let i = 0; i < 400; i += 1) {
    const snap = engine.snapshot();
    if (snap.phase === 'sprint' && (snap.sprint?.cardPiles.hand.length ?? 0) > 0) return;
    if (!advance(engine)) break;
  }
  throw new Error('手札のあるスプリントへ到達できなかった');
}

describe('themeAB exclusive Z vs V prototype', () => {
  it('always-pacedown は四半期初回で有効化し、taskCountMul に 0.85 を掛け、コストは 0', () => {
    const control = new RunEngine({
      seed: 'rd-tab-1',
      difficulty: 'easy',
      themeABMenu: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const pacedown = new RunEngine({
      seed: 'rd-tab-1',
      difficulty: 'easy',
      themeABMenu: 'always-pacedown',
    });
    pacedown.startRun();
    pacedown.beginSetupSprint();
    const inspect = pacedown.themeABInspect();
    const first = inspect.sprintLog[0];
    expect(inspect.pacedownCount).toBe(1);
    expect(inspect.qaCount).toBe(0);
    expect(inspect.pacedownQuarter).toBe(1);
    expect(inspect.qaActive).toBe(false);
    expect(first?.pacedownDecided).toBe(true);
    expect(first?.pacedownActive).toBe(true);
    expect(first?.modAfter).toBe((first?.modBefore ?? 1) * THEME_AB_PACEDOWN_TASK_COUNT_MUL);
    expect(first?.budgetBefore).toBe(first?.budgetAfter);
    expect(pacedown.snapshot().budget).toBe(control.snapshot().budget);
    expect(pacedown.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(first?.rngBefore).toBe(first?.rngAfter);
    expect(pacedown.snapshot()).not.toHaveProperty('themeABMenu');
    expect(pacedown.snapshot()).not.toHaveProperty('tzPacedownQuarter');
  });

  it('always-external-qa は予算条件を満たす初回スプリントで 12 を支払い、incidentRateMul に 0.65 を掛ける', () => {
    const control = new RunEngine({
      seed: 'rd-tab-1',
      difficulty: 'easy',
      themeABMenu: 'neither',
    });
    control.startRun();
    control.beginSetupSprint();

    const bought = new RunEngine({
      seed: 'rd-tab-1',
      difficulty: 'easy',
      themeABMenu: 'always-external-qa',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeABInspect();
    expect(inspect.rngConsumed).toBe(false);
    expect(inspect.qaCount).toBe(1);
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.qaActive).toBe(true);
    expect(inspect.pacedownActive).toBe(false);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(inspect.incidentRateMul).toBeCloseTo(
      (control.themeABInspect().incidentRateMul ?? 0) * THEME_AB_QA_INCIDENT_RATE_MUL,
    );
    expect(inspect.sprintLog[0]?.modAfter).toBe(inspect.sprintLog[0]?.modBefore);
  });

  it('既定 neither では判定も係数も変えない', () => {
    const engine = new RunEngine({ seed: 'rd-tab-1', difficulty: 'easy' });
    engine.startRun();
    engine.beginSetupSprint();
    const inspect = engine.themeABInspect();
    expect(inspect.menu).toBe('neither');
    expect(inspect.pacedownCount).toBe(0);
    expect(inspect.qaCount).toBe(0);
    expect(inspect.pacedownQuarter).toBeNull();
    expect(inspect.qaQuarter).toBeNull();
    expect(inspect.sprintLog).toEqual([]);
    expect(engine.snapshot()).not.toHaveProperty('themeABMenu');
  });

  it('カード発動後も QA 係数を baseline.cardEffects 起点で再合成し [0.3, 3] にクランプする', () => {
    const engine = new RunEngine({
      seed: 'rd-tab-1',
      difficulty: 'easy',
      themeABMenu: 'always-external-qa',
    });
    startSprintWithHand(engine);
    const snap = engine.snapshot();
    const sprint = snap.sprint;
    expect(sprint).not.toBeNull();
    if (!sprint) return;
    const passiveMul = sprint.cardEffects.incidentRateMul;
    const handIndex = sprint.cardPiles.hand[0];
    expect(handIndex).toBeDefined();
    if (handIndex === undefined) return;
    const card = snap.deck[handIndex];
    expect(card).toBeDefined();
    if (!card) return;
    const def = getCard(card.defId);
    expect(def).toBeDefined();
    if (!def) return;

    const outcome = engine.playCard(handIndex);
    expect(outcome.ok).toBe(true);
    const after = engine.snapshot().sprint?.cardEffects.incidentRateMul;
    const expected = clampCardEffects(
      combineEffects(
        { ...sprint.cardEffects, incidentRateMul: passiveMul },
        scaleEffects(def.base, card.level),
      ),
    ).incidentRateMul;
    expect(after).toBe(expected);
    expect(after).toBeGreaterThanOrEqual(0.3);
    expect(after).toBeLessThanOrEqual(3);
  });
});
