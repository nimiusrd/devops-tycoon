/**
 * 盤面レンダラ（SPEC 第4.1 / 第18章 準拠）。
 *
 * 「状態を読んで描くだけ」の一方向に徹する（第22.2）。`boardScene` が組み立てた
 * シーン計画を読み、俯瞰オフィス（アイソメ）として描く: 部屋（背景）＋工程ごとの
 * ステーション（机＋キャラ＋ラベル＋吹き出し）＋タスク粒の山＋工程間フロー。
 * 座標は設計空間（1404×573）の % で重ね、WebGL盤面にHTMLの操作・要約を重ねる。
 * RI-30: 武装中はタスク粒のドラッグで介入ターゲットを指定できる。
 */
import { lazyWebgl } from '../ui/lazyWebgl';
import type { BoardPixiLayerProps } from '../ui/BoardPixiLayer';
import { loadWebglModule } from './loadWebglModule';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import type {
  ActionTarget,
  Lane,
  SprintMetrics,
  SprintModifiers,
  SprintState,
  Task,
} from '../sim/types';
import { deriveActiveBoardAuras } from './interventionEffects';
import {
  clientToBoardPoint,
  hitTestDropLane,
  planBoardDrag,
  type BoardClientRect,
  type DraggableActionId,
} from './boardDragPlan';
import {
  boardCanvasHostRect,
  clientPointHitsDraggableBoardDot,
  hitTestClientBoardDot,
  registerBoardDragHitTest,
  registerPixiBoardDragHitTest,
} from './boardDragHit';
import type { InterventionTrigger } from './interventionEffects';
import { OfficeRoom } from '../ui/OfficeRoom';
import type { OfficeCultureView } from './officeCultureView';
import type { OfficeReviewStationView } from './officeReviewStationView';
import { usePixiRenderer } from '../ui/usePixiRenderer';
import { useBoardEffects } from '../ui/useBoardEffects';
import { deriveMemberMoodOverrides } from './memberMood';
import {
  BOARD_VIEW,
  boardOverflowAriaLabel,
  boardOverflowHiddenTaskIds,
  planBoardScene,
  type BoardStationPlan,
  type BoardDotPlan,
} from './boardScene';
import { assignableTasks, splitPrCandidates } from '../sim/assignTask';
import type { RosterState } from '../sim/member/types';
import { TASK_COLORS } from './taskView';
import { VISUAL_TOKENS } from './visualTokens';
import { pct } from '../ui/pct';
import { describeTaskTarget } from './actionTargetPickerView';
import { useDialogOverlayLock } from '../ui/useDialogOverlayLock';
import { PointPops } from '../ui/PointPops';

/** Pixi 盤面レイヤは動的 import（RI-12）。usePixi 時のみチャンクを取得する。 */
const BoardPixiLayer = lazyWebgl<BoardPixiLayerProps>(() =>
  loadWebglModule('board').then((m) => ({ default: m.BoardPixiLayer })),
);

const VIEW_W = BOARD_VIEW.w;
const VIEW_H = BOARD_VIEW.h;

interface BoardPointerPosition {
  clientX: number;
  clientY: number;
  rect: BoardClientRect;
  blocked: boolean;
  action: DraggableActionId;
}

interface BoardGesture {
  pointerId: number;
  taskId: number;
  action: DraggableActionId;
  announce: boolean;
}

function blocksBoardTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      '.st-label, .board-flow-summary, .bubble, .board-legend, .pile-overflow, .board-overflow-picker',
    ) !== null
  );
}

function clientInsideBoard(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): boolean {
  return (
    clientX >= rect.left &&
    clientX <= rect.left + rect.width &&
    clientY >= rect.top &&
    clientY <= rect.top + rect.height
  );
}

function clientInsideActionTargetPicker(clientX: number, clientY: number): boolean {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
  const picker = document.querySelector('.action-target-picker');
  if (!(picker instanceof Element) || typeof picker.getBoundingClientRect !== 'function') {
    return false;
  }
  const box = picker.getBoundingClientRect();
  if (!(box.width > 0) || !(box.height > 0)) return false;
  return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
}

/**
 * 「分割するPRを選ぶ」は盤面の下端に重なる。
 * 取消・候補・一覧と、広幅のピッカー本体はポインタを受けるので、その上で離したら分割しない。
 * 狭幅の本体は盤面へ抜ける。下に粒がある位置は、置いた粒の分割を維持する。
 */
