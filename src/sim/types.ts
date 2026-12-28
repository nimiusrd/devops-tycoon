/**
 * シミュレーションのドメイン型（SPEC 第4.1〜4.2 / 第5章）。
 *
 * 工程モデル（Task / Lane / OrgState）とスプリント状態・リザルトを定義する。
 * すべて描画非依存の純データで、seed付き決定論で更新される（第22.3）。
 */
import type { ActionId as CanonicalActionId } from '../data/actionIds';

/** 難易度・シナリオの識別子（SPEC 第16章）。 */
export type ScenarioId = string;

/** タスクが流れる工程（SPEC 第4.1: Backlog▸Coding▸Review▸Rework▸Done）。 */
export type Lane = 'backlog' | 'coding' | 'review' | 'rework' | 'done';

/** タスクの規模（SPEC 第4.1 の 小/中/大）。 */
export type TaskKind = 'routine' | 'normal' | 'complex';

/** 介入アクションの識別子（SPEC 第6.1 の表）。 */
export type ActionId = CanonicalActionId;

/** カードのレアリティ（SPEC 第7.1）。 */
export type CardRarity = 'common' | 'rare' | 'legendary';

/**
 * ドラッグ等でプレイヤーが指定する介入ターゲット（RI-30 / SPEC 第6.1）。
 * `assignTask` / `splitPr` で使用。省略時は従来の自動選択。
 */
export interface ActionTarget {
  /** 対象タスク ID。 */
  taskId: number;
  /**
   * assignTask の差配先レーン。
   * 省略時はタスクの現レーン上で加速のみ。
   */
  lane?: Extract<Lane, 'backlog' | 'coding' | 'review'>;
  /**
   * assignTask の担当スタイル。
   * `senior` = 人間実装（aiAssisted=false）、`ai` = AI 利用（aiAssisted=true）。
   */
  assignee?: 'ai' | 'senior';
}

/**
 * スプリント局所の手札山（RI-30 / SPEC 第7.1）。
 * ラン永続の `deck` はコレクション＋強化対象。ここは毎スプリントの配布・発動用。
 */
export interface SprintCardPiles {
  /** まだ引いていない山札（`deck` インデックス。先頭が次に引く）。 */
  drawOrder: number[];
  /** 今スプリントの手札（`deck` インデックス）。 */
  hand: number[];
  /** 発動済み / 手札交換で捨てたカード。 */
  discard: number[];
  /** このスプリントで発動し `cardEffects` に入ったもの。 */
  played: number[];
}

/** 手札からのカード発動結果（RI-30）。 */
export interface CardPlayOutcome {
  ok: boolean;
  reason?: 'no-focus' | 'no-card' | 'complete' | 'invalid' | 'paused';
  /** 成功時に消費した集中力。 */
  focusCost?: number;
  /** 発動したデッキ位置。 */
  deckIndex?: number;
}

/** 手札1枚を山札先頭と交換した結果（RI-186）。 */
export interface CardExchangeOutcome {
  ok: boolean;
  reason?: 'no-focus' | 'no-card' | 'no-draw' | 'limit' | 'complete' | 'invalid' | 'paused';
  /** 成功時に消費した集中力。 */
  focusCost?: number;
  /** 捨てたカードのデッキ位置。 */
  deckIndex?: number;
  /** 引いたカードのデッキ位置。 */
  drawnDeckIndex?: number;
}

/**
 * カード効果（SPEC 第7.2）。工程モデルに掛かる係数の集合。
 * `*Mul` は乗算（1 で無効果）、`*Add` は加算（0 で無効果）。
 * スプリント中に発動したカードとレリック等パッシブを畳み込んだ結果を
 * 確率モデルが読む（描画・状態は知らない。第22.2）。
 */
