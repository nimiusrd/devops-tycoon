/**
 * テーマBF（#734）プレイテスト用の計測ログ。
 *
 * `?tbf=1` のときだけ `window.__tbfLog` へ追記し、同じ内容を sessionStorage に保存する。
 * 再読み込みでは新しい sessionId で始め、前回プレイのログと混ぜない。外部送信はしない。
 * 本番の保存形式・介入ルールは変更しない。捨てプロトタイプ用。
 */
import { canApplyAction } from '../sim/actions';
import type { ActionId, OrgState, SprintState } from '../sim/types';
import { reviewQueueLength } from '../render/status';
import { downloadTextFile } from '../ui/downloadTextFile';

export const TBF_STORAGE_KEY = 'devops-tycoon.tbf-log';
export const TBF_CONGESTION_THRESHOLD = 6;
export const TBF_REVIEW_ACTIONS = ['interruptReview', 'pairReview', 'andon'] as const;

export type TbfReviewAction = (typeof TBF_REVIEW_ACTIONS)[number];
export type TbfPath = 'bar' | 'field' | 'drag' | 'other';
export type TbfVariant = 'A' | 'B';
export type TbfFieldCloseReason = 'cancel' | 'esc' | 'success' | 'gone' | 'toggle';
export type TbfCongestionEndReason = 'responded' | 'cleared' | 'sprint_end';

export interface TbfLogEvent {
  event: string;
  seq: number;
  sessionId: string;
  playerId: string | null;
  variant: TbfVariant;
  seed: string | null;
  sprintId: string | null;
  tick: number;
  elapsedMs: number;
  reviewQueue: number;
  focus: number;
  seniorHp: number;
  [key: string]: unknown;
}

export interface TbfExportPayload {
  sessionId: string;
  playerId: string | null;
  variant: TbfVariant;
  exportedAt: string;
  events: TbfLogEvent[];
}

export interface TbfSnapshot {
  seed: string | null;
  sprintId: string | null;
  tick: number;
  reviewQueue: number;
  focus: number;
  seniorHp: number;
  difficulty?: string;
  speed?: number;
  morale?: number;
  delivered?: number;
  interventionsUsed?: number;
  phase?: string;
  status?: string;
  sprintComplete?: boolean;
  sprint?: SprintState | null;
  org?: OrgState | null;
}

interface TbfSession {
  sessionId: string;
  playerId: string | null;
  variant: TbfVariant;
  startedAt: number;
  seq: number;
  events: TbfLogEvent[];
  snapshot: TbfSnapshot;
  startedSprints: Set<string>;
  endedSprints: Set<string>;
  congestion: {
    sprintId: string;
    startTick: number;
    startElapsedMs: number;
    opportunityLogged: boolean;
  } | null;
  prevReviewQueue: number | null;
  fieldOpen: boolean;
}

const EMPTY_SNAPSHOT: TbfSnapshot = {
  seed: null,
  sprintId: null,
  tick: 0,
  reviewQueue: 0,
  focus: 0,
  seniorHp: 0,
};

let session: TbfSession | null = null;
let initialized = false;

function readSearch(): string {
  if (typeof window === 'undefined') return '';
  return window.location?.search ?? '';
}

export function isTbfEnabled(search: string = readSearch()): boolean {
  return new URLSearchParams(search).get('tbf') === '1';
}

export function readTbfVariant(search: string = readSearch()): TbfVariant {
  return new URLSearchParams(search).get('rd') === 'review-command' ? 'B' : 'A';
}

export function readTbfPlayerId(search: string = readSearch()): string | null {
  const value = new URLSearchParams(search).get('bf_player');
  return value && value.length > 0 ? value : null;
}

function persist(): void {
  if (!session || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(
      TBF_STORAGE_KEY,
      JSON.stringify({
        sessionId: session.sessionId,
        playerId: session.playerId,
        variant: session.variant,
        events: session.events,
      }),
    );
  } catch {
    // 容量超過でもプレイは続ける。メモリ上のログは残す。
  }
}

function exposeWindow(): void {
  if (typeof window === 'undefined' || !session) return;
  window.__tbfLog = session.events;
  window.__tbfExport = exportTbfLog;
}

function newSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tbf-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** フラグなしでは何もしない。フラグありなら前回 sessionStorage を捨てて新規セッションを始める。 */
export function initTbfLog(search: string = readSearch()): boolean {
  if (!isTbfEnabled(search)) {
    initialized = true;
    session = null;
    if (typeof window !== 'undefined') {
      delete window.__tbfLog;
      delete window.__tbfExport;
    }
    return false;
  }
  if (initialized && session) return true;
  initialized = true;
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(TBF_STORAGE_KEY);
    } catch {
      // プライベートモード等でも計測はメモリで続ける。
    }
  }
  session = {
    sessionId: newSessionId(),
    playerId: readTbfPlayerId(search),
    variant: readTbfVariant(search),
    startedAt: Date.now(),
    seq: 0,
    events: [],
    snapshot: { ...EMPTY_SNAPSHOT },
    startedSprints: new Set(),
    endedSprints: new Set(),
    congestion: null,
    prevReviewQueue: null,
    fieldOpen: false,
  };
  exposeWindow();
  persist();
  return true;
}

