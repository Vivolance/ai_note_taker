import { formatClock, formatDuration, isIsoDate, isOverdue, parseClock, toIsoDate } from '../time';

describe('formatClock / parseClock', () => {
  it('formats minutes and hours', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(75)).toBe('01:15');
    expect(formatClock(3725)).toBe('1:02:05');
  });

  it('round-trips through parseClock', () => {
    for (const seconds of [0, 59, 61, 754, 3599, 3600, 7322]) {
      expect(parseClock(formatClock(seconds))).toBe(seconds);
    }
  });

  it('accepts bracketed timestamps and rejects junk', () => {
    expect(parseClock('[12:34]')).toBe(754);
    expect(parseClock('12:61')).toBeNull();
    expect(parseClock('1:60:00')).toBeNull();
    expect(parseClock('soon')).toBeNull();
    expect(parseClock(null)).toBeNull();
  });
});

describe('formatDuration', () => {
  it('chooses a sensible unit', () => {
    expect(formatDuration(35_000)).toBe('35 s');
    expect(formatDuration(42 * 60_000)).toBe('42 min');
    expect(formatDuration(65 * 60_000)).toBe('1 h 5 min');
    expect(formatDuration(120 * 60_000)).toBe('2 h');
  });
});

describe('dates', () => {
  it('formats local ISO dates', () => {
    expect(toIsoDate(new Date(2026, 10, 30, 23, 59).getTime())).toBe('2026-11-30');
  });

  it('validates real calendar dates only', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-2-3')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it('detects overdue items relative to today', () => {
    const now = new Date(2026, 10, 30, 9).getTime();
    expect(isOverdue('2026-11-29', now)).toBe(true);
    expect(isOverdue('2026-11-30', now)).toBe(false);
    expect(isOverdue('2026-12-01', now)).toBe(false);
  });
});
