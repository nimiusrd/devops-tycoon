import { describe, expect, it } from 'vitest';
import comparison from '../../docs/prototypes/RI-267-invest-comparison.json';
import {
  INVEST_BUILDS,
  INVEST_RULES,
  applyInvestInput as apply,
  createInvestGauntlet as create,
  investPreset,
  restoreInvestGauntlet as restore,
  runInvestPolicy as run,
  saveInvestGauntlet as save,
  shopCostOf,
  summarizeInvest,
  validateInvestImport,
  type InvestCondition,
  type InvestPolicy,
  type InvestState,
} from './bossGauntletInvest';

const start = (condition: InvestCondition = 'mixed') =>
  create(investPreset('guard'), 'RI-267:1', condition);

function firstBattle(state = start()): InvestState {
  while (state.phase === 'battle') {
    const reviewed = apply(state, 'interruptReview');
    state = reviewed === state ? apply(state, 'firefight') : reviewed;
    const next = apply(state, 'tick');
    if (next === state) break;
    state = next;
  }
  return state;
}

const containLater: InvestPolicy = { reserve: 'later', recovery: 'skip', contain: 'always' };
const neglect: InvestPolicy = { reserve: 'later', recovery: 'skip', contain: 'never' };

function summaryWon(condition: string, build: string, policy: InvestPolicy) {
  return comparison.summary.find(
    (row) =>
      row.condition === condition &&
      row.build === build &&
      JSON.stringify(row.policy) === JSON.stringify(policy),
  )!.won;
}

