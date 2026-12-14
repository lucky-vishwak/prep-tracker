import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { ISO_DAYS, fmt, fmtDay, hm, ymd } from '../../core/dates';
import { PlanDraft, Schedule } from '../../core/models';
import { AiRunService } from '../../core/ai-run.service';
import { PlanWizardService, WizardRequest } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { SideDrawer } from '../../shared/side-drawer';
import { SavingDots, SectionLoader, SkeletonRows } from '../../shared/loader';
import { passLabel } from '../../shared/pass-label';
import { ItemEditor } from './wizard/item-editor';
import { AiPlanner } from './ai/ai-planner';
import { GapFix, gapFixes } from './wizard/time-gap';
import {
  WGroup, WItem, WPlan, availableMinutes, blankPlan, countItems, fromDraft, newCustom, newGroup, newItem, newTrack, planDays, stepError, toDraft,
} from './wizard/model';

const STEPS = ['Plan and time', 'Tracks', 'Board items', 'Revision'];

/** New / edit plan: four steps in a half-screen drawer. */
@Component({
  selector: 'app-plan-wizard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SideDrawer, ItemEditor, SectionLoader, SkeletonRows, SavingDots, AiPlanner],
  template: `
    <app-side-drawer size="half" [title]="title()" [subtitle]="subtitle()" (closed)="close()">
      <div drawer-head>
      @if (!editing()) {
        <div class="tabs" role="tablist" aria-label="How to build the plan">
          <button type="button" role="tab" [attr.aria-selected]="tab() === 'manual'" (click)="tab.set('manual')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>Fill in the steps
          </button>
          <button type="button" role="tab" [attr.aria-selected]="tab() === 'ai'" (click)="tab.set('ai')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2z"/></svg>Create with AI<span class="new">New</span>
          </button>
        </div>
      }
      @if (tab() === 'manual') {
      <ol class="steps">
        @for (s of steps; track $index) {
          <li [class.on]="step() === $index" [class.past]="step() > $index">
            <button type="button" [disabled]="!plan() || !canJump($index)" [attr.aria-current]="step() === $index ? 'step' : null" (click)="go($index)">
              <span class="mark">{{ step() > $index ? '✓' : $index + 1 }}</span>
              <span class="txt"><small>Step {{ $index + 1 }}</small>{{ s }}</span>
            </button>
          </li>
        }
      </ol>
      }
      </div>

      @if (tab() === 'ai') {
        <app-ai-planner [creating]="busy()" (cancel)="close()" (background)="toBackground()" (leave)="toBackground()"
                        (review)="fromAi($event.draft, $event.step)" (create)="createFromAi($event)" (manual)="manualFromAi($event)" />
      } @else {
      @if (aiDraft()) {
        <div class="aid" role="note">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2z"/></svg>
          <span class="aid-t">Drafted by AI from your description{{ aiSources() ? ' and ' + aiSources() + ' source' + (aiSources() === 1 ? '' : 's') : '' }}. Topics it added show an <b>AI</b> tag until you change them.</span>
          <button type="button" class="aid-b" (click)="tab.set('ai')">Back to the AI draft</button>
        </div>
      }
      @if (plan(); as p) {
        @switch (step()) {
          @case (0) {
            <div class="stack">
              @if (request().mode === 'template') { <span class="pill pre">Prefilled from the template</span> }
              <label class="lab">Plan name<input class="in" [(ngModel)]="p.name" placeholder="e.g. GenAI interview prep" (ngModelChange)="touch()"></label>
              <div class="grid2">
                <label class="lab">Start date<input class="in" type="date" [(ngModel)]="p.start" (ngModelChange)="touch()"></label>
                <label class="lab">End date<input class="in" type="date" [(ngModel)]="p.end" (ngModelChange)="touch()"></label>
                <label class="lab">Weekday target (minutes)<input class="in" type="number" min="0" max="1440" step="15" [(ngModel)]="p.weekday_minutes" (ngModelChange)="touch()"></label>
                <label class="lab">Weekend target (minutes)<input class="in" type="number" min="0" max="1440" step="15" [(ngModel)]="p.weekend_minutes" (ngModelChange)="touch()"></label>
              </div>
              <div class="tiles">
                <div><b>{{ days() }}</b><span>Days in the plan</span></div>
                <div><b>{{ availableHours() }} h</b><span>Time available</span></div>
                <div><b>{{ p.custom_days.length }}</b><span>Custom days</span></div>
              </div>
              <section class="sec">
                <div>
                  <h3>Custom days</h3>
                  <p class="muted">Give specific dates more (or less) time than usual: leave, holidays, a long weekend, a busy week.</p>
                </div>
                @for (c of p.custom_days; track c.key) {
                  <div class="custom">
                    <label class="lab">Label<input class="in" [(ngModel)]="c.label" placeholder="Leave break" (ngModelChange)="touch()"></label>
                    <label class="lab">From<input class="in" type="date" [(ngModel)]="c.start" (ngModelChange)="touch()"></label>
                    <label class="lab">To<input class="in" type="date" [(ngModel)]="c.end" (ngModelChange)="touch()"></label>
                    <label class="lab">Minutes<input class="in" type="number" min="0" max="1440" step="15" [(ngModel)]="c.minutes" (ngModelChange)="touch()"></label>
                    <button type="button" class="x" [attr.aria-label]="'Remove ' + (c.label || 'custom day')" (click)="removeAt(p.custom_days, c)">×</button>
                  </div>
                } @empty {
                  <p class="muted">No custom days. Every day uses the weekday or weekend target.</p>
                }
                <button type="button" class="btn dashed add" (click)="p.custom_days.push(newCustom(p.start)); touch()">+ Add custom days</button>
              </section>
            </div>
          }
          @case (1) {
            <div class="stack">
              <p class="muted intro">Tracks split your time. Each gets a colour on the dashboard and a target in hours. A track named "Revision" sets how much time the revision schedule can use.</p>
              <div class="tracks">
                <div class="track head" aria-hidden="true"><span>Colour</span><span>Track name</span><span>Target hours</span><span></span></div>
                @for (t of p.tracks; track t.key) {
                  <div class="track">
                    <input type="color" class="color" [(ngModel)]="t.color" [attr.aria-label]="(t.name || 'Track') + ' colour'" (ngModelChange)="touch()">
                    <input class="in" [(ngModel)]="t.name" placeholder="Track name" aria-label="Track name" (ngModelChange)="touch()">
                    <input class="in" type="number" min="0" max="10000" [(ngModel)]="t.target_hours" [attr.aria-label]="(t.name || 'Track') + ' target hours'" (ngModelChange)="touch()">
                    <button type="button" class="x" [attr.aria-label]="'Remove ' + (t.name || 'track')" (click)="removeTrack(t.key)">×</button>
                  </div>
                }
              </div>
              <button type="button" class="btn dashed add" (click)="p.tracks.push(newTrack(p.tracks.length)); touch()">+ Add track</button>
              <div class="fit" [class.over]="over()">
                <b>{{ over() ? (targetHours() - availableHours()) + ' h more than the plan has' : targetHours() + ' h of ' + availableHours() + ' h planned' }}</b>
                <div class="fbar">
                  @for (t of p.tracks; track t.key) { <i [style.width.%]="share(t.target_hours)" [style.background]="t.color" [title]="t.name"></i> }
                </div>
                @if (over()) {
                  <div class="gap-row">
                    <p>Tracks want {{ targetHours() }} h; the dates and daily targets give {{ availableHours() }} h. Lower some targets or add time in step 1.</p>
                    @if (fixes().length) {
                      <button type="button" class="btn out sm" [attr.aria-expanded]="gapOpen()" (click)="gapOpen.set(!gapOpen())">
                        {{ gapOpen() ? 'Hide suggestions' : 'Fix the time gap' }}
                      </button>
                    }
                  </div>
                  @if (gapOpen()) {
                    <ul class="fixes" aria-label="Ways to close the time gap">
                      @for (f of fixes(); track f.title) {
                        <li>
                          <div><b>{{ f.title }}</b><span class="muted">{{ f.detail }}</span></div>
                          <button type="button" class="btn sm" (click)="applyFix(f)">Apply</button>
                        </li>
                      }
                    </ul>
                  }
                } @else {
                  <p>{{ availableHours() - targetHours() }} h left unassigned.</p>
                }
                @if (fixedNote()) { <p class="ok" role="status">{{ fixedNote() }}</p> }
              </div>
            </div>
          }
          @case (2) {
            <div class="stack">
              <div>
                <p class="muted intro">Untick anything you don't want on the board. Items can have sub-items three levels deep, and items with a due date join revision.</p>
                <p class="counts">{{ counts().items }} items and {{ counts().subs }} sub-items selected</p>
              </div>
              @for (g of p.groups; track g.key) {
                <section class="group">
                  <div class="gh">
                    <input type="checkbox" [checked]="allOn(g)" [indeterminate]="someOn(g)" [attr.aria-label]="'Include every item in ' + (g.name || 'group')" (change)="toggleAll(g, $any($event.target).checked)">
                    <button type="button" class="gt" [attr.aria-expanded]="g.open" (click)="g.open = !g.open">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" [style.transform]="g.open ? 'rotate(90deg)' : ''"><path d="M9 6l6 6-6 6"/></svg>
                      <b [class.off]="!g.on">{{ g.name || 'Untitled group' }}</b>
                      @if (trackOf(g.track); as t) { <span class="tag" [style.background]="t.color">{{ t.name }}</span> }
                    </button>
                    <span class="muted nowrap">{{ groupCount(g) }}</span>
                  </div>
                  @if (g.open) {
                    <div class="gedit">
                      <input class="in" [(ngModel)]="g.name" placeholder="Group name" aria-label="Group name" (ngModelChange)="touch()">
                      <select class="in" [(ngModel)]="g.track" aria-label="Track" (ngModelChange)="touch()">
                        <option [ngValue]="null">No track</option>
                        @for (t of p.tracks; track t.key) { <option [ngValue]="t.key">{{ t.name || 'Untitled track' }}</option> }
                      </select>
                      <button type="button" class="btn ghost sm danger-t" (click)="removeAt(p.groups, g)">Remove group</button>
                    </div>
                    <app-item-editor [items]="g.items" (changed)="touch()" />
                    <div class="additem">
                      <input class="in" [(ngModel)]="g.draft" [placeholder]="'New item in ' + (g.name || 'this group')" [attr.aria-label]="'New item in ' + (g.name || 'group')" (keydown.enter)="addItem(g)">
                      <button type="button" class="addbtn" (click)="addItem(g)">Add item</button>
                    </div>
                  }
                </section>
              } @empty {
                <div class="nogroups">No groups yet. A group is a heading on the board, like "AI phase 1" or "DSA: Striver A2Z".</div>
              }
              <div class="newgroup">
                <label class="lab ng-name">New group<input class="in" [(ngModel)]="groupDraft" placeholder="e.g. AI phase 2: RAG and agents" (keydown.enter)="addGroup()"></label>
                <label class="lab ng-track">Track
                  <select class="in" [(ngModel)]="groupTrack">
                    <option [ngValue]="null">No track</option>
                    @for (t of p.tracks; track t.key) { <option [ngValue]="t.key">{{ t.name || 'Untitled track' }}</option> }
                  </select>
                </label>
                <button type="button" class="btn pri" (click)="addGroup()">Add group</button>
              </div>
            </div>
          }
          @case (3) {
            <div class="stack s4">
              <section class="sec0">
                <div>
                  <h3>Which days can you revise?</h3>
                  <p class="muted">Pick the days the plan books revision time. You can still revise on any other day; these are just the days it's scheduled.</p>
                </div>
                <div class="wds" role="group" aria-label="Revision days">
                  @for (d of isoDays; track $index) {
                    <button type="button" [attr.aria-pressed]="p.revision_weekdays.includes($index)" (click)="toggleDay($index)">{{ d }}</button>
                  }
                </div>
              </section>
              @if (previewError()) { <p class="alert">{{ previewError() }}</p> }
              @if (preview(); as s) {
                <section class="dark-tiles">
                  <div><b>{{ s.revision_days }}</b><span>Revision days</span></div>
                  <div><b>{{ s.topics }}</b><span>Topics</span></div>
                  <div><b>{{ s.per_topic }}×</b><span>Passes per topic</span></div>
                  <div><b>{{ hm(s.total_minutes) }}</b><span>Total revision time</span></div>
                </section>
                @if (s.warning) { <p class="alert">{{ s.warning }}</p> }
                <details>
                  <summary>How this schedule is worked out</summary>
                  <ol>
                    <li>A topic joins revision once its due date on the board has passed.</li>
                    <li>It comes back on your next revision day, then again about 2, 4, 7 and 16 days after each revision.</li>
                    <li>Each pass gets less time than the last, since you've revised it before: 100%, then 60%, 40%, 25% and 15%.</li>
                    <li>A topic's full time depends on its size: about 20 minutes plus 8 per sub-item for DSA (5 for other tracks), at most 90 minutes.</li>
                    <li>Each revision day's time comes from your Revision track{{ s.budget_note ? ' (' + s.budget_note + ')' : '' }}.</li>
                    <li>If a day runs over, older topics shrink first. New topics keep their full time; if they don't fit, they move to the next revision day.</li>
                    <li>If even 5 minutes each won't fit, the topics you've revised most wait for the next revision day.</li>
                    <li>The last revision day before the plan ends uses the whole day for a quick sweep of every topic.</li>
                  </ol>
                </details>
                <section class="sec0">
                  <div class="rd-head"><h3>Revision days</h3><span class="muted">Worked out from your plan. Not editable.</span></div>
                  <div class="legend">
                    <span><i class="k-new"></i>First revision</span>
                    <span><i class="k-again"></i>Again (shorter)</span>
                    <span><i class="k-sweep"></i>Final sweep</span>
                  </div>
                  @for (d of shownDays(); track d.day) {
                    <div class="day">
                      <div class="dh">
                        <b>{{ fmtDay(d.day) }}{{ d.final ? ' · final sweep' : '' }}</b>
                        <span class="dm"><span class="mb"><i [style.width.%]="d.budget ? Math.min(100, d.minutes / d.budget * 100) : 0"></i></span>{{ d.minutes }} of {{ d.budget }} min</span>
                      </div>
                      <div class="tchips">
                        @for (e of d.entries; track $index) {
                          <span [class]="'k-' + e.kind" [title]="passLabel(e)">{{ e.topic }} · {{ e.minutes }}m</span>
                        }
                      </div>
                    </div>
                  } @empty {
                    <p class="muted">Pick at least one revision day, and give board items due dates, to see the schedule.</p>
                  }
                  @if (s.days.length > 5) {
                    <button type="button" class="btn sm more" (click)="showAll.set(!showAll())">{{ showAll() ? 'Show fewer days' : 'Show all ' + s.days.length + ' revision days' }}</button>
                  }
                </section>
              } @else if (!previewError()) {
                <app-skeleton-rows label="Working out the schedule" [rows]="4" />
              }
            </div>
          }
        }
      } @else if (!loadError()) {
        <app-section-loader class="bare" [label]="request().mode === 'edit' ? 'Loading your plan' : request().mode === 'template' ? 'Loading the template' : 'Setting up'" />
      }
      @if (loadError()) { <p class="alert">{{ loadError() }}</p> }
      }

      @if (tab() === 'manual') {
      <div drawer-footer class="foot">
        @if (error()) { <p class="alert">{{ error() }}</p> }
        <div class="fb">
          <span class="muted">{{ footNote() }}</span>
          <span class="fbtns">
            <button type="button" class="btn" [disabled]="busy()" (click)="step() ? go(step() - 1) : close()">{{ step() ? 'Back' : 'Cancel' }}</button>
            @if (step() < 3) {
              <button type="button" class="btn pri" [disabled]="!plan()" (click)="go(step() + 1)">Next: {{ steps[step() + 1] }}</button>
            } @else {
              <button type="button" class="btn pri" [disabled]="busy()" (click)="save()">
                @if (busy()) { <app-saving-dots /> Saving } @else { {{ editing() ? 'Save plan' : 'Create plan' }} }
              </button>
            }
          </span>
        </div>
      </div>
      }
    </app-side-drawer>
  `,
  styles: `
    .tabs{display:inline-flex;gap:4px;margin-top:14px;padding:4px;border-radius:10px;background:var(--panel2)}
    .tabs button{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px;border:0;border-radius:7px;background:transparent;color:var(--mute);font-size:14px;font-weight:600;cursor:pointer}
    .tabs button[aria-selected=true]{background:var(--surface);color:var(--ink);box-shadow:0 1px 3px rgba(14,16,18,.18)}
    .new{font-size:11px;font-weight:700;color:#fff;background:var(--red);border-radius:8px;padding:0 7px;line-height:18px}
    .aid{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;font-size:13px;background:#0e1012;color:#fff;border-radius:10px;padding:10px 14px;margin-bottom:18px}
    .aid-t{flex:1;min-width:200px}
    .aid-b{height:32px;padding:0 12px;border:1px solid #69727b;border-radius:6px;background:transparent;color:#fff;font:inherit;font-size:13px;cursor:pointer}
    .aid-b:hover{background:rgba(255,255,255,.08)}
    .steps{list-style:none;margin:18px 0 0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
    .steps button{width:100%;display:flex;align-items:center;gap:10px;padding:0 0 14px;border:0;border-bottom:3px solid var(--line2);background:none;text-align:left;cursor:pointer;color:var(--ink)}
    .steps button:disabled{cursor:default}
    .steps .past button{border-bottom-color:var(--faint)}
    .steps .on button{border-bottom-color:var(--ink)}
    .mark{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-size:13px;font-weight:600;border:1px solid var(--line);background:var(--surface)}
    .on .mark,.past .mark{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}
    .txt{display:grid;min-width:0;font-size:14px;font-weight:600;line-height:1.25}
    .txt small{font-size:12px;font-weight:400;color:var(--mute)}
    h3{font-size:18px}
    .intro{font-size:14px;margin:0}
    .pre{justify-self:start}
    .tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
    .tiles div{background:var(--panel2);border-radius:8px;padding:12px 14px}
    .tiles b{display:block;font:600 22px/1.2 var(--display);font-variant-numeric:tabular-nums}
    .tiles span{font-size:12px;color:var(--mute)}
    .sec{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:20px}
    .sec p{margin:4px 0 0}
    .custom{display:grid;grid-template-columns:1.2fr 1fr 1fr 100px 44px;gap:8px;align-items:end}
    .x{width:44px;height:44px;border:1px solid var(--line);border-radius:7px;background:var(--surface);font-size:20px;line-height:1;cursor:pointer;color:var(--mute)}
    .x:hover{background:var(--panel2)}
    .add{justify-self:start;border-color:var(--faint)}
    .tracks{display:grid;gap:8px}
    .track{display:grid;grid-template-columns:52px minmax(0,1fr) 132px 44px;gap:8px;align-items:center}
    .track.head span{font-size:13px;font-weight:600}
    .color{width:52px;height:44px;padding:2px;border:1px solid var(--line);border-radius:7px;background:var(--surface);cursor:pointer}
    .fit{display:grid;gap:10px;padding:14px 16px;border-radius:10px;border:1px solid var(--line);background:var(--soft)}
    .fit.over{background:var(--red-bg);border-color:var(--red)}
    .fit p{margin:0;font-size:13px}
    .fbar{height:10px;border-radius:5px;background:var(--surface);overflow:hidden;display:flex}
    .fbar i{height:100%}
    .gap-row{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px}
    .gap-row p{flex:1 1 260px}
    .ok{color:var(--ok);font-weight:600}
    .fixes{list-style:none;margin:0;padding:0;display:grid;gap:8px}
    .fixes li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
    .fixes li div{display:grid;gap:2px;min-width:0}
    .counts{margin:6px 0 0;font-size:13px;font-weight:600}
    .group{border:1px solid var(--line);border-radius:10px;overflow:hidden}
    .gh{display:flex;align-items:center;gap:12px;padding:10px 14px;background:var(--panel2)}
    .gt{flex:1;min-width:0;display:flex;align-items:center;gap:10px;min-height:40px;border:0;background:none;padding:0;text-align:left;cursor:pointer}
    .gt svg{flex:none;transition:transform .15s}
    .gt b{font:600 16px var(--display);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .gt b.off{color:var(--faint)}
    .tag{font-size:12px;font-weight:600;color:#fff;border-radius:10px;padding:1px 9px;white-space:nowrap}
    .nowrap{white-space:nowrap}
    .gedit{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 14px;border-top:1px solid var(--line2)}
    .gedit .in{height:38px;font-size:14px}
    .gedit input{flex:2 1 200px}
    .gedit select{flex:1 1 140px;width:auto}
    .danger-t{color:var(--red-ink)}
    .additem{display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--line2);background:var(--soft)}
    .additem .in{flex:1;height:40px;font-size:14px}
    .addbtn{height:40px;padding:0 14px;border:1px solid var(--ink);border-radius:7px;background:var(--surface);font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}
    .nogroups{border:1px dashed var(--faint);border-radius:10px;padding:24px;text-align:center;color:var(--mute)}
    .newgroup{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;border:1px dashed var(--faint);border-radius:10px;padding:14px}
    .ng-name{flex:2 1 220px}
    .ng-track{flex:1 1 140px}
    .s4{gap:22px}
    .sec0{display:flex;flex-direction:column;gap:10px}
    .sec0 p{margin:2px 0 0}
    .wds{display:flex;flex-wrap:wrap;gap:8px}
    .wds button{min-width:64px;height:44px;padding:0 14px;border:1px solid var(--line);border-radius:22px;background:var(--surface);font-size:14px;font-weight:600;cursor:pointer}
    .wds button[aria-pressed=true]{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}
    .dark-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
    .dark-tiles div{background:var(--ink);color:var(--on-ink);border-radius:8px;padding:12px 14px}
    .dark-tiles b{display:block;font:600 24px/1.2 var(--display);font-variant-numeric:tabular-nums;white-space:nowrap}
    .dark-tiles span{font-size:12px;opacity:.75}
    details{border:1px solid var(--line);border-radius:10px;padding:0 16px}
    summary{cursor:pointer;min-height:48px;display:flex;align-items:center;font-weight:600}
    details ol{margin:0 0 14px;padding-left:20px;display:grid;gap:6px;font-size:14px}
    .rd-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
    .legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--mute)}
    .legend span{display:flex;align-items:center;gap:6px}
    .legend i{width:10px;height:10px;border-radius:2px}
    .day{border:1px solid var(--line);border-radius:10px;padding:12px 14px;display:grid;gap:8px}
    .dh{display:flex;justify-content:space-between;align-items:center;gap:12px}
    .dh b{font:600 15px var(--display)}
    .dm{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--mute);white-space:nowrap;font-variant-numeric:tabular-nums}
    .mb{width:90px;height:6px;border-radius:3px;background:var(--cell);overflow:hidden}
    .mb i{display:block;height:100%;background:var(--ok)}
    .tchips{display:flex;flex-wrap:wrap;gap:6px}
    .tchips span{font-size:12px;border-radius:12px;padding:3px 10px}
    .k-new{background:var(--ink);color:var(--on-ink)}
    .k-again{background:var(--dash);color:var(--ink)}
    .k-sweep{background:var(--ok);color:#fff}
    .more{align-self:flex-start}
    .foot{display:grid;gap:10px}
    .fb{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px}
    .fbtns{display:flex;gap:10px}
    @media(max-width:700px){
      .steps{gap:6px}.txt small{display:none}.txt{font-size:12px}
      .custom{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
      .track{grid-template-columns:52px minmax(0,1fr) 90px 44px}
      .tiles,.dark-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
    }
  `,
})
export class PlanWizard implements OnInit, OnDestroy {
  readonly request = input.required<WizardRequest>();
  private api = inject(Api);
  private session = inject(Session);
  private wizard = inject(PlanWizardService);
  private router = inject(Router);

