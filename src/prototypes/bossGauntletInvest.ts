import { BOSS_DEFS } from '../data/bosses';
import { getCard } from '../data/cards';
import { activeIncidents, applyAction, isFirefightUrgent, tasksInLane } from '../sim/actions';
import { applyDeckBaseline, deckEffects } from '../sim/cards';
import { createOrgState } from '../sim/org';
import { evaluateBoss, evaluateLose } from '../sim/outcome';
import { createRng, createRngFromState, getRngState } from '../sim/rng';
import { withBossEffects } from '../sim/run/effects';
import { computeInfraCost } from '../sim/run/sprintBaselineBuild';
import type { RunTotals } from '../sim/run/types';
import { createSprint, resolveSprintConfig, stepSprint, summarizeSprint } from '../sim/sprint';
import type { CardInstance, OrgState, SprintState } from '../sim/types';

/**
 * RI-267 再試作: 取得費を揃えた固定ビルドで、危機条件ごとの得意不得意と
 * 資源配分の反転を実simで比較する。通常ラン・UI・保存・ruleset には接続しない。
 */
export const INVEST_RULESET = 'ri267-sim-v2';
export const INVEST_BUILDS = ['rush', 'guard', 'response'] as const;
export type InvestBuild = (typeof INVEST_BUILDS)[number];
export const INVEST_CONDITIONS = ['ship', 'audit', 'mixed', 'three'] as const;
export type InvestCondition = (typeof INVEST_CONDITIONS)[number];
export const INVEST_ORDERS: Record<InvestCondition, readonly string[]> = {
  ship: ['big-release', 'major-incident'],
  audit: ['major-incident', 'security-audit'],
  mixed: ['big-release', 'security-audit'],
  three: ['big-release', 'major-incident', 'security-audit'],
};
export const INVEST_CARDS: Record<InvestBuild, readonly string[]> = {
  rush: ['claude-code', 'hire-senior', 'feature-flags'],
  guard: ['auto-test', 'docs', 'static-analysis'],
  response: ['auto-test', 'docs', 'pair-programming'],
};

