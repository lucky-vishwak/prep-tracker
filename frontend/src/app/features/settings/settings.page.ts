import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { AppearanceSettings } from './appearance';
import { LlmConfigs } from './llm-configs';
import { ModelRouting } from './model-routing';
import { ProfileSettings } from './profile';

const SECTIONS = [
  { key: 'llm', label: 'LLM configs', icon: 'M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3M6 6h12v12H6z' },
  { key: 'routing', label: 'Model routing', icon: 'M6 3v6M6 15v6M18 9v6M6 9a3 3 0 1 0 0 6M18 9a3 3 0 1 1 0-6M18 15a3 3 0 1 0 0 6M6 12h12' },
  { key: 'appearance', label: 'Appearance', icon: 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1.1-.9-1.4-.9-2.4 0-.9.7-1.5 1.6-1.5H16a5 5 0 0 0 5-5c0-4.1-4-7.5-9-7.5z' },
  { key: 'profile', label: 'Profile', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0' },
];

@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, LlmConfigs, ModelRouting, AppearanceSettings, ProfileSettings],
  template: `
    <main class="wrap page">
      <h1>Settings</h1>
      <div class="lay">
        <nav aria-label="Settings sections">
          @for (s of sections; track s.key) {
            <a [routerLink]="'/settings/' + s.key" [class.on]="current() === s.key" [attr.aria-current]="current() === s.key ? 'page' : null">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="s.icon"/></svg>
              <span class="l">{{ s.label }}</span>
              @if (s.key === 'llm' && llmCount() !== null) { <span class="n">{{ llmCount() }}</span> }
              @if (s.key === 'routing') { <span class="n">4 jobs</span> }
            </a>
          }
        </nav>
        <section class="content">
          @switch (current()) {
            @case ('routing') { <app-model-routing /> }
            @case ('appearance') { <app-appearance-settings /> }
            @case ('profile') { <app-profile-settings /> }
            @default { <app-llm-configs (count)="llmCount.set($event)" /> }
          }
        </section>
      </div>
    </main>
  `,
  styles: `
    h1{font-size:40px;line-height:1.05}
    .lay{display:flex;flex-wrap:wrap;gap:28px;margin-top:24px;align-items:flex-start}
    nav{flex:1 1 220px;max-width:260px;background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:2px}
    nav a{display:flex;align-items:center;gap:12px;min-height:46px;padding:0 12px;border-radius:7px;text-decoration:none;font-weight:500}
    nav a:hover{background:var(--surface)}
    nav a.on{background:var(--ink);color:var(--on-ink)}
    .l{flex:1}
    .n{font-size:12px;opacity:.8}
    .content{flex:999 1 640px}
    @media(max-width:700px){nav{max-width:none}}
  `,
})
export class SettingsPage implements OnInit {
  private api = inject(Api);
  readonly section = input<string>('llm');
  readonly sections = SECTIONS;
  readonly llmCount = signal<number | null>(null);
  readonly current = () => (SECTIONS.some(s => s.key === this.section()) ? this.section() : 'llm');

  async ngOnInit() {
    try { if (this.llmCount() === null) this.llmCount.set((await this.api.llmConfigs()).length); } catch { /* the section shows its own error */ }
  }
}
