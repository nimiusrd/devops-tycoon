/**
 * テーマQ 検証ランナー。
 * skilledNoHire で always-rent / no-rent を回し、整合性違反があれば例外で止める。
 */
import { RunEngine, setThemeQRentMode, type ThemeQRentMode } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeQPair,
  summarizePairs,
  type ThemeQCondition,
  type ThemeQDifficulty,
  type ThemeQPairResult,
  type ThemeQRunResult,
} from './compare';

export const THEME_Q_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-tq-b-${i + 1}`);
export const THEME_Q_DIFFICULTIES: ThemeQDifficulty[] = ['easy', 'normal'];
export const THEME_Q_CONDITIONS: ThemeQCondition[] = ['always-rent', 'no-rent'];
export const THEME_Q_POLICY = 'skilledNoHire';

export interface ThemeQFingerprint {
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

export interface ThemeQIntegrityIssue {
  kind: 'baselineMismatch' | 'rngConsumed' | 'rosterLeak' | 'rentalOnNoRent';
  seed: string;
  difficulty: string;
  detail: string;
}

function conditionMode(condition: ThemeQCondition): ThemeQRentMode {
  return condition === 'always-rent' ? 'always' : 'off';
}

export function fingerprintFromLog(
  log: RunLog,
  extras: { budget: number; rosterIds: string[] },
): ThemeQFingerprint {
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

export function fingerprintsEqual(a: ThemeQFingerprint, b: ThemeQFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeQCondition,
  rentalCount: number,
): ThemeQRunResult {
  const win = log.status === 'won';
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeQDifficulty,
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

function quarterHasEnded(phase: string, status: string, quarterReview: unknown): boolean {
  if (status !== 'playing') return true;
  if (phase === 'quarterReview' || phase === 'won' || phase === 'lost') return true;
  return phase === 'result' && quarterReview != null;
}

export function playThemeQRun(
  seed: string,
  difficulty: ThemeQDifficulty,
  condition: ThemeQCondition,
): {
  log: RunLog;
  result: ThemeQRunResult;
  fingerprint: ThemeQFingerprint;
  issues: ThemeQIntegrityIssue[];
} {
  setThemeQRentMode(conditionMode(condition));
  const issues: ThemeQIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalSnapshot = proto.snapshot;
  let lastQuarter = 1;
  const captured: {
    inspect: ReturnType<RunEngine['themeQInspect']> | null;
    budget: number;
    rosterIds: string[];
    rentalCount: number;
  } = { inspect: null, budget: 0, rosterIds: [], rentalCount: 0 };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.budget = snap.budget;
    captured.rosterIds = snap.roster.members.map((member) => member.id);
    const inspect = this.themeQInspect();
    captured.inspect = inspect;
    captured.rentalCount = inspect.rentalCount;
    if (inspect.rngConsumedByRental) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: 'レンタル処理が sprintRng を消費した',
      });
    }
    const ended =
      snap.quarterNumber > lastQuarter ||
      quarterHasEnded(snap.phase, snap.status, snap.quarterReview);
    if (ended && inspect.rentalPresent) {
      issues.push({
        kind: 'rosterLeak',
        seed,
        difficulty,
        detail: `四半期終了後またはラン終了時にレンタルが残存 phase=${snap.phase} q=${snap.quarterNumber} roster=${inspect.rosterIds.join(',')}`,
      });
    }
    if (condition === 'no-rent' && (inspect.rentalCount > 0 || inspect.rentalPresent)) {
      issues.push({
        kind: 'rentalOnNoRent',
        seed,
        difficulty,
        detail: 'no-rent なのにレンタルが発生した',
      });
    }
    lastQuarter = snap.quarterNumber;
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_Q_POLICY);
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (inspect.rngConsumedByRental) {
      issues.push({
        kind: 'rngConsumed',
        seed,
        difficulty,
        detail: 'ラン終了時にレンタル RNG 消費フラグが立っていた',
      });
    }
    if (inspect.rentalPresent) {
      issues.push({
        kind: 'rosterLeak',
        seed,
        difficulty,
        detail: `ラン終了時にレンタルが残存: ${inspect.rosterIds.join(',')}`,
      });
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
    setThemeQRentMode('off');
  }
}

export function playBaselineFingerprint(
  seed: string,
  difficulty: ThemeQDifficulty,
): ThemeQFingerprint {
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
    const log = runOnce(seed, difficulty, THEME_Q_POLICY);
    return fingerprintFromLog(log, { budget: lastBudget, rosterIds: lastRosterIds });
  } finally {
    proto.snapshot = originalSnapshot;
  }
}

export function evaluateThemeQ(options?: { baselineFingerprints?: ThemeQFingerprint[] }): {
  runs: ThemeQRunResult[];
  pairs: ThemeQPairResult[];
  fingerprints: ThemeQFingerprint[];
  issues: ThemeQIntegrityIssue[];
  baselineChecked: boolean;
} {
  const issues: ThemeQIntegrityIssue[] = [];
  const runs: ThemeQRunResult[] = [];
  const fingerprints: ThemeQFingerprint[] = [];
  const byKey = new Map<string, ThemeQRunResult>();
  const noRentFingerprints = new Map<string, ThemeQFingerprint>();

  for (const difficulty of THEME_Q_DIFFICULTIES) {
    for (const seed of THEME_Q_SEEDS) {
      for (const condition of THEME_Q_CONDITIONS) {
        const played = playThemeQRun(seed, difficulty, condition);
        issues.push(...played.issues);
        runs.push(played.result);
        fingerprints.push(played.fingerprint);
        byKey.set(`${difficulty}:${seed}:${condition}`, played.result);
        if (condition === 'no-rent') {
          noRentFingerprints.set(`${difficulty}:${seed}`, played.fingerprint);
        }
      }
    }
  }

  if (options?.baselineFingerprints) {
    const baseline = new Map(
      options.baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
    );
    for (const difficulty of THEME_Q_DIFFICULTIES) {
      for (const seed of THEME_Q_SEEDS) {
        const expected = baseline.get(`${difficulty}:${seed}`);
        const actual = noRentFingerprints.get(`${difficulty}:${seed}`);
        if (!expected || !actual) {
          issues.push({
            kind: 'baselineMismatch',
            seed,
            difficulty,
            detail: 'baseline または no-rent の指紋が欠落',
          });
          continue;
        }
        if (!fingerprintsEqual(expected, actual)) {
          issues.push({
            kind: 'baselineMismatch',
            seed,
            difficulty,
            detail: `no-rent が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`,
          });
        }
      }
    }
  }

  if (issues.length > 0) {
    const summary = issues
      .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
      .join('\n');
    throw new Error(`テーマQ 整合性検証に失敗した\n${summary}`);
  }

  const pairs: ThemeQPairResult[] = [];
  for (const difficulty of THEME_Q_DIFFICULTIES) {
    for (const seed of THEME_Q_SEEDS) {
      const alwaysRent = byKey.get(`${difficulty}:${seed}:always-rent`);
      const noRent = byKey.get(`${difficulty}:${seed}:no-rent`);
      if (!alwaysRent || !noRent) {
        throw new Error(`ペアが欠落: ${difficulty} ${seed}`);
      }
      pairs.push(compareThemeQPair(alwaysRent, noRent));
    }
  }

  return {
    runs,
    pairs,
    fingerprints,
    issues,
    baselineChecked: Boolean(options?.baselineFingerprints),
  };
}

export function summarizeThemeQ(runs: ThemeQRunResult[], pairs: ThemeQPairResult[]) {
  const byDifficulty = (difficulty: ThemeQDifficulty) => {
    const subsetRuns = runs.filter((run) => run.difficulty === difficulty);
    const subsetPairs = pairs.filter((pair) => pair.difficulty === difficulty);
    const wins = (condition: ThemeQCondition) =>
      subsetRuns.filter((run) => run.condition === condition && run.outcome === 'win').length;
    const rentals = subsetRuns.filter((run) => run.condition === 'always-rent');
    const avgRental =
      rentals.reduce((sum, run) => sum + run.rentalCount, 0) / Math.max(1, rentals.length);
    return {
      difficulty,
      wins: {
        alwaysRent: wins('always-rent'),
        noRent: wins('no-rent'),
        n: THEME_Q_SEEDS.length,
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