export interface CardEffects {
  /** Coding 速度倍率（高いほど速い）。 */
  codingSpeedMul: number;
  /** 定型タスクの追加 Coding 速度倍率。 */
  routineSpeedMul: number;
  /** Review スループット倍率。 */
  reviewEfficiencyMul: number;
  /** レビュー容量倍率（シニア採用など。reviewEfficiency と別軸）。 */
  reviewCapacityMul: number;
  /**
   * シニア体力消費倍率（レビュー処理・自動鎮火。1 で無効果）。
   * 難易度の globalEffects で easy/normal の消耗を抑える（RI-73 / F-7）。
   */
  seniorHpCostMul: number;
  /**
   * レビュー 1 件あたりのシニア体力消費倍率（1 で無効果）。
   * レビュアー人数で薄め、採用を「燃えにくさ」へ寄せる（RI-73 / F-1）。
   * 自動鎮火には掛けない。
   */
  reviewHpCostMul: number;
  /** Rework 率への加算（負で減少）。 */
  reworkRateAdd: number;
  /** Incident 率への乗算（1 で無効果）。 */
  incidentRateMul: number;
  /** スプリント開始時に加える AI Literacy。 */
  aiLiteracyAdd: number;
  /** スプリント開始時に加える AI依存度。 */
  aiDependencyAdd: number;
  /** スプリント開始時に加える品質。 */
  qualityAdd: number;
  /** スプリント開始時に加えるテストカバレッジ。 */
  testCoverageAdd: number;
  /**
   * スプリント開始時に加えるセキュリティ水準（RI-87）。
   * 検証投資で上げ、速度偏重で下げる。
   */
  securityAdd: number;
  /**
   * インフラ／モデル利用コスト倍率（1 で無効果、低いほど安い。RI-88）。
   * AI依存度×単価に掛かり、予算の継続圧迫を抑える。
   */
  infraCostMul: number;
}

/**
 * データ駆動のカード定義（SPEC 第7.2）。`src/data/cards` に宣言的に置き、
 * バランス調整をコード変更なしで行えるようにする（architecture §4.3）。
 */
export interface CardDef {
  id: string;
  name: string;
  rarity: CardRarity;
  /** ショップで支払う予算コスト。 */
  cost: number;
  /** スプリント中に発動する際の集中力コスト（レベル1）。 */
  focusCost: number;
  /** 表示用の効果説明（行単位）。 */
  description: string[];
  /** レベル 1 の効果（IDENTITY からの差分。指定キーのみ上書き）。 */
  base: Partial<CardEffects>;
}

/** デッキ内のカード 1 枚の実体（定義 + 強化レベル）。 */
export interface CardInstance {
  defId: string;
  /** 強化レベル（1 起点。強化で効果増・コスト減）。 */
  level: number;
  /**
   * 加算系 baseline を既に反映した強化レベル（RI-30 / レガシー）。
   * チーム別マップが無い旧セーブ向け。新規適用は `baselineAppliedByTeam` を正とする。
   */
  baselineAppliedLevel?: number;
  /**
   * チームごとの加算系 baseline 適用レベル（RI-64）。
   * 独立チームへ同じカードを持ち込んだとき、チーム別に恒久加算する。
   */
  baselineAppliedByTeam?: Record<string, number>;
}

/** 時限モディファイアの種別（介入アクション由来の効果と運用安定）。 */
export type InterventionModifierKind = 'andon' | 'overtime' | 'stability' | 'throttle';

/** 介入アクション成功時の効果ペイロード（RI-49）。UI 演出・ログはこれを読む。 */
export interface InterventionEffect {
  actionId: ActionId;
  /** 影響を受けたタスク ID 一覧。 */
  affectedTaskIds?: number[];
  /** Review で捌いた件数。 */
  reviewedCount?: number;
  /** 鎮火したタスク ID。 */
  containedTaskId?: number;
  /**
   * 余裕のある先消しでコンボを切ったとき true（RI-73 / F-1）。
   * ティッカーの介入行を成功トーンにしないための印。
   */
  brokeCombo?: boolean;
  /** 消費したシニアHP（追加コスト分）。 */
  hpCost?: number;
  /** 消費した士気。 */
  moraleCost?: number;
  /** 獲得した AI Literacy。 */
  literacyGain?: number;
  /** 消費した集中力（⚡）。 */
  focusCost: number;
  /** 連携ゲージ増加量（0..1）。 */
  gaugeGain: number;
  /** 連携ゲージ満タンによる集中力還元。 */
  focusRefund?: number;
  /** 時限モディファイア（アンドン / 残業 / スロットル）。 */
  modifier?: { kind: InterventionModifierKind; untilTick: number };
}

