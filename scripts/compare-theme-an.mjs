/**
 * テーマAN: junior-shadowing vs always-pacedown vs neither の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-an.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeAN/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-an-baseline-${process.pid}`);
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
  const excluded = row.afterDeliveredExclusion;
  console.log(
    `${title} leftBetter=${row.leftBetter} rightBetter=${row.rightBetter} tie=${row.tie} reasons=${JSON.stringify(row.reasons)} ③除外後 A/B/少ない側=${excluded.leftBetter}/${excluded.rightBetter}/${excluded.minority} P(両側>=4)=${row.pBothSidesAtLeast4}`,
  );
}

function printSeedTable(runs, pairsAvB) {
  console.log('\nindependent seeds A(junior-shadowing) / B(always-pacedown) / neither');
  console.log(
    [
      'diff',
      'seed',
      'A',
      'Awhy',
      'Aq',
      'As',
      'Ad',
      'Afront',
      'Aback',
      'B',
      'Bwhy',
      'Bq',
      'Bs',
      'Bd',
      'Bpacedown',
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
    const a = byKey.get(`${pair.difficulty}:${pair.seed}:junior-shadowing`);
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
        `${a.frontApplied}/${a.backApplied}/${a.pacedownSp}`,
        b.status,
        b.loseReason ?? b.winType ?? '-',
        b.quarterNumber,
        b.sprintsPlayed,
        b.totalDelivered,
        `${b.frontApplied}/${b.backApplied}/${b.pacedownSp}`,
        n.status,
        n.loseReason ?? n.winType ?? '-',
        n.quarterNumber,
        n.sprintsPlayed,
        n.totalDelivered,
        pair.winner,
        pair.reason,
      ].join('\t'),
    );
  }
}

const { server: previewServer, mod: previewMod } = await loadModule(
  ROOT,
  '/src/rd/themeAN/evaluate.ts',
);
const gate1Seeds = previewMod.THEME_AN_GATE1_SEEDS;
await previewServer.close();

try {
  console.log('gate1: collecting origin/main unmodified fingerprints (32 runs)');
  const baselineFingerprints = await collectBaseline(gate1Seeds);
  const { server, mod } = await loadModule(ROOT, '/src/rd/themeAN/evaluate.ts');
  try {
    const gate1 = mod.runThemeANGate1(baselineFingerprints);
    console.log(
      `gate1: neither == origin/main ${gate1.neitherMatched}/32; unset == origin/main ${gate1.unsetMatched}/32; combined ${gate1.matched}/${gate1.total} sprints=${gate1.sprintCount}`,
    );

    const gate2 = mod.runThemeANGate2();
    console.log(
      `gate2: violations=${gate2.violations} runs=${gate2.checkedRuns} sprints=${gate2.checkedSprints}`,
    );

    const gate3 = mod.runThemeANGate3();
    console.log(`gate3: hand-calculated rd-tan-1..3 ${gate3.matched}/${gate3.total}`);
    for (const line of gate3.lines) {
      console.log(`  ${line.key} ${line.actual}`);
    }

    console.log(
      'eval: independent 16 seeds x Easy/Normal x junior-shadowing/always-pacedown/neither (96 runs)',
    );
    const evaluated = mod.evaluateThemeAN();
    const summary = mod.summarizeThemeAN(
      evaluated.runs,
      evaluated.pairsAvB,
      evaluated.pairsAvNeither,
      evaluated.pairsBvNeither,
    );
    const report = {
      note: '本番マージ禁止の R&D 捨てプロトタイプ。採否判定はしない。',
      command: 'node scripts/compare-theme-an.mjs',
      policy: 'skilledNoHire',
      meta: 'fresh',
      baselineSha: BASELINE_SHA,
      knobs: {
        shadowCost: 0,
        trainee: 'lowest non-senior rank, then lowest implementation, then roster order',
        codingContributionExcluded: 1,
        codingSlotsDelta: -1,
        codingSlotsFloor: 1,
        frontSprints: 's1-s3',
        backSprints: 's4-s6',
        reviewHpCostMul: 0.87,
        pacedownCost: 0,
        pacedownTaskCountMul: 0.85,
        decideOn: 's1',
        quarterReset: 'startNextQuarter',
      },
      handSeeds: mod.THEME_AN_HAND_SEEDS,
      gate1Seeds: mod.THEME_AN_GATE1_SEEDS,
      seeds: mod.THEME_AN_EVAL_SEEDS,
      difficulties: mod.THEME_AN_DIFFICULTIES,
      conditions: mod.THEME_AN_CONDITIONS,
      gates: {
        gate1: {
          neitherMatchesOriginMain: `${gate1.neitherMatched}/32`,
          unsetMatchesOriginMain: `${gate1.unsetMatched}/32`,
          combined: `${gate1.matched}/${gate1.total}`,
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
      deliveredTiebreakRule:
        'totalDelivered タイブレーカーで決着したペアは差の大きさに関係なくすべて除外する。|差|<=5 の僅差定義は使わない。',
      pairRanking:
        '勝敗差 > 勝ちなら勝利 Q が小さい方 / 負けなら到達 Q が大きい方・sprintsPlayed が多い方 > 総出荷差。',
      summary,
      pairsAvB: evaluated.pairsAvB,
      pairsAvNeither: evaluated.pairsAvNeither,
      pairsBvNeither: evaluated.pairsBvNeither,
      runs: evaluated.runs,
    };
    await mkdir('src/rd/themeAN', { recursive: true });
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
        `wins A(junior-shadowing)=${row.wins.juniorShadowing}/${row.wins.n} B(always-pacedown)=${row.wins.alwaysPacedown}/${row.wins.n} neither=${row.wins.neither}/${row.wins.n}`,
      );
      printPairSummary('A vs B', row.aVsB);
      printPairSummary('A vs neither', row.aVsNeither);
      printPairSummary('B vs neither', row.bVsNeither);
      console.log(
        `③ 除外後 A / B / 少ない側: ${row.aVsB.afterDeliveredExclusion.leftBetter} / ${row.aVsB.afterDeliveredExclusion.rightBetter} / ${row.aVsB.afterDeliveredExclusion.minority}`,
      );
      console.log(`lose A ${JSON.stringify(row.loseReasons.juniorShadowing)}`);
      console.log(`lose B ${JSON.stringify(row.loseReasons.alwaysPacedown)}`);
      console.log(`lose neither ${JSON.stringify(row.loseReasons.neither)}`);
      console.log(`avg A ${JSON.stringify(row.averages.juniorShadowing)}`);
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
