import { ChangeDetectionStrategy, Component, ElementRef, HostListener, afterNextRender, inject, input, output } from '@angular/core';

/**
 * Panel that slides in from the right. Body content is projected; put footer
 * buttons in an element with the `drawer-footer` attribute, and anything that
 * belongs under the title (like a step bar) in `drawer-head`.
 */
@Component({
  selector: 'app-side-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap-d">
      <button type="button" class="scrim" aria-label="Close" (click)="closed.emit()"></button>
      <aside role="dialog" aria-modal="true" [attr.aria-label]="title()" [class.half]="size() === 'half'" tabindex="-1">
        <header>
          <div class="top">
            <div>
              <h2>{{ title() }}</h2>
              @if (subtitle()) { <p class="muted">{{ subtitle() }}</p> }
            </div>
            <button type="button" class="btn ghost icon-btn" aria-label="Close" (click)="closed.emit()">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
          </div>
          <ng-content select="[drawer-head]" />
        </header>
        <div class="body"><ng-content /></div>
        <footer><ng-content select="[drawer-footer]" /></footer>
      </aside>
    </div>
  `,
  styles: `
    .wrap-d{position:fixed;inset:0;z-index:50;display:flex;justify-content:flex-end}
    .scrim{position:absolute;inset:0;border:0;padding:0;background:var(--scrim);cursor:pointer}
    aside{position:relative;width:100%;max-width:480px;height:100%;background:var(--surface);display:flex;flex-direction:column;box-shadow:var(--shadow);outline:none}
    aside.half{max-width:none;width:50%;min-width:min(100%,640px)}
    header{padding:22px 28px 0;border-bottom:1px solid var(--line)}
    .top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:18px}
    .top p{margin-top:4px}
    h2{font-size:23px}
    .body{flex:1;overflow-y:auto;padding:24px 28px}
    footer{padding:16px 28px;border-top:1px solid var(--line);background:var(--soft)}
    footer:empty{display:none}
    @media(max-width:640px){header,.body,footer{padding-left:18px;padding-right:18px}}
  `,
})
export class SideDrawer {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly size = input<'narrow' | 'half'>('narrow');
  readonly closed = output<void>();

  private el = inject(ElementRef<HTMLElement>);

  constructor() {
    afterNextRender(() => this.el.nativeElement.querySelector('aside')?.focus());
  }

  @HostListener('document:keydown.escape')
  onEscape() { this.closed.emit(); }
}
