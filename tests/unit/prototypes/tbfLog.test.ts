import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunEngine } from '../../../src/sim/run/engine';
import {
  exportTbfLog,
  initTbfLog,
  isTbfEnabled,
  logTbf,
  observeTbfPlay,
  readTbfSessionStorage,
  resetTbfLogForTests,
  TBF_STORAGE_KEY,
} from '../../../src/prototypes/tbfLog';

function stubBrowser(search: string) {
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('window', {
    location: { search },
    sessionStorage,
  });
  vi.stubGlobal('document', undefined);
  return { store, sessionStorage };
}

describe('テーマBF 計測ログ', () => {
  beforeEach(() => {
    resetTbfLogForTests();
  });

  afterEach(() => {
    resetTbfLogForTests();
    vi.unstubAllGlobals();
  });

  it('tbf も rd もない通常起動ではログも書き出しも公開しない', () => {
    stubBrowser('');
    expect(isTbfEnabled()).toBe(false);
    expect(initTbfLog()).toBe(false);
    expect(logTbf('bf_sprint_start')).toBeNull();
    expect(window.__tbfLog).toBeUndefined();
    expect(window.__tbfExport).toBeUndefined();
    expect(exportTbfLog()).toBe('');
    expect(readTbfSessionStorage()).toBeNull();
  });

  it('rd=review-command だけでは計測を始めない', () => {
    stubBrowser('?rd=review-command');
    expect(isTbfEnabled()).toBe(false);
    expect(initTbfLog()).toBe(false);
    expect(window.__tbfLog).toBeUndefined();
  });

  it('tbf=1 では A 条件のログを window と sessionStorage に残す', () => {
    stubBrowser('?tbf=1&bf_player=P1&seed=ri141-review-pressure-0');
    expect(initTbfLog()).toBe(true);
    const entry = logTbf('bf_sprint_start', { difficulty: 'hard', speed: 1 });
    expect(entry?.variant).toBe('A');
    expect(entry?.playerId).toBe('P1');
    expect(window.__tbfLog).toHaveLength(1);
    expect(window.__tbfExport).toBeTypeOf('function');
    const stored = JSON.parse(readTbfSessionStorage() ?? '{}') as { events: unknown[] };
    expect(stored.events).toHaveLength(1);
    const exported = JSON.parse(exportTbfLog()) as { variant: string; events: unknown[] };
    expect(exported.variant).toBe('A');
    expect(exported.events).toHaveLength(1);
  });

  it('再初期化では前回の sessionStorage を捨てて次のプレイと混ぜない', () => {
    const browser = stubBrowser('?tbf=1');
    initTbfLog();
    logTbf('bf_sprint_start');
    const firstId = window.__tbfLog?.[0]?.sessionId;
    resetTbfLogForTests();
    browser.sessionStorage.setItem(
      TBF_STORAGE_KEY,
      JSON.stringify({ sessionId: firstId, events: [{ event: 'stale' }] }),
    );
    initTbfLog('?tbf=1');
    expect(window.__tbfLog).toEqual([]);
    expect(readTbfSessionStorage()).not.toContain('stale');
    logTbf('bf_sprint_start');
    expect(window.__tbfLog?.[0]?.sessionId).not.toBe(firstId);
  });

  it('レビュー待ちが 6 件以上になると渋滞区間と機会を記録する', () => {
    stubBrowser('?rd=review-command&tbf=1');
    initTbfLog();
    const engine = new RunEngine({ seed: 'ri141-review-pressure-0', difficulty: 'hard' });
    engine.startRun('hard', [], 'ri141-review-pressure-0');
    engine.beginSetupSprint();
    const start = engine.snapshot();
    observeTbfPlay({
      seed: start.seed,
      difficulty: start.difficulty,
      speed: 1,
      phase: start.phase,
      status: start.status,
      sprintId: start.currentSprintId,
      tick: start.sprintTick,
      sprint: start.sprint,
      org: start.org,
    });
    expect(window.__tbfLog?.some((event) => event.event === 'bf_sprint_start')).toBe(true);

    for (let i = 0; i < 80; i += 1) {
      engine.step(100);
      const state = engine.snapshot();
      observeTbfPlay({
        seed: state.seed,
        difficulty: state.difficulty,
        speed: 1,
        phase: state.phase,
        status: state.status,
        sprintId: state.currentSprintId,
        tick: state.sprintTick,
        sprint: state.sprint,
        org: state.org,
      });
      if ((window.__tbfLog ?? []).some((event) => event.event === 'bf_review_congestion_start')) {
        break;
      }
    }

    const events = window.__tbfLog ?? [];
    expect(events.some((event) => event.event === 'bf_review_congestion_start')).toBe(true);
    expect(events.find((event) => event.event === 'bf_sprint_start')?.variant).toBe('B');
    const congestion = events.find((event) => event.event === 'bf_review_congestion_start');
    expect((congestion?.reviewQueue ?? 0) >= 6).toBe(true);
  });
});
