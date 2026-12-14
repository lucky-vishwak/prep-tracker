import { addDays, daysBetween, fmt, fmtDay, hm, host, parse, ymd } from './dates';

describe('dates', () => {
  it('reads and writes local calendar dates', () => {
    expect(ymd(new Date(2026, 11, 5))).toBe('2026-12-05');
    expect(parse('2026-12-05').getDate()).toBe(5);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-12-12', '2027-02-07')).toBe(57);
  });

  it('formats dates and durations', () => {
    expect(fmt('2026-12-12')).toBe('12 Dec');
    expect(fmt('2026-12-12', true)).toBe('12 Dec 2026');
    expect(fmt(null)).toBe('');
    expect(fmtDay('2026-12-13')).toBe('Sun 13 Dec');
    expect(hm(45)).toBe('45 min');
    expect(hm(150)).toBe('2.5 h');
  });

  it('shortens links to their host', () => {
    expect(host('https://www.leetcode.com/problems/two-sum')).toBe('leetcode.com');
    expect(host('not a link')).toBe('not a link');
  });
});