/** 介入アクション発動の結果（SPEC 第6.1）。 */
export interface InterventionOutcome {
  ok: boolean;
  /** 失敗理由（集中力不足 / クールダウン中 / 対象なし / 完了済み / 一時停止中）。 */
  reason?: 'no-focus' | 'cooldown' | 'no-target' | 'complete' | 'paused';
  /** 成功時のみ。各アクションの適用内容。 */
  effect?: InterventionEffect;
}

/** コンボ途切れの理由。 */
export type ComboBreakReason = 'rework' | 'auto-contain' | 'spread' | 'light-firefight';

/** 点火の原因（RI-34′。「なぜ燃えたか」区別用）。 */
export type IgniteSource = 'review' | 'spread';

/**
 * スプリント中に記録する構造化イベント（RI-52）。
 * seed 決定論の範囲で append のみ。演出・文言は描画層が読む。
 */
export type SprintEvent =
  | {
      tick: number;
      kind: 'intervention';
      effect: InterventionEffect;
      /** 発動直後のコンボ（鎮火継続表示用）。 */
      combo: number;
    }
  | {
      tick: number;
      kind: 'combo-break';
      reason: ComboBreakReason;
      taskId?: number;
    }
  | {
      tick: number;
      kind: 'ignite';
      taskId: number;
      /** Review 落ちか延焼連鎖か（RI-34′）。 */
      source: IgniteSource;
    }
  | {
      tick: number;
      kind: 'auto-contain';
      taskId: number;
      hpCost: number;
    }
  | {
      tick: number;
      kind: 'spread';
      taskId: number;
      /** 燃え移った先のタスク ID（無い場合あり）。 */
      spreadToTaskId?: number;
      /**
       * この延焼で実際に増えた技術的負債。
       * 旧リプレイでは欠けることがある。
       */
      debtGain?: number;
      /**
       * この延焼で実際に失った士気（clamp 後の減少量）。
       * 旧リプレイでは欠けることがある。
       */
      moraleCost?: number;
    }
  | {
      tick: number;
      kind: 'contain';
      taskId: number;
      /** 鎮火後も維持されたコンボ（先消しで切断した場合は 0）。 */
      combo: number;
      /**
       * 余裕のある先消しでコンボを切ったか（RI-73）。
       * true のときは「コンボ継続」ではなく不利な即応として扱う。
       */
      brokeCombo?: boolean;
    };

/** 炎上因果ログ用イベント（RI-34′。ring buffer とは独立して全件保持）。 */
export type FireSprintEvent = Extract<
  SprintEvent,
  { kind: 'ignite' | 'contain' | 'auto-contain' | 'spread' }
>;

/** スプリント中に有効な時限モディファイア（介入アクションが設定する）。 */
export interface SprintModifiers {
  /** この tick 未満の間、Backlog からの流入を止める（アンドン）。 */
  andonUntilTick: number;
  /** この tick 未満の間、スループットをブーストする（残業号令）。 */
  overtimeUntilTick: number;
  /** この tick 未満の間、AI 流入を絞る（AIスロットル）。 */
  throttleUntilTick: number;
  /**
   * この tick 未満の間、介入で整えた工程を維持する。
   * 安全側の介入を打つと Review の手戻りを抑え、無介入との差を
   * 平均出荷ではなく下振れの出やすさとして表す（RI-84 / F-5）。
   */
  stabilityUntilTick: number;
}

/**
 * 工程上を流れる 1 タスク（PR）。
 * 種類ごとの見た目（光る/赤/金/黒/炎上）は `aiAssisted` などのフラグから
 * 純関数で導出する（描画は状態を読むだけ。第22.2）。
 */
export interface Task {
  id: number;
  /** 規模（小/中/大）。見た目のサイズに対応。 */
  kind: TaskKind;
  /** 高価値タスク（金色）。 */
  highValue: boolean;
  /** AI を使って実装されたか（光る）。 */
  aiAssisted: boolean;
  /** 現在の工程。 */
  lane: Lane;
  /** 現工程内の進捗 0..1。 */
  progress: number;
  /** これまでに手戻りした回数。 */
  reworkAttempts: number;
  /** 一度でも手戻りを経験したか。 */
  wasReworked: boolean;
  /** 障害化して鎮火/対応中か（炎上エフェクト）。 */
  incident: boolean;
  /**
   * 炎上タイマーの残り tick（第6.3）。点火時に設定され、0 になる前に
   * 緊急対応で鎮火しないと自動鎮火（シニアHP大量消費）か延焼へ至る。
   * 燃えていないタスクでは undefined。
   */
  burnTicksLeft?: number;
  /** 技術的負債化したか（黒）。 */
  debt: boolean;
  /** PR分割/タスク差配で「捌きやすく」された印（手戻り率を下げる。第6.1）。 */
  split?: boolean;
}

