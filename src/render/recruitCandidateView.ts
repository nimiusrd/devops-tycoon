import { foldTraitModifiers, getTrait } from '../data/traits';
import type { Member, MemberStats } from '../sim/member';
import { planRecruitment, recruitPhaseKey } from '../sim/run/recruitment';
import type { RunState } from '../sim/run/types';

/** 実装済みの能力・traitを言い換えた例。サンプル固有の性能は持たせない。 */
export interface RecruitWorkSample {
  workType: string;
  example: string;
  fit: string;
  unfit: string;
  placement: string;
}

const STAT_LABEL: Record<keyof MemberStats, string> = {
  implementation: '実装力',
  review: 'レビュー力',
  aiMastery: 'AI習熟',
};

function sample(workType: string, example: string, fit: string, unfit: string): RecruitWorkSample {
  return { workType, example, fit, unfit, placement: `${fit}${unfit}` };
}

export const RECRUIT_WORK_SAMPLES: Record<string, RecruitWorkSample> = {
  'recruit-ai-prodigy': sample(
    'AI下書きから実装する型',
    'AI習熟を活かして下書きから実装を進める。レビュー力は3能力の中で最も低い。',
    '向き: AIを配るコーディング担当。AI職人の手戻り軽減と、ジュニアの星による育成の速さ。',
    '不向き: レビュー専任。レビュー力は実装力より低い。',
  ),
  'recruit-doc': sample(
    '文書を残して確認する型',
    '変更の手順を文書に残し、レビューで内容を確認する。レビュー力が3能力の中で最も高い。',
    '向き: レビュー担当。ドキュメント魔の文書蓄積は配置によらず、在籍中に働く。',
    '不向き: 実装の主力。実装力はレビュー力より低い。',
  ),
  'recruit-mega': sample(
    '大きなPRで実装する型',
    '複数の変更を一つの大きなPRにまとめ、実装力を活かして進める。レビュー力は3能力の中で最も低い。',
    '向き: コーディングの出力を重視する配置。',
    '不向き: レビュー担当。巨大PR製造機は実装を増やす一方、レビュー負荷も増やす。',
  ),
  'recruit-rookie': sample(
    '練習しながら覚える型',
    '実装とレビューを練習しながら、少しずつ仕事を覚える。実装力とレビュー力は同程度で、AI習熟がわずかに高い。',
    '向き: 育成を見込んだ配置。ジュニアの星で経験値は伸びやすい。',
    '不向き: 長時間の無理。燃え尽き気味でスタミナ上限が低い。',
  ),
};

function rankedStats(stats: MemberStats): { key: keyof MemberStats; value: number }[] {
  return (Object.keys(STAT_LABEL) as (keyof MemberStats)[])
    .map((key) => ({ key, value: stats[key] }))
    .sort((left, right) => right.value - left.value || left.key.localeCompare(right.key));
}

function traitCostNotes(member: Pick<Member, 'traits'>): string[] {
  const modifiers = foldTraitModifiers(member.traits);
  const notes: string[] = [];
  if (modifiers.reviewLoadMul < 1) notes.push('レビュー負荷が増える');
  if (modifiers.staminaMaxMul < 1) notes.push('スタミナ上限が低い');
  if (modifiers.staminaDrainMul > 1) notes.push('スタミナ消費が大きい');
  if (modifiers.docPerSprint > 0) notes.push('在籍中に文書を積む');
  if (modifiers.aiReworkAdd < 0) notes.push('AIを配ると手戻りが減る');
  if (modifiers.xpMul > 1) notes.push('経験値が伸びやすい');
  if (modifiers.implMul > 1) notes.push('実装の出力が多い');
  if (modifiers.reviewMul > 1) notes.push('レビュー寄与が大きい');
  return notes;
}

/** 在籍メンバーの現在能力・traitから、比較用の仕事の型を組み立てる。隠れ性能は足さない。 */
export function memberWorkStyleView(
  member: Pick<Member, 'stats' | 'traits' | 'staminaMax'>,
): RecruitWorkSample {
  const ranked = rankedStats(member.stats);
  const strongest = ranked[0];
  const weakest = ranked[ranked.length - 1];
  const uniqueStrongest = ranked.filter((item) => item.value === strongest.value).length === 1;
  const workType = uniqueStrongest
    ? strongest.key === 'review'
      ? 'レビューを軸にする型'
      : strongest.key === 'aiMastery'
        ? 'AI習熟を軸にする型'
        : '実装を軸にする型'
    : '能力が近い型';
  const example = uniqueStrongest
    ? `${STAT_LABEL[strongest.key]}${Math.round(strongest.value)}が3能力の中で最も高い。`
    : `実装力${Math.round(member.stats.implementation)}・レビュー力${Math.round(member.stats.review)}・AI習熟${Math.round(member.stats.aiMastery)}で、突出した能力はない。`;
  const fitLane =
    uniqueStrongest && strongest.key === 'review' ? 'レビュー担当' : 'コーディング担当';
  const traitNames = member.traits
    .map((id) => getTrait(id)?.name)
    .filter((name): name is string => Boolean(name));
  const costs = traitCostNotes(member);
  const fit = `向き: ${fitLane}。${traitNames.length > 0 ? `特性は${traitNames.join('・')}。` : '特性なし。'}`;
  const unfit = `不向き: ${STAT_LABEL[weakest.key]}${Math.round(weakest.value)}が相対的に低い。${
    costs.length > 0 ? `${costs.join('。')}。` : ''
  }スタミナ上限${member.staminaMax}。`;
  return sample(workType, example, fit, unfit);
}

export function recruitCandidateView(
  state: Pick<RunState, 'seed' | 'quarterNumber' | 'sprintIndexInQuarter' | 'roster'>,
) {
  const plan = planRecruitment(
    state.seed,
    recruitPhaseKey(state.quarterNumber, state.sprintIndexInQuarter),
    state.roster,
  );
  const member = plan.roster.members[state.roster.members.length];
  if (!member) return null;
  return { member, sample: RECRUIT_WORK_SAMPLES[plan.archetype.id] };
}
