import {
  formatClock,
  formatDuration,
  isIsoDate,
  isOverdue,
  localDateTimeToMs,
  nextLocalMidnight,
  parseClock,
  parseTimeOfDay,
  toIsoDate,
  toLocalDateTime,
} from '../time';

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

describe('times of day', () => {
  it('parses 24-hour and am/pm times', () => {
    expect(parseTimeOfDay('13:05')).toBe(13 * 60 + 5);
    expect(parseTimeOfDay('1:05 pm')).toBe(13 * 60 + 5);
    expect(parseTimeOfDay('12am')).toBe(0);
    expect(parseTimeOfDay('12:30 P.M.')).toBe(12 * 60 + 30);
    expect(parseTimeOfDay('9h30')).toBe(9 * 60 + 30);
  });

  it('rejects things that are not a time of day', () => {
    for (const value of [null, '', '13', '24:00', '13:60', '13:05 pm', 'noon']) {
      expect(parseTimeOfDay(value)).toBeNull();
    }
  });

  it('turns a local date and time into epoch ms, and finds the next midnight', () => {
    expect(localDateTimeToMs('2026-12-02', 13 * 60 + 5)).toBe(new Date(2026, 11, 2, 13, 5).getTime());
    expect(localDateTimeToMs('2026-12-02')).toBe(new Date(2026, 11, 2).getTime());
    expect(localDateTimeToMs('2026-02-30', 0)).toBeNull();
    expect(nextLocalMidnight(new Date(2026, 11, 31, 18).getTime())).toBe(new Date(2027, 0, 1).getTime());
    expect(toLocalDateTime(new Date(2026, 11, 2, 9, 5).getTime())).toBe('2026-12-02 09:05');
  });
});
