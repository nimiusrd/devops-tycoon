/**
 * テーマZ: always-pacedown vs baseline の検証ランナー。
 * 本番マージ禁止の R&D 捨てプロトタイプ用。
 *
 *   node scripts/compare-theme-z.mjs
 */
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const ROOT = process.cwd();
const RESULT_PATH = 'src/rd/themeZ/results-eval.json';
const BASELINE_DIR = join(tmpdir(), `theme-z-baseline-${process.pid}`);
const BASELINE_COMMIT = '47dc1d6';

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
  run('git', ['cat-file', '-e', `${BASELINE_COMMIT}^{commit}`]);
  run('git', ['worktree', 'add', '--detach', BASELINE_DIR, BASELINE_COMMIT]);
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

function printSummary(summary) {
  for (const difficulty of ['easy', 'normal']) {
    const row = summary[difficulty];
    console.log(`\n=== ${difficulty} ===`);
    console.log(
      `wins A(always-pacedown)=${row.wins.alwaysPacedown}/${row.wins.n} B(baseline)=${row.wins.baseline}/${row.wins.n}`,
    );
    console.log(
      `pairs A better=${row.pairs.alwaysPacedownBetter} B better=${row.pairs.baselineBetter} tie=${row.pairs.tie}`,
    );
    console.log(
      `reasons winLoss=${row.pairs.reasons.winLoss} quarterOrSurvival=${row.pairs.reasons.quarterOrSurvival} delivered=${row.pairs.reasons.delivered} close<=5=${row.pairs.reasons.deliveredClose} equal=${row.pairs.reasons.equal}`,
    );
    console.log(`lose A ${JSON.stringify(row.loseReasons.alwaysPacedown)}`);
    console.log(`lose B ${JSON.stringify(row.loseReasons.baseline)}`);
    console.log(
      `avg A sp=${row.averages.alwaysPacedown.sprints} delivered=${row.averages.alwaysPacedown.delivered} incidents=${row.averages.alwaysPacedown.incidents} pacedown=${row.averages.alwaysPacedown.pacedownCount}`,
    );
    console.log(
      `avg B sp=${row.averages.baseline.sprints} delivered=${row.averages.baseline.delivered} incidents=${row.averages.baseline.incidents} pacedown=${row.averages.baseline.pacedownCount}`,
    );
  }
}

function printTable(pairs) {
  const header = [
    'diff',
    'seed',
    'A',
    'B',
    'Awq',
    'Bwq',
    'Aq',
    'Bq',
    'As',
    'Bs',
    'Ad',
    'Bd',
    'Awhy',
    'Bwhy',
    'Acnt',
    'Bcnt',
    'Ainc',
    'Binc',
    'pair',
    'why',
  ];
  console.log(header.join('\t'));
  for (const pair of pairs) {
    const a = pair.alwaysPacedown;
    const b = pair.baseline;
    console.log(
      [
        pair.difficulty,
        pair.seed,
        a.outcome,
        b.outcome,
        a.winQuarter ?? '-',
        b.winQuarter ?? '-',
        a.survivedQuarter,
        b.survivedQuarter,
        a.survivedSprints,
        b.survivedSprints,
        a.totalDelivered,
        b.totalDelivered,
        a.loseReason ?? '-',
        b.loseReason ?? '-',
        a.pacedownCount,
        b.pacedownCount,
        a.incidents,
        b.incidents,
        pair.winner,
        pair.reason + (pair.closeDelivered ? ':close' : ''),
      ].join('\t'),
    );
  }
}

const { server: previewServer, mod: previewMod } = await loadModule(
  ROOT,
  '/src/rd/themeZ/evaluate.ts',
);
const seeds = previewMod.THEME_Z_SEEDS;
await previewServer.close();

const baselineFingerprints = await collectBaseline(seeds);
const { server, mod } = await loadModule(ROOT, '/src/rd/themeZ/evaluate.ts');
try {
  const evaluated = mod.evaluateThemeZ({ baselineFingerprints });
  const summary = mod.summarizeThemeZ(evaluated.runs, evaluated.pairs);
  const report = {
    note: '本番マージ禁止の R&D 捨てプロトタイプ。Adopt/Kill はリサーチャー判断。',
    command: 'node scripts/compare-theme-z.mjs',
    policy: 'skilledNoHire',
    baselineCommit: BASELINE_COMMIT,
    knob: { taskCountMul: 0.85, cost: 0 },
    handSeeds: mod.THEME_Z_HAND_SEEDS,
    seeds: mod.THEME_Z_SEEDS,
    difficulties: mod.THEME_Z_DIFFICULTIES,
    conditions: mod.THEME_Z_CONDITIONS,
    gates: {
      gate1: {
        name: 'baseline と origin/main 無改造 engine の完全一致',
        matched: evaluated.gate1.matched,
        total: evaluated.gate1.total,
      },
      gate2: {
        name: 's1 判定・コスト 0・四半期解除・RNG/ロスター/予算無変更・taskCountMul ×0.85（ボス床保護含む）',
        violations: evaluated.gate2.violations,
        checkedRuns: evaluated.gate2.checkedRuns,
        checkedSprints: evaluated.gate2.checkedSprints,
      },
      gate3: {
        name: '手計算シード rd-tz-1..3 の 12 ラン全項目一致',
        matched: evaluated.gate3.matched,
        total: evaluated.gate3.total,
        lines: evaluated.gate3.lines,
      },
    },
    closeDeliveredThreshold: 5,
    pairRanking:
      '勝敗差 > 四半期・生存差（敗北はより長く生存、勝利同士はより早い勝利四半期） > 総出荷差。総出荷差の絶対値が 5 以下なら僅差。',
    summary,
    pairs: evaluated.pairs,
    runs: evaluated.runs,
  };
  await mkdir('src/rd/themeZ', { recursive: true });
  await writeFile(
    RESULT_PATH,
    await format(JSON.stringify(report), { ...(await resolveConfig(RESULT_PATH)), parser: 'json' }),
  );
  console.log(`gate1: baseline == origin/main ${evaluated.gate1.matched}/${evaluated.gate1.total}`);
  console.log(
    `gate2: invariants violations=${evaluated.gate2.violations} runs=${evaluated.gate2.checkedRuns} sprints=${evaluated.gate2.checkedSprints}`,
  );
  console.log(`gate3: hand-calc rd-tz-1..3 ${evaluated.gate3.matched}/${evaluated.gate3.total}`);
  for (const line of evaluated.gate3.lines) {
    console.log(`  ${line.key} ${line.actual}`);
  }
  printSummary(summary);
  console.log('');
  printTable(evaluated.pairs);
  console.log(`wrote ${RESULT_PATH}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await server.close();
  await rm(BASELINE_DIR, { recursive: true, force: true }).catch(() => {});
}
