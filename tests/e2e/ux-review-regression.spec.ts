/**
 * UI/UX レビューで繰り返し見てきた回帰を、主要幅で固定する。
 *
 * 既に別スペックが担うもの（スプリント結果の初見 CTA、編成ダイアログの
 * Escape 復帰、予算確認の取消、介入詳細の Escape）は重複させない。
 * ここではリプレイ帯の下での主操作、出来事の行数変化、文化掲示と
 * 会社プロフィールの開閉に絞る。
 */
import type { Locator, Page } from '@playwright/test';
import type { GameHandle } from '../../src/game';
import { REPLAY_SCHEMA_VERSION } from '../../src/state/replay';
import { beginCurrentSetupSprint, expect, test } from './fixtures';

type GameWindow = Window & { game: GameHandle };

const CTA_VIEWPORTS = [
  { name: '320', width: 320, height: 568 },
  { name: '390', width: 390, height: 844 },
  { name: '699', width: 699, height: 800 },
  { name: '700', width: 700, height: 800 },
  { name: '1280', width: 1280, height: 800 },
] as const;

const LAYOUT_VIEWPORTS = [
  { name: '320', width: 320, height: 568 },
  { name: '390', width: 390, height: 844 },
  { name: '700', width: 700, height: 800 },
  { name: '1280', width: 1280, height: 800 },
] as const;

const MIN_TOUCH = 44;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function settleLayout(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/** スクロール量を含めず、開閉で要素自体が押し出されたかを見る。 */
async function readBox(page: Page, testId: string): Promise<Box> {
  return page.getByTestId(testId).evaluate((element) => {
    const target = element instanceof HTMLElement ? element : null;
    if (!target) throw new Error('矩形を測れない');
    let x = 0;
    let y = 0;
    let node: HTMLElement | null = target;
    while (node) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null;
    }
    return { x, y, width: target.offsetWidth, height: target.offsetHeight };
  });
}

function expectUnshifted(before: Box, after: Box, label: string): void {
  expect(Math.abs(after.x - before.x), `${label} の x`).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after.y - before.y), `${label} の y`).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after.width - before.width), `${label} の幅`).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after.height - before.height), `${label} の高さ`).toBeLessThanOrEqual(0.5);
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra, `${label} の横溢れ`).toBeLessThanOrEqual(1);
}

async function expectFocusedTrigger(page: Page, testId: string, label: string): Promise<void> {
  const trigger = page.getByTestId(testId);
  await expect(trigger, label).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName ?? ''), label)
    .not.toBe('BODY');
}

/** リプレイ帯の下へ寄せてから、画面内・非重複・中央ヒットを確認する。 */
async function assertReplayHit(
  locator: Locator,
  label: string,
  options?: { minTouch?: boolean },
): Promise<void> {
  await expect(locator, label).toBeVisible();
  const hit = await locator.evaluate((element) => {
    const banner = document.querySelector('[data-testid="replay-mode-banner"]');
    const bannerBottom = banner?.getBoundingClientRect().bottom ?? 0;
    const scrollParent = (node: Element): HTMLElement | null => {
      let current = node.parentElement;
      while (current) {
        const overflow = getComputedStyle(current).overflowY;
        if (/(auto|scroll)/.test(overflow) && current.scrollHeight > current.clientHeight + 1) {
          return current;
        }
        current = current.parentElement;
      }
      return null;
    };
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    let rect = element.getBoundingClientRect();
    if (rect.top < bannerBottom - 0.5) {
      const delta = rect.top - (bannerBottom + 8);
      const scroller = scrollParent(element);
      if (scroller) scroller.scrollTop += delta;
      else window.scrollBy(0, delta);
      rect = element.getBoundingClientRect();
    }
    const bannerRect = banner?.getBoundingClientRect();
    const overlapsBanner =
      bannerRect !== undefined &&
      rect.left < bannerRect.right - 0.5 &&
      rect.right > bannerRect.left + 0.5 &&
      rect.top < bannerRect.bottom - 0.5 &&
      rect.bottom > bannerRect.top + 0.5;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const top = document.elementFromPoint(cx, cy);
    const bannerEl = banner instanceof HTMLElement ? banner : null;
    return {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      overlapsBanner,
      hitsSelf: top instanceof Node && (top === element || element.contains(top)),
      hitTag: top instanceof Element ? top.tagName : '',
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bannerOverflow: bannerEl ? bannerEl.scrollWidth - bannerEl.clientWidth : 0,
    };
  });
  expect(hit.top, `${label} の上端`).toBeGreaterThanOrEqual(-0.5);
  expect(hit.left, `${label} の左端`).toBeGreaterThanOrEqual(-0.5);
  expect(hit.right, `${label} の右端`).toBeLessThanOrEqual(hit.viewportWidth + 0.5);
  expect(hit.bottom, `${label} の下端`).toBeLessThanOrEqual(hit.viewportHeight + 0.5);
  expect(hit.overlapsBanner, `${label} がリプレイ帯と重なっている`).toBe(false);
  expect(hit.hitsSelf, `${label} の中央ヒット (${hit.hitTag})`).toBe(true);
  if (options?.minTouch !== false) {
    expect(hit.width, `${label} のタップ幅`).toBeGreaterThanOrEqual(MIN_TOUCH);
    expect(hit.height, `${label} のタップ高さ`).toBeGreaterThanOrEqual(MIN_TOUCH);
  }
  expect(hit.pageOverflow, `${label} のページ横溢れ`).toBeLessThanOrEqual(1);
  expect(hit.bannerOverflow, `${label} のリプレイ帯横溢れ`).toBeLessThanOrEqual(1);
}

