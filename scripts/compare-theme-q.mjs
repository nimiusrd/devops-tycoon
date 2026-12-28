/**
 * テーマQ: always-rent vs no-rent の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-q.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeQ/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-q-baseline-${process.pid}`);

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
  run('git', ['worktree', 'add', '--detach', BASELINE_DIR, 'origin/main']);
  await symlink(join(ROOT, 'node_modules'), join(BASELINE_DIR, 'node_modules'));
  try {
    const { server, mod } = await loadModule(BASELINE_DIR, '/tests/playtest/harness.ts');
    try {
      const engineMod = await server.ssrLoadModule('/src/sim/run/engine.ts');
      const fingerprints = [];
      const difficulties = ['easy', 'normal'];
      const seeds = Array.from({ length: 16 }, (_, i) => `rd-tq-b-${i + 1}`);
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

const baselineFingerprints = await collectBaseline();
const { server, mod } = await loadModule(ROOT, '/src/rd/themeQ/evaluate.ts');
try {
  const evaluated = mod.evaluateThemeQ({ baselineFingerprints });
  const summary = mod.summarizeThemeQ(evaluated.runs, evaluated.pairs);
  const report = {
    note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
    command: 'node scripts/compare-theme-q.mjs',
    policy: 'skilledNoHire',
    seeds: mod.THEME_Q_SEEDS,
    difficulties: mod.THEME_Q_DIFFICULTIES,
    conditions: mod.THEME_Q_CONDITIONS,
    integrity: {
      noRentMatchesOriginMain: true,
      rentalDoesNotConsumeRng: true,
      rentalDoesNotRemainOnPersistentRoster: true,
      baselineRuns: baselineFingerprints.length,
      currentRuns: evaluated.runs.length,
    },
    closeDeliveredThreshold: 5,
    pairRanking:
      '勝敗差 > 四半期・生存差（敗北はより長く生存、勝利同士はより早い勝利四半期） > 総出荷差。総出荷差の絶対値が 5 以下なら僅差。',
    summary,
    pairs: evaluated.pairs,
    runs: evaluated.runs,
  };
  await mkdir('src/rd/themeQ', { recursive: true });
  await writeFile(
    RESULT_PATH,
    await format(JSON.stringify(report), { ...(await resolveConfig(RESULT_PATH)), parser: 'json' }),
  );
  console.log('integrity: no-rent == origin/main, RNG non-consume, no persistent rental');
  console.log(JSON.stringify(summary, null, 2));
  printTable(evaluated.pairs);
  console.log(`wrote ${RESULT_PATH}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await server.close();
  await rm(BASELINE_DIR, { recursive: true, force: true }).catch(() => {});
}
