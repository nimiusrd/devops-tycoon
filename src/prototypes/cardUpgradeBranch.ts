/** RI-182: 現行カード1枚の休息強化を、既存level強化と2分岐で比べる。通常ランへは出さない。 */

export const CARD_UPGRADE_BRANCH_CARD = {
  defId: 'copilot',
  name: 'Copilot全員配布',
  focusCost: 2,
} as const;

export const CARD_UPGRADE_BRANCH_TEAM = 'product-t0';

export type UpgradePath = 'none' | 'level' | 'cheap' | 'specialist';
export type BranchId = 'cheap' | 'specialist';
export type WorkMix = 'routine' | 'complex';
export type CardUpgradePhase = 'rest' | 'sprint' | 'done';

export interface CardUpgradeEffects {
  routineThroughput: number;
  complexThroughput: number;
  opsBurden: number;
}

export interface CardUpgradeInstance {
  defId: typeof CARD_UPGRADE_BRANCH_CARD.defId;
  level: number;
  branch: BranchId | null;
  baselineAppliedLevel?: number;
  baselineAppliedByTeam?: Record<string, number>;
  baselineBranchByTeam?: Record<string, BranchId | null>;
}

export type CardUpgradeInput =
  | { type: 'upgrade'; path: 'level' | BranchId }
  | { type: 'skip' }
  | { type: 'begin' }
  | { type: 'play' }
  | { type: 'tick' };

export interface CardUpgradeState {
  version: 1;
  seed: number;
  mix: WorkMix;
  phase: CardUpgradePhase;
  tick: number;
  horizon: number;
  focus: number;
  focusSpent: number;
  opsBurden: number;
  teamId: string;
  card: CardUpgradeInstance;
  played: boolean;
  restResolved: boolean;
  routineQueue: number;
  complexQueue: number;
  routineCleared: number;
  complexCleared: number;
  inputs: CardUpgradeInput[];
}

export interface CardUpgradeProfile {
  path: UpgradePath;
  level: number;
  branch: BranchId | null;
  playCost: number;
  effects: CardUpgradeEffects;
  description: string[];
}

const IDENTITY_EFFECTS: CardUpgradeEffects = {
  routineThroughput: 1,
  complexThroughput: 1,
  opsBurden: 0,
};

const LEVEL_MULTIPLIER = 0.5;
const PLAY_COST_MINIMUM = 1;

export const CARD_UPGRADE_BRANCH_RULE = {
  card: CARD_UPGRADE_BRANCH_CARD,
  restChoices: ['cheap', 'specialist'] as const,
  canChangeBranch: false,
  firstUpgradeLevel: 2,
  existingLevelPath: 'level' as const,
  legacyMissingBranch: null,
};

export const CARD_UPGRADE_BRANCH_COMPARISON = {
  seeds: [1, 2, 3] as const,
  horizon: 6,
  focus: 4,
  mixes: ['routine', 'complex'] as const,
  strategies: ['none', 'level', 'cheap', 'specialist'] as const,
  inflow: {
    routine: { routine: 4, complex: 1 },
    complex: { routine: 1, complex: 4 },
  },
  fixedStrategy: true,
  humanPlaytest: false,
  samePrimaryMetric: 'shipped' as const,
};

const PATH_PROFILES: Record<Exclude<UpgradePath, 'none' | 'level'>, CardUpgradeProfile> = {
  cheap: {
    path: 'cheap',
    level: 2,
    branch: 'cheap',
    playCost: 1,
    effects: { routineThroughput: 3, complexThroughput: 1, opsBurden: 1 },
    description: [
      '低コスト化。定型処理を厚くし、発動コストを1にする',
      '複雑処理は強化前のまま',
      '運営負担は1',
    ],
  },
  specialist: {
    path: 'specialist',
    level: 2,
    branch: 'specialist',
    playCost: 2,
    effects: { routineThroughput: 1, complexThroughput: 3, opsBurden: 3 },
    description: [
      '専門特化。複雑処理を厚くする',
      '発動コストは2のまま。定型処理は基礎と同じ',
      '運営負担は3',
    ],
  },
};

function existingPlayCost(level: number): number {
  const base = Math.max(PLAY_COST_MINIMUM, CARD_UPGRADE_BRANCH_CARD.focusCost);
  return Math.max(PLAY_COST_MINIMUM, base - (level - 1));
}

function existingLevelEffects(level: number): CardUpgradeEffects {
  if (level <= 1) return { routineThroughput: 2, complexThroughput: 1, opsBurden: 1 };
  return { routineThroughput: 3, complexThroughput: 2, opsBurden: 2 };
}

export function isBranchId(value: string): value is BranchId {
  return value === 'cheap' || value === 'specialist';
}

