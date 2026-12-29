/**
 * テーマAF 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeAFMode = 'neither' | 'always-hotfix' | 'always-rootcause';

/** A: 鎮火時に実消費 HP の 50% を返す。 */
export const THEME_AF_HOTFIX_HP_REFUND_RATIO = 0.5;

/** A: 鎮火 1 回ごとに当四半期 incidentRateMul へ掛ける倍率。 */
export const THEME_AF_HOTFIX_RATE_MUL = 1.12;

/** B: 鎮火時の追加シニア HP 消費。 */
export const THEME_AF_ROOTCAUSE_EXTRA_HP = 2;

/** B: 鎮火 1 回ごとに当四半期 incidentRateMul へ掛ける倍率。 */
export const THEME_AF_ROOTCAUSE_RATE_MUL = 0.88;

/** 四半期 incidentRateMul のクランプ下限。 */
export const THEME_AF_RATE_MUL_MIN = 0.3;

/** 四半期 incidentRateMul のクランプ上限。 */
export const THEME_AF_RATE_MUL_MAX = 3.0;

export type ThemeAFChoiceSource = 'firefight' | 'auto-contain';

export interface ThemeAFSprintStartEvent {
  type: 'sprintStart';
  sprintId: string | null;
  q: number;
  idx: number;
  kind: string;
  strat: ThemeAFMode;
  tafMul: number;
  effBefore: number;
  effAfter: number;
}

export interface ThemeAFChoiceEvent {
  type: 'choice';
  sprintId: string | null;
  q: number;
  idx: number;
  tick: number;
  source: ThemeAFChoiceSource;
  strat: ThemeAFMode;
  baseHpCost: number;
  hpDelta: number;
  hpBefore: number;
  hpAfter: number;
  prevMul: number;
  nextMul: number;
  effBefore: number;
  effAfter: number;
  rngBefore: number;
  rngAfter: number;
}

export type ThemeAFAuditEvent = ThemeAFSprintStartEvent | ThemeAFChoiceEvent;

export interface ThemeAFInspect {
  mode: ThemeAFMode;
  tafQuarter: number | null;
  tafIncidentRateMul: number;
  triggerCount: number;
  firefightActivations: number;
  autoContainActivations: number;
  rngConsumed: boolean;
  rosterIds: string[];
  teamRosterIds: string[];
  rosterNextId: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  log: ThemeAFAuditEvent[];
}