/**
 * 組織の状態（SPEC 第5章のリソース / 第4.2 のステータス）。
 * 数値は基本的に 0..100。`techDebt` と `deliveryScore` は累積カウント。
 */
export interface OrgState {
  /** AI 導入フラグ（本作のコア因果のスイッチ。第2章）。 */
  aiEnabled: boolean;
  /** AI前提度 0..100（工程がどれだけ AI 利用を前提にしているか）。 */
  aiDependency: number;
  /** AI を適切に使う能力 0..100。 */
  aiLiteracy: number;
  /** 自動テストによる安全性 0..100。 */
  testCoverage: number;
  /** ドキュメント量 0..100。 */
  documentation: number;
  /** 品質水準 0..100。 */
  quality: number;
  /**
   * セキュリティ水準 0..100（RI-87）。
   * 低いほど事故の規模と顧客信頼の下振れが大きくなる。
   */
  securityLevel: number;
  /** 士気 0..100。 */
  morale: number;
  /** シニアのレビュー余力 0..100。 */
  seniorHp: number;
  /** 技術的負債（累積）。 */
  techDebt: number;
  /** 出荷ポイント（累積）。 */
  deliveryScore: number;
}

/** スプリントの構成（タスク数・並列開発数・安全上限）。 */
export interface SprintConfig {
  /** スプリントに投入するタスク総数。 */
  taskCount: number;
  /** 同時に Coding できる開発者数（WIP 上限）。 */
  codingSlots: number;
  /**
   * 無限ループ防止の最大 tick。
   * 超過時は未完了タスクを出荷せず打ち切る（Done へは移さず、完了数も計上しない）。
   */
  maxTicks: number;
  /**
   * スプリント完了に必要な最小 tick（RI-75）。
   * Backlog が先に枯れても、この tick 未満では完了せず §3.1 絶対下限を守る。
   */
  minCompleteTick?: number;
  /** マネジメント集中力の上限（毎スプリント満タンへ回復。第6.2）。 */
  focusMax: number;
  /**
   * AI 割当タスク 1 件あたりの依存度上昇（未指定時は `AI_DEP_PER_TASK`）。
   * 難易度プリセットと開始シナリオから RunEngine が注入する（RI-74 / #387）。
   */
  aiDependencyPerTask?: number;
}

/** スプリント進行中に積み上がる集計値（リザルトの素）。 */
export interface SprintMetrics {
  /** 出荷ポイント。 */
  delivered: number;
  /** Done になったタスク数。 */
  doneCount: number;
  /** 手戻り発生回数（延べ）。 */
  reworkCount: number;
  /** 障害（Incident）発生回数。 */
  incidentCount: number;
  /** 鎮火できた障害数。 */
  contained: number;
  /** 自動鎮火回数（RI-54。ring buffer 非依存の累計）。 */
  autoContainCount: number;
  /** 延焼した障害数。 */
  spread: number;
  /**
   * 延焼発生時点のセキュリティ脆弱度を積んだ顧客信頼 raw（RI-87）。
   * 終了時の水準で再評価せず、発生時のコストと揃える。
   */
  securityTrustSpreadRaw?: number;
  /** 最初の延焼時点の脆弱度（事故項に使う。RI-87）。 */
  securityTrustIncidentFragility?: number;
  /** AI 利用で Done に至ったタスク数。 */
  aiAssistedCompleted: number;
  /** Done に至ったタスク数（aiAssistedPct の母数）。 */
  completedCount: number;
  /** Review 待ち行列の最大長（渋滞の指標）。 */
  reviewQueueMax: number;
  /** 現在のクリーン出荷の連続数。 */
  combo: number;
  /** スプリント中の最大コンボ。 */
  maxCombo: number;
  /** スプリント開始時のシニア体力。 */
  seniorHpStart: number;
  /** 発動した介入アクションの回数（第6章）。 */
  interventionsUsed: number;
  /** 消費した集中力の累計。 */
  focusSpent: number;
  /** 手札交換した回数。旧保存データでは省略。 */
  handExchanges?: number;
  /** アクション種別ごとの発動回数（リザルトの介入内訳・称号判定用。第4.6）。 */
  actionCounts: Partial<Record<ActionId, number>>;
  /**
   * 実際に運用安定を付与した介入回数（評価加点用。RI-73 / RI-80）。
   * `actionCounts` は条件未成立の firefight/andon も含むため、加点母数とは分ける。
   */
  stabilizingGrants: number;
  /**
   * タスク差配の偏り（RI-30）。理想差配以外が続くと士気コストが増える。
   */
  assignmentSkew?: {
    /** 連続ミスマッチ回数。 */
    mismatchStreak: number;
  };
  /**
   * maxTicks 打ち切りで未完了タスクを畳んだか（RI-75）。
   * ボス突破判定では出荷条件を満たしていても失敗扱いにする。
   */
  timedOut?: boolean;
}

