/**
 * RI-293 次比較: 要約の表示密度、changed 文言、終端デッキからの研修方針提案、
 * 登録入口の提示契約を隔離で比べる。本番 UI・保存・ruleset には接続しない。
 */
import { DIFFICULTY_DEFS } from '../data/difficulties';
import { diagnosisView } from '../sim/diagnosis';
import { winView } from '../sim/outcome';
import { MAX_PREFERRED_CARDS, unlockedContent, type MetaState } from '../state/meta';
import {
  NOT_CARRIED,
  resolveContentStatus,
  type BuildHistoryEntry,
  type ContentStatus,
  type EvolutionStatus,
  type ResolvedBuildSummary,
} from './buildHistory';

export type SummaryDensity = 'compact' | 'detailed';
export type StatusLabelPolicy = 'code' | 'short' | 'explanatory';
export type PreferredProposalPolicy = 'start-only' | 'terminal-unlocked';
export type RegisterSource = 'result' | 'replay-list';

export interface BuildSummaryView {
  density: SummaryDensity;
  title: string;
  lines: readonly string[];
  /** 密度に関わらず終端デッキの定義ID集合。識別用。 */
  identityCardIds: readonly string[];
  outcomeLabel: string;
  lineCount: number;
  charCount: number;
  /** compact では落とす詳細。 */
  omits: readonly string[];
}

export interface PreferredProposal {
  policy: PreferredProposalPolicy;
  preferredCardIds: readonly string[];
  excluded: {
    retiredOrUnknown: readonly string[];
    locked: readonly string[];
    overCap: readonly string[];
  };
  /**
   * 終端デッキを開始の研修方針へ写すと、完成構成の一部貸与に見える。
   * start-only は常に false。
   */
  looksLikeLending: boolean;
}

export interface RegisterPromptView {
  source: RegisterSource;
  headline: string;
  namePlaceholder: string;
  /** 同じリプレイを再登録すると名前だけ更新できる。 */
  canRenameExisting: boolean;
  /** リザルト入口は直前の終端をその場で見せられる。一覧は保存済み要約のみ。 */
  showsLiveTerminal: boolean;
  notCarriedNote: string;
  historyVsReplayNote: string;
}

const SHORT_STATUS: Record<ContentStatus | EvolutionStatus, string> = {
  current: '現行',
  changed: '定義変更',
  retired: '廃止',
  unknown: '不明',
  present: 'あり',
};

const EXPLANATORY_STATUS: Record<ContentStatus | EvolutionStatus, string> = {
  current: '記録時の定義と現行カタログが一致',
  changed: '記録時と現行で名前・効果などが違う',
  retired: '現行カタログに無い（廃止または未収録）',
  unknown: '記録時定義が無く、一致も変更も言えない',
  present: '現行カタログに進化ノードがある',
};

const COMPACT_OMITS = [
  'cardLevels',
  'cardStatus',
  'relicDetails',
  'rosterTraits',
  'rulesetFingerprint',
  'startPreferred',
] as const;

function outcomeLabelOf(summary: ResolvedBuildSummary): string {
  if (summary.outcome.status === 'won' && summary.outcome.winType) {
    return winView(summary.outcome.winType).label;
  }
  return diagnosisView(summary.outcome.diagnosis).label;
}

function difficultyLabel(id: ResolvedBuildSummary['difficulty']): string {
  return DIFFICULTY_DEFS[id]?.label ?? id;
}

function joinNames(items: readonly { name: string }[], empty: string): string {
  return items.length > 0 ? items.map((item) => item.name).join('、') : empty;
}

