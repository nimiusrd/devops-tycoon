import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FIXED_STEP_MS } from '../data/balance/pacing';
import {
  createOfficeBuildStart,
  officeReviewHelp,
  prepareOfficeBuild,
  prepareOfficeBuildSetup,
} from '../prototypes/officeBuild';
import {
  parseThemeBgQuery,
  resetThemeBgStorage,
  summarizeThemeBgForecast,
  summarizeThemeBgPlan,
  THEME_BG_QUESTIONS,
  ThemeBgLogger,
  themeBgPolicies,
  themeBgPolicyCopy,
  type ThemeBgPanel,
  type ThemeBgPlan,
  type ThemeBgQuestionId,
} from '../prototypes/themeBg';
import { Board } from '../render/Board';
import { BOARD_VIEW } from '../render/boardScene';
import { getWebglStatus, subscribeWebglStatus } from '../render/webglStatus';
import { assignMember, rankLabel, setAiAssigned } from '../sim/member';
import type { LaneAssignment } from '../sim/member/types';
import type { RunState, WhatIfPreview as Preview } from '../sim/run/types';
import { requestWhatIfState } from '../sim/run/whatIfClient';
import type { WhatIfComputeInput } from '../sim/run/whatIfState';
import { AspectStage } from './AspectStage';
import { downloadTextFile } from './downloadTextFile';
import { FormationGrid } from './FormationScreen';
import styles from './OfficeBuildLab.module.css';
import { WebglStatusOverlay } from './WebglStatusOverlay';
import { WhatIfPreview } from './WhatIfPreview';

const STATIONS = [
  { lane: 'coding', title: 'Coding', description: '実装・AI配布' },
  { lane: 'review', title: 'Review', description: 'レビュー・応援' },
  { lane: 'bench', title: '控え', description: 'このスプリントは待機' },
] as const;
const BOARD_RATIO = BOARD_VIEW.w / BOARD_VIEW.h;
const reviewHelp = officeReviewHelp();
const REVIEW_EFFECT = {
  label: reviewHelp.name,
  targetLanes: ['review'] as const,
};

let themeBgLogger: ThemeBgLogger | null = null;

function getThemeBgLogger(query: ReturnType<typeof parseThemeBgQuery>) {
  if (!themeBgLogger) {
    resetThemeBgStorage();
    themeBgLogger = new ThemeBgLogger(query);
  }
  return themeBgLogger;
}

function focusSection(section: HTMLHeadingElement | null) {
  section?.focus();
}

function Forecast({
  input,
  label,
  onPreview,
}: {
  input: WhatIfComputeInput;
  label: string;
  onPreview?: (preview: Preview | null) => void;
}) {
  const [result, setResult] = useState<{ input: WhatIfComputeInput; preview: Preview | null }>();
  useEffect(() => {
    let active = true;
    const settle = (preview: Preview | null) => {
      if (!active) return;
      setResult({ input, preview });
      onPreview?.(preview);
    };
    void requestWhatIfState(input).then(
      (estimate) => settle(estimate?.current ?? null),
      () => settle(null),
    );
    return () => {
      active = false;
    };
  }, [input, onPreview]);

  const computing = result?.input !== input;
  return (
    <div aria-live="polite" aria-busy={computing}>
      {computing || result.preview ? (
        <WhatIfPreview
          preview={computing ? null : result.preview}
          computing={computing}
          label={label}
          compact
        />
      ) : (
        <p>{label}を試算できませんでした。</p>
      )}
    </div>
  );
}

function ReviewHelpControls({
  requestHelp,
  helpStatus,
  editing,
  onToggle,
}: {
  requestHelp: boolean;
  helpStatus: 'inactive' | 'unavailable' | 'candidate' | 'applied';
  editing: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={styles.equipment}>
      <strong>{reviewHelp.name}</strong>
      <p
        className={styles.equipmentStatus}
        data-state={helpStatus}
        data-testid="office-review-help-status"
      >
        {
          {
            inactive: '未適用',
            unavailable: '予算不足',
            candidate: '適用候補',
            applied: '適用済み',
          }[helpStatus]
        }
      </p>
      <p id="office-review-help-effect">
        Review待ちを最大 {Math.abs(reviewHelp.effect.reviewQueueDelta ?? 0)} 件減らします。費用{' '}
        {reviewHelp.cost}
      </p>
      {editing && (
        <button
          type="button"
          className="btn"
          aria-pressed={requestHelp}
          aria-describedby="office-review-help-effect"
          onClick={onToggle}
        >
          レビュー応援を選ぶ
        </button>
      )}
    </div>
  );
}

