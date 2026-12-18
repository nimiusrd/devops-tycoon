import { describe, expect, it } from 'vitest';
import {
  formatHandExchangeVisibleStatus,
  handExchangeAnnouncementKey,
  handExchangeAnnouncementText,
  publishHandExchangeAnnouncement,
  resolveHandExchangeDisabledReason,
  shouldAnnounceHandExchangeStatus,
} from '../../../src/render/handExchangeStatusView';
import { dealHand } from '../../../src/sim/cards';

const base = {
  exchangeUnavailableReason: undefined as string | undefined,
  paused: false,
  handLength: 0,
  exchangesUsed: 0,
  maxExchanges: 2,
  drawCount: 0,
  focus: 8,
  exchangeCost: 2,
};

describe('手札交換の利用不可理由', () => {
  it('呼び出し元の停止理由は山札0と手札0より優先する', () => {
    expect(
      resolveHandExchangeDisabledReason({
        ...base,
        exchangeUnavailableReason: 'スプリント時間の待機中',
        handLength: 0,
        drawCount: 0,
      }),
    ).toBe('スプリント時間の待機中');
  });

  it('一時停止中は手札0と山札0より優先する', () => {
    expect(
      resolveHandExchangeDisabledReason({
        ...base,
        paused: true,
        handLength: 0,
        drawCount: 0,
      }),
    ).toBe('一時停止中');
  });

  it('山札が空なら手札の有無より山札を理由にする', () => {
    expect(resolveHandExchangeDisabledReason({ ...base, handLength: 0, drawCount: 0 })).toBe(
      '山札がありません',
    );
    expect(resolveHandExchangeDisabledReason({ ...base, handLength: 3, drawCount: 0 })).toBe(
      '山札がありません',
    );
  });

  it('山札が残っているときだけ手札0を理由にする', () => {
    expect(resolveHandExchangeDisabledReason({ ...base, handLength: 0, drawCount: 1 })).toBe(
      '手札がありません',
    );
  });

  it('交換上限は山札0より先で、集中力不足は山札と手札があるときに出す', () => {
    expect(
      resolveHandExchangeDisabledReason({
        ...base,
        handLength: 2,
        drawCount: 0,
        exchangesUsed: 2,
      }),
    ).toBe('このスプリントの交換上限です');
    expect(
      resolveHandExchangeDisabledReason({
        ...base,
        handLength: 2,
        drawCount: 1,
        focus: 1,
      }),
    ).toBe('集中力不足（2必要）');
  });

  it('手札枚数以下の初期デッキは山札切れになり、4枚目から交換できる', () => {
    for (const deckSize of [0, 1, 2, 3]) {
      const piles = dealHand(deckSize, () => 0);
      expect(piles.drawOrder).toHaveLength(0);
      expect(
        resolveHandExchangeDisabledReason({
          ...base,
          handLength: piles.hand.length,
          drawCount: piles.drawOrder.length,
          focus: 13,
        }),
      ).toBe('山札がありません');
      expect(
        resolveHandExchangeDisabledReason({
          ...base,
          handLength: 0,
          drawCount: piles.drawOrder.length,
          focus: 8,
        }),
      ).toBe('山札がありません');
    }
    const ready = dealHand(4, () => 0);
    expect(ready.hand).toHaveLength(3);
    expect(ready.drawOrder).toHaveLength(1);
    expect(
      resolveHandExchangeDisabledReason({
        ...base,
        handLength: ready.hand.length,
        drawCount: ready.drawOrder.length,
        focus: 13,
      }),
    ).toBeUndefined();
    expect(
      resolveHandExchangeDisabledReason({
        ...base,
        handLength: 0,
        drawCount: ready.drawOrder.length,
        focus: 8,
      }),
    ).toBe('手札がありません');
  });

  it('表示文言は理由と交換モードから組み立てる', () => {
    expect(formatHandExchangeVisibleStatus('一時停止中', false)).toBe('交換不可: 一時停止中');
    expect(formatHandExchangeVisibleStatus(undefined, true)).toBe('交換するカードを選択');
  });
});

describe('手札交換の読み上げキー', () => {
  it('理由が変わらない間は読み上げ更新を抑止する', () => {
    const paused = handExchangeAnnouncementKey('一時停止中', false);
    expect(shouldAnnounceHandExchangeStatus(paused, paused)).toBe(false);
    expect(
      shouldAnnounceHandExchangeStatus(
        paused,
        handExchangeAnnouncementKey('手札がありません', false),
      ),
    ).toBe(true);
  });

  it('読み上げ文はキーから1文に決まる', () => {
    expect(handExchangeAnnouncementText(handExchangeAnnouncementKey('一時停止中', false))).toBe(
      '交換不可: 一時停止中',
    );
    expect(
      handExchangeAnnouncementText(handExchangeAnnouncementKey('手札がありません', false)),
    ).toBe('交換不可: 手札がありません');
  });

  it('手札0で ❚❚ を押したとき live region への書き込みは理由が変わる1回だけ', () => {
    let last: string | null = null;
    const writes: string[] = [];
    const commit = (paused: boolean) => {
      const reason = resolveHandExchangeDisabledReason({
        ...base,
        paused,
        handLength: 0,
        drawCount: 1,
      });
      const key = handExchangeAnnouncementKey(reason, false);
      const next = publishHandExchangeAnnouncement(last, key);
      if (!next) return;
      last = next.lastSpokenKey;
      writes.push(next.text);
    };

    commit(false);
    commit(true);
    commit(true);
    expect(writes).toEqual(['交換不可: 手札がありません', '交換不可: 一時停止中']);
  });
});
