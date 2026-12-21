import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { PERSISTENCE_BACKUP_RESTORED_MESSAGE } from '../../../src/state/persistenceBackup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({
  cursor: 0,
  dirty: false,
  slots: [] as {
    value?: unknown;
    dependencies?: readonly unknown[];
    cleanup?: () => void;
  }[],
  effects: [] as (() => void)[],
  sameDependencies(previous: readonly unknown[] | undefined, next: readonly unknown[]) {
    return (
      previous?.length === next.length && next.every((value, i) => Object.is(value, previous[i]))
    );
  },
}));

// Node で state/ref/effect の再描画だけを代行する。選択・検証・非同期処理は実装を使う。
// 子ダイアログは展開せず、親が渡す公開 callback を検証する。DOM 操作は E2E の担当。
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState(initial: unknown) {
    const index = hooks.cursor++;
    hooks.slots[index] ??= {
      value: typeof initial === 'function' ? (initial as () => unknown)() : initial,
    };
    const slot = hooks.slots[index];
    return [
      slot.value,
      (update: unknown) => {
        const next =
          typeof update === 'function'
            ? (update as (value: unknown) => unknown)(slot.value)
            : update;
        if (!Object.is(next, slot.value)) {
          slot.value = next;
          hooks.dirty = true;
        }
      },
    ];
  },
  useRef(initial: unknown) {
    const index = hooks.cursor++;
    hooks.slots[index] ??= { value: { current: initial } };
    return hooks.slots[index].value;
  },
  useCallback(callback: unknown, dependencies: readonly unknown[]) {
    const index = hooks.cursor++;
    if (!hooks.sameDependencies(hooks.slots[index]?.dependencies, dependencies)) {
      hooks.slots[index] = { value: callback, dependencies };
    }
    return hooks.slots[index].value;
  },
  useEffect(effect: () => void | (() => void), dependencies: readonly unknown[]) {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (hooks.sameDependencies(previous?.dependencies, dependencies)) return;
    const slot = { dependencies, cleanup: undefined as (() => void) | undefined };
    hooks.slots[index] = slot;
    hooks.effects.push(() => {
      previous?.cleanup?.();
      slot.cleanup = effect() ?? undefined;
    });
  },
  useLayoutEffect(effect: () => void | (() => void), dependencies: readonly unknown[]) {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (hooks.sameDependencies(previous?.dependencies, dependencies)) return;
    const slot = { dependencies, cleanup: undefined as (() => void) | undefined };
    hooks.slots[index] = slot;
    hooks.effects.push(() => {
      previous?.cleanup?.();
      slot.cleanup = effect() ?? undefined;
    });
  },
}));
vi.mock('react-dom', () => ({ createPortal: (node: ReactNode) => node }));
vi.mock('../../../src/ui/downloadTextFile', () => ({ downloadTextFile: vi.fn(() => true) }));

import { dailyRunKey, defaultMeta } from '../../../src/state/meta';
import type { ResumeRisk } from '../../../src/state/resumeRisk';
import { PhraseText } from '../../../src/ui/PhraseText';
import type { RunSaveSummary } from '../../../src/state/runPersistence';
import { serializeStartRecipe, type StartRecipeInput } from '../../../src/state/startRecipe';
import { downloadTextFile } from '../../../src/ui/downloadTextFile';
import { StartDailyConfirmDialog } from '../../../src/ui/StartDailyConfirmDialog';
import { TitleScreen, type TitleScreenProps } from '../../../src/ui/TitleScreen';

type ElementProps = Record<string, unknown> & { children?: ReactNode };

function elements(node: ReactNode): ReactElement<ElementProps>[] {
  if (!isValidElement<ElementProps>(node)) return [];
  return [node, ...Children.toArray(node.props.children).flatMap(elements)];
}

function content(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!isValidElement<ElementProps>(node)) return '';
  if (node.type === PhraseText) return (node.props.phrases as readonly string[]).join('');
  return Children.toArray(node.props.children).map(content).join('');
}

let documentStub: EventTarget & { body: object; activeElement: unknown };

function keyDown(key: string, shiftKey = false) {
  const event = new Event('keydown', { cancelable: true });
  Object.assign(event, { key, shiftKey });
  documentStub.dispatchEvent(event);
  return event;
}

class DomNode {}

function focusableStub() {
  const target = new DomNode() as DomNode & {
    focus: ReturnType<typeof vi.fn>;
    closest: () => null;
    getAttribute: () => null;
    getClientRects: () => object[];
  };
  target.focus = vi.fn(() => {
    documentStub.activeElement = target;
  });
  target.closest = () => null;
  target.getAttribute = () => null;
  target.getClientRects = () => [{}];
  return target;
}

