/**
 * テーマPのスプリント開始フック。
 *
 * skip-invest では引数をそのまま返し、盤面・RNG・係数を一切変えない。
 * 投資条件だけ q1-s1 の追加負荷と、次スプリント以降のレビュー消耗軽減を載せる。
 *
 * 係数の対応:
 * - 出荷 → taskCountMul
 * - q1-s1 の消耗 / 以降のレビュー消耗 → reviewHpCostMul
 *   （レビュー 1 件あたりのシニア体力消費。自動鎮火の seniorHpCostMul には掛けない）
 */
import type { CardEffects } from '../../sim/types';
import type { SprintModifierDelta } from '../../sim/run/types';
import { getThemePCondition } from './condition';

const Q1_S1_ID = 'q1-s1';
const INVEST_TASK_COUNT_MUL = 0.75;
const INVEST_REVIEW_WEAR_MUL = 1.25;
const PERMANENT_REVIEW_WEAR_MUL = 0.75;

export function themePSprintModifiers(
  sprintId: string | null,
  modifiers: SprintModifierDelta,
): SprintModifierDelta {
  const condition = getThemePCondition();
  if (condition === 'skip-invest') return modifiers;
  if (sprintId !== Q1_S1_ID) return modifiers;
  if (condition === 'early-invest-no-ship-penalty') return modifiers;
  return {
    ...modifiers,
    taskCountMul: (modifiers.taskCountMul ?? 1) * INVEST_TASK_COUNT_MUL,
  };
}

export function applyThemePReviewWear(sprintId: string | null, cardEffects: CardEffects): void {
  const condition = getThemePCondition();
  if (condition === 'skip-invest') return;
  const mul = sprintId === Q1_S1_ID ? INVEST_REVIEW_WEAR_MUL : PERMANENT_REVIEW_WEAR_MUL;
  cardEffects.reviewHpCostMul *= mul;
}
