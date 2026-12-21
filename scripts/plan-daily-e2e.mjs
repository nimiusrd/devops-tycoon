import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DAILY_E2E_WORKFLOW_NAME = 'Daily E2E';
export const DAILY_E2E_JOB_NAME = 'Daily E2E (Playwright)';
export const DAILY_E2E_WORKFLOW_FILE = 'e2e-daily.yml';

const SHA_PATTERN = /^[0-9a-f]{40}$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RUN_URL_PATTERN =
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+$/;

function assertPattern(value, pattern, label) {
  if (!pattern.test(value)) {
    throw new Error(`${label} が不正です: ${value}`);
  }
}

export function sanitizeRunUrl(value) {
  return typeof value === 'string' && RUN_URL_PATTERN.test(value) ? value : '';
}

export function compareUrl(repository, baseSha, headSha) {
  if (!REPOSITORY_PATTERN.test(repository ?? '')) return '';
  if (!SHA_PATTERN.test(baseSha ?? '') || !SHA_PATTERN.test(headSha ?? '')) return '';
  if (baseSha === headSha) return '';
  return `https://github.com/${repository}/compare/${baseSha}...${headSha}`;
}

export function selectLastSuccess(runs, currentRunId) {
  const current = Number(currentRunId);
  for (const run of runs) {
    const id = Number(run.id);
    if (Number.isInteger(current) && current > 0 && id === current) continue;
    if (run.e2eSucceeded !== true) continue;
    const sha = String(run.headSha ?? run.head_sha ?? '');
    if (!SHA_PATTERN.test(sha)) continue;
    return { sha, url: sanitizeRunUrl(run.htmlUrl ?? run.html_url ?? '') };
  }
  return { sha: '', url: '' };
}

// schedule だけ、前回 E2E が成功した SHA と一致するときスキップする。
// 手動実行は同じ SHA でも走らせる。取得に失敗したときは実行する。
export function decideDailyE2e({ eventName, targetSha, runs, currentRunId, lookupFailed }) {
  if (!SHA_PATTERN.test(targetSha)) {
    throw new Error(`targetSha が不正です: ${targetSha}`);
  }
  if (lookupFailed) {
    return {
      runE2e: true,
      targetSha,
      lastSuccessSha: '',
      lastSuccessUrl: '',
      lookupFailed: true,
    };
  }
  const last = selectLastSuccess(runs, currentRunId);
  const unchanged = last.sha !== '' && last.sha === targetSha;
  return {
    runE2e: eventName !== 'schedule' || !unchanged,
    targetSha,
    lastSuccessSha: last.sha,
    lastSuccessUrl: last.url,
    lookupFailed: false,
  };
}

export function formatE2eSummary({
  workflowName,
  checkName,
  eventName,
  targetSha,
  baselineLabel,
  baselineSha,
  baselineUrl,
  repository,
  headSha = '',
  skipped,
  lookupFailed,
}) {
  const lines = [
    `## ${workflowName}`,
    '',
    `- ワークフロー名: ${workflowName}`,
    `- チェック名: ${checkName}`,
    `- トリガー: ${eventName}`,
    `- 対象 SHA: \`${targetSha}\``,
    `- ${baselineLabel}: ${baselineSha ? `\`${baselineSha}\`` : 'なし'}`,
  ];
  if (headSha && headSha !== targetSha) {
    lines.push(`- PR head SHA: \`${headSha}\``);
  }
  if (baselineUrl) {
    lines.push(`- 比較元の run: ${baselineUrl}`);
  }
  const diffHead = headSha || targetSha;
  const diff = compareUrl(repository, baselineSha, diffHead);
  if (diff) {
    lines.push(`- 差分: ${diff}`);
  } else if (baselineSha && baselineSha === diffHead) {
    lines.push('- 差分: 比較する SHA は同じです');
  } else if (lookupFailed) {
    lines.push('- 差分: 前回成功 SHA を取得できなかったため、この実行をスキップしません');
  } else {
    lines.push('- 差分: 比較元がないため、この SHA が最初の対象です');
  }
  lines.push('');
  if (headSha && headSha !== targetSha) {
    lines.push('pull_request では、base に head をマージしたコミットをテストします。');
    lines.push('');
  }
  if (skipped) {
    lines.push('前回成功した SHA から対象が変わっていないため、E2E は実行しません。');
  } else {
    lines.push('失敗したときは、この job の artifact を開いてください。');
    lines.push('');
    lines.push('- `playwright-report`: HTML レポート（失敗テストの trace を含む）');
    lines.push('- `playwright-traces`: `test-results` の trace');
  }
  return `${lines.join('\n')}\n`;
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

function parseJsonLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function lookupErrorKind(detail) {
  if (detail.includes('404')) return 'not-found';
  return 'failed';
}

function listSuccessfulRuns(repository, workflowFile, branch) {
  const params = new URLSearchParams({
    status: 'success',
    branch,
    // スキップだけの成功がこれより続くと、次の schedule は再実行する。
    per_page: '30',
  });
  try {
    const text = gh([
      'api',
      `repos/${repository}/actions/workflows/${workflowFile}/runs?${params}`,
      '--jq',
      '.workflow_runs[] | {id,head_sha,html_url}',
    ]);
    return { runs: parseJsonLines(text), lookupFailed: false };
  } catch (error) {
    const detail = `${error.stderr ?? ''}${error.message ?? ''}`;
    if (lookupErrorKind(detail) === 'not-found') return { runs: [], lookupFailed: false };
    console.log('前回成功の workflow run を取得できなかったため、E2E を実行します');
    return { runs: [], lookupFailed: true };
  }
}

