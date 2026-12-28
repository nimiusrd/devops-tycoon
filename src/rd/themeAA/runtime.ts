/**
 * テーマAA 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeAAMenu = 'neither' | 'always-pacedown' | 'always-oncall';

/** Theme Z: 有効四半期の全スプリントで taskCountMul に掛ける固定ノブ。 */
export const THEME_AA_PACEDOWN_TASK_COUNT_MUL = 0.85;

/** Theme Z: ペースダウンのコスト。仕様どおり 0。 */
export const THEME_AA_PACEDOWN_COST = 0;

/** Theme U: オンコール外注の支払額。 */
export const THEME_AA_ONCALL_COST = 12;

/** Theme U: 支払後に残すべき予算の排他下限（budget - 12 > 15 ⇔ budget > 27）。 */
export const THEME_AA_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE = 15;

export interface ThemeAASprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  pacedownDecided: boolean;
  pacedownActive: boolean;
  pacedownQuarterBefore: number | null;
  pacedownQuarterAfter: number | null;
  oncallDecided: boolean;
  oncallBought: boolean;
  oncallActive: boolean;
  oncallQuarterBefore: number | null;
  oncallQuarterAfter: number | null;
  modBefore: number;
  modAfter: number;
  budgetBefore: number;
  budgetAfter: number;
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

export interface ThemeAAInspect {
  menu: ThemeAAMenu;
  pacedownCount: number;
  oncallCount: number;
  pacedownActive: boolean;
  oncallActive: boolean;
  pacedownQuarter: number | null;
  oncallQuarter: number | null;
  rngConsumed: boolean;
  rosterIds: string[];
  rosterNextId: number;
  budget: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  sprintLog: ThemeAASprintLogEntry[];
}
