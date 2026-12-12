import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AppearanceSettings } from './appearance';
import { LlmConfigs } from './llm-configs';
import { ProfileSettings } from './profile';

@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, LlmConfigs, AppearanceSettings, ProfileSettings],
  template: `
    <div class="wrap page lay">
      <aside>
        <h1>Settings</h1>
        <nav aria-label="Settings">
          <a routerLink="/settings/llm" routerLinkActive="on">LLM configs</a>
          <a routerLink="/settings/appearance" routerLinkActive="on">Appearance</a>
          <a routerLink="/settings/profile" routerLinkActive="on">Profile</a>
        </nav>
      </aside>
      <section>
        @switch (section()) {
          @case ('appearance') { <app-appearance-settings /> }
          @case ('profile') { <app-profile-settings /> }
          @default { <app-llm-configs /> }
        }
      </section>
    </div>
  `,
  styles: `
    .lay{display:grid;grid-template-columns:220px minmax(0,1fr);gap:36px;align-items:start}
    aside{position:sticky;top:84px;display:grid;gap:18px}
    h1{font-size:30px}
    nav{display:grid;gap:2px}
    nav a{padding:10px 12px;border-radius:7px;text-decoration:none;font-weight:500}
    nav a:hover{background:var(--panel2)}
    nav a.on{background:var(--ink);color:var(--on-ink)}
    @media(max-width:800px){.lay{grid-template-columns:minmax(0,1fr);gap:20px}aside{position:static}nav{display:flex;flex-wrap:wrap}}
  `,
})
export class SettingsPage {
  readonly section = input<string>('llm');
}
