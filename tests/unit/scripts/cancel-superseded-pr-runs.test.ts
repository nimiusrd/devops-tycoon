import { describe, expect, it } from 'vitest';
import {
  cancelFailureKind,
  planPullRequestRunCancellation,
  parseWorkflowRunLines,
  workflowRunsPath,
} from '../../../scripts/cancel-superseded-pr-runs.mjs';

const current = {
  currentRunId: 200,
  currentHeadSha: 'b'.repeat(40),
  prHeadSha: 'b'.repeat(40),
  prNumber: 802,
  headBranch: 'cursor/e2e-pr-concurrency-0fbf',
};

describe('planPullRequestRunCancellation', () => {
  it('最新コミットの run は、より小さい run ID の実行中・待ちだけを取り消す', () => {
    const plan = planPullRequestRunCancellation({
      ...current,
      runs: [
        { id: 100, status: 'in_progress', event: 'pull_request', pullRequestNumbers: [802] },
        { id: 150, status: 'queued', event: 'pull_request', pullRequestNumbers: [802] },
        { id: 180, status: 'completed', event: 'pull_request', pullRequestNumbers: [802] },
        { id: 190, status: 'in_progress', event: 'push', pullRequestNumbers: [802] },
        { id: 195, status: 'in_progress', event: 'pull_request', pullRequestNumbers: [803] },
        { id: 200, status: 'in_progress', event: 'pull_request', pullRequestNumbers: [802] },
        { id: 250, status: 'completed', event: 'pull_request', pullRequestNumbers: [802] },
      ],
    });

    expect(plan).toEqual({ superseded: false, cancelRunIds: [100, 150] });
  });

  it('より大きい実行中の run がある再実行は、自分だけを取り消す', () => {
    const plan = planPullRequestRunCancellation({
      ...current,
      runs: [
        { id: 100, status: 'in_progress', event: 'pull_request', pullRequestNumbers: [802] },
        { id: 250, status: 'queued', event: 'pull_request', pullRequestNumbers: [802] },
      ],
    });

    expect(plan).toEqual({ superseded: true, cancelRunIds: [200] });
  });

  it('Actions API の pull_requests フィールドを同じPRとして扱う', () => {
    const plan = planPullRequestRunCancellation({
      ...current,
      runs: [
        {
          id: 100,
          status: 'in_progress',
          event: 'pull_request',
          head_branch: current.headBranch,
          pull_requests: [802],
        },
      ],
    });

    expect(plan.cancelRunIds).toEqual([100]);
  });

  it('PR番号が空の run は同じ head branch のときだけ取り消す', () => {
    const plan = planPullRequestRunCancellation({
      ...current,
      runs: [
        {
          id: 100,
          status: 'waiting',
          event: 'pull_request',
          headBranch: current.headBranch,
          pullRequestNumbers: [],
        },
        {
          id: 110,
          status: 'pending',
          event: 'pull_request',
          headBranch: 'other',
          pullRequestNumbers: [],
        },
      ],
    });

    expect(plan.cancelRunIds).toEqual([100]);
  });

  it('自分が最新コミットでなくなった run は、自分だけを取り消して新しい run を残す', () => {
    const plan = planPullRequestRunCancellation({
      ...current,
      prHeadSha: 'c'.repeat(40),
      runs: [
        { id: 100, status: 'in_progress', event: 'pull_request', pullRequestNumbers: [802] },
        { id: 300, status: 'in_progress', event: 'pull_request', pullRequestNumbers: [802] },
      ],
    });

    expect(plan).toEqual({ superseded: true, cancelRunIds: [200] });
  });
});

describe('workflowRunsPath', () => {
  it('状態を指定せず、一つの一覧で後から実行中かを判定できる', () => {
    const path = workflowRunsPath('nimiusrd/devops-tycoon', 'cursor/topic');

    expect(path).toContain('workflows/ci.yml/runs?');
    expect(path).toContain('event=pull_request');
    expect(path).toContain('branch=cursor%2Ftopic');
    expect(path).not.toContain('status=');
  });

  it('指定した workflow ファイルの run だけを見る', () => {
    const path = workflowRunsPath('nimiusrd/devops-tycoon', 'cursor/topic', 'e2e-pr.yml');

    expect(path).toContain('workflows/e2e-pr.yml/runs?');
  });

  it('workflow ファイル名にパス区切りを受け付けない', () => {
    expect(() => workflowRunsPath('nimiusrd/devops-tycoon', 'topic', '../ci.yml')).toThrow(
      /workflowFile/,
    );
  });
});

describe('cancelFailureKind', () => {
  it('完了競合の 409 と権限不足の 403 は失敗にしない', () => {
    expect(cancelFailureKind('HTTP 409: Conflict')).toBe('already-finished');
    expect(cancelFailureKind('HTTP 403: Resource not accessible by integration')).toBe('forbidden');
    expect(cancelFailureKind('HTTP 500: Server Error')).toBe('fatal');
  });
});

describe('parseWorkflowRunLines', () => {
  it('gh が複数行で返す JSON を run の配列にする', () => {
    const runs = parseWorkflowRunLines(
      [
        '{"id":1,"status":"queued","event":"pull_request","head_branch":"topic","pull_requests":[7]}',
        '',
        '{"id":2,"status":"in_progress","event":"pull_request","head_branch":"topic","pull_requests":[7]}',
      ].join('\n'),
    );

    expect(runs.map((run) => run.id)).toEqual([1, 2]);
  });
});
