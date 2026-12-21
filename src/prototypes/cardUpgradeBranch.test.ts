import { describe, expect, it } from 'vitest';
import {
  applyCardUpgradeBranchInput as apply,
  cardUpgradeBranchComparison,
  cardUpgradeDescription,
  chooseCardUpgradeAction,
  combineCardUpgradeEffects,
  compareCardUpgradeBranches,
  composedEffects,
  createCardUpgradeBranchPrototype as create,
  splitCardUpgradeResults,
  normalizeLegacyCard,
  resolveCardProfile,
  summarizeCardUpgradeBranch,
  viewCardUpgradeBranch,
  CARD_UPGRADE_BRANCH_CARD,
  CARD_UPGRADE_BRANCH_RULE,
} from './cardUpgradeBranch';
import comparison from '../../docs/prototypes/card-upgrade-branch-comparison.json';

function run(strategy: 'none' | 'level' | 'cheap' | 'specialist', mix: 'routine' | 'complex') {
  let state = create(1, mix);
  while (state.phase !== 'done') state = apply(state, chooseCardUpgradeAction(state, strategy));
  return state;
}

describe('RI-182 カード強化の分岐', () => {
  it('休息の分岐選択が同じカードの説明・発動費用・効果へ一貫して入る', () => {
    const rest = create(1, 'routine');
    expect(create(1, 'routine')).toEqual(rest);
    const before = structuredClone(rest);
    expect(viewCardUpgradeBranch(rest)).toMatchObject({
      phase: 'rest',
      restChoices: ['cheap', 'specialist'],
      canChangeBranch: false,
      card: { defId: 'copilot', name: CARD_UPGRADE_BRANCH_CARD.name, level: 1, branch: null },
      playCost: 2,
    });
    expect(rest).toEqual(before);

    const cheap = apply(rest, { type: 'upgrade', path: 'cheap' });
    const specialist = apply(rest, { type: 'upgrade', path: 'specialist' });
    expect(viewCardUpgradeBranch(cheap)).toMatchObject({
      card: { level: 2, branch: 'cheap' },
      playCost: 1,
      effects: { routineThroughput: 3, complexThroughput: 1, opsBurden: 1 },
      description: cardUpgradeDescription(cheap.card),
    });
    expect(viewCardUpgradeBranch(specialist)).toMatchObject({
      card: { level: 2, branch: 'specialist' },
      playCost: 2,
      effects: { routineThroughput: 1, complexThroughput: 3, opsBurden: 3 },
      description: cardUpgradeDescription(specialist.card),
    });
    expect(cardUpgradeDescription(cheap.card)).not.toEqual(cardUpgradeDescription(specialist.card));
    expect(resolveCardProfile(cheap.card).playCost).toBe(viewCardUpgradeBranch(cheap).playCost);
    expect(resolveCardProfile(specialist.card).effects).toEqual(
      viewCardUpgradeBranch(specialist).effects,
    );
  });

  it('既存level強化は分岐と別で、効果を一律に伸ばし発動費用を下げる', () => {
    const linear = apply(create(1, 'routine'), { type: 'upgrade', path: 'level' });
    const cheap = apply(create(1, 'routine'), { type: 'upgrade', path: 'cheap' });
    const specialist = apply(create(1, 'routine'), { type: 'upgrade', path: 'specialist' });
    expect(viewCardUpgradeBranch(linear)).toMatchObject({
      card: { level: 2, branch: null },
      playCost: 1,
      effects: { routineThroughput: 3, complexThroughput: 2, opsBurden: 2 },
    });
    expect(resolveCardProfile(linear.card).path).toBe('level');
    expect(resolveCardProfile(cheap.card).effects.complexThroughput).toBe(1);
    expect(resolveCardProfile(specialist.card).playCost).toBe(2);
    expect(CARD_UPGRADE_BRANCH_RULE.canChangeBranch).toBe(false);
  });

  it('分岐の再選択、休息前の進行、二重発動は無消費で拒否する', () => {
    const rest = create(1, 'complex');
    expect(apply(rest, { type: 'begin' })).toBe(rest);
    expect(apply(rest, { type: 'play' })).toBe(rest);
    expect(apply(rest, { type: 'tick' })).toBe(rest);
    const chosen = apply(rest, { type: 'upgrade', path: 'cheap' });
    expect(apply(chosen, { type: 'upgrade', path: 'specialist' })).toBe(chosen);
    expect(apply(chosen, { type: 'skip' })).toBe(chosen);
    const sprint = apply(chosen, { type: 'begin' });
    expect(apply(sprint, { type: 'upgrade', path: 'specialist' })).toBe(sprint);
    const played = apply(sprint, { type: 'play' });
    expect(played.focusSpent).toBe(1);
    expect(apply(played, { type: 'play' })).toBe(played);
    const poor = { ...sprint, focus: 0 };
    expect(apply(poor, { type: 'play' })).toBe(poor);
  });

  it('選んだ分岐は発動後の効果合成とチーム別baselineへ残る', () => {
    const cheap = run('cheap', 'routine');
    const specialist = run('specialist', 'complex');
    expect(composedEffects(cheap)).toEqual({
      routineThroughput: 3,
      complexThroughput: 1,
      opsBurden: 1,
    });
    expect(composedEffects(specialist)).toEqual({
      routineThroughput: 1,
      complexThroughput: 3,
      opsBurden: 3,
    });
    expect(
      combineCardUpgradeEffects(
        { routineThroughput: 1, complexThroughput: 1, opsBurden: 0 },
        resolveCardProfile(cheap.card).effects,
      ),
    ).toEqual(composedEffects(cheap));
    expect(cheap.card.baselineAppliedByTeam).toEqual({ 'product-t0': 2 });
    expect(cheap.card.baselineBranchByTeam).toEqual({ 'product-t0': 'cheap' });
    expect(specialist.card.baselineAppliedByTeam).toEqual({ 'product-t0': 2 });
    expect(specialist.card.baselineBranchByTeam).toEqual({ 'product-t0': 'specialist' });
    expect(cheap.opsBurden).toBe(1);
    expect(specialist.opsBurden).toBe(3);
  });

  it('分岐の無い旧カードは既存level強化として扱い、分岐を後から足さない', () => {
    const legacy = normalizeLegacyCard({ defId: 'copilot', level: 2 });
    expect(legacy.branch).toBeNull();
    expect(resolveCardProfile(legacy)).toMatchObject({
      path: 'level',
      playCost: 1,
      effects: { routineThroughput: 3, complexThroughput: 2, opsBurden: 2 },
    });
    const started = create(1, 'routine', legacy);
    expect(viewCardUpgradeBranch(started).card.branch).toBeNull();
    expect(apply(started, { type: 'upgrade', path: 'cheap' })).toBe(started);
    const skipped = apply(apply(started, { type: 'skip' }), { type: 'begin' });
    const played = apply(skipped, { type: 'play' });
    expect(played.card.branch).toBeNull();
    expect(played.focusSpent).toBe(1);
    expect(played.card.baselineBranchByTeam).toEqual({ 'product-t0': null });
  });

  it('同じ出荷基準で仕事構成が変わると分岐の優劣が入れ替わる', () => {
    const report = cardUpgradeBranchComparison();
    expect(report).toEqual(comparison);
    expect(compareCardUpgradeBranches()).toEqual(comparison.results);
    const cell = (seed: number, mix: string, strategy: string) =>
      report.results.find(
        (row) => row.seed === seed && row.mix === mix && row.strategy === strategy,
      )!.result;
    for (const seed of [1, 2, 3]) {
      expect(cell(seed, 'routine', 'cheap').shipped).toBeGreaterThan(
        cell(seed, 'routine', 'specialist').shipped,
      );
      expect(cell(seed, 'complex', 'specialist').shipped).toBeGreaterThan(
        cell(seed, 'complex', 'cheap').shipped,
      );
      expect(cell(seed, 'routine', 'cheap').shipped).toBeGreaterThanOrEqual(
        cell(seed, 'routine', 'none').shipped,
      );
      expect(cell(seed, 'complex', 'cheap').complexCleared).toBeLessThan(
        cell(seed, 'complex', 'level').complexCleared,
      );
      expect(cell(seed, 'routine', 'specialist').routineCleared).toBeLessThan(
        cell(seed, 'routine', 'cheap').routineCleared,
      );
      for (const strategy of ['none', 'level', 'cheap', 'specialist'] as const) {
        expect(cell(seed, 'routine', strategy)).toEqual(
          expect.objectContaining({
            shipped: expect.any(Number),
            targetShipped: expect.any(Number),
            focusSpent: expect.any(Number),
            opsBurden: expect.any(Number),
          }),
        );
        expect(cell(seed, 'complex', strategy)).toEqual(
          expect.objectContaining({
            shipped: expect.any(Number),
            targetShipped: expect.any(Number),
            focusSpent: expect.any(Number),
            opsBurden: expect.any(Number),
          }),
        );
      }
    }
    expect(report.split.cheapBeatsSpecialist).toEqual([
      { seed: 1, mix: 'routine' },
      { seed: 2, mix: 'routine' },
      { seed: 3, mix: 'routine' },
    ]);
    expect(report.split.specialistBeatsCheap).toEqual([
      { seed: 1, mix: 'complex' },
      { seed: 2, mix: 'complex' },
      { seed: 3, mix: 'complex' },
    ]);
    expect(report.conditions).toMatchObject({
      seeds: [1, 2, 3],
      restChoices: ['cheap', 'specialist'],
      canChangeBranch: false,
      humanPlaytest: false,
      samePrimaryMetric: 'shipped',
      metrics: ['shipped', 'targetShipped', 'focusSpent', 'opsBurden'],
    });
  });

  it('既定以外のseedでも入力結果に含まれるseedを順に集計する', () => {
    const onlyFour = splitCardUpgradeResults(compareCardUpgradeBranches([4]));
    expect(onlyFour.winnerBySeedMix).toEqual([
      { seed: 4, mix: 'routine', winner: 'cheap' },
      { seed: 4, mix: 'complex', winner: 'specialist' },
    ]);
    expect(onlyFour.cheapBeatsSpecialist).toEqual([{ seed: 4, mix: 'routine' }]);
    expect(onlyFour.specialistBeatsCheap).toEqual([{ seed: 4, mix: 'complex' }]);

    const extended = splitCardUpgradeResults(compareCardUpgradeBranches([1, 2, 3, 4]));
    expect(extended.winnerBySeedMix.map((row) => row.seed)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(extended.cheapBeatsSpecialist).toEqual([
      { seed: 1, mix: 'routine' },
      { seed: 2, mix: 'routine' },
      { seed: 3, mix: 'routine' },
      { seed: 4, mix: 'routine' },
    ]);
    expect(extended.specialistBeatsCheap).toEqual([
      { seed: 1, mix: 'complex' },
      { seed: 2, mix: 'complex' },
      { seed: 3, mix: 'complex' },
      { seed: 4, mix: 'complex' },
    ]);
  });

  it('全入力の再生と毎入力JSON保存再開が一致し、元状態を変えない', () => {
    for (const row of compareCardUpgradeBranches()) {
      let live = row.initial;
      let saved = structuredClone(live);
      for (const input of row.inputs) {
        const previous = live;
        const before = structuredClone(live);
        expect(chooseCardUpgradeAction(previous, row.strategy)).toEqual(input);
        live = apply(live, input);
        saved = apply(JSON.parse(JSON.stringify(saved)), input);
        expect(previous).toEqual(before);
        expect(saved).toEqual(live);
      }
      expect(summarizeCardUpgradeBranch(live)).toEqual(row.result);
    }
  });
});