  readonly steps = STEPS;
  readonly isoDays = ISO_DAYS;
  readonly plan = signal<WPlan | null>(null);
  readonly step = signal(0);
  /** Bumped on every edit, since the wizard edits plain objects in place. */
  private version = signal(0);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly loadError = signal('');
  readonly preview = signal<Schedule | null>(null);
  readonly previewError = signal('');
  readonly showAll = signal(false);
  private timer?: ReturnType<typeof setTimeout>;

  readonly editing = computed(() => this.request().mode === 'edit');
  readonly title = computed(() => (this.editing() ? 'Edit plan' : 'New plan'));
  readonly tab = signal<'manual' | 'ai'>('manual');
  readonly aiDraft = signal(false);
  private aiRun = inject(AiRunService);
  readonly aiSources = computed(() => (this.aiRun.run()?.result?.sources ?? []).filter(x => x.level !== 'fail').length);
  readonly subtitle = computed(() => this.editing() ? (this.plan()?.name ?? '')
    : this.tab() === 'ai' ? 'Describe it in your words. An agent reads your links and drafts all four steps.'
    : 'Four short steps. You can change everything later.');
  readonly footNote = computed(() => {
    if (this.step() < 3) return `Step ${this.step() + 1} of 4 · ${STEPS[this.step()]}`;
    const c = this.counts();
    return `${c.items} items, ${c.subs} sub-items and ${this.preview()?.revision_days ?? 0} revision days go into the plan`;
  });
  readonly over = computed(() => this.targetHours() > this.availableHours());
  readonly days = computed(() => { this.version(); const p = this.plan(); return p ? planDays(p) : 0; });
  readonly availableHours = computed(() => { this.version(); const p = this.plan(); return p ? Math.round(availableMinutes(p) / 60) : 0; });
  readonly targetHours = computed(() => { this.version(); return (this.plan()?.tracks ?? []).reduce((a, t) => a + (+t.target_hours || 0), 0); });
  readonly counts = computed(() => {
    this.version();
    return (this.plan()?.groups ?? []).filter(g => g.on).reduce((a, g) => {
      const c = countItems(g.items);
      return { items: a.items + c.items, subs: a.subs + c.subs };
    }, { items: 0, subs: 0 });
  });
  readonly gapOpen = signal(false);
  readonly fixedNote = signal('');
  readonly fixes = computed(() => { this.version(); const p = this.plan(); return p ? gapFixes(p) : []; });
  readonly shownDays = computed(() => { const d = this.preview()?.days ?? []; return this.showAll() ? d : d.slice(0, 5); });

