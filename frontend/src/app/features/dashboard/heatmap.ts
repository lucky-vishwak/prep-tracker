import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { daysBetween, fmtDay, parse } from '../../core/dates';
import { HeatDay } from '../../core/models';

interface Cell { day: HeatDay | null; level: number; future: boolean; today: boolean; selected: boolean; label: string; }

/** Calendar grid of the plan: one column per week, darker = closer to the day's target. */
@Component({
  selector: 'app-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scroll">
      <div class="hm" [style.grid-template-columns]="'30px repeat(' + weeks().length + ', minmax(12px, 24px))'">
        @for (l of dayLabels(); track $index) { <span class="dl" [style.grid-row]="$index + 1">{{ l }}</span> }
        @for (w of weeks(); track $index; let wi = $index) {
          @for (c of w; track $index) {
            @if (c.day) {
              <button type="button" class="c l{{ c.level }}" [class.future]="c.future" [class.today]="c.today" [class.sel]="c.selected"
                [class.custom]="c.day.special" [disabled]="c.future" [style.grid-column]="wi + 2" [style.grid-row]="$index + 1"
                [attr.aria-label]="c.label" [title]="c.label" (click)="pick.emit(c.day.day)"></button>
            } @else { <span [style.grid-column]="wi + 2" [style.grid-row]="$index + 1"></span> }
          }
        }
      </div>
    </div>
    <div class="legend muted">
      <span>Less</span>@for (l of [0, 1, 2, 3, 4]; track l) { <i class="c l{{ l }}"></i> }<span>Target met</span>
      <span class="gap"><i class="c custom"></i> Custom day</span>
      <span class="gap"><i class="c today"></i> Today</span>
    </div>
  `,
  styles: `
    .scroll{overflow-x:auto;padding:3px}
    .hm{display:grid;grid-template-rows:repeat(7,auto);gap:4px;justify-content:start}
    .dl{font-size:11px;color:var(--mute);align-self:center;grid-column:1}
    .c{aspect-ratio:1;border-radius:3px;border:0;padding:0;background:var(--cell);cursor:pointer;position:relative;display:block}
    .c.l1{background:color-mix(in srgb,var(--ink) 22%,var(--cell))}
    .c.l2{background:color-mix(in srgb,var(--ink) 45%,var(--cell))}
    .c.l3{background:color-mix(in srgb,var(--ink) 70%,var(--cell))}
    .c.l4{background:var(--ink)}
    .c.future{background:none;border:1px dashed var(--line);cursor:default}
    .c.custom::after{content:"";position:absolute;right:0;top:0;width:45%;height:45%;background:var(--red);border-radius:0 3px 0 3px}
    .c.today{outline:2px solid var(--red);outline-offset:1px}
    .c.sel{box-shadow:0 0 0 3px color-mix(in srgb,var(--red) 35%,transparent)}
    .c:not(:disabled):hover{outline:2px solid var(--faint)}
    .legend{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-top:12px}
    .legend i{width:13px;height:13px;cursor:default}
    .legend .gap{display:inline-flex;align-items:center;gap:5px;margin-left:12px}
    .legend i.today{outline-offset:0}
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
      const level = d.minutes === 0 ? 0 : ratio >= 1 ? 4 : ratio >= 0.66 ? 3 : ratio >= 0.33 ? 2 : 1;
      const label = `${fmtDay(d.day)}: ${d.minutes} of ${d.target} min${d.special ? ' (custom day)' : ''}`;
      cells.push({ day: d, level, future, today: d.day === this.today(), selected: d.day === this.selected(), label });
    }
    const weeks: Cell[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  });
}
