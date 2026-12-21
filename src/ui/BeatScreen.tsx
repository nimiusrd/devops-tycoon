/**
 * ビート（スプリント間イベント）画面（SPEC 第4.4 / 第9章）。
 *
 * 固定トラックのスプリントの合間に出るイベントを提示する。
 * - 判定イベント（judgment）: 選択肢を出さず「了解」で自動適用（制御できない緊張感）。
 * - 選択イベント（decision）: リスク/リターンの 2〜3 択。安全側にも代償がある。
 * 「予算で補強」「一息つく」は選択後にショップ/休息へ遷移する。
 */
import { useEffect, useRef, useState } from 'react';
import {
  GIANT_PR_EVENT_ID,
  GIANT_PR_FOLLOW_UP_PROMPT_NOTE,
  giantPrOriginFollowUpHint,
  isGiantPrOriginChoice,
} from '../data/eventFollowUp';
import { getEvent, type EventChoice, type EventDef } from '../data/events';
import { formatEventChoiceTags, formatEventOutcomeTags } from '../render/eventOutcomeView';
import { shopOfferBeatPrompt } from '../render/shopOfferView';
import { spendRiskView, spendStatusText, type SpendRiskView } from '../render/spendRiskView';
import { canRecruit, RECRUIT_COST } from '../sim/member';
import type { RunState } from '../sim/run/types';
import { EffectTagList } from './EffectTagList';
import { focusByTestId } from './focusByTestId';
import { SpendConfirm } from './SpendConfirm';
import { useReplayContent } from './replayContent';
import { useDialogOverlayLock } from './useDialogOverlayLock';

export interface BeatScreenProps {
  state: RunState;
  onResolve: (choiceIndex?: number) => void;
}

interface DecisionDialogProps {
  event: EventDef;
  state: RunState;
  onResolve: (choiceIndex: number) => void;
  onDismiss: () => void;
}

