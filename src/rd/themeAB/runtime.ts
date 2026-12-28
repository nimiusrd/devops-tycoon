/**
 * テーマAB 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeABMenu = 'neither' | 'always-pacedown' | 'always-external-qa';

/** Theme Z: 有効四半期の全スプリントで taskCountMul に掛ける固定ノブ。 */
export const THEME_AB_PACEDOWN_TASK_COUNT_MUL = 0.85;

/** Theme Z: ペースダウンのコスト。仕様どおり 0。 */
export const THEME_AB_PACEDOWN_COST = 0;

/** Theme V: 外部 QA 支援の支払額。 */
export const THEME_AB_QA_COST = 12;

/** Theme V: 支払後に残すべき予算の排他下限（budget - 12 > 15 ⇔ budget > 27）。 */
export const THEME_AB_QA_BUDGET_REMAINING_MIN_EXCLUSIVE = 15;

/** Theme V: 有効四半期の全スプリントで incidentRateMul に掛ける固定ノブ。 */
export const THEME_AB_QA_INCIDENT_RATE_MUL = 0.65;

/** 既存カード効果クランプ。カード発動後の再合成で維持する。 */
export const THEME_AB_INCIDENT_RATE_CLAMP_MIN = 0.3;
export const THEME_AB_INCIDENT_RATE_CLAMP_MAX = 3;

export interface ThemeABSprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  pacedownDecided: boolean;
  pacedownActive: boolean;
  pacedownQuarterBefore: number | null;
  pacedownQuarterAfter: number | null;
  qaDecided: boolean;
  qaBought: boolean;
  qaActive: boolean;
  qaQuarterBefore: number | null;
  qaQuarterAfter: number | null;
  modBefore: number;
  modAfter: number;
  mulBefore: number | null;
  mulAfter: number | null;
  passiveMul: number | null;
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

export interface ThemeABInspect {
  menu: ThemeABMenu;
  pacedownCount: number;
  qaCount: number;
  pacedownActive: boolean;
  qaActive: boolean;
  pacedownQuarter: number | null;
  qaQuarter: number | null;
  rngConsumed: boolean;
  rosterIds: string[];
  rosterNextId: number;
  budget: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  incidentRateMul: number | null;
  sprintPassiveIncidentRateMul: number | null;
  lastMulBefore: number | null;
  lastMulAfter: number | null;
  sprintLog: ThemeABSprintLogEntry[];
}
