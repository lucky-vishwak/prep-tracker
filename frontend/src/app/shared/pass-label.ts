import { ScheduleEntry } from '../core/models';

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th'];

const ord = (n: number) => ORDINAL[n] ?? n + 'th';

/** "First revision", "3rd revision · shorter", "Final sweep". */
export function passLabel(e: { kind: ScheduleEntry['kind']; pass_no: number }): string {
  if (e.kind === 'sweep') return 'Final sweep';
  if (e.kind === 'new') return 'First revision';
  return `${ord(e.pass_no + 1)} revision · shorter`;
}

/** Short form for chips: "first", "2nd", "sweep". */
export function passShort(e: { kind: ScheduleEntry['kind']; pass_no: number }): string {
  if (e.kind === 'sweep') return 'sweep';
  if (e.kind === 'new') return 'first';
  return ord(e.pass_no + 1);
}