function JudgmentDialog({ event, onResolve }: { event: EventDef; onResolve: () => void }) {
  const overlayRef = useRef<HTMLDivElement>(null);
  useDialogOverlayLock(overlayRef);
  const { resolveCard, resolveRelic } = useReplayContent();
  const contentResolver = { getCard: resolveCard, getRelic: resolveRelic };
  const outcome = event.choices[0];
  return (
    <div
      ref={overlayRef}
      className="result-overlay"
      data-testid="beat"
      data-kind="judgment"
      role="dialog"
      aria-modal="true"
      aria-labelledby="judgment-title"
      tabIndex={-1}
    >
      <div className={`event-panel tone-${event.tone}`}>
        <p className="result-eyebrow">JUDGMENT</p>
        <h2 className="event-title" id="judgment-title">
          {event.title}
        </h2>
        <p className="event-prompt">{event.prompt}</p>
        {outcome && (
          <>
            <EffectTagList tags={formatEventOutcomeTags(outcome.outcome, contentResolver)} />
            {outcome.description && <p className="event-choice-desc">{outcome.description}</p>}
          </>
        )}
        <div className="event-choices">
          <button type="button" className="event-choice" data-testid="beat-ack" onClick={onResolve}>
            <span className="event-choice-label">了解</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function recruitSpendRisk(choice: EventChoice, state: RunState): SpendRiskView | null {
  if (!choice.outcome.grantRecruit) return null;
  return spendRiskView({
    budget: state.budget,
    cost: RECRUIT_COST,
    rosterFull: !canRecruit(state.roster),
  });
}

function DecisionDialog({ event, state, onResolve, onDismiss }: DecisionDialogProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [confirmIndex, setConfirmIndex] = useState<number | null>(null);
  const { resolveCard, resolveRelic } = useReplayContent();
  const contentResolver = { getCard: resolveCard, getRelic: resolveRelic };
  const prompt = shopOfferBeatPrompt(event, state);
  const originHintVisible =
    event.id === GIANT_PR_EVENT_ID && (state.giantPrFollowUp ?? null) === null;
  useDialogOverlayLock(overlayRef, {
    onDismiss: () => {
      if (confirmIndex !== null) {
        const returnTestId = `beat-choice-${confirmIndex}`;
        setConfirmIndex(null);
        setTimeout(() => focusByTestId(returnTestId), 0);
        return;
      }
      onDismiss();
    },
  });
  const confirming = confirmIndex === null ? null : event.choices[confirmIndex];
  const confirmRisk = confirming ? recruitSpendRisk(confirming, state) : null;

  return (
    <div
      ref={overlayRef}
      className="result-overlay"
      data-testid="beat"
      data-kind="decision"
      role="dialog"
      aria-modal="true"
      aria-labelledby="decision-title"
      aria-describedby="decision-prompt"
      tabIndex={-1}
    >
      <div className={`event-panel tone-${event.tone}`}>
        <p className="result-eyebrow">DECISION</p>
        <h2 className="event-title" id="decision-title">
          {event.title}
        </h2>
        <p className="event-prompt" id="decision-prompt">
          {prompt}
        </p>
        {originHintVisible && (
          <p className="event-choice-desc" data-testid="giant-pr-follow-up-note">
            {GIANT_PR_FOLLOW_UP_PROMPT_NOTE}
          </p>
        )}
        {confirming && confirmRisk?.requiresConfirm ? (
          <SpendConfirm
            subject={confirming.label}
            balanceAfter={confirmRisk.balanceAfter}
            returnTestId={`beat-choice-${confirmIndex}`}
            onConfirm={() => onResolve(confirmIndex ?? 0)}
            onCancel={() => setConfirmIndex(null)}
          />
        ) : null}
        <div className="event-choices">
          {event.choices.map((choice, i) => {
            const risk = recruitSpendRisk(choice, state);
            return (
              <button
                type="button"
                key={i}
                className={`event-choice${risk?.endsRun ? ' is-spend-risk' : ''}`}
                data-testid={`beat-choice-${i}`}
                disabled={confirmIndex !== null}
                onClick={() => {
                  if (risk?.requiresConfirm) {
                    setConfirmIndex(i);
                    return;
                  }
                  onResolve(i);
                }}
              >
                <span className="event-choice-label">{choice.label}</span>
                <EffectTagList tags={formatEventChoiceTags(choice, contentResolver)} />
                {risk?.endsRun ? (
                  <span className="event-choice-desc">
                    {spendStatusText(risk, choice.description ?? '')}
                  </span>
                ) : (
                  choice.description && (
                    <span className="event-choice-desc">{choice.description}</span>
                  )
                )}
                {originHintVisible && isGiantPrOriginChoice(i) && (
                  <span className="event-choice-desc" data-testid={`giant-pr-follow-up-hint-${i}`}>
                    {giantPrOriginFollowUpHint(i, state.giantPrFollowUp ?? null)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="btn btn-secondary beat-dismiss"
          data-testid="beat-dismiss"
          disabled={confirmIndex !== null}
          onClick={onDismiss}
        >
          状況を確認する
        </button>
      </div>
    </div>
  );
}

function DecisionReminder({ event, onOpen }: { event: EventDef; onOpen: () => void }) {
  const openButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    openButtonRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <section className={`event-panel tone-${event.tone} beat-pending`} data-testid="beat-pending">
      <div>
        <p className="result-eyebrow">DECISION PENDING</p>
        <h2 className="event-title">{event.title}</h2>
        <p className="event-prompt">選択はまだ確定していません。状況を確認してから戻れます。</p>
      </div>
      <button
        ref={openButtonRef}
        type="button"
        className="btn btn-primary"
        data-testid="beat-reopen"
        onClick={onOpen}
      >
        判断に戻る
      </button>
    </section>
  );
}

export function BeatScreen({ state, onResolve }: BeatScreenProps) {
  const [decisionOpen, setDecisionOpen] = useState(true);
  const beat = state.beat;
  const ev = beat ? getEvent(beat.eventId) : undefined;
  if (!beat || !ev) return null;

  if (beat.kind === 'judgment') {
    return <JudgmentDialog event={ev} onResolve={() => onResolve()} />;
  }

  if (!decisionOpen) {
    return <DecisionReminder event={ev} onOpen={() => setDecisionOpen(true)} />;
  }

  return (
    <DecisionDialog
      event={ev}
      state={state}
      onResolve={onResolve}
      onDismiss={() => setDecisionOpen(false)}
    />
  );
}