function mountTitle(overrides: Partial<TitleScreenProps> = {}) {
  let props: TitleScreenProps = {
    seed: 'title-seed',
    meta: defaultMeta(),
    onStart: vi.fn(),
    ...overrides,
  };
  let tree: ReactNode;
  const targets = new Map<
    string,
    { click: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn> }
  >();
  const flush = () => {
    let renders = 0;
    do {
      if (++renders > 25) throw new Error('TitleScreen の更新が収束しませんでした');
      hooks.cursor = 0;
      hooks.dirty = false;
      tree = TitleScreen(props);
      for (const node of elements(tree)) {
        const id = node.props['data-testid'];
        const ref = node.props.ref as { current: unknown } | undefined;
        if (typeof id !== 'string' || !ref) continue;
        if (!targets.has(id)) targets.set(id, { click: vi.fn(), focus: vi.fn() });
        ref.current = targets.get(id);
      }
      for (const effect of hooks.effects.splice(0)) effect();
    } while (hooks.dirty);
  };
  const find = (id: string) => {
    const node = elements(tree).find((item) => item.props['data-testid'] === id);
    if (!node) throw new Error(`要素がありません: ${id}`);
    return node;
  };
  flush();
  return {
    get tree() {
      return tree;
    },
    get nodes() {
      return elements(tree);
    },
    get props() {
      return props;
    },
    find,
    targets,
    flush,
    update(next: Partial<TitleScreenProps>) {
      props = { ...props, ...next };
      flush();
    },
    click(id: string) {
      const node = find(id);
      expect(node.props.disabled, `${id} が操作可能であること`).not.toBe(true);
      (node.props.onClick as () => void)();
      flush();
    },
    editRecipe(value: string) {
      (find('start-recipe-text').props.onChange as (event: unknown) => void)({ target: { value } });
      flush();
    },
    chooseFile(id: string, file?: { text: () => Promise<string> }) {
      const input = find(id);
      expect(input.props.disabled).not.toBe(true);
      const target = { value: file ? 'selected.json' : '', files: file ? [file] : [] };
      (input.props.onChange as (event: unknown) => void)({ target });
      expect(target.value).toBe('');
      flush();
    },
    dispatchFileChange(id: string, file: { text: () => Promise<string> }) {
      const input = find(id);
      const target = { value: 'selected.json', files: [file] };
      (input.props.onChange as (event: unknown) => void)({ target });
      expect(target.value).toBe('');
      flush();
    },
    async settle() {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      flush();
    },
    dailyDialog() {
      const node = elements(tree).find((item) => item.type === StartDailyConfirmDialog);
      if (!node) throw new Error('デイリー確認がありません');
      return node;
    },
    riskDialog() {
      const node = elements(tree).find((item) => item.props.risk === props.resumeRisk);
      if (!node) throw new Error('危険再開の確認がありません');
      return node;
    },
  };
}

function mountResumeRiskDialog(dialog: ReactElement<ElementProps>) {
  const parentHooks = {
    slots: hooks.slots,
    effects: hooks.effects,
    cursor: hooks.cursor,
    dirty: hooks.dirty,
  };
  hooks.slots = [];
  hooks.effects = [];
  hooks.cursor = 0;
  hooks.dirty = false;

  const targets = new Map<string, ReturnType<typeof focusableStub>>();
  for (const id of ['resume-risk-cancel', 'resume-risk-confirm']) {
    targets.set(id, focusableStub());
  }
  const cancel = targets.get('resume-risk-cancel');
  const confirm = targets.get('resume-risk-confirm');
  const dialogTarget = {
    parentElement: null,
    focus: vi.fn(() => {
      documentStub.activeElement = dialogTarget;
    }),
    contains(target: unknown) {
      return target === dialogTarget || target === cancel || target === confirm;
    },
    getAttribute: () => null,
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    querySelectorAll: vi.fn(() => [cancel, confirm]),
  };
  if (typeof dialog.type !== 'function') throw new Error('危険再開の確認を描画できません');
  const tree = (dialog.type as (props: ElementProps) => ReactNode)(dialog.props);
  for (const node of elements(tree)) {
    const ref = node.props.ref as { current: unknown } | undefined;
    const id = node.props['data-testid'];
    if (!ref || typeof id !== 'string') continue;
    ref.current = id === 'resume-risk-dialog' ? dialogTarget : targets.get(id);
  }
  for (const effect of hooks.effects.splice(0)) effect();
  const dialogSlots = hooks.slots;

  hooks.slots = parentHooks.slots;
  hooks.effects = parentHooks.effects;
  hooks.cursor = parentHooks.cursor;
  hooks.dirty = parentHooks.dirty;

  return {
    tree,
    targets,
    click(id: string) {
      const button = elements(tree).find((node) => node.props['data-testid'] === id);
      expect(button, `${id} が選択できること`).toBeDefined();
      (button?.props.onClick as () => void)();
    },
    dispose() {
      for (const slot of dialogSlots) slot.cleanup?.();
    },
  };
}

const savedRun: RunSaveSummary = {
  seed: 'saved-seed',
  difficulty: 'normal',
  trials: ['low-focus'],
  runKind: 'normal',
  phase: 'setup',
  quarterNumber: 2,
  sprintIndexInQuarter: 3,
  sprintsPlayed: 8,
  status: 'playing',
};
const recipe: StartRecipeInput = {
  seed: 'shared-seed',
  difficulty: 'normal',
  trials: ['half-budget'],
  scenario: 'copilot',
  preferredCardIds: ['docs'],
};
const dangerousRisk: ResumeRisk = {
  tone: 'danger',
  requiresConfirm: true,
  headline: '燃え尽き寸前のセーブです',
  headlinePhrases: ['燃え尽き寸前の', 'セーブです'],
  body: '休息が必要です。',
  bodyPhrases: ['休息が必要です。'],
  seniorHpPct: 12,
  flags: [{ id: 'seniorHp', tone: 'danger', chip: '燃え尽き寸前', detail: '体力低下' }],
};

