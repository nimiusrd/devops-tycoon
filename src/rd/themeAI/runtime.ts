/**
 * テーマAI 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeAIMode = 'neither' | 'always-junior-oncall' | 'always-oncall';

/** A: 当番成立時の Incident 自動鎮火 HP 倍率。 */
export const THEME_AI_JUNIOR_HP_MUL = 0.5;

/** A: 当番のコスト。仕様どおり 0。 */
export const THEME_AI_JUNIOR_COST = 0;

/** B: Theme U。有料オンコールの支払額。 */
export const THEME_AI_ONCALL_COST = 12;

/** B: Theme U。契約条件 `budget - 12 > 15`（すなわち budget > 27）。 */
export const THEME_AI_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE = 15;

/** B: Theme U。有効中の Incident 自動鎮火 HP 倍率。 */
export const THEME_AI_ONCALL_HP_MUL = 0;

export interface ThemeAIRosterMemberLog {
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

export interface ThemeAISprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  strat: ThemeAIMode;
  decided: boolean;
  taiJuniorActive: boolean;
  tuOncallActive: boolean;
  tuBought: boolean;
  dutyId: string | null;
  dutyRank: string | null;
  dutyLane: string | null;
  incidentHpMul: number;
  codingSpeedBefore: number;
  codingSpeedAfter: number;
  codingSlotsBefore: number;
  codingSlotsAfter: number;
  reviewEfficiencyBefore: number;
  reviewEfficiencyAfter: number;
  budgetBefore: number;
  budgetAfter: number;
  seniorHp: number;
  rosterMembers: ThemeAIRosterMemberLog[];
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
  taiJuniorQuarterBefore: number | null;
  taiJuniorQuarterAfter: number | null;
  tuOncallQuarterBefore: number | null;
  tuOncallQuarterAfter: number | null;
}

export interface ThemeAIInspect {
  mode: ThemeAIMode;
  dutySprintCount: number;
  oncallPurchaseCount: number;
  taiJuniorQuarter: number | null;
  tuOncallQuarter: number | null;
  incidentHpMul: number;
  rngConsumed: boolean;
  rosterIds: string[];
  rosterNextId: number;
  budget: number;
  seniorHp: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  sprintLog: ThemeAISprintLogEntry[];
}
