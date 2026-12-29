/**
 * テーマAN 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeANMode = 'neither' | 'junior-shadowing' | 'always-pacedown';

/** A: 後半 s4〜s6 の reviewHpCostMul 倍率。レビュアー 1→2 の既存式 1/(1+0.15) ≒ 0.8696。 */
export const THEME_AN_REVIEW_HP_RELIEF = 0.87;

/** A: シャドーイングのコスト。仕様どおり 0。 */
export const THEME_AN_SHADOW_COST = 0;

/** B: Theme Z。ペースダウンの taskCountMul 倍率。 */
export const THEME_AN_PACEDOWN_TASK_MUL = 0.85;

/** B: Theme Z のコスト。仕様どおり 0。 */
export const THEME_AN_PACEDOWN_COST = 0;

export interface ThemeANRosterMemberLog {
  id: string;
  rank: string;
  implementation: number;
  review: number;
  aiMastery: number;
  assignment: string;
  onLeave: boolean;
  aiAssigned: boolean;
  traits: string[];
  index: number;
}

export interface ThemeANSprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  strat: ThemeANMode;
  decided: boolean;
  tanA: boolean;
  tanZActive: boolean;
  tanShadowQuarterBefore: number | null;
  tanShadowQuarterAfter: number | null;
  tanPacedownQuarterBefore: number | null;
  tanPacedownQuarterAfter: number | null;
  taskCountMulBefore: number;
  taskCountMulAfter: number;
  taskCountBaseline: number;
  front: boolean;
  back: boolean;
  frontApplied: boolean;
  backApplied: boolean;
  traineeId: string | null;
  traineeRank: string | null;
  traineeLane: string | null;
  codingSpeedBefore: number;
  codingSpeedAfter: number;
  codingSlotsBefore: number;
  codingSlotsAfter: number;
  reviewEffBefore: number;
  reviewEffAfter: number;
  reviewBefore: number;
  reviewAfter: number;
  budgetBefore: number;
  budgetAfter: number;
  seniorHp: number;
  rosterMembers: ThemeANRosterMemberLog[];
  rosterIdsBefore: string[];
  rosterIdsAfter: string[];
  rosterNextIdBefore: number;
  rosterNextIdAfter: number;
  aiAssignedBefore: boolean[];
  aiAssignedAfter: boolean[];
  assignmentBefore: string[];
  assignmentAfter: string[];
  aiAdoptionShareBefore: number;
  aiAdoptionShareAfter: number;
  rngBefore: number;
  rngAfter: number;
}

export interface ThemeANInspect {
  mode: ThemeANMode;
  frontAppliedCount: number;
  backAppliedCount: number;
  pacedownSprintCount: number;
  tanShadowQuarter: number | null;
  tanPacedownQuarter: number | null;
  rngConsumed: boolean;
  rosterIds: string[];
  rosterNextId: number;
  budget: number;
  seniorHp: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  sprintLog: ThemeANSprintLogEntry[];
}
