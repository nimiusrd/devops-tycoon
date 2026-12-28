/**
 * テーマU: always-oncall vs no-oncall の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-u.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeU/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-u-baseline-${process.pid}`);
const BASELINE_COMMIT = 'c0da55b';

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
  run('git', ['fetch', 'origin', 'main']);
  const originMain = run('git', ['rev-parse', 'origin/main']).trim();
  if (!originMain.startsWith(BASELINE_COMMIT)) {
    throw new Error(`origin/main が ${BASELINE_COMMIT} ではない: ${originMain}`);
  }
  run('git', ['worktree', 'add', '--detach', BASELINE_DIR, 'origin/main']);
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

function printTable(pairs) {
  const header = [
    'diff',
    'seed',
    'AO',
    'NO',
    'AOq',
    'NOq',
    'AOs',
    'NOs',
    'AOd',
    'NOd',
    'AOwhy',
    'NOwhy',
    'oncall',
    'pair',
    'why',
  ];
  console.log(header.join('\t'));
  for (const pair of pairs) {
    const ao = pair.alwaysOncall;
    const no = pair.noOncall;
    console.log(
      [
        pair.difficulty,
        pair.seed,
        ao.outcome,
        no.outcome,
        ao.winQuarter ?? ao.survivedQuarter,
        no.winQuarter ?? no.survivedQuarter,
        ao.survivedSprints,
        no.survivedSprints,
        ao.totalDelivered,
        no.totalDelivered,
        ao.loseReason ?? '-',
        no.loseReason ?? '-',
        ao.oncallCount,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

const { server: previewServer, mod: previewMod } = await loadModule(
  ROOT,
  '/src/rd/themeU/evaluate.ts',
);
const seeds = previewMod.THEME_U_SEEDS;
await previewServer.close();

const baselineFingerprints = await collectBaseline(seeds);
const { server, mod } = await loadModule(ROOT, '/src/rd/themeU/evaluate.ts');
try {
  const evaluated = mod.evaluateThemeU({ baselineFingerprints });
  const summary = mod.summarizeThemeU(evaluated.runs, evaluated.pairs);
  const report = {
    note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
    command: 'node scripts/compare-theme-u.mjs',
    policy: 'skilledNoHire',
    baselineCommit: BASELINE_COMMIT,
    handSeeds: mod.THEME_U_HAND_SEEDS,
    seeds: mod.THEME_U_SEEDS,
    difficulties: mod.THEME_U_DIFFICULTIES,
    conditions: mod.THEME_U_CONDITIONS,
    gates: {
      gate1: {
        name: 'no-oncall と origin/main 無改造 engine の完全一致',
        matched: evaluated.gate1.matched,
        total: evaluated.gate1.total,
        rngUnconsumed: true,
        rosterUnchanged: true,
      },
      gate2: {
        name: '手計算シード rd-tu-1..3 の 12 ラン全項目一致',
        matched: evaluated.gate2.matched,
        total: evaluated.gate2.total,
        lines: evaluated.gate2.lines,
      },
    },
    closeDeliveredThreshold: 5,
    pairRanking:
      '勝敗差 > 四半期・生存差（敗北はより長く生存、勝利同士はより早い勝利四半期） > 総出荷差。総出荷差の絶対値が 5 以下なら僅差。',
    summary,
    pairs: evaluated.pairs,
    runs: evaluated.runs,
  };
  await mkdir('src/rd/themeU', { recursive: true });
  await writeFile(
    RESULT_PATH,
    await format(JSON.stringify(report), { ...(await resolveConfig(RESULT_PATH)), parser: 'json' }),
  );
  console.log(
    `gate1: no-oncall == origin/main ${evaluated.gate1.matched}/${evaluated.gate1.total}, RNG non-consume, roster unchanged`,
  );
  console.log(`gate2: hand-calc rd-tu-1..3 ${evaluated.gate2.matched}/${evaluated.gate2.total}`);
  for (const line of evaluated.gate2.lines) {
    console.log(`  ${line.key} ${line.actual}`);
  }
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
