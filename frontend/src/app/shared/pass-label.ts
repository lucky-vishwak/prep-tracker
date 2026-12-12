import { ScheduleEntry } from '../core/models';

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th'];

/** "First revision", "3rd pass", "Final sweep". */
export function passLabel(e: { kind: ScheduleEntry['kind']; pass_no: number }): string {
  if (e.kind === 'sweep') return 'Final sweep';
  if (e.kind === 'new') return 'First revision';
  return `${ORDINAL[e.pass_no] ?? e.pass_no + 'th'} pass`;
}
