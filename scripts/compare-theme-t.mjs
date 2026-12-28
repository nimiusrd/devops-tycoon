/**
 * テーマT: always-rent vs no-rent の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-t.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeT/results-eval.json';
const BASELINE_SHA = 'c0da55bd9edc797d6ffc54706350b9e7f87de43d';
const BASELINE_DIR = join(tmpdir(), `theme-t-baseline-${process.pid}`);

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

async function collectBaseline() {
  if (existsSync(BASELINE_DIR)) {
    run('git', ['worktree', 'remove', '--force', BASELINE_DIR]);
  }
  run('git', ['fetch', 'origin', 'main']);
  const originMain = run('git', ['rev-parse', 'origin/main']).trim();
  if (originMain !== BASELINE_SHA) {
    throw new Error(
      `origin/main が指定コミットと違う: expected=${BASELINE_SHA} actual=${originMain}`,
    );
  }
  run('git', ['worktree', 'add', '--detach', BASELINE_DIR, BASELINE_SHA]);
  await symlink(join(ROOT, 'node_modules'), join(BASELINE_DIR, 'node_modules'));
  try {
    const { server, mod } = await loadModule(BASELINE_DIR, '/tests/playtest/harness.ts');
    try {
      const engineMod = await server.ssrLoadModule('/src/sim/run/engine.ts');
      const fingerprints = [];
      const difficulties = ['easy', 'normal'];
      const seeds = Array.from({ length: 16 }, (_, i) => `rd-tt-eval-${i + 1}`);
      const proto = engineMod.RunEngine.prototype;
      const originalSnapshot = proto.snapshot;
      for (const difficulty of difficulties) {
        for (const seed of seeds) {
          let lastBudget = 0;
          let lastRosterIds = [];
          proto.snapshot = function patchedSnapshot() {
            const snap = originalSnapshot.call(this);
            lastBudget = snap.budget;
            lastRosterIds = snap.roster.members.map((member) => member.id);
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

function printTable(pairs) {
  const header = [
    'diff',
    'seed',
    'AR',
    'NR',
    'ARq',
    'NRq',
    'ARs',
    'NRs',
    'ARd',
    'NRd',
    'ARwhy',
    'NRwhy',
    'rent',
    'pair',
    'why',
  ];
  console.log(header.join('\t'));
  for (const pair of pairs) {
    const ar = pair.alwaysRent;
    const nr = pair.noRent;
    console.log(
      [
        pair.difficulty,
        pair.seed,
        ar.outcome,
        nr.outcome,
        ar.winQuarter ?? ar.survivedQuarter,
        nr.winQuarter ?? nr.survivedQuarter,
        ar.survivedSprints,
        nr.survivedSprints,
        ar.totalDelivered,
        nr.totalDelivered,
        ar.loseReason ?? '-',
        nr.loseReason ?? '-',
        ar.rentalCount,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

try {
  console.log('gate1: collecting origin/main unmodified fingerprints (32 runs)');
  const baselineFingerprints = await collectBaseline();
  const { server, mod } = await loadModule(ROOT, '/src/rd/themeT/evaluate.ts');
  try {
    const gate1 = mod.verifyGate1NoRentAgainstBaseline(baselineFingerprints);
    console.log(
      `gate1: no-rent == origin/main ${gate1.matches}/${gate1.total}, roster leak 0, RNG consume 0`,
    );

    const gate2 = mod.verifyGate2HandCalculatedSeeds();
    console.log(`gate2: hand-calculated rd-tt-1..3 ${gate2.matches}/${gate2.total}`);
    for (const run of gate2.runs) {
      console.log(`  ${run.difficulty} ${run.seed} ${run.condition} ${mod.formatThemeTRun(run)}`);
    }

    console.log('eval: independent 16 seeds x Easy/Normal x always-rent/no-rent (64 runs)');
    const evaluated = mod.evaluateThemeT();
    const summary = mod.summarizeThemeT(evaluated.runs, evaluated.pairs);
    const report = {
      note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
      command: 'node scripts/compare-theme-t.mjs',
      policy: 'skilledNoHire',
      baselineSha: BASELINE_SHA,
      seeds: mod.THEME_T_EVAL_SEEDS,
      difficulties: mod.THEME_T_DIFFICULTIES,
      conditions: mod.THEME_T_CONDITIONS,
      gates: {
        gate1: {
          noRentMatchesOriginMain: `${gate1.matches}/${gate1.total}`,
          persistentRosterLeak: 0,
          joinLeaveRngConsumed: 0,
        },
        gate2: {
          handCalculatedSeeds: `${gate2.matches}/${gate2.total}`,
          runs: gate2.runs,
        },
      },
      closeDeliveredThreshold: 5,
      pairRanking:
        '勝敗差 > 四半期・生存差（敗北はより長く生存、勝利同士はより早い勝利四半期） > 総出荷差。総出荷差の絶対値が 5 以下なら僅差。',
      summary,
      pairs: evaluated.pairs,
      runs: evaluated.runs,
    };
    await mkdir('src/rd/themeT', { recursive: true });
    await writeFile(
      RESULT_PATH,
      await format(JSON.stringify(report), {
        ...(await resolveConfig(RESULT_PATH)),
        parser: 'json',
      }),
    );
    console.log(JSON.stringify(summary, null, 2));
    printTable(evaluated.pairs);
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