/** 履歴エントリを一覧・詳細向けの読み取り行へ変換する。保存形式は変えない。 */
export function presentBuildSummary(
  entry: BuildHistoryEntry,
  density: SummaryDensity,
): BuildSummaryView {
  const resolved = resolveContentStatus(entry.summary);
  const outcomeLabel = outcomeLabelOf(resolved);
  const identityCardIds = resolved.cards.map((card) => card.defId);
  const title = entry.name;
  if (density === 'compact') {
    const lines = [
      `${outcomeLabel} / ${difficultyLabel(resolved.difficulty)} / seed ${resolved.seed}`,
      `施策 ${resolved.cards.length}種（${joinNames(resolved.cards, 'なし')}）`,
      `進化 ${resolved.evolution.length} / 編成 ${resolved.roster.length}人 / レリック ${resolved.relics.length}`,
    ];
    return {
      density,
      title,
      lines,
      identityCardIds,
      outcomeLabel,
      lineCount: lines.length,
      charCount: [...lines.join('\n')].length,
      omits: [...COMPACT_OMITS],
    };
  }
  const lines = [
    `${outcomeLabel}（${resolved.outcome.status}） / ${difficultyLabel(resolved.difficulty)}`,
    `seed ${resolved.seed} / 試練 ${resolved.trials.length > 0 ? resolved.trials.join(',') : 'なし'} / ${resolved.sprintsPlayed}スプリント`,
    `ruleset ${resolved.ruleset ? `v${resolved.ruleset.version}` : '不明'}`,
    ...resolved.cards.map(
      (card) =>
        `施策 ${card.name} ×${card.count} Lv${card.maxLevel} [${contentStatusLabel(card.status, 'short')}]`,
    ),
    ...resolved.relics.map(
      (relic) => `レリック ${relic.name} [${contentStatusLabel(relic.status, 'short')}]`,
    ),
    ...resolved.evolution.map(
      (node) => `進化 ${node.name} [${contentStatusLabel(node.status, 'short')}]`,
    ),
    ...resolved.roster.map(
      (member) =>
        `編成 ${member.name} ${member.rank} Lv${member.level} ${member.assignment}${member.traits.length ? ` (${member.traits.join(',')})` : ''}`,
    ),
    `開始へ引き継がない: ${NOT_CARRIED.join(', ')}`,
    `開始の研修方針: ${(resolved.start?.preferredCardIds ?? []).join(',') || 'なし'}`,
  ];
  return {
    density,
    title,
    lines,
    identityCardIds,
    outcomeLabel,
    lineCount: lines.length,
    charCount: [...lines.join('\n')].length,
    omits: [],
  };
}

/** changed など閲覧時ステータスの文言。履歴へは保存しない。 */
export function contentStatusLabel(
  status: ContentStatus | EvolutionStatus,
  policy: StatusLabelPolicy,
): string {
  if (policy === 'code') return status;
  if (policy === 'short') return SHORT_STATUS[status];
  return EXPLANATORY_STATUS[status];
}

/**
 * 開始レシピの研修方針をどう埋めるか。
 * terminal-unlocked は終端デッキを開始条件へ写すため貸与に近づく。
 */
export function proposePreferredCards(
  entry: BuildHistoryEntry,
  meta: MetaState,
  policy: PreferredProposalPolicy,
): PreferredProposal {
  if (policy === 'start-only') {
    return {
      policy,
      preferredCardIds: [...(entry.summary.start?.preferredCardIds ?? [])],
      excluded: { retiredOrUnknown: [], locked: [], overCap: [] },
      looksLikeLending: false,
    };
  }
  const resolved = resolveContentStatus(entry.summary);
  const unlocked = unlockedContent(meta).cards;
  const retiredOrUnknown: string[] = [];
  const locked: string[] = [];
  const candidates: string[] = [];
  for (const card of resolved.cards) {
    if (card.status === 'retired' || card.status === 'unknown') {
      retiredOrUnknown.push(card.defId);
      continue;
    }
    if (!unlocked.has(card.defId)) {
      locked.push(card.defId);
      continue;
    }
    candidates.push(card.defId);
  }
  const unique = [...new Set(candidates)].sort((a, b) => a.localeCompare(b));
  const preferredCardIds = unique.slice(0, MAX_PREFERRED_CARDS);
  const overCap = unique.slice(MAX_PREFERRED_CARDS);
  return {
    policy,
    preferredCardIds,
    excluded: { retiredOrUnknown, locked, overCap },
    looksLikeLending: preferredCardIds.length > 0,
  };
}

