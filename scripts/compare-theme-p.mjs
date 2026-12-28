/**
 * テーマP（恒久レビュー自動化投資）の比較ランナー。
 *
 * 1. origin/main の無改造 engine で 16 seed × Easy/Normal を回す
 * 2. skip-invest と完全一致しなければ即終了
 * 3. 3条件の評価結果を src/rd/themeP/results-eval.json に書く
 *
 * 実行: node scripts/compare-theme-p.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_DIR = resolve(ROOT, '.theme-p-origin-main');
const RESULTS_PATH = resolve(ROOT, 'src/rd/themeP/results-eval.json');
const SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tp-eval-${i + 1}`);
const DIFFICULTIES = ['easy', 'normal'];
const CONDITIONS = ['skip-invest', 'early-invest', 'early-invest-no-ship-penalty'];
const POLICY = 'skilledNoHire';

function runGit(args, cwd = ROOT) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function ensureBaselineWorktree() {
  runGit(['fetch', 'origin', 'main']);
  if (existsSync(BASELINE_DIR)) {
    rmSync(BASELINE_DIR, { recursive: true, force: true });
  }
  runGit(['worktree', 'add', '--detach', BASELINE_DIR, 'origin/main']);
  const modules = resolve(BASELINE_DIR, 'node_modules');
  if (!existsSync(modules)) {
    symlinkSync(resolve(ROOT, 'node_modules'), modules);
  }
}

function removeBaselineWorktree() {
  if (!existsSync(BASELINE_DIR)) return;
  spawnSync('git', ['worktree', 'remove', '--force', BASELINE_DIR], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (existsSync(BASELINE_DIR)) {
    rmSync(BASELINE_DIR, { recursive: true, force: true });
  }
}

async function withVite(root, fn) {
  const server = await createServer({
    root,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  try {
    return await fn(server);
  } finally {
    await server.close();
  }
}

function fingerprint(run) {
  return JSON.stringify({
    status: run.status,
    winType: run.winType ?? null,
    loseReason: run.loseReason ?? null,
    quarterNumber: run.quarterNumber,
    sprintsPlayed: run.sprintsPlayed,
    totalDelivered: run.totalDelivered,
    totals: run.totals,
    finalSeniorHp: run.finalOrg.seniorHp,
    sprints: run.sprints.map((sprint) => ({
      quarter: sprint.quarter,
      index: sprint.index,
      seniorHpAfter: sprint.seniorHpAfter,
      delivered: sprint.delivered,
      completed: sprint.completed,
    })),
  });
}

function toEvalRow(seed, difficulty, condition, run) {
  const won = run.status === 'won';
  const q1s1 = run.sprints.find((sprint) => sprint.quarter === 1 && sprint.index === 1);
  return {
    seed,
    difficulty,
    condition,
    outcome: won ? 'win' : 'loss',
    winQuarter: won ? run.quarterNumber : null,
    reachedQuarter: run.quarterNumber,
    survivedSprints: run.sprintsPlayed,
    totalDelivered: run.totalDelivered,
    loseReason: won ? null : (run.loseReason ?? null),
    q1s1SeniorHp: q1s1 ? q1s1.seniorHpAfter : null,
  };
}

async function runCohort({ root, condition, label }) {
  return withVite(root, async (server) => {
    const { runOnce } = await server.ssrLoadModule('/tests/playtest/harness.ts');
    if (condition) {
      const themeP = await server.ssrLoadModule('/src/rd/themeP/condition.ts');
      themeP.setThemePCondition(condition);
    }
    const rows = [];
    for (const difficulty of DIFFICULTIES) {
      for (const seed of SEEDS) {
        const started = Date.now();
        const run = runOnce(seed, difficulty, POLICY);
        const row = toEvalRow(seed, difficulty, condition ?? 'origin-main', run);
        rows.push({ row, fingerprint: fingerprint(run), run });
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        console.log(
          `[${label}] ${difficulty} ${seed} ${row.outcome} q${row.reachedQuarter} s${row.survivedSprints} (${elapsed}s)`,
        );
      }
    }
    return rows;
  });
}

function compareIdentity(baselineRows, skipRows) {
  const mismatches = [];
  for (let i = 0; i < baselineRows.length; i += 1) {
    const baseline = baselineRows[i];
    const skip = skipRows[i];
    if (baseline.row.seed !== skip.row.seed || baseline.row.difficulty !== skip.row.difficulty) {
      mismatches.push({
        seed: skip.row.seed,
        difficulty: skip.row.difficulty,
        reason: 'row order mismatch',
      });
      continue;
    }
    if (baseline.fingerprint !== skip.fingerprint) {
      mismatches.push({
        seed: skip.row.seed,
        difficulty: skip.row.difficulty,
        baseline: baseline.row,
        skipInvest: skip.row,
        baselineFingerprint: baseline.fingerprint,
        skipFingerprint: skip.fingerprint,
      });
    }
  }
  return mismatches;
}

function summarize(rows) {
  const summary = {};
  for (const difficulty of DIFFICULTIES) {
    summary[difficulty] = {};
    for (const condition of CONDITIONS) {
      const cell = rows.filter(
        (row) => row.difficulty === difficulty && row.condition === condition,
      );
      summary[difficulty][condition] = {
        wins: cell.filter((row) => row.outcome === 'win').length,
        n: cell.length,
      };
    }
    const skipWins = new Set(
      rows
        .filter(
          (row) =>
            row.difficulty === difficulty &&
            row.condition === 'skip-invest' &&
            row.outcome === 'win',
        )
        .map((row) => row.seed),
    );
    const earlyWins = new Set(
      rows
        .filter(
          (row) =>
            row.difficulty === difficulty &&
            row.condition === 'early-invest' &&
            row.outcome === 'win',
        )
        .map((row) => row.seed),
    );
    const noShipWins = new Set(
      rows
        .filter(
          (row) =>
            row.difficulty === difficulty &&
            row.condition === 'early-invest-no-ship-penalty' &&
            row.outcome === 'win',
        )
        .map((row) => row.seed),
    );
    summary[difficulty].earlyOnlyWins = [...earlyWins].filter((seed) => !skipWins.has(seed));
    summary[difficulty].skipOnlyWins = [...skipWins].filter((seed) => !earlyWins.has(seed));
    summary[difficulty].bothWin = [...earlyWins].filter((seed) => skipWins.has(seed));
    summary[difficulty].bothLoss = SEEDS.filter(
      (seed) => !skipWins.has(seed) && !earlyWins.has(seed),
    );
    summary[difficulty].noShipOnlyWinsVsSkip = [...noShipWins].filter(
      (seed) => !skipWins.has(seed),
    );
    summary[difficulty].skipOnlyWinsVsNoShip = [...skipWins].filter(
      (seed) => !noShipWins.has(seed),
    );
    summary[difficulty].noShipOnlyWinsVsEarly = [...noShipWins].filter(
      (seed) => !earlyWins.has(seed),
    );
    summary[difficulty].earlyOnlyWinsVsNoShip = [...earlyWins].filter(
      (seed) => !noShipWins.has(seed),
    );
  }
  return summary;
}

function printTable(rows) {
  console.log(
    [
      'difficulty',
      'seed',
      'condition',
      'outcome',
      'winQuarter',
      'reachedQuarter',
      'survivedSprints',
      'totalDelivered',
      'loseReason',
      'q1s1SeniorHp',
    ].join('\t'),
  );
  for (const row of rows) {
    console.log(
      [
        row.difficulty,
        row.seed,
        row.condition,
        row.outcome,
        row.winQuarter ?? '',
        row.reachedQuarter,
        row.survivedSprints,
        row.totalDelivered,
        row.loseReason ?? '',
        row.q1s1SeniorHp ?? '',
      ].join('\t'),
    );
  }
}

async function main() {
  const originMain = runGit(['rev-parse', 'origin/main']);
  console.log(`origin/main=${originMain}`);
  console.log('preparing origin/main worktree for identity check...');
  ensureBaselineWorktree();

  let baselineRows;
  try {
    baselineRows = await runCohort({
      root: BASELINE_DIR,
      condition: null,
      label: 'origin/main',
    });
  } finally {
    removeBaselineWorktree();
  }

  const skipRows = await runCohort({
    root: ROOT,
    condition: 'skip-invest',
    label: 'skip-invest',
  });
  const mismatches = compareIdentity(baselineRows, skipRows);
  if (mismatches.length > 0) {
    console.error('IDENTITY CHECK FAILED: skip-invest diverged from origin/main');
    console.error(JSON.stringify(mismatches, null, 2));
    process.exit(1);
  }
  console.log(
    `IDENTITY CHECK PASSED: skip-invest matched origin/main on ${baselineRows.length} runs`,
  );

  const evalRows = skipRows.map((entry) => entry.row);
  for (const condition of CONDITIONS.filter((name) => name !== 'skip-invest')) {
    const rows = await runCohort({ root: ROOT, condition, label: condition });
    evalRows.push(...rows.map((entry) => entry.row));
  }

  const artifact = {
    generatedBy: 'node scripts/compare-theme-p.mjs',
    originMain,
    policy: POLICY,
    seeds: SEEDS,
    difficulties: DIFFICULTIES,
    conditions: CONDITIONS,
    identityCheck: {
      comparedAgainst: 'origin/main unmodified engine.ts',
      runs: baselineRows.length,
      matched: true,
    },
    summary: summarize(evalRows),
    rows: evalRows,
  };

  mkdirSync(dirname(RESULTS_PATH), { recursive: true });
  const prettierConfig = (await resolveConfig(RESULTS_PATH)) ?? {};
  const formatted = await format(JSON.stringify(artifact), {
    ...prettierConfig,
    parser: 'json',
  });
  writeFileSync(RESULTS_PATH, formatted);
  printTable(evalRows);
  console.log(`wrote ${RESULTS_PATH}`);
}

main().catch((error) => {
  console.error(error);
  removeBaselineWorktree();
  process.exit(1);
});