export function normalizeLegacyCard(
  raw: Partial<CardUpgradeInstance> & { defId?: string; level?: number },
): CardUpgradeInstance {
  const branch = raw.branch === 'cheap' || raw.branch === 'specialist' ? raw.branch : null;
  return {
    defId: CARD_UPGRADE_BRANCH_CARD.defId,
    level: raw.level ?? 1,
    branch,
    baselineAppliedLevel: raw.baselineAppliedLevel,
    baselineAppliedByTeam: raw.baselineAppliedByTeam ? { ...raw.baselineAppliedByTeam } : undefined,
    baselineBranchByTeam: raw.baselineBranchByTeam ? { ...raw.baselineBranchByTeam } : undefined,
  };
}

export function resolveCardProfile(card: CardUpgradeInstance): CardUpgradeProfile {
  if (card.branch === 'cheap' || card.branch === 'specialist') {
    const profile = PATH_PROFILES[card.branch];
    return {
      ...profile,
      level: card.level,
      description: [...profile.description],
      effects: { ...profile.effects },
    };
  }
  if (card.level <= 1) {
    return {
      path: 'none',
      level: card.level,
      branch: null,
      playCost: existingPlayCost(card.level),
      effects: { routineThroughput: 2, complexThroughput: 1, opsBurden: 1 },
      description: [
        'コーディング補助 AI を全員に配布',
        '定型タスクは特に捗る',
        '発動コストは2。運営負担は1',
      ],
    };
  }
  const effects = existingLevelEffects(card.level);
  return {
    path: 'level',
    level: card.level,
    branch: null,
    playCost: existingPlayCost(card.level),
    effects,
    description: [
      `既存強化。Lv.${card.level} で効果を一律に伸ばす`,
      `発動コストは${existingPlayCost(card.level)}`,
      `運営負担は${effects.opsBurden}`,
    ],
  };
}

export function combineCardUpgradeEffects(
  base: CardUpgradeEffects,
  added: CardUpgradeEffects,
): CardUpgradeEffects {
  return {
    routineThroughput:
      base.routineThroughput + added.routineThroughput - IDENTITY_EFFECTS.routineThroughput,
    complexThroughput:
      base.complexThroughput + added.complexThroughput - IDENTITY_EFFECTS.complexThroughput,
    opsBurden: base.opsBurden + added.opsBurden,
  };
}

export function composedEffects(state: CardUpgradeState): CardUpgradeEffects {
  if (!state.played) return { ...IDENTITY_EFFECTS };
  return combineCardUpgradeEffects(IDENTITY_EFFECTS, resolveCardProfile(state.card).effects);
}

export function cardUpgradeDescription(card: CardUpgradeInstance): string[] {
  return resolveCardProfile(card).description;
}

function inflowFor(mix: WorkMix): { routine: number; complex: number } {
  return CARD_UPGRADE_BRANCH_COMPARISON.inflow[mix];
}

export function createCardUpgradeBranchPrototype(
  seed: number,
  mix: WorkMix,
  card: CardUpgradeInstance = normalizeLegacyCard({}),
): CardUpgradeState {
  return {
    version: 1,
    seed,
    mix,
    phase: 'rest',
    tick: 0,
    horizon: CARD_UPGRADE_BRANCH_COMPARISON.horizon,
    focus: CARD_UPGRADE_BRANCH_COMPARISON.focus,
    focusSpent: 0,
    opsBurden: 0,
    teamId: CARD_UPGRADE_BRANCH_TEAM,
    card: normalizeLegacyCard(card),
    played: false,
    restResolved: false,
    routineQueue: 0,
    complexQueue: 0,
    routineCleared: 0,
    complexCleared: 0,
    inputs: [],
  };
}

export function viewCardUpgradeBranch(state: CardUpgradeState) {
  const profile = resolveCardProfile(state.card);
  return {
    phase: state.phase,
    mix: state.mix,
    restChoices: [...CARD_UPGRADE_BRANCH_RULE.restChoices],
    canChangeBranch: CARD_UPGRADE_BRANCH_RULE.canChangeBranch,
    restResolved: state.restResolved,
    card: {
      defId: state.card.defId,
      name: CARD_UPGRADE_BRANCH_CARD.name,
      level: state.card.level,
      branch: state.card.branch,
      baselineAppliedByTeam: { ...(state.card.baselineAppliedByTeam ?? {}) },
      baselineBranchByTeam: { ...(state.card.baselineBranchByTeam ?? {}) },
    },
    playCost: profile.playCost,
    effects: { ...profile.effects },
    composed: composedEffects(state),
    description: [...profile.description],
    played: state.played,
    focus: state.focus,
    opsBurden: state.opsBurden,
  };
}

function reject(state: CardUpgradeState): CardUpgradeState {
  return state;
}

