import type { LaneAssignment, RosterState } from '../sim/member/types';
import type { WhatIfPreview } from '../sim/run/types';
import { OFFICE_BUILD_SEED } from './officeBuild';

export const TBG_STORAGE_KEY = 'devops-tycoon-tbg-log';

export type ThemeBgView = 'current' | 'office';
export type ThemeBgOrder = 'xy' | 'yx';
export type ThemeBgPolicy = 'X' | 'Y';
export type ThemeBgPanel = 'formation' | 'org';

export interface ThemeBgQuery {
  enabled: boolean;
  view: ThemeBgView;
  order: ThemeBgOrder;
  playerId: string;
}

export interface ThemeBgMemberPlan {
  id: string;
  name: string;
  assignment: LaneAssignment;
  aiAssigned: boolean;
}

export interface ThemeBgPlan {
  members: ThemeBgMemberPlan[];
  codingCount: number;
  reviewCount: number;
  benchCount: number;
  aiCount: number;
  reviewHelp: boolean;
}

export interface ThemeBgForecastSummary {
  budget: number;
  teamReviewQueue: number;
  deliveredMin?: number;
  deliveredMax?: number;
  spreadMin?: number;
  spreadMax?: number;
  trials?: number;
}

export interface ThemeBgEvent {
  event: string;
  seq: number;
  sessionId: string;
  playerId: string;
  variant: 'A' | 'B';
  seed: string;
  caseIndex: 1 | 2;
  policy: ThemeBgPolicy;
  elapsedMs: number;
  [key: string]: unknown;
}

export interface ThemeBgExport {
  sessionId: string;
  playerId: string;
  variant: 'A' | 'B';
  view: ThemeBgView;
  order: ThemeBgOrder;
  seed: string;
  startedAt: string;
  events: ThemeBgEvent[];
}

const POLICY_COPY: Record<ThemeBgPolicy, { title: string; line: string }> = {
  X: {
    title: '実装重視',
    line: '方針 X「実装重視」: 出荷量をできるだけ増やす会社。',
  },
  Y: {
    title: '品質・安定重視',
    line: '方針 Y「品質・安定重視」: 作業の滞留と障害の延焼を抑え、安定して働く会社。',
  },
};

export function themeBgPolicyCopy(policy: ThemeBgPolicy) {
  return POLICY_COPY[policy];
}

export function parseThemeBgQuery(search: string): ThemeBgQuery {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const enabled = params.get('tbg') === '1';
  const view = params.get('bg_view') === 'current' ? 'current' : 'office';
  const order = params.get('bg_order') === 'yx' ? 'yx' : 'xy';
  return {
    enabled,
    view,
    order,
    playerId: params.get('bg_player') ?? '',
  };
}

export function themeBgVariant(view: ThemeBgView): 'A' | 'B' {
  return view === 'current' ? 'A' : 'B';
}

export function themeBgPolicies(order: ThemeBgOrder): [ThemeBgPolicy, ThemeBgPolicy] {
  return order === 'yx' ? ['Y', 'X'] : ['X', 'Y'];
}

export function summarizeThemeBgPlan(roster: RosterState, reviewHelp: boolean): ThemeBgPlan {
  const members = roster.members.map((member) => ({
    id: member.id,
    name: member.name,
    assignment: member.assignment,
    aiAssigned: member.aiAssigned,
  }));
  return {
    members,
    codingCount: members.filter((member) => member.assignment === 'coding').length,
    reviewCount: members.filter((member) => member.assignment === 'review').length,
    benchCount: members.filter((member) => member.assignment === 'bench').length,
    aiCount: members.filter((member) => member.aiAssigned).length,
    reviewHelp,
  };
}

export function themeBgPlansEqual(left: ThemeBgPlan, right: ThemeBgPlan): boolean {
  if (left.reviewHelp !== right.reviewHelp) return false;
  if (left.members.length !== right.members.length) return false;
  return left.members.every((member, index) => {
    const other = right.members[index];
    return (
      other &&
      member.id === other.id &&
      member.assignment === other.assignment &&
      member.aiAssigned === other.aiAssigned
    );
  });
}

export function summarizeThemeBgForecast(
  budget: number,
  teamReviewQueue: number,
  preview?: WhatIfPreview | null,
): ThemeBgForecastSummary {
  if (!preview) return { budget, teamReviewQueue };
  return {
    budget,
    teamReviewQueue,
    deliveredMin: Math.floor(preview.delivered.min),
    deliveredMax: Math.ceil(preview.delivered.max),
    spreadMin: Math.floor(preview.spread.min),
    spreadMax: Math.ceil(preview.spread.max),
    trials: preview.trials,
  };
}

function newSessionId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `tbg-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class ThemeBgLogger {
  readonly sessionId: string;
  readonly startedAt: string;
  readonly query: ThemeBgQuery;
  readonly variant: 'A' | 'B';
  private readonly startedMs: number;
  private seq = 0;
  private caseIndex: 1 | 2 = 1;
  private policy: ThemeBgPolicy;
  private events: ThemeBgEvent[] = [];

  constructor(query: ThemeBgQuery, now = Date.now()) {
    this.query = query;
    this.variant = themeBgVariant(query.view);
    this.sessionId = newSessionId();
    this.startedAt = new Date(now).toISOString();
    this.startedMs = now;
    this.policy = themeBgPolicies(query.order)[0];
    this.persist();
    this.publish();
  }

  setCase(caseIndex: 1 | 2, policy: ThemeBgPolicy) {
    this.caseIndex = caseIndex;
    this.policy = policy;
  }

  record(event: string, extra: Record<string, unknown> = {}, now = Date.now()) {
    const entry: ThemeBgEvent = {
      event,
      seq: ++this.seq,
      sessionId: this.sessionId,
      playerId: this.query.playerId,
      variant: this.variant,
      seed: OFFICE_BUILD_SEED,
      caseIndex: this.caseIndex,
      policy: this.policy,
      elapsedMs: Math.max(0, now - this.startedMs),
      ...extra,
    };
    this.events.push(entry);
    this.persist();
    this.publish();
    return entry;
  }

  exportPayload(): ThemeBgExport {
    return {
      sessionId: this.sessionId,
      playerId: this.query.playerId,
      variant: this.variant,
      view: this.query.view,
      order: this.query.order,
      seed: OFFICE_BUILD_SEED,
      startedAt: this.startedAt,
      events: this.events.map((event) => ({ ...event })),
    };
  }

  exportJson() {
    return `${JSON.stringify(this.exportPayload(), null, 2)}\n`;
  }

  private persist() {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(TBG_STORAGE_KEY, this.exportJson());
  }

  private publish() {
    if (typeof window === 'undefined') return;
    window.__tbgLog = this.exportPayload();
    window.__tbgExport = () => this.exportJson();
  }
}

/** 再読み込みで前プレイと混ざらないよう、起動時に保存済みログを捨てる。 */
export function resetThemeBgStorage() {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.removeItem(TBG_STORAGE_KEY);
}

declare global {
  interface Window {
    __tbgLog?: ThemeBgExport;
    __tbgExport?: () => string;
  }
}