async function openReplayKeyframe(page: Page, index: number): Promise<void> {
  await page.evaluate((keyframeIndex) => {
    const game = (window as GameWindow).game;
    const replay = game.listReplays()[0];
    if (!replay) throw new Error('リプレイが無い');
    if (!game.openReplay(replay.id, keyframeIndex)) {
      throw new Error(`キーフレーム ${keyframeIndex} を開けない`);
    }
  }, index);
  await expect(page.getByTestId('replay-mode-banner')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--replay-banner-height'),
        ),
      ),
    )
    .toBeGreaterThan(8);
  await settleLayout(page);
}

async function installReviewReplay(page: Page): Promise<void> {
  await page.goto('/?renderer=pixi&seed=ux-review-regression');
  await expect(page.getByTestId('title')).toBeVisible();
  const imported = await page.evaluate(async (schemaVersion) => {
    const game = (window as GameWindow).game;
    game.startRun('easy', [], 'ux-review-regression');
    game.pause();
    const setup = game.engine.exportReplayFrame();
    if (!setup) return false;
    game.zoomTo('company');
    const org = game.engine.exportReplayFrame();
    if (!org || org.zoom.level !== 'company') return false;
    const lost = structuredClone(setup);
    lost.phase = 'lost';
    lost.status = 'lost';
    lost.loseReason = 'moraleCollapse';
    return game.importReplay({
      schemaVersion: schemaVersion as typeof REPLAY_SCHEMA_VERSION,
      id: 'ux-review-regression',
      seed: 'ux-review-regression',
      difficulty: 'easy',
      trials: [],
      finishedAt: Date.now(),
      outcome: {
        status: 'lost',
        loseReason: 'moraleCollapse',
        diagnosis: setup.diagnosis,
        score: 0,
      },
      keyframes: [
        { phase: 'setup', frame: setup, label: '編成' },
        { phase: 'setup', frame: org, label: '全社' },
        { phase: 'lost', frame: lost, label: '決着' },
      ],
      ruleset: { version: 1, fingerprint: 'ux-review-regression' },
      contentSnapshot: { cards: [], relics: [] },
    });
  }, REPLAY_SCHEMA_VERSION);
  expect(imported).toBe(true);
  await page.reload();
  await expect(page.getByTestId('title')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as GameWindow).game.listReplays().length))
    .toBeGreaterThan(0);
}

/** WebKit は summary への Enter を Playwright の入力プロトコルが返さないことがある。 */
async function activateSummary(summary: Locator, browserName: string): Promise<void> {
  await summary.focus();
  if (browserName === 'webkit') await summary.click();
  else await summary.press('Enter');
}

async function revealRunbarDetails(page: Page): Promise<void> {
  const toggle = page.getByTestId('runbar-details-toggle');
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) === 'false') {
    await toggle.click();
  }
}

async function replaceTickerEvents(page: Page, count: number): Promise<void> {
  await page.evaluate((eventCount) => {
    const game = (window as GameWindow).game;
    const sprint = game.engine.sprint;
    if (!sprint) throw new Error('スプリントが無い');
    sprint.events.splice(
      0,
      sprint.events.length,
      ...Array.from({ length: eventCount }, (_, index) => ({
        tick: index + 1,
        kind: 'ignite' as const,
        taskId: index + 1,
        source: 'review' as const,
      })),
    );
    game.step(0);
  }, count);
}