/** スプリント全体の状態。 */
export interface SprintState {
  config: SprintConfig;
  /** 進行中の全タスク（Done を含む）。 */
  tasks: Task[];
  metrics: SprintMetrics;
  /** Review の小数スループットを溜めるアキュムレータ。 */
  reviewAccumulator: number;
  /** 次に採番するタスク ID。 */
  nextTaskId: number;
  /** スプリントが完了したか（盤面が捌け切る or 上限到達）。 */
  complete: boolean;
  /** マネジメント集中力の現在値（スプリント中は自然回復しない。第6.2）。 */
  focus: number;
  /** アクションごとの残りクールダウン tick（0 で Ready。第6.1）。 */
  cooldowns: Partial<Record<ActionId, number>>;
  /** 介入アクションが設定する時限モディファイア。 */
  modifiers: SprintModifiers;
  /** 連携ゲージ 0..1（適切な介入で溜まり、満タンで集中力が回復。第6.2）。 */
  comboGauge: number;
  /**
   * パッシブ（レリック等）＋発動済みカードを畳み込んだ係数
   * （このスプリント中の確率モデルに掛かる。RI-30）。
   */
  cardEffects: CardEffects;
  /**
   * R&D テーマAA: 当四半期のオンコール外注が有効なら true。
   * 既定経路では未設定のままにし、Incident 自動鎮火の HP 消耗を変えない。
   */
  themeAAOncallActive?: boolean;
  /** 手札山（スプリント開始時にデッキから配布。RI-30 / SPEC 第7.1）。 */
  cardPiles: SprintCardPiles;
  /**
   * このスプリントの実 AI 採用率（0..1）。コーディング流入時に各タスクが AI を
   * 使う確率。編成（AIを配ったコーダーの割合）で決まり、誰も配らなければ 0 になる。
   */
  aiAdoption: number;
  /**
   * AI を配った稼働コーダーの平均 AI 習熟（正規化）。
   * Rework のワークフロー成熟度へ渡し、編成の reworkRateAdd には載せない。
   */
  aiMasteryNorm: number;
  /**
   * スプリント内イベントログ（RI-52）。上限付き ring buffer（ティッカー表示用）。
   * 点火・鎮火・延焼・コンボ途切れなど直近 N 件を保持する。
   */
  events: SprintEvent[];
  /**
   * 介入イベントの全履歴（RI-53）。リザルトのタイムラインマーカー用。
   * `events` の ring buffer とは独立し、件数制限で落とさない。
   */
  interventionEvents: Array<Extract<SprintEvent, { kind: 'intervention' }>>;
  /**
   * 炎上関連イベントの全履歴（RI-34′）。リザルトの「なぜ燃えたか」解説用。
   * `events` の ring buffer とは独立し、件数制限で落とさない。
   */
  fireEvents: FireSprintEvent[];
  /**
   * tick ごとの時系列サンプル（RI-53）。Review 待ち・燃焼数・コンボ・シニアHP。
   * 介入マーカーは `interventionEvents` から抽出する。
   */
  timeline: TimelineSample[];
}

/** スプリント時系列の 1 サンプル（RI-53）。 */
export interface TimelineSample {
  tick: number;
  /** Review 待ち行列長。 */
  reviewQueue: number;
  /** 燃焼中（炎上）タスク数。 */
  burningCount: number;
  /** 現在コンボ。 */
  combo: number;
  /** シニアHP。 */
  seniorHp: number;
}

