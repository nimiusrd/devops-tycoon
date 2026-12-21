/**
 * RI-293 次比較の結果を docs/prototypes/build-history-presentation-comparison.json に書く。
 * 通常ランの保存・UIには接続しない。
 */
import { writeFileSync } from 'node:fs';
import { advance } from '../tests/unit/helpers/runFlow.ts';
import { RunEngine } from '../src/sim/run/engine.ts';
import { defaultMeta } from '../src/state/meta.ts';
import {
  REPLAY_SCHEMA_VERSION,
  snapshotReplayContent,
  type ReplayBlob,
  type ReplayKeyframe,
} from '../src/state/replay.ts';
import { CURRENT_RUN_RULESET } from '../src/state/runPersistence.ts';
import { addBuildHistory } from '../src/prototypes/buildHistory.ts';
import { compareBuildHistoryPresentation } from '../src/prototypes/buildHistoryPresentation.ts';

function finishedReplay(seed: string, finishedAt = 1000): ReplayBlob {
  const engine = new RunEngine({ seed, difficulty: 'normal' });
  engine.startRun('normal', [], seed);
  const keyframes: ReplayKeyframe[] = [];
  const push = () => {
    const frame = engine.exportReplayFrame();
    if (!frame) return;
    const entry = { phase: frame.phase, frame: structuredClone(frame) };
    if (keyframes[keyframes.length - 1]?.phase === entry.phase)
      keyframes[keyframes.length - 1] = entry;
    else keyframes.push(entry);
  };
  push();
  for (let guard = 0; engine.snapshot().status === 'playing' && guard < 40_000; guard += 1) {
    if (!advance(engine, { unlockEvolution: true })) break;
    push();
  }
  const s = engine.snapshot();
  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    id: `${seed}-${finishedAt}`,
    seed,
    difficulty: s.difficulty,
    trials: [...s.trials],
    finishedAt,
    outcome: {
      status: s.status as 'won' | 'lost',
      winType: s.winType,
      loseReason: s.loseReason,
      diagnosis: s.diagnosis,
      score: s.totals.delivered,
    },
    keyframes,
    ruleset: { ...CURRENT_RUN_RULESET },
    contentSnapshot: snapshotReplayContent(keyframes),
  };
}

const replay = finishedReplay('g1');
const [entry] = addBuildHistory([], replay, 'レビュー重視')!;
if (!entry) throw new Error('failed to add build history');
const comparison = compareBuildHistoryPresentation(entry, defaultMeta());
const payload = {
  generatedBy: 'npx tsx scripts/ri293-build-history-presentation-comparison.mts',
  isolation: {
    productionSim: false,
    productionUi: false,
    productionSave: false,
    productionRuleset: false,
  },
  rules: {
    seed: 'g1',
    difficulty: 'normal',
    trials: [],
    unlockEvolution: true,
    advance: 'tests/unit/helpers/runFlow.ts advance',
    density: ['compact', 'detailed'],
    statusLabelPolicies: ['code', 'short', 'explanatory'],
    preferredPolicies: ['start-only', 'terminal-unlocked'],
    registerSources: ['result', 'replay-list'],
  },
  comparison,
};

writeFileSync(
  new URL('../docs/prototypes/build-history-presentation-comparison.json', import.meta.url),
  `${JSON.stringify(payload, null, 2)}\n`,
);
console.log(
  JSON.stringify(
    {
      sameIdentity: comparison.density.sameIdentity,
      compactLines: comparison.density.compact.lineCount,
      detailedLines: comparison.density.detailed.lineCount,
      preferred: comparison.decision.preferred,
      terminalLending: comparison.preferred.terminalUnlocked.looksLikeLending,
    },
    null,
    2,
  ),
);
