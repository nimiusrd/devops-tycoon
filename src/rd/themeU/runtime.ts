/**
 * テーマU 実験ランタイム。既定は off。本番 UI からは呼ばない。
 * 参照差分の globalThis フラグと同じ判定タイミング・効果だけを持つ。
 */

export type ThemeUOncallMode = 'off' | 'always-oncall' | 'no-oncall';

export const THEME_U_ONCALL_COST = 12;
export const THEME_U_ONCALL_BUDGET_REMAINING_MIN_EXCLUSIVE = 15;

let themeUOncallMode: ThemeUOncallMode = 'off';
let themeUOncallActive = false;

export function setThemeUOncallMode(mode: ThemeUOncallMode): void {
  themeUOncallMode = mode;
  if (mode !== 'always-oncall') themeUOncallActive = false;
}

export function getThemeUOncallMode(): ThemeUOncallMode {
  return themeUOncallMode;
}

export function setThemeUOncallActive(active: boolean): void {
  themeUOncallActive = active;
}

export function isThemeUOncallActive(): boolean {
  return themeUOncallActive;
}

export function resetThemeURuntime(): void {
  themeUOncallMode = 'off';
  themeUOncallActive = false;
}
