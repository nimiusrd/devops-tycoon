import { describe, expect, it } from 'vitest';
import { createMember } from '../../sim/member';
import { RECRUIT_ARCHETYPES } from '../../data/members';
import { RunEngine, setThemeQRentMode } from '../../sim/run/engine';

describe('themeQ rental prototype', () => {
  it('always-rent は RNG を使わず仮想 recruit-doc を review へ足し、no-rent では足さない', () => {
    const arch = RECRUIT_ARCHETYPES.find((item) => item.id === 'recruit-doc');
    expect(arch).toBeTruthy();
    const preview = createMember(arch!, 'レンタルDoc', 'theme-q-rent');
    expect(preview.assignment).toBe('review');

    setThemeQRentMode('off');
    const control = new RunEngine({ seed: 'rd-tq-b-1', difficulty: 'easy' });
    control.startRun();
    control.beginSetupSprint();
    expect(control.themeQInspect().rentalPresent).toBe(false);
    expect(control.snapshot().roster.members.some((member) => member.id === 'theme-q-rent')).toBe(
      false,
    );

    setThemeQRentMode('always');
    const rented = new RunEngine({ seed: 'rd-tq-b-1', difficulty: 'easy' });
    rented.startRun();
    rented.beginSetupSprint();
    const inspect = rented.themeQInspect();
    const rental = rented.snapshot().roster.members.find((member) => member.id === 'theme-q-rent');
    expect(inspect.rngConsumedByRental).toBe(false);
    expect(inspect.rentalCount).toBe(1);
    expect(rental?.assignment).toBe('review');
    expect(rented.snapshot().budget).toBe(control.snapshot().budget - 10);
    expect(rented.snapshot().roster.nextId).toBe(control.snapshot().roster.nextId);
    setThemeQRentMode('off');
  });

  it('createMember 自体は RNG を要求しない', () => {
    const arch = RECRUIT_ARCHETYPES.find((item) => item.id === 'recruit-doc')!;
    const member = createMember(arch, 'レンタルDoc', 'theme-q-rent');
    expect(member.name).toBe('レンタルDoc');
    expect(member.id).toBe('theme-q-rent');
    expect(member.assignment).toBe('review');
  });
});
