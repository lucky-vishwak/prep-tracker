import { LinkKind } from '../../../core/models';
import { EXAMPLE, checks, clock, fmtElapsed, fmtMinutes, hostOf, isVideo, kindOf, linksIn } from './checks';

describe('Create with AI checks', () => {
  it('finds everything in the example text', () => {
    const c = checks(EXAMPLE, linksIn(EXAMPLE).length);
    expect(c.goal).toBeTrue();
    expect(c.when).toBeTrue();
    expect(c.list.map(x => x.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok']);
    expect(c.list[4].note).toBe('4 links');
  });

  it('asks for a goal and dates, and treats the rest as optional', () => {
    const c = checks('some notes', 0);
    expect(c.goal).toBeFalse();
    expect(c.when).toBeFalse();
    expect(c.list.filter(x => x.state === 'missing').map(x => x.label)).toEqual(['Goal', 'Dates']);
    expect(c.list.find(x => x.label === 'Daily time')?.note).toBe("I'll use 2 h weekdays, 5 h weekends");
  });

  it('accepts dates written in several ways', () => {
    for (const t of ['in 6 weeks', 'by 14 Jan', 'until March 3', 'from 2027-01-05', 'starting next month']) {
      expect(checks('prepare for interviews ' + t, 0).when).withContext(t).toBeTrue();
    }
  });

  it('pulls out links once, without trailing punctuation', () => {
    expect(linksIn('see https://a.org/x, then https://a.org/x. and (https://b.org)')).toEqual(['https://a.org/x', 'https://b.org']);
    expect(linksIn(Array.from({ length: 20 }, (_, i) => `https://a.org/${i}`).join(' ')).length).toBe(12);
    expect(hostOf('https://www.youtube.com/watch?v=1')).toEqual({ host: 'youtube.com', path: '/watch?v=1' });
    expect(isVideo('https://youtu.be/abc')).toBeTrue();
  });

  it('labels links by kind', () => {
    const kinds: LinkKind[] = [{ pattern: 'udemy\\.com', kind: 'Paid course', note: 'Paid', level: 'warn' }];
    expect(kindOf('https://www.udemy.com/course/x', kinds).kind).toBe('Paid course');
    expect(kindOf('https://blog.org/post', kinds).kind).toBe('Web page');
  });

  it('formats times', () => {
    expect(fmtMinutes(45)).toBe('45 m');
    expect(fmtMinutes(120)).toBe('2 h');
    expect(fmtMinutes(135)).toBe('2 h 15 m');
    expect(fmtElapsed(42)).toBe('42 s');
    expect(fmtElapsed(125)).toBe('2 min 5 s');
    expect(clock(65)).toBe('1:05');
  });
});