function releaseOverActionTargetPicker(
  clientX: number,
  clientY: number,
  target: EventTarget | null,
  boardRect: { left: number; top: number; width: number; height: number },
  dots: readonly BoardDotPlan[],
  dragIds: ReadonlySet<number>,
): boolean {
  if (target instanceof Element && target.closest('.action-target-picker') !== null) return true;
  if (!clientInsideActionTargetPicker(clientX, clientY)) return false;
  return hitTestClientBoardDot(clientX, clientY, boardRect, dots, dragIds) === null;
}

function Station({
  s,
  dropTarget,
  hover,
}: {
  s: BoardStationPlan;
  dropTarget?: boolean;
  hover?: boolean;
}) {
  return (
    <div
      className={`station station-${s.lane}${dropTarget ? ' drop-target' : ''}${hover ? ' drop-hover' : ''}`}
      data-testid={`lane-${s.lane}`}
      data-mood={s.mood}
      data-drop-target={dropTarget ? 'true' : undefined}
      style={{
        left: pct(s.x, VIEW_W),
        top: pct(s.y, VIEW_H),
        aspectRatio: `${VISUAL_TOKENS.dimensions.sprint.actor.dom.w} / ${VISUAL_TOKENS.dimensions.sprint.actor.dom.h}`,
      }}
    ></div>
  );
}

interface ReviewCommandTrigger {
  expanded: boolean;
  panelId: string;
  buttonRef: Ref<HTMLButtonElement>;
  onToggle: () => void;
}

/**
 * 工程名と件数を盤面上部へ集約する。人物・粒の上へ個別ラベルを重ねず、
 * 「どこに何件あるか」を視線移動の少ない一列で読めるようにする。
 */
