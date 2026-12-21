import { writeFile } from 'node:fs/promises';
import { format, resolveConfig } from 'prettier';
import { createServer } from 'vite';

const server = await createServer({
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true },
});
try {
  const {
    INVEST_BUILDS,
    INVEST_CONDITIONS,
    INVEST_ORDERS,
    INVEST_RULES,
    INVEST_RULESET,
    investPreset,
    createInvestGauntlet,
    runInvestPolicy,
    summarizeInvest,
  } = await server.ssrLoadModule('/src/prototypes/bossGauntletInvest.ts');
  const policies = [
    { reserve: 'first', recovery: 'skip', contain: 'always' },
    { reserve: 'later', recovery: 'skip', contain: 'always' },
    { reserve: 'first', recovery: 'recover', contain: 'always' },
    { reserve: 'later', recovery: 'recover', contain: 'always' },
    { reserve: 'later', recovery: 'skip', contain: 'never' },
  ];
  const seeds = Array.from({ length: 8 }, (_, i) => `RI-267:${i + 1}`);
  const results = [];
  for (const condition of INVEST_CONDITIONS)
    for (const seed of seeds)
      for (const build of INVEST_BUILDS)
        for (const policy of policies) {
          const state = runInvestPolicy(
            createInvestGauntlet(investPreset(build), seed, condition, INVEST_RULES),
            policy,
          );
          const summary = summarizeInvest(state);
          results.push({
            condition,
            seed,
            build,
            policy,
            inputs: state.inputs,
            ...summary,
          });
        }
  const mean = (values) =>
    Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3));
  const summary = INVEST_CONDITIONS.flatMap((condition) =>
    INVEST_BUILDS.flatMap((build) =>
      policies.map((policy) => {
        const rows = results.filter(
          (row) =>
            row.condition === condition &&
            row.build === build &&
            JSON.stringify(row.policy) === JSON.stringify(policy),
        );
        const lastReasons = {};
        for (const row of rows.filter((entry) => entry.phase !== 'won')) {
          const reason = row.battles.at(-1)?.reason ?? 'unknown';
          lastReasons[reason] = (lastReasons[reason] ?? 0) + 1;
        }
        return {
          condition,
          build,
          policy,
          won: rows.filter((row) => row.phase === 'won').length,
          totalCostCents: mean(rows.map((row) => row.totalCostCents)),
          techDebt: mean(rows.map((row) => row.techDebt)),
          lastReasons,
        };
      }),
    ),
  );
  const destination = 'docs/prototypes/RI-267-invest-comparison.json';
  const artifact = {
    ruleset: INVEST_RULESET,
    generatedBy: 'node scripts/ri267-invest-evaluation.mjs',
    note: 'Fixed policy simulation only. Human play and adaptive behavior are not evaluated.',
    rules: INVEST_RULES,
    presets: INVEST_BUILDS.map((build) => investPreset(build)),
    orders: INVEST_ORDERS,
    seeds,
    policies,
    policy:
      'At tick 0 use reserve on the first or a later battle; urgent firefight and interrupt review only when contain=always; tick. Recover or skip once after the first victory.',
    summary,
    resultColumns: [
      'condition',
      'seed',
      'build',
      'policyIndex',
      'phase',
      'totalCostCents',
      'recoveryCostCents',
      'budgetCents',
      'reserveUsed',
      'recoveryUsed',
      'techDebt',
      'inputs',
      'battles',
    ],
    battleColumns: [
      'boss',
      'cleared',
      'reason',
      'ticks',
      'delivered',
      'done',
      'rework',
      'incidents',
      'spread',
      'costCents',
      'before',
      'after',
    ],
    orgColumns: Object.keys(investPreset('rush').org),
    results: results.map((row) => [
      row.condition,
      row.seed,
      row.build,
      policies.findIndex((policy) => JSON.stringify(policy) === JSON.stringify(row.policy)),
      row.phase,
      row.totalCostCents,
      row.recoveryCostCents,
      row.budgetCents,
      row.reserveUsed,
      row.recoveryUsed,
      row.techDebt,
      row.inputs.join(' '),
      row.battles.map((battle) => [
        battle.boss,
        battle.cleared,
        battle.reason,
        battle.ticks,
        battle.delivered,
        battle.done,
        battle.rework,
        battle.incidents,
        battle.spread,
        battle.costCents,
        Object.values(battle.before),
        Object.values(battle.after),
      ]),
    ]),
  };
  await writeFile(
    destination,
    await format(JSON.stringify(artifact), {
      ...(await resolveConfig(destination)),
      filepath: destination,
    }),
  );
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await server.close();
}
