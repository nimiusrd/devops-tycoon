import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXED_STEP_MS } from '../data/balance/pacing';
import { assignMember, setAiAssigned } from '../sim/member';
import { createOfficeBuildStart, prepareOfficeBuild, prepareOfficeBuildSetup } from './officeBuild';
import {
  parseThemeBgQuery,
  resetThemeBgStorage,
  summarizeThemeBgPlan,
  TBG_STORAGE_KEY,
  THEME_BG_QUESTIONS,
  ThemeBgLogger,
  themeBgPlansEqual,
  themeBgPolicies,
} from './themeBg';

function finish(plan: ReturnType<typeof prepareOfficeBuild>) {
  const sprint = plan.launch.sprint!;
  plan.engine.step((sprint.config.maxTicks + 1) * FIXED_STEP_MS);
  const state = plan.engine.snapshot();
  const result = state.lastResult!;
  return {
    delivered: result.delivered,
    deliveredPerSprint: result.delivered,
    spread: result.spread,
    reviewQueueMax: result.reviewQueueMax,
    aiAssistedPct: result.aiAssistedPct,
    seniorHp: state.org.seniorHp,
    roster: state.roster,
    reviewHelpApplied: plan.reviewHelpApplied,
  };
}

describe('テーマBG 会社づくりプレイテスト', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: globalThis,
    });
  });

  afterEach(() => {
    resetThemeBgStorage();
    delete window.__tbgLog;
    delete window.__tbgExport;
  });

  it('クエリから A/B・方針順・プレイヤーを読む', () => {
    expect(parseThemeBgQuery('?rd=office-build')).toEqual({
      enabled: false,
      view: 'office',
      order: 'xy',
      playerId: '',
    });
    expect(
      parseThemeBgQuery('?rd=office-build&tbg=1&bg_view=current&bg_order=yx&bg_player=P1'),
    ).toEqual({
      enabled: true,
      view: 'current',
      order: 'yx',
      playerId: 'P1',
    });
    expect(themeBgPolicies('xy')).toEqual(['X', 'Y']);
    expect(themeBgPolicies('yx')).toEqual(['Y', 'X']);
  });

  it('A と B は同じ初期状態・同じ入力なら実測が出荷とシニアHPまで一致する', () => {
    const start = createOfficeBuildStart();
    const setupA = prepareOfficeBuildSetup(start, start.roster, false);
    const setupB = prepareOfficeBuildSetup(structuredClone(start), start.roster, false);
    expect(setupA.setup.phase).toBe('setup');
    expect(setupA.setup.roster).toEqual(setupB.setup.roster);
    expect(setupA.forecast.budget).toBe(45);
    expect(setupA.forecast.teamReviewQueue).toBe(10);

    const aiMember = start.roster.members.find((member) => member.aiAssigned)!;
    const otherCoder = start.roster.members.find(
      (member) => member.assignment === 'coding' && !member.aiAssigned,
    )!;
    const moved = assignMember(start.roster, aiMember.id, 'review');
    const roster = setAiAssigned(moved, otherCoder.id, true);

    const planA = prepareOfficeBuild(start, roster, true);
    const planB = prepareOfficeBuild(structuredClone(start), roster, true);
    expect(planA.reviewHelpApplied).toBe(true);
    expect(planA.forecast.budget).toBe(39);
    expect(finish(planA)).toEqual(finish(planB));
    expect(finish(prepareOfficeBuild(start, start.roster, false))).not.toEqual(finish(planA));
  });

  it('Reviewへ移すと AI が外れ、作り分け用の人数を数えられる', () => {
    const start = createOfficeBuildStart();
    const initial = summarizeThemeBgPlan(start.roster, false);
    const aiMember = start.roster.members.find((member) => member.aiAssigned)!;
    const moved = summarizeThemeBgPlan(assignMember(start.roster, aiMember.id, 'review'), true);
    expect(moved.members.find((member) => member.id === aiMember.id)?.aiAssigned).toBe(false);
    expect(moved.codingCount).toBe(initial.codingCount - 1);
    expect(moved.aiCount).toBe(initial.aiCount - 1);
    expect(themeBgPlansEqual(initial, moved)).toBe(false);
  });

  it('ログは再読み込み相当で前セッションと混ざらず、書き出しに共通項目がある', () => {
    sessionStorage.setItem(TBG_STORAGE_KEY, '{"sessionId":"old"}');
    resetThemeBgStorage();
    expect(sessionStorage.getItem(TBG_STORAGE_KEY)).toBeNull();

    const first = new ThemeBgLogger(parseThemeBgQuery('?tbg=1&bg_view=office&bg_player=P1'), 1_000);
    first.record('bg_case_start', { budget: 45 }, 1_010);
    const firstId = first.sessionId;
    resetThemeBgStorage();
    const second = new ThemeBgLogger(
      parseThemeBgQuery('?tbg=1&bg_view=current&bg_player=P2'),
      2_000,
    );
    second.setCase(2, 'Y');
    second.record('bg_plan_commit', { duplicate: false }, 2_050);

    const exported = JSON.parse(second.exportJson()) as {
      sessionId: string;
      variant: string;
      events: Array<Record<string, unknown>>;
    };
    expect(exported.sessionId).not.toBe(firstId);
    expect(exported.variant).toBe('A');
    expect(exported.events).toHaveLength(1);
    expect(exported.events[0]).toMatchObject({
      event: 'bg_plan_commit',
      seq: 1,
      sessionId: second.sessionId,
      playerId: 'P2',
      variant: 'A',
      seed: 'issue-736-office-build',
      caseIndex: 2,
      policy: 'Y',
      elapsedMs: 50,
    });
    expect(window.__tbgExport?.()).toContain(second.sessionId);
    expect(sessionStorage.getItem(TBG_STORAGE_KEY)).toContain(second.sessionId);
  });

  it('理解設問の回答本文を設問ごとに bg_question_answer へ残す', () => {
    const logger = new ThemeBgLogger(
      parseThemeBgQuery('?tbg=1&bg_view=office&bg_player=P1'),
      3_000,
    );
    logger.recordQuestionAnswer('priority', 'Coding を優先した', 3_100);
    logger.recordQuestionAnswer('play_feel', '4', 3_200);
    logger.record('bg_answer_checkpoint', { answered: true, phase: 'pre-result' }, 3_210);

    const answers = logger
      .exportPayload()
      .events.filter((event) => event.event === 'bg_question_answer');
    expect(answers).toHaveLength(2);
    expect(answers[0]).toMatchObject({
      event: 'bg_question_answer',
      caseIndex: 1,
      caseId: 1,
      policy: 'X',
      questionId: 'priority',
      questionText: THEME_BG_QUESTIONS.priority.text,
      answer: 'Coding を優先した',
      answerKind: 'text',
      answeredAt: new Date(3_100).toISOString(),
    });
    expect(answers[1]).toMatchObject({
      questionId: 'play_feel',
      answer: '4',
      answerKind: 'choice',
      answeredAt: new Date(3_200).toISOString(),
    });
    const events = logger.exportPayload().events;
    expect(events[events.length - 1]).toMatchObject({
      event: 'bg_answer_checkpoint',
      answered: true,
    });
  });
});
