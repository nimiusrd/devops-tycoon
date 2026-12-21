/**
 * データ駆動定義の公開エントリ。
 *
 * カード、介入、レリック、イベント、ボス、OKRテンプレート、進化、難易度、メンバーを
 * 宣言的に定義する。バランス調整は各ファイルの編集で完結する。
 */
export { CARD_DEFS, getCard, RARITY_LABEL, RARITY_WEIGHT } from './cards';
export { ACTION_DEFS, getAction } from './actions';
export { ACTION_CONTENT_DEFS } from './actions';
export { ACTION_IDS } from './actionIds';
export { ACHIEVEMENT_DEFS, ACHIEVEMENT_IDS } from './achievements';
export type { AchievementDef } from './achievements';
export { RELIC_DEFS, getRelic } from './relics';
export { EVENT_DEFS, getEvent, effectiveKind } from './events';
export type { EventDef, EventChoice, EventOutcome } from './events';
export { FOLLOW_UP_EVENT_DEFS, GIANT_PR_EVENT_ID, GIANT_PR_FOLLOW_UP_DELAY } from './eventFollowUp';
export type { GiantPrFollowUpState, GiantPrOriginChoice } from './eventFollowUp';
export { BOSS_DEFS } from './bosses';
export { getBoss, getBossPlayerDescription } from './bossDisplay';
export { FALLBACK_OKR_TEMPLATE_ID, getOkrTemplateByBossId, OKR_TEMPLATES } from './okrTemplates';
export { EVOLUTION_NODES, getEvolutionNode, BRANCH_LABEL } from './evolution';
export {
  DAILY_RUN_DIFFICULTY,
  DAILY_RUN_TRIALS,
  DIFFICULTY_DEFS,
  DIFFICULTY_ORDER,
  getDifficulty,
  TRIAL_DEFS,
  getTrial,
} from './difficulties';
export { TRAIT_DEFS, getTrait, foldTraitModifiers } from './traits';
export {
  MEMBER_NAMES,
  STARTER_ARCHETYPES,
  STARTER_DEFAULT_AI_ARCHETYPE_ID,
  RECRUIT_ARCHETYPES,
} from './members';
export { CONTENT_CATALOG, validateContentCatalog } from './contentCatalog';
export type {
  ContentCatalog,
  ContentCatalogEntry,
  ContentCatalogValidationError,
} from './contentCatalog';
export * from './assets';
export * from './balance';