/** 320×568 は手札優先で出来事を隠す。比較の前に介入側へ戻して欄を出す。 */
async function ensureTickerVisible(
  page: Page,
  viewport: { width: number; height: number },
): Promise<void> {
  await expect(page.getByTestId('sprint-layout')).toHaveAttribute(
    'data-responsive-width',
    viewport.width <= 900 ? 'narrow' : 'wide',
  );
  if (viewport.width <= 360 && viewport.height <= 720) {
    await expect(page.getByTestId('sprint-layout')).toHaveAttribute(
      'data-responsive-height',
      'short',
    );
    const expand = page.getByTestId('sprint-bottom-rail-expand-interventions');
    if (await expand.isVisible()) await expand.click();
    await expect(page.getByTestId('sprint-layout')).toHaveAttribute(
      'data-sprint-bottom-rail',
      'controls',
    );
  }
  await expect(page.getByTestId('event-ticker')).toBeVisible();
}

test.describe('UI/UX レビュー回帰', () => {
  test.use({ reducedMotion: 'reduce' });

  test('リプレイ中の主操作は主要幅で帯に隠れず、中央ヒットと 44px を保つ', async ({ page }) => {
    test.setTimeout(240_000);
    await installReviewReplay(page);

    for (const viewport of CTA_VIEWPORTS) {
      await test.step(viewport.name, async () => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await settleLayout(page);

        await openReplayKeyframe(page, 0);
        await expect(page.getByTestId('setup')).toBeVisible();
        await assertReplayHit(page.getByTestId('begin-sprint'), `${viewport.name} スプリント開始`);

        await openReplayKeyframe(page, 1);
        await expect(page.getByTestId('zoom-overlay')).toBeVisible();
        await expect(page.getByTestId('org-screen')).toBeVisible();
        await expect(page.getByTestId('org-pixi-mount').locator('canvas')).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.getByTestId('webgl-status')).toHaveCount(0);
        const org = page.getByTestId('org-screen');
        await assertReplayHit(page.getByTestId('crumb-team'), `${viewport.name} 現場へ戻る`, {
          minTouch: false,
        });
        await assertReplayHit(org.getByTestId('dept-chip-product'), `${viewport.name} 部門チップ`);
        await assertReplayHit(org.getByTestId('lever-recruitDraft'), `${viewport.name} 全社レバー`);
        await assertReplayHit(
          org.getByTestId('company-profile-summary'),
          `${viewport.name} この会社が築いたもの`,
        );

        await openReplayKeyframe(page, 2);
        await expect(page.getByTestId('run-result')).toBeVisible();
        await assertReplayHit(page.getByTestId('new-run'), `${viewport.name} 新しいランへ`);
      });
    }
  });

  test('出来事の行数とプロフィール開閉で盤面が 0.5px を超えず、フォーカスが BODY に落ちない', async ({
    page,
    browserName,
  }) => {
    // 320px で会社プロフィールの summary を開くと WebKit のタブが落ちる。Chromium で固定する。
    test.skip(browserName === 'webkit', 'WebKit が会社プロフィールの開閉でタブを落とす');
    test.setTimeout(180_000);
    await page.goto('/?renderer=pixi&seed=ux-review-layout');
    await expect(page.getByTestId('title')).toBeVisible();
    await page.evaluate(async () => {
      const game = (window as GameWindow).game;
      game.startRun('easy', [], 'ux-review-layout');
      game.pause();
      const raw = game.exportRunSaveText();
      if (!raw) throw new Error('セーブが無い');
      const save = JSON.parse(raw) as { state: { relics: string[] } };
      save.state.relics = ['small-pr'];
      const imported = await game.importRunSaveText(JSON.stringify(save));
      if (!imported.ok || !game.resumeRun()) throw new Error('文化レリックの復帰に失敗');
      game.pause();
    });
    await expect(page.getByTestId('setup')).toBeVisible();

    for (const viewport of LAYOUT_VIEWPORTS) {
      await test.step(`編成 ${viewport.name}`, async () => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await settleLayout(page);
        const summary = page.getByTestId('setup').getByTestId('company-profile-summary');
        const profile = page.getByTestId('setup').getByTestId('company-profile');
        const before = await readBox(page, 'begin-sprint');
        await activateSummary(summary, browserName);
        await expect(profile).toHaveAttribute('open', '');
        await expectFocusedTrigger(
          page,
          'company-profile-summary',
          `${viewport.name} プロフィールを開く`,
        );
        await settleLayout(page);
        expectUnshifted(
          before,
          await readBox(page, 'begin-sprint'),
          `${viewport.name} プロフィール展開の開始`,
        );
        expect(
          (await summary.boundingBox())?.height ?? 0,
          `${viewport.name} プロフィールのタップ高さ`,
        ).toBeGreaterThanOrEqual(MIN_TOUCH);
        await page.keyboard.press('Escape');
        await expectFocusedTrigger(
          page,
          'company-profile-summary',
          `${viewport.name} プロフィールの Escape`,
        );
        await activateSummary(summary, browserName);
        await expect(profile).not.toHaveAttribute('open', '');
        await expectFocusedTrigger(
          page,
          'company-profile-summary',
          `${viewport.name} プロフィールを閉じる`,
        );
        if (viewport.width === 320) await expectNoHorizontalOverflow(page, '編成 320');
      });
    }

    await beginCurrentSetupSprint(page);

    for (const viewport of LAYOUT_VIEWPORTS) {
      await test.step(`スプリント ${viewport.name}`, async () => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await ensureTickerVisible(page, viewport);
        await settleLayout(page);
        await replaceTickerEvents(page, 0);
        await expect(page.getByTestId('event-ticker-summary')).toHaveCount(0);
        await revealRunbarDetails(page);
        await expect(page.getByTestId('office-culture-details')).toBeVisible();
        const boardBefore = await readBox(page, 'board-stage');
        const actionsBefore = await readBox(page, 'action-bar');

        await replaceTickerEvents(page, 1);
        await expect(page.getByTestId('event-ticker-summary')).toContainText('点火');
        await settleLayout(page);
        expectUnshifted(
          boardBefore,
          await readBox(page, 'board-stage'),
          `${viewport.name} 出来事 空→1件の盤面`,
        );
        expectUnshifted(
          actionsBefore,
          await readBox(page, 'action-bar'),
          `${viewport.name} 出来事 空→1件の介入バー`,
        );

        const boardOne = await readBox(page, 'board-stage');
        const actionsOne = await readBox(page, 'action-bar');
        await replaceTickerEvents(page, 2);
        await expect(page.getByTestId('event-ticker-summary')).toContainText('ほか1件');
        await settleLayout(page);
        expectUnshifted(
          boardOne,
          await readBox(page, 'board-stage'),
          `${viewport.name} 出来事 1件→2件の盤面`,
        );
        expectUnshifted(
          actionsOne,
          await readBox(page, 'action-bar'),
          `${viewport.name} 出来事 1件→2件の介入バー`,
        );
        const summaryLines = await page.getByTestId('event-ticker-summary').evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length;
        });
        expect(summaryLines, `${viewport.name} の出来事要約は1行に収める`).toBe(1);

        const culture = page.getByTestId('office-culture-details');
        const cultureSummary = culture.locator('summary');
        await activateSummary(cultureSummary, browserName);
        await expect(page.getByTestId('office-culture-description')).toBeVisible();
        await expect(cultureSummary).toBeFocused();
        await expect
          .poll(() => page.evaluate(() => document.activeElement?.tagName ?? ''))
          .not.toBe('BODY');
        await page.keyboard.press('Escape');
        await expect(cultureSummary).toBeFocused();
        await activateSummary(cultureSummary, browserName);
        await expect(culture).not.toHaveAttribute('open', '');
        await expect(page.getByTestId('office-culture-description')).toBeHidden();
        if (viewport.width === 320) await expectNoHorizontalOverflow(page, 'スプリント 320');
      });
    }

    await page.evaluate(() => {
      (window as GameWindow).game.zoomTo('company');
    });
    await expect(page.getByTestId('org-screen')).toBeVisible();
    await expect(page.getByTestId('org-pixi-mount').locator('canvas')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('webgl-status')).toHaveCount(0);

    for (const viewport of [
      { name: '320', width: 320, height: 568 },
      { name: '1280', width: 1280, height: 800 },
    ] as const) {
      await test.step(`全社 ${viewport.name}`, async () => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await settleLayout(page);
        const fieldBefore = await readBox(page, 'org-field');
        const summary = page.getByTestId('org-screen').getByTestId('company-profile-summary');
        const profile = page.getByTestId('org-screen').getByTestId('company-profile');
        await activateSummary(summary, browserName);
        await expect(profile).toHaveAttribute('open', '');
        await expect(summary).toBeFocused();
        await expect
          .poll(() => page.evaluate(() => document.activeElement?.tagName ?? ''))
          .not.toBe('BODY');
        await settleLayout(page);
        // プロフィールは盤面の下に展開する。盤面の位置は保ち、レバーは本文の分だけ下がる。
        expectUnshifted(
          fieldBefore,
          await readBox(page, 'org-field'),
          `${viewport.name} プロフィール展開の全社盤面`,
        );
        await activateSummary(summary, browserName);
        await expect(profile).not.toHaveAttribute('open', '');
        await expect(summary).toBeFocused();
        if (viewport.width === 320) await expectNoHorizontalOverflow(page, '全社 320');
      });
    }
  });
});
