/**
 * テーマAH 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeAHMode = 'neither' | 'always-emergency-leave' | 'always-pacedown';

/** A: 発動 HP しきい値（seniorHp < 65）。 */
export const THEME_AH_LEAVE_HP_THRESHOLD = 65;

/** A: 支払額。 */
export const THEME_AH_LEAVE_COST = 12;

/** A: 予算排他下限（budget > 27）。 */
export const THEME_AH_LEAVE_BUDGET_MIN_EXCLUSIVE = 27;

/** A: シニア HP 回復量。 */
export const THEME_AH_LEAVE_HP_RECOVER = 25;

/** A: シニア HP 上限。 */
export const THEME_AH_LEAVE_HP_CAP = 100;

/** B: Theme Z。有効四半期の全スプリントで taskCountMul に掛ける固定ノブ。 */
export const THEME_AH_PACEDOWN_TASK_COUNT_MUL = 0.85;

/** B: ペースダウンのコスト。仕様どおり 0。 */
export const THEME_AH_PACEDOWN_COST = 0;

export interface ThemeAHSprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  strat: ThemeAHMode;
  hpBefore: number;
  hpAfter: number;
  budgetBefore: number;
  budgetAfter: number;
  leaveFired: boolean;
  hpRecovered: number;
  hpWasted: number;
  costPaid: number;
  leaveQuarterBefore: number | null;
  leaveQuarterAfter: number | null;
  pacedownDecided: boolean;
  pacedownActive: boolean;
  pacedownQuarterBefore: number | null;
  pacedownQuarterAfter: number | null;
  modBefore: number;
  modAfter: number;
  rosterIdsBefore: string[];
  rosterIdsAfter: string[];
  rosterNextIdBefore: number;
  rosterNextIdAfter: number;
  rngBefore: number;
  rngAfter: number;
  taskCountBaseline: number | null;
  taskCountFinal: number | null;
  bossTaskFloor: number;
}

export interface ThemeAHInspect {
  mode: ThemeAHMode;
  leaveCount: number;
  pacedownQuarterCount: number;
  pacedownActiveSprintCount: number;
  leaveQuarter: number | null;
  pacedownQuarter: number | null;
  rngConsumed: boolean;
  rosterIds: string[];
  teamRosterIds: string[];
  rosterNextId: number;
  budget: number;
  seniorHp: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  sprintLog: ThemeAHSprintLogEntry[];
}
