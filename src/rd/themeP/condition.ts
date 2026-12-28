/**
 * テーマP（恒久レビュー自動化投資）の実験ノブ。
 * 既定は skip-invest。本番 UI / セーブ / 設定画面からは切り替えない。
 */

export const THEME_P_CONDITIONS = [
  'skip-invest',
  'early-invest',
  'early-invest-no-ship-penalty',
] as const;

export type ThemePCondition = (typeof THEME_P_CONDITIONS)[number];

let currentCondition: ThemePCondition = 'skip-invest';

export function isThemePCondition(value: string): value is ThemePCondition {
  return (THEME_P_CONDITIONS as readonly string[]).includes(value);
}

export function getThemePCondition(): ThemePCondition {
  return currentCondition;
}

export function setThemePCondition(condition: ThemePCondition): void {
  currentCondition = condition;
}

export function resetThemePCondition(): void {
  currentCondition = 'skip-invest';
}
