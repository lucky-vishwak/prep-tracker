import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { daysBetween, fmtDay, parse } from '../../core/dates';
import { HeatDay } from '../../core/models';

interface Cell { day: HeatDay | null; level: number; future: boolean; today: boolean; selected: boolean; label: string; }

/** Calendar grid of the plan: one column per week, darker = closer to the day's target. Click a past day to log it. */
@Component({
  selector: 'app-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap-h">
      <div class="labels" aria-hidden="true">@for (l of dayLabels(); track $index) { <span>{{ l }}</span> }</div>
      <div class="hm">
        @for (w of weeks(); track $index; let wi = $index) {
          @for (c of w; track $index) {
            @if (c.day) {
              <button type="button" class="c l{{ c.level }}" [class.fut]="c.future" [class.today]="c.today" [class.sel]="c.selected"
                [class.brk]="c.day.special" [disabled]="c.future" [style.grid-column]="wi + 1" [style.grid-row]="$index + 1"
                [attr.aria-label]="c.label" [title]="c.label" (click)="pick.emit(c.day.day)"></button>
            } @else { <span class="off" [style.grid-column]="wi + 1" [style.grid-row]="$index + 1"></span> }
          }
        }
      </div>
      <ng-content />
    </div>
    <div class="legend">
      <span><i class="c"></i>Nothing</span>
      <span><i class="c l1"></i>Under half</span>
      <span><i class="c l2"></i>Half or more</span>
      <span><i class="c l3"></i>Target hit</span>
      <span><i class="c brk"></i>Custom day</span>
    </div>
  `,
  styles: `
    .wrap-h{display:flex;gap:10px;margin-top:16px;overflow-x:auto}
    .labels{display:grid;grid-template-rows:repeat(7,34px);gap:5px;font-size:12px;color:var(--mute);align-items:center;padding-block:3px}
    .hm{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,34px);grid-auto-columns:34px;gap:5px;padding:3px}
    .c{width:34px;height:34px;border-radius:5px;border:0;padding:0;background:var(--cell);cursor:pointer;display:block}
    .c.l1{background:var(--dash)}
    .c.l2{background:var(--faint)}
    .c.l3{background:var(--ink)}
    .c.brk{box-shadow:inset 0 -4px 0 var(--red)}
    .c.fut{opacity:.45;cursor:default}
    .c.today{outline:2px solid var(--red);outline-offset:2px}
    .c.sel:not(.today){outline:2px solid var(--ink);outline-offset:2px}
    .c:not(:disabled):hover{outline:2px solid var(--faint);outline-offset:2px}
    .off{visibility:hidden}
    .legend{display:flex;flex-wrap:wrap;gap:16px;margin-top:16px;font-size:13px;color:var(--mute)}
    .legend span{display:flex;align-items:center;gap:6px}
    .legend i{width:12px;height:12px;border-radius:2px;cursor:default}
  `,
})
export class Heatmap {
  readonly days = input.required<HeatDay[]>();
  readonly today = input.required<string>();
  readonly selected = input<string | null>(null);
  readonly weekStart = input<'monday' | 'sunday'>('monday');
  readonly pick = output<string>();

  readonly dayLabels = computed(() =>
    this.weekStart() === 'sunday' ? ['Sun', '', 'Tue', '', 'Thu', '', 'Sat'] : ['Mon', '', 'Wed', '', 'Fri', '', 'Sun']);

  readonly weeks = computed<Cell[][]>(() => {
    const days = this.days();
    if (!days.length) return [];
    const first = parse(days[0].day).getDay(); // 0 = Sunday
    const offset = this.weekStart() === 'sunday' ? first : (first + 6) % 7;
    const cells: Cell[] = Array.from({ length: offset }, () => ({ day: null, level: 0, future: false, today: false, selected: false, label: '' }));
    for (const d of days) {
      const future = daysBetween(this.today(), d.day) > 0;
      const ratio = d.target ? d.minutes / d.target : d.minutes ? 1 : 0;
      const level = d.minutes === 0 ? 0 : ratio >= 1 ? 3 : ratio >= 0.5 ? 2 : 1;
      const label = `${fmtDay(d.day)}: ${d.minutes} of ${d.target} min${d.special ? ' (custom day)' : ''}`;
      cells.push({ day: d, level, future, today: d.day === this.today(), selected: d.day === this.selected(), label });
    }
    const weeks: Cell[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  });
}