function BoardFlowSummary({
  stations,
  actionInspection,
  reviewCommand,
}: {
  stations: readonly BoardStationPlan[];
  actionInspection?: { label: string; targetLanes: readonly Lane[] };
  reviewCommand?: ReviewCommandTrigger;
}) {
  return (
    <section
      className="board-flow-summary"
      data-testid="board-flow-summary"
      aria-label="開発フローの工程別件数"
    >
      <span className="board-flow-heading">
        {actionInspection
          ? `${actionInspection.label}の作用先`
          : reviewCommand
            ? 'レビュー工程を選んで介入'
            : '開発フロー'}
      </span>
      <ol className="board-flow-list">
        {stations.map((station) => {
          const needsAttention = station.hot || station.mood === 'panic';
          const actionTarget = actionInspection?.targetLanes.includes(station.lane) ?? false;
          return (
            <li
              key={station.lane}
              className={needsAttention ? 'needs-attention' : undefined}
              data-lane={station.lane}
              data-action-target={actionTarget ? 'true' : undefined}
              aria-label={`${station.label} ${station.count}件`}
            >
              <span className="board-flow-icon" aria-hidden="true">
                {station.icon}
              </span>
              <span className="board-flow-name" title={station.label}>
                {station.label}
              </span>
              <strong data-testid={`count-${station.lane}`}>{station.count}</strong>
              {needsAttention && <span className="board-flow-alert">要対応</span>}
              {actionTarget && <span className="board-flow-target">作用先</span>}
              {station.lane === 'review' && reviewCommand && (
                <button
                  ref={reviewCommand.buttonRef}
                  type="button"
                  className="board-flow-review-command"
                  data-testid="review-command-trigger"
                  aria-label={`レビュー工程の介入（${station.count}件待ち）`}
                  title="レビュー工程の介入"
                  aria-expanded={reviewCommand.expanded}
                  aria-controls={reviewCommand.expanded ? reviewCommand.panelId : undefined}
                  onClick={reviewCommand.onToggle}
                />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Bubble({ s }: { s: BoardStationPlan }) {
  // 好調・完了の肯定的な演出は人物の表情へ任せ、判断が必要な状態だけ言語化する。
  if (!s.bubble || s.mood === 'happy' || s.mood === 'cheer') return null;
  const tone = s.mood === 'panic' || s.mood === 'sad' ? 'hot' : '';
  return (
    <div
      className={`bubble ${tone}`}
      data-testid={`board-bubble-${s.lane}`}
      data-lane={s.lane}
      style={{ left: pct(s.bubbleX, VIEW_W), top: pct(s.bubbleY, VIEW_H) }}
    >
      {s.bubble}
    </div>
  );
}

export interface BoardProps {
  culture?: OfficeCultureView | null;
  reviewStation?: OfficeReviewStationView | null;
  tasks: Task[];
  /** 指定時は盤面内に延焼・鎮火演出を重ねる（RI-06）。 */
  metrics?: SprintMetrics;
  /** Review スループット（延焼先判定用）。metrics 指定時は必須。 */
  reviewAccumulator?: number;
  /** 時限モディファイア（盤面オーラ / RI-50）。 */
  modifiers?: SprintModifiers;
  /** 進行中スプリント tick（modifiers 表示用）。 */
  sprintTick?: number;
  /** 介入成功トリガ（盤面リアクション / RI-50）。 */
  interventionTrigger?: InterventionTrigger | null;
  /** firefight 演出と FireEffects 鎮火の二重再生を避ける task ID。 */
  suppressExtinguishTaskIds?: ReadonlySet<number>;
  /** 育成メンバーの状態をキャラ表情へ反映する（RI-08）。 */
  roster?: RosterState | null;
  /** 武装中のドラッグ介入（RI-30）。フル SprintState があると候補判定が正確。 */
  sprint?: SprintState | null;
  armedAction?: DraggableActionId | null;
  /** タスク差配の担当指定（省略時は defaultAssignee）。 */
  assignAssignee?: 'ai' | 'senior';
  onDragComplete?: (target: ActionTarget) => void;
  /** true なら壁時計アニメを止める（進化オーバーレイ中 / #386）。 */
  animationsPaused?: boolean;
  /** 情報確認中の介入と作用先。HTML工程要約だけを強調し、発動や盤面操作は変えない。 */
  actionInspection?: { label: string; targetLanes: readonly Lane[] };
  /** レビュー工程要約から開く、試作の操作欄。 */
  reviewCommand?: ReviewCommandTrigger;
  /** PR 分割直後の短い粒強調（#1020）。 */
  splitConfirm?: { taskId: number; nonce: number } | null;
  /** 出荷スコア（得点ポップ用）。 */
  deliveryScore?: number;
  /** 選択中チーム（得点ポップの切替リセット用）。 */
  activeTeamId?: string;
}

/** 凡例（dot 凡例）。 */
const LEGEND: { variant: BoardDotPlan['variant']; label: string }[] = [
  { variant: 'ai', label: 'AI利用' },
  { variant: 'rework', label: '手戻り' },
  { variant: 'gold', label: '高価値' },
  { variant: 'debt', label: '技術的負債' },
  { variant: 'incident', label: '炎上' },
];

function BoardOverflowPicker({
  lane,
  hiddenIds,
  tasks,
  sprint,
  armedAction,
  assignAssignee,
  onDragComplete,
  onPickTarget,
  onClose,
}: {
  lane: Lane;
  hiddenIds: readonly number[];
  tasks: readonly Task[];
  sprint: SprintState | null | undefined;
  armedAction: DraggableActionId | null | undefined;
  assignAssignee?: 'ai' | 'senior';
  onDragComplete?: (target: ActionTarget) => void;
  onPickTarget: (label: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogOverlayLock(dialogRef, { restoreFocus: true, onDismiss: onClose });

  return (
    <div
      ref={dialogRef}
      className="board-overflow-picker"
      data-testid={`board-overflow-picker-${lane}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${boardOverflowAriaLabel(lane, hiddenIds.length)}の一覧`}
      tabIndex={-1}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="board-overflow-picker-header">
        <span>{boardOverflowAriaLabel(lane, hiddenIds.length)}</span>
        <button
          type="button"
          className="board-overflow-picker-close"
          data-testid="board-overflow-picker-close"
          onClick={onClose}
        >
          閉じる
        </button>
      </div>
      {!armedAction && (
        <p className="board-overflow-picker-hint" data-testid="board-overflow-picker-hint">
          介入・分割アクション選択中のみ選べます
        </p>
      )}
      <ul className="board-overflow-picker-list">
        {hiddenIds.map((taskId) => {
          const task = tasks.find((entry) => entry.id === taskId);
          const candidate = sprint
            ? armedAction === 'assignTask'
              ? assignableTasks(sprint).some((entry) => entry.id === taskId)
              : armedAction === 'splitPr'
                ? splitPrCandidates(sprint).some((entry) => entry.id === taskId)
                : false
            : false;
          return (
            <li key={taskId}>
              <button
                type="button"
                data-testid={`board-overflow-option-${taskId}`}
                className="board-overflow-option"
                disabled={!candidate || !onDragComplete}
                onClick={() => {
                  if (!armedAction || !onDragComplete || !candidate) return;
                  const target: ActionTarget =
                    armedAction === 'assignTask'
                      ? {
                          taskId,
                          lane: 'coding',
                          ...(assignAssignee ? { assignee: assignAssignee } : {}),
                        }
                      : { taskId };
                  if (task) onPickTarget(`対象を確定: ${describeTaskTarget(task)}（#${task.id}）`);
                  onDragComplete(target);
                  onClose();
                }}
              >
                <span className="board-overflow-option-label">タスク #{taskId}</span>
                {task && (
                  <span className="board-overflow-option-detail">{describeTaskTarget(task)}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Board({
  culture = null,
  reviewStation = null,
  tasks,
  metrics,
  reviewAccumulator = 0,
  modifiers,
  sprintTick = 0,
  interventionTrigger = null,
  suppressExtinguishTaskIds,
  roster = null,
  sprint = null,
  armedAction = null,
  assignAssignee,
  onDragComplete,
  animationsPaused = false,
  actionInspection,
  reviewCommand,
  splitConfirm = null,
  deliveryScore = 0,
  activeTeamId,
}: BoardProps) {
  // 育成メンバーの疲弊/好調を表情上書きへ（RI-08。roster 無しは従来どおり）。
  const moodOverrides = useMemo(
    () => (roster ? deriveMemberMoodOverrides(roster) : undefined),
    [roster],
  );
  const splitConfirmTaskId = splitConfirm?.taskId ?? null;
  const pinDotIds = useMemo(
    () => (splitConfirmTaskId != null ? new Set([splitConfirmTaskId]) : undefined),
    [splitConfirmTaskId],
  );
  const scene = useMemo(
    () => planBoardScene(tasks, moodOverrides, pinDotIds ? { pinDotIds } : undefined),
    [tasks, moodOverrides, pinDotIds],
  );
  // 盤面の常駐物と連続演出を WebGL で描くか（RI-11 / RI-142。ラベルは DOM 共通）。
  const { usePixi, onWebglError } = usePixiRenderer();
  const [pixiReady, setPixiReady] = useState(false);
  // 初回描画の完了を診断・操作E2Eに公開する。
  const gpuEffectsActive = usePixi && pixiReady;
  // hot なら Review Hell トーン（強）。heat は hot 手前から徐々に盤面を赤くする
  // 早期警告で、--review-heat（0..1）で赤みオーバーレイの濃さをスケールする（第18.2/18.3）。
  const hot = scene.reviewEffects.heatField?.hell ?? false;
  const heat = scene.reviewEffects.heatField?.intensity ?? 0;

  const boardRef = useRef<HTMLDivElement>(null);
  const activeAuras = modifiers != null ? deriveActiveBoardAuras(modifiers, sprintTick) : [];
  const boardEffects = useBoardEffects({
    tasks,
    metrics,
    reviewAccumulator,
    interventionTrigger,
    suppressExtinguishTaskIds,
  });

  const dragPlan =
    armedAction && sprint ? planBoardDrag(sprint, armedAction, assignAssignee) : null;
  const dragIds = useMemo(() => new Set(dragPlan?.draggableTaskIds ?? []), [dragPlan]);
  const dropLanes = new Set(dragPlan?.dropLanes ?? []);

  useEffect(() => {
    registerPixiBoardDragHitTest(usePixi, (clientX, clientY) =>
      clientPointHitsDraggableBoardDot(
        clientX,
        clientY,
        boardRef.current ? boardCanvasHostRect(boardRef.current) : null,
        scene.dots,
        dragIds,
      ),
    );
    return () => registerBoardDragHitTest(null);
  }, [dragIds, scene.dots, usePixi]);

  const [pointer, setPointer] = useState<BoardPointerPosition | null>(null);
  const [gesture, setGesture] = useState<BoardGesture | null>(null);
  const [confirmedTarget, setConfirmedTarget] = useState('');
  const [overflowPickerLane, setOverflowPickerLane] = useState<Lane | null>(null);
  const [overflowPickerSuppressedLane, setOverflowPickerSuppressedLane] = useState<Lane | null>(
    null,
  );
  const overflowTriggerRefs = useRef<Partial<Record<Lane, HTMLButtonElement | null>>>({});

  const closeOverflowPicker = useCallback(
    (lane?: Lane | null) => {
      const returnLane = lane ?? overflowPickerLane;
      if (returnLane) {
        setOverflowPickerSuppressedLane(returnLane);
      }
      setOverflowPickerLane(null);
      if (returnLane) {
        window.requestAnimationFrame(() => overflowTriggerRefs.current[returnLane]?.focus());
      }
    },
    [overflowPickerLane],
  );
  const overflowHiddenIds = useMemo(
    () =>
      overflowPickerLane ? boardOverflowHiddenTaskIds(tasks, overflowPickerLane) : ([] as number[]),
    [overflowPickerLane, tasks],
  );
  const overflowPickerOverflow =
    overflowPickerLane === null
      ? 0
      : (scene.stations.find((station) => station.lane === overflowPickerLane)?.overflow ?? 0);
  const overflowPickerStale =
    overflowPickerLane !== null && (overflowHiddenIds.length === 0 || overflowPickerOverflow === 0);
  if (overflowPickerStale && overflowPickerSuppressedLane !== overflowPickerLane) {
    setOverflowPickerSuppressedLane(overflowPickerLane);
  }
  const overflowPickerVisible =
    overflowPickerLane !== null &&
    overflowPickerLane !== overflowPickerSuppressedLane &&
    overflowHiddenIds.length > 0 &&
    overflowPickerOverflow > 0;
  const interactive = usePixi && armedAction !== null && onDragComplete != null && dragPlan != null;
  const splitGesture =
    gesture?.action === 'splitPr' && gesture.action === armedAction ? gesture : null;
  const pointerInside =
    pointer !== null && clientInsideBoard(pointer.clientX, pointer.clientY, pointer.rect);
  // 元のsceneで逆引きし、強調による前面化が次のヒット順を変えないようにする。
  // PR分割は指を置いた粒を固定し、移動中に山がずれても選び直さない（#978）。
  const previewTaskId =
    !interactive || !pointer || pointer.action !== armedAction || pointer.blocked
      ? null
      : splitGesture
        ? pointerInside && dragIds.has(splitGesture.taskId)
          ? splitGesture.taskId
          : null
        : gesture?.action === 'assignTask'
          ? dragIds.has(gesture.taskId)
            ? gesture.taskId
            : null
          : hitTestClientBoardDot(
              pointer.clientX,
              pointer.clientY,
              pointer.rect,
              scene.dots,
              dragIds,
            );
  const dragTaskId =
    interactive &&
    gesture?.action === 'assignTask' &&
    gesture.action === armedAction &&
    dragIds.has(gesture.taskId)
      ? gesture.taskId
      : null;
  const selectedTask = gesture?.announce ? tasks.find((task) => task.id === previewTaskId) : null;
  const targetAnnouncement = selectedTask
    ? `対象: ${describeTaskTarget(selectedTask)}（#${selectedTask.id}）`
    : confirmedTarget;
  const dropPoint = pointer && clientToBoardPoint(pointer.clientX, pointer.clientY, pointer.rect);
  const hoverLane =
    gesture?.action === 'assignTask' && dragTaskId !== null && dropPoint && dragPlan
      ? hitTestDropLane(dropPoint.x, dropPoint.y, dragPlan.dropLanes)
      : null;
  const currentInput = useRef({
    interactive,
    armedAction,
    dragPlan,
    dragIds,
    dots: scene.dots,
    tasks,
    previewTaskId,
    onDragComplete,
  });
  useEffect(() => {
    currentInput.current = {
      interactive,
      armedAction,
      dragPlan,
      dragIds,
      dots: scene.dots,
      tasks,
      previewTaskId,
      onDragComplete,
    };
  }, [
    interactive,
    armedAction,
    dragPlan,
    dragIds,
    scene.dots,
    tasks,
    previewTaskId,
    onDragComplete,
  ]);

  useEffect(() => {
    const board = boardRef.current;
    if (!board || !usePixi) return;
    // Reactのtouchstartはpassive。粒をつかむときだけnative scrollを止め、空白は縦に送れる。
    const onTouchStart = (event: TouchEvent) => {
      const input = currentInput.current;
      if (!input.interactive || event.touches.length !== 1 || blocksBoardTarget(event.target))
        return;
      const touch = event.touches[0];
      if (
        hitTestClientBoardDot(
          touch.clientX,
          touch.clientY,
          boardCanvasHostRect(board),
          input.dots,
          input.dragIds,
        ) !== null
      )
        event.preventDefault();
    };
    board.addEventListener('touchstart', onTouchStart, { passive: false });
    return () => board.removeEventListener('touchstart', onTouchStart);
  }, [usePixi]);

  const readPointer = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null): BoardPointerPosition | null => {
      const rect = boardRef.current ? boardCanvasHostRect(boardRef.current) : null;
      if (!rect || !armedAction) return null;
      return {
        clientX,
        clientY,
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        blocked: blocksBoardTarget(target),
        action: armedAction,
      };
    },
    [armedAction],
  );

  const activeGestureRef = useRef<BoardGesture | null>(null);
  const splitPrHandledRef = useRef(false);
  const splitPrReleaseClientRef = useRef<{ x: number; y: number } | null>(null);
  const gestureRef = useRef<BoardGesture | null>(null);
  useEffect(() => {
    gestureRef.current = gesture;
    activeGestureRef.current = gesture;
  }, [gesture]);

  const releaseBoardPointerCapture = useCallback((pointerId: number) => {
    const board = boardRef.current;
    if (!board || typeof board.hasPointerCapture !== 'function') return;
    if (!board.hasPointerCapture(pointerId)) return;
    try {
      board.releasePointerCapture(pointerId);
    } catch {
      // 既に解放済み
    }
  }, []);

  const confirmSplitPrGesture = useCallback(
    (event: PointerEvent, currentGesture: BoardGesture, released: BoardPointerPosition | null) => {
      if (splitPrHandledRef.current) return;
      const input = currentInput.current;
      if (
        !released ||
        !input.interactive ||
        input.armedAction !== currentGesture.action ||
        !input.dragPlan
      )
        return;
      if (!input.dragIds.has(currentGesture.taskId)) return;
      let clientX = event.clientX;
      let clientY = event.clientY;
      const unreliablePointerUp =
        !Number.isFinite(event.clientX) ||
        !Number.isFinite(event.clientY) ||
        (event.clientX === 0 && event.clientY === 0);
      // touchend が (0, 0) のときは、直前の pointer 位置で盤面の内外を判定する。
      if (unreliablePointerUp && currentGesture.announce && splitPrReleaseClientRef.current) {
        clientX = splitPrReleaseClientRef.current.x;
        clientY = splitPrReleaseClientRef.current.y;
      }
      const releaseTarget =
        typeof document === 'undefined'
          ? event.target
          : document.elementFromPoint(clientX, clientY);
      const releasedAtPoint = readPointer(clientX, clientY, releaseTarget);
      // 盤面に重なる対象ピッカー（取消ボタンを含む）の上で離したら分割しない。
      if (
        !releasedAtPoint ||
        releasedAtPoint.blocked ||
        releaseOverActionTargetPicker(
          clientX,
          clientY,
          releaseTarget,
          released.rect,
          input.dots,
          input.dragIds,
        ) ||
        !clientInsideBoard(clientX, clientY, released.rect)
      )
        return;
      // 離した座標では選び直さない。置いた粒と別の粒が分割されない（#978）。
      splitPrHandledRef.current = true;
      const task = input.tasks.find((item) => item.id === currentGesture.taskId);
      if (task) setConfirmedTarget(`対象を確定: ${describeTaskTarget(task)}（#${task.id}）`);
      input.onDragComplete?.({ taskId: currentGesture.taskId });
      activeGestureRef.current = null;
      setGesture(null);
      setPointer(null);
      releaseBoardPointerCapture(currentGesture.pointerId);
    },
    [readPointer, releaseBoardPointerCapture],
  );

  useLayoutEffect(() => {
    if (!gesture) return;
    let finished = false;
    const matchingPointer = (event: PointerEvent) => (event.pointerId ?? 1) === gesture.pointerId;
    const position = (event: PointerEvent) =>
      readPointer(
        event.clientX,
        event.clientY,
        // Touchの暗黙captureでも、指の下にあるHTMLを操作対象から除く。
        typeof document === 'undefined'
          ? event.target
          : document.elementFromPoint(event.clientX, event.clientY),
      );
    const cancel = () => {
      finished = true;
      splitPrReleaseClientRef.current = null;
      setGesture(null);
      setPointer(null);
    };
    const onMove = (event: PointerEvent) => {
      if (finished || !matchingPointer(event)) return;
      if (gesture.action === 'splitPr') {
        splitPrReleaseClientRef.current = { x: event.clientX, y: event.clientY };
      }
      setPointer(position(event));
    };
    const onUp = (event: PointerEvent) => {
      if (finished || !matchingPointer(event)) return;
      const input = currentInput.current;
      const released = position(event);
      if (gesture.action === 'splitPr') {
        confirmSplitPrGesture(event, gesture, released);
        if (splitPrHandledRef.current) {
          finished = true;
          return;
        }
        cancel();
        return;
      }
      cancel();
      if (
        !released ||
        released.blocked ||
        !input.interactive ||
        input.armedAction !== gesture.action ||
        !input.dragPlan
      )
        return;
      const confirm = (target: ActionTarget) => {
        const task = input.tasks.find((task) => task.id === target.taskId);
        if (task) setConfirmedTarget(`対象を確定: ${describeTaskTarget(task)}（#${task.id}）`);
        input.onDragComplete?.(target);
      };
      const { rect } = released;
      if (
        !input.dragIds.has(gesture.taskId) ||
        event.clientX < rect.left ||
        event.clientX > rect.left + rect.width ||
        event.clientY < rect.top ||
        event.clientY > rect.top + rect.height
      )
        return;
      const point = clientToBoardPoint(event.clientX, event.clientY, rect);
      const lane = hitTestDropLane(point.x, point.y, input.dragPlan.dropLanes);
      if (lane)
        confirm({
          taskId: gesture.taskId,
          lane,
          ...(input.dragPlan.assignee ? { assignee: input.dragPlan.assignee } : {}),
        });
    };
    const onCancel = (event: PointerEvent) => {
      if (matchingPointer(event)) cancel();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', cancel);
    return () => {
      // up/cancel後は既に解除済み。後始末で再度state更新して描画を増やさない。
      if (!finished) cancel();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', cancel);
    };
  }, [confirmSplitPrGesture, gesture, readPointer]);

  // スクロール/リサイズ後の古い矩形から対象を表示・確定しない。
  useEffect(() => {
    const clear = () => {
      if (gestureRef.current) return;
      setPointer(null);
      setGesture(null);
    };
    window.addEventListener('resize', clear);
    window.addEventListener('scroll', clear, true);
    return () => {
      window.removeEventListener('resize', clear);
      window.removeEventListener('scroll', clear, true);
    };
  }, []);

  const handleBoardPointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (
        !interactive ||
        gesture ||
        event.isPrimary === false ||
        (event.button != null && event.button !== 0)
      )
        return;
      const next = readPointer(event.clientX, event.clientY, event.target);
      if (!next || next.blocked) return;
      const taskId = hitTestClientBoardDot(
        event.clientX,
        event.clientY,
        next.rect,
        scene.dots,
        dragIds,
      );
      if (taskId === null || !armedAction) return;
      event.preventDefault();
      event.stopPropagation();
      setConfirmedTarget('');
      splitPrHandledRef.current = false;
      if (armedAction === 'splitPr') {
        splitPrReleaseClientRef.current = { x: event.clientX, y: event.clientY };
      }
      const nextGesture: BoardGesture = {
        pointerId: event.pointerId ?? 1,
        taskId,
        action: armedAction,
        announce: event.pointerType === 'touch' || event.pointerType === 'pen',
      };
      activeGestureRef.current = nextGesture;
      currentInput.current = { ...currentInput.current, previewTaskId: taskId };
      setPointer(next);
      if (armedAction === 'splitPr') {
        const target = event.currentTarget;
        if (target instanceof Element && 'setPointerCapture' in target) {
          target.setPointerCapture(event.pointerId);
        }
      }
      setGesture(nextGesture);
    },
    [interactive, gesture, readPointer, scene.dots, dragIds, armedAction],
  );

  const handleBoardPointerUp = useCallback(
    (event: React.PointerEvent) => {
      const currentGesture = activeGestureRef.current;
      if (!currentGesture || currentGesture.action !== 'splitPr') return;
      if (currentGesture.pointerId !== (event.pointerId ?? 1)) return;
      const releaseTarget =
        typeof document === 'undefined'
          ? event.target
          : document.elementFromPoint(event.clientX, event.clientY);
      const released = readPointer(event.clientX, event.clientY, releaseTarget);
      confirmSplitPrGesture(event.nativeEvent, currentGesture, released);
    },
    [confirmSplitPrGesture, readPointer],
  );

  const handleBoardPointerMove = useCallback(
    (event: React.PointerEvent) => {
      if (gesture || event.pointerType === 'touch') return;
      setPointer(interactive ? readPointer(event.clientX, event.clientY, event.target) : null);
    },
    [gesture, interactive, readPointer],
  );

  return (
    <div
      ref={boardRef}
      className={`board iso-office${hot ? ' review-hell' : ''}${armedAction ? ' board-armed' : ''}`}
      data-testid="board"
      data-armed={armedAction ?? undefined}
      data-preview-task-id={previewTaskId ?? undefined}
      data-split-confirm-task-id={splitConfirmTaskId ?? undefined}
      data-review-heat={heat}
      data-review-hell={hot ? 'true' : 'false'}
      data-effect-renderer={gpuEffectsActive ? 'pixi' : 'loading'}
      data-effect-count={boardEffects.effects.length}
      data-effect-kinds={boardEffects.effects
        .map((effect) => `${effect.source}:${effect.effect.kind}`)
        .join(',')}
      data-effect-sequence={boardEffects.lastSequence}
      data-effect-sfx-count={boardEffects.audio.count}
      data-effect-last-sfx={boardEffects.audio.last ?? undefined}
      data-animations-paused={animationsPaused ? 'true' : undefined}
      onPointerDown={usePixi ? handleBoardPointerDown : undefined}
      onPointerUp={usePixi ? handleBoardPointerUp : undefined}
      onPointerMove={usePixi ? handleBoardPointerMove : undefined}
      onPointerLeave={() => {
        if (!gesture) setPointer(null);
      }}
      style={{ '--review-heat': heat } as CSSProperties}
    >
      <OfficeRoom culture={culture} reviewStation={reviewStation} />
      {usePixi && (
        <BoardPixiLayer
          scene={scene}
          draggableTaskIds={dragIds}
          dragTaskId={dragTaskId}
          previewTaskId={previewTaskId}
          splitConfirmTaskId={splitConfirmTaskId}
          effects={boardEffects.effects}
          auras={activeAuras}
          onWebglError={onWebglError}
          onReady={() => setPixiReady(true)}
          animationsPaused={animationsPaused}
        />
      )}

      <span
        className="visually-hidden"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="board-target-preview"
      >
        {targetAnnouncement}
      </span>
      {scene.stations.map((s) => (
        <Station
          key={s.lane}
          s={s}
          dropTarget={dropLanes.has(s.lane as 'backlog' | 'coding' | 'review')}
          hover={hoverLane === s.lane}
        />
      ))}
      <PointPops deliveryScore={deliveryScore} teamId={activeTeamId} />
      <BoardFlowSummary
        stations={scene.stations}
        actionInspection={actionInspection}
        reviewCommand={gpuEffectsActive ? reviewCommand : undefined}
      />
      {scene.stations.map((s) => (
        <Bubble key={`b-${s.lane}`} s={s} />
      ))}

      {scene.stations
        .filter((s) => s.overflow > 0)
        .map((s) => (
          <button
            key={`of-${s.lane}`}
            ref={(element) => {
              overflowTriggerRefs.current[s.lane] = element;
            }}
            type="button"
            className="pile-overflow"
            data-testid={`overflow-${s.lane}`}
            aria-label={boardOverflowAriaLabel(s.lane, s.overflow)}
            aria-haspopup="dialog"
            aria-expanded={overflowPickerVisible && overflowPickerLane === s.lane}
            style={{ left: pct(s.overflowX, VIEW_W), top: pct(s.overflowY, VIEW_H) }}
            onClick={(event) => {
              event.stopPropagation();
              setOverflowPickerSuppressedLane(null);
              setOverflowPickerLane(s.lane);
            }}
          >
            +{s.overflow}
          </button>
        ))}

      {overflowPickerVisible && (
        <BoardOverflowPicker
          lane={overflowPickerLane}
          hiddenIds={overflowHiddenIds}
          tasks={tasks}
          sprint={sprint}
          armedAction={armedAction}
          assignAssignee={assignAssignee}
          onDragComplete={onDragComplete}
          onPickTarget={setConfirmedTarget}
          onClose={() => closeOverflowPicker(overflowPickerLane)}
        />
      )}

      <details className="board-legend">
        <summary>粒の見方</summary>
        <div className="board-legend-items">
          {LEGEND.map((l) => (
            <span key={l.variant} className="li">
              <span
                className={`legend-dot variant-${l.variant}`}
                style={{ background: TASK_COLORS[l.variant] }}
              />
              {l.label}
            </span>
          ))}
        </div>
      </details>
    </div>
  );
}