function applyBaseline(card: CardUpgradeInstance, teamId: string): void {
  const appliedLevel = card.baselineAppliedByTeam?.[teamId] ?? card.baselineAppliedLevel ?? 0;
  const appliedBranch =
    card.baselineBranchByTeam && teamId in card.baselineBranchByTeam
      ? (card.baselineBranchByTeam[teamId] ?? null)
      : null;
  if (appliedLevel >= card.level && appliedBranch === card.branch) return;
  card.baselineAppliedByTeam = {
    ...(card.baselineAppliedByTeam ?? {}),
    [teamId]: card.level,
  };
  card.baselineBranchByTeam = {
    ...(card.baselineBranchByTeam ?? {}),
    [teamId]: card.branch,
  };
  card.baselineAppliedLevel = card.level;
}

export function applyCardUpgradeBranchInput(
  state: CardUpgradeState,
  input: CardUpgradeInput,
): CardUpgradeState {
  if (state.phase === 'done') return reject(state);

  if (input.type === 'upgrade') {
    if (state.phase !== 'rest' || state.restResolved || state.card.level > 1) return reject(state);
    if (input.path !== 'level' && !isBranchId(input.path)) return reject(state);
    const next = structuredClone(state);
    next.card.level = CARD_UPGRADE_BRANCH_RULE.firstUpgradeLevel;
    next.card.branch = input.path === 'level' ? null : input.path;
    next.restResolved = true;
    next.inputs.push(structuredClone(input));
    return next;
  }

  if (input.type === 'skip') {
    if (state.phase !== 'rest' || state.restResolved) return reject(state);
    const next = structuredClone(state);
    next.restResolved = true;
    next.inputs.push({ type: 'skip' });
    return next;
  }

  if (input.type === 'begin') {
    if (state.phase !== 'rest' || !state.restResolved) return reject(state);
    const next = structuredClone(state);
    next.phase = 'sprint';
    next.inputs.push({ type: 'begin' });
    return next;
  }

  if (input.type === 'play') {
    if (state.phase !== 'sprint' || state.played) return reject(state);
    const profile = resolveCardProfile(state.card);
    if (state.focus < profile.playCost) return reject(state);
    const next = structuredClone(state);
    next.focus -= profile.playCost;
    next.focusSpent += profile.playCost;
    next.played = true;
    applyBaseline(next.card, next.teamId);
    next.opsBurden = composedEffects(next).opsBurden;
    next.inputs.push({ type: 'play' });
    return next;
  }

  if (state.phase !== 'sprint') return reject(state);
  const next = structuredClone(state);
  const inflow = inflowFor(next.mix);
  next.routineQueue += inflow.routine;
  next.complexQueue += inflow.complex;
  const throughput = composedEffects(next);
  const routine = Math.min(next.routineQueue, throughput.routineThroughput);
  const complex = Math.min(next.complexQueue, throughput.complexThroughput);
  next.routineQueue -= routine;
  next.complexQueue -= complex;
  next.routineCleared += routine;
  next.complexCleared += complex;
  next.tick += 1;
  if (next.tick >= next.horizon) next.phase = 'done';
  next.inputs.push({ type: 'tick' });
  return next;
}

export function summarizeCardUpgradeBranch(state: CardUpgradeState) {
  const shipped = state.routineCleared + state.complexCleared;
  const targetShipped = state.mix === 'routine' ? state.routineCleared : state.complexCleared;
  return {
    path: resolveCardProfile(state.card).path,
    level: state.card.level,
    branch: state.card.branch,
    shipped,
    targetShipped,
    routineCleared: state.routineCleared,
    complexCleared: state.complexCleared,
    focusSpent: state.focusSpent,
    opsBurden: state.opsBurden,
    leftoverRoutine: state.routineQueue,
    leftoverComplex: state.complexQueue,
  };
}

export function chooseCardUpgradeAction(
  state: CardUpgradeState,
  strategy: UpgradePath,
): CardUpgradeInput {
  if (state.phase === 'rest' && !state.restResolved) {
    return strategy === 'none' ? { type: 'skip' } : { type: 'upgrade', path: strategy };
  }
  if (state.phase === 'rest') return { type: 'begin' };
  if (!state.played) return { type: 'play' };
  return { type: 'tick' };
}

export interface CardUpgradeRow {
  seed: number;
  mix: WorkMix;
  strategy: UpgradePath;
  initial: CardUpgradeState;
  inputs: CardUpgradeInput[];
  result: ReturnType<typeof summarizeCardUpgradeBranch>;
}

