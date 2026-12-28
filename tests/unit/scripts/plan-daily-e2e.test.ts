import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DAILY_E2E_JOB_NAME,
  DAILY_E2E_WORKFLOW_FILE,
  DAILY_E2E_WORKFLOW_NAME,
  compareUrl,
  decideDailyE2e,
  formatE2eSummary,
  sanitizeRunUrl,
  selectLastSuccess,
} from '../../../scripts/plan-daily-e2e.mjs';

const shaA = 'a'.repeat(40);
const shaB = 'b'.repeat(40);
const runUrl = 'https://github.com/nimiusrd/devops-tycoon/actions/runs/42';

describe('decideDailyE2e', () => {
  it('schedule で前回成功 SHA と同じなら実行しない', () => {
    const decision = decideDailyE2e({
      eventName: 'schedule',
      targetSha: shaA,
      currentRunId: 9,
      lookupFailed: false,
      runs: [{ id: 8, headSha: shaA, htmlUrl: runUrl, e2eSucceeded: true }],
    });

    expect(decision).toMatchObject({
      runE2e: false,
      targetSha: shaA,
      lastSuccessSha: shaA,
      lastSuccessUrl: runUrl,
      lookupFailed: false,
    });
  });

  it('schedule で main が進んでいれば実行する', () => {
    const decision = decideDailyE2e({
      eventName: 'schedule',
      targetSha: shaB,
      currentRunId: 9,
      lookupFailed: false,
      runs: [{ id: 8, head_sha: shaA, html_url: runUrl, e2eSucceeded: true }],
    });

    expect(decision.runE2e).toBe(true);
    expect(decision.lastSuccessSha).toBe(shaA);
  });

  it('成功履歴がなければ schedule でも実行する', () => {
    const decision = decideDailyE2e({
      eventName: 'schedule',
      targetSha: shaA,
      currentRunId: 1,
      lookupFailed: false,
      runs: [],
    });

    expect(decision.runE2e).toBe(true);
    expect(decision.lastSuccessSha).toBe('');
  });

  it('workflow_dispatch は同じ SHA でも実行する', () => {
    const decision = decideDailyE2e({
      eventName: 'workflow_dispatch',
      targetSha: shaA,
      currentRunId: 9,
      lookupFailed: false,
      runs: [{ id: 8, headSha: shaA, e2eSucceeded: true }],
    });

    expect(decision.runE2e).toBe(true);
  });

  it('前回成功の取得に失敗したらスキップしない', () => {
    const decision = decideDailyE2e({
      eventName: 'schedule',
      targetSha: shaA,
      currentRunId: 9,
      lookupFailed: true,
      runs: [{ id: 8, headSha: shaA, e2eSucceeded: true }],
    });

    expect(decision).toMatchObject({ runE2e: true, lastSuccessSha: '', lookupFailed: true });
  });
});

describe('selectLastSuccess', () => {
  it('スキップ成功や自分自身を飛ばし、E2E が成功した最新の SHA を使う', () => {
    const last = selectLastSuccess(
      [
        { id: 10, headSha: shaB, htmlUrl: runUrl, e2eSucceeded: true },
        { id: 9, headSha: shaB, e2eSucceeded: false },
        { id: 8, headSha: shaA, htmlUrl: 'https://example.invalid/run', e2eSucceeded: true },
      ],
      10,
    );

    expect(last).toEqual({ sha: shaA, url: '' });
  });

  it('SHA が壊れている run は比較元にしない', () => {
    expect(selectLastSuccess([{ id: 1, headSha: 'main', e2eSucceeded: true }], 0)).toEqual({
      sha: '',
      url: '',
    });
  });
});

describe('formatE2eSummary', () => {
  it('対象 SHA と前回成功 SHA と差分と artifact を書く', () => {
    const summary = formatE2eSummary({
      workflowName: DAILY_E2E_WORKFLOW_NAME,
      checkName: DAILY_E2E_JOB_NAME,
      eventName: 'schedule',
      targetSha: shaB,
      baselineLabel: '前回成功 SHA',
      baselineSha: shaA,
      baselineUrl: runUrl,
      repository: 'nimiusrd/devops-tycoon',
      skipped: false,
      lookupFailed: false,
    });

    expect(summary).toContain('ワークフロー名: Daily E2E');
    expect(summary).toContain('チェック名: Daily E2E (Playwright)');
    expect(summary).toContain(`対象 SHA: \`${shaB}\``);
    expect(summary).toContain(`前回成功 SHA: \`${shaA}\``);
    expect(summary).toContain(compareUrl('nimiusrd/devops-tycoon', shaA, shaB));
    expect(summary).toContain('`playwright-report`');
    expect(summary).toContain('`playwright-traces`');
  });

  it('PR の差分は base から head までで、テストしたマージコミットも残す', () => {
    const mergeSha = 'c'.repeat(40);
    const summary = formatE2eSummary({
      workflowName: 'PR E2E',
      checkName: 'PR E2E (Playwright)',
      eventName: 'pull_request',
      targetSha: mergeSha,
      baselineLabel: 'base SHA',
      baselineSha: shaA,
      baselineUrl: '',
      repository: 'nimiusrd/devops-tycoon',
      headSha: shaB,
      skipped: false,
      lookupFailed: false,
    });

    expect(summary).toContain(`対象 SHA: \`${mergeSha}\``);
    expect(summary).toContain(`PR head SHA: \`${shaB}\``);
    expect(summary).toContain(compareUrl('nimiusrd/devops-tycoon', shaA, shaB));
    expect(summary).toContain('マージしたコミットをテストします');
  });

  it('変化がなければスキップ理由を書き、artifact 案内は出さない', () => {
    const summary = formatE2eSummary({
      workflowName: DAILY_E2E_WORKFLOW_NAME,
      checkName: DAILY_E2E_JOB_NAME,
      eventName: 'schedule',
      targetSha: shaA,
      baselineLabel: '前回成功 SHA',
      baselineSha: shaA,
      baselineUrl: runUrl,
      repository: 'nimiusrd/devops-tycoon',
      skipped: true,
      lookupFailed: false,
    });

    expect(summary).toContain('E2E は実行しません');
    expect(summary).not.toContain('playwright-report');
  });
});

describe('sanitizeRunUrl', () => {
  it('このリポジトリの Actions run URL だけを残す', () => {
    expect(sanitizeRunUrl(runUrl)).toBe(runUrl);
    expect(sanitizeRunUrl('https://example.invalid/run')).toBe('');
    expect(sanitizeRunUrl('javascript:alert(1)')).toBe('');
  });
});

describe('daily e2e workflow', () => {
  const daily = readFileSync(
    new URL('../../../.github/workflows/e2e-daily.yml', import.meta.url),
    'utf8',
  );
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

  it('日次ワークフロー名と、E2E 成功とみなす job 名が一致する', () => {
    expect(daily.startsWith(`name: ${DAILY_E2E_WORKFLOW_NAME}\n`)).toBe(true);
    expect(daily).toContain(`name: ${DAILY_E2E_JOB_NAME}`);
    expect(daily).toContain(`WORKFLOW_FILE: ${DAILY_E2E_WORKFLOW_FILE}`);
  });

  it('PR の CI は Lint & Unit だけを必須チェック名として残す', () => {
    expect(ci).toContain('name: Lint & Unit (Vitest)');
    expect(ci).not.toContain('E2E (Playwright)');
  });
});