const detailedDangerousRisk: ResumeRisk = {
  ...dangerousRisk,
  flags: [
    ...dangerousRisk.flags,
    { id: 'seniorBurnout', tone: 'danger', chip: '継続不能', detail: '体力枯渇' },
    { id: 'moraleCollapse', tone: 'danger', chip: '士気崩壊', detail: '士気枯渇' },
  ],
};

beforeEach(() => {
  vi.mocked(downloadTextFile).mockReset().mockReturnValue(true);
  documentStub = Object.assign(new EventTarget(), {
    body: {},
    activeElement: null as unknown,
    querySelectorAll: () => [],
  });
  const rawRemove = documentStub.removeEventListener.bind(documentStub);
  documentStub.removeEventListener = ((
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) => {
    rawRemove(type, callback, typeof options === 'boolean' ? { capture: options } : options);
  }) as typeof documentStub.removeEventListener;
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('HTMLElement', DomNode);
  vi.stubGlobal('Node', DomNode);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-04T12:00:00Z'));
});

afterEach(() => {
  for (const slot of hooks.slots) slot.cleanup?.();
  hooks.slots = [];
  hooks.effects = [];
  hooks.cursor = 0;
  hooks.dirty = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('TitleScreen のラン開始条件', () => {
  it('未解放の難易度説明は文字に追従する文中の鍵を使う', () => {
    const screen = mountTitle();
    const locked = elements(screen.find('difficulty-hard')).find(
      (node) => node.props.name === 'locked',
    );
    expect(locked?.props).toMatchObject({ size: 'card', className: 'visual-icon-inline' });
  });

  it('seed / 難易度 / 試練の meta はボタンではなくキャプションにする', () => {
    const screen = mountTitle();
    const metaItems = screen.nodes.filter((node) =>
      String(node.props.className ?? '')
        .split(/\s+/)
        .includes('title-meta-item'),
    );
    expect(metaItems).toHaveLength(3);
    expect(metaItems.map((node) => content(node))).toEqual([
      'seed title-seed',
      '難易度 Easy',
      '試練 0',
    ]);
    for (const node of metaItems) {
      expect(node.type).toBe('span');
      expect(String(node.props.className)).not.toContain('pill');
      expect(node.props.tabIndex).toBeUndefined();
      expect(node.props.onClick).toBeUndefined();
      expect(node.props.role).toBeUndefined();
    }
    expect(screen.find('seed').props.className).toBe('title-meta-item');
  });

  it('最初の解放済み難易度を選び、試練の追加・解除とシナリオを開始時に渡す', () => {
    const screen = mountTitle({
      meta: { ...defaultMeta(), unlockedDifficulties: ['normal', 'hard'] },
      onStartDaily: vi.fn(),
    });
    expect(screen.find('difficulty-easy').props.disabled).toBe(true);
    expect(screen.find('difficulty-nightmare').props.disabled).toBe(true);
    expect(screen.find('difficulty-normal').props.className).toContain('selected');
    screen.click('difficulty-hard');
    screen.click('trial-low-focus');
    screen.click('trial-half-budget');
    expect(content(screen.find('daily-run-section'))).toContain('×1.32');
    screen.click('trial-low-focus');
    screen.click('scenario-claude-code');
    expect(screen.find('trial-low-focus').props.className).not.toContain(' on');
    expect(screen.find('scenario-claude-code').props.className).toContain(' on');
    expect(content(screen.find('daily-run-section'))).toContain('Hard / 試練 1 / Claude Code');
    expect(content(screen.find('daily-run-section'))).toContain('×1.15');
    screen.click('start-run');
    expect(screen.props.onStart).toHaveBeenCalledExactlyOnceWith(
      'hard',
      ['half-budget'],
      'claude-code',
      undefined,
    );
  });

  it('読み込んだレシピは研修方針を復元し、選択と seed を開始・再書き出しへ反映する', () => {
    const onApplyPreferred = vi.fn();
    const screen = mountTitle({ onApplyPreferred });
    screen.editRecipe(serializeStartRecipe(recipe));
    screen.click('start-recipe-apply');
    expect(onApplyPreferred).toHaveBeenCalledExactlyOnceWith(['docs']);
    expect(content(screen.find('start-recipe-status'))).toBe('開始条件を読み込みました。');
    expect(content(screen.find('seed'))).toBe('seed shared-seed');
    expect(screen.find('difficulty-normal').props.className).toContain('selected');
    expect(screen.find('trial-half-budget').props.className).toContain(' on');
    expect(screen.find('scenario-copilot').props.className).toContain(' on');
    // 親に復元された研修方針が戻る通常の props 更新を再現する。
    screen.update({
      seed: 'new-generated-seed',
      meta: { ...defaultMeta(), preferredCardIds: ['docs'] },
    });
    screen.click('start-run');
    expect(screen.props.onStart).toHaveBeenCalledExactlyOnceWith(
      'normal',
      ['half-budget'],
      'copilot',
      'shared-seed',
    );
    screen.click('start-recipe-export');
    expect(JSON.parse(screen.find('start-recipe-text').props.value as string)).toMatchObject(
      recipe,
    );
    expect(content(screen.find('start-recipe-status'))).toBe('現在の開始条件を書き出しました。');
  });

  it.each([
    ['壊れた JSON', '{bad', '開始レシピが壊れているか、読み取れません。'],
    [
      '未解放の難易度',
      serializeStartRecipe({ ...recipe, difficulty: 'nightmare' }),
      '未解放の難易度が含まれています。',
    ],
  ])('%s を拒否して編集内容と現在の開始条件を保つ', (_label, raw, message) => {
    const screen = mountTitle({ onApplyPreferred: vi.fn() });
    screen.editRecipe(raw);
    screen.click('start-recipe-apply');
    expect(content(screen.find('start-recipe-status'))).toBe(message);
    expect(screen.find('start-recipe-status').props.className).toContain(' error');
    expect(screen.find('start-recipe-text').props.value).toBe(raw);
    screen.click('start-run');
    expect(screen.props.onStart).toHaveBeenCalledExactlyOnceWith('easy', [], 'default', undefined);
    expect(screen.props.onApplyPreferred).not.toHaveBeenCalled();
    screen.click('scenario-devin');
    expect(screen.find('start-recipe-text').props.value).toBe(raw);
    screen.click('start-recipe-export');
    expect(JSON.parse(screen.find('start-recipe-text').props.value as string)).toMatchObject({
      seed: 'title-seed',
      difficulty: 'easy',
      trials: [],
      scenario: 'devin',
    });
    expect(screen.find('start-recipe-status').props.className).not.toContain(' error');
  });

  it('レシピファイルの選択をキャンセルしても状態を変えず、読込成功時には選択を適用する', async () => {
    const screen = mountTitle();
    screen.click('start-recipe-file-button');
    expect(screen.targets.get('start-recipe-file')?.click).toHaveBeenCalledOnce();
    screen.chooseFile('start-recipe-file');
    expect(screen.nodes.some((node) => node.props['data-testid'] === 'start-recipe-status')).toBe(
      false,
    );
    screen.chooseFile('start-recipe-file', { text: async () => serializeStartRecipe(recipe) });
    await screen.settle();
    expect(content(screen.find('start-recipe-status'))).toBe('開始条件を読み込みました。');
    screen.click('start-run');
    expect(screen.props.onStart).toHaveBeenCalledExactlyOnceWith(
      'normal',
      ['half-budget'],
      'copilot',
      'shared-seed',
    );
  });

  it('開始クリックのあとへ届いたレシピファイルは、開始条件と研修方針を変えない', async () => {
    let resolveText: (value: string) => void = () => {};
    const text = new Promise<string>((resolve) => {
      resolveText = resolve;
    });
    const onApplyPreferred = vi.fn();
    const screen = mountTitle({ onApplyPreferred, onStartDaily: vi.fn() });
    screen.chooseFile('start-recipe-file', { text: () => text });
    screen.click('start-run');
    expect(screen.props.onStart).toHaveBeenCalledExactlyOnceWith('easy', [], 'default', undefined);
    resolveText(serializeStartRecipe(recipe));
    await screen.settle();
    expect(onApplyPreferred).not.toHaveBeenCalled();
    expect(screen.nodes.some((node) => node.props['data-testid'] === 'start-recipe-status')).toBe(
      false,
    );
    expect(screen.find('difficulty-easy').props.className).toContain('selected');
    expect(screen.find('trial-half-budget').props.className).not.toContain(' on');
    expect(screen.find('scenario-copilot').props.className).not.toContain(' on');
    screen.click('start-daily-run');
    expect(screen.props.onStartDaily).toHaveBeenCalledOnce();
    await screen.settle();
    expect(onApplyPreferred).not.toHaveBeenCalled();
  });

  it('確認後のデイリー開始でも、遅れて届いたレシピファイルは研修方針を変えない', async () => {
    let resolveText: (value: string) => void = () => {};
    const text = new Promise<string>((resolve) => {
      resolveText = resolve;
    });
    const onApplyPreferred = vi.fn();
    const screen = mountTitle({
      onApplyPreferred,
      onStartDaily: vi.fn(),
      resumableSummary: savedRun,
    });
    screen.chooseFile('start-recipe-file', { text: () => text });
    screen.click('start-daily-run');
    expect(screen.props.onStartDaily).not.toHaveBeenCalled();
    resolveText(serializeStartRecipe(recipe));
    await screen.settle();
    expect(onApplyPreferred).toHaveBeenCalledExactlyOnceWith(['docs']);
    onApplyPreferred.mockClear();
    let resolveLate: (value: string) => void = () => {};
    const late = new Promise<string>((resolve) => {
      resolveLate = resolve;
    });
    screen.chooseFile('start-recipe-file', { text: () => late });
    (screen.dailyDialog().props.onDiscardAndStart as () => void)();
    screen.flush();
    expect(screen.props.onStartDaily).toHaveBeenCalledOnce();
    resolveLate(serializeStartRecipe({ ...recipe, preferredCardIds: ['test'] }));
    await screen.settle();
    expect(onApplyPreferred).not.toHaveBeenCalled();
    expect(screen.find('difficulty-normal').props.className).toContain('selected');
  });

  it('開始の待ちが終わったあとは、レシピファイルを再び読み込める', async () => {
    const onApplyPreferred = vi.fn();
    const screen = mountTitle({ onApplyPreferred });
    screen.click('start-run');
    screen.chooseFile('start-recipe-file', { text: async () => serializeStartRecipe(recipe) });
    await screen.settle();
    expect(onApplyPreferred).not.toHaveBeenCalled();
    screen.update({ runLaunchPending: true });
    screen.update({ runLaunchPending: false });
    screen.chooseFile('start-recipe-file', { text: async () => serializeStartRecipe(recipe) });
    await screen.settle();
    expect(onApplyPreferred).toHaveBeenCalledExactlyOnceWith(['docs']);
    expect(content(screen.find('start-recipe-status'))).toBe('開始条件を読み込みました。');
  });

  it.each([true, false])(
    'レシピ保存の成功=%s を表示し、未適用の編集ではなく現在の条件を保存する',
    (ok) => {
      const screen = mountTitle();
      screen.click('scenario-copilot');
      screen.editRecipe('未適用の編集');
      vi.mocked(downloadTextFile).mockReturnValue(ok);
      screen.click('start-recipe-download');
      const liveText = screen.find('start-recipe-text').props.value as string;
      expect(downloadTextFile).toHaveBeenCalledExactlyOnceWith(
        'devops-tycoon-start-recipe.json',
        liveText,
      );
      expect(JSON.parse(liveText)).toMatchObject({
        seed: 'title-seed',
        difficulty: 'easy',
        scenario: 'copilot',
      });
      expect(content(screen.find('start-recipe-status'))).toBe(
        ok
          ? '開始レシピをファイルに保存しました。'
          : '開始レシピをファイルに保存できませんでした。',
      );
      expect(screen.find('start-recipe-status').props.className).toBe(
        ok ? 'title-recipe-status' : 'title-recipe-status error',
      );
    },
  );

  it('仮説の保存待ちでは、開始と競合する操作を止める', () => {
    const screen = mountTitle({
      resumableSummary: savedRun,
      onStartDaily: vi.fn(),
      onResume: vi.fn(),
      onOpenReplays: vi.fn(),
      onOpenMetaShop: vi.fn(),
      onOpenDeckPolicy: vi.fn(),
      onOpenCardCollection: vi.fn(),
      onOpenHelp: vi.fn(),
      onImportRunSave: vi.fn(async () => ({ ok: true, message: '' })),
      runLaunchPending: true,
      onHypothesisDraftChange: vi.fn(),
    });
    for (const id of [
      'start-run',
      'start-daily-run',
      'resume-run',
      'open-replays',
      'open-meta-shop',
      'open-deck-policy',
      'open-card-collection',
      'run-save-file-button',
      'difficulty-normal',
      'trial-low-focus',
      'scenario-copilot',
      'start-recipe-text',
      'start-recipe-export',
      'start-recipe-download',
      'start-recipe-apply',
      'start-recipe-file-button',
    ]) {
      expect(screen.find(id).props.disabled, id).toBe(true);
    }
    expect(screen.find('hypothesis-note-input').props.disabled).not.toBe(true);
    expect(screen.find('open-help').props.disabled).not.toBe(true);
    expect(screen.find('difficulty-normal').props.title).toBe('開始中は条件を変えられません');
    expect(screen.find('start-recipe-apply').props.className).toBe('btn is-launch-locked');
    expect(screen.find('title').props.className).toContain('title-launch-pending');
    expect(screen.find('difficulty-hard').props.className).toContain('is-locked');
    expect(screen.find('title-launch-dock').props['aria-busy']).toBe(true);
    expect(content(screen.find('start-run'))).toContain('開始中…');
    expect(content(screen.find('start-daily-run'))).toContain('開始中…');
    screen.update({ runLaunchPending: false });
    expect(screen.find('start-run').props.disabled).toBe(false);
    expect(screen.find('difficulty-normal').props.disabled).toBe(false);
    expect(screen.find('start-recipe-apply').props.disabled).toBe(false);
    expect(screen.find('start-recipe-apply').props.className).toBe('btn');
    expect(screen.find('resume-run').props.disabled).toBe(false);
    expect(screen.find('open-replays').props.disabled).toBe(false);
    expect(screen.find('open-meta-shop').props.disabled).toBe(false);
    expect(screen.find('title-launch-dock').props['aria-busy']).toBeUndefined();
  });
});

describe('TitleScreen の次方針提案', () => {
  it('履歴がなくても案内を出し、開始操作は残す', () => {
    const onStart = vi.fn();
    const screen = mountTitle({ onStart, onStartDaily: vi.fn() });
    expect(content(screen.find('next-build-advice-status'))).toContain('一般的な試用候補');
    expect(content(screen.find('next-build-advice-summary')).length).toBeGreaterThan(0);
    expect(content(screen.find('next-build-advice-ignore'))).toContain('無視して');
    screen.click('start-run');
    expect(onStart).toHaveBeenCalled();
  });
});

describe('TitleScreen の途中セーブ共有', () => {
  it.each([
    ['成功', '{"save":1}', true, '途中セーブをファイルに保存しました。'],
    ['保存失敗', '{"save":1}', false, '途中セーブをファイルに保存できませんでした。'],
    ['セーブ消失', null, true, '書き出せる途中セーブがありません。'],
  ] as const)('途中セーブの書き出し結果（%s）を伝える', (_label, raw, ok, message) => {
    const screen = mountTitle({ resumableSummary: savedRun, onExportRunSave: vi.fn(() => raw) });
    vi.mocked(downloadTextFile).mockReturnValue(ok);
    screen.click('run-save-download');
    expect(screen.props.onExportRunSave).toHaveBeenCalledOnce();
    expect(content(screen.find('run-save-share-status'))).toBe(message);
    if (raw)
      expect(downloadTextFile).toHaveBeenCalledExactlyOnceWith('devops-tycoon-run-save.json', raw);
    else expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it('途中セーブがなければ書き出しを無効にする', () => {
    const screen = mountTitle({ onExportRunSave: vi.fn() });
    expect(screen.find('run-save-download').props.disabled).toBe(true);
    expect(screen.find('run-save-download').props.className).toBe('btn');
    expect(screen.props.onExportRunSave).not.toHaveBeenCalled();
  });

  it('読込中は開始・再開・再読込を無効にし、成功してから操作を戻す', async () => {
    let finishImport!: (result: { ok: boolean; message: string }) => void;
    const onImportRunSave = vi.fn(
      () =>
        new Promise<{ ok: boolean; message: string }>((resolve) => {
          finishImport = resolve;
        }),
    );
    const screen = mountTitle({
      resumableSummary: savedRun,
      onResume: vi.fn(),
      onStartDaily: vi.fn(),
      onOpenReplays: vi.fn(),
      onImportRunSave,
    });
    screen.click('run-save-file-button');
    expect(screen.targets.get('run-save-file')?.click).toHaveBeenCalledOnce();
    screen.chooseFile('run-save-file');
    expect(onImportRunSave).not.toHaveBeenCalled();
    screen.chooseFile('run-save-file', { text: async () => '{"save":2}' });
    const disabledIds = [
      'start-run',
      'start-daily-run',
      'resume-run',
      'open-replays',
      'run-save-file-button',
      'run-save-file',
    ];
    for (const id of disabledIds) expect(screen.find(id).props.disabled).toBe(true);
    await screen.settle();
    expect(onImportRunSave).toHaveBeenCalledExactlyOnceWith('{"save":2}');
    expect(screen.props.onStart).not.toHaveBeenCalled();
    expect(screen.props.onResume).not.toHaveBeenCalled();
    finishImport({ ok: true, message: '内部メッセージ' });
    await screen.settle();
    expect(content(screen.find('run-save-share-status'))).toBe(
      '途中セーブを読み込みました。再開できます。',
    );
    for (const id of disabledIds) expect(screen.find(id).props.disabled).toBe(false);
  });

  it('統合バックアップの取り込みは、リプレイも戻ったと案内する', async () => {
    const onImportRunSave = vi.fn(async () => ({
      ok: true as const,
      message: '',
      restored: 'both' as const,
    }));
    const screen = mountTitle({ onImportRunSave });
    screen.chooseFile('run-save-file', { text: async () => 'backup' });
    await screen.settle();
    expect(content(screen.find('run-save-share-status'))).toBe(PERSISTENCE_BACKUP_RESTORED_MESSAGE);
  });

  it.each(['validation', 'read', 'import'] as const)(
    '途中セーブの %s 失敗を表示し、再選択を許可する',
    async (failure) => {
      const onImportRunSave = vi.fn(async () => {
        if (failure === 'import') throw new Error('import failed');
        return { ok: false, message: '保存時のルールセットが異なります。' };
      });
      const screen = mountTitle({ onImportRunSave });
      screen.chooseFile('run-save-file', {
        text: async () => {
          if (failure === 'read') throw new Error('file read failed');
          return 'run-save-json';
        },
      });
      await screen.settle();
      expect(content(screen.find('run-save-share-status'))).toBe(
        failure === 'validation'
          ? '保存時のルールセットが異なります。'
          : '途中セーブが壊れているか、読み取れません。',
      );
      expect(screen.find('run-save-share-status').props.className).toContain(' error');
      expect(screen.find('run-save-file-button').props.disabled).toBe(false);
      expect(screen.find('start-run').props.disabled).toBe(false);
      if (failure === 'read') expect(onImportRunSave).not.toHaveBeenCalled();
      else expect(onImportRunSave).toHaveBeenCalledExactlyOnceWith('run-save-json');
      onImportRunSave.mockResolvedValue({ ok: true, message: '' });
      screen.chooseFile('run-save-file', { text: async () => 'repaired-save' });
      await screen.settle();
      expect(content(screen.find('run-save-share-status'))).toBe(
        '途中セーブを読み込みました。再開できます。',
      );
      expect(screen.find('run-save-share-status').props.className).not.toContain(' error');
    },
  );

  it('連続したファイル選択では後発を優先し、先発ファイルの遅い読込を無視する', async () => {
    let finishOldRead!: (raw: string) => void;
    const onImportRunSave = vi.fn(async () => ({ ok: true, message: '' }));
    const screen = mountTitle({ onImportRunSave });
    screen.chooseFile('run-save-file', {
      text: () =>
        new Promise<string>((resolve) => {
          finishOldRead = resolve;
        }),
    });
    screen.dispatchFileChange('run-save-file', { text: async () => 'new-save' });
    await screen.settle();
    expect(onImportRunSave).toHaveBeenCalledExactlyOnceWith('new-save');
    expect(content(screen.find('run-save-share-status'))).toBe(
      '途中セーブを読み込みました。再開できます。',
    );

    finishOldRead('old-save');
    await screen.settle();
    expect(onImportRunSave).toHaveBeenCalledExactlyOnceWith('new-save');
    expect(content(screen.find('run-save-share-status'))).toBe(
      '途中セーブを読み込みました。再開できます。',
    );
    expect(screen.find('run-save-file-button').props.disabled).toBe(false);
  });

  it.each(['成功', '失敗'] as const)(
    '連続したファイル選択では後発を優先し、先発ファイルの遅い読込%s結果を無視する',
    async (oldResult) => {
      let finishOldImport!: (result: { ok: boolean; message: string }) => void;
      let failOldImport!: (reason: Error) => void;
      const onImportRunSave = vi.fn((raw: string) => {
        if (raw === 'old-save') {
          return new Promise<{ ok: boolean; message: string }>((resolve, reject) => {
            finishOldImport = resolve;
            failOldImport = reject;
          });
        }
        return Promise.resolve({ ok: false, message: '新しいセーブを読み込めません。' });
      });
      const screen = mountTitle({ onImportRunSave });
      screen.chooseFile('run-save-file', { text: async () => 'old-save' });
      await screen.settle();
      screen.dispatchFileChange('run-save-file', { text: async () => 'new-save' });
      await screen.settle();
      expect(content(screen.find('run-save-share-status'))).toBe('新しいセーブを読み込めません。');

      if (oldResult === '成功') finishOldImport({ ok: true, message: '' });
      else failOldImport(new Error('old import failed'));
      await screen.settle();
      expect(content(screen.find('run-save-share-status'))).toBe('新しいセーブを読み込めません。');
      expect(screen.find('run-save-share-status').props.className).toContain(' error');
      expect(screen.find('run-save-file-button').props.disabled).toBe(false);
    },
  );
});

describe('TitleScreen の再開・デイリー確認', () => {
  it.each([false, true])(
    '今日の記録と報酬受領=%s を表示し、中断ランがなければ直接デイリーを開始する',
    (rewardClaimed) => {
      const screen = mountTitle({
        onStartDaily: vi.fn(),
        meta: {
          ...defaultMeta(),
          dailyRuns: { [dailyRunKey('2026-09-04')]: { bestScore: 123, rewardClaimed } },
        },
      });
      expect(content(screen.find('daily-run-section'))).toContain(
        `UTC 2026-09-04・今日のベスト 123 pt / 報酬${rewardClaimed ? '受領済み' : '未受領'}`,
      );
      screen.click('start-daily-run');
      expect(screen.props.onStartDaily).toHaveBeenCalledOnce();
      expect(screen.nodes.some((node) => node.type === StartDailyConfirmDialog)).toBe(false);
    },
  );

  it.each(['onCancel', 'onResume', 'onDiscardAndStart'] as const)(
    '中断ランのデイリー開始は確認まで保留し、%s だけを実行する',
    (action) => {
      const screen = mountTitle({
        resumableSummary: savedRun,
        onResume: vi.fn(),
        onStartDaily: vi.fn(),
      });
      screen.click('start-daily-run');
      expect(screen.props.onStartDaily).not.toHaveBeenCalled();
      expect(screen.props.onResume).not.toHaveBeenCalled();
      expect(screen.find('start-daily-run').props['aria-expanded']).toBe(true);
      const dialog = screen.dailyDialog();
      expect(dialog.props.summary).toBe(savedRun);
      expect(dialog.props.canResume).toBe(true);
      (dialog.props[action] as () => void)();
      screen.flush();
      expect(screen.nodes.some((node) => node.type === StartDailyConfirmDialog)).toBe(false);
      expect(screen.find('start-daily-run').props['aria-expanded']).toBe(false);
      expect(screen.targets.get('start-daily-run')?.focus).toHaveBeenCalledOnce();
      expect(screen.props.onResume).toHaveBeenCalledTimes(action === 'onResume' ? 1 : 0);
      expect(screen.props.onStartDaily).toHaveBeenCalledTimes(
        action === 'onDiscardAndStart' ? 1 : 0,
      );
    },
  );

  it.each(['ruleset-unknown', 'ruleset-mismatch'] as const)(
    '互換性問題 %s があるセーブは再開・書き出しを無効にし、破棄操作を提供する',
    (kind) => {
      const screen = mountTitle({
        resumableSummary: savedRun,
        onResume: vi.fn(),
        onStartDaily: vi.fn(),
        onDiscardRunSave: vi.fn(),
        onExportRunSave: vi.fn(),
        runSaveIssue: {
          kind,
          summary: savedRun,
          savedRuleset: kind === 'ruleset-unknown' ? null : { version: 1, fingerprint: 'short-id' },
          currentRuleset: { version: 2, fingerprint: 'abcdefghijklmnop' },
        },
      });
      expect(screen.nodes.some((node) => node.props['data-testid'] === 'resume-run')).toBe(false);
      expect(screen.find('run-save-download').props.disabled).toBe(true);
      expect(content(screen.find('incompatible-run-save'))).toContain('現在: v2 / abcdefghijkl…');
      expect(content(screen.find('incompatible-run-save'))).toContain(
        kind === 'ruleset-unknown' ? '保存時: 不明' : '保存時: v1 / short-id',
      );
      expect(content(screen.find('run-save-issue'))).toContain(
        kind === 'ruleset-unknown' ? '情報がない旧セーブ' : 'ルールセットが一致しない',
      );
      screen.click('start-daily-run');
      expect(screen.dailyDialog().props.canResume).toBe(false);
      (screen.dailyDialog().props.onCancel as () => void)();
      screen.flush();
      screen.click('discard-run-save');
      expect(screen.props.onDiscardRunSave).toHaveBeenCalledOnce();
      expect(screen.props.onResume).not.toHaveBeenCalled();
    },
  );

  it('警告不要の中断ランは直接再開する', () => {
    const screen = mountTitle({ resumableSummary: savedRun, onResume: vi.fn() });
    screen.click('resume-run');
    expect(screen.props.onResume).toHaveBeenCalledOnce();
  });

  it('途中セーブ読込中はデイリー開始要求を無視し、完了後に開始できる', async () => {
    let finishImport!: (result: { ok: boolean; message: string }) => void;
    const onStartDaily = vi.fn();
    const screen = mountTitle({
      onStartDaily,
      onImportRunSave: vi.fn(
        () =>
          new Promise<{ ok: boolean; message: string }>((resolve) => {
            finishImport = resolve;
          }),
      ),
    });
    screen.chooseFile('run-save-file', { text: async () => 'run-save' });
    await screen.settle();
    expect(screen.find('start-daily-run').props.disabled).toBe(true);
    (screen.find('start-daily-run').props.onClick as () => void)();
    screen.flush();
    expect(onStartDaily).not.toHaveBeenCalled();

    finishImport({ ok: true, message: '' });
    await screen.settle();
    screen.click('start-daily-run');
    expect(onStartDaily).toHaveBeenCalledOnce();
  });

  it('危険再開の確認は警告内容を示してキャンセルへフォーカスし、再開しない操作を戻す', () => {
    const screen = mountTitle({
      resumableSummary: savedRun,
      resumeRisk: detailedDangerousRisk,
      onResume: vi.fn(),
    });
    screen.click('resume-run');
    const dialog = mountResumeRiskDialog(screen.riskDialog());
    const root = elements(dialog.tree)[0];
    expect(root.props).toMatchObject({
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'resume-risk-title',
      'aria-describedby': 'resume-risk-body',
    });
    expect(content(dialog.tree)).toContain(detailedDangerousRisk.headline);
    expect(content(dialog.tree)).toContain(detailedDangerousRisk.body);
    expect(
      elements(dialog.tree)
        .filter((node) => node.type === 'li')
        .map(content),
    ).toEqual(['燃え尽き寸前 シニア体力 12%', '継続不能 シニア体力 12%', '士気崩壊']);
    expect(documentStub.activeElement).toBe(dialog.targets.get('resume-risk-cancel'));

    dialog.click('resume-risk-cancel');
    screen.flush();
    expect(screen.nodes.some((node) => node.props.risk === detailedDangerousRisk)).toBe(false);
    expect(screen.props.onResume).not.toHaveBeenCalled();
    expect(screen.targets.get('resume-run')?.focus).toHaveBeenCalledOnce();
    dialog.dispose();
  });

  it('危険再開の確認はフォーカスを循環し、Escape で閉じた後はキー操作を残さない', () => {
    const screen = mountTitle({
      resumableSummary: savedRun,
      resumeRisk: dangerousRisk,
      onResume: vi.fn(),
    });
    screen.click('resume-run');
    const dialog = mountResumeRiskDialog(screen.riskDialog());
    const cancel = dialog.targets.get('resume-risk-cancel');
    const confirm = dialog.targets.get('resume-risk-confirm');

    expect(keyDown('Enter').defaultPrevented).toBe(false);
    expect(keyDown('Tab', true).defaultPrevented).toBe(true);
    expect(documentStub.activeElement).toBe(confirm);
    expect(keyDown('Tab').defaultPrevented).toBe(true);
    expect(documentStub.activeElement).toBe(cancel);
    expect(keyDown('Tab').defaultPrevented).toBe(false);
    documentStub.activeElement = confirm;
    expect(keyDown('Tab', true).defaultPrevented).toBe(false);

    expect(keyDown('Escape').defaultPrevented).toBe(true);
    screen.flush();
    expect(screen.nodes.some((node) => node.props.risk === dangerousRisk)).toBe(false);
    expect(screen.props.onResume).not.toHaveBeenCalled();
    expect(screen.targets.get('resume-run')?.focus).toHaveBeenCalledOnce();
    dialog.dispose();
    expect(keyDown('Escape').defaultPrevented).toBe(false);
    expect(screen.targets.get('resume-run')?.focus).toHaveBeenCalledOnce();
  });

  it('危険再開の確認で続行を選ぶと、確認を閉じて再開する', () => {
    const screen = mountTitle({
      resumableSummary: savedRun,
      resumeRisk: dangerousRisk,
      onResume: vi.fn(),
    });
    screen.click('resume-run');
    const dialog = mountResumeRiskDialog(screen.riskDialog());
    dialog.click('resume-risk-confirm');
    screen.flush();
    expect(screen.nodes.some((node) => node.props.risk === dangerousRisk)).toBe(false);
    expect(screen.props.onResume).toHaveBeenCalledOnce();
    expect(screen.targets.get('resume-run')?.focus).not.toHaveBeenCalled();
    dialog.dispose();
  });

  it.each(['onCancel', 'onConfirm'] as const)(
    '危険なセーブの再開を確認まで保留し、%s の結果を反映する',
    (action) => {
      const screen = mountTitle({
        resumableSummary: savedRun,
        resumeRisk: dangerousRisk,
        onResume: vi.fn(),
      });
      expect(content(screen.find('resume-risk-warning'))).toContain('燃え尽き寸前 12%');
      screen.click('resume-run');
      expect(screen.props.onResume).not.toHaveBeenCalled();
      (screen.riskDialog().props[action] as () => void)();
      screen.flush();
      expect(screen.nodes.some((node) => node.props.risk === dangerousRisk)).toBe(false);
      expect(screen.props.onResume).toHaveBeenCalledTimes(action === 'onConfirm' ? 1 : 0);
      expect(screen.targets.get('resume-run')?.focus).toHaveBeenCalledTimes(
        action === 'onCancel' ? 1 : 0,
      );
    },
  );
});
