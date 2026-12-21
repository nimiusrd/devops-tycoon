import { describe, expect, it } from 'vitest';
import { RECRUIT_ARCHETYPES, STARTER_ARCHETYPES } from '../../../src/data/members';
import { getTrait } from '../../../src/data/traits';
import {
  memberWorkStyleView,
  recruitCandidateView,
  RECRUIT_WORK_SAMPLES,
} from '../../../src/render/recruitCandidateView';
import {
  createMember,
  pickRecruitArchetype,
  recruitMember,
  RECRUIT_COST,
  ROSTER_CAP,
  type MemberStats,
} from '../../../src/sim/member';
import { createRng } from '../../../src/sim/rng';
import { RunEngine } from '../../../src/sim/run/engine';

const HIDDEN_PERFORMANCE = /隠れ|秘密の|未知の能力|特別ボーナス|必ず成功|成果を保証/;

function strongestKeys(stats: MemberStats): (keyof MemberStats)[] {
  const max = Math.max(stats.implementation, stats.review, stats.aiMastery);
  return (Object.keys(stats) as (keyof MemberStats)[]).filter((key) => stats[key] === max);
}

function weakestKeys(stats: MemberStats): (keyof MemberStats)[] {
  const min = Math.min(stats.implementation, stats.review, stats.aiMastery);
  return (Object.keys(stats) as (keyof MemberStats)[]).filter((key) => stats[key] === min);
}

function sampleText(sample: (typeof RECRUIT_WORK_SAMPLES)[string]): string {
  return `${sample.workType}${sample.example}${sample.fit}${sample.unfit}${sample.placement}`;
}

function recruiting(seed: string, budget = 100) {
  const engine = new RunEngine({ seed, difficulty: 'easy' });
  engine.startRun();
  const frame = engine.exportPersistState()!;
  frame.phase = 'recruit';
  frame.budget = budget;
  engine.hydratePersistState(frame);
  return engine;
}

