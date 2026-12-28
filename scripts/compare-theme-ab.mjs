/**
 * テーマAB: always-pacedown vs always-external-qa vs neither の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-ab.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeAB/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-ab-baseline-${process.pid}`);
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
      const engineMod = await server.ssrLoadModule('/src/sim/run/engine.ts');
      const fingerprints = [];
      const difficulties = ['easy', 'normal'];
      const proto = engineMod.RunEngine.prototype;
      const originalSnapshot = proto.snapshot;
      for (const difficulty of difficulties) {
        for (const seed of seeds) {
          let lastBudget = 0;
          let lastRosterIds = [];
          let lastRosterNextId = 0;
          proto.snapshot = function patchedSnapshot() {
            const snap = originalSnapshot.call(this);
            lastBudget = snap.budget;
            lastRosterIds = snap.roster.members.map((member) => member.id);
            lastRosterNextId = snap.roster.nextId;
            return snap;
          };
          try {
            const log = mod.runOnce(seed, difficulty, 'skilledNoHire');
            fingerprints.push({
              seed: log.seed,
              difficulty: log.difficulty,
              status: log.status,
              winType: log.winType ?? null,
              loseReason: log.loseReason ?? null,
              quarterNumber: log.quarterNumber,
              sprintsPlayed: log.sprintsPlayed,
              totalDelivered: log.totalDelivered,
              diagnosis: log.diagnosis,
              budget: lastBudget,
              rosterIds: lastRosterIds,
              rosterNextId: lastRosterNextId,
              sprints: log.sprints.map((sprint) => ({
                quarter: sprint.quarter,
                index: sprint.index,
                delivered: sprint.delivered,
                grade: sprint.grade,
                ticks: sprint.ticks,
              })),
            });
          } finally {
            proto.snapshot = originalSnapshot;
          }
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
    `${title} leftBetter=${row.leftBetter} rightBetter=${row.rightBetter} tie=${row.tie} winLoss=${row.reasons.winLoss} quarterOrSurvival=${row.reasons.quarterOrSurvival} delivered=${row.reasons.delivered} close<=5=${row.reasons.deliveredClose} equal=${row.reasons.equal}`,
  );
}

function printSeedTable(runs, pairsAvB) {
  console.log('\nindependent seeds A(Z) / B(V) / neither');
  console.log(
    [
      'diff',
      'seed',
      'A',
      'AwinQ',
      'Aq',
      'As',
      'Ad',
      'Awhy',
      'Acnt',
      'B',
      'BwinQ',
      'Bq',
      'Bs',
      'Bd',
      'Bwhy',
      'Bcnt',
      'N',
      'NwinQ',
      'Nq',
      'Ns',
      'Nd',
      'Nwhy',
      'Ncnt',
      'AvsB',
      'why',
    ].join('\t'),
  );
  const byKey = new Map(runs.map((run) => [`${run.difficulty}:${run.seed}:${run.condition}`, run]));
  for (const pair of pairsAvB) {
    const a = byKey.get(`${pair.difficulty}:${pair.seed}:always-pacedown`);
    const b = byKey.get(`${pair.difficulty}:${pair.seed}:always-external-qa`);
    const n = byKey.get(`${pair.difficulty}:${pair.seed}:neither`);
    console.log(
      [
        pair.difficulty,
        pair.seed,
        a.outcome,
        a.winQuarter ?? '-',
        a.survivedQuarter,
        a.survivedSprints,
        a.totalDelivered,
        a.loseReason ?? '-',
        a.activationCount,
        b.outcome,
        b.winQuarter ?? '-',
        b.survivedQuarter,
        b.survivedSprints,
        b.totalDelivered,
        b.loseReason ?? '-',
        b.activationCount,
        n.outcome,
        n.winQuarter ?? '-',
        n.survivedQuarter,
        n.survivedSprints,
        n.totalDelivered,
        n.loseReason ?? '-',
        n.activationCount,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

const { server: previewServer, mod: previewMod } = await loadModule(
  ROOT,
  '/src/rd/themeAB/evaluate.ts',
);
const seeds = previewMod.THEME_AB_EVAL_SEEDS;
await previewServer.close();

try {
  console.log('gate1: collecting origin/main unmodified fingerprints (32 runs)');
  const baselineFingerprints = await collectBaseline(seeds);
  const { server, mod } = await loadModule(ROOT, '/src/rd/themeAB/evaluate.ts');
  try {
    const gate1 = mod.runThemeABGate1(baselineFingerprints);
    console.log(`gate1: neither == origin/main ${gate1.matched}/${gate1.total}`);

    const gate2 = mod.runThemeABGate2();
    console.log(
      `gate2: violations=${gate2.violations} pacedown=${gate2.pacedownViolations} qa=${gate2.qaViolations} qaMul=${gate2.qaMulViolations} qaClamp=${gate2.qaClampViolations} exclusive=${gate2.exclusiveViolations} rngRoster=${gate2.rngRosterViolations} runs=${gate2.checkedRuns} sprints=${gate2.checkedSprints}`,
    );

    const gate3 = mod.runThemeABGate3();
    console.log(`gate3: hand-calculated rd-tab-1..3 ${gate3.matched}/${gate3.total}`);
    for (const line of gate3.lines) {
      console.log(`  ${line.key} ${line.actual}`);
    }

    console.log(
      'eval: independent 16 seeds x Easy/Normal x always-pacedown/always-external-qa/neither (96 runs)',
    );
    const evaluated = mod.evaluateThemeAB();
    const summary = mod.summarizeThemeAB(
      evaluated.runs,
      evaluated.pairsAvB,
      evaluated.pairsAvNeither,
      evaluated.pairsBvNeither,
    );
    const report = {
      note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
      command: 'node scripts/compare-theme-ab.mjs',
      policy: 'skilledNoHire',
      baselineSha: BASELINE_SHA,
      knobs: {
        pacedownTaskCountMul: 0.85,
        pacedownCost: 0,
        qaCost: 12,
        qaBudgetRule: 'budget - 12 > 15 (budget > 27)',
        qaIncidentRateMul: 0.65,
        incidentRateClamp: [0.3, 3],
      },
      handSeeds: mod.THEME_AB_HAND_SEEDS,
      seeds: mod.THEME_AB_EVAL_SEEDS,
      difficulties: mod.THEME_AB_DIFFICULTIES,
      conditions: mod.THEME_AB_CONDITIONS,
      gates: {
        gate1: {
          neitherMatchesOriginMain: `${gate1.matched}/${gate1.total}`,
        },
        gate2: {
          violations: gate2.violations,
          pacedownViolations: gate2.pacedownViolations,
          qaViolations: gate2.qaViolations,
          qaMulViolations: gate2.qaMulViolations,
          qaClampViolations: gate2.qaClampViolations,
          exclusiveViolations: gate2.exclusiveViolations,
          rngRosterViolations: gate2.rngRosterViolations,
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
        '勝敗差 > 四半期・生存差（敗北はより長く生存、勝利同士はより早い勝利四半期） > 総出荷差。総出荷差の絶対値が 5 以下なら僅差。',
      summary,
      pairsAvB: evaluated.pairsAvB,
      pairsAvNeither: evaluated.pairsAvNeither,
      pairsBvNeither: evaluated.pairsBvNeither,
      runs: evaluated.runs,
    };
    await mkdir('src/rd/themeAB', { recursive: true });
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
        `wins A(always-pacedown)=${row.wins.alwaysPacedown}/${row.wins.n} B(always-external-qa)=${row.wins.alwaysExternalQa}/${row.wins.n} neither=${row.wins.neither}/${row.wins.n}`,
      );
      printPairSummary('A vs B', row.aVsB);
      printPairSummary('A vs neither', row.aVsNeither);
      printPairSummary('B vs neither', row.bVsNeither);
      console.log(`lose A ${JSON.stringify(row.loseReasons.alwaysPacedown)}`);
      console.log(`lose B ${JSON.stringify(row.loseReasons.alwaysExternalQa)}`);
      console.log(`lose neither ${JSON.stringify(row.loseReasons.neither)}`);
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
