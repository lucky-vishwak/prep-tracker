import { ChangeDetectionStrategy, Component, input } from '@angular/core';

const LEVELS = [0.15, 0.4, 0.8, 1, 0.55, 0.25, 0.9];

/** The little day-grid picture on template and welcome cards. `blank` draws empty dashed squares. */
@Component({
  selector: 'app-template-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="strip" [class.blank]="blank()" aria-hidden="true">
      @for (o of cells; track $index) { <span [style.opacity]="blank() ? 1 : o" [class.hot]="!blank() && $index === 11"></span> }
    </div>
  `,
  styles: `
    .strip{background:#0e1012;padding:18px 20px;display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:4px}
    span{aspect-ratio:1;border-radius:3px;background:#fff}
    span.hot{background:var(--red);opacity:1!important}
    .blank{background:var(--panel2)}
    .blank span{background:none;border:1px dashed var(--faint)}
  `,
})
export class TemplateStrip {
  readonly blank = input(false);
  readonly cells = Array.from({ length: 28 }, (_, i) => LEVELS[(i * 5 + (i >> 2)) % 7]);
}