export interface InvestImport {
  version: 2;
  build: InvestBuild;
  org: OrgState;
  policies: CardInstance[];
  shopCost: number;
  budgetCents: number;
  reserveUses: 1;
  recoveryUses: 1;
}
export interface InvestRules {
  taskCount: number;
  maxTicks: number;
  tickCostCents: number;
  recoveryCostCents: number;
  recoveryHp: number;
  startHp: number;
}
export const INVEST_RULES: Readonly<InvestRules> = {
  taskCount: 36,
  maxTicks: 120,
  tickCostCents: 5,
  recoveryCostCents: 800,
  recoveryHp: 20,
  startHp: 55,
};
export type InvestInput = 'tick' | 'interruptReview' | 'firefight' | 'reserve' | 'recover' | 'skip';
export interface InvestBattle {
  boss: string;
  cleared: boolean;
  reason: string | null;
  ticks: number;
  delivered: number;
  done: number;
  rework: number;
  incidents: number;
  spread: number;
  costCents: number;
  before: OrgState;
  after: OrgState;
}
export interface InvestState {
  mode: 'boss-gauntlet-invest-prototype';
  version: 2;
  ruleset: typeof INVEST_RULESET;
  seed: string;
  build: InvestBuild;
  condition: InvestCondition;
  rules: InvestRules;
  phase: 'battle' | 'between' | 'won' | 'lost';
  stage: number;
  org: OrgState;
  budgetCents: number;
  reserveUsed: boolean;
  recoveryUsed: boolean;
  recoveryCostCents: number;
  sprint: SprintState;
  tick: number;
  rngState: number;
  battleStart: OrgState;
  battleStartBudgetCents: number;
  battles: InvestBattle[];
  inputs: InvestInput[];
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
    .join(',')}}`;
}

export function shopCostOf(build: InvestBuild): number {
  return INVEST_CARDS[build].reduce((sum, id) => sum + (getCard(id)?.cost ?? 0), 0);
}

export function investPreset(build: InvestBuild, startHp = INVEST_RULES.startHp): InvestImport {
  if (!INVEST_BUILDS.includes(build)) throw new Error('unknown build');
  const policies = INVEST_CARDS[build].map((defId) => ({
    defId,
    level: 2,
    baselineAppliedLevel: 2,
  }));
  const org = {
    ...createOrgState('default', true),
    aiDependency: 40,
    aiLiteracy: 65,
    testCoverage: 40,
    documentation: 40,
    quality: 45,
    securityLevel: 50,
    morale: 65,
    seniorHp: startHp,
    techDebt: 22,
  };
  applyDeckBaseline(org, deckEffects(policies));
  return {
    version: 2,
    build,
    org,
    policies,
    shopCost: shopCostOf(build),
    budgetCents: 6000,
    reserveUses: 1,
    recoveryUses: 1,
  };
}

export function validateInvestImport(value: unknown): value is InvestImport {
  if (!value || typeof value !== 'object' || !('build' in value)) return false;
  if (!INVEST_BUILDS.includes(value.build as InvestBuild)) return false;
  const preset = investPreset(value.build as InvestBuild);
  return canonical(value) === canonical(preset);
}

function validateRules(rules: InvestRules): boolean {
  return (
    canonical(Object.keys(rules).sort()) === canonical(Object.keys(INVEST_RULES).sort()) &&
    Object.values(rules).every(Number.isSafeInteger) &&
    rules.taskCount >= 1 &&
    rules.taskCount <= 100 &&
    rules.maxTicks >= 1 &&
    rules.maxTicks <= 360 &&
    rules.tickCostCents >= 0 &&
    rules.tickCostCents <= 1000 &&
    rules.recoveryCostCents >= 0 &&
    rules.recoveryCostCents <= 6000 &&
    rules.recoveryHp >= 0 &&
    rules.recoveryHp <= 100 &&
    rules.startHp >= 1 &&
    rules.startHp <= 100
  );
}

function orderOf(condition: InvestCondition): readonly string[] {
  return INVEST_ORDERS[condition];
}

function startBattle(
  state: Pick<
    InvestState,
    'seed' | 'build' | 'condition' | 'stage' | 'org' | 'budgetCents' | 'rules'
  >,
) {
  const battleStart = structuredClone(state.org);
  const battleStartBudgetCents = state.budgetCents;
  const bossId = orderOf(state.condition)[state.stage];
  const effects = withBossEffects(
    deckEffects(investPreset(state.build, state.rules.startHp).policies),
    bossId,
  );
  const budgetCents =
    state.budgetCents - 100 * computeInfraCost(state.org.aiDependency, 0.1, effects.infraCostMul);
  const boss = BOSS_DEFS.find((entry) => entry.id === bossId)!;
  const rng = createRng(`${state.seed}:battle:${state.stage}`);
  const sprint = createSprint(
    resolveSprintConfig('default', {
      taskCount: Math.max(1, Math.round(state.rules.taskCount * boss.taskCountMul)),
      codingSlots: 4,
      maxTicks: state.rules.maxTicks,
      minCompleteTick: 0,
      focusMax: 8,
    }),
    state.org,
    rng,
    effects,
  );
  return {
    battleStart,
    battleStartBudgetCents,
    budgetCents,
    sprint,
    tick: 0,
    rngState: getRngState(rng),
    phase: 'battle' as const,
  };
}

export function createInvestGauntlet(
  imported: unknown,
  seed: string,
  condition: InvestCondition,
  rules: InvestRules = { ...INVEST_RULES },
): InvestState {
  if (!imported || typeof imported !== 'object' || !('build' in imported)) {
    throw new Error('invalid fixed build import');
  }
  const build = imported.build as InvestBuild;
  if (!INVEST_BUILDS.includes(build)) throw new Error('invalid fixed build import');
  if (canonical(imported) !== canonical(investPreset(build, rules.startHp))) {
    throw new Error('invalid fixed build import');
  }
  if (
    typeof seed !== 'string' ||
    !seed.length ||
    seed.length > 100 ||
    !INVEST_CONDITIONS.includes(condition) ||
    !validateRules(rules)
  ) {
    throw new Error('invalid setup');
  }
  const setup = {
    seed,
    build,
    condition,
    stage: 0,
    org: structuredClone((imported as InvestImport).org),
    budgetCents: (imported as InvestImport).budgetCents,
    rules: structuredClone(rules),
  };
  return {
    ...setup,
    ...startBattle(setup),
    mode: 'boss-gauntlet-invest-prototype',
    version: 2,
    ruleset: INVEST_RULESET,
    reserveUsed: false,
    recoveryUsed: false,
    recoveryCostCents: 0,
    battles: [],
    inputs: [],
  };
}

function lossReason(state: InvestState) {
  const result = summarizeSprint(state.sprint, state.org);
  const totals: RunTotals = {
    delivered: result.delivered,
    done: result.done,
    rework: result.rework,
    incidents: result.incidents,
    contained: result.contained,
    spread: result.spread,
    aiAssisted: state.sprint.metrics.aiAssistedCompleted,
    completed: result.done,
    reviewQueuePeak: result.reviewQueueMax,
    maxCombo: result.maxCombo,
  };
  return evaluateLose(state.org, totals, state.budgetCents / 100);
}

function finishBattle(state: InvestState): void {
  const result = summarizeSprint(state.sprint, state.org);
  const reason = lossReason(state);
  const bossId = orderOf(state.condition)[state.stage];
  const boss = BOSS_DEFS.find((entry) => entry.id === bossId)!;
  const cleared = !reason && evaluateBoss({ boss, result, org: state.org, bossTargetMul: 1 });
  state.battles.push({
    boss: bossId,
    cleared,
    reason: reason ?? (cleared ? null : result.timedOut ? 'timedOut' : 'bossFailed'),
    ticks: state.tick,
    delivered: result.delivered,
    done: result.done,
    rework: result.rework,
    incidents: result.incidents,
    spread: result.spread,
    costCents: state.battleStartBudgetCents - state.budgetCents,
    before: structuredClone(state.battleStart),
    after: structuredClone(state.org),
  });
  const last = state.stage === orderOf(state.condition).length - 1;
  state.phase = cleared ? (last ? 'won' : 'between') : 'lost';
}

export function applyInvestInput(state: InvestState, input: InvestInput): InvestState {
  if (state.phase === 'won' || state.phase === 'lost') return state;
  const next = structuredClone(state);
  if (state.phase === 'between') {
    if (input !== 'recover' && input !== 'skip') return state;
    if (input === 'recover') {
      if (state.recoveryUsed || state.budgetCents <= state.rules.recoveryCostCents) return state;
      next.org.seniorHp = Math.min(100, next.org.seniorHp + next.rules.recoveryHp);
      next.budgetCents -= next.rules.recoveryCostCents;
      next.recoveryUsed = true;
      next.recoveryCostCents += next.rules.recoveryCostCents;
    }
    next.stage += 1;
    Object.assign(next, startBattle(next));
  } else {
    if (
      input !== 'tick' &&
      input !== 'interruptReview' &&
      input !== 'firefight' &&
      input !== 'reserve'
    )
      return state;
    const rng = createRngFromState(state.rngState);
    if (input !== 'tick') {
      if (input === 'reserve' && state.reserveUsed) return state;
      const action = input === 'reserve' ? 'overtime' : input;
      const result = applyAction(action, next.sprint, next.org, rng, next.tick);
      if (!result.ok) return state;
      if (input === 'reserve') next.reserveUsed = true;
    } else {
      next.tick += 1;
      next.budgetCents -= next.rules.tickCostCents;
      stepSprint(next.sprint, next.org, rng, next.tick);
      if (next.sprint.complete) finishBattle(next);
    }
    next.rngState = getRngState(rng);
  }
  if (next.phase === 'battle' && next.budgetCents <= 0) finishBattle(next);
  next.inputs.push(input);
  return next;
}

export function summarizeInvest(state: InvestState) {
  return {
    phase: state.phase,
    condition: state.condition,
    battles: structuredClone(state.battles),
    totalCostCents: investPreset(state.build, state.rules.startHp).budgetCents - state.budgetCents,
    recoveryCostCents: state.recoveryCostCents,
    budgetCents: state.budgetCents,
    reserveUsed: state.reserveUsed,
    recoveryUsed: state.recoveryUsed,
    techDebt: state.org.techDebt,
    rewardEligible: false as const,
    metaReward: 0 as const,
    dailyReward: 0 as const,
  };
}

export function saveInvestGauntlet(state: InvestState): string {
  return JSON.stringify(state);
}

export function restoreInvestGauntlet(json: string): InvestState | null {
  try {
    if (json.length > 1_000_000) return null;
    const saved = JSON.parse(json) as InvestState;
    if (
      !saved ||
      saved.mode !== 'boss-gauntlet-invest-prototype' ||
      saved.version !== 2 ||
      saved.ruleset !== INVEST_RULESET ||
      !Array.isArray(saved.inputs) ||
      saved.inputs.length > 2000
    )
      return null;
    let state = createInvestGauntlet(
      investPreset(saved.build, saved.rules.startHp),
      saved.seed,
      saved.condition,
      saved.rules,
    );
    for (const input of saved.inputs) {
      const next = applyInvestInput(state, input);
      if (next === state) return null;
      state = next;
    }
    return canonical(state) === canonical(saved) ? state : null;
  } catch {
    return null;
  }
}

export interface InvestPolicy {
  reserve: 'first' | 'later' | 'never';
  recovery: 'recover' | 'skip';
  contain: 'always' | 'never';
}

export function runInvestPolicy(state: InvestState, policy: InvestPolicy): InvestState {
  while (state.phase === 'battle' || state.phase === 'between') {
    if (state.phase === 'between') {
      const next = applyInvestInput(state, policy.recovery);
      state = next === state ? applyInvestInput(state, 'skip') : next;
      continue;
    }
    if (
      !state.reserveUsed &&
      state.tick === 0 &&
      ((policy.reserve === 'first' && state.stage === 0) ||
        (policy.reserve === 'later' && state.stage > 0))
    )
      state = applyInvestInput(state, 'reserve');
    if (policy.contain === 'always') {
      if (activeIncidents(state.sprint).length > 0 && isFirefightUrgent(state.sprint))
        state = applyInvestInput(state, 'firefight');
      else if (tasksInLane(state.sprint, 'review').length >= 4)
        state = applyInvestInput(state, 'interruptReview');
    }
    state = applyInvestInput(state, 'tick');
  }
  return state;
}