export function compareCardUpgradeBranches(
  seeds: readonly number[] = CARD_UPGRADE_BRANCH_COMPARISON.seeds,
): CardUpgradeRow[] {
  return seeds.flatMap((seed) =>
    CARD_UPGRADE_BRANCH_COMPARISON.mixes.flatMap((mix) =>
      CARD_UPGRADE_BRANCH_COMPARISON.strategies.map((strategy) => {
        const initial = createCardUpgradeBranchPrototype(seed, mix);
        let state = initial;
        let guard = 0;
        while (state.phase !== 'done') {
          if (++guard > 20) throw new Error(`${seed}:${mix}:${strategy}`);
          const next = applyCardUpgradeBranchInput(state, chooseCardUpgradeAction(state, strategy));
          if (next === state) throw new Error(`${seed}:${mix}:${strategy}@${state.phase}`);
          state = next;
        }
        return {
          seed,
          mix,
          strategy,
          initial,
          inputs: state.inputs,
          result: summarizeCardUpgradeBranch(state),
        };
      }),
    ),
  );
}

function uniqueSeedsInOrder(results: readonly CardUpgradeRow[]): number[] {
  const seeds: number[] = [];
  const seen = new Set<number>();
  for (const row of results) {
    if (seen.has(row.seed)) continue;
    seen.add(row.seed);
    seeds.push(row.seed);
  }
  return seeds;
}

export function splitCardUpgradeResults(results: readonly CardUpgradeRow[]) {
  const winnerBySeedMix: { seed: number; mix: WorkMix; winner: BranchId | 'tie' }[] = [];
  const cheapBeatsSpecialist: { seed: number; mix: WorkMix }[] = [];
  const specialistBeatsCheap: { seed: number; mix: WorkMix }[] = [];
  for (const seed of uniqueSeedsInOrder(results)) {
    for (const mix of CARD_UPGRADE_BRANCH_COMPARISON.mixes) {
      const shipped = (strategy: UpgradePath) =>
        results.find((row) => row.seed === seed && row.mix === mix && row.strategy === strategy)!
          .result.shipped;
      const cheap = shipped('cheap');
      const specialist = shipped('specialist');
      const winner = cheap === specialist ? 'tie' : cheap > specialist ? 'cheap' : 'specialist';
      winnerBySeedMix.push({ seed, mix, winner });
      if (cheap > specialist) cheapBeatsSpecialist.push({ seed, mix });
      if (specialist > cheap) specialistBeatsCheap.push({ seed, mix });
    }
  }
  return { winnerBySeedMix, cheapBeatsSpecialist, specialistBeatsCheap };
}

export function cardUpgradeBranchComparison() {
  const results = compareCardUpgradeBranches();
  return {
    conditions: {
      card: { ...CARD_UPGRADE_BRANCH_CARD },
      seeds: [...CARD_UPGRADE_BRANCH_COMPARISON.seeds],
      horizon: CARD_UPGRADE_BRANCH_COMPARISON.horizon,
      focus: CARD_UPGRADE_BRANCH_COMPARISON.focus,
      mixes: [...CARD_UPGRADE_BRANCH_COMPARISON.mixes],
      strategies: [...CARD_UPGRADE_BRANCH_COMPARISON.strategies],
      inflow: {
        routine: { ...CARD_UPGRADE_BRANCH_COMPARISON.inflow.routine },
        complex: { ...CARD_UPGRADE_BRANCH_COMPARISON.inflow.complex },
      },
      restChoices: [...CARD_UPGRADE_BRANCH_RULE.restChoices],
      canChangeBranch: CARD_UPGRADE_BRANCH_RULE.canChangeBranch,
      existingLevel: {
        multiplierPerLevel: LEVEL_MULTIPLIER,
        playCostDropPerLevel: 1,
        playCostMinimum: PLAY_COST_MINIMUM,
        integerBoardStandIn: true,
      },
      profiles: {
        none: resolveCardProfile(normalizeLegacyCard({ level: 1, branch: null })),
        level: resolveCardProfile(normalizeLegacyCard({ level: 2, branch: null })),
        cheap: resolveCardProfile(normalizeLegacyCard({ level: 2, branch: 'cheap' })),
        specialist: resolveCardProfile(normalizeLegacyCard({ level: 2, branch: 'specialist' })),
      },
      legacy: {
        missingBranch: CARD_UPGRADE_BRANCH_RULE.legacyMissingBranch,
        treatedAs: 'level',
      },
      baseline: {
        existingKey: 'baselineAppliedByTeam',
        prototypeAlsoRecords: 'baselineBranchByTeam',
        reason: '分岐は加算副作用をlevelだけでは決めない',
      },
      fixedStrategy: CARD_UPGRADE_BRANCH_COMPARISON.fixedStrategy,
      humanPlaytest: CARD_UPGRADE_BRANCH_COMPARISON.humanPlaytest,
      samePrimaryMetric: CARD_UPGRADE_BRANCH_COMPARISON.samePrimaryMetric,
      metrics: ['shipped', 'targetShipped', 'focusSpent', 'opsBurden'],
    },
    results,
    split: splitCardUpgradeResults(results),
  };
}