describe('RI-267 投資同額ビルドの危機連戦', () => {
  it('取得費を揃えた固定3ビルドだけを受け付ける', () => {
    expect(shopCostOf('rush')).toBe(45);
    expect(shopCostOf('guard')).toBe(45);
    expect(shopCostOf('response')).toBe(43);
    for (const build of INVEST_BUILDS) {
      const preset = investPreset(build);
      expect(validateInvestImport(JSON.parse(JSON.stringify(preset)))).toBe(true);
      expect(validateInvestImport({ ...preset, org: { ...preset.org, seniorHp: 100 } })).toBe(
        false,
      );
      expect(validateInvestImport({ ...preset, shopCost: 1 })).toBe(false);
      expect(preset.org.techDebt).toBe(22);
      expect(preset.budgetCents).toBe(6000);
    }
    expect(investPreset('rush').org.quality).toBe(63);
    expect(investPreset('guard').org.securityLevel).toBe(75.5);
    expect(investPreset('response').org.quality).toBe(73.5);
    expect(() => create({ build: 'speed' }, 'seed', 'mixed')).toThrow();
    expect(() => create(investPreset('rush'), '', 'mixed')).toThrow();
  });

  it('戦間で負債・消耗・予算を持ち越し、盤面と切り札以外をリセットする', () => {
    const first = firstBattle(apply(start('mixed'), 'reserve'));
    expect(first.phase).toBe('between');
    const next = apply(first, 'recover');
    expect(next.stage).toBe(1);
    expect(next.org.techDebt).toBe(first.org.techDebt);
    expect(next.org.seniorHp).toBe(Math.min(100, first.org.seniorHp + 20));
    expect(next.reserveUsed).toBe(true);
    expect(next.recoveryUsed).toBe(true);
    expect(next.tick).toBe(0);
    expect(next.sprint.focus).toBe(8);
    expect(apply(next, 'recover')).toBe(next);
    const skipped = apply(first, 'skip');
    expect(skipped.org).toEqual(first.org);
  });

  it('鎮火を見送る入力では負債が増え、監査条件の敗因になり得る', () => {
    const neglected = run(start('audit'), neglect);
    expect(neglected.org.techDebt).toBeGreaterThan(22);
    const contained = run(start('audit'), containLater);
    expect(contained.org.techDebt).toBe(22);
    expect(
      comparison.summary.find((row) => row.policy.contain === 'never')!.techDebt,
    ).toBeGreaterThan(22);
  });

  it('無効入力と決着後操作は状態を変えず、通常報酬も増えない', () => {
    const initial = start();
    expect(apply(initial, 'recover')).toBe(initial);
    const final = run(initial, containLater);
    expect(apply(final, 'tick')).toBe(final);
    expect(summarizeInvest(final)).toMatchObject({
      rewardEligible: false,
      metaReward: 0,
      dailyReward: 0,
    });
  });

  it('JSON保存再開が入力再実行と一致し、改変を拒否する', () => {
    const first = firstBattle();
    const recovered = apply(first, 'recover');
    for (const checkpoint of [start(), first, recovered, run(start(), containLater)]) {
      expect(restore(save(checkpoint))).toEqual(checkpoint);
    }
    const state = recovered;
    expect(restore(JSON.stringify({ ...state, ruleset: 'ri267-sim-v1' }))).toBeNull();
    expect(restore(JSON.stringify({ ...state, recoveryUsed: false }))).toBeNull();
    expect(restore(JSON.stringify({ ...state, rewardEligible: true }))).toBeNull();
  });

  it('比較記録の入力列から成果と費用を再現できる', () => {
    for (const build of INVEST_BUILDS) {
      const row = comparison.results.find(
        (entry) =>
          entry[0] === 'mixed' && entry[1] === 'RI-267:1' && entry[2] === build && entry[3] === 1,
      )!;
      let state = create(investPreset(build), 'RI-267:1', 'mixed');
      for (const input of String(row[11]).split(' ')) {
        const next = apply(state, input as Parameters<typeof apply>[1]);
        expect(next).not.toBe(state);
        state = next;
      }
      const summary = summarizeInvest(state);
      expect([
        summary.phase,
        summary.totalCostCents,
        summary.recoveryCostCents,
        summary.budgetCents,
        summary.reserveUsed,
        summary.recoveryUsed,
        summary.techDebt,
      ]).toEqual(row.slice(4, 11));
    }
  });

  it('単一ビルドが全危機条件で常に最善にならず、配分の優劣が反転する', () => {
    const firstSkip: InvestPolicy = { reserve: 'first', recovery: 'skip', contain: 'always' };
    const laterSkip: InvestPolicy = { reserve: 'later', recovery: 'skip', contain: 'always' };
    const laterHeal: InvestPolicy = { reserve: 'later', recovery: 'recover', contain: 'always' };

    expect(summaryWon('audit', 'rush', firstSkip)).toBeGreaterThan(
      summaryWon('audit', 'guard', firstSkip),
    );
    expect(summaryWon('audit', 'rush', firstSkip)).toBeGreaterThan(
      summaryWon('audit', 'response', firstSkip),
    );
    expect(summaryWon('ship', 'guard', laterSkip)).toBeGreaterThan(
      summaryWon('ship', 'rush', laterSkip),
    );
    expect(summaryWon('three', 'response', laterSkip)).toBeGreaterThan(
      summaryWon('three', 'rush', laterSkip),
    );

    expect(summaryWon('ship', 'rush', firstSkip)).toBeGreaterThan(
      summaryWon('ship', 'rush', laterSkip),
    );
    expect(summaryWon('audit', 'guard', laterHeal)).toBeGreaterThan(
      summaryWon('audit', 'guard', firstSkip),
    );
    expect(summaryWon('mixed', 'rush', firstSkip)).toBeGreaterThan(
      summaryWon('mixed', 'rush', laterHeal),
    );
  });

  it('係数の範囲外を拒否する', () => {
    expect(() =>
      create(investPreset('rush'), 'seed', 'mixed', { ...INVEST_RULES, maxTicks: 0 }),
    ).toThrow();
    expect(() => create(investPreset('rush'), 'seed', 'unknown' as InvestCondition)).toThrow();
  });
});
