/**
 * 盤面に重なる「分割するPRを選ぶ」の上で離しても、PR分割を確定しない（#1234 の回帰）。
 * マウスとタッチで、取消、ピッカーが受ける面、狭幅の余白（下に粒がない位置）を見る。
 */
import type { CDPSession, Page } from '@playwright/test';
import { beginPublicSprint, expandSprintInterventionsIfCollapsed, expect, test } from './fixtures';
import { designToClient, readBoardCanvasFrame } from './boardCanvasPoint';
import { hitTestClientBoardDot } from '../../src/render/boardDragHit';
import { planBoardDrag } from '../../src/render/boardDragPlan';
import { planBoardScene } from '../../src/render/boardScene';
import { presentBoardDots } from '../../src/render/boardPixiView';
import { splitPrCandidates } from '../../src/sim/assignTask';

test.use({ hasTouch: true });

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
] as const;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

async function readSplitCount(page: Page): Promise<number> {
  return page.evaluate(() => window.game!.getState().sprint?.metrics.actionCounts.splitPr ?? 0);
}

function intersection(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right - x < 2 || bottom - y < 2) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function contains(box: Box, point: Point): boolean {
  return (
    point.x >= box.x &&
    point.y >= box.y &&
    point.x <= box.x + box.width &&
    point.y <= box.y + box.height
  );
}

/** 矩形の内側から、避ける領域に入らない点を探す。 */
function sampleInside(box: Box, avoid: Box | null): Point {
  const step = 4;
  for (let y = box.y + 1; y <= box.y + box.height - 1; y += step) {
    for (let x = box.x + 1; x <= box.x + box.width - 1; x += step) {
      const point = { x, y };
      if (!avoid || !contains(avoid, point)) return point;
    }
  }
  return { x: box.x + Math.min(box.width / 2, box.width - 1), y: box.y + box.height / 2 };
}

async function openArmedSprint(page: Page, viewportWidth: number): Promise<void> {
  await beginPublicSprint(page, { seed: 'devops-tycoon', renderer: 'pixi' });
  await page.evaluate(() => window.game!.step(300));
  await expect(page.getByTestId('board')).toHaveAttribute('data-effect-renderer', 'pixi');
  if (viewportWidth === 320) await expandSprintInterventionsIfCollapsed(page);
  await page.getByTestId('action-splitPr').click();
  await expect(page.getByTestId('board')).toHaveAttribute('data-armed', 'splitPr');
  await expect(page.getByTestId('action-target-picker')).toBeVisible();
  await page.getByTestId('board').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const board = document.querySelector('[data-testid="board"]');
    const picker = document.querySelector('[data-testid="action-target-picker"]');
    const scroller = document.querySelector('[data-testid="sprint-layout"]');
    if (
      !(board instanceof HTMLElement) ||
      !(picker instanceof HTMLElement) ||
      !(scroller instanceof HTMLElement)
    ) {
      return;
    }
    const boardBox = board.getBoundingClientRect();
    const pickerBox = picker.getBoundingClientRect();
    const top = Math.max(boardBox.top, pickerBox.top);
    const bottom = Math.min(boardBox.bottom, pickerBox.bottom);
    const mid = bottom > top ? (top + bottom) / 2 : pickerBox.top + pickerBox.height / 2;
    const visible = mid > 24 && mid < window.innerHeight - 24;
    if (!visible) scroller.scrollTop += mid - window.innerHeight * 0.62;
  });
  await page.evaluate(() => {
    if (!window.__boardPixiTest) throw new Error('Pixi のテストフックがない');
    window.__boardPixiTest.freezeForScreenshot();
  });
  await expect(page.getByTestId('board-pixi-mount')).toHaveAttribute('data-board-assets', '5');
}

