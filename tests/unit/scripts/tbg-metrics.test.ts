import { describe, expect, it } from 'vitest';
import { analyzeThemeBgLog, compareThemeBgLogs } from '../../../scripts/tbg-metrics.mjs';

function plan(codingCount: number, aiCount: number, reviewHelp: boolean) {
  return {
    members: [],
    codingCount,
    reviewCount: 3 - codingCount,
    benchCount: 0,
    aiCount,
    reviewHelp,
  };
}

function sampleLog(variant: 'A' | 'B', x: ReturnType<typeof plan>, y: ReturnType<typeof plan>) {
  return {
    sessionId: `${variant}-session`,
    variant,
    playerId: 'P1',
    order: 'xy',
    events: [
      { event: 'bg_case_start', seq: 1, caseIndex: 1, policy: 'X' },
      { event: 'bg_assign', seq: 2, caseIndex: 1, policy: 'X' },
      {
        event: 'bg_plan_commit',
        seq: 3,
        caseIndex: 1,
        policy: 'X',
        duplicate: false,
        plan: x,
      },
      {
        event: 'bg_trial_end',
        seq: 4,
        caseIndex: 1,
        policy: 'X',
        delivered: 600,
        deliveredPerSprint: 600,
        seniorHp: 80,
        planMatched: true,
        committedPlan: x,
        actualPlan: x,
      },
      { event: 'bg_case_start', seq: 5, caseIndex: 2, policy: 'Y' },
      { event: 'bg_panel_switch', seq: 6, caseIndex: 2, policy: 'Y' },
      { event: 'bg_ai_toggle', seq: 7, caseIndex: 2, policy: 'Y' },
      {
        event: 'bg_plan_commit',
        seq: 8,
        caseIndex: 2,
        policy: 'Y',
        duplicate: false,
        plan: y,
      },
      {
        event: 'bg_trial_end',
        seq: 9,
        caseIndex: 2,
        policy: 'Y',
        delivered: 500,
        deliveredPerSprint: 500,
        seniorHp: 90,
        planMatched: true,
        committedPlan: y,
        actualPlan: y,
      },
    ],
  };
}

describe('tbg-metrics', () => {
  it('追記Aの作り分けは Coding 人数と AI 配布人数だけで判定し、応援込みは参考にする', () => {
    const log = sampleLog('B', plan(2, 2, false), plan(1, 0, true));
    const summary = analyzeThemeBgLog(log);
    expect(summary.differentiation).toMatchObject({ success: true, aligned: 2, opposite: 0 });
    expect(summary.differentiationWithHelp).toMatchObject({ success: true, aligned: 3 });
    expect(summary.operationsUntilCommit).toEqual([1, 2]);
    expect(summary.operationsPlayTotal).toBe(3);
    expect(summary.seriousIssues).toEqual([]);
    expect(summary.questionAnswerCount).toBe(0);
  });

  it('同じ体制なら作り分け失敗、成果ガードと二重確定を検出する', () => {
    const same = plan(2, 1, false);
    const logA = sampleLog('A', same, same);
    const logB = sampleLog('B', plan(2, 2, false), plan(1, 0, false));
    logB.events.push({
      event: 'bg_plan_commit',
      seq: 10,
      caseIndex: 2,
      policy: 'Y',
      duplicate: true,
      plan: plan(1, 0, false),
    });
    logB.events[3].delivered = 400;
    logB.events[3].deliveredPerSprint = 400;
    logB.events[8].delivered = 300;
    logB.events[8].deliveredPerSprint = 300;
    const compared = compareThemeBgLogs(logA, logB);
    expect(compared.A.differentiation?.success).toBe(false);
    expect(compared.B.differentiation?.success).toBe(true);
    expect(compared.outcomeGuard.triggered).toBe(true);
    expect(compared.seriousIssues.B.some((issue) => issue.kind === 'double-commit')).toBe(true);
  });
});
