/**
 * スプリント画面（能動操作フェーズ / SPEC 第4.1 / 第6章）。
 *
 * 盤面（タスク粒の流れ）＋ 介入アクションバー ＋ コンボ/数字ポップ ＋ 手札。
 * スプリント種別（通常/高負荷/ボス）に応じてバナーを変える。状態は読むだけ（第22.2）。
 * RI-30: assignTask/splitPr は武装→ドラッグ、カードは手札から発動。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBoss, getBossPlayerDescription } from '../data/bossDisplay';
import { BOARD_VIEW } from '../render/boardScene';
import {
  ATTENTION_COOLDOWN_MS,
  ATTENTION_PAUSE_MS,
  countIgniteEvents,
  planAttentionPause,
  type AttentionPausePlan,
} from '../render/attentionPause';
import { Board } from '../render/Board';
import { officeCultureView } from '../render/officeCultureView';
import { officeReviewStationView } from '../render/officeReviewStationView';
import { useReplayContent } from './replayContent';
import { planActionPresentation } from '../render/actionBarView';
import { REVIEW_COMMAND_PANEL_ID, type ReviewCommandAction } from '../render/reviewCommandView';
import { getAction } from '../data/actions';
import {
  INTERVENTION_RESULT_HOLD_MS,
  type SprintInterventionFeedback,
} from '../render/sprintEventView';
import type { DraggableActionId } from '../render/boardDragPlan';
import { planBossSlowMotion } from '../render/juicyEffects';
import { reviewHellLiveMessage } from '../render/reviewHellAlert';
import { liveComboCount } from '../render/sprintComboView';
import { reviewQueueLength } from '../render/status';
import { canApplyAction } from '../sim/actions';
import {
  isTbfEnabled,
  logTbfActionInspect,
  logTbfCardPlayed,
  logTbfFieldClose,
  logTbfFieldOpen,
  logTbfIntervention,
  observeTbfPlay,
  updateTbfSnapshot,
  type TbfFieldCloseReason,
  type TbfPath,
} from '../prototypes/tbfLog';
import { BURN_TICKS } from '../sim/model';
import { HAND_EXCHANGE_POLICY } from '../sim/cards';
import { sprintPaddingGateMessage } from '../render/sprintPaddingGateView';
import type {
  ActionId,
  ActionTarget,
  CardExchangeOutcome,
  CardPlayOutcome,
  InterventionOutcome,
  SprintState,
  Task,
} from '../sim/types';
import type { GameHandle, PauseBrieflyClear } from '../game';
import type { RunState } from '../sim/run/types';
import type { InterventionTrigger } from '../render/interventionEffects';
import {
  planSplitPrConfirmFromEffect,
  splitPrConfirmDurationMs,
} from '../render/splitPrConfirmView';
import { SplitPrConfirmAnnouncer } from './SplitPrConfirmAnnouncer';
import { ActionBar } from './ActionBar';
import { ComboBadge } from './ComboBadge';
import { DeckBar } from './DeckBar';
import { EventTicker } from './EventTicker';
import { ReviewCommandPanel } from './ReviewCommandPanel';
import { AspectStage } from './AspectStage';
import { SprintLayout } from './SprintLayout';
import { AttentionOverlay, SlowMotionOverlay } from './JuicyEffects';
import {
  isPlaybackPaused,
  nextPlaybackSpeed,
  type PlaybackSpeed,
  type PlayingSpeed,
} from './sprintTempo';
import { RESPONSIVE_BREAKPOINTS, useResponsiveMode } from './responsiveMode';
import { TutorialGuide } from './TutorialGuide';
import { VisualIcon } from './VisualIcon';
import { healthTag } from '../render/teamHealthTheme';

/** ボススローモオーバーレイと自動進行停止の共通尺（ms）。 */
const BOSS_SLOWMO_MS = 1_200;

const IDLE_ATTENTION: AttentionPausePlan = {
  active: false,
  kind: null,
  label: '',
  title: '',
  meter: null,
};

/** 渋滞が Review Hell に入った／出たときだけ読み上げを更新する。 */
function useReviewHellAnnouncement(active: boolean): string {
  const previous = useRef<boolean | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const next = reviewHellLiveMessage(previous.current, active);
    previous.current = active;
    if (next) setMessage(next);
  }, [active]);
  return message;
}

