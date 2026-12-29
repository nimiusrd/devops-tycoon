/**
 * テーマAF 検証ランナー。
 * skilledNoHire で always-hotfix / always-rootcause / neither を回し、
 * 必須ゲート違反があれば例外で止める。本番マージ禁止の R&D 捨てプロトタイプ。
 */
import { clamp } from '../../sim/clamp';
import { RunEngine } from '../../sim/run/engine';
import { runOnce, type RunLog } from '../../../tests/playtest/harness';
import {
  compareThemeAFPair,
  formatThemeAFRun,
  loseReasonDistribution,
  summarizePairs,
  type ThemeAFCondition,
  type ThemeAFDifficulty,
  type ThemeAFPairResult,
  type ThemeAFRunResult,
} from './compare';
import {
  THEME_AF_HOTFIX_HP_REFUND_RATIO,
  THEME_AF_HOTFIX_RATE_MUL,
  THEME_AF_RATE_MUL_MAX,
  THEME_AF_RATE_MUL_MIN,
  THEME_AF_ROOTCAUSE_EXTRA_HP,
  THEME_AF_ROOTCAUSE_RATE_MUL,
  type ThemeAFChoiceEvent,
  type ThemeAFInspect,
  type ThemeAFMode,
  type ThemeAFSprintStartEvent,
} from './runtime';

export { formatThemeAFRun } from './compare';

