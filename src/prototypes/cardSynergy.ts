/** RI-184: 両方を発動したときだけ定型の自動処理を足す。係数へは再加算しない。2枚目の判断比較も通常ランへは出さない。 */
export type CardId = 'test' | 'ai';
export type SynergyBoard = 'routine' | 'incident' | 'complex';
export type SynergyStrategy = 'none' | 'test' | 'ai' | 'both';
export type SynergyPhase = 'unmet' | 'ready' | 'active';
export type SynergyInput = { type: 'activate'; id: CardId } | { type: 'tick' };
export interface SynergyState {
  version: 1;
  seed: number;
  tick: number;
  horizon: number;
  board: SynergyBoard;
  focus: number;
  focusSpent: number;
  ownedTest: boolean;
  ownedAi: boolean;
  test: boolean;
  ai: boolean;
  routineQueue: number;
  complexQueue: number;
  incidentQueue: number;
  routineCleared: number;
  complexCleared: number;
  incidentCleared: number;
  autoCleared: number;
  inputs: SynergyInput[];
}
export const SYNERGY_RULE = {
  requiredCards: ['test', 'ai'] as const,
  costPerCard: 1,
  autoPerTick: 1,
  autoAddsToCoefficient: false,
  activeBoard: 'routine' as const,
};
export const SYNERGY_COMPARISON = {
  seed: 1,
  horizon: 6,
  focus: 2,
  inflowPerTick: 4,
  boards: ['routine', 'incident', 'complex'] as const,
  strategies: ['none', 'test', 'ai', 'both'] as const,
  fixedStrategy: true,
  humanPlaytest: false,
};
export const SYNERGY_STATUS_TEXT: Record<SynergyPhase, string> = {
  unmet: '未成立。テストとAIを各集中力1で発動',
  ready: '成立。テストとAIは発動済み。この仕事では自動処理なし',
  active: '発動中。定型を1件自動処理',
};
export const SYNERGY_SECOND_CARD = {
  firstCard: 'test' as const,
  secondCard: 'ai' as const,
  seed: SYNERGY_COMPARISON.seed,
  horizon: SYNERGY_COMPARISON.horizon,
  focus: SYNERGY_COMPARISON.focus,
  inflowPerTick: SYNERGY_COMPARISON.inflowPerTick,
  boards: SYNERGY_COMPARISON.boards,
  choices: ['stop', 'pay'] as const,
  fixedStrategy: true,
  humanPlaytest: false,
};
export const SYNERGY_SECOND_CARD_PREVIEW = {
  wouldActive: '2枚目で発動中。定型を1件自動処理',
  wouldReady: '2枚目で成立。この仕事では自動処理なし',
} as const;
export interface SynergyApplyOptions {
  /** 2枚目の係数加算。未指定なら現行どおり両方+1。比較の反実仮想だけ false。 */
  secondCardAddsCoefficient?: boolean;
}
const BASE_ROUTINE = 1;
const CARD_ROUTINE = 1;
const INCIDENT_THROUGHPUT = 1;