const SPEED_OPTIONS: { speed: PlaybackSpeed; label: string; testId: string }[] = [
  { speed: 0, label: '❚❚', testId: 'speed-pause' },
  { speed: 1, label: '1x', testId: 'speed-1x' },
  { speed: 2, label: '2x', testId: 'speed-2x' },
];

export interface SprintScreenProps {
  state: RunState;
  header: ReactNode;
  onDispatch: (id: ActionId, target?: ActionTarget) => InterventionOutcome;
  onPlayCard: (deckIndex: number) => CardPlayOutcome;
  onExchangeCard?: (deckIndex: number) => CardExchangeOutcome;
  getSprintSnapshot: () => SprintState | null;
  /** スローモ中に自動進行を止める（RI-10）。戻り値でキャンセル。 */
  pauseBriefly: (ms: number) => PauseBrieflyClear;
  /** プレイヤー向け再生速度（RI-62）。game.pause とは独立。 */
  playbackSpeed: PlaybackSpeed;
  setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  /** 初見向け段階ガイドを表示する（RI-60）。 */
  showTutorial?: boolean;
  /** ガイド完了 / スキップ時。 */
  onTutorialDismiss?: () => void;
  /** ガイド表示中の pause 所有に使う（チャンク読込後にマウントされる）。 */
  game?: GameHandle;
  /** 出来事ティッカーの展開。未指定時は画面内部で管理する。 */
  eventTickerExpanded?: boolean;
  onEventTickerExpandedChange?: (expanded: boolean) => void;
}

