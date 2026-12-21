/** RI-296。提案結果を開始画面向けの表示文へ変換する。開始条件は変えない。 */
import { getCard } from '../data/cards';
import { defaultMeta, type MetaState } from '../state/meta';
import type { ReplayBlob } from '../state/replay';
import { recommendNextBuild, type NextBuildRecommendation } from './nextBuildRecommendation';

export type NextBuildAdviceStatus = 'general' | 'recorded-alternative' | 'all-tried';

export interface NextBuildAdviceView {
  status: NextBuildAdviceStatus;
  statusLabel: string;
  headline: string;
  summary: string;
  suggestionLabel: string | null;
  decision: string | null;
  tradeoff: string | null;
  cardNames: readonly string[];
  unlockNotes: readonly string[];
  referencedReplayIds: readonly string[];
  ignoreHint: string;
}

const IGNORE_HINT = '提案は任意です。無視して、選んだ開始条件のまま始められます。';
const HEADLINE = '次に試す運営方針';

function cardNamesOf(ids: readonly string[]): string[] {
  return ids.map((id) => getCard(id)?.name ?? id);
}

function templateLabel(ids: readonly string[]): string {
  return cardNamesOf(ids).join('＋');
}

function unlockNotesOf(recommendation: NextBuildRecommendation): string[] {
  return recommendation.unlocks.map((unlock) => {
    const cardName = getCard(unlock.contentId)?.name ?? unlock.contentId;
    const requirement = unlock.requires ? `前提実績の達成後、` : '';
    return `「${cardName}」は未解放です。${requirement}メタショップの「${unlock.label}」（${unlock.cost} pt）で通常プールへ加えられます。`;
  });
}

function generalAdvice(recommendation: NextBuildRecommendation | null): NextBuildAdviceView {
  const fallbackCards = ['auto-test', 'static-analysis'] as const;
  const cardIds = recommendation?.template.cardIds ?? fallbackCards;
  return {
    status: 'general',
    statusLabel: '一般的な試用候補',
    headline: HEADLINE,
    summary:
      '参照できる決着記録が足りないため、個人の操作傾向は推定せず、一般的な候補を出しています。',
    suggestionLabel: templateLabel(cardIds),
    decision: recommendation?.template.decision ?? '自動テストと静的解析に投資し、手戻りを抑える',
    tradeoff: recommendation?.template.tradeoff ?? '整備に集中力を使い、短期の実装速度が落ちる',
    cardNames: cardNamesOf(cardIds),
    unlockNotes: recommendation ? unlockNotesOf(recommendation) : [],
    referencedReplayIds: [],
    ignoreHint: IGNORE_HINT,
  };
}

function alternativeAdvice(recommendation: NextBuildRecommendation): NextBuildAdviceView {
  if (recommendation.basis.kind !== 'recorded-alternative') {
    return generalAdvice(recommendation);
  }
  const recorded = templateLabel(recommendation.basis.recordedCardIds);
  const suggested = templateLabel(recommendation.template.cardIds);
  const replayIds = recommendation.basis.replayIds;
  const replayNote =
    replayIds.length > 0 ? `記録 ${replayIds.join('、')} では` : '参照した記録では';
  return {
    status: 'recorded-alternative',
    statusLabel: '履歴に基づく未経験候補',
    headline: HEADLINE,
    summary: `${replayNote}「${recorded}」を確認できました。まだ同じ終端デッキで確認できない「${suggested}」を提案します。操作の上手さや勝利確率は推定していません。`,
    suggestionLabel: suggested,
    decision: recommendation.template.decision,
    tradeoff: recommendation.template.tradeoff,
    cardNames: cardNamesOf(recommendation.template.cardIds),
    unlockNotes: unlockNotesOf(recommendation),
    referencedReplayIds: [...replayIds],
    ignoreHint: IGNORE_HINT,
  };
}

function allTriedAdvice(): NextBuildAdviceView {
  return {
    status: 'all-tried',
    statusLabel: '未経験候補なし',
    headline: HEADLINE,
    summary:
      '参照した決着記録では、用意した両方の方針テンプレートを確認できました。新しい未経験候補はありません。',
    suggestionLabel: null,
    decision: null,
    tradeoff: null,
    cardNames: [],
    unlockNotes: [],
    referencedReplayIds: [],
    ignoreHint: IGNORE_HINT,
  };
}

function safeRecommend(
  replays: readonly ReplayBlob[],
  meta: MetaState,
): NextBuildRecommendation | null {
  try {
    return recommendNextBuild(replays, meta);
  } catch {
    try {
      return recommendNextBuild([], defaultMeta());
    } catch {
      return null;
    }
  }
}

/**
 * 履歴0件・一部経験済み・全経験済みのいずれでも、空にならない表示を返す。
 * 入力の記録やメタは更新しない。
 */
export function presentNextBuildAdvice(
  replays: readonly ReplayBlob[] | null | undefined,
  meta: MetaState | null | undefined,
): NextBuildAdviceView {
  const safeReplays = Array.isArray(replays) ? replays : [];
  const safeMeta = meta ?? defaultMeta();
  const recommendation = safeRecommend(safeReplays, safeMeta);
  if (!recommendation) {
    const probed = safeRecommend([], safeMeta);
    return probed ? allTriedAdvice() : generalAdvice(null);
  }
  return recommendation.basis.kind === 'recorded-alternative'
    ? alternativeAdvice(recommendation)
    : generalAdvice(recommendation);
}