export const THEME_AF_HAND_SEEDS = ['rd-taf-1', 'rd-taf-2', 'rd-taf-3'] as const;
export const THEME_AF_GATE1_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-taf-${i + 1}`);
export const THEME_AF_EVAL_SEEDS = Array.from({ length: 16 }, (_, i) => `rd-taf-eval-${i + 1}`);
export const THEME_AF_DIFFICULTIES: ThemeAFDifficulty[] = ['easy', 'normal'];
export const THEME_AF_CONDITIONS: ThemeAFCondition[] = [
  'always-hotfix',
  'always-rootcause',
  'neither',
];
export const THEME_AF_POLICY = 'skilledNoHire';
export const THEME_AF_BASELINE_SHA = '47dc1d693f3e66c7556be786e0b741c4ec5ef132';

/** 手計算シード先頭 3 件の期待値。1 件でも違えば独立 16 seed へ進まない。 */
export const THEME_AF_HAND_EXPECTED: Record<string, string> = {
  'easy:rd-taf-1:always-hotfix': 'lost/seniorBurnout/3/13/10824/42',
  'easy:rd-taf-1:always-rootcause': 'lost/seniorBurnout/1/4/3524/6',
  'easy:rd-taf-1:neither': 'lost/seniorBurnout/1/4/3532/0',
  'easy:rd-taf-2:always-hotfix': 'lost/seniorBurnout/1/4/3485/15',
  'easy:rd-taf-2:always-rootcause': 'lost/seniorBurnout/1/4/3540/6',
  'easy:rd-taf-2:neither': 'lost/seniorBurnout/1/4/3565/0',
  'easy:rd-taf-3:always-hotfix': 'lost/seniorBurnout/1/6/5386/29',
  'easy:rd-taf-3:always-rootcause': 'lost/seniorBurnout/1/4/3619/9',
  'easy:rd-taf-3:neither': 'lost/seniorBurnout/2/10/9136/0',
  'normal:rd-taf-1:always-hotfix': 'lost/seniorBurnout/2/12/8437/65',
  'normal:rd-taf-1:always-rootcause': 'lost/seniorBurnout/3/13/10089/17',
  'normal:rd-taf-1:neither': 'lost/seniorBurnout/1/4/2988/0',
  'normal:rd-taf-2:always-hotfix': 'lost/seniorBurnout/1/4/2906/18',
  'normal:rd-taf-2:always-rootcause': 'lost/seniorBurnout/1/4/3030/7',
  'normal:rd-taf-2:neither': 'lost/seniorBurnout/1/4/2986/0',
  'normal:rd-taf-3:always-hotfix': 'lost/seniorBurnout/2/10/7738/42',
  'normal:rd-taf-3:always-rootcause': 'lost/seniorBurnout/2/10/7958/14',
  'normal:rd-taf-3:neither': 'lost/seniorBurnout/1/6/4836/0',
};

export interface ThemeAFFingerprint {
  seed: string;
  difficulty: string;
  status: string;
  winType: string | null;
  loseReason: string | null;
  quarterNumber: number;
  sprintsPlayed: number;
  totalDelivered: number;
  sprints: {
    quarter: number;
    index: number;
    delivered: number;
    seniorHpAfter: number;
    budgetAfter: number;
    incidents: number;
  }[];
}

export interface ThemeAFIntegrityIssue {
  kind:
    | 'baselineMismatch'
    | 'activation'
    | 'hpFormula'
    | 'mulFormula'
    | 'clamp'
    | 'quarterReset'
    | 'exclusive'
    | 'rngChanged'
    | 'rosterChanged'
    | 'activationOnNeither'
    | 'snapshotLeak'
    | 'handMismatch';
  seed: string;
  difficulty: string;
  detail: string;
}

export interface ThemeAFGate1Result {
  matched: number;
  total: number;
  sprintCount: number;
  fingerprints: ThemeAFFingerprint[];
}

export interface ThemeAFGate2Result {
  violations: number;
  checkedRuns: number;
  checkedSprints: number;
  checkedChoices: number;
  issues: ThemeAFIntegrityIssue[];
}

export interface ThemeAFGate3Result {
  matched: number;
  total: number;
  lines: { key: string; expected: string; actual: string }[];
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9;
}

export function fingerprintFromLog(log: RunLog): ThemeAFFingerprint {
  return {
    seed: log.seed,
    difficulty: log.difficulty,
    status: log.status,
    winType: log.winType ?? null,
    loseReason: log.loseReason ?? null,
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    sprints: log.sprints.map((sprint) => ({
      quarter: sprint.quarter,
      index: sprint.index,
      delivered: sprint.delivered,
      seniorHpAfter: sprint.seniorHpAfter,
      budgetAfter: sprint.budgetAfter,
      incidents: sprint.incidents,
    })),
  };
}

export function fingerprintsEqual(a: ThemeAFFingerprint, b: ThemeAFFingerprint): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runResultFromLog(
  log: RunLog,
  condition: ThemeAFCondition,
  inspect: ThemeAFInspect,
): ThemeAFRunResult {
  return {
    seed: log.seed,
    difficulty: log.difficulty as ThemeAFDifficulty,
    condition,
    status: log.status === 'won' ? 'won' : 'lost',
    winType: log.winType ?? null,
    loseReason: log.status === 'won' ? null : (log.loseReason ?? 'unknown'),
    quarterNumber: log.quarterNumber,
    sprintsPlayed: log.sprintsPlayed,
    totalDelivered: log.totalDelivered,
    incidents: log.sprints.reduce((sum, sprint) => sum + (sprint.incidents ?? 0), 0),
    triggerCount: inspect.triggerCount,
    firefightActivations: inspect.firefightActivations,
    autoContainActivations: inspect.autoContainActivations,
  };
}

function collectInspectIssues(
  seed: string,
  difficulty: ThemeAFDifficulty,
  condition: ThemeAFCondition,
  inspect: ThemeAFInspect,
  initialRosterSig: string,
): ThemeAFIntegrityIssue[] {
  const issues: ThemeAFIntegrityIssue[] = [];
  const push = (kind: ThemeAFIntegrityIssue['kind'], detail: string) => {
    issues.push({ kind, seed, difficulty, detail });
  };

  if (inspect.mode !== condition) {
    push('exclusive', `mode が ${inspect.mode} で条件 ${condition} と不一致`);
  }
  if (inspect.rngConsumed) {
    push('rngChanged', `${condition} の実験フックが sprintRng を消費した`);
  }

  const rosterSig = `${[...inspect.rosterIds].sort().join(',')}|${[...inspect.teamRosterIds].sort().join(',')}|${inspect.rosterNextId}`;
  if (rosterSig !== initialRosterSig) {
    push('rosterChanged', `ロスターが初期値から変化した ${initialRosterSig} -> ${rosterSig}`);
  }

  const starts = inspect.log.filter((entry): entry is ThemeAFSprintStartEvent => {
    return entry.type === 'sprintStart';
  });
  const choices = inspect.log.filter((entry): entry is ThemeAFChoiceEvent => {
    return entry.type === 'choice';
  });

  if (condition === 'neither') {
    if (choices.length !== 0 || inspect.triggerCount !== 0) {
      push('activationOnNeither', `neither なのに発動 ${choices.length} 件`);
    }
    for (const start of starts) {
      if (start.tafMul !== 1 || start.effBefore !== start.effAfter) {
        push(
          'activationOnNeither',
          `neither なのに倍率適用 Q${start.q}s${start.idx} tafMul=${start.tafMul} ${start.effBefore}->${start.effAfter}`,
        );
      }
    }
  } else {
    for (const start of starts) {
      if (start.idx === 1 && start.tafMul !== 1) {
        push('quarterReset', `Q${start.q}s1 で tafMul=${start.tafMul}（期待 1）`);
      }
    }
    for (const choice of choices) {
      if (choice.strat !== condition) {
        push('exclusive', `発動戦略 ${choice.strat} が条件 ${condition} と不一致`);
      }
      if (choice.source !== 'firefight' && choice.source !== 'auto-contain') {
        push('activation', `未知の発動源 ${String(choice.source)}`);
      }
      if (!(choice.baseHpCost > 0)) {
        push('activation', `hpCost=${choice.baseHpCost} の鎮火で発動した`);
      }
      if (choice.rngBefore !== choice.rngAfter) {
        push('rngChanged', `発動時に sprintRng が ${choice.rngBefore} -> ${choice.rngAfter}`);
      }
      if (choice.nextMul < THEME_AF_RATE_MUL_MIN || choice.nextMul > THEME_AF_RATE_MUL_MAX) {
        push(
          'clamp',
          `nextMul=${choice.nextMul} が [${THEME_AF_RATE_MUL_MIN}, ${THEME_AF_RATE_MUL_MAX}] 外`,
        );
      }
      if (condition === 'always-hotfix') {
        const expHp = choice.baseHpCost * THEME_AF_HOTFIX_HP_REFUND_RATIO;
        const expMul = clamp(
          choice.prevMul * THEME_AF_HOTFIX_RATE_MUL,
          THEME_AF_RATE_MUL_MIN,
          THEME_AF_RATE_MUL_MAX,
        );
        if (!almostEqual(choice.hpDelta, expHp)) {
          push('hpFormula', `hotfix hpDelta=${choice.hpDelta} 期待 ${expHp}`);
        }
        if (!almostEqual(choice.nextMul, expMul)) {
          push('mulFormula', `hotfix nextMul=${choice.nextMul} 期待 ${expMul}`);
        }
      } else {
        const expMul = clamp(
          choice.prevMul * THEME_AF_ROOTCAUSE_RATE_MUL,
          THEME_AF_RATE_MUL_MIN,
          THEME_AF_RATE_MUL_MAX,
        );
        if (choice.hpDelta !== -THEME_AF_ROOTCAUSE_EXTRA_HP) {
          push('hpFormula', `rootcause hpDelta=${choice.hpDelta} 期待 -2`);
        }
        if (!almostEqual(choice.nextMul, expMul)) {
          push('mulFormula', `rootcause nextMul=${choice.nextMul} 期待 ${expMul}`);
        }
      }
    }
    if (inspect.triggerCount !== choices.length) {
      push(
        'activation',
        `triggerCount=${inspect.triggerCount} と choice 件数=${choices.length} が不一致`,
      );
    }
    if (inspect.firefightActivations + inspect.autoContainActivations !== inspect.triggerCount) {
      push('activation', 'firefight/auto-contain 内訳と triggerCount が不一致');
    }
  }

  return issues;
}

export function playThemeAFRun(
  seed: string,
  difficulty: ThemeAFDifficulty,
  condition: ThemeAFCondition,
): {
  log: RunLog;
  result: ThemeAFRunResult;
  fingerprint: ThemeAFFingerprint;
  inspect: ThemeAFInspect;
  issues: ThemeAFIntegrityIssue[];
} {
  const issues: ThemeAFIntegrityIssue[] = [];
  const proto = RunEngine.prototype;
  const originalStartRun = proto.startRun;
  const originalSnapshot = proto.snapshot;
  const captured: {
    inspect: ThemeAFInspect | null;
    initialRosterSig: string | null;
    snapKeys: string[];
  } = {
    inspect: null,
    initialRosterSig: null,
    snapKeys: [],
  };

  proto.startRun = function patchedStartRun(
    this: RunEngine,
    ...args: Parameters<RunEngine['startRun']>
  ) {
    this.setThemeAFMode(condition as ThemeAFMode);
    return originalStartRun.apply(this, args);
  };

  proto.snapshot = function patchedSnapshot(this: RunEngine) {
    const snap = originalSnapshot.call(this);
    captured.snapKeys = Object.keys(snap);
    const inspect = this.themeAFInspect();
    const rosterSig = `${[...inspect.rosterIds].sort().join(',')}|${[...inspect.teamRosterIds].sort().join(',')}|${inspect.rosterNextId}`;
    if (captured.initialRosterSig === null) captured.initialRosterSig = rosterSig;
    captured.inspect = inspect;
    issues.push(
      ...collectInspectIssues(seed, difficulty, condition, inspect, captured.initialRosterSig),
    );
    return snap;
  };

  try {
    const log = runOnce(seed, difficulty, THEME_AF_POLICY, 'fresh');
    const inspect = captured.inspect;
    if (!inspect) {
      throw new Error(`engine snapshot を捕捉できなかった: ${difficulty} ${seed} ${condition}`);
    }
    if (
      captured.snapKeys.includes('themeAFMode') ||
      captured.snapKeys.includes('tafIncidentRateMul') ||
      captured.snapKeys.includes('tafQuarter')
    ) {
      issues.push({
        kind: 'snapshotLeak',
        seed,
        difficulty,
        detail: `snapshot に実験キーが漏れた: ${captured.snapKeys.join(',')}`,
      });
    }
    if (inspect.rngConsumed) {
      issues.push({
        kind: 'rngChanged',
        seed,
        difficulty,
        detail: 'ラン終了時に実験 RNG 消費フラグが立っていた',
      });
    }
    return {
      log,
      result: runResultFromLog(log, condition, inspect),
      fingerprint: fingerprintFromLog(log),
      inspect,
      issues,
    };
  } finally {
    proto.startRun = originalStartRun;
    proto.snapshot = originalSnapshot;
  }
}

function uniqueIssues(issues: ThemeAFIntegrityIssue[]): ThemeAFIntegrityIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

function throwIfIssues(label: string, issues: ThemeAFIntegrityIssue[]): void {
  if (issues.length === 0) return;
  const unique = uniqueIssues(issues);
  const summary = unique
    .slice(0, 40)
    .map((issue) => `${issue.kind} ${issue.difficulty} ${issue.seed}: ${issue.detail}`)
    .join('\n');
  throw new Error(`${label} (${unique.length} 件)\n${summary}`);
}

export function runThemeAFGate1(baselineFingerprints: ThemeAFFingerprint[]): ThemeAFGate1Result {
  const issues: ThemeAFIntegrityIssue[] = [];
  const fingerprints: ThemeAFFingerprint[] = [];
  const baseline = new Map(
    baselineFingerprints.map((item) => [`${item.difficulty}:${item.seed}`, item]),
  );
  let matched = 0;
  let sprintCount = 0;
  const total = THEME_AF_DIFFICULTIES.length * THEME_AF_GATE1_SEEDS.length;

  for (const difficulty of THEME_AF_DIFFICULTIES) {
    for (const seed of THEME_AF_GATE1_SEEDS) {
      const played = playThemeAFRun(seed, difficulty, 'neither');
      issues.push(...played.issues);
      fingerprints.push(played.fingerprint);
      sprintCount += played.fingerprint.sprints.length;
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
          detail: `neither が origin/main と不一致 expected=${JSON.stringify(expected)} actual=${JSON.stringify(played.fingerprint)}`,
        });
        continue;
      }
      matched += 1;
    }
  }

  throwIfIssues('テーマAF 必須ゲート1（無改造一致）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAF 必須ゲート1 が ${matched}/${total} で停止した`);
  }
  return { matched, total, sprintCount, fingerprints };
}

