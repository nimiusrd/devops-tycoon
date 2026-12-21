/** 介入が記録した実対象IDと直接結果を、HTMLティッカーで識別する（#682）。 */
import {
  advanceCurrentSprintToReviewQueue,
  beginPublicSprint,
  expandSprintInterventionsIfCollapsed,
  expect,
  test,
  type PublicGameWindow,
} from './fixtures';

const VIEWPORTS = [
  { name: 'phone-se', width: 320, height: 568 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  for (const viewport of VIEWPORTS) {
    test(`${viewport.name}/${reducedMotion}: 割り込みレビューの実対象IDと処理結果を表示する（#682）`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion });
      await beginPublicSprint(page, { seed: 'ops', difficulty: 'normal' });
      await advanceCurrentSprintToReviewQueue(page, 2);
      await expandSprintInterventionsIfCollapsed(page);
      await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
      const beforeDelivered = await page.evaluate(
        () => (window as PublicGameWindow).game!.getState().sprint!.metrics.delivered,
      );
      await page.getByTestId('action-interruptReview').click();
      const after = await page.evaluate(() => (window as PublicGameWindow).game!.getState());
      const event = after.sprint!.events.findLast(
        (entry) => entry.kind === 'intervention' && entry.effect.actionId === 'interruptReview',
      );
      if (event?.kind !== 'intervention' || !event.effect.affectedTaskIds?.length) {
        throw new Error('割り込みレビューの実対象IDが記録されていない');
      }
      const ids = event.effect.affectedTaskIds;
      const result = `PR ${ids.map((id) => `#${id}`).join('・')} を処理`;
      const ticker = page.getByTestId('event-ticker');
      const summary = page.getByTestId('event-ticker-summary');
      await expect(ticker).toHaveAttribute('data-feedback-held', 'true');
      const summaryText = await summary.innerText();
      if (!/点火!|延焼!|自動鎮火|コンボ途切れ/.test(summaryText)) {
        await expect(summary).toContainText(result);
        await expect(summary).not.toContainText(/出荷|納品|期限|機能完成|実行完了/);
      }
      await page.getByTestId('event-ticker-heading').click();
      const list = page.getByTestId('event-ticker-list');
      await expect(list).toContainText(result);
      await expect(list).not.toContainText(/出荷|納品|期限|機能完成|実行完了/);
      expect(after.sprint!.metrics.delivered).toBeGreaterThanOrEqual(beforeDelivered);
      await page.clock.runFor(2600);
      await expect(ticker).toHaveAttribute('data-feedback-held', 'false');
      await expect(list).toContainText(result);
    });
  }
}