export function resetTbfLogForTests(): void {
  initialized = false;
  session = null;
  if (typeof window !== 'undefined') {
    delete window.__tbfLog;
    delete window.__tbfExport;
  }
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(TBF_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function updateTbfSnapshot(
  partial: Partial<TbfSnapshot> & { sprint?: SprintState | null; org?: OrgState | null },
): void {
  if (!isTbfEnabled()) return;
  initTbfLog();
  if (!session) return;
  const sprint = partial.sprint ?? session.snapshot.sprint ?? null;
  const org = partial.org ?? session.snapshot.org ?? null;
  session.snapshot = {
    ...session.snapshot,
    ...partial,
    sprint,
    org,
    reviewQueue:
      partial.reviewQueue ??
      (sprint ? reviewQueueLength(sprint.tasks) : session.snapshot.reviewQueue),
    focus: partial.focus ?? sprint?.focus ?? session.snapshot.focus,
    seniorHp: partial.seniorHp ?? org?.seniorHp ?? session.snapshot.seniorHp,
    morale: partial.morale ?? org?.morale ?? session.snapshot.morale,
    delivered: partial.delivered ?? sprint?.metrics.delivered ?? session.snapshot.delivered,
    interventionsUsed:
      partial.interventionsUsed ??
      sprint?.metrics.interventionsUsed ??
      session.snapshot.interventionsUsed,
    sprintComplete: partial.sprintComplete ?? sprint?.complete ?? session.snapshot.sprintComplete,
  };
}

export function logTbf(event: string, extra: Record<string, unknown> = {}): TbfLogEvent | null {
  if (!isTbfEnabled()) return null;
  initTbfLog();
  if (!session) return null;
  session.seq += 1;
  const snap = session.snapshot;
  const entry: TbfLogEvent = {
    event,
    seq: session.seq,
    sessionId: session.sessionId,
    playerId: session.playerId,
    variant: session.variant,
    seed: snap.seed,
    sprintId: snap.sprintId,
    tick: snap.tick,
    elapsedMs: Date.now() - session.startedAt,
    reviewQueue: snap.reviewQueue,
    focus: snap.focus,
    seniorHp: snap.seniorHp,
    ...extra,
  };
  session.events.push(entry);
  exposeWindow();
  persist();
  return entry;
}

function availableReviewActions(
  sprint: SprintState,
  org: OrgState,
  tick: number,
): TbfReviewAction[] {
  return TBF_REVIEW_ACTIONS.filter((id) => canApplyAction(id, sprint, org, tick).ok);
}

function endCongestion(reason: TbfCongestionEndReason): void {
  if (!session?.congestion) return;
  const elapsedTicks = session.snapshot.tick - session.congestion.startTick;
  logTbf('bf_review_congestion_end', {
    reason,
    elapsedTicks,
    startTick: session.congestion.startTick,
    hadOpportunity: session.congestion.opportunityLogged,
  });
  session.congestion = null;
}

function maybeLogOpportunity(): void {
  if (!session?.congestion || session.congestion.opportunityLogged) return;
  const sprint = session.snapshot.sprint;
  const org = session.snapshot.org;
  if (!sprint || !org || sprint.complete) return;
  const available = availableReviewActions(sprint, org, session.snapshot.tick);
  if (available.length === 0) return;
  session.congestion.opportunityLogged = true;
  logTbf('bf_review_opportunity', { availableActions: available });
}

/** スプリント開始・渋滞区間・機会・終了を、画面の現在状態から一度ずつ記録する。 */
export function observeTbfPlay(input: {
  seed: string;
  difficulty: string;
  speed: number;
  phase: string;
  status: string;
  sprintId: string | null;
  tick: number;
  sprint: SprintState | null;
  org: OrgState;
}): void {
  if (!isTbfEnabled()) return;
  initTbfLog();
  if (!session) return;

  const reviewQueue = input.sprint ? reviewQueueLength(input.sprint.tasks) : 0;
  updateTbfSnapshot({
    seed: input.seed,
    sprintId: input.sprintId,
    tick: input.tick,
    reviewQueue,
    focus: input.sprint?.focus ?? 0,
    seniorHp: input.org.seniorHp,
    difficulty: input.difficulty,
    speed: input.speed,
    morale: input.org.morale,
    delivered: input.sprint?.metrics.delivered,
    interventionsUsed: input.sprint?.metrics.interventionsUsed,
    phase: input.phase,
    status: input.status,
    sprintComplete: input.sprint?.complete ?? false,
    sprint: input.sprint,
    org: input.org,
  });

  if (input.phase === 'sprint' && input.sprintId && input.sprint && !input.sprint.complete) {
    if (!session.startedSprints.has(input.sprintId)) {
      session.startedSprints.add(input.sprintId);
      session.prevReviewQueue = null;
      session.congestion = null;
      logTbf('bf_sprint_start', {
        difficulty: input.difficulty,
        speed: input.speed,
      });
    }
  }

  if (input.sprintId && input.sprint && session.startedSprints.has(input.sprintId)) {
    const prev = session.prevReviewQueue;
    if (
      !session.congestion &&
      reviewQueue >= TBF_CONGESTION_THRESHOLD &&
      (prev === null || prev < TBF_CONGESTION_THRESHOLD)
    ) {
      session.congestion = {
        sprintId: input.sprintId,
        startTick: input.tick,
        startElapsedMs: Date.now() - session.startedAt,
        opportunityLogged: false,
      };
      logTbf('bf_review_congestion_start');
    }
    maybeLogOpportunity();
    if (session.congestion && reviewQueue < TBF_CONGESTION_THRESHOLD) {
      endCongestion('cleared');
    }
    session.prevReviewQueue = reviewQueue;
  }

  const sprintEnded =
    Boolean(input.sprintId) &&
    Boolean(input.sprint?.complete) &&
    session.startedSprints.has(input.sprintId!) &&
    !session.endedSprints.has(input.sprintId!);
  const runLost = input.status === 'lost' || input.phase === 'lost';
  if (sprintEnded || (runLost && input.sprintId && session.startedSprints.has(input.sprintId))) {
    const sprintId = input.sprintId!;
    if (!session.endedSprints.has(sprintId)) {
      if (session.congestion) endCongestion(runLost ? 'sprint_end' : 'sprint_end');
      session.endedSprints.add(sprintId);
      logTbf('bf_sprint_end', {
        outcome: runLost ? 'defeat' : 'complete',
        interventionsUsed: input.sprint?.metrics.interventionsUsed ?? 0,
        delivered: input.sprint?.metrics.delivered ?? 0,
        seniorHpEnd: input.org.seniorHp,
      });
    }
  }
}

export function logTbfActionInspect(actionId: ActionId, path: TbfPath, available: boolean): void {
  logTbf('bf_action_inspect', { actionId, path, available });
}

export function logTbfFieldOpen(): void {
  if (!isTbfEnabled()) return;
  initTbfLog();
  if (!session || session.fieldOpen) return;
  session.fieldOpen = true;
  logTbf('bf_field_open');
}

export function logTbfFieldClose(reason: TbfFieldCloseReason): void {
  if (!isTbfEnabled()) return;
  initTbfLog();
  if (!session || !session.fieldOpen) return;
  session.fieldOpen = false;
  logTbf('bf_field_close', { reason });
}

export function logTbfFieldReconfirm(actionId: ActionId): void {
  logTbf('bf_field_reconfirm', { actionId });
}

export function logTbfIntervention(input: {
  actionId: ActionId;
  path: TbfPath;
  ok: boolean;
  reason?: string;
  processedCount: number;
  focusConsumed: number;
  seniorHpConsumed: number;
  moraleConsumed: number;
}): void {
  logTbf('bf_intervention', {
    actionId: input.actionId,
    path: input.path,
    ok: input.ok,
    reason: input.reason ?? null,
    processedCount: input.processedCount,
    focusConsumed: input.focusConsumed,
    seniorHpConsumed: input.seniorHpConsumed,
    moraleConsumed: input.moraleConsumed,
  });
  if (
    input.ok &&
    (TBF_REVIEW_ACTIONS as readonly string[]).includes(input.actionId) &&
    session?.congestion
  ) {
    endCongestion('responded');
  }
}

export function logTbfCardPlayed(cardId: string): void {
  logTbf('bf_card_played', { cardId });
}

export function exportTbfLog(): string {
  if (!isTbfEnabled()) return '';
  initTbfLog();
  if (!session) return '';
  const payload: TbfExportPayload = {
    sessionId: session.sessionId,
    playerId: session.playerId,
    variant: session.variant,
    exportedAt: new Date().toISOString(),
    events: session.events,
  };
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (typeof document !== 'undefined') {
    downloadTextFile(`tbf-log-${session.variant}-${session.sessionId}.json`, text);
  }
  return text;
}

export function readTbfSessionStorage(): string | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    return sessionStorage.getItem(TBF_STORAGE_KEY);
  } catch {
    return null;
  }
}

declare global {
  interface Window {
    __tbfLog?: TbfLogEvent[];
    __tbfExport?: () => string;
  }
}
