/**
 * 巨大PRの選択を数スプリント後の後日談へつなぐ最小ルール（RI-240 / #636）。
 *
 * 任意イベントをつなぐ汎用エンジンではない。覚える起点は `giant-pr` 1件、
 * 後日談も起点の選択ごとに1件だけ。通常抽選の `EVENT_DEFS` には混ぜない。
 */
import type { EventDef } from './events';

/** 後日談の起点になる既存イベント。 */
export const GIANT_PR_EVENT_ID = 'giant-pr';

/** 起点解決から後日談期限までの完了スプリント数。 */
export const GIANT_PR_FOLLOW_UP_DELAY = 2;

export const GIANT_PR_FOLLOW_UP_REVIEW_ID = 'giant-pr-follow-up-review';
export const GIANT_PR_FOLLOW_UP_SPLIT_ID = 'giant-pr-follow-up-split';

export type GiantPrOriginChoice = 0 | 1;

/** 起点のどの選択を覚えているかと、後日談の期限・解決時点。 */
export interface GiantPrFollowUpState {
  originChoice: GiantPrOriginChoice;
  selectedAfter: number;
  dueAfter: number;
  resolvedAfter: number | null;
}

/**
 * 後日談の定義。通常抽選には入れず、予約が期限に達した既存ビートでのみ提示する。
 * 選択肢0は相談に応じる（費用あり）、1は見送る（別の代償）。
 */
export const FOLLOW_UP_EVENT_DEFS: EventDef[] = [
  {
    id: GIANT_PR_FOLLOW_UP_REVIEW_ID,
    title: 'レビュー知見を仕組みにしないか',
    prompt:
      '先日の巨大PRを気合いで捌いたあと、シニアが「同じ読み方をチームへ残したい」と相談に来た。',
    tone: 'good',
    kind: 'decision',
    choices: [
      {
        label: 'レビュー知見を仕組みにする',
        description: '予算を使って型を残し、シニアの消耗を少し戻す',
        outcome: { budget: -6, seniorHp: 4, quality: 6 },
      },
      {
        label: '今は後回しにする',
        description: '費用は避けるが、レビューの型は残らず品質が落ちる',
        outcome: { seniorHp: 2, quality: -3 },
      },
    ],
  },
  {
    id: GIANT_PR_FOLLOW_UP_SPLIT_ID,
    title: '分割の相談が戻ってきた',
    prompt: '分割を頼んだメンバーが、次の大きな変更をどう切るか相談に来た。',
    tone: 'good',
    kind: 'decision',
    choices: [
      {
        label: '分割の相談に応じる',
        description: 'シニアが付き合う代わりに、チームの進め方が揃う',
        outcome: { seniorHp: -4, morale: 8, quality: 4 },
      },
      {
        label: '相談を断る',
        description: 'シニアは温存できるが、頼った側の士気が下がる',
        outcome: { morale: -4 },
      },
    ],
  },
];

const FOLLOW_UP_BY_ID = new Map(FOLLOW_UP_EVENT_DEFS.map((event) => [event.id, event]));

export function getFollowUpEvent(id: string): EventDef | undefined {
  return FOLLOW_UP_BY_ID.get(id);
}

export function isFollowUpEventId(id: string): boolean {
  return FOLLOW_UP_BY_ID.has(id);
}

export function followUpEventIdForChoice(choice: GiantPrOriginChoice): string {
  return choice === 1 ? GIANT_PR_FOLLOW_UP_SPLIT_ID : GIANT_PR_FOLLOW_UP_REVIEW_ID;
}

export function isGiantPrOriginChoice(value: unknown): value is GiantPrOriginChoice {
  return value === 0 || value === 1;
}

/** 保存値を予約として受理する。壊れた値は未経験として捨てる。 */
export function parseGiantPrFollowUpState(value: unknown): GiantPrFollowUpState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!isGiantPrOriginChoice(raw.originChoice)) return null;
  if (!Number.isSafeInteger(raw.selectedAfter) || (raw.selectedAfter as number) < 0) return null;
  if (!Number.isSafeInteger(raw.dueAfter) || (raw.dueAfter as number) < 0) return null;
  const selectedAfter = raw.selectedAfter as number;
  const dueAfter = raw.dueAfter as number;
  if (dueAfter !== selectedAfter + GIANT_PR_FOLLOW_UP_DELAY) return null;
  if (raw.resolvedAfter !== null) {
    if (!Number.isSafeInteger(raw.resolvedAfter) || (raw.resolvedAfter as number) < dueAfter) {
      return null;
    }
  }
  return {
    originChoice: raw.originChoice,
    selectedAfter,
    dueAfter,
    resolvedAfter: raw.resolvedAfter === null ? null : (raw.resolvedAfter as number),
  };
}

export function createGiantPrFollowUpReservation(
  originChoice: GiantPrOriginChoice,
  selectedAfter: number,
): GiantPrFollowUpState {
  return {
    originChoice,
    selectedAfter,
    dueAfter: selectedAfter + GIANT_PR_FOLLOW_UP_DELAY,
    resolvedAfter: null,
  };
}

export function isGiantPrFollowUpDue(
  reservation: GiantPrFollowUpState | null,
  sprintsPlayed: number,
): boolean {
  return (
    reservation !== null &&
    reservation.resolvedAfter === null &&
    sprintsPlayed >= reservation.dueAfter
  );
}

/**
 * 起点選択前に見せる後日談の予告。
 * 当期の確定効果とは別に、最短で何スプリント後かと、相談に応じた場合の費用範囲だけを出す。
 * 後日談で初めて知る相談内容と支援は含めない。
 */
export function giantPrOriginFollowUpHint(
  choice: GiantPrOriginChoice,
  reservation: GiantPrFollowUpState | null,
): string | null {
  if (reservation) return null;
  const cost = choice === 1 ? 'シニア体力を使う' : '予算を使う';
  return `この判断のあと、最短${GIANT_PR_FOLLOW_UP_DELAY}スプリント後に相談が来る。応じると${cost}。相談の中身と見返りは、そのときに分かる。`;
}

export const GIANT_PR_FOLLOW_UP_PROMPT_NOTE =
  'ここで選んだ対応は、数スプリント後の相談につながる。相談を断ることもできる。';