/** 登録入口の提示だけを返す。画面・保存には接続しない。 */
export function presentRegisterPrompt(
  source: RegisterSource,
  suggestedName: string,
): RegisterPromptView {
  return {
    source,
    headline:
      source === 'result' ? 'この会社ビルドに名前を付けて残す' : 'リプレイから会社ビルドを残す',
    namePlaceholder: suggestedName,
    canRenameExisting: true,
    showsLiveTerminal: source === 'result',
    notCarriedNote: `開始時は ${NOT_CARRIED.join('・')} を引き継ぎません（貸与しません）。`,
    historyVsReplayNote:
      '履歴はリプレイ10件上限と別に最大20件。元リプレイが消えても要約は残り、壊れた参照は外します。',
  };
}

export interface BuildHistoryPresentationComparison {
  seed: string;
  density: {
    compact: Pick<BuildSummaryView, 'lineCount' | 'charCount' | 'omits' | 'outcomeLabel'>;
    detailed: Pick<BuildSummaryView, 'lineCount' | 'charCount' | 'omits' | 'outcomeLabel'>;
    sameIdentity: boolean;
  };
  statusLabels: Record<StatusLabelPolicy, Record<ContentStatus | EvolutionStatus, string>>;
  preferred: {
    startOnly: PreferredProposal;
    terminalUnlocked: PreferredProposal;
  };
  register: {
    result: RegisterPromptView;
    replayList: RegisterPromptView;
  };
  decision: {
    density: SummaryDensity;
    statusLabelList: StatusLabelPolicy;
    statusLabelDetail: StatusLabelPolicy;
    preferred: PreferredProposalPolicy;
    reason: string;
  };
}

/** 同じ履歴エントリで密度・文言・研修方針・登録入口を並べる。 */
export function compareBuildHistoryPresentation(
  entry: BuildHistoryEntry,
  meta: MetaState,
): BuildHistoryPresentationComparison {
  const compact = presentBuildSummary(entry, 'compact');
  const detailed = presentBuildSummary(entry, 'detailed');
  const statuses = [
    'current',
    'changed',
    'retired',
    'unknown',
    'present',
  ] as const satisfies readonly (ContentStatus | EvolutionStatus)[];
  const statusLabels = {
    code: Object.fromEntries(statuses.map((s) => [s, contentStatusLabel(s, 'code')])),
    short: Object.fromEntries(statuses.map((s) => [s, contentStatusLabel(s, 'short')])),
    explanatory: Object.fromEntries(statuses.map((s) => [s, contentStatusLabel(s, 'explanatory')])),
  } as BuildHistoryPresentationComparison['statusLabels'];
  const startOnly = proposePreferredCards(entry, meta, 'start-only');
  const terminalUnlocked = proposePreferredCards(entry, meta, 'terminal-unlocked');
  return {
    seed: entry.summary.seed,
    density: {
      compact: {
        lineCount: compact.lineCount,
        charCount: compact.charCount,
        omits: compact.omits,
        outcomeLabel: compact.outcomeLabel,
      },
      detailed: {
        lineCount: detailed.lineCount,
        charCount: detailed.charCount,
        omits: detailed.omits,
        outcomeLabel: detailed.outcomeLabel,
      },
      sameIdentity:
        compact.identityCardIds.length === detailed.identityCardIds.length &&
        compact.identityCardIds.every((id, index) => id === detailed.identityCardIds[index]) &&
        compact.outcomeLabel === detailed.outcomeLabel,
    },
    statusLabels,
    preferred: { startOnly, terminalUnlocked },
    register: {
      result: presentRegisterPrompt('result', entry.name),
      replayList: presentRegisterPrompt('replay-list', entry.name),
    },
    decision: {
      density: 'compact',
      statusLabelList: 'short',
      statusLabelDetail: 'explanatory',
      preferred: 'start-only',
      reason:
        '一覧は compact+short で識別（勝敗・施策集合）を保ち、詳細だけ explanatory と強化レベルを出す。終端デッキを研修方針へ写すと貸与に見えるため start-only を維持する。登録入口はリザルト／一覧とも同じ addBuildHistory 契約で、本番UI接続は保留。',
    },
  };
}
