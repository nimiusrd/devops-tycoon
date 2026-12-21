/**
 * RI-240 / #636: 巨大PRの選択を数スプリント後の後日談へつなぐ本番最小スコープ。
 */
import { describe, expect, it } from 'vitest';
import {
  GIANT_PR_EVENT_ID,
  GIANT_PR_FOLLOW_UP_REVIEW_ID,
  GIANT_PR_FOLLOW_UP_SPLIT_ID,
  giantPrOriginFollowUpHint,
} from '../../../src/data/eventFollowUp';
import { EVENT_DEFS, getEvent } from '../../../src/data/events';
import { RunEngine } from '../../../src/sim/run/engine';
import { SPRINTS_PER_QUARTER } from '../../../src/sim/run/constants';
import type { RunPersistState } from '../../../src/sim/run/persist';
import { isPersistFrameShape } from '../../../src/state/persistFrameShape';
import { playUntil } from '../helpers/runFlow';

function startEasy(seed: string): RunEngine {
  const engine = new RunEngine({ seed, difficulty: 'easy' });
  engine.startRun();
  return engine;
}

function persist(engine: RunEngine): RunPersistState {
  const frame = engine.exportPersistState();
  if (!frame) throw new Error(`persist unavailable in phase=${engine.currentPhase()}`);
  return frame;
}

/** 後日談の予約規則だけを見るため、途中敗北で検証が止まらないよう組織を立て直す。 */
function stabilize(engine: RunEngine): void {
  const frame = persist(engine);
  frame.org.seniorHp = 90;
  frame.org.morale = 90;
  frame.org.quality = 80;
  frame.budget = Math.max(frame.budget, 40);
  engine.hydratePersistState(frame);
}

function hydrate(frame: RunPersistState): RunEngine {
  const engine = new RunEngine({ seed: frame.seed, difficulty: frame.difficulty });
  engine.hydratePersistState(structuredClone(frame));
  return engine;
}

function reachBeat(engine: RunEngine): void {
  playUntil(engine, 'beat', { skilled: true });
  expect(engine.currentPhase()).toBe('beat');
}

function forceBeat(engine: RunEngine, eventId: string): void {
  if (engine.currentPhase() !== 'beat') reachBeat(engine);
  const frame = persist(engine);
  const def = getEvent(eventId);
  if (!def) throw new Error(eventId);
  frame.phase = 'beat';
  frame.beat = { eventId, kind: def.choices.length <= 1 ? 'judgment' : 'decision' };
  engine.hydratePersistState(frame);
}

function resolveCurrentBeat(engine: RunEngine, choice = 0): void {
  const beat = engine.snapshot().beat;
  if (!beat) throw new Error('beat missing');
  engine.resolveBeat(beat.kind === 'judgment' ? undefined : choice);
}

function continueToNextBeat(engine: RunEngine): void {
  if (engine.currentPhase() === 'beat') resolveCurrentBeat(engine);
  playUntil(engine, 'beat', { skilled: true });
}

function playUntilSprints(engine: RunEngine, sprintsPlayed: number): void {
  let guard = 0;
  while (
    engine.snapshot().sprintsPlayed < sprintsPlayed &&
    engine.snapshot().status === 'playing'
  ) {
    guard += 1;
    if (guard > 40_000) throw new Error('進行が止まった');
    if (engine.currentPhase() === 'beat') resolveCurrentBeat(engine);
    else if (
      !playUntil(engine, 'beat', { skilled: true }) &&
      engine.snapshot().status !== 'playing'
    ) {
      break;
    } else if (engine.currentPhase() !== 'beat') {
      playUntil(engine, 'beat', { skilled: true });
    }
  }
}

function collectBeatIds(engine: RunEngine, beats: number): string[] {
  const ids: string[] = [];
  reachBeat(engine);
  for (let i = 0; i < beats; i += 1) {
    const id = engine.snapshot().beat?.eventId;
    if (id) ids.push(id);
    continueToNextBeat(engine);
    if (engine.snapshot().status !== 'playing') break;
    if (engine.currentPhase() !== 'beat') reachBeat(engine);
  }
  return ids;
}

