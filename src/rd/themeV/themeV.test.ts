import { describe, expect, it } from 'vitest';
import { clampCardEffects, combineEffects, scaleEffects } from '../../sim/cards';
import { getCard } from '../../data/cards';
import { RunEngine } from '../../sim/run/engine';
import { advance } from '../../../tests/unit/helpers/runFlow';
import { THEME_V_QA_INCIDENT_RATE_MUL } from './runtime';

function startSprintWithHand(engine: RunEngine): void {
  engine.startRun();
  for (let i = 0; i < 400; i += 1) {
    const snap = engine.snapshot();
    if (snap.phase === 'sprint' && (snap.sprint?.cardPiles.hand.length ?? 0) > 0) return;
    if (!advance(engine)) break;
  }
  throw new Error('手札のあるスプリントへ到達できなかった');
}

describe('themeV external QA support prototype', () => {
  it('always-qa は予算条件を満たす初回スプリントで 12 を支払い、no-qa では払わない', () => {
    const control = new RunEngine({ seed: 'rd-tv-1', difficulty: 'easy', themeVQaMode: 'no-qa' });
    control.startRun();
    control.beginSetupSprint();
    expect(control.themeVInspect().purchaseCount).toBe(0);

    const bought = new RunEngine({
      seed: 'rd-tv-1',
      difficulty: 'easy',
      themeVQaMode: 'always-qa',
    });
    bought.startRun();
    bought.beginSetupSprint();
    const inspect = bought.themeVInspect();
    expect(inspect.rngConsumedByQa).toBe(false);
    expect(inspect.purchaseCount).toBe(1);
    expect(inspect.qaQuarter).toBe(1);
    expect(bought.snapshot().budget).toBe(control.snapshot().budget - 12);
    expect(bought.snapshot().roster.members.map((member) => member.id)).toEqual(
      control.snapshot().roster.members.map((member) => member.id),
    );
    expect(bought.snapshot().roster.nextId).toBe(control.snapshot().roster.nextId);
    expect(inspect.incidentRateMul).toBeCloseTo(
      (control.themeVInspect().incidentRateMul ?? 0) * THEME_V_QA_INCIDENT_RATE_MUL,
    );
  });

  it('既定 off では予算もロスターも係数も変えない', () => {
    const baseline = new RunEngine({ seed: 'rd-tv-1', difficulty: 'easy' });
    baseline.startRun();
    const budgetBefore = baseline.snapshot().budget;
    baseline.beginSetupSprint();
    expect(baseline.themeVInspect().purchaseCount).toBe(0);
    expect(baseline.themeVInspect().mode).toBe('off');
    expect(baseline.snapshot().budget).toBeLessThanOrEqual(budgetBefore);

    const noQa = new RunEngine({ seed: 'rd-tv-1', difficulty: 'easy', themeVQaMode: 'no-qa' });
    noQa.startRun();
    noQa.beginSetupSprint();
    expect(noQa.themeVInspect().purchaseCount).toBe(0);
    expect(noQa.snapshot().budget).toBe(baseline.snapshot().budget);
    expect(noQa.themeVInspect().incidentRateMul).toBe(baseline.themeVInspect().incidentRateMul);
  });

  it('カード発動後も QA 係数を baseline.cardEffects 起点で再合成し [0.3, 3] にクランプする', () => {
    const engine = new RunEngine({
      seed: 'rd-tv-1',
      difficulty: 'easy',
      themeVQaMode: 'always-qa',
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