export function SprintScreen({
  state,
  header,
  onDispatch,
  onPlayCard,
  onExchangeCard,
  getSprintSnapshot,
  pauseBriefly,
  playbackSpeed,
  setPlaybackSpeed,
  showTutorial = false,
  onTutorialDismiss,
  game,
  eventTickerExpanded: eventTickerExpandedProp,
  onEventTickerExpandedChange,
}: SprintScreenProps) {
  const { resolveRelic, isReplaySnapshot } = useReplayContent();
  const replay = game?.isReplayMode() ?? false;
  const culture = officeCultureView(state.relics, resolveRelic, replay && !isReplaySnapshot);
  const reviewStation = officeReviewStationView(state.evolution, replay);
  const responsiveMode = useResponsiveMode();
  const [layoutViewportWidth, setLayoutViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  useEffect(() => {
    const onResize = () => setLayoutViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const sprint = state.sprint;
  const [interventionTrigger, setInterventionTrigger] = useState<InterventionTrigger | null>(null);
  const [suppressExtinguishTaskIds, setSuppressExtinguishTaskIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [armed, setArmed] = useState<{
    sprintId: string | null;
    id: DraggableActionId | null;
  }>({ sprintId: null, id: null });
  const [assignAssignee, setAssignAssignee] = useState<'ai' | 'senior' | undefined>(undefined);
  const [outcomeFeedback, setOutcomeFeedback] = useState<{
    id: ActionId;
    outcome: InterventionOutcome;
    nonce: number;
  } | null>(null);
  const [exchangeMode, setExchangeMode] = useState<{ sprintKey: string; active: boolean }>({
    sprintKey: '',
    active: false,
  });
  const sprintKey = `${state.quarterNumber}:${state.sprintIndexInQuarter}`;
  const isExchangeMode = exchangeMode.sprintKey === sprintKey && exchangeMode.active;
  const feedbackNonce = useRef(0);
  const [tickerFeedback, setTickerFeedback] = useState<{
    sprintId: string | null;
    feedback: SprintInterventionFeedback;
  } | null>(null);
  const tickerFeedbackNonce = useRef(0);
  const [inspectedAction, setInspectedAction] = useState<{
    sprintId: string | null;
    id: ActionId | null;
  }>({ sprintId: null, id: null });
  const handleActionInspect = useCallback(
    (id: ActionId | null) => {
      setInspectedAction({ sprintId: state.currentSprintId, id });
      if (!id || !sprint || !isTbfEnabled()) return;
      const available = canApplyAction(id, sprint, state.org, state.sprintTick).ok;
      logTbfActionInspect(id, 'bar', available);
    },
    [sprint, state.currentSprintId, state.org, state.sprintTick],
  );
  const [reviewCommandEnabled] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location?.search).get('rd') === 'review-command',
  );
  const [reviewCommand, setReviewCommand] = useState<{
    sprintId: string;
    teamId: string;
    action: ReviewCommandAction | null;
  } | null>(null);
  const reviewCommandTriggerRef = useRef<HTMLButtonElement>(null);
  const closeReviewCommand = (reason: TbfFieldCloseReason = 'cancel') => {
    logTbfFieldClose(reason);
    setReviewCommand(null);
    reviewCommandTriggerRef.current?.focus();
  };
  const triggerKey = useRef(0);
  const splitConfirmNonce = useRef(0);
  const [splitConfirm, setSplitConfirm] = useState<{
    sprintId: string;
    taskId: number;
    nonce: number;
    highlighting: boolean;
  } | null>(null);
  const slowMoTimer = useRef<number | null>(null);
  const attentionTimer = useRef<number | null>(null);
  const clearPauseBriefly = useRef<PauseBrieflyClear | null>(null);
  const attentionPrevTasks = useRef<readonly Task[] | null>(null);
  const attentionPrevReviewQueueMax = useRef<number | null>(null);
  const attentionPrevIgniteCount = useRef<number | null>(null);
  const attentionSprintId = useRef<string | null>(null);
  const lastAttentionAt = useRef(0);
  const lastPlayingSpeedRef = useRef<PlayingSpeed>(1);
  const [slowMoKey, setSlowMoKey] = useState(0);
  const [slowMoPlan, setSlowMoPlan] = useState({ clearedIncidentCount: 0 });
  const [attentionKey, setAttentionKey] = useState(0);
  const [attentionPlan, setAttentionPlan] = useState<AttentionPausePlan>(IDLE_ATTENTION);
  const [uncontrolledEventTickerExpanded, setUncontrolledEventTickerExpanded] = useState(false);
  const eventTickerExpanded = eventTickerExpandedProp ?? uncontrolledEventTickerExpanded;
  // 完了中・別スプリントの武装は無効（effect で setState しない）。
  const armedId =
    sprint && !sprint.complete && armed.sprintId === state.currentSprintId ? armed.id : null;
  const setArmedId = useCallback(
    (id: DraggableActionId | null) => {
      setArmed({ sprintId: state.currentSprintId, id });
      if (id) setReviewCommand(null);
      if (id !== 'assignTask') setAssignAssignee(undefined);
    },
    [state.currentSprintId],
  );

  const narrowShort =
    responsiveMode.width === 'narrow' &&
    responsiveMode.height === 'short' &&
    layoutViewportWidth <= RESPONSIVE_BREAKPOINTS.actionDeckLayoutMaxWidth;
  const [bottomRailPreference, setBottomRailPreference] = useState<'deck' | 'controls'>('deck');
  const bottomRail = narrowShort
    ? armedId
      ? bottomRailPreference === 'controls'
        ? 'controls'
        : undefined
      : bottomRailPreference
    : undefined;

  const handleBottomRailChange = useCallback(
    (rail: 'deck' | 'controls') => {
      setBottomRailPreference(rail);
      if (rail === 'deck' && armedId) setArmedId(null);
    },
    [armedId, setArmedId],
  );

  useEffect(
    () => () => {
      if (slowMoTimer.current != null) window.clearTimeout(slowMoTimer.current);
      if (attentionTimer.current != null) window.clearTimeout(attentionTimer.current);
      clearPauseBriefly.current?.();
      clearPauseBriefly.current = null;
    },
    [],
  );

  // 描画後に強調の寿命を数える。ライブ領域には同じ分割結果を保持する（#1020）。
  useEffect(() => {
    if (!splitConfirm?.highlighting) return;
    const timer = window.setTimeout(() => {
      setSplitConfirm((current) =>
        current === splitConfirm ? { ...current, highlighting: false } : current,
      );
    }, splitPrConfirmDurationMs());
    return () => window.clearTimeout(timer);
  }, [splitConfirm]);

  // RI-62③: 自動進行での点火・渋滞・ボスIncident をエッジ検出して短い自動ポーズ。
  useEffect(() => {
    if (!sprint || sprint.complete) {
      attentionPrevTasks.current = null;
      attentionPrevReviewQueueMax.current = null;
      attentionPrevIgniteCount.current = null;
      attentionSprintId.current = null;
      return;
    }

    const nextTasks = sprint.tasks;
    const nextReviewQueueMax = sprint.metrics.reviewQueueMax;
    const nextIgniteEventCount = countIgniteEvents(sprint.fireEvents);
    const sprintChanged = attentionSprintId.current !== state.currentSprintId;
    if (
      sprintChanged ||
      attentionPrevTasks.current == null ||
      attentionPrevReviewQueueMax.current == null ||
      attentionPrevIgniteCount.current == null
    ) {
      attentionSprintId.current = state.currentSprintId;
      attentionPrevTasks.current = nextTasks;
      attentionPrevReviewQueueMax.current = nextReviewQueueMax;
      attentionPrevIgniteCount.current = nextIgniteEventCount;
      return;
    }

    const prevTasks = attentionPrevTasks.current;
    const prevReviewQueueMax = attentionPrevReviewQueueMax.current;
    const prevIgniteEventCount = attentionPrevIgniteCount.current;
    attentionPrevTasks.current = nextTasks;
    attentionPrevReviewQueueMax.current = nextReviewQueueMax;
    attentionPrevIgniteCount.current = nextIgniteEventCount;

    // プレイヤー Pause 中は既に止まっているので自動ポーズ不要。
    if (isPlaybackPaused(playbackSpeed)) return;

    const now = performance.now();
    if (now - lastAttentionAt.current < ATTENTION_COOLDOWN_MS) return;

    const plan = planAttentionPause({
      isBoss: state.currentSprintKind === 'boss',
      prevTasks,
      nextTasks,
      prevReviewQueueMax,
      nextReviewQueueMax,
      prevIgniteEventCount,
      nextIgniteEventCount,
    });
    if (!plan.active) return;

    lastAttentionAt.current = now;
    setAttentionPlan(plan);
    setAttentionKey((key) => key + 1);
    clearPauseBriefly.current?.();
    clearPauseBriefly.current = pauseBriefly(ATTENTION_PAUSE_MS);
    if (attentionTimer.current != null) window.clearTimeout(attentionTimer.current);
    attentionTimer.current = window.setTimeout(() => {
      setAttentionKey(0);
      setAttentionPlan(IDLE_ATTENTION);
      attentionTimer.current = null;
      clearPauseBriefly.current = null;
    }, ATTENTION_PAUSE_MS);
  }, [
    sprint,
    state.currentSprintId,
    state.currentSprintKind,
    state.sprintTick,
    playbackSpeed,
    pauseBriefly,
  ]);

  const handleDispatch = useCallback(
    (id: ActionId, target?: ActionTarget, path: TbfPath = 'bar'): InterventionOutcome => {
      if (!sprint) return { ok: false, reason: 'complete' };
      // dispatchの同期区間だけを記録し、自然進行の差分を介入成果へ混ぜない。
      const beforeState = game?.getState();
      const beforeSprint = beforeState?.sprint ?? getSprintSnapshot() ?? sprint;
      const previousEvents = [...beforeSprint.events];
      const prevTasks = sprint.tasks;
      const outcome: InterventionOutcome = isPlaybackPaused(playbackSpeed)
        ? { ok: false, reason: 'paused' }
        : onDispatch(id, target);
      const afterState = beforeState ? game?.getState() : undefined;
      const resourceChanges =
        beforeState && afterState?.sprint
          ? {
              focus: afterState.sprint.focus - beforeSprint.focus,
              seniorHp: afterState.org.seniorHp - beforeState.org.seniorHp,
              morale: afterState.org.morale - beforeState.org.morale,
              aiLiteracy: afterState.org.aiLiteracy - beforeState.org.aiLiteracy,
            }
          : undefined;
      if (isTbfEnabled()) {
        const afterSprint = afterState?.sprint ?? getSprintSnapshot() ?? sprint;
        const afterOrg = afterState?.org ?? beforeState?.org;
        updateTbfSnapshot({
          sprint: afterSprint,
          org: afterOrg ?? undefined,
          tick: afterState?.sprintTick ?? state.sprintTick,
          sprintId: state.currentSprintId,
          seed: afterState?.seed ?? beforeState?.seed ?? null,
        });
        const processedCount =
          outcome.effect?.reviewedCount ?? outcome.effect?.affectedTaskIds?.length ?? 0;
        logTbfIntervention({
          actionId: id,
          path,
          ok: outcome.ok,
          reason: outcome.reason,
          processedCount,
          focusConsumed: Math.max(0, -(resourceChanges?.focus ?? 0)),
          seniorHpConsumed: Math.max(0, -(resourceChanges?.seniorHp ?? 0)),
          moraleConsumed: Math.max(0, -(resourceChanges?.morale ?? 0)),
        });
      }
      tickerFeedbackNonce.current += 1;
      setTickerFeedback({
        sprintId: state.currentSprintId,
        feedback: {
          id,
          outcome,
          nonce: tickerFeedbackNonce.current,
          previousEvents,
          resourceChanges,
          expiresAt: performance.now() + INTERVENTION_RESULT_HOLD_MS,
        },
      });
      if (outcome.ok && outcome.effect) {
        const nextSprint = afterState?.sprint ?? getSprintSnapshot();
        const nextTasks = nextSprint ? [...nextSprint.tasks] : [...prevTasks];
        const slowMotion = planBossSlowMotion(
          state.currentSprintKind === 'boss',
          prevTasks,
          nextTasks,
        );
        if (slowMotion.active) {
          setSlowMoPlan({ clearedIncidentCount: slowMotion.clearedIncidentCount });
          setSlowMoKey((key) => key + 1);
          setAttentionKey(0);
          setAttentionPlan(IDLE_ATTENTION);
          if (attentionTimer.current != null) {
            window.clearTimeout(attentionTimer.current);
            attentionTimer.current = null;
          }
          clearPauseBriefly.current?.();
          clearPauseBriefly.current = pauseBriefly(BOSS_SLOWMO_MS);
          if (slowMoTimer.current != null) window.clearTimeout(slowMoTimer.current);
          slowMoTimer.current = window.setTimeout(() => {
            setSlowMoKey(0);
            slowMoTimer.current = null;
            clearPauseBriefly.current = null;
          }, BOSS_SLOWMO_MS);
        }
        triggerKey.current += 1;
        setInterventionTrigger({
          effect: outcome.effect,
          prevTasks: [...prevTasks],
          nextTasks,
          currentTick: state.sprintTick,
          key: triggerKey.current,
        });
        splitConfirmNonce.current += 1;
        const confirmCue = planSplitPrConfirmFromEffect(
          id,
          outcome.effect,
          splitConfirmNonce.current,
        );
        if (confirmCue && state.currentSprintId) {
          setSplitConfirm({ ...confirmCue, sprintId: state.currentSprintId, highlighting: true });
        }
        if (outcome.effect.containedTaskId != null) {
          setSuppressExtinguishTaskIds(new Set([outcome.effect.containedTaskId]));
          window.setTimeout(() => setSuppressExtinguishTaskIds(new Set()), 700);
        }
        setArmedId(null);
      }
      return outcome;
    },
    [
      onDispatch,
      game,
      getSprintSnapshot,
      pauseBriefly,
      playbackSpeed,
      setArmedId,
      sprint,
      state.currentSprintKind,
      state.currentSprintId,
      state.sprintTick,
    ],
  );

  const handleDragComplete = useCallback(
    (target: ActionTarget) => {
      if (!armedId) return;
      const outcome = handleDispatch(armedId, target, 'drag');
      feedbackNonce.current += 1;
      setOutcomeFeedback({ id: armedId, outcome, nonce: feedbackNonce.current });
    },
    [armedId, handleDispatch],
  );

  useEffect(() => {
    if (!isPlaybackPaused(playbackSpeed)) lastPlayingSpeedRef.current = playbackSpeed;
  }, [playbackSpeed]);

  const paused = isPlaybackPaused(playbackSpeed);

  const handleSelectPlaybackSpeed = useCallback(
    (clicked: PlaybackSpeed) => {
      const next = nextPlaybackSpeed(playbackSpeed, clicked, lastPlayingSpeedRef.current);
      if (!isPlaybackPaused(next)) lastPlayingSpeedRef.current = next;
      setPlaybackSpeed(next);
    },
    [playbackSpeed, setPlaybackSpeed],
  );

  const handlePlayCard = useCallback(
    (deckIndex: number): CardPlayOutcome => {
      if (isPlaybackPaused(playbackSpeed)) return { ok: false, reason: 'paused' };
      const outcome = onPlayCard(deckIndex);
      if (outcome.ok && isTbfEnabled()) {
        const cardId = state.deck[deckIndex]?.defId ?? `deck:${deckIndex}`;
        logTbfCardPlayed(cardId);
      }
      return outcome;
    },
    [onPlayCard, playbackSpeed, state.deck],
  );
  useEffect(() => {
    if (!sprint || !isTbfEnabled()) return;
    observeTbfPlay({
      seed: state.seed,
      difficulty: state.difficulty,
      speed: playbackSpeed,
      phase: state.phase,
      status: state.status,
      sprintId: state.currentSprintId,
      tick: state.sprintTick,
      sprint,
      org: state.org,
    });
  }, [
    playbackSpeed,
    sprint,
    state.currentSprintId,
    state.difficulty,
    state.org,
    state.phase,
    state.seed,
    state.sprintTick,
    state.status,
  ]);

  const handleExchangeCard = useCallback(
    (deckIndex: number): CardExchangeOutcome => {
      if (isPlaybackPaused(playbackSpeed)) return { ok: false, reason: 'paused' };
      const outcome = onExchangeCard?.(deckIndex) ?? { ok: false, reason: 'complete' as const };
      setExchangeMode({ sprintKey, active: false });
      return outcome;
    },
    [onExchangeCard, playbackSpeed, sprintKey],
  );

  // 初回ガイド中・直後は再生するまで走らせない（#471）。
  useEffect(() => {
    if (showTutorial) setPlaybackSpeed(0);
  }, [showTutorial, setPlaybackSpeed]);

  const handleTutorialDismiss = useCallback(() => {
    setPlaybackSpeed(0);
    onTutorialDismiss?.();
  }, [onTutorialDismiss, setPlaybackSpeed]);

  const handleEventTickerExpandedChange = useCallback(
    (expanded: boolean) => {
      if (eventTickerExpandedProp === undefined) setUncontrolledEventTickerExpanded(expanded);
      onEventTickerExpandedChange?.(expanded);
    },
    [eventTickerExpandedProp, onEventTickerExpandedChange],
  );

  const reviewQueue = sprint ? reviewQueueLength(sprint.tasks) : 0;
  const reviewHell = reviewQueue >= 12;
  const reviewHellAnnouncement = useReviewHellAnnouncement(reviewHell);

  if (!sprint) return null;

  const kind = state.currentSprintKind;
  const isBoss = kind === 'boss';
  const isElite = kind === 'elite';
  const boss = getBoss(state.bossId);
  const overlayFrozen = state.phase === 'evolution';

  const liveCombo = liveComboCount(sprint);
  const queue = reviewQueue;
  const jamPct = Math.min(100, (queue / 18) * 100);
  const burning = sprint.tasks.filter((t) => t.lane === 'rework' && t.incident);
  const incidents = burning.length;
  const urgentTicks =
    incidents > 0 ? Math.min(...burning.map((t) => t.burnTicksLeft ?? BURN_TICKS)) : 0;
  const burnPct = incidents > 0 ? Math.max(0, (urgentTicks / BURN_TICKS) * 100) : 0;
  const dockTickerOffBoard = responsiveMode.width === 'narrow';
  const canOpenReviewCommand =
    reviewCommandEnabled &&
    state.phase === 'sprint' &&
    state.zoom.level === 'team' &&
    state.currentSprintId !== null &&
    !sprint.complete &&
    !showTutorial &&
    !armedId &&
    game &&
    !game.isReplayMode();
  const openReviewCommand =
    canOpenReviewCommand &&
    reviewCommand?.sprintId === state.currentSprintId &&
    reviewCommand.teamId === state.activeTeamId
      ? reviewCommand
      : null;
  if (reviewCommand && !openReviewCommand) {
    logTbfFieldClose('gone');
    setReviewCommand(null);
  }
  const inspectedId =
    openReviewCommand?.action ??
    (inspectedAction.sprintId === state.currentSprintId ? inspectedAction.id : null);
  const currentSplitConfirm =
    splitConfirm?.sprintId === state.currentSprintId ? splitConfirm : null;
  const splitHighlight = currentSplitConfirm?.highlighting ? currentSplitConfirm : null;
  const actionInspection = inspectedId
    ? {
        label: getAction(inspectedId)!.label,
        targetLanes: planActionPresentation(sprint, inspectedId).targetLanes,
      }
    : undefined;
  const eventTicker = (
    <EventTicker
      key={state.currentSprintId}
      events={sprint.events}
      outcomeFeedback={
        tickerFeedback?.sprintId === state.currentSprintId ? tickerFeedback.feedback : null
      }
      liveCombo={liveCombo}
      frozen={overlayFrozen}
      expanded={eventTickerExpanded}
      onExpandedChange={handleEventTickerExpandedChange}
      dock={dockTickerOffBoard ? 'status' : 'stage'}
    />
  );

  return (
    <SprintLayout
      bottomRail={bottomRail}
      header={header}
      status={
        <>
          <div
            className="subbar"
            data-testid="sprint-subbar"
            data-review-hell={reviewHell ? 'true' : 'false'}
          >
            <p
              className="visually-hidden"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-testid="review-hell-announcement"
            >
              {reviewHellAnnouncement}
            </p>
            <SplitPrConfirmAnnouncer cue={currentSplitConfirm} />
            <span className={`pill node-tag node-${kind}`} data-testid="sprint-kind">
              {isBoss ? (
                `★ ボス: ${boss?.name ?? ''}`
              ) : isElite ? (
                <>
                  <VisualIcon name="fire" size="hud" />
                  高負荷スプリント
                </>
              ) : (
                <>
                  <VisualIcon name="sprintNormal" size="hud" />
                  通常スプリント
                </>
              )}
            </span>
            {isBoss && boss && (
              <span className="pill boss-goal">
                {getBossPlayerDescription(state.bossId, state.difficulty) ?? boss.description}
              </span>
            )}
            <div
              className="speed-controls"
              role="group"
              aria-label="再生速度"
              data-testid="speed-controls"
              data-paused={paused ? 'true' : 'false'}
            >
              {SPEED_OPTIONS.map(({ speed, label, testId }) => (
                <button
                  key={speed}
                  type="button"
                  className={`speed-btn${playbackSpeed === speed ? ' active' : ''}`}
                  aria-pressed={playbackSpeed === speed}
                  aria-label={speed === 0 ? '一時停止' : undefined}
                  data-testid={testId}
                  disabled={sprint.complete}
                  onClick={() => handleSelectPlaybackSpeed(speed)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              className={`meter-wrap${attentionKey > 0 && attentionPlan.meter === 'jam' ? ' attention' : ''}`}
              data-testid="jam-meter"
              aria-label={
                reviewHell ? `渋滞メーター ${queue}。レビュー地獄` : `渋滞メーター ${queue}`
              }
            >
              <span className="meter-label">渋滞メーター</span>
              <div className={`meter${reviewHell ? ' jam' : ''}`}>
                <i style={{ width: `${jamPct}%` }} />
                {reviewHell && (
                  <span className="jam-alert" data-testid="jam-alert" aria-hidden="true">
                    <VisualIcon name="reviewHell" size="hud" />
                    {healthTag('reviewHell')}
                  </span>
                )}
              </div>
              <span className="meter-count" data-testid="jam-count">
                {queue}
              </span>
            </div>
            <div
              className={`meter-wrap meter-wrap-fire${attentionKey > 0 && attentionPlan.meter === 'fire' ? ' attention' : ''}`}
            >
              <span className="meter-label">炎上タイマー</span>
              <div
                className={`meter fire${incidents > 0 ? ' burning' : ''}`}
                data-testid="fire-meter"
              >
                <i style={{ width: `${burnPct}%` }} />
                <ComboBadge
                  combo={liveCombo}
                  stabilized={state.sprintTick < sprint.modifiers.stabilityUntilTick}
                />
              </div>
              <span className="meter-count" data-testid="fire-count" data-count={incidents}>
                <VisualIcon name="fire" size="hud" />
                <span className="meter-count-value">
                  {incidents > 0 ? `炎上 ${incidents}` : incidents}
                </span>
              </span>
            </div>
          </div>
          {dockTickerOffBoard ? eventTicker : null}
        </>
      }
      stage={
        <main className="board-wrap">
          <AspectStage
            ratio={BOARD_VIEW.w / BOARD_VIEW.h}
            className="board-stage"
            data-testid="board-stage"
          >
            <Board
              culture={culture}
              reviewStation={reviewStation}
              tasks={sprint.tasks}
              metrics={sprint.metrics}
              reviewAccumulator={sprint.reviewAccumulator}
              modifiers={sprint.complete ? undefined : sprint.modifiers}
              sprintTick={state.sprintTick}
              interventionTrigger={interventionTrigger}
              suppressExtinguishTaskIds={suppressExtinguishTaskIds}
              roster={state.roster}
              sprint={sprint}
              armedAction={armedId}
              assignAssignee={armedId === 'assignTask' ? assignAssignee : undefined}
              onDragComplete={handleDragComplete}
              animationsPaused={overlayFrozen}
              actionInspection={actionInspection}
              reviewCommand={
                canOpenReviewCommand
                  ? {
                      expanded: openReviewCommand !== null,
                      panelId: REVIEW_COMMAND_PANEL_ID,
                      buttonRef: reviewCommandTriggerRef,
                      onToggle: () => {
                        if (openReviewCommand) closeReviewCommand('toggle');
                        else if (state.currentSprintId) {
                          logTbfFieldOpen();
                          setReviewCommand({
                            sprintId: state.currentSprintId,
                            teamId: state.activeTeamId,
                            action: null,
                          });
                        }
                      },
                    }
                  : undefined
              }
              splitConfirm={splitHighlight}
              deliveryScore={state.org.deliveryScore}
              activeTeamId={state.activeTeamId}
            />
            {slowMoKey > 0 && (
              <SlowMotionOverlay clearedIncidentCount={slowMoPlan.clearedIncidentCount} />
            )}
            {attentionKey > 0 && attentionPlan.active && (
              <AttentionOverlay label={attentionPlan.label} title={attentionPlan.title} />
            )}
            {dockTickerOffBoard ? null : eventTicker}
          </AspectStage>
        </main>
      }
      stageActions={
        openReviewCommand &&
        game && (
          <ReviewCommandPanel
            key={`${openReviewCommand.sprintId}:${openReviewCommand.teamId}`}
            state={state}
            sprint={sprint}
            paused={paused}
            game={game}
            onInspect={(action) => setReviewCommand({ ...openReviewCommand, action })}
            onDispatch={(id) => {
              const outcome = handleDispatch(id, undefined, 'field');
              // 320×568 の手札優先表示では出来事欄を出して介入結果へつなぐ。
              if (outcome.ok && narrowShort) setBottomRailPreference('controls');
              return outcome;
            }}
            onClose={closeReviewCommand}
          />
        )
      }
      deck={
        <DeckBar
          sprintBottomRail={narrowShort ? bottomRail : null}
          onSprintBottomRailChange={narrowShort ? handleBottomRailChange : undefined}
          deck={state.deck}
          hand={sprint.cardPiles.hand}
          focus={sprint.focus}
          drawCount={sprint.cardPiles.drawOrder.length}
          exchangesUsed={sprint.metrics.handExchanges ?? sprint.cardPiles.discard.length}
          exchangeCost={HAND_EXCHANGE_POLICY.focusCost}
          maxExchanges={HAND_EXCHANGE_POLICY.maxExchanges}
          exchangeUnavailableReason={sprintPaddingGateMessage(sprint)}
          cardInteractionBlockedReason={sprintPaddingGateMessage(sprint)}
          exchangeMode={isExchangeMode}
          onExchangeModeChange={(active) => setExchangeMode({ sprintKey, active })}
          playable={!sprint.complete}
          paused={paused}
          onPlay={handlePlayCard}
          onExchange={onExchangeCard ? handleExchangeCard : undefined}
        />
      }
      controls={
        <ActionBar
          sprintBottomRail={narrowShort ? bottomRail : null}
          onSprintBottomRailChange={narrowShort ? handleBottomRailChange : undefined}
          sprint={sprint}
          org={state.org}
          sprintTick={state.sprintTick}
          disabled={sprint.complete}
          paused={paused}
          armedId={armedId}
          onArm={setArmedId}
          onAction={(id, target) => handleDispatch(id, target, 'bar')}
          assignAssignee={assignAssignee}
          onAssignAssigneeChange={setAssignAssignee}
          outcomeFeedback={outcomeFeedback}
          onActionInspect={handleActionInspect}
        />
      }
      overlays={
        showTutorial && onTutorialDismiss && game ? (
          <TutorialGuide game={game} onDismiss={handleTutorialDismiss} />
        ) : null
      }
    />
  );
}
