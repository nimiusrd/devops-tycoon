/**
 * テーマZ 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 baseline）で行い、globalThis は使わない。
 */

export type ThemeZPacedownMode = 'baseline' | 'always-pacedown';

/** 有効四半期の全スプリントで taskCountMul に掛ける固定ノブ。 */
export const THEME_Z_TASK_COUNT_MUL = 0.85;

/** ペースダウンのコスト。仕様どおり 0。 */
export const THEME_Z_PACEDOWN_COST = 0;

export interface ThemeZSprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  decided: boolean;
  active: boolean;
  pacedownQuarterBefore: number | null;
  pacedownQuarterAfter: number | null;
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