async function readGrabDot(page: Page, picker: Box): Promise<{ id: number; x: number; y: number }> {
  const sprint = await page.evaluate(() => window.game!.getState().sprint);
  const frame = await readBoardCanvasFrame(page);
  if (!sprint) throw new Error('スプリントがない');
  const height = page.viewportSize()?.height ?? 800;
  const candidates = new Set(splitPrCandidates(sprint).map((task) => task.id));
  const dots = presentBoardDots(planBoardScene(sprint.tasks).dots, frame.fit.scale)
    .filter((dot) => candidates.has(dot.id))
    .reverse();
  for (const dot of dots) {
    const point = { id: dot.id, ...designToClient(frame, dot) };
    if (point.y < 8 || point.y > height - 8 || point.x < 8 || contains(picker, point)) continue;
    const uncovered = await page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y);
      return (
        !!element?.closest('[data-testid="board"]') &&
        !element.closest(
          '.st-label, .board-flow-summary, .bubble, .board-legend, .pile-overflow, .board-overflow-picker, .action-target-picker',
        )
      );
    }, point);
    if (uncovered) return point;
  }
  throw new Error('ピッカーの外に分割対象の粒がない');
}

async function readReleasePoints(page: Page): Promise<{
  pickerBox: Box;
  /** 取消以外で、ピッカー自身がポインタを受ける点。狭幅の余白は含まない。 */
  pickerBody: Point | null;
  cancel: Point;
  cancelOverlapsBoard: boolean;
  /** 狭幅の余白。ポインタは盤面へ抜け、下に分割対象の粒がない。 */
  padding: Point | null;
}> {
  const frame = await readBoardCanvasFrame(page);
  const board: Box = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
  const picker = await page.getByTestId('action-target-picker').boundingBox();
  const cancel = await page.getByTestId('action-target-cancel').boundingBox();
  if (!picker || !cancel) throw new Error('対象ピッカーの位置を取得できない');
  const pickerOnBoard = intersection(board, picker);
  const cancelOnBoard = intersection(board, cancel);
  expect(
    pickerOnBoard,
    `対象ピッカーが盤面と重ならない ${JSON.stringify({ board, picker, cancel })}`,
  ).not.toBeNull();
  // 広幅では取消が盤面の右外に出る。重なるときはその重なりを、外れるときはボタン中央を離す。
  const cancelPoint = cancelOnBoard
    ? sampleInside(cancelOnBoard, null)
    : { x: cancel.x + cancel.width / 2, y: cancel.y + cancel.height / 2 };
  const overlap = pickerOnBoard!;
  const scanned = await page.evaluate((box) => {
    const body: { x: number; y: number }[] = [];
    const passed: { x: number; y: number }[] = [];
    const step = 4;
    for (let y = box.y + 1; y <= box.y + box.height - 1; y += step) {
      for (let x = box.x + 1; x <= box.x + box.width - 1; x += step) {
        const element = document.elementFromPoint(x, y);
        if (!element) continue;
        if (element.closest('.action-target-picker')) {
          if (!element.closest('[data-testid="action-target-cancel"]')) body.push({ x, y });
          continue;
        }
        if (
          element.closest('[data-testid="board"]') &&
          !element.closest(
            '.st-label, .board-flow-summary, .bubble, .board-legend, .pile-overflow, .board-overflow-picker',
          )
        ) {
          passed.push({ x, y });
        }
      }
    }
    return { body, passed };
  }, overlap);
  const sprint = await page.evaluate(() => window.game!.getState().sprint);
  if (!sprint) throw new Error('スプリントがない');
  const dragIds = new Set(planBoardDrag(sprint, 'splitPr')?.draggableTaskIds ?? []);
  const dots = planBoardScene(sprint.tasks).dots;
  const boardRect = { left: frame.x, top: frame.y, width: frame.width, height: frame.height };
  const padding =
    scanned.passed.find(
      (point) => hitTestClientBoardDot(point.x, point.y, boardRect, dots, dragIds) === null,
    ) ?? null;
  return {
    pickerBox: picker,
    pickerBody: scanned.body[0] ?? null,
    cancel: cancelPoint,
    cancelOverlapsBoard: cancelOnBoard !== null,
    padding,
  };
}