function cardActive(state: SynergyState, id: CardId): boolean {
  return id === 'test' ? state.test : state.ai;
}
function laterActivatedCard(state: SynergyState): CardId | null {
  const activations = state.inputs.filter(
    (input): input is { type: 'activate'; id: CardId } => input.type === 'activate',
  );
  return activations.length >= 2 ? activations[1].id : null;
}
export function synergyEstablished(state: SynergyState): boolean {
  return SYNERGY_RULE.requiredCards.every((id) => cardActive(state, id));
}
export function manualRoutine(state: SynergyState, options?: SynergyApplyOptions): number {
  const secondAdds = options?.secondCardAddsCoefficient !== false;
  const later = laterActivatedCard(state);
  const testBonus = state.test && (secondAdds || later !== 'test') ? CARD_ROUTINE : 0;
  const aiBonus = state.ai && (secondAdds || later !== 'ai') ? CARD_ROUTINE : 0;
  return BASE_ROUTINE + testBonus + aiBonus;
}
export function autoRoutine(state: SynergyState): number {
  return state.board === SYNERGY_RULE.activeBoard && synergyEstablished(state)
    ? SYNERGY_RULE.autoPerTick
    : 0;
}
export function synergyPhase(state: SynergyState): SynergyPhase {
  if (!synergyEstablished(state)) return 'unmet';
  return autoRoutine(state) > 0 ? 'active' : 'ready';
}
export function synergyStatusText(state: SynergyState): string {
  return SYNERGY_STATUS_TEXT[synergyPhase(state)];
}
export function createSynergyPrototype(
  seed: number,
  board: SynergyBoard,
  horizon = SYNERGY_COMPARISON.horizon,
): SynergyState {
  return {
    version: 1,
    seed,
    tick: 0,
    horizon,
    board,
    focus: SYNERGY_COMPARISON.focus,
    focusSpent: 0,
    ownedTest: true,
    ownedAi: true,
    test: false,
    ai: false,
    routineQueue: 0,
    complexQueue: 0,
    incidentQueue: 0,
    routineCleared: 0,
    complexCleared: 0,
    incidentCleared: 0,
    autoCleared: 0,
    inputs: [],
  };
}
export function previewSecondCard(state: SynergyState): string | null {
  const activeCount = (state.test ? 1 : 0) + (state.ai ? 1 : 0);
  if (activeCount !== 1 || state.focus < SYNERGY_RULE.costPerCard) return null;
  return state.board === SYNERGY_RULE.activeBoard
    ? SYNERGY_SECOND_CARD_PREVIEW.wouldActive
    : SYNERGY_SECOND_CARD_PREVIEW.wouldReady;
}
export function viewSynergy(state: SynergyState, options?: SynergyApplyOptions) {
  return {
    tick: state.tick,
    horizon: state.horizon,
    board: state.board,
    focus: state.focus,
    owned: { test: state.ownedTest, ai: state.ownedAi },
    active: { test: state.test, ai: state.ai },
    established: synergyEstablished(state),
    manualRoutine: manualRoutine(state, options),
    autoRoutine: autoRoutine(state),
    incidentThroughput: INCIDENT_THROUGHPUT,
    autoCleared: state.autoCleared,
    statusText: synergyStatusText(state),
    secondCardPreview: previewSecondCard(state),
  };
}
export function applySynergyInput(
  state: SynergyState,
  input: SynergyInput,
  options?: SynergyApplyOptions,
): SynergyState {
  if (state.tick >= state.horizon) return state;
  if (input.type === 'activate') {
    const active = cardActive(state, input.id);
    if (active || state.focus < SYNERGY_RULE.costPerCard) return state;
  }
  const next = structuredClone(state);
  if (input.type === 'activate') {
    next.focus -= SYNERGY_RULE.costPerCard;
    next.focusSpent += SYNERGY_RULE.costPerCard;
    if (input.id === 'test') next.test = true;
    else next.ai = true;
  } else {
    next.tick += 1;
    const inflow = SYNERGY_COMPARISON.inflowPerTick;
    next.routineQueue += next.board === 'routine' ? inflow : 0;
    next.complexQueue += next.board === 'complex' ? inflow : 0;
    next.incidentQueue += next.board === 'incident' ? inflow : 0;
    const auto = Math.min(next.routineQueue, autoRoutine(next));
    next.routineQueue -= auto;
    next.autoCleared += auto;
    next.routineCleared += auto;
    const manual = Math.min(next.routineQueue, manualRoutine(next, options));
    next.routineQueue -= manual;
    next.routineCleared += manual;
    const complex = Math.min(next.complexQueue, manualRoutine(next, options));
    next.complexQueue -= complex;
    next.complexCleared += complex;
    const incident = Math.min(next.incidentQueue, INCIDENT_THROUGHPUT);
    next.incidentQueue -= incident;
    next.incidentCleared += incident;
  }
  next.inputs.push(structuredClone(input));
  return next;
}
export function summarizeSynergy(state: SynergyState) {
  return {
    test: state.test,
    ai: state.ai,
    routineCleared: state.routineCleared,
    complexCleared: state.complexCleared,
    incidentCleared: state.incidentCleared,
    autoCleared: state.autoCleared,
    focusSpent: state.focusSpent,
    netValue:
      state.routineCleared + state.complexCleared + state.incidentCleared - state.focusSpent,
  };
}
export interface SynergyRow {
  board: SynergyBoard;
  seed: number;
  strategy: SynergyStrategy;
  initial: SynergyState;
  inputs: SynergyInput[];
  result: ReturnType<typeof summarizeSynergy>;
}
export function compareSynergyStrategies(): SynergyRow[] {
  const plans = SYNERGY_COMPARISON.boards.flatMap((board) =>
    SYNERGY_COMPARISON.strategies.map((strategy) => ({ board, strategy })),
  );
  return plans.map(({ board, strategy }) => {
    const initial = createSynergyPrototype(SYNERGY_COMPARISON.seed, board);
    let state = initial;
    const cards: CardId[] =
      strategy === 'both' ? ['test', 'ai'] : strategy === 'none' ? [] : [strategy];
    for (const id of cards) state = applySynergyInput(state, { type: 'activate', id });
    while (state.tick < state.horizon) state = applySynergyInput(state, { type: 'tick' });
    return {
      board,
      seed: SYNERGY_COMPARISON.seed,
      strategy,
      initial,
      inputs: state.inputs,
      result: summarizeSynergy(state),
    };
  });
}
export function splitSynergyResults(results: readonly SynergyRow[]) {
  const beatsSingleAndNone: SynergyBoard[] = [];
  const losesToSingleOrNone: SynergyBoard[] = [];
  const autoClearedWhenBoth: Record<SynergyBoard, number> = {
    routine: 0,
    incident: 0,
    complex: 0,
  };
  for (const board of SYNERGY_COMPARISON.boards) {
    const net = (strategy: SynergyStrategy) =>
      results.find((row) => row.board === board && row.strategy === strategy)!.result.netValue;
    const both = net('both');
    const beats = both > net('test') && both > net('ai') && both > net('none');
    (beats ? beatsSingleAndNone : losesToSingleOrNone).push(board);
    autoClearedWhenBoth[board] = results.find(
      (row) => row.board === board && row.strategy === 'both',
    )!.result.autoCleared;
  }
  return { beatsSingleAndNone, losesToSingleOrNone, autoClearedWhenBoth };
}
export function synergyComparison() {
  const results = compareSynergyStrategies();
  return {
    conditions: {
      seed: SYNERGY_COMPARISON.seed,
      horizon: SYNERGY_COMPARISON.horizon,
      focus: SYNERGY_COMPARISON.focus,
      inflowPerTick: SYNERGY_COMPARISON.inflowPerTick,
      requiredCards: [...SYNERGY_RULE.requiredCards],
      costPerCard: SYNERGY_RULE.costPerCard,
      costForBoth: SYNERGY_RULE.costPerCard * SYNERGY_RULE.requiredCards.length,
      autoPerTick: SYNERGY_RULE.autoPerTick,
      autoAddsToCoefficient: SYNERGY_RULE.autoAddsToCoefficient,
      activeBoard: SYNERGY_RULE.activeBoard,
      boards: [...SYNERGY_COMPARISON.boards],
      strategies: [...SYNERGY_COMPARISON.strategies],
      fixedStrategy: SYNERGY_COMPARISON.fixedStrategy,
      humanPlaytest: SYNERGY_COMPARISON.humanPlaytest,
    },
    results,
    split: splitSynergyResults(results),
  };
}
export type SecondCardChoice = (typeof SYNERGY_SECOND_CARD.choices)[number];
export interface SecondCardRow {
  board: SynergyBoard;
  seed: number;
  choice: SecondCardChoice;
  secondCardAddsCoefficient: boolean;
  statusAtDecision: string;
  previewAtDecision: string | null;
  statusAfterChoice: string;
  initial: SynergyState;
  inputs: SynergyInput[];
  result: ReturnType<typeof summarizeSynergy>;
}
function playSecondCard(
  board: SynergyBoard,
  choice: SecondCardChoice,
  secondCardAddsCoefficient: boolean,
): SecondCardRow {
  const options = { secondCardAddsCoefficient };
  const initial = createSynergyPrototype(
    SYNERGY_SECOND_CARD.seed,
    board,
    SYNERGY_SECOND_CARD.horizon,
  );
  let state = applySynergyInput(
    initial,
    { type: 'activate', id: SYNERGY_SECOND_CARD.firstCard },
    options,
  );
  const statusAtDecision = synergyStatusText(state);
  const previewAtDecision = previewSecondCard(state);
  if (choice === 'pay') {
    state = applySynergyInput(
      state,
      { type: 'activate', id: SYNERGY_SECOND_CARD.secondCard },
      options,
    );
  }
  const statusAfterChoice = synergyStatusText(state);
  while (state.tick < state.horizon) state = applySynergyInput(state, { type: 'tick' }, options);
  return {
    board,
    seed: SYNERGY_SECOND_CARD.seed,
    choice,
    secondCardAddsCoefficient,
    statusAtDecision,
    previewAtDecision,
    statusAfterChoice,
    initial,
    inputs: state.inputs,
    result: summarizeSynergy(state),
  };
}
export function compareSecondCardChoices(): SecondCardRow[] {
  return SYNERGY_SECOND_CARD.boards.flatMap((board) =>
    SYNERGY_SECOND_CARD.choices.map((choice) => playSecondCard(board, choice, true)),
  );
}
export function compareSecondCardCounterfactual(): SecondCardRow[] {
  return SYNERGY_SECOND_CARD.boards.map((board) => playSecondCard(board, 'pay', false));
}
function secondCardRow(
  rows: readonly SecondCardRow[],
  board: SynergyBoard,
  choice: SecondCardChoice,
) {
  return rows.find((row) => row.board === board && row.choice === choice)!;
}
export function splitSecondCardGains(
  current: readonly SecondCardRow[],
  counterfactual: readonly SecondCardRow[],
) {
  const payBeatsStop: SynergyBoard[] = [];
  const stopBeatsPay: SynergyBoard[] = [];
  const counterfactualPayBeatsStop: SynergyBoard[] = [];
  const counterfactualStopBeatsPay: SynergyBoard[] = [];
  const gains = {} as Record<
    SynergyBoard,
    { net: number; cleared: number; auto: number; coefficient: number }
  >;
  for (const board of SYNERGY_SECOND_CARD.boards) {
    const stop = secondCardRow(current, board, 'stop').result;
    const pay = secondCardRow(current, board, 'pay').result;
    const withoutCoeff = counterfactual.find((row) => row.board === board)!.result;
    const cleared = (row: typeof stop) =>
      row.routineCleared + row.complexCleared + row.incidentCleared;
    const net = pay.netValue - stop.netValue;
    (net > 0 ? payBeatsStop : stopBeatsPay).push(board);
    const counterNet = withoutCoeff.netValue - stop.netValue;
    (counterNet > 0 ? counterfactualPayBeatsStop : counterfactualStopBeatsPay).push(board);
    gains[board] = {
      net,
      cleared: cleared(pay) - cleared(stop),
      auto: pay.autoCleared - stop.autoCleared,
      coefficient: cleared(pay) - cleared(withoutCoeff),
    };
  }
  return {
    payBeatsStop,
    stopBeatsPay,
    counterfactualPayBeatsStop,
    counterfactualStopBeatsPay,
    gains,
  };
}
export function secondCardComparison() {
  const results = compareSecondCardChoices();
  const counterfactual = compareSecondCardCounterfactual();
  return {
    conditions: {
      seed: SYNERGY_SECOND_CARD.seed,
      horizon: SYNERGY_SECOND_CARD.horizon,
      focus: SYNERGY_SECOND_CARD.focus,
      inflowPerTick: SYNERGY_SECOND_CARD.inflowPerTick,
      firstCard: SYNERGY_SECOND_CARD.firstCard,
      secondCard: SYNERGY_SECOND_CARD.secondCard,
      costPerCard: SYNERGY_RULE.costPerCard,
      boards: [...SYNERGY_SECOND_CARD.boards],
      choices: [...SYNERGY_SECOND_CARD.choices],
      statusAtDecision: SYNERGY_STATUS_TEXT.unmet,
      previewByBoard: {
        routine: SYNERGY_SECOND_CARD_PREVIEW.wouldActive,
        incident: SYNERGY_SECOND_CARD_PREVIEW.wouldReady,
        complex: SYNERGY_SECOND_CARD_PREVIEW.wouldReady,
      },
      fixedStrategy: SYNERGY_SECOND_CARD.fixedStrategy,
      humanPlaytest: SYNERGY_SECOND_CARD.humanPlaytest,
    },
    results,
    counterfactual,
    split: splitSecondCardGains(results, counterfactual),
  };
}
