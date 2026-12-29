#!/usr/bin/env node
/**
 * テーマBF プレイテストログから、BRIEF の機械計測指標を計算する。
 *
 *   node scripts/tbf-metrics.mjs docs/prototypes/theme-bf/sample-log-A.json
 *   node scripts/tbf-metrics.mjs --compare A.json B.json
 */
import { readFileSync } from 'node:fs';

const REVIEW_ACTIONS = new Set(['interruptReview', 'pairReview', 'andon']);

function loadLog(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const events = Array.isArray(raw) ? raw : raw.events;
  if (!Array.isArray(events)) {
    throw new Error(`${path} に events 配列がありません`);
  }
  return {
    path,
    variant: raw.variant ?? events[0]?.variant ?? '?',
    sessionId: raw.sessionId ?? events[0]?.sessionId ?? null,
    events,
  };
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function sprintIds(events) {
  return [...new Set(events.map((event) => event.sprintId).filter(Boolean))];
}

function windowsOf(events) {
  const windows = [];
  let current = null;
  for (const event of events) {
    if (event.event === 'bf_review_congestion_start') {
      current = {
        sprintId: event.sprintId,
        startTick: event.tick,
        startSeq: event.seq,
        hadOpportunity: false,
        end: null,
      };
    } else if (
      current &&
      event.event === 'bf_review_opportunity' &&
      event.sprintId === current.sprintId
    ) {
      current.hadOpportunity = true;
    } else if (
      current &&
      event.event === 'bf_review_congestion_end' &&
      event.sprintId === current.sprintId
    ) {
      current.end = event;
      if (event.hadOpportunity) current.hadOpportunity = true;
      windows.push(current);
      current = null;
    }
  }
  return windows;
}

function roundTrips(events) {
  let switches = 0;
  let lastPath = null;
  let maxRun = 0;
  let run = 0;
  for (const event of events) {
    if (event.event === 'bf_intervention' && event.ok) {
      lastPath = null;
      run = 0;
      continue;
    }
    if (event.event !== 'bf_action_inspect') continue;
    if (event.path !== 'bar' && event.path !== 'field') continue;
    if (lastPath && lastPath !== event.path) {
      switches += 1;
      run += 1;
      maxRun = Math.max(maxRun, run);
    } else if (lastPath === event.path) {
      run = 0;
    }
    lastPath = event.path;
  }
  return { switches, maxConsecutiveSwitches: maxRun, flagged: maxRun >= 3 };
}

function doubleFires(events) {
  const seen = new Map();
  const hits = [];
  for (const event of events) {
    if (event.event !== 'bf_intervention' || !event.ok) continue;
    const key = `${event.sprintId}:${event.tick}:${event.actionId}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count === 2) hits.push(event);
  }
  return hits;
}

function decisions(events) {
  let interventions = 0;
  let cards = 0;
  let skips = 0;
  let lastInspect = null;
  let lastFieldOpen = false;
  for (const event of events) {
    if (event.event === 'bf_intervention' && event.ok) {
      interventions += 1;
      lastInspect = null;
    } else if (event.event === 'bf_card_played') {
      cards += 1;
    } else if (event.event === 'bf_action_inspect') {
      lastInspect = event;
    } else if (event.event === 'bf_field_open') {
      lastFieldOpen = true;
    } else if (event.event === 'bf_field_close') {
      if (
        lastFieldOpen &&
        (event.reason === 'cancel' || event.reason === 'esc' || event.reason === 'toggle')
      ) {
        skips += 1;
      }
      lastFieldOpen = false;
      lastInspect = null;
    } else if (event.event === 'bf_intervention' && !event.ok) {
      lastInspect = event;
    }
  }
  void lastInspect;
  return {
    successfulInterventions: interventions,
    cards,
    explicitSkips: skips,
    decisions: interventions + cards + skips,
    interventionsPlusCards: interventions + cards,
  };
}

function reinterveneWithin10(events, windows) {
  const responded = windows.filter((window) => window.end?.reason === 'responded');
  if (responded.length === 0) return { denom: 0, avoided: 0, rate: null };
  let avoided = 0;
  for (const window of responded) {
    const endTick = window.end.tick;
    const later = events.find(
      (event) =>
        event.event === 'bf_intervention' &&
        event.ok &&
        REVIEW_ACTIONS.has(event.actionId) &&
        event.sprintId === window.sprintId &&
        event.tick > endTick &&
        event.tick <= endTick + 10,
    );
    if (!later) avoided += 1;
  }
  return { denom: responded.length, avoided, rate: avoided / responded.length };
}

export function computeTbfMetrics(log) {
  const { events } = log;
  const windows = windowsOf(events);
  const valid = windows.filter((window) => window.hadOpportunity);
  const responded = valid.filter((window) => window.end?.reason === 'responded');
  const unresolved = valid.filter((window) => window.end?.reason !== 'responded');
  const responseTicks = responded.map(
    (window) => window.end.elapsedTicks ?? window.end.tick - window.startTick,
  );
  const responseMs = responded.map(
    (window) =>
      (window.end.elapsedMs ?? 0) -
      (events.find((event) => event.seq === window.startSeq)?.elapsedMs ?? 0),
  );
  const interventions = events.filter((event) => event.event === 'bf_intervention');
  const successes = interventions.filter((event) => event.ok);
  const failures = interventions.filter((event) => !event.ok);
  const reviewSuccess = successes.filter((event) => REVIEW_ACTIONS.has(event.actionId));
  const fieldReviewSuccess = reviewSuccess.filter((event) => event.path === 'field');
  const starts = events.filter((event) => event.event === 'bf_sprint_start');
  const ends = events.filter((event) => event.event === 'bf_sprint_end');
  const sprints = sprintIds(events);
  const sprintsWithoutIntervention = sprints.filter(
    (sprintId) => !successes.some((event) => event.sprintId === sprintId),
  );
  const byPath = {};
  const byAction = {};
  const failReasons = {};
  for (const event of successes) {
    byPath[event.path] = (byPath[event.path] ?? 0) + 1;
    byAction[event.actionId] = (byAction[event.actionId] ?? 0) + 1;
  }
  for (const event of failures) {
    const reason = event.reason ?? 'unknown';
    failReasons[reason] = (failReasons[reason] ?? 0) + 1;
  }
  const fieldUsed =
    fieldReviewSuccess.length > 0 || events.some((event) => event.event === 'bf_field_open');
  const stall = starts.length > 0 && ends.length < starts.length;
  const delivered = ends.map((event) => event.delivered ?? 0);
  const seniorHpEnd = ends.map((event) => event.seniorHpEnd ?? event.seniorHp);
  const decision = decisions(events);
  const trips = roundTrips(events);
  const doubles = doubleFires(events);

  return {
    variant: log.variant,
    sessionId: log.sessionId,
    plays: 1,
    sprints: starts.length,
    congestionWindows: windows.length,
    validCongestionWindows: valid.length,
    respondedWindows: responded.length,
    unresolvedWindows: unresolved.length,
    primaryResponseRate: valid.length === 0 ? null : responded.length / valid.length,
    medianResponseTicks: median(responseTicks),
    medianResponseMs: median(responseMs),
    interventionSuccesses: successes.length,
    interventionFailures: failures.length,
    interventionsByPath: byPath,
    interventionsByAction: byAction,
    failureReasons: failReasons,
    fieldReviewSuccesses: fieldReviewSuccess.length,
    fieldUtilization:
      reviewSuccess.length === 0 ? null : fieldReviewSuccess.length / reviewSuccess.length,
    fieldUsed,
    sprintsWithoutIntervention: sprintsWithoutIntervention.length,
    noInterventionSprintRate:
      starts.length === 0 ? null : sprintsWithoutIntervention.length / starts.length,
    reconfirmCount: events.filter((event) => event.event === 'bf_field_reconfirm').length,
    inspectCount: events.filter((event) => event.event === 'bf_action_inspect').length,
    decisions: decision,
    roundTrips: trips,
    doubleFires: doubles.length,
    stallOrIncomplete: stall,
    deliveredPerSprint: delivered,
    seniorHpAtEnd: seniorHpEnd,
    meanDelivered:
      delivered.length === 0 ? null : delivered.reduce((a, b) => a + b, 0) / delivered.length,
    meanSeniorHpEnd:
      seniorHpEnd.length === 0 ? null : seniorHpEnd.reduce((a, b) => a + b, 0) / seniorHpEnd.length,
    noReinterventionWithin10: reinterveneWithin10(events, valid),
    humanJudgementLogFields: {
      hesitation: ['bf_action_inspect.path', 'bf_field_open', 'bf_field_close', 'roundTrips'],
      unintendedActivation: [
        'bf_intervention.ok',
        'bf_intervention.path',
        'bf_intervention.actionId',
        'tick',
      ],
      understanding: [
        'bf_intervention.actionId',
        'processedCount',
        'focusConsumed',
        'seniorHpConsumed',
        'moraleConsumed',
      ],
      feel: ['bf_intervention.processedCount', 'medianResponseTicks', 'noReinterventionWithin10'],
    },
  };
}

function printMetrics(label, metrics) {
  console.log(`## ${label} (${metrics.variant})`);
  console.log(JSON.stringify(metrics, null, 2));
}

function compare(a, b) {
  const rateA = a.primaryResponseRate;
  const rateB = b.primaryResponseRate;
  const deliveredDrop =
    a.meanDelivered && b.meanDelivered != null
      ? (a.meanDelivered - b.meanDelivered) / a.meanDelivered
      : null;
  const hpDrop =
    a.meanSeniorHpEnd && b.meanSeniorHpEnd != null
      ? (a.meanSeniorHpEnd - b.meanSeniorHpEnd) / a.meanSeniorHpEnd
      : null;
  return {
    primaryDelta: rateA == null || rateB == null ? null : rateB - rateA,
    guardDeliveredWorsenRatio: deliveredDrop,
    guardSeniorHpWorsenRatio: hpDrop,
    killGuard: (deliveredDrop != null && deliveredDrop >= 0.1) || (hpDrop != null && hpDrop >= 0.1),
  };
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('使い方: node scripts/tbf-metrics.mjs <log.json> [log.json...]');
  console.error('       node scripts/tbf-metrics.mjs --compare <A.json> <B.json>');
  process.exit(1);
}

if (args[0] === '--compare') {
  const left = computeTbfMetrics(loadLog(args[1]));
  const right = computeTbfMetrics(loadLog(args[2]));
  printMetrics(args[1], left);
  printMetrics(args[2], right);
  console.log('## compare B-A');
  console.log(JSON.stringify(compare(left, right), null, 2));
} else {
  for (const path of args) {
    printMetrics(path, computeTbfMetrics(loadLog(path)));
  }
}