export function runThemeAFGate2(): ThemeAFGate2Result {
  const issues: ThemeAFIntegrityIssue[] = [];
  let checkedRuns = 0;
  let checkedSprints = 0;
  let checkedChoices = 0;

  for (const difficulty of THEME_AF_DIFFICULTIES) {
    for (const seed of THEME_AF_HAND_SEEDS) {
      for (const condition of THEME_AF_CONDITIONS) {
        const played = playThemeAFRun(seed, difficulty, condition);
        issues.push(...played.issues);
        checkedRuns += 1;
        checkedSprints += played.inspect.log.filter((entry) => entry.type === 'sprintStart').length;
        checkedChoices += played.inspect.log.filter((entry) => entry.type === 'choice').length;
      }
    }
  }

  const unique = uniqueIssues(issues);
  throwIfIssues('テーマAF 必須ゲート2（不変条件）に失敗した', unique);
  return {
    violations: unique.length,
    checkedRuns,
    checkedSprints,
    checkedChoices,
    issues: unique,
  };
}

export function runThemeAFGate3(): ThemeAFGate3Result {
  const issues: ThemeAFIntegrityIssue[] = [];
  const lines: ThemeAFGate3Result['lines'] = [];
  let matched = 0;
  const total =
    THEME_AF_DIFFICULTIES.length * THEME_AF_HAND_SEEDS.length * THEME_AF_CONDITIONS.length;

  for (const difficulty of THEME_AF_DIFFICULTIES) {
    for (const seed of THEME_AF_HAND_SEEDS) {
      for (const condition of THEME_AF_CONDITIONS) {
        const played = playThemeAFRun(seed, difficulty, condition);
        issues.push(...played.issues);
        const key = `${difficulty}:${seed}:${condition}`;
        const expected = THEME_AF_HAND_EXPECTED[key];
        const actual = formatThemeAFRun(played.result);
        lines.push({ key, expected: expected ?? '', actual });
        if (!expected || actual !== expected) {
          issues.push({
            kind: 'handMismatch',
            seed,
            difficulty,
            detail: `${condition} expected=${expected ?? '(missing)'} actual=${actual}`,
          });
          continue;
        }
        matched += 1;
      }
    }
  }

  throwIfIssues('テーマAF 必須ゲート3（手計算シード rd-taf-1..3）に失敗した', issues);
  if (matched !== total) {
    throw new Error(`テーマAF 必須ゲート3 が ${matched}/${total} で停止した`);
  }
  return { matched, total, lines };
}