/** 同じ開始条件から無介入で再実行した推定値（RI-55）。 */
export interface SprintBaselineResult {
  delivered: number;
  spread: number;
  maxCombo: number;
}

/** 評価に使った危機ペナルティ内訳（記録時の係数）。 */
export interface SprintGradePenalties {
  rework: number;
  incident: number;
  spread: number;
  hp: number;
  total: number;
}

/** スプリントリザルト（SPEC 第4.6）。 */
export interface SprintResult {
  done: number;
  delivered: number;
  maxCombo: number;
  /** AI 利用率 0..100。 */
  aiAssistedPct: number;
  reviewQueueMax: number;
  rework: number;
  incidents: number;
  contained: number;
  spread: number;
  /** シニア体力の増減（end - start。多くは負）。 */
  seniorHpDelta: number;
  /** アクション種別ごとの発動回数（介入内訳の表示用。第4.6）。 */
  actionCounts: Partial<Record<ActionId, number>>;
  /** 手札交換した回数。旧保存・リプレイでは省略。 */
  handExchanges?: number;
  /** 評価（S/A/B/C/D）。 */
  grade: string;
  /**
   * 最終健全比（危機ペナルティ後 + 安定介入ボーナス）。
   * 旧セーブは省略。省略時は内訳を再構成せず、保存済み等級だけを出す。
   */
  gradeRatio?: number;
  /** 安定介入ボーナス（0..cap）。旧セーブは省略。 */
  stabilizingBonus?: number;
  /** 実際に運用安定を付与した介入回数。旧セーブは省略。 */
  stabilizingGrants?: number;
  /**
   * 評価に使った危機ペナルティ内訳（記録時の係数）。
   * 旧セーブは省略。省略時は減点行を出さない。
   */
  gradePenalties?: SprintGradePenalties;
  /**
   * 評価に使った丸め前のシニアHP損失（start − end）。
   * `seniorHpDelta` は表示用の整数丸め。旧セーブは省略。
   */
  seniorHpLoss?: number;
  /** 称号（SPEC 第4.6 の例から導出）。 */
  title: string;
  /** 診断コメント。 */
  diagnosis: string;
  /** tick 時系列（RI-53。リザルトのスパークライン用）。 */
  timeline: TimelineSample[];
  /** 介入イベント全件（RI-53。タイムラインマーカー用。ring buffer 非適用）。 */
  events: SprintEvent[];
  /** 炎上関連イベント全件（RI-34′。「なぜ燃えたか」解説用。ring buffer 非適用）。 */
  fireEvents: FireSprintEvent[];
  /** スプリント終了時の集中力残量（RI-54）。 */
  focusRemaining: number;
  /** マネジメント集中力の上限（RI-54）。 */
  focusMax: number;
  /** 自動鎮火回数（RI-54。緊急対応を打てなかった炎上の受動対応）。 */
  autoContainCount: number;
  /**
   * maxTicks 打ち切りで未完了を畳んだか（RI-75）。
   * 省略時は false。ボス突破判定で失敗扱いにする。
   */
  timedOut?: boolean;
  /** 同一 seed・同一開始条件から無介入で再実行した推定値（RI-55）。 */
  baseline?: SprintBaselineResult;
}

/** シミュレーション全体の状態。 */
export interface SimState {
  /** 解決済みの seed 文字列。 */
  seed: string;
  /** 適用中のシナリオ。 */
  scenario: ScenarioId;
  /** 経過した固定ステップ数。 */
  tick: number;
  /** 経過シミュレーション時間（ms）。 */
  elapsedMs: number;
  /** 直近に消費した乱数（決定論の可視化・検証用）。 */
  lastRandom: number;
  /** AI 導入フラグ（UI から参照）。 */
  aiEnabled: boolean;
  /** 組織状態。 */
  org: OrgState;
  /** スプリント状態。 */
  sprint: SprintState;
  /** 何スプリント目か（0 起点。ドラフトで周回が進む。第7章）。 */
  sprintIndex: number;
  /** 所持カード（デッキ）。スプリント開始時に効果が掛かる。 */
  deck: CardInstance[];
  /** スプリント完了時に提示するドラフト候補（カード定義 ID×3）。未完了は null。 */
  draft: string[] | null;
}
