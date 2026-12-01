import { findConflicts, type PlanForConflicts, selectEventsForPrompt } from '../schedule';

const at = (hours: number, minutes = 0) => new Date(2026, 11, 1, hours, minutes).getTime();
const now = at(9);

const plan = (overrides: Partial<PlanForConflicts> & Pick<PlanForConflicts, 'id'>): PlanForConflicts => ({
  title: 'Planning session',
  kind: 'work',
  status: 'planned',
  startAt: at(13),
  endAt: at(14),
  allDay: false,
  involvesMe: true,
  entityIds: [],
  ...overrides,
});

describe('findConflicts', () => {
  // The motivating case: two meetings with Acme schedule work at 1:00 pm and 1:05 pm tomorrow.
  const migration = plan({ id: 'a', title: 'Start migration', startAt: at(13), endAt: at(14), entityIds: ['acme'] });
  const demo = plan({ id: 'b', title: 'Demo for Acme', startAt: at(13, 5), endAt: at(14, 5), entityIds: ['acme'] });

  it('finds the 1:00 pm vs 1:05 pm clash across two meetings', () => {
    expect(findConflicts([demo], [migration], now)).toEqual([
      { kind: 'clash', firstId: 'a', secondId: 'b', sharedEntityIds: ['acme'] },
    ]);
  });

  it('flags near-simultaneous plans with similar titles as a likely duplicate', () => {
    const again = plan({ id: 'c', title: 'Start the migration', startAt: at(13, 15), endAt: at(14), entityIds: ['acme'] });
    expect(findConflicts([again], [migration], now)).toEqual([
      { kind: 'duplicate', firstId: 'a', secondId: 'c', sharedEntityIds: ['acme'] },
    ]);
  });

  it('ignores plans that only touch, or that involve different people and not me', () => {
    const after = plan({ id: 'c', startAt: at(14), endAt: at(15) });
    const othersOnly = plan({ id: 'd', startAt: at(13, 30), involvesMe: false, entityIds: ['globex'] });
    expect(findConflicts([after, othersOnly], [migration], now)).toEqual([]);
  });

  it('treats two plans that both need me as a clash even without shared people', () => {
    const dentist = plan({ id: 'c', title: 'Dentist', startAt: at(13, 30), endAt: at(14, 30) });
    expect(findConflicts([dentist], [migration], now)).toMatchObject([{ kind: 'clash', sharedEntityIds: [] }]);
  });

  it('ignores cancelled, all-day, deadline and finished plans', () => {
    const cases = [
      plan({ id: 'c', status: 'cancelled' }),
      plan({ id: 'd', allDay: true, startAt: at(0), endAt: at(24) }),
      plan({ id: 'e', kind: 'deadline', endAt: at(13) }),
    ];
    expect(findConflicts(cases, [migration], now)).toEqual([]);
    expect(findConflicts([demo], [migration], at(14, 30))).toEqual([]);
  });

  it('finds clashes between plans from the same meeting, once per pair', () => {
    const conflicts = findConflicts([migration, demo], [migration], now);
    expect(conflicts).toHaveLength(1);
  });
});

describe('selectEventsForPrompt', () => {
  it('prefers plans involving this meeting’s people, then the soonest', () => {
    const events = [
      { id: 'late-acme', startAt: at(18), entityIds: ['acme'] },
      { id: 'soon', startAt: at(10), entityIds: [] },
      { id: 'early-acme', startAt: at(11), entityIds: ['acme'] },
    ];
    expect(selectEventsForPrompt(events, new Set(['acme']), 2).map((event) => event.id)).toEqual(['early-acme', 'late-acme']);
  });
});
