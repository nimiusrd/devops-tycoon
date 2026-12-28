/**
 * テーマX: always-qa vs always-oncall vs neither の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-x.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeX/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-x-baseline-${process.pid}`);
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

function printPairTable(title, pairs) {
  console.log(`\n${title}`);
  const header = [
    'diff',
    'seed',
    'L',
    'R',
    'Lq',
    'Rq',
    'Ls',
    'Rs',
    'Ld',
    'Rd',
    'Lwhy',
    'Rwhy',
    'Lcnt',
    'Rcnt',
    'pair',
    'why',
  ];
  console.log(header.join('\t'));
  for (const pair of pairs) {
    const left = pair.left;
    const right = pair.right;
    console.log(
      [
        pair.difficulty,
        pair.seed,
        left.outcome,
        right.outcome,
        left.winQuarter ?? left.survivedQuarter,
        right.winQuarter ?? right.survivedQuarter,
        left.survivedSprints,
        right.survivedSprints,
        left.totalDelivered,
        right.totalDelivered,
        left.loseReason ?? '-',
        right.loseReason ?? '-',
        left.contractCount,
        right.contractCount,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

function printSeedTable(runs, pairsVvU) {
  console.log('\nindependent seeds V / U / neither');
  console.log(
    [
      'diff',
      'seed',
      'V',
      'VwinQ',
      'Vq',
      'Vs',
      'Vd',
      'Vwhy',
      'Vcnt',
      'U',
      'UwinQ',
      'Uq',
      'Us',
      'Ud',
      'Uwhy',
      'Ucnt',
      'N',
      'NwinQ',
      'Nq',
      'Ns',
      'Nd',
      'Nwhy',
      'Ncnt',
      'VvsU',
      'why',
    ].join('\t'),
  );
  const byKey = new Map(runs.map((run) => [`${run.difficulty}:${run.seed}:${run.condition}`, run]));
  for (const pair of pairsVvU) {
    const v = byKey.get(`${pair.difficulty}:${pair.seed}:always-qa`);
    const u = byKey.get(`${pair.difficulty}:${pair.seed}:always-oncall`);
    const n = byKey.get(`${pair.difficulty}:${pair.seed}:neither`);
    console.log(
      [
        pair.difficulty,
        pair.seed,
        v.outcome,
        v.winQuarter ?? '-',
        v.survivedQuarter,
        v.survivedSprints,
        v.totalDelivered,
        v.loseReason ?? '-',
        v.contractCount,
        u.outcome,
        u.winQuarter ?? '-',
        u.survivedQuarter,
        u.survivedSprints,
        u.totalDelivered,
        u.loseReason ?? '-',
        u.contractCount,
        n.outcome,
        n.winQuarter ?? '-',
        n.survivedQuarter,
        n.survivedSprints,
        n.totalDelivered,
        n.loseReason ?? '-',
        n.contractCount,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

const { server: previewServer, mod: previewMod } = await loadModule(
  ROOT,
  '/src/rd/themeX/evaluate.ts',
);
const seeds = previewMod.THEME_X_EVAL_SEEDS;
await previewServer.close();

try {
  console.log('gate1: collecting origin/main unmodified fingerprints (32 runs)');
  const baselineFingerprints = await collectBaseline(seeds);
  const { server, mod } = await loadModule(ROOT, '/src/rd/themeX/evaluate.ts');
  try {
    const gate1 = mod.runThemeXGate1(baselineFingerprints);
    console.log(`gate1: neither == origin/main ${gate1.matched}/${gate1.total}`);

    const gate2 = mod.runThemeXGate2();
    console.log(
      `gate2: qaViolations=${gate2.qaViolations} oncallViolations=${gate2.oncallViolations} qaMulViolations=${gate2.qaMulViolations} autoContainHpViolations=${gate2.autoContainHpViolations} rngConsumed=${gate2.rngConsumed} exclusiveViolations=${gate2.exclusiveViolations}`,
    );

    const gate3 = mod.runThemeXGate3();
    console.log(`gate3: hand-calculated rd-tx-1..3 ${gate3.matched}/${gate3.total}`);
    for (const line of gate3.lines) {
      console.log(`  ${line.key} ${line.actual}`);
    }

    console.log(
      'eval: independent 16 seeds x Easy/Normal x always-qa/always-oncall/neither (96 runs)',
    );
    const evaluated = mod.evaluateThemeX();
    const summary = mod.summarizeThemeX(
      evaluated.runs,
      evaluated.pairsVvU,
      evaluated.pairsVvNeither,
      evaluated.pairsUvNeither,
    );
    const report = {
      note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
      command: 'node scripts/compare-theme-x.mjs',
      policy: 'skilledNoHire',
      baselineSha: BASELINE_SHA,
      handSeeds: mod.THEME_X_HAND_SEEDS,
      seeds: mod.THEME_X_EVAL_SEEDS,
      difficulties: mod.THEME_X_DIFFICULTIES,
      conditions: mod.THEME_X_CONDITIONS,
      gates: {
        gate1: {
          neitherMatchesOriginMain: `${gate1.matched}/${gate1.total}`,
        },
        gate2: {
          qaViolations: gate2.qaViolations,
          oncallViolations: gate2.oncallViolations,
          qaMulViolations: gate2.qaMulViolations,
          autoContainHpViolations: gate2.autoContainHpViolations,
          rngConsumed: gate2.rngConsumed,
          exclusiveViolations: gate2.exclusiveViolations,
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
      pairsVvU: evaluated.pairsVvU,
      pairsVvNeither: evaluated.pairsVvNeither,
      pairsUvNeither: evaluated.pairsUvNeither,
      runs: evaluated.runs,
    };
    await mkdir('src/rd/themeX', { recursive: true });
    await writeFile(
      RESULT_PATH,
      await format(JSON.stringify(report), {
        ...(await resolveConfig(RESULT_PATH)),
        parser: 'json',
      }),
    );
    console.log(JSON.stringify(summary, null, 2));
    printSeedTable(evaluated.runs, evaluated.pairsVvU);
    printPairTable('V vs U', evaluated.pairsVvU);
    printPairTable('V vs neither', evaluated.pairsVvNeither);
    printPairTable('U vs neither', evaluated.pairsUvNeither);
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
