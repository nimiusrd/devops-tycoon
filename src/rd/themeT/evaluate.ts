/**
 * テーマT 検証ランナー。
 * skilledNoHire で always-rent / no-rent を回し、整合性違反があれば例外で止める。
 * 本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeTPair,
  formatThemeTRun,
  summarizePairs,
  type ThemeTCondition,
  type ThemeTDifficulty,
  type ThemeTPairResult,
  type ThemeTRunResult,
} from './compare';

export { formatThemeTRun } from './compare';

export const THEME_T_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tt-eval-${i + 1}`);
export const THEME_T_HAND_SEEDS = ['rd-tt-1', 'rd-tt-2', 'rd-tt-3'] as const;
export const THEME_T_DIFFICULTIES: ThemeTDifficulty[] = ['easy', 'normal'];
export const THEME_T_CONDITIONS: ThemeTCondition[] = ['always-rent', 'no-rent'];
export const THEME_T_POLICY = 'skilledNoHire';
export const THEME_T_MEMBER_ID = 'theme-t-temp';
export const THEME_T_BASELINE_SHA = 'c0da55bd9edc797d6ffc54706350b9e7f87de43d';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_T_HAND_EXPECTED: Record<
  ThemeTDifficulty,
  Record<(typeof THEME_T_HAND_SEEDS)[number], Record<ThemeTCondition, string>>
> = {
  easy: {
    'rd-tt-1': {
      'always-rent': 'won/-/Q1/sp6/5570/rent1',
      'no-rent': 'lost/seniorBurnout/Q1/sp4/3287/rent0',
    },
    'rd-tt-2': {
      'always-rent': 'lost/seniorBurnout/Q2/sp11/10815/rent2',
      'no-rent': 'won/-/Q1/sp6/5484/rent0',
    },
    'rd-tt-3': {
      'always-rent': 'won/-/Q3/sp18/17387/rent3',
      'no-rent': 'lost/seniorBurnout/Q3/sp14/12772/rent0',
    },
  },
  normal: {
    'rd-tt-1': {
      'always-rent': 'won/-/Q2/sp12/9682/rent2',
      'no-rent': 'lost/seniorBurnout/Q1/sp3/2143/rent0',
    },
    'rd-tt-2': {
      'always-rent': 'lost/seniorBurnout/Q3/sp13/10591/rent2',
      'no-rent': 'lost/seniorBurnout/Q1/sp4/2942/rent0',
    },
    'rd-tt-3': {
      'always-rent': 'won/-/Q2/sp12/9600/rent2',
      'no-rent': 'lost/seniorBurnout/Q2/sp7/5377/rent0',
    },
  },
};

export interface ThemeTFingerprint {
  seed: string;
  difficulty: string;
  status: string;
  winType: string | null;
  loseReason: string | null;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  diagnosis: string;
  budget: number;
  rosterIds: string[];
  sprints: { quarter: number; index: number; delivered: number; grade: string; ticks: number }[];
}

export interface ThemeTIntegrityIssue {
  kind: 'baselineMismatch' | 'rngConsumed' | 'rosterLeak' | 'rentalOnNoRent' | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

interface ThemeTTraceEntry {
  phase: string;
  status: string;
  quarter: number;
  sprintsPlayed: number;
  present: boolean;
  count: number;
  rng: boolean;
  budget: number;
  rosterIds: string[];
  nextId: number;
}

interface ThemeTEngineView {
  ttCount: number;
  ttRngConsumed: boolean;
  roster: { members: { id: string }[]; nextId: number };
  teamRosters: Record<string, { members: { id: string }[] }>;
}

function ttGlobal(): typeof globalThis & {
  __ttStrategy?: string;
  __ttTrace?: ThemeTTraceEntry[];
} {
  return globalThis as typeof globalThis & {
    __ttStrategy?: string;
    __ttTrace?: ThemeTTraceEntry[];
  };
}

function setThemeTStrategy(condition: ThemeTCondition | undefined): void {
  const g = ttGlobal();
  if (condition === undefined) {
    delete g.__ttStrategy;
    return;
  }
  g.__ttStrategy = condition;
}

function engineView(engine: RunEngine): ThemeTEngineView {
  return engine as unknown as ThemeTEngineView;
}

function remainingTempIds(engine: RunEngine): string[] {
  const view = engineView(engine);
  const ids = [
    ...view.roster.members.map((member) => member.id),
    ...Object.values(view.teamRosters).flatMap((roster) =>
      roster.members.map((member) => member.id),
    ),
  ];
  return ids.filter((id) => id === THEME_T_MEMBER_ID);
}

function contractorMustBeGone(phase: string, status: string, quarterReview: unknown): boolean {
  if (status !== 'playing') return true;
  if (phase === 'quarterReview' || phase === 'won' || phase === 'lost') return true;
  return phase === 'result' && quarterReview != null;
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[] },
): ThemeTFingerprint {
  return {
    seed: log.seed,
    difficulty: log.difficulty,
    status: log.status,
    winType: log.winType ?? null,
    loseReason: log.loseReason ?? null,
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    diagnosis: log.diagnosis,
    budget: extras.budget,
    rosterIds: extras.rosterIds,
    sprints: log.sprints.map((sprint) => ({
      quarter: sprint.quarter,
      index: sprint.index,
      delivered: sprint.delivered,
      grade: sprint.grade,
      ticks: sprint.ticks,
    })),
  };
}

export function fingerprintsEqual(a: ThemeTFingerprint, b: ThemeTFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeTCondition,
  rentalCount: number,
): ThemeTRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeTDifficulty,
    condition,
    outcome: win ? 'win' : 'loss',
    winQuarter: win ? log.quarterNumber : null,
    survivedQuarter: log.quarterNumber,
    survivedSprints: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    loseReason: win ? null : (log.loseReason ?? 'unknown'),
    rentalCount,
  };
}

export function playThemeTRun(
  seed: string,
  difficulty: ThemeTDifficulty,
  condition: ThemeTCondition,
): {
  log: RunLog;
  result: ThemeTRunResult;
  fingerprint: ThemeTFingerprint;
  issues: ThemeTIntegrityIssue[];
} {
  setThemeTStrategy(condition);
  const issues: ThemeTIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalSnapshot = proto.snapshot;
  const captured: {
    budget: number;
    rosterIds: string[];
    rentalCount: number;
    rngConsumed: boolean;
    remaining: string[];
  } = { budget: 0, rosterIds: [], rentalCount: 0, rngConsumed: false, remaining: [] };
  const g = ttGlobal();
  g.__ttTrace = [];

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    const view = engineView(this);
    captured.rentalCount = view.ttCount;
    captured.rngConsumed = view.ttRngConsumed;
    captured.remaining = remainingTempIds(this);
    if (view.ttRngConsumed) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: '加入/離脱処理が sprintRng を消費した',
      });
    }
    if (
      contractorMustBeGone(snap.phase, snap.status, snap.quarterReview) &&
      captured.remaining.length > 0
    ) {
      issues.push({
        kind: 'rosterLeak',
        seed,
        difficulty,
        detail: `四半期終了後またはラン終了時に臨時契約が残存 phase=${snap.phase} ids=${captured.remaining.join(',')}`,
      });
    }
    if (condition === 'no-rent' && (view.ttCount > 0 || captured.remaining.length > 0)) {
      issues.push({
        kind: 'rentalOnNoRent',
        seed,
        difficulty,
        detail: 'no-rent なのに臨時契約が発生した',
      });
    }
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_T_POLICY);
    const trace = g.__ttTrace ?? [];
    if (captured.rngConsumed || trace.some((entry) => entry.rng)) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: 'ラン終了時に加入/離脱の RNG 消費フラグが立っていた',
      });
    }
    if (captured.remaining.length > 0) {
      issues.push({
        kind: 'rosterLeak',
        seed,
        difficulty,
        detail: `ラン終了時に臨時契約が残存: ${captured.remaining.join(',')}`,
      });
    }
    for (const entry of trace) {
      if (
        (entry.phase === 'quarterReview' ||
          entry.phase === 'won' ||
          entry.phase === 'lost' ||
          entry.status !== 'playing') &&
        entry.present
      ) {
        issues.push({
          kind: 'rosterLeak',
          seed,
          difficulty,
          detail: `トレース上で終了フェーズに残存 phase=${entry.phase} q=${entry.quarter}`,
        });
      }
    }
    return {
      log,
      result: runResultFromLog(log, condition, captured.rentalCount),
      fingerprint: fingerprintFromLog(log, {
        budget: captured.budget,
        rosterIds: captured.rosterIds,
      }),
      issues,
    };
  } finally {
    proto.snapshot = originalSnapshot;
    setThemeTStrategy(undefined);
    delete g.__ttTrace;
  }
}

export function playBaselineFingerprint(
  seed: string,
  difficulty: ThemeTDifficulty,
): ThemeTFingerprint {
  const proto = RunEngine.prototype;
  const originalSnapshot = proto.snapshot;
  let lastBudget = 0;
  let lastRosterIds: string[] = [];
  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    lastBudget = snap.budget;
    lastRosterIds = snap.roster.members.map((member) => member.id);
    return snap;
  };
  try {
    const log = runOnce(seed, difficulty, THEME_T_POLICY);
    return fingerprintFromLog(log, { budget: lastBudget, rosterIds: lastRosterIds });
  } finally {
    proto.snapshot = originalSnapshot;
  }
}

function uniqueIssues(issues: ThemeTIntegrityIssue[]): ThemeTIntegrityIssue[] {
  const seen = new Set<string>();
  const unique: ThemeTIntegrityIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.kind}|${issue.difficulty}|${issue.seed}|${issue.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(issue);
  }
  return unique;
}

function throwIfIssues(label: string, issues: ThemeTIntegrityIssue[]): void {
  const unique = uniqueIssues(issues);
  if (unique.length === 0) return;
  const summary = unique
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label}\n${summary}`);
}

export function verifyGate1NoRentAgainstBaseline(baselineFingerprints: ThemeTFingerprint[]): {
  matches: number;
  total: number;
  fingerprints: ThemeTFingerprint[];
} {
  const issues: ThemeTIntegrityIssue[] = [];
  const fingerprints: ThemeTFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matches = 0;
  const total = THEME_T_DIFFICULTIES.length * THEME_T_EVAL_SEEDS.length;

  for (const difficulty of THEME_T_DIFFICULTIES) {
    for (const seed of THEME_T_EVAL_SEEDS) {
      const played = playThemeTRun(seed, difficulty, 'no-rent');
      issues.push(...played.issues);
      fingerprints.push(played.fingerprint);
      const expected = baseline.get(`${difficulty}:${seed}`);
      if (!expected) {
        issues.push({
          kind: 'baselineMismatch',
          seed,
          difficulty,
          detail: 'origin/main の指紋が欠落',
        });
        continue;
      }
      if (!fingerprintsEqual(expected, played.fingerprint)) {
        issues.push({
          kind: 'baselineMismatch',
          seed,
          difficulty,
          detail: `no-rent が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      matches += 1;
    }
  }

  throwIfIssues('テーマT 必須ゲート1（無改造一致・整合性）に失敗した', issues);
  if (matches !== total) {
    throw new Error(`テーマT 必須ゲート1: ${matches}/${total} しか一致しなかった`);
  }
  return { matches, total, fingerprints };
}

export function verifyGate2HandCalculatedSeeds(): {
  matches: number;
  total: number;
  runs: ThemeTRunResult[];
} {
  const issues: ThemeTIntegrityIssue[] = [];
  const runs: ThemeTRunResult[] = [];
  let matches = 0;
  const total = THEME_T_DIFFICULTIES.length * THEME_T_HAND_SEEDS.length * THEME_T_CONDITIONS.length;

  for (const difficulty of THEME_T_DIFFICULTIES) {
    for (const seed of THEME_T_HAND_SEEDS) {
      for (const condition of THEME_T_CONDITIONS) {
        const played = playThemeTRun(seed, difficulty, condition);
        issues.push(...played.issues);
        runs.push(played.result);
        const actual = formatThemeTRun(played.result);
        const expected = THEME_T_HAND_EXPECTED[difficulty][seed][condition];
        if (actual !== expected) {
          issues.push({
            kind: 'handMismatch',
            seed,
            difficulty,
            detail: `${condition} expected=${expected} actual=${actual}`,
          });
          continue;
        }
        matches += 1;
      }
    }
  }

  throwIfIssues('テーマT 必須ゲート2（手計算シード rd-tt-1..3）に失敗した', issues);
  if (matches !== total) {
    throw new Error(`テーマT 必須ゲート2: ${matches}/${total} しか一致しなかった`);
  }
  return { matches, total, runs };
}

export function evaluateThemeT(): {
  runs: ThemeTRunResult[];
  pairs: ThemeTPairResult[];
  issues: ThemeTIntegrityIssue[];
} {
  const issues: ThemeTIntegrityIssue[] = [];
  const runs: ThemeTRunResult[] = [];
  const byKey = new Map<string, ThemeTRunResult>();

  for (const difficulty of THEME_T_DIFFICULTIES) {
    for (const seed of THEME_T_EVAL_SEEDS) {
      for (const condition of THEME_T_CONDITIONS) {
        const played = playThemeTRun(seed, difficulty, condition);
        issues.push(...played.issues);
        runs.push(played.result);
        byKey.set(`${difficulty}:${seed}:${condition}`, played.result);
      }
    }
  }

  throwIfIssues('テーマT 本検証の整合性に失敗した', issues);

  const pairs: ThemeTPairResult[] = [];
  for (const difficulty of THEME_T_DIFFICULTIES) {
    for (const seed of THEME_T_EVAL_SEEDS) {
      const alwaysRent = byKey.get(`${difficulty}:${seed}:always-rent`);
      const noRent = byKey.get(`${difficulty}:${seed}:no-rent`);
      if (!alwaysRent || !noRent) {
        throw new Error(`ペアが欠落: ${difficulty} ${seed}`);
      }
      pairs.push(compareThemeTPair(alwaysRent, noRent));
    }
  }

  return { runs, pairs, issues };
}

export function summarizeThemeT(runs: ThemeTRunResult[], pairs: ThemeTPairResult[]) {
  const byDifficulty = (difficulty: ThemeTDifficulty) => {
    const subsetRuns = runs.filter((run) => run.difficulty === difficulty);
    const subsetPairs = pairs.filter((pair) => pair.difficulty === difficulty);
    const wins = (condition: ThemeTCondition) =>
      subsetRuns.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const rentals = subsetRuns.filter((run) => run.condition === 'always-rent');
    const avgRental =
      rentals.reduce((sum, run) => sum + run.rentalCount, 0) / Math.max(1, rentals.length);
    return {
      difficulty,
      wins: {
        alwaysRent: wins('always-rent'),
        noRent: wins('no-rent'),
        n: THEME_T_EVAL_SEEDS.length,
      },
      pairs: summarizePairs(subsetPairs),
      averageRentalCount: Math.round(avgRental * 1000) / 1000,
    };
  };
  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
