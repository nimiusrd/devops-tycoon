/**
 * テーマV 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 off / no-qa）で行い、globalThis は使わない。
 */

export type ThemeVQaMode = 'off' | 'always-qa' | 'no-qa';

export const THEME_V_QA_COST = 12;
export const THEME_V_QA_BUDGET_REMAINING_MIN_EXCLUSIVE = 15;
export const THEME_V_QA_INCIDENT_RATE_MUL = 0.65;