describe('巨大PR後日談の本番最小スコープ', () => {
  it('後日談は通常抽選の EVENT_DEFS に混ざらない', () => {
    expect(EVENT_DEFS.some((event) => event.id === GIANT_PR_FOLLOW_UP_REVIEW_ID)).toBe(false);
    expect(EVENT_DEFS.some((event) => event.id === GIANT_PR_FOLLOW_UP_SPLIT_ID)).toBe(false);
    expect(getEvent(GIANT_PR_FOLLOW_UP_REVIEW_ID)?.kind).toBe('decision');
    expect(getEvent(GIANT_PR_FOLLOW_UP_SPLIT_ID)?.kind).toBe('decision');
  });

  it('未経験の起点から後日談が発生しない', () => {
    const engine = startEasy('ri240-unseen');
    const ids = collectBeatIds(engine, 5);
    expect(
      ids.every((id) => id !== GIANT_PR_FOLLOW_UP_REVIEW_ID && id !== GIANT_PR_FOLLOW_UP_SPLIT_ID),
    ).toBe(true);
    expect(engine.snapshot().giantPrFollowUp ?? null).toBeNull();
  });

  it.each([0, 1] as const)('起点の選択%iと期限を記録し、提示だけでは予約しない', (choice) => {
    const engine = startEasy(`ri240-origin-${choice}`);
    reachBeat(engine);
    forceBeat(engine, GIANT_PR_EVENT_ID);
    expect(engine.snapshot().giantPrFollowUp ?? null).toBeNull();
    engine.resolveBeat(9);
    expect(engine.snapshot().beat?.eventId).toBe(GIANT_PR_EVENT_ID);
    expect(engine.snapshot().giantPrFollowUp ?? null).toBeNull();

    const selectedAfter = engine.snapshot().sprintsPlayed;
    engine.resolveBeat(choice);
    stabilize(engine);
    expect(engine.snapshot().giantPrFollowUp).toEqual({
      originChoice: choice,
      selectedAfter,
      dueAfter: selectedAfter + 2,
      resolvedAfter: null,
    });
  });

  it('期限前は通常イベント、期限には後日談を優先し、通常イベントを次のビートへ繰り延べる', () => {
    const engine = startEasy('ri240-priority');
    reachBeat(engine);
    forceBeat(engine, GIANT_PR_EVENT_ID);
    engine.resolveBeat(1);
    stabilize(engine);
    const dueAfter = engine.snapshot().giantPrFollowUp!.dueAfter;

    playUntilSprints(engine, dueAfter - 1);
    if (engine.currentPhase() !== 'beat') reachBeat(engine);
    expect(engine.snapshot().sprintsPlayed).toBe(dueAfter - 1);
    expect(engine.snapshot().beat?.eventId).not.toBe(GIANT_PR_FOLLOW_UP_SPLIT_ID);

    resolveCurrentBeat(engine);
    playUntil(engine, 'evolution', { skilled: true });
    const beforeDue = persist(engine);
    const baselineFrame = structuredClone(beforeDue);
    baselineFrame.giantPrFollowUp = null;
    baselineFrame.deferredBeatEventId = null;
    const baseline = hydrate(baselineFrame);
    baseline.finishEvolution();
    const usualId = baseline.snapshot().beat?.eventId;
    expect(usualId).toBeTruthy();
    expect(usualId).not.toBe(GIANT_PR_FOLLOW_UP_SPLIT_ID);

    const due = hydrate(beforeDue);
    due.finishEvolution();
    expect(due.snapshot().sprintsPlayed).toBe(dueAfter);
    expect(due.snapshot().beat?.eventId).toBe(GIANT_PR_FOLLOW_UP_SPLIT_ID);
    expect(due.snapshot().deferredBeatEventId).toBe(usualId);

    stabilize(due);
    due.resolveBeat(1);
    expect(due.snapshot().giantPrFollowUp?.resolvedAfter).toBe(dueAfter);
    stabilize(due);
    playUntil(due, 'beat', { skilled: true });
    expect(due.currentPhase()).toBe('beat');
    expect(due.snapshot().beat?.eventId).toBe(usualId);
    expect(due.snapshot().deferredBeatEventId ?? null).toBeNull();
  });

  it('同じ後日談は一度だけ発生し、再来の巨大PRでも初回の記憶を上書きしない', () => {
    const engine = startEasy('ri240-once');
    reachBeat(engine);
    forceBeat(engine, GIANT_PR_EVENT_ID);
    engine.resolveBeat(0);
    stabilize(engine);
    const first = engine.snapshot().giantPrFollowUp;
    const dueAfter = first!.dueAfter;

    playUntilSprints(engine, dueAfter);
    if (engine.currentPhase() !== 'beat') reachBeat(engine);
    expect(engine.snapshot().beat?.eventId).toBe(GIANT_PR_FOLLOW_UP_REVIEW_ID);
    stabilize(engine);
    engine.resolveBeat(1);
    expect(engine.snapshot().giantPrFollowUp?.resolvedAfter).toBe(dueAfter);

    reachBeat(engine);
    forceBeat(engine, GIANT_PR_EVENT_ID);
    engine.resolveBeat(1);
    expect(engine.snapshot().giantPrFollowUp).toEqual({
      ...first!,
      resolvedAfter: dueAfter,
    });

    const later = collectBeatIds(engine, 4);
    expect(
      later.every(
        (id) => id !== GIANT_PR_FOLLOW_UP_REVIEW_ID && id !== GIANT_PR_FOLLOW_UP_SPLIT_ID,
      ),
    ).toBe(true);
  });

  it('保存再開と四半期跨ぎで予約が消失も重複もしない', () => {
    const engine = startEasy('ri240-quarter');
    playUntilSprints(engine, SPRINTS_PER_QUARTER - 2);
    if (engine.currentPhase() !== 'beat') reachBeat(engine);
    expect(engine.snapshot().sprintsPlayed).toBe(SPRINTS_PER_QUARTER - 2);
    forceBeat(engine, GIANT_PR_EVENT_ID);
    engine.resolveBeat(1);
    stabilize(engine);
    expect(engine.snapshot().giantPrFollowUp?.dueAfter).toBe(SPRINTS_PER_QUARTER);

    const reserved = persist(engine);
    expect(isPersistFrameShape(reserved)).toBe(true);
    const resumed = hydrate(JSON.parse(JSON.stringify(reserved)));
    expect(resumed.snapshot().giantPrFollowUp).toEqual(engine.snapshot().giantPrFollowUp);

    playUntil(resumed, 'quarterReview', { skilled: true });
    expect(resumed.snapshot().sprintsPlayed).toBe(SPRINTS_PER_QUARTER);
    expect(resumed.snapshot().giantPrFollowUp?.resolvedAfter).toBeNull();
    expect(resumed.snapshot().beat).toBeNull();

    const acrossQuarter = persist(resumed);
    const afterReview = hydrate(JSON.parse(JSON.stringify(acrossQuarter)));
    playUntil(afterReview, 'beat', { skilled: true });
    expect(afterReview.snapshot().quarterNumber).toBe(2);
    expect(afterReview.snapshot().sprintsPlayed).toBe(SPRINTS_PER_QUARTER + 1);
    expect(afterReview.snapshot().beat?.eventId).toBe(GIANT_PR_FOLLOW_UP_SPLIT_ID);

    const presented = persist(afterReview);
    const again = hydrate(JSON.parse(JSON.stringify(presented)));
    expect(again.snapshot().beat?.eventId).toBe(GIANT_PR_FOLLOW_UP_SPLIT_ID);
    stabilize(again);
    again.resolveBeat(1);
    expect(again.snapshot().giantPrFollowUp?.resolvedAfter).toBe(SPRINTS_PER_QUARTER + 1);

    const resolved = persist(again);
    const afterResolve = hydrate(JSON.parse(JSON.stringify(resolved)));
    const later = collectBeatIds(afterResolve, 3);
    expect(later.filter((id) => id === GIANT_PR_FOLLOW_UP_SPLIT_ID)).toHaveLength(0);
  });

  it('旧セーブの予約欠落は未経験として扱い、後日談を出さない', () => {
    const engine = startEasy('ri240-legacy');
    reachBeat(engine);
    const frame = persist(engine);
    delete frame.giantPrFollowUp;
    delete frame.deferredBeatEventId;
    expect(isPersistFrameShape(frame)).toBe(true);
    const restored = hydrate(frame);
    expect(restored.snapshot().giantPrFollowUp ?? null).toBeNull();
    const ids = collectBeatIds(restored, 3);
    expect(
      ids.every((id) => id !== GIANT_PR_FOLLOW_UP_REVIEW_ID && id !== GIANT_PR_FOLLOW_UP_SPLIT_ID),
    ).toBe(true);
  });

  it('選択前に分かる代償と、後日談で初めて知る内容を分ける', () => {
    expect(giantPrOriginFollowUpHint(0, null)).toContain('予算を使う');
    expect(giantPrOriginFollowUpHint(0, null)).not.toContain('品質');
    expect(giantPrOriginFollowUpHint(1, null)).toContain('シニア体力を使う');
    expect(giantPrOriginFollowUpHint(1, null)).not.toContain('士気');
    expect(
      giantPrOriginFollowUpHint(0, {
        originChoice: 0,
        selectedAfter: 1,
        dueAfter: 3,
        resolvedAfter: null,
      }),
    ).toBeNull();

    const review = getEvent(GIANT_PR_FOLLOW_UP_REVIEW_ID)!;
    expect(review.prompt).toContain('相談');
    expect(review.choices[0]?.outcome).toEqual({ budget: -6, seniorHp: 4, quality: 6 });
    const split = getEvent(GIANT_PR_FOLLOW_UP_SPLIT_ID)!;
    expect(split.choices[0]?.outcome).toEqual({ seniorHp: -4, morale: 8, quality: 4 });
  });
});
