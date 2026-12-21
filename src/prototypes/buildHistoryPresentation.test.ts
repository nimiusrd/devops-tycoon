import { describe, expect, it } from 'vitest';
import { advance } from '../../tests/unit/helpers/runFlow';
import { RunEngine } from '../sim/run/engine';
import { defaultMeta, MAX_PREFERRED_CARDS } from '../state/meta';
import {
  REPLAY_SCHEMA_VERSION,
  snapshotReplayContent,
  type ReplayBlob,
  type ReplayKeyframe,
} from '../state/replay';
import { CURRENT_RUN_RULESET } from '../state/runPersistence';
import { addBuildHistory, resolveContentStatus, type BuildHistoryEntry } from './buildHistory';
import {
  compareBuildHistoryPresentation,
  contentStatusLabel,
  presentBuildSummary,
  presentRegisterPrompt,
  proposePreferredCards,
} from './buildHistoryPresentation';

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

describe('RI-293 次比較: 表示密度・文言・研修方針・登録入口', () => {
  it('compact と detailed は同じ識別（施策集合・勝敗ラベル）を保ち、compact だけ詳細を省略する', () => {
    const compact = presentBuildSummary(entry, 'compact');
    const detailed = presentBuildSummary(entry, 'detailed');
    expect(compact.identityCardIds).toEqual(detailed.identityCardIds);
    expect(compact.outcomeLabel).toBe(detailed.outcomeLabel);
    expect(compact.identityCardIds.length).toBeGreaterThan(0);
    expect(compact.lineCount).toBeLessThan(detailed.lineCount);
    expect(compact.charCount).toBeLessThan(detailed.charCount);
    expect(compact.omits).toEqual(
      expect.arrayContaining(['cardLevels', 'cardStatus', 'rosterTraits']),
    );
    expect(detailed.omits).toEqual([]);
    expect(detailed.lines.some((line) => line.includes('Lv'))).toBe(true);
    expect(compact.lines.every((line) => !line.includes('Lv'))).toBe(true);
  });

  it('changed 文言は code / short / explanatory で長さと意味が分かれ、履歴へは保存しない', () => {
    expect(contentStatusLabel('changed', 'code')).toBe('changed');
    expect(contentStatusLabel('changed', 'short')).toBe('定義変更');
    expect(contentStatusLabel('changed', 'explanatory')).toContain('違う');
    expect(contentStatusLabel('retired', 'short')).toBe('廃止');
    expect(contentStatusLabel('unknown', 'explanatory')).toContain('記録時定義が無');
    expect(contentStatusLabel('present', 'short')).toBe('あり');
    const resolved = resolveContentStatus(entry.summary);
    expect(resolved.cards.every((card) => !('statusLabel' in card))).toBe(true);
    expect(
      [...contentStatusLabel('changed', 'short')].length <
        [...contentStatusLabel('changed', 'explanatory')].length,
    ).toBe(true);
  });

  it('終端デッキからの研修方針提案は貸与に見え、start-only は開始条件だけを返す', () => {
    const meta = defaultMeta();
    const startOnly = proposePreferredCards(entry, meta, 'start-only');
    const terminal = proposePreferredCards(entry, meta, 'terminal-unlocked');
    expect(startOnly.preferredCardIds).toEqual(entry.summary.start?.preferredCardIds ?? []);
    expect(startOnly.looksLikeLending).toBe(false);
    expect(terminal.looksLikeLending).toBe(terminal.preferredCardIds.length > 0);
    expect(terminal.preferredCardIds.length).toBeGreaterThan(0);
    expect(terminal.preferredCardIds.length).toBeLessThanOrEqual(MAX_PREFERRED_CARDS);
    const unlocked = new Set(
      resolveContentStatus(entry.summary)
        .cards.filter((card) => card.status === 'current' || card.status === 'changed')
        .map((card) => card.defId),
    );
    expect(terminal.preferredCardIds.every((id) => unlocked.has(id))).toBe(true);

    const lockedMeta = defaultMeta();
    const withLocked = proposePreferredCards(
      {
        ...entry,
        summary: {
          ...entry.summary,
          cards: [
            ...entry.summary.cards,
            {
              defId: 'review-bot',
              name: 'レビューBot導入',
              count: 1,
              maxLevel: 1,
              recorded: entry.summary.cards[0]?.recorded ?? null,
            },
          ],
        },
      },
      lockedMeta,
      'terminal-unlocked',
    );
    expect(withLocked.excluded.locked).toContain('review-bot');
    expect(withLocked.preferredCardIds).not.toContain('review-bot');
  });

  it('廃止・不明カードは研修方針へ入れず、上限超過分は overCap に残す', () => {
    const bloated: BuildHistoryEntry = {
      ...entry,
      summary: {
        ...entry.summary,
        cards: [
          ...entry.summary.cards,
          {
            defId: 'retired-card',
            name: '旧施策',
            count: 1,
            maxLevel: 1,
            recorded: {
              name: '旧施策',
              cost: 1,
              focusCost: 0,
              base: {},
              rarity: 'common',
              description: ['旧'],
            },
          },
          {
            defId: 'ghost-card',
            name: 'ghost-card',
            count: 1,
            maxLevel: 1,
            recorded: null,
          },
        ],
      },
    };
    const proposal = proposePreferredCards(bloated, defaultMeta(), 'terminal-unlocked');
    expect(proposal.excluded.retiredOrUnknown).toEqual(
      expect.arrayContaining(['retired-card', 'ghost-card']),
    );
    expect(proposal.preferredCardIds).not.toContain('retired-card');
    expect(proposal.preferredCardIds).not.toContain('ghost-card');

    // 完走デッキの施策種が上限より多ければ、超過分は overCap に残る。
    expect(entry.summary.cards.length).toBeGreaterThan(MAX_PREFERRED_CARDS);
    const capped = proposePreferredCards(entry, defaultMeta(), 'terminal-unlocked');
    expect(capped.preferredCardIds).toHaveLength(MAX_PREFERRED_CARDS);
    expect(capped.excluded.overCap.length).toBeGreaterThan(0);
    const accounted = new Set([
      ...capped.preferredCardIds,
      ...capped.excluded.overCap,
      ...capped.excluded.locked,
      ...capped.excluded.retiredOrUnknown,
    ]);
    expect(accounted.size).toBe(new Set(entry.summary.cards.map((card) => card.defId)).size);
  });

  it('登録入口はリザルトと一覧で見出しだけ変え、貸与しない旨と履歴上限を共有する', () => {
    const result = presentRegisterPrompt('result', entry.name);
    const list = presentRegisterPrompt('replay-list', entry.name);
    expect(result.showsLiveTerminal).toBe(true);
    expect(list.showsLiveTerminal).toBe(false);
    expect(result.canRenameExisting).toBe(true);
    expect(list.canRenameExisting).toBe(true);
    expect(result.notCarriedNote).toContain('引き継ぎません');
    expect(list.historyVsReplayNote).toContain('20件');
    expect(result.headline).not.toBe(list.headline);
  });

  it('比較結果は密度の同一識別・start-only 採用・貸与回避を記録する', () => {
    const comparison = compareBuildHistoryPresentation(entry, defaultMeta());
    expect(comparison.density.sameIdentity).toBe(true);
    expect(comparison.density.compact.lineCount).toBeLessThan(
      comparison.density.detailed.lineCount,
    );
    expect(comparison.preferred.startOnly.looksLikeLending).toBe(false);
    expect(comparison.preferred.terminalUnlocked.looksLikeLending).toBe(true);
    expect(comparison.decision.preferred).toBe('start-only');
    expect(comparison.decision.density).toBe('compact');
    expect(comparison.decision.statusLabelList).toBe('short');
    expect(comparison.decision.statusLabelDetail).toBe('explanatory');
    expect(comparison.register.result.showsLiveTerminal).toBe(true);
    expect(comparison.register.replayList.showsLiveTerminal).toBe(false);
  });
});