async function readPlainBoardPoint(page: Page, picker: Box): Promise<Point> {
  const frame = await readBoardCanvasFrame(page);
  for (let y = frame.y + 16; y < frame.y + frame.height - 16; y += 20) {
    for (let x = frame.x + 16; x < frame.x + frame.width - 16; x += 32) {
      const point = { x, y };
      if (contains(picker, point)) continue;
      const open = await page.evaluate(({ x: clientX, y: clientY }) => {
        const element = document.elementFromPoint(clientX, clientY);
        return (
          !!element?.closest('[data-testid="board"]') &&
          !element.closest(
            '.st-label, .board-flow-summary, .bubble, .board-legend, .pile-overflow, .board-overflow-picker, .action-target-picker',
          )
        );
      }, point);
      if (open) return point;
    }
  }
  throw new Error('盤面上でピッカーに重ならない位置がない');
}

async function expectReleaseCancels(page: Page, before: number): Promise<void> {
  expect(await readSplitCount(page)).toBe(before);
  await expect(page.getByTestId('board')).toHaveAttribute('data-armed', 'splitPr');
  await expect(page.getByTestId('action-target-picker')).toBeVisible();
  await expect(page.getByTestId('board')).not.toHaveAttribute('data-preview-task-id');
}

async function pressDot(page: Page, dot: { id: number; x: number; y: number }): Promise<void> {
  await page.mouse.move(dot.x, dot.y);
  await page.mouse.down();
  await expect(page.getByTestId('board')).toHaveAttribute('data-preview-task-id', String(dot.id));
}

async function touchDot(
  page: Page,
  session: CDPSession,
  dot: { id: number; x: number; y: number },
): Promise<void> {
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: dot.x, y: dot.y, id: 1 }],
  });
  await expect(page.getByTestId('board')).toHaveAttribute('data-preview-task-id', String(dot.id));
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.width}px: 対象ピッカーと取消の上で離すと分割せず、盤面上では置いた粒を分割する @pixi`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openArmedSprint(page, viewport.width);
    const before = await readSplitCount(page);
    const session = await page.context().newCDPSession(page);
    try {
      for (const input of ['mouse', 'touch'] as const) {
        const release = await readReleasePoints(page);
        if (viewport.width <= 390) {
          expect(release.cancelOverlapsBoard, '狭幅では取消ボタンが盤面に重なる').toBe(true);
          expect(
            release.padding,
            '狭幅のピッカー余白（下に粒がない位置）が盤面と重ならない',
          ).not.toBeNull();
        }
        if (viewport.width >= 1024) {
          expect(release.pickerBody, '広幅のピッカー本体が盤面と重ならない').not.toBeNull();
        }
        const dot = await readGrabDot(page, release.pickerBox);
        const targets = [release.cancel, release.pickerBody, release.padding].filter(
          (point): point is Point => point !== null,
        );
        for (const target of targets) {
          if (input === 'mouse') {
            await pressDot(page, dot);
            await page.mouse.move(target.x, target.y, { steps: 6 });
            await page.mouse.up();
          } else {
            await touchDot(page, session, dot);
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ x: target.x, y: target.y, id: 1 }],
            });
            // touchend は座標 (0, 0) になる。直前の指位置がピッカーなら取り消す。
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          }
          await expectReleaseCancels(page, before);
        }
      }

      const release = await readReleasePoints(page);
      const dot = await readGrabDot(page, release.pickerBox);
      const plain = await readPlainBoardPoint(page, release.pickerBox);
      await pressDot(page, dot);
      await page.mouse.move(plain.x, plain.y, { steps: 4 });
      await page.mouse.up();
      await expect.poll(() => readSplitCount(page)).toBe(before + 1);
      const after = await page.evaluate(() => window.game!.getState().sprint);
      const event = after?.events.findLast((entry) => entry.kind === 'intervention');
      if (event?.kind !== 'intervention') throw new Error('介入結果が記録されていない');
      expect(event.effect.affectedTaskIds).toEqual([dot.id]);
    } finally {
      await session.detach();
    }
  });
}
