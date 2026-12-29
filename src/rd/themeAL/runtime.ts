/**
 * テーマAL 実験定数。本番 UI からは呼ばない。
 * オプトインは RunEngine の明示設定（既定 neither）で行い、globalThis は使わない。
 */

/** 排他メニュー。neither は origin/main と同一経路。 */
export type ThemeALMode = 'neither' | 'ai-all-in' | 'always-pacedown';

/** A: 当四半期の aiAdoptionShare 上限。既存仕様の上限。 */
export const THEME_AL_AI_ADOPTION_SHARE = 1;

/** A: 当四半期の incidentRateMul 倍率。Hard 難易度の既存上げ幅。 */
export const THEME_AL_INCIDENT_RATE_MUL = 1.25;

/** B: Theme Z。当四半期の taskCountMul 倍率。 */
export const THEME_AL_PACEDOWN_TASK_COUNT_MUL = 0.85;

export interface ThemeALSprintLogEntry {
  sprintId: string | null;
  quarter: number;
  index: number;
  kind: string;
  strat: ThemeALMode;
  decided: boolean;
  talAActive: boolean;
  talZActive: boolean;
  aiQuarter: number | null;
  pacedownQuarter: number | null;
  modBefore: number;
  modAfter: number;
  shareBefore: number;
  shareAfter: number;
  incidentBefore: number;
  incidentAfter: number;
  codingSpeed: number;
  codingSpeedBefore: number;
  taskCountBaseline: number;
  budgetBefore: number;
  budgetAfterBlock: number;
  rngBefore: number;
  rngAfterBlock: number;
  rosterBefore: string;
  rosterAfterBlock: string;
}

export interface ThemeALInspect {
  mode: ThemeALMode;
  aiAllInSprintCount: number;
  pacedownSprintCount: number;
  talAiQuarter: number | null;
  talPacedownQuarter: number | null;
  rngConsumed: boolean;
  rosterIds: string[];
  rosterNextId: number;
  budget: number;
  quarterNumber: number;
  sprintIndexInQuarter: number;
  sprintLog: ThemeALSprintLogEntry[];
}