  readonly newCustom = newCustom;
  readonly newTrack = newTrack;
  readonly Math = Math;
  groupDraft = '';
  groupTrack: number | null = null;
  readonly fmt = fmt;
  readonly fmtDay = fmtDay;
  readonly hm = hm;
  readonly passLabel = passLabel;

  async ngOnInit() {
    const r = this.request();
    if (r.tab === 'ai' && r.mode !== 'edit') this.tab.set('ai');
    try {
      if (r.mode === 'edit' && r.planId) this.plan.set(fromDraft(await this.api.planDraft(r.planId)));
      else if (r.mode === 'template' && r.templateKey) this.plan.set(fromDraft(await this.api.template(r.templateKey, ymd())));
      else this.plan.set(blankPlan());
    } catch (e) { this.loadError.set(errorText(e)); }
  }

  ngOnDestroy() { clearTimeout(this.timer); }

  touch() {
    this.version.update(v => v + 1);
    this.error.set('');
    this.fixedNote.set('');
    if (this.step() === 3) this.schedulePreview();
  }

  canJump(i: number) {
    const p = this.plan();
    if (!p) return false;
    for (let s = 0; s < i; s++) if (stepError(p, s)) return false;
    return true;
  }

  go(i: number) {
    const p = this.plan();
    if (!p) return;
    if (i > this.step()) {
      for (let s = this.step(); s < i; s++) {
        const err = stepError(p, s);
        if (err) { this.error.set(err); this.step.set(s); return; }
      }
    }
    this.error.set('');
    this.step.set(i);
    if (i === 3) this.schedulePreview(0);
  }

