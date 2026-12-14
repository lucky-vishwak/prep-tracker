import { ChangeDetectionStrategy, Component, OnDestroy, input, signal } from '@angular/core';

/**
 * Loaders from the design's Loader component, all built from the day grid in the logo.
 * With reduced motion turned on, everything holds still.
 */

const REDUCED = `@media (prefers-reduced-motion: reduce){*{animation:none !important}}`;

/** App start and page changes: full screen. Appears only after 300 ms so quick loads never flash it. */
@Component({
  selector: 'app-loader',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown()) {
      <section role="status" [attr.aria-label]="label()" class="full">
        <div class="grid" aria-hidden="true">
          @for (c of cells; track $index) { <div class="cell" [class.today]="c.today" [style.animation-delay]="c.delay"></div> }
        </div>
        <div class="txt">
          <div class="title">{{ label() }}</div>
          <div class="tick"><div><span>Counting your hours</span><span>Shading the day grid</span><span>Lining up today's revision</span><span>Opening the board</span><span>Counting your hours</span></div></div>
          <div class="track" aria-hidden="true"><div class="bar"></div></div>
        </div>
      </section>
    }
  `,
  styles: `
    .full{position:fixed;inset:0;z-index:60;background:#0e1012;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;padding:40px 24px}
    .grid{display:grid;grid-template-columns:repeat(7,26px);gap:8px}
    .cell{width:26px;height:26px;border-radius:5px;background:#fff;animation:wave 2.2s cubic-bezier(.65,0,.35,1) infinite both}
    .cell.today{background:#e8251a;animation:beat 1.1s ease-in-out infinite}
    @keyframes wave{0%,100%{opacity:.1;transform:scale(.45) rotate(0);border-radius:5px}30%{opacity:1;transform:scale(1.08) rotate(90deg);border-radius:50%}55%{opacity:.55;transform:scale(.85) rotate(180deg);border-radius:5px}}
    @keyframes beat{0%,100%{transform:scale(1);box-shadow:0 0 0 0 rgba(232,37,26,.65)}40%{transform:scale(1.28) rotate(45deg);box-shadow:0 0 0 16px rgba(232,37,26,0)}}
    .txt{display:flex;flex-direction:column;align-items:center;gap:12px}
    .title{font:600 22px var(--display);letter-spacing:-.01em}
    .tick{height:24px;overflow:hidden;font-size:14px;color:#b3bac0;text-align:center}
    .tick>div{animation:tick 8s cubic-bezier(.7,0,.3,1) infinite}
    .tick span{display:block;height:24px;line-height:24px}
    @keyframes tick{0%,20%{transform:translateY(0)}25%,45%{transform:translateY(-24px)}50%,70%{transform:translateY(-48px)}75%,95%{transform:translateY(-72px)}100%{transform:translateY(-96px)}}
    .track{width:220px;height:4px;border-radius:2px;background:#2a2f34;overflow:hidden}
    .bar{width:40%;height:100%;border-radius:2px;background:#fff;animation:slide 1.4s cubic-bezier(.65,0,.35,1) infinite}
    @keyframes slide{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}
    @media (prefers-reduced-motion: reduce){.cell,.today,.tick>div,.bar{animation:none !important}.cell{opacity:.5}}
  `,
})
export class AppLoader implements OnDestroy {
  readonly label = input('Loading your plan');
  readonly shown = signal(false);
  readonly cells = Array.from({ length: 35 }, (_, i) => {
    const r = Math.floor(i / 7), c = i % 7, today = r === 2 && c === 3;
    return { today, delay: today ? '0s' : ((c + r) * 0.09).toFixed(2) + 's' };
  });
  private timer = setTimeout(() => this.shown.set(true), 300);
  ngOnDestroy() { clearTimeout(this.timer); }
}

/** A card or section loading, like the board or the revision list. */
@Component({
  selector: 'app-section-loader',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status', '[attr.aria-label]': 'label()' },
  template: `
    <div class="hopper" aria-hidden="true">
      @for (d of mini; track $index) { <div class="mini" [style.animation-delay]="d"></div> }
      <div class="hop"></div>
    </div>
    <div class="lbl">{{ label() }}</div>
  `,
  styles: `
    :host{border:1px solid var(--line);border-radius:10px;min-height:220px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:var(--surface)}
    :host(.bare){border:0;background:none}
    .hopper{position:relative;display:grid;grid-template-columns:repeat(3,22px);gap:6px}
    .mini{width:22px;height:22px;border-radius:5px;background:var(--cell);animation:glow 2.6s ease-in-out infinite both}
    @keyframes glow{0%,100%{background:var(--cell)}40%{background:var(--faint)}}
    .hop{position:absolute;left:0;top:0;width:22px;height:22px;border-radius:5px;background:var(--red);animation:hop 2.6s infinite;animation-timing-function:cubic-bezier(.8,0,.2,1)}
    @keyframes hop{0%{transform:translate(0,0) rotate(0)}11%{transform:translate(28px,0) rotate(90deg)}22%{transform:translate(56px,0) rotate(180deg)}33%{transform:translate(56px,28px) rotate(270deg)}44%{transform:translate(28px,28px) rotate(360deg) scale(1.2)}55%{transform:translate(0,28px) rotate(450deg)}66%{transform:translate(0,56px) rotate(540deg)}77%{transform:translate(28px,56px) rotate(630deg)}88%{transform:translate(56px,56px) rotate(720deg) scale(1.2)}100%{transform:translate(0,0) rotate(1080deg) scale(.6)}}
    .lbl{font-size:14px;font-weight:500}
    ${REDUCED}
  `,
})
export class SectionLoader {
  readonly label = input('Loading…');
  readonly mini = Array.from({ length: 9 }, (_, i) => (i * 0.29).toFixed(2) + 's');
}

/** Three bouncing squares for a button while it saves: `<button><app-saving-dots /> Saving</button>`. */
@Component({
  selector: 'app-saving-dots',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `<span class="d"></span><span class="d r" style="animation-delay:.15s"></span><span class="d" style="animation-delay:.3s"></span>`,
  styles: `
    :host{display:inline-flex;gap:4px;align-items:center}
    .d{width:7px;height:7px;border-radius:2px;background:currentColor;animation:bounce .9s cubic-bezier(.5,0,.5,1) infinite}
    .d.r{background:var(--red)}
    @keyframes bounce{0%,100%{transform:translateY(0) rotate(0)}45%{transform:translateY(-7px) rotate(90deg)}}
    ${REDUCED}
  `,
})
export class SavingDots {}

/** Placeholder rows in lists and tables while they load. */
@Component({
  selector: 'app-skeleton-rows',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status', '[attr.aria-label]': 'label()' },
  template: `
    @for (w of widths(); track $index) {
      <div class="r"><span class="s box" [style.animation-delay]="$index * .15 + 's'"></span><span class="s" [style.width]="w" [style.animation-delay]="$index * .15 + 's'"></span><span class="s" [style.animation-delay]="$index * .15 + 's'"></span></div>
    }
  `,
  styles: `
    :host{display:grid;gap:10px;padding:6px 0}
    .r{display:grid;grid-template-columns:20px minmax(0,1fr) 56px;gap:12px;align-items:center}
    .s{display:block;height:12px;border-radius:5px;background:var(--cell);animation:pulse 1.5s ease-in-out infinite}
    .s.box{height:20px}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:.45}}
    ${REDUCED}
  `,
})
export class SkeletonRows {
  readonly label = input('Loading rows');
  readonly rows = input(3);
  widths() { return Array.from({ length: this.rows() }, (_, i) => ['70%', '50%', '62%'][i % 3]); }
}
