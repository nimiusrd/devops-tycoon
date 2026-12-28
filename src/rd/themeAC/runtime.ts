/**
 * テーマAC 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeACMode = 'neither' | 'always-pacedown' | 'always-temp-reviewer';

/** Theme Z: 有効四半期の全スプリントで taskCountMul に掛ける固定ノブ。 */
export const THEME_AC_PACEDOWN_TASK_COUNT_MUL = 0.85;

/** Theme Z: ペースダウンのコスト。仕様どおり 0。 */
export const THEME_AC_PACEDOWN_COST = 0;

/** Theme T: 臨時契約メンバー ID。 */
export const THEME_AC_TEMP_ID = 'theme-t-temp';

/** Theme T: 臨時契約の支払額。 */
export const THEME_AC_TEMP_COST = 10;

/** Theme T: 契約判定の予算排他下限（budget > 25）。 */
export const THEME_AC_TEMP_BUDGET_MIN_EXCLUSIVE = 25;

export interface ThemeACSprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  pacedownDecided: boolean;
  pacedownActive: boolean;
  pacedownQuarterBefore: number | null;
  pacedownQuarterAfter: number | null;
  modBefore: number;
  modAfter: number;
  zBudgetBefore: number;
  zBudgetAfter: number;
  tempRentedThisQuarterBefore: boolean;
  tempBought: boolean;
  tempPresentAfter: boolean;
  tempAssignment: string | null;
  tempAiAssigned: boolean | null;
  tempOnLeave: boolean | null;
  tBudgetBefore: number;
  tBudgetAfter: number;
  rosterIdsBefore: string[];
  rosterIdsAfter: string[];
  rosterNextIdBefore: number;
  rosterNextIdAfter: number;
  rngBefore: number;
  rngAfter: number;
  taskCountBaseline: number | null;
  taskCountFinal: number | null;
  bossTaskFloor: number;
  difficulty: string;
}

export interface ThemeACInspect {
  mode: ThemeACMode;
  pacedownCount: number;
  tempCount: number;
  pacedownActive: boolean;
  pacedownQuarter: number | null;
  tempRentedThisQuarter: boolean;
  tempPresent: boolean;
  rngConsumed: boolean;
  rosterIds: string[];
  teamRosterIds: string[];
  rosterNextId: number;
  budget: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  sprintLog: ThemeACSprintLogEntry[];
}
