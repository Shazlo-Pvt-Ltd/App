import { dayAndTime, dayLabel } from '../dates';

// Built from local dates, so the test reads the same in any time zone.
const at = (day: number, hours: number, minutes: number) => new Date(2026, 11, day, hours, minutes).toISOString();
const now = new Date(2026, 11, 17, 20, 0);

describe('dayAndTime', () => {
  it('writes today as the design does, in 12-hour time', () => {
    expect(dayAndTime(at(17, 18, 42), now, 'Today')).toBe('Today, 6:42 pm');
    expect(dayAndTime(at(17, 0, 5), now, 'Today')).toBe('Today, 12:05 am');
    expect(dayAndTime(at(17, 12, 0), now, 'Today')).toBe('Today, 12:00 pm');
  });

  it('writes another day with its date', () => {
    expect(dayAndTime(at(16, 9, 30), now, 'Today')).toBe('16 Dec, 9:30 am');
  });
});

describe('dayLabel', () => {
  it('says today, or the date', () => {
    expect(dayLabel(at(17, 23, 59), now, 'Today')).toBe('Today');
    expect(dayLabel(at(12, 9, 0), now, 'Today')).toBe('12 Dec');
    expect(dayLabel(new Date(2026, 10, 4, 9, 0).toISOString(), now, 'Today')).toBe('4 Nov');
  });
});
