#!/usr/bin/env node
/**
 * テーマBG プレイテストログから、BRIEF 追記 C の第1段階判定項目を機械集計する。
 *
 * 使い方:
 *   node scripts/tbg-metrics.mjs <log.json>
 *   node scripts/tbg-metrics.mjs --compare <A.json> <B.json>
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OP_EVENTS = new Set([
  'bg_member_select',
  'bg_assign',
  'bg_ai_toggle',
  'bg_policy_toggle',
  'bg_panel_switch',
  'bg_reset',
]);

function loadLog(path) {
  const raw = JSON.parse(readFileSync(resolve(path), 'utf8'));
  if (!raw || !Array.isArray(raw.events)) {
    throw new Error(`${path} は events 配列を持つテーマBGログではありません`);
  }
  return raw;
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function eventsForCase(events, caseIndex) {
  return events.filter((event) => event.caseIndex === caseIndex);
}

function lastCommit(events, caseIndex) {
  return [...eventsForCase(events, caseIndex)]
    .reverse()
    .find((event) => event.event === 'bg_plan_commit' && event.duplicate !== true);
}

function trialEnd(events, caseIndex) {
  return eventsForCase(events, caseIndex).find((event) => event.event === 'bg_trial_end');
}

function operationsUntilCommit(events, caseIndex) {
  const commit = lastCommit(events, caseIndex);
  if (!commit) return null;
  return eventsForCase(events, caseIndex).filter(
    (event) => event.seq < commit.seq && OP_EVENTS.has(event.event),
  ).length;
}

function panelSwitchesUntilCommit(events, caseIndex) {
  const commit = lastCommit(events, caseIndex);
  if (!commit) return 0;
  return eventsForCase(events, caseIndex).filter(
    (event) => event.seq < commit.seq && event.event === 'bg_panel_switch',
  ).length;
}

function axis(xValue, yValue, preferHigherForX) {
  if (xValue === yValue) return 'same';
  const xWins = preferHigherForX ? xValue > yValue : xValue < yValue;
  return xWins ? 'aligned' : 'opposite';
}

function helpAxis(xHelp, yHelp) {
  if (xHelp === yHelp) return 'same';
  return !xHelp && yHelp ? 'aligned' : 'opposite';
}

function differentiation(xPlan, yPlan, includeHelp) {
  const axes = [
    axis(xPlan.codingCount, yPlan.codingCount, true),
    axis(xPlan.aiCount, yPlan.aiCount, true),
  ];
  if (includeHelp) axes.push(helpAxis(!!xPlan.reviewHelp, !!yPlan.reviewHelp));
  const aligned = axes.filter((value) => value === 'aligned').length;
  const opposite = axes.filter((value) => value === 'opposite').length;
  return {
    axes,
    aligned,
    opposite,
    success: aligned >= 1 && opposite === 0,
  };
}

function seriousIssues(log) {
  const issues = [];
  for (const caseIndex of [1, 2]) {
    const caseEvents = eventsForCase(log.events, caseIndex);
    const starts = caseEvents.filter((event) => event.event === 'bg_case_start');
    const commits = caseEvents.filter(
      (event) => event.event === 'bg_plan_commit' && event.duplicate !== true,
    );
    const duplicates = caseEvents.filter(
      (event) => event.event === 'bg_plan_commit' && event.duplicate === true,
    );
    const ends = caseEvents.filter((event) => event.event === 'bg_trial_end');
    if (starts.length === 0)
      issues.push({ caseIndex, kind: 'stuck', detail: 'bg_case_start がない' });
    if (commits.length === 0) issues.push({ caseIndex, kind: 'stuck', detail: '確定がない' });
    if (ends.length === 0) issues.push({ caseIndex, kind: 'stuck', detail: '試走終了がない' });
    if (commits.length > 1 || duplicates.length > 0) {
      issues.push({ caseIndex, kind: 'double-commit', detail: '二重確定' });
    }
    const end = ends[0];
    const commit = commits[0];
    if (end && commit) {
      if (end.planMatched === false) {
        issues.push({
          caseIndex,
          kind: 'plan-mismatch',
          detail: '確定プランと実測時の体制が不一致',
        });
      } else if (end.committedPlan && end.actualPlan) {
        const committed = end.committedPlan;
        const actual = end.actualPlan;
        const sameMembers = committed.members?.every((member, index) => {
          const other = actual.members?.[index];
          return (
            other &&
            member.id === other.id &&
            member.assignment === other.assignment &&
            member.aiAssigned === other.aiAssigned
          );
        });
        if (!sameMembers || committed.reviewHelp !== actual.reviewHelp) {
          issues.push({
            caseIndex,
            kind: 'plan-mismatch',
            detail: '確定プランと実測時の体制が不一致',
          });
        }
      }
    }
  }
  return issues;
}

export function analyzeThemeBgLog(log) {
  const commits = {
    1: lastCommit(log.events, 1),
    2: lastCommit(log.events, 2),
  };
  const ends = {
    1: trialEnd(log.events, 1),
    2: trialEnd(log.events, 2),
  };
  const byPolicy = {};
  for (const caseIndex of [1, 2]) {
    const policy = commits[caseIndex]?.policy ?? ends[caseIndex]?.policy;
    if (policy && commits[caseIndex]?.plan) byPolicy[policy] = commits[caseIndex].plan;
  }
  const judged = byPolicy.X && byPolicy.Y ? differentiation(byPolicy.X, byPolicy.Y, false) : null;
  const withHelp = byPolicy.X && byPolicy.Y ? differentiation(byPolicy.X, byPolicy.Y, true) : null;
  const operations = [1, 2].map((caseIndex) => operationsUntilCommit(log.events, caseIndex));
  const outcomes = [1, 2].map((caseIndex) => {
    const end = ends[caseIndex];
    if (!end) return null;
    return {
      caseIndex,
      policy: end.policy,
      delivered: end.delivered,
      deliveredPerSprint: end.deliveredPerSprint ?? end.delivered,
      seniorHp: end.seniorHp,
      spread: end.spread,
      reviewQueueMax: end.reviewQueueMax,
    };
  });
  return {
    sessionId: log.sessionId,
    variant: log.variant,
    playerId: log.playerId,
    order: log.order,
    differentiation: judged,
    differentiationWithHelp: withHelp,
    operationsUntilCommit: operations,
    operationsPlayTotal: operations.every((value) => value !== null)
      ? operations[0] + operations[1]
      : null,
    panelSwitches: [1, 2].map((caseIndex) => panelSwitchesUntilCommit(log.events, caseIndex)),
    outcomes,
    seriousIssues: seriousIssues(log),
    reviewHelpUsed: {
      X: byPolicy.X?.reviewHelp ?? null,
      Y: byPolicy.Y?.reviewHelp ?? null,
    },
    questionAnswerCount: log.events.filter((event) => event.event === 'bg_question_answer').length,
  };
}

function outcomeGuard(summaryA, summaryB) {
  const deliveredA = mean(summaryA.outcomes.filter(Boolean).map((item) => item.deliveredPerSprint));
  const deliveredB = mean(summaryB.outcomes.filter(Boolean).map((item) => item.deliveredPerSprint));
  const hpA = mean(summaryA.outcomes.filter(Boolean).map((item) => item.seniorHp));
  const hpB = mean(summaryB.outcomes.filter(Boolean).map((item) => item.seniorHp));
  const deliveredDrop =
    deliveredA && deliveredA !== 0 ? (deliveredA - deliveredB) / deliveredA : null;
  const hpDrop = hpA && hpA !== 0 ? (hpA - hpB) / hpA : null;
  return {
    deliveredPerSprint: { A: deliveredA, B: deliveredB, drop: deliveredDrop },
    seniorHp: { A: hpA, B: hpB, drop: hpDrop },
    triggered:
      (deliveredDrop !== null && deliveredDrop >= 0.1) || (hpDrop !== null && hpDrop >= 0.1),
  };
}

export function compareThemeBgLogs(logA, logB) {
  const a = analyzeThemeBgLog(logA);
  const b = analyzeThemeBgLog(logB);
  const rate = (summary) => (summary.differentiation?.success ? 1 : 0);
  const opsA = a.operationsPlayTotal;
  const opsB = b.operationsPlayTotal;
  return {
    A: a,
    B: b,
    differentiationRate: { A: rate(a), B: rate(b), delta: rate(b) - rate(a) },
    operationsMedian: {
      A: median([opsA].filter((value) => value !== null)),
      B: median([opsB].filter((value) => value !== null)),
      ratio:
        opsA && opsA !== 0 && opsB !== null ? opsB / opsA : opsA === 0 && opsB === 0 ? 1 : null,
    },
    outcomeGuard: outcomeGuard(a, b),
    seriousIssues: { A: a.seriousIssues, B: b.seriousIssues },
  };
}

function printSummary(label, summary) {
  console.log(`# ${label}`);
  console.log(JSON.stringify(summary, null, 2));
}

function main(argv) {
  if (argv[0] === '--compare') {
    if (argv.length < 3) {
      throw new Error('使い方: node scripts/tbg-metrics.mjs --compare <A.json> <B.json>');
    }
    const compared = compareThemeBgLogs(loadLog(argv[1]), loadLog(argv[2]));
    printSummary('compare', compared);
    return;
  }
  if (argv.length < 1) {
    throw new Error(
      '使い方: node scripts/tbg-metrics.mjs <log.json> | --compare <A.json> <B.json>',
    );
  }
  printSummary(argv[0], analyzeThemeBgLog(loadLog(argv[0])));
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (invokedDirectly) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