  share(h: number) {
    const total = Math.max(this.targetHours(), this.availableHours());
    return total ? ((+h || 0) / total) * 100 : 0;
  }

  applyFix(f: GapFix) {
    const p = this.plan();
    if (!p) return;
    f.apply(p);
    this.gapOpen.set(false);
    this.touch();
    this.fixedNote.set(`Applied: ${f.detail}.`);
  }

  groupCount(g: WGroup) { this.version(); return `${g.on ? g.items.filter(i => i.on).length : 0} of ${g.items.length} selected`; }
  allOn(g: WGroup) { return g.on && g.items.every(i => i.on); }
  someOn(g: WGroup) { return g.on && g.items.some(i => i.on) && !g.items.every(i => i.on); }
  trackOf(key: number | null) { return this.plan()?.tracks.find(t => t.key === key) ?? null; }

  toggleAll(g: WGroup, on: boolean) {
    g.on = on;
    for (const i of g.items) i.on = on;
    this.touch();
  }

  addItem(g: WGroup) {
    const t = (g.draft ?? '').trim();
    if (!t) return;
    g.items.push(newItem(t) as WItem);
    g.on = true;
    g.draft = '';
    this.touch();
  }

  addGroup() {
    const p = this.plan(), name = this.groupDraft.trim();
    if (!p || !name) return;
    p.groups.push(newGroup(name, this.groupTrack ?? p.tracks.find(t => t.name.trim().toLowerCase() !== 'revision')?.key ?? null));
    this.groupDraft = '';
    this.touch();
  }

