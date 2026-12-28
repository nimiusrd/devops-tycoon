/**
 * テーマY: always-temp-reviewer vs always-external-qa vs neither の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-y.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeY/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-y-baseline-${process.pid}`);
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

function printSeedTable(runs, pairsTvV) {
  console.log('\nindependent seeds T / V / neither');
  console.log(
    [
      'diff',
      'seed',
      'T',
      'TwinQ',
      'Tq',
      'Ts',
      'Td',
      'Twhy',
      'Tcnt',
      'V',
      'VwinQ',
      'Vq',
      'Vs',
      'Vd',
      'Vwhy',
      'Vcnt',
      'N',
      'NwinQ',
      'Nq',
      'Ns',
      'Nd',
      'Nwhy',
      'Ncnt',
      'TvsV',
      'why',
    ].join('\t'),
  );
  const byKey = new Map(runs.map((run) => [`${run.difficulty}:${run.seed}:${run.condition}`, run]));
  for (const pair of pairsTvV) {
    const t = byKey.get(`${pair.difficulty}:${pair.seed}:always-temp-reviewer`);
    const v = byKey.get(`${pair.difficulty}:${pair.seed}:always-external-qa`);
    const n = byKey.get(`${pair.difficulty}:${pair.seed}:neither`);
    console.log(
      [
        pair.difficulty,
        pair.seed,
        t.outcome,
        t.winQuarter ?? '-',
        t.survivedQuarter,
        t.survivedSprints,
        t.totalDelivered,
        t.loseReason ?? '-',
        t.contractCount,
        v.outcome,
        v.winQuarter ?? '-',
        v.survivedQuarter,
        v.survivedSprints,
        v.totalDelivered,
        v.loseReason ?? '-',
        v.contractCount,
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
  '/src/rd/themeY/evaluate.ts',
);
const seeds = previewMod.THEME_Y_EVAL_SEEDS;
await previewServer.close();

try {
  console.log('gate1: collecting origin/main unmodified fingerprints (32 runs)');
  const baselineFingerprints = await collectBaseline(seeds);
  const { server, mod } = await loadModule(ROOT, '/src/rd/themeY/evaluate.ts');
  try {
    const gate1 = mod.runThemeYGate1(baselineFingerprints);
    console.log(`gate1: neither == origin/main ${gate1.matched}/${gate1.total}`);

    const gate2 = mod.runThemeYGate2();
    console.log(
      `gate2: rosterLeak=${gate2.rosterLeak} rngConsumed=${gate2.rngConsumed} tempViolations=${gate2.tempViolations} qaViolations=${gate2.qaViolations} qaMulViolations=${gate2.qaMulViolations} exclusiveViolations=${gate2.exclusiveViolations}`,
    );

    const gate3 = mod.runThemeYGate3();
    console.log(`gate3: hand-calculated rd-ty-1..3 ${gate3.matched}/${gate3.total}`);
    for (const line of gate3.lines) {
      console.log(`  ${line.key} ${line.actual}`);
    }

    console.log(
      'eval: independent 16 seeds x Easy/Normal x always-temp-reviewer/always-external-qa/neither (96 runs)',
    );
    const evaluated = mod.evaluateThemeY();
    const summary = mod.summarizeThemeY(
      evaluated.runs,
      evaluated.pairsTvV,
      evaluated.pairsTvNeither,
      evaluated.pairsVvNeither,
    );
    const report = {
      note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
      command: 'node scripts/compare-theme-y.mjs',
      policy: 'skilledNoHire',
      baselineSha: BASELINE_SHA,
      handSeeds: mod.THEME_Y_HAND_SEEDS,
      seeds: mod.THEME_Y_EVAL_SEEDS,
      difficulties: mod.THEME_Y_DIFFICULTIES,
      conditions: mod.THEME_Y_CONDITIONS,
      gates: {
        gate1: {
          neitherMatchesOriginMain: `${gate1.matched}/${gate1.total}`,
        },
        gate2: {
          rosterLeak: gate2.rosterLeak,
          rngConsumed: gate2.rngConsumed,
          tempViolations: gate2.tempViolations,
          qaViolations: gate2.qaViolations,
          qaMulViolations: gate2.qaMulViolations,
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
      pairsTvV: evaluated.pairsTvV,
      pairsTvNeither: evaluated.pairsTvNeither,
      pairsVvNeither: evaluated.pairsVvNeither,
      runs: evaluated.runs,
    };
    await mkdir('src/rd/themeY', { recursive: true });
    await writeFile(
      RESULT_PATH,
      await format(JSON.stringify(report), {
        ...(await resolveConfig(RESULT_PATH)),
        parser: 'json',
      }),
    );
    console.log(JSON.stringify(summary, null, 2));
    printSeedTable(evaluated.runs, evaluated.pairsTvV);
    printPairTable('T vs V', evaluated.pairsTvV);
    printPairTable('T vs neither', evaluated.pairsTvNeither);
    printPairTable('V vs neither', evaluated.pairsVvNeither);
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