describe('採用候補と仕事の例', () => {
  it('4アーキタイプに各1件の例があり、複数seedの実採用とプレビューが完全一致する', () => {
    const seen = new Set<string>();
    for (let index = 0; index < 32; index += 1) {
      const engine = recruiting(`ri209-${index}`);
      const state = engine.snapshot();
      const preview = recruitCandidateView(state)!;
      const rng = createRng(`${state.seed}:recruit-phase:q1:s1`);
      const archetype = pickRecruitArchetype(rng);
      const oldResult = recruitMember(state.roster, archetype, rng);
      seen.add(archetype.id);
      expect(preview.sample).toBe(RECRUIT_WORK_SAMPLES[archetype.id]);
      expect(preview.member.stats).toEqual(archetype.stats);
      expect(preview.member.traits).toEqual(archetype.traits);
      engine.recruitChoose('hire');
      expect(engine.snapshot().roster).toEqual(oldResult);
      expect(engine.snapshot().roster.members.at(-1)).toEqual(preview.member);
      expect(engine.snapshot().budget).toBe(100 - RECRUIT_COST);
    }
    expect([...seen].sort()).toEqual(RECRUIT_ARCHETYPES.map((item) => item.id).sort());
    expect(Object.keys(RECRUIT_WORK_SAMPLES).sort()).toEqual([...seen].sort());
  });

  it('再描画・JSON保存再開でも候補が変わらず、ランの状態とRNGを消費しない', () => {
    const engine = recruiting('ri209-resume');
    const frame = engine.exportCounterfactualFrame();
    const preview = recruitCandidateView(engine.snapshot());
    expect(recruitCandidateView(engine.snapshot())).toEqual(preview);
    expect(engine.exportCounterfactualFrame()).toEqual(frame);
    const resumed = recruiting('different-seed');
    resumed.hydratePersistState(JSON.parse(JSON.stringify(engine.exportPersistState())));
    expect(recruitCandidateView(resumed.snapshot())).toEqual(preview);
    resumed.recruitChoose('hire');
    engine.recruitChoose('hire');
    expect(resumed.snapshot().roster).toEqual(engine.snapshot().roster);
  });

  it('四半期・スプリントと既存名の重複を含め、実際の採用経路と一致する', () => {
    const engine = recruiting('ri209-duplicate');
    const frame = engine.exportPersistState()!;
    frame.quarterNumber = 3;
    frame.sprintIndexInQuarter = 2;
    const rng = createRng(`${frame.seed}:recruit-phase:q3:s3`);
    const expected = recruitMember(frame.roster, pickRecruitArchetype(rng), rng).members.at(-1)!;
    frame.roster.members[0].name = expected.name;
    engine.hydratePersistState(frame);
    const preview = recruitCandidateView(engine.snapshot())!;
    expect(preview.member.name).not.toBe(expected.name);
    engine.recruitChoose('hire');
    expect(engine.snapshot().roster.members.at(-1)).toEqual(preview.member);
  });

  it('予算ちょうどでも同じ候補を採用してから敗北し、満員では候補を捏造しない', () => {
    const engine = recruiting('ri209-exact', RECRUIT_COST);
    const preview = recruitCandidateView(engine.snapshot())!;
    engine.recruitChoose('hire');
    expect(engine.snapshot().status).toBe('lost');
    expect(engine.snapshot().roster.members.at(-1)).toEqual(preview.member);
    const state = recruiting('ri209-full').snapshot();
    state.roster.members = Array.from({ length: ROSTER_CAP }, () => state.roster.members[0]);
    expect(recruitCandidateView(state)).toBeNull();
  });

  it('全アーキタイプの仕事例が能力とtraitに沿い、隠れ性能を示唆しない', () => {
    expect(Object.keys(RECRUIT_WORK_SAMPLES).sort()).toEqual(
      RECRUIT_ARCHETYPES.map((item) => item.id).sort(),
    );
    for (const archetype of RECRUIT_ARCHETYPES) {
      const work = RECRUIT_WORK_SAMPLES[archetype.id];
      const text = sampleText(work);
      expect(work.workType.length).toBeGreaterThan(0);
      expect(work.example.length).toBeGreaterThan(0);
      expect(work.fit.startsWith('向き:')).toBe(true);
      expect(work.unfit.startsWith('不向き:')).toBe(true);
      expect(text).not.toMatch(HIDDEN_PERFORMANCE);
      for (const traitId of archetype.traits) {
        expect(text).toContain(getTrait(traitId)!.name);
      }
      if (archetype.preferred === 'review') {
        expect(work.fit).toContain('レビュー');
      } else {
        expect(work.fit).toMatch(/コーディング|育成/);
      }
    }

    const prodigy = RECRUIT_ARCHETYPES.find((item) => item.id === 'recruit-ai-prodigy')!;
    expect(strongestKeys(prodigy.stats)).toEqual(['aiMastery']);
    expect(weakestKeys(prodigy.stats)).toEqual(['review']);
    expect(sampleText(RECRUIT_WORK_SAMPLES[prodigy.id])).toMatch(/AI習熟/);
    expect(sampleText(RECRUIT_WORK_SAMPLES[prodigy.id])).toMatch(/レビュー力は3能力の中で最も低い/);
    expect(sampleText(RECRUIT_WORK_SAMPLES[prodigy.id])).not.toMatch(/レビューが(得意|速い|高い)/);

    const doc = RECRUIT_ARCHETYPES.find((item) => item.id === 'recruit-doc')!;
    expect(strongestKeys(doc.stats)).toEqual(['review']);
    expect(sampleText(RECRUIT_WORK_SAMPLES[doc.id])).toMatch(/文書/);
    expect(sampleText(RECRUIT_WORK_SAMPLES[doc.id])).toMatch(/レビュー力が3能力の中で最も高い/);

    const mega = RECRUIT_ARCHETYPES.find((item) => item.id === 'recruit-mega')!;
    expect(strongestKeys(mega.stats)).toEqual(['implementation']);
    expect(weakestKeys(mega.stats)).toEqual(['review']);
    expect(sampleText(RECRUIT_WORK_SAMPLES[mega.id])).toMatch(/大きなPR/);
    expect(sampleText(RECRUIT_WORK_SAMPLES[mega.id])).toMatch(/レビュー負荷/);

    const rookie = RECRUIT_ARCHETYPES.find((item) => item.id === 'recruit-rookie')!;
    expect(rookie.stats.implementation).toBe(rookie.stats.review);
    expect(sampleText(RECRUIT_WORK_SAMPLES[rookie.id])).toMatch(/スタミナ上限が低い/);
    expect(sampleText(RECRUIT_WORK_SAMPLES[rookie.id])).not.toMatch(/実装力が3能力の中で最も高い/);
  });

  it('在籍メンバーの仕事の型は現在の能力とtraitだけを言い換える', () => {
    for (const archetype of [...STARTER_ARCHETYPES, ...RECRUIT_ARCHETYPES]) {
      const member = createMember(archetype, '比較', 'cmp');
      const style = memberWorkStyleView(member);
      const text = sampleText(style);
      expect(text).not.toMatch(HIDDEN_PERFORMANCE);
      expect(style.fit.startsWith('向き:')).toBe(true);
      expect(style.unfit.startsWith('不向き:')).toBe(true);
      expect(style.note).toBe(`スタミナ上限${member.staminaMax}。`);
      expect(style.unfit).not.toContain(`スタミナ上限${member.staminaMax}`);
      expect(style.unfit).not.toMatch(/手戻りが減る|経験値が伸びやすい|文書を積む/);
      const strongest = strongestKeys(member.stats);
      if (strongest.length === 1) {
        const label =
          strongest[0] === 'implementation'
            ? '実装力'
            : strongest[0] === 'review'
              ? 'レビュー力'
              : 'AI習熟';
        expect(style.example).toContain(
          `${label}${member.stats[strongest[0]]}が3能力の中で最も高い`,
        );
      }
      for (const traitId of member.traits) {
        expect(style.fit).toContain(getTrait(traitId)!.name);
      }
    }
  });

  it('能力が同値の在籍メンバーでは相対的な高低を作らない', () => {
    const member = createMember(STARTER_ARCHETYPES[0], '同値', 'eq');
    member.stats = { implementation: 44, review: 44, aiMastery: 44 };
    const style = memberWorkStyleView(member);
    expect(style.workType).toBe('能力が近い型');
    expect(style.example).toContain('3能力とも同程度');
    expect(style.example).not.toContain('突出した能力はない');
    expect(style.fit).toContain('配置は能力値だけでは決めない');
    expect(style.unfit).toBe('不向き: 能力値だけでは特定の配置を外す根拠がない。');
    expect(style.unfit).not.toContain('相対的に低い');
    expect(style.note).toBe(`スタミナ上限${member.staminaMax}。`);

    member.stats = { implementation: 50, review: 40, aiMastery: 40 };
    const tiedLow = memberWorkStyleView(member);
    expect(tiedLow.example).toContain('実装力50が3能力の中で最も高い');
    expect(tiedLow.unfit).toMatch(/レビュー力40とAI習熟40|AI習熟40とレビュー力40/);
    expect(tiedLow.unfit).toContain('同程度に低い');
    expect(tiedLow.unfit).not.toContain('相対的に低い');
  });
});