  removeAt<T>(list: T[], x: T) { list.splice(list.indexOf(x), 1); this.touch(); }

  removeTrack(key: number) {
    const p = this.plan()!;
    p.tracks = p.tracks.filter(t => t.key !== key);
    for (const g of p.groups) if (g.track === key) g.track = null;
    this.touch();
  }

  toggleDay(d: number) {
    const p = this.plan()!;
    p.revision_weekdays = p.revision_weekdays.includes(d) ? p.revision_weekdays.filter(x => x !== d) : [...p.revision_weekdays, d].sort();
    this.touch();
  }

  private schedulePreview(delay = 300) {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const p = this.plan();
      if (!p) return;
      try {
        this.preview.set(await this.api.previewRevision(toDraft(p)));
        this.previewError.set('');
      } catch (e) { this.previewError.set(errorText(e)); }
    }, delay);
  }

  async save() {
    const p = this.plan();
    if (!p) return;
    for (let s = 0; s < 3; s++) {
      const err = stepError(p, s);
      if (err) { this.error.set(err); this.step.set(s); return; }
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const r = this.request();
      if (r.mode === 'edit' && r.planId) await this.api.updatePlan(r.planId, toDraft(p));
      else await this.api.createPlan(toDraft(p));
      await this.session.reloadPlans();
      if (this.aiDraft()) await this.aiRun.done();
      this.close();
      if (r.mode !== 'edit') this.router.navigate(['/dashboard']);
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  close() { this.wizard.close(); }

  /** Close the drawer; the AI run keeps going and the shell shows its progress. */
  toBackground() {
    if (this.aiRun.run()) this.aiRun.background.set(true);
    this.close();
  }

  /** Open an AI draft in the four steps, at the step that needs a look. */
  fromAi(draft: PlanDraft, step = 0) {
    this.plan.set(fromDraft(draft));
    this.aiDraft.set(true);
    this.error.set('');
    this.tab.set('manual');
    this.step.set(step);
    this.version.update(v => v + 1);
    if (step === 3) this.schedulePreview(0);
  }

  manualFromAi(draft: PlanDraft | null) {
    if (draft) this.fromAi(draft);
    else this.tab.set('manual');
  }

  async createFromAi(draft: PlanDraft) {
    this.plan.set(fromDraft(draft));
    this.aiDraft.set(true);
    await this.save();
    if (this.error()) this.tab.set('manual');
  }
}