export function evaluateThemeAF(): {
  runs: ThemeAFRunResult[];
  pairsAvB: ThemeAFPairResult[];
  pairsAvNeither: ThemeAFPairResult[];
  pairsBvNeither: ThemeAFPairResult[];
} {
  const runs: ThemeAFRunResult[] = [];
  const pairsAvB: ThemeAFPairResult[] = [];
  const pairsAvNeither: ThemeAFPairResult[] = [];
  const pairsBvNeither: ThemeAFPairResult[] = [];
  const issues: ThemeAFIntegrityIssue[] = [];

  for (const difficulty of THEME_AF_DIFFICULTIES) {
    for (const seed of THEME_AF_EVAL_SEEDS) {
      const hotfix = playThemeAFRun(seed, difficulty, 'always-hotfix');
      const rootcause = playThemeAFRun(seed, difficulty, 'always-rootcause');
      const neither = playThemeAFRun(seed, difficulty, 'neither');
      issues.push(...hotfix.issues, ...rootcause.issues, ...neither.issues);
      runs.push(hotfix.result, rootcause.result, neither.result);
      pairsAvB.push(compareThemeAFPair(hotfix.result, rootcause.result));
      pairsAvNeither.push(compareThemeAFPair(hotfix.result, neither.result));
      pairsBvNeither.push(compareThemeAFPair(rootcause.result, neither.result));
    }
  }

  throwIfIssues('テーマAF 本検証の整合性確認に失敗した', issues);
  return { runs, pairsAvB, pairsAvNeither, pairsBvNeither };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

export function summarizeThemeAF(
  runs: ThemeAFRunResult[],
  pairsAvB: ThemeAFPairResult[],
  pairsAvNeither: ThemeAFPairResult[],
  pairsBvNeither: ThemeAFPairResult[],
) {
  const byDifficulty = (difficulty: ThemeAFDifficulty) => {
    const subset = runs.filter((run) => run.difficulty === difficulty);
    const of = (condition: ThemeAFCondition) => subset.filter((run) => run.condition === condition);
    const wins = (condition: ThemeAFCondition) =>
      of(condition).filter((run) => run.status === 'won').length;
    const avgOf = (condition: ThemeAFCondition) => ({
      sprints: average(of(condition).map((run) => run.sprintsPlayed)),
      delivered: average(of(condition).map((run) => run.totalDelivered)),
      incidents: average(of(condition).map((run) => run.incidents)),
      triggerCount: average(of(condition).map((run) => run.triggerCount)),
    });
    return {
      difficulty,
      wins: {
        alwaysHotfix: wins('always-hotfix'),
        alwaysRootcause: wins('always-rootcause'),
        neither: wins('neither'),
        n: THEME_AF_EVAL_SEEDS.length,
      },
      aVsB: summarizePairs(
        pairsAvB.filter((pair) => pair.difficulty === difficulty),
        'always-hotfix',
        'always-rootcause',
      ),
      aVsNeither: summarizePairs(
        pairsAvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-hotfix',
        'neither',
      ),
      bVsNeither: summarizePairs(
        pairsBvNeither.filter((pair) => pair.difficulty === difficulty),
        'always-rootcause',
        'neither',
      ),
      loseReasons: {
        alwaysHotfix: loseReasonDistribution(of('always-hotfix')),
        alwaysRootcause: loseReasonDistribution(of('always-rootcause')),
        neither: loseReasonDistribution(of('neither')),
      },
      averages: {
        alwaysHotfix: avgOf('always-hotfix'),
        alwaysRootcause: avgOf('always-rootcause'),
        neither: avgOf('neither'),
      },
    };
  };

  return {
    easy: byDifficulty('easy'),
    normal: byDifficulty('normal'),
  };
}
