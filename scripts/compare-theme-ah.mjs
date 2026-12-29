/**
 * テーマAH: always-emergency-leave vs always-pacedown vs neither の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-ah.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeAH/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-ah-baseline-${process.pid}`);
const BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

function run(command, args, cwd = ROOT) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (${result.status})\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

async function loadModule(root, path) {
  const server = await createServer({
    root,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  try {
    const mod = await server.ssrLoadModule(path);
    return { server, mod };
  } catch (error) {
    await server.close();
    throw error;
  }
}

async function collectBaseline(seeds) {
  if (existsSync(BASELINE_DIR)) {
    run('git', ['worktree', 'remove', '--force', BASELINE_DIR]);
  }
  run('git', ['cat-file', '-e', `${BASELINE_SHA}^{commit}`]);
  run('git', ['worktree', 'add', '--detach', BASELINE_DIR, BASELINE_SHA]);
  await symlink(join(ROOT, 'node_modules'), join(BASELINE_DIR, 'node_modules'));
  try {
    const { server, mod } = await loadModule(BASELINE_DIR, '/tests/playtest/harness.ts');
    try {
      const fingerprints = [];
      const difficulties = ['easy', 'normal'];
      for (const difficulty of difficulties) {
        for (const seed of seeds) {
          const log = mod.runOnce(seed, difficulty, 'skilledNoHire', 'fresh');
          fingerprints.push({
            seed: log.seed,
            difficulty: log.difficulty,
            status: log.status,
            winType: log.winType ?? null,
            loseReason: log.loseReason ?? null,
            quarterNumber: log.quarterNumber,
            sprintsPlayed: log.sprintsPlayed,
            totalDelivered: log.totalDelivered,
            sprints: log.sprints.map((sprint) => ({
              quarter: sprint.quarter,
              index: sprint.index,
              delivered: sprint.delivered,
              seniorHpAfter: sprint.seniorHpAfter,
              budgetAfter: sprint.budgetAfter,
              incidents: sprint.incidents,
            })),
          });
        }
      }
      return fingerprints;
    } finally {
      await server.close();
    }
  } finally {
    run('git', ['worktree', 'remove', '--force', BASELINE_DIR]);
  }
}

function printPairSummary(title, row) {
  console.log(
    `${title} leftBetter=${row.leftBetter} rightBetter=${row.rightBetter} tie=${row.tie} reasons=${JSON.stringify(row.reasons)} close<=5=${row.deliveredClose}`,
  );
}

function printSeedTable(runs, pairsAvB) {
  console.log('\nindependent seeds A(always-emergency-leave) / B(always-pacedown) / neither');
  console.log(
    [
      'diff',
      'seed',
      'A',
      'Awhy',
      'Aq',
      'As',
      'Ad',
      'Aleave',
      'B',
      'Bwhy',
      'Bq',
      'Bs',
      'Bd',
      'BpdQ',
      'BpdSp',
      'N',
      'Nwhy',
      'Nq',
      'Ns',
      'Nd',
      'AvsB',
      'why',
    ].join('\t'),
  );
  const byKey = new Map(runs.map((run) => [`${run.difficulty}:${run.seed}:${run.condition}`, run]));
  for (const pair of pairsAvB) {
    const a = byKey.get(`${pair.difficulty}:${pair.seed}:always-emergency-leave`);
    const b = byKey.get(`${pair.difficulty}:${pair.seed}:always-pacedown`);
    const n = byKey.get(`${pair.difficulty}:${pair.seed}:neither`);
    console.log(
      [
        pair.difficulty,
        pair.seed,
        a.status,
        a.loseReason ?? a.winType ?? '-',
        a.quarterNumber,
        a.sprintsPlayed,
        a.totalDelivered,
        a.leaveCount,
        b.status,
        b.loseReason ?? b.winType ?? '-',
        b.quarterNumber,
        b.sprintsPlayed,
        b.totalDelivered,
        b.pacedownQuarterCount,
        b.pacedownActiveSprintCount,
        n.status,
        n.loseReason ?? n.winType ?? '-',
        n.quarterNumber,
        n.sprintsPlayed,
        n.totalDelivered,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

const { server: previewServer, mod: previewMod } = await loadModule(
  ROOT,
  '/src/rd/themeAH/evaluate.ts',
);
const gate1Seeds = previewMod.THEME_AH_GATE1_SEEDS;
await previewServer.close();

try {
  console.log('gate1: collecting origin/main unmodified fingerprints (32 runs)');
  const baselineFingerprints = await collectBaseline(gate1Seeds);
  const { server, mod } = await loadModule(ROOT, '/src/rd/themeAH/evaluate.ts');
  try {
    const gate1 = mod.runThemeAHGate1(baselineFingerprints);
    console.log(
      `gate1: neither == origin/main ${gate1.matched}/${gate1.total} sprints=${gate1.sprintCount}`,
    );

    const gate2 = mod.runThemeAHGate2();
    console.log(
      `gate2: violations=${gate2.violations} runs=${gate2.checkedRuns} sprints=${gate2.checkedSprints}`,
    );

    const gate3 = mod.runThemeAHGate3();
    console.log(`gate3: hand-calculated rd-tah-1..3 ${gate3.matched}/${gate3.total}`);
    for (const line of gate3.lines) {
      console.log(`  ${line.key} ${line.actual}`);
    }

    console.log(
      'eval: independent 16 seeds x Easy/Normal x always-emergency-leave/always-pacedown/neither (96 runs)',
    );
    const evaluated = mod.evaluateThemeAH();
    const summary = mod.summarizeThemeAH(
      evaluated.runs,
      evaluated.pairsAvB,
      evaluated.pairsAvNeither,
      evaluated.pairsBvNeither,
    );
    const report = {
      note: '本番マージ禁止の R&D 捨てプロトタイプ。採否判定はしない。',
      command: 'node scripts/compare-theme-ah.mjs',
      policy: 'skilledNoHire',
      meta: 'fresh',
      baselineSha: BASELINE_SHA,
      knobs: {
        leaveHpThreshold: 65,
        leaveCost: 12,
        leaveBudgetMinExclusive: 27,
        leaveHpRecover: 25,
        leaveHpCap: 100,
        leaveOncePerQuarter: true,
        pacedownTaskCountMul: 0.85,
        pacedownCost: 0,
        pacedownDecideOn: 's1',
        quarterReset: 'startNextQuarter',
      },
      handSeeds: mod.THEME_AH_HAND_SEEDS,
      gate1Seeds: mod.THEME_AH_GATE1_SEEDS,
      seeds: mod.THEME_AH_EVAL_SEEDS,
      difficulties: mod.THEME_AH_DIFFICULTIES,
      conditions: mod.THEME_AH_CONDITIONS,
      gates: {
        gate1: {
          neitherMatchesOriginMain: `${gate1.matched}/${gate1.total}`,
          sprintCount: gate1.sprintCount,
        },
        gate2: {
          violations: gate2.violations,
          checkedRuns: gate2.checkedRuns,
          checkedSprints: gate2.checkedSprints,
        },
        gate3: {
          handCalculatedSeeds: `${gate3.matched}/${gate3.total}`,
          lines: gate3.lines,
        },
      },
      closeDeliveredThreshold: 5,
      pairRanking:
        '勝敗差 > 勝ちなら勝利 Q が小さい方 / 負けなら到達 Q が大きい方・sprintsPlayed が多い方 > 総出荷差。総出荷差の絶対値が 5 以下なら僅差。',
      summary,
      pairsAvB: evaluated.pairsAvB,
      pairsAvNeither: evaluated.pairsAvNeither,
      pairsBvNeither: evaluated.pairsBvNeither,
      runs: evaluated.runs,
    };
    await mkdir('src/rd/themeAH', { recursive: true });
    await writeFile(
      RESULT_PATH,
      await format(JSON.stringify(report), {
        ...(await resolveConfig(RESULT_PATH)),
        parser: 'json',
      }),
    );
    for (const difficulty of ['easy', 'normal']) {
      const row = summary[difficulty];
      console.log(`\n=== ${difficulty} ===`);
      console.log(
        `wins A(always-emergency-leave)=${row.wins.alwaysEmergencyLeave}/${row.wins.n} B(always-pacedown)=${row.wins.alwaysPacedown}/${row.wins.n} neither=${row.wins.neither}/${row.wins.n}`,
      );
      printPairSummary('A vs B', row.aVsB);
      printPairSummary('A vs neither', row.aVsNeither);
      printPairSummary('B vs neither', row.bVsNeither);
      console.log(`lose A ${JSON.stringify(row.loseReasons.alwaysEmergencyLeave)}`);
      console.log(`lose B ${JSON.stringify(row.loseReasons.alwaysPacedown)}`);
      console.log(`lose neither ${JSON.stringify(row.loseReasons.neither)}`);
      console.log(`avg A ${JSON.stringify(row.averages.alwaysEmergencyLeave)}`);
      console.log(`avg B ${JSON.stringify(row.averages.alwaysPacedown)}`);
      console.log(`avg neither ${JSON.stringify(row.averages.neither)}`);
      console.log(`activation ${JSON.stringify(row.activationTotals)}`);
    }
    printSeedTable(evaluated.runs, evaluated.pairsAvB);
    console.log(`wrote ${RESULT_PATH}`);
  } finally {
    await server.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(BASELINE_DIR, { recursive: true, force: true }).catch(() => {});
}