export function ThemeBgLab() {
  const query = useMemo(() => parseThemeBgQuery(window.location.search), []);
  const policies = themeBgPolicies(query.order);
  const logger = getThemeBgLogger(query);
  const isControl = query.view === 'current';

  const [start] = useState(createOfficeBuildStart);
  const [caseIndex, setCaseIndex] = useState<1 | 2>(1);
  const policy = policies[caseIndex - 1];
  const policyCopy = themeBgPolicyCopy(policy);
  const [roster, setRoster] = useState(start.roster);
  const [requestHelp, setRequestHelp] = useState(false);
  const [selectedId, setSelectedId] = useState(start.roster.members[0]?.id);
  const [panel, setPanel] = useState<ThemeBgPanel>('formation');
  const [playback, setPlayback] = useState<{
    plan: ReturnType<typeof prepareOfficeBuild>;
    committed: ThemeBgPlan;
    state: RunState;
  } | null>(null);
  const [checkpointDone, setCheckpointDone] = useState(false);
  const [priorityAnswer, setPriorityAnswer] = useState('');
  const [costAnswer, setCostAnswer] = useState('');
  const [helpAnswer, setHelpAnswer] = useState('');
  const [forecastAnswer, setForecastAnswer] = useState('');
  const [playDiffAnswer, setPlayDiffAnswer] = useState('');
  const [playFeelAnswer, setPlayFeelAnswer] = useState('');
  const [exportNote, setExportNote] = useState('');
  const [candidatePreview, setCandidatePreview] = useState<Preview | null>(null);
  const committedCases = useRef(new Set<1 | 2>());
  const startedCases = useRef(new Set<1 | 2>());
  const endedCases = useRef(new Set<1 | 2>());
  const playEndLogged = useRef(false);

  const initial = useMemo(() => prepareOfficeBuild(start, start.roster, false), [start]);
  const setup = useMemo(
    () => prepareOfficeBuildSetup(start, roster, requestHelp),
    [requestHelp, roster, start],
  );
  const changed =
    requestHelp ||
    roster.members.some((member, index) => {
      const original = start.roster.members[index];
      return member.assignment !== original.assignment || member.aiAssigned !== original.aiAssigned;
    });
  const candidate = useMemo(
    () => (changed ? prepareOfficeBuild(start, roster, requestHelp) : initial),
    [changed, initial, requestHelp, roster, start],
  );
  const plan = playback?.plan ?? candidate;
  const view = playback?.state ?? candidate.launch;
  const sprint = view.sprint;
  const result = playback?.state.lastResult;
  const editing = playback === null;
  const officeHeading = useRef<HTMLHeadingElement>(null);
  const assignmentHeading = useRef<HTMLHeadingElement>(null);
  const helpStatus = !requestHelp
    ? 'inactive'
    : !plan.reviewHelpApplied
      ? 'unavailable'
      : editing
        ? 'candidate'
        : 'applied';
  const selected = roster.members.find((member) => member.id === selectedId);
  const aiAllowed = selected?.assignment === 'coding' && !selected.onLeave;
  const canStart = !!sprint && (!requestHelp || candidate.reviewHelpApplied);
  const activeIncidents = sprint?.tasks.filter((task) => task.incident).length ?? 0;
  const canCode = roster.members.some(
    (member) => member.assignment === 'coding' && !member.onLeave,
  );
  const webglStatus = useSyncExternalStore(subscribeWebglStatus, getWebglStatus, () => 'loading');
  const showQuestions = !!playback && !checkpointDone;
  const canFinish = !!playback && checkpointDone && !result;
  const playComplete = caseIndex === 2 && !!result;

  useEffect(() => {
    logger.setCase(caseIndex, policy);
    if (startedCases.current.has(caseIndex)) return;
    startedCases.current.add(caseIndex);
    logger.record('bg_case_start', {
      initialPlan: summarizeThemeBgPlan(start.roster, false),
      budget: initial.forecast.budget,
      reviewQueue: initial.forecast.teamReviewQueue,
      incidents: 1,
    });
  }, [caseIndex, initial.forecast.budget, initial.forecast.teamReviewQueue, logger, policy, start]);

  useEffect(() => {
    if (!playback || !result || endedCases.current.has(caseIndex)) return;
    endedCases.current.add(caseIndex);
    const actual = summarizeThemeBgPlan(playback.state.roster, playback.plan.reviewHelpApplied);
    logger.record('bg_trial_end', {
      delivered: result.delivered,
      deliveredPerSprint: result.delivered,
      sprints: 1,
      spread: result.spread,
      reviewQueueMax: result.reviewQueueMax,
      aiAssistedPct: result.aiAssistedPct,
      seniorHp: playback.state.org.seniorHp,
      seniorHpDelta: result.seniorHpDelta,
      actualPlan: actual,
      committedPlan: playback.committed,
      planMatched: actual.members.every((member, index) => {
        const committed = playback.committed.members[index];
        return (
          committed &&
          member.id === committed.id &&
          member.assignment === committed.assignment &&
          member.aiAssigned === committed.aiAssigned &&
          actual.reviewHelp === playback.committed.reviewHelp
        );
      }),
    });
  }, [caseIndex, logger, playback, result]);

  const resetDraft = () => {
    logger.record('bg_reset', {
      planBefore: summarizeThemeBgPlan(roster, requestHelp),
    });
    setRoster(start.roster);
    setRequestHelp(false);
    setCandidatePreview(null);
  };

  const startSprint = () => {
    if (!canStart || getWebglStatus() !== 'ready') return;
    if (committedCases.current.has(caseIndex) || playback) {
      logger.record('bg_plan_commit', {
        duplicate: true,
        plan: summarizeThemeBgPlan(roster, requestHelp),
      });
      return;
    }
    const nextPlan = prepareOfficeBuild(start, roster, requestHelp);
    const committed = summarizeThemeBgPlan(nextPlan.launch.roster, nextPlan.reviewHelpApplied);
    committedCases.current.add(caseIndex);
    logger.record('bg_plan_commit', {
      duplicate: false,
      plan: committed,
      budgetBefore: initial.forecast.budget,
      budgetAfter: nextPlan.forecast.budget,
      reviewHelpApplied: nextPlan.reviewHelpApplied,
      forecast: summarizeThemeBgForecast(
        nextPlan.forecast.budget,
        nextPlan.forecast.teamReviewQueue,
        candidatePreview,
      ),
    });
    setPlayback({ plan: nextPlan, committed, state: nextPlan.launch });
    setCheckpointDone(false);
  };

  const finishSprint = () => {
    if (!playback || !sprint || !canFinish || getWebglStatus() !== 'ready') return;
    const ticks = sprint.config.maxTicks + 1 - view.sprintTick;
    playback.plan.engine.step(ticks * FIXED_STEP_MS);
    setPlayback({ ...playback, state: playback.plan.engine.snapshot() });
  };

  const recordQuestion = (questionId: ThemeBgQuestionId, answer: string) => {
    logger.recordQuestionAnswer(questionId, answer);
  };

  const recordCheckpoint = () => {
    recordQuestion('priority', priorityAnswer);
    recordQuestion('cost', costAnswer);
    recordQuestion('review_help', helpAnswer);
    const answered = [priorityAnswer, costAnswer, helpAnswer].every((value) => value.trim());
    logger.record('bg_answer_checkpoint', { answered, phase: 'pre-result' });
    setCheckpointDone(true);
  };

  const goToNextCase = () => {
    recordQuestion('forecast_vs_actual', forecastAnswer);
    logger.record('bg_answer_checkpoint', {
      answered: !!forecastAnswer.trim(),
      phase: 'post-result',
    });
    startedCases.current.delete(2);
    setCaseIndex(2);
    setRoster(start.roster);
    setRequestHelp(false);
    setSelectedId(start.roster.members[0]?.id);
    setPanel('formation');
    setPlayback(null);
    setCheckpointDone(false);
    setPriorityAnswer('');
    setCostAnswer('');
    setHelpAnswer('');
    setForecastAnswer('');
    setCandidatePreview(null);
  };

  const exportLog = () => {
    if (playComplete && !playEndLogged.current) {
      playEndLogged.current = true;
      recordQuestion('forecast_vs_actual', forecastAnswer);
      logger.record('bg_answer_checkpoint', {
        answered: !!forecastAnswer.trim(),
        phase: 'post-result',
      });
      recordQuestion('play_diff', playDiffAnswer);
      recordQuestion('play_feel', playFeelAnswer);
      logger.record('bg_answer_checkpoint', {
        answered: !!playDiffAnswer.trim() && !!playFeelAnswer.trim(),
        phase: 'play-end',
      });
    }
    const json = logger.exportJson();
    const downloaded = downloadTextFile(
      `theme-bg-${logger.variant}-${logger.sessionId}.json`,
      json,
    );
    setExportNote(downloaded ? 'ログを書き出しました。' : 'ログをファイルに保存できませんでした。');
  };

  const onAssign = (id: string, assignment: LaneAssignment) => {
    const member = roster.members.find((item) => item.id === id);
    if (!member || member.assignment === assignment) return;
    const next = assignMember(roster, id, assignment);
    const updated = next.members.find((item) => item.id === id)!;
    logger.record('bg_assign', {
      memberId: id,
      from: member.assignment,
      to: updated.assignment,
      aiRemoved: member.aiAssigned && !updated.aiAssigned,
    });
    setRoster(next);
  };

  const onToggleAi = (id: string, on: boolean) => {
    const member = roster.members.find((item) => item.id === id);
    if (!member) return;
    const next = setAiAssigned(roster, id, on);
    const updated = next.members.find((item) => item.id === id)!;
    if (updated.aiAssigned === member.aiAssigned) return;
    logger.record('bg_ai_toggle', {
      memberId: id,
      from: member.aiAssigned,
      to: updated.aiAssigned,
    });
    setRoster(next);
  };

  const toggleHelp = () => {
    const next = !requestHelp;
    const budgetAfter = next
      ? prepareOfficeBuildSetup(start, roster, true).forecast.budget
      : initial.forecast.budget;
    logger.record('bg_policy_toggle', {
      selected: next,
      budgetAfter,
    });
    setRequestHelp(next);
  };

  const switchPanel = (next: ThemeBgPanel) => {
    if (next === panel) return;
    logger.record('bg_panel_switch', { from: panel, to: next });
    setPanel(next);
  };

  return (
    <main className={`app ${styles.lab}`}>
      <header className={styles.header}>
        <div>
          <p className={styles.context}>
            テーマBG プレイテスト・条件 {isControl ? 'A' : 'B'} ・ {caseIndex} / 2
          </p>
          <h1>会社の体制を決める</h1>
        </div>
        <a className="btn" href="?">
          通常ゲームへ戻る
        </a>
      </header>

      <p className={styles.policy} data-testid="tbg-policy">
        {policyCopy.line}
      </p>

      <section aria-labelledby="office-build-office">
        <h2 id="office-build-office" ref={officeHeading} tabIndex={-1}>
          {editing ? '準備中のオフィス' : result ? '試走後のオフィス' : '試走中のオフィス'}
        </h2>
        <p className={styles.context}>
          {editing
            ? changed
              ? '変更案で始める場合の盤面です。'
              : '担当とレビュー応援を選んで開始時の盤面を確認できます。'
            : result
              ? 'このスプリントの終了時点です。'
              : '適用したプランでスプリントを進めます。実測は設問のあとで表示します。'}
        </p>
        {sprint && (
          <div className={styles.boardFrame} style={{ aspectRatio: BOARD_RATIO }}>
            <AspectStage ratio={BOARD_RATIO} data-testid="office-build-stage">
              <Board
                tasks={sprint.tasks}
                roster={view.roster}
                sprintTick={view.sprintTick}
                actionInspection={requestHelp ? REVIEW_EFFECT : undefined}
                animationsPaused={editing || sprint.complete}
              />
            </AspectStage>
          </div>
        )}
        <p className={styles.context} data-testid="office-incidents">
          炎上中 {activeIncidents} 件
        </p>

        {isControl ? (
          <div className={styles.tabs}>
            <div className={styles.controls} role="tablist" aria-label="準備画面の切替">
              <button
                type="button"
                className="btn"
                role="tab"
                aria-selected={panel === 'formation'}
                id="tbg-tab-formation"
                onClick={() => switchPanel('formation')}
              >
                編成
              </button>
              <button
                type="button"
                className="btn"
                role="tab"
                aria-selected={panel === 'org'}
                id="tbg-tab-org"
                onClick={() => switchPanel('org')}
              >
                組織・施策
              </button>
            </div>
            {panel === 'formation' ? (
              <section className={styles.panel} aria-labelledby="tbg-tab-formation">
                <h3>編成</h3>
                <FormationGrid
                  state={editing ? setup.setup : { ...view, phase: 'sprint' }}
                  onAssign={onAssign}
                  onToggleAi={onToggleAi}
                  landmark
                />
              </section>
            ) : (
              <section className={styles.panel} aria-labelledby="tbg-tab-org">
                <h3>組織・施策</h3>
                <p className={styles.context}>
                  現行の会社・部門画面と同様に、チーム施策は編成とは別の欄で選びます。
                </p>
                <ReviewHelpControls
                  requestHelp={requestHelp}
                  helpStatus={helpStatus}
                  editing={editing}
                  onToggle={toggleHelp}
                />
              </section>
            )}
          </div>
        ) : (
          <div className={styles.stations}>
            {STATIONS.map(({ lane, title, description }) => {
              const members = roster.members.filter((member) => member.assignment === lane);
              return (
                <section
                  key={lane}
                  className={styles.panel}
                  aria-labelledby={`office-build-${lane}`}
                >
                  <h3 id={`office-build-${lane}`}>{title}</h3>
                  <p className={styles.context}>{description}</p>
                  {members.length ? (
                    <ul className={styles.members}>
                      {members.map((member) => (
                        <li key={member.id}>
                          {editing && !member.onLeave ? (
                            <button
                              type="button"
                              data-testid={`office-member-${member.id}`}
                              className="btn"
                              aria-pressed={member.id === selectedId}
                              aria-label={`${member.name}を選択${member.aiAssigned ? '（AI配布中）' : ''}`}
                              onClick={() => {
                                logger.record('bg_member_select', { memberId: member.id });
                                setSelectedId(member.id);
                                assignmentHeading.current?.focus();
                              }}
                            >
                              {member.name}
                              {member.aiAssigned && <span className="pill">AI配布中</span>}
                            </button>
                          ) : (
                            <span>
                              {member.name}
                              {member.onLeave
                                ? '（休職中）'
                                : member.aiAssigned
                                  ? '（AI配布中）'
                                  : ''}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>配置メンバーなし</p>
                  )}
                  {lane === 'review' && (
                    <ReviewHelpControls
                      requestHelp={requestHelp}
                      helpStatus={helpStatus}
                      editing={editing}
                      onToggle={toggleHelp}
                    />
                  )}
                </section>
              );
            })}
          </div>
        )}
      </section>

      <div className={styles.workspace}>
        {!isControl && editing && selected && (
          <section className={styles.panel} aria-labelledby="office-build-assignment">
            <h2 id="office-build-assignment" ref={assignmentHeading} tabIndex={-1}>
              担当とAI配布
            </h2>
            <p>
              <strong>{selected.name}</strong> ・ {rankLabel(selected.rank)} ・ 実装力{' '}
              {Math.round(selected.stats.implementation)} ・ レビュー力{' '}
              {Math.round(selected.stats.review)} ・ AI習熟 {Math.round(selected.stats.aiMastery)}
            </p>
            <div className={styles.controls} role="group" aria-label={`${selected.name}の配置先`}>
              {STATIONS.map(({ lane, title }) => (
                <button
                  key={lane}
                  type="button"
                  className="btn"
                  aria-pressed={selected.assignment === lane}
                  disabled={selected.onLeave}
                  onClick={() => onAssign(selected.id, lane)}
                >
                  {title}に配置
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn"
              aria-pressed={selected.aiAssigned}
              aria-describedby="office-build-ai-help"
              disabled={!aiAllowed}
              onClick={() => onToggleAi(selected.id, !selected.aiAssigned)}
            >
              AIを配る
            </button>
            <p id="office-build-ai-help" className={styles.context}>
              Coding担当にAIを配ると実装の速度や手戻りのリスクが変わります。Reviewや控えへ移すとAIは外れます。
            </p>
            {!canCode && <p role="status">Codingの担当者がいないため、実装が進みません。</p>}
          </section>
        )}

        <section className={styles.panel} aria-labelledby="office-build-forecast">
          <h2 id="office-build-forecast">
            {editing ? '開始時の変化と見込み' : '試走前のプランと見込み'}
          </h2>
          <p role="status" data-testid="office-build-balances">
            予算 {initial.forecast.budget} → {plan.forecast.budget} ・ Reviewの引き継ぎ{' '}
            {initial.forecast.teamReviewQueue} → {plan.forecast.teamReviewQueue} 件
          </p>
          <Forecast input={initial.forecast} label="初期プランの見込み" />
          {changed && (
            <Forecast
              input={plan.forecast}
              label={editing ? '変更案の見込み' : '適用プランの見込み'}
              onPreview={setCandidatePreview}
            />
          )}
          <p className={styles.context}>出荷と延焼は、複数の乱数条件で試した範囲です。</p>
        </section>
      </div>

      {showQuestions && (
        <section className={styles.panel} aria-labelledby="tbg-checkpoint">
          <h2 id="tbg-checkpoint" ref={focusSection} tabIndex={-1}>
            実測の前に答える
          </h2>
          <p>試走は tick 0 で止まっています。結果を見る前に答えてください。</p>
          <label className={styles.question}>
            {THEME_BG_QUESTIONS.priority.text}
            <textarea
              value={priorityAnswer}
              onChange={(event) => setPriorityAnswer(event.target.value)}
            />
          </label>
          <label className={styles.question}>
            {THEME_BG_QUESTIONS.cost.text}
            <textarea value={costAnswer} onChange={(event) => setCostAnswer(event.target.value)} />
          </label>
          <label className={styles.question}>
            {THEME_BG_QUESTIONS.review_help.text}
            <textarea value={helpAnswer} onChange={(event) => setHelpAnswer(event.target.value)} />
          </label>
          <button type="button" className="btn btn-primary" onClick={recordCheckpoint}>
            回答を記録する
          </button>
        </section>
      )}

      {result && (
        <section className={styles.panel} aria-labelledby="tbg-after-trial">
          <h2 id="tbg-after-trial">試走後の確認</h2>
          <label className={styles.question}>
            {THEME_BG_QUESTIONS.forecast_vs_actual.text}
            <textarea
              value={forecastAnswer}
              onChange={(event) => setForecastAnswer(event.target.value)}
            />
          </label>
        </section>
      )}

      {playComplete && (
        <section className={styles.panel} aria-labelledby="tbg-play-end">
          <h2 id="tbg-play-end">このプレイの振り返り</h2>
          <label className={styles.question}>
            {THEME_BG_QUESTIONS.play_diff.text}
            <textarea
              value={playDiffAnswer}
              onChange={(event) => setPlayDiffAnswer(event.target.value)}
            />
          </label>
          <label className={styles.question}>
            {THEME_BG_QUESTIONS.play_feel.text}
            <input
              inputMode="numeric"
              value={playFeelAnswer}
              onChange={(event) => setPlayFeelAnswer(event.target.value)}
            />
          </label>
        </section>
      )}

      <section className={styles.panel} aria-labelledby="office-build-run">
        {editing ? (
          <h2 id="office-build-run">プランを試す</h2>
        ) : (
          <h2
            key={result ? 'result' : 'playing'}
            ref={focusSection}
            tabIndex={-1}
            id="office-build-run"
          >
            {result ? 'スプリントの実測' : 'スプリントを進める'}
          </h2>
        )}
        {result && (
          <p data-testid="office-build-result">
            出荷 {result.delivered} ・ 延焼 {result.spread} ・ Review待ち最大{' '}
            {result.reviewQueueMax} 件 ・ AI利用 {result.aiAssistedPct}% ・ シニアHP{' '}
            {Math.round(playback?.state.org.seniorHp ?? 0)}
          </p>
        )}
        {!editing && !result && <p role="status">経過 {view.sprintTick} tick</p>}
        <div className={styles.controls}>
          {editing ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canStart || webglStatus !== 'ready'}
                onClick={startSprint}
              >
                プランを適用して試走
              </button>
              <button type="button" className="btn" onClick={resetDraft}>
                変更を取り消す
              </button>
            </>
          ) : result ? (
            caseIndex === 1 ? (
              <button type="button" className="btn btn-primary" onClick={goToNextCase}>
                次の会社づくりへ
              </button>
            ) : (
              <p>2 つの会社づくりが終わりました。ログを書き出してください。</p>
            )
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canFinish || webglStatus !== 'ready'}
              onClick={finishSprint}
            >
              最後まで進める
            </button>
          )}
          <button type="button" className="btn" onClick={exportLog}>
            ログを書き出す
          </button>
        </div>
        {exportNote && <p role="status">{exportNote}</p>}
      </section>
      <WebglStatusOverlay reloadMessage="再読み込みすると試作のプランと結果は初期状態に戻ります。" />
    </main>
  );
}