function runExecutedE2e(repository, runId) {
  try {
    const text = gh([
      'api',
      `repos/${repository}/actions/runs/${runId}/jobs?per_page=100`,
      '--jq',
      '.jobs[] | {name,conclusion}',
    ]);
    return parseJsonLines(text).some(
      (job) => job.name === DAILY_E2E_JOB_NAME && job.conclusion === 'success',
    );
  } catch (error) {
    const detail = `${error.stderr ?? ''}${error.message ?? ''}`;
    console.log(`run ${runId} の job を取得できませんでした: ${lookupErrorKind(detail)}`);
    return null;
  }
}

function writeOutput(key, value) {
  const line = `${key}=${value}\n`;
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    console.log(line.trim());
    return;
  }
  appendFileSync(outputPath, line);
}

function writeSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) {
    console.log(markdown);
    return;
  }
  appendFileSync(summaryPath, markdown);
}

function readSummaryEnv() {
  const workflowName = process.env.WORKFLOW_NAME ?? '';
  const checkName = process.env.CHECK_NAME ?? '';
  const eventName = process.env.EVENT_NAME ?? '';
  const targetSha = process.env.TARGET_SHA ?? '';
  const baselineLabel = process.env.BASELINE_LABEL || '前回成功 SHA';
  const baselineSha = process.env.BASELINE_SHA ?? '';
  const repository = process.env.REPOSITORY ?? '';
  if (!workflowName || !checkName || !eventName) {
    throw new Error('WORKFLOW_NAME, CHECK_NAME, EVENT_NAME は必須です');
  }
  assertPattern(targetSha, SHA_PATTERN, 'TARGET_SHA');
  assertPattern(repository, REPOSITORY_PATTERN, 'REPOSITORY');
  if (baselineSha) assertPattern(baselineSha, SHA_PATTERN, 'BASELINE_SHA');
  const headSha = process.env.HEAD_SHA ?? '';
  if (headSha) assertPattern(headSha, SHA_PATTERN, 'HEAD_SHA');
  return {
    workflowName,
    checkName,
    eventName,
    targetSha,
    baselineLabel,
    baselineSha,
    baselineUrl: sanitizeRunUrl(process.env.BASELINE_URL ?? ''),
    headSha,
    repository,
    skipped: process.env.SKIPPED === 'true',
    lookupFailed: process.env.LOOKUP_FAILED === 'true',
  };
}

function runPlan() {
  const repository = process.env.REPOSITORY ?? '';
  const workflowFile = process.env.WORKFLOW_FILE || DAILY_E2E_WORKFLOW_FILE;
  const branch = process.env.BRANCH ?? '';
  const eventName = process.env.EVENT_NAME ?? '';
  const targetSha = process.env.TARGET_SHA ?? '';
  const currentRunId = process.env.RUN_ID ?? '';
  assertPattern(repository, REPOSITORY_PATTERN, 'REPOSITORY');
  assertPattern(workflowFile, /^[A-Za-z0-9._-]+$/, 'WORKFLOW_FILE');
  if (!branch || /[\0\r\n]/.test(branch)) throw new Error('BRANCH が不正です');
  if (!eventName || /[\0\r\n]/.test(eventName)) throw new Error('EVENT_NAME が不正です');
  assertPattern(targetSha, SHA_PATTERN, 'TARGET_SHA');

  const listed = listSuccessfulRuns(repository, workflowFile, branch);
  let lookupFailed = listed.lookupFailed;
  const runs = [];
  if (!lookupFailed) {
    for (const run of listed.runs) {
      const executed = runExecutedE2e(repository, run.id);
      if (executed === null) {
        lookupFailed = true;
        break;
      }
      if (!executed) continue;
      runs.push({ ...run, e2eSucceeded: true });
      break;
    }
  }
  const decision = decideDailyE2e({
    eventName,
    targetSha,
    runs,
    currentRunId,
    lookupFailed,
  });
  writeOutput('run_e2e', decision.runE2e ? 'true' : 'false');
  writeOutput('target_sha', decision.targetSha);
  writeOutput('last_success_sha', decision.lastSuccessSha);
  writeOutput('last_success_url', decision.lastSuccessUrl);
  writeOutput('lookup_failed', decision.lookupFailed ? 'true' : 'false');
  if (!decision.runE2e) {
    writeSummary(
      formatE2eSummary({
        workflowName: DAILY_E2E_WORKFLOW_NAME,
        checkName: DAILY_E2E_JOB_NAME,
        eventName,
        targetSha: decision.targetSha,
        baselineLabel: '前回成功 SHA',
        baselineSha: decision.lastSuccessSha,
        baselineUrl: decision.lastSuccessUrl,
        repository,
        skipped: true,
        lookupFailed: false,
      }),
    );
  }
}

function runSummary() {
  writeSummary(formatE2eSummary(readSummaryEnv()));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const command = process.argv[2] ?? 'plan';
  if (command === 'plan') runPlan();
  else if (command === 'summary') runSummary();
  else throw new Error(`不明なコマンドです: ${command}`);
}
