/**
 * タイトルの次方針提案は履歴がなくても案内を出し、開始操作を残す（RI-296）。
 */
import { expect, test } from './fixtures';

test('履歴がなくても次方針の案内を出し、普段どおり開始できる', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?seed=next-build-advice');
  await expect(page.getByTestId('title')).toBeVisible();

  const advice = page.getByTestId('next-build-advice');
  await advice.scrollIntoViewIfNeeded();
  await expect(advice).toBeVisible();
  await expect(page.getByTestId('next-build-advice-status')).toHaveText('一般的な試用候補');
  await expect(page.getByTestId('next-build-advice-suggestion')).toContainText('自動テスト強化');
  await expect(page.getByTestId('next-build-advice-summary')).not.toHaveText('');
  await expect(page.getByTestId('next-build-advice-ignore')).toContainText('無視して');

  await page.getByTestId('start-run').click();
  await expect(page.getByTestId('title')).toHaveCount(0);
});
