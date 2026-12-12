import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ymd } from './dates';
import {
  Account, Board, BoardNode, Dashboard, DayLog, LlmConfig, LlmIn, PlanCard, PlanDraft, Preferences, Profile,
  Provider, RevisionView, Schedule, TemplateCard, TokenOut,
} from './models';

type Params = Record<string, string | boolean>;

/** Typed client for the backend. Every call that depends on "today" sends the browser's local date. */
@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api`;

  private get<T>(path: string, params?: Params) { return firstValueFrom(this.http.get<T>(this.base + path, { params })); }
  private post<T>(path: string, body: unknown = {}, params?: Params) { return firstValueFrom(this.http.post<T>(this.base + path, body, { params })); }
  private put<T>(path: string, body: unknown, params?: Params) { return firstValueFrom(this.http.put<T>(this.base + path, body, { params })); }
  private patch<T>(path: string, body: unknown, params?: Params) { return firstValueFrom(this.http.patch<T>(this.base + path, body, { params })); }
  private del(path: string) { return firstValueFrom(this.http.delete<void>(this.base + path)); }
  private get today() { return { today: ymd() }; }

  // auth + account
  authConfig() { return this.get<{ google_client_id: string; dev_login: boolean }>('/auth/config'); }
  googleLogin(credential: string) { return this.post<TokenOut>('/auth/google', { credential }); }
  devLogin(email: string, name: string) { return this.post<TokenOut>('/auth/dev', { email, name }); }
  account() { return this.get<Account>('/account'); }
  saveProfile(p: Profile) { return this.put<Account>('/account/profile', p); }
  savePreferences(p: Preferences) { return this.put<Account>('/account/preferences', p); }
  deleteAccount() { return this.del('/account'); }

  // templates + plans
  templates() { return this.get<TemplateCard[]>('/templates'); }
  template(key: string, start: string) { return this.get<PlanDraft>(`/templates/${key}`, { start }); }
  previewRevision(d: PlanDraft) { return this.post<Schedule>('/revision/preview', d); }
  plans() { return this.get<PlanCard[]>('/plans', this.today); }
  createPlan(d: PlanDraft) { return this.post<PlanCard>('/plans', d, this.today); }
  planDraft(id: string) { return this.get<PlanDraft>(`/plans/${id}/draft`); }
  updatePlan(id: string, d: PlanDraft) { return this.put<PlanCard>(`/plans/${id}`, d, this.today); }
  activatePlan(id: string) { return this.post<PlanCard>(`/plans/${id}/activate`, {}, this.today); }
  duplicatePlan(id: string) { return this.post<PlanCard>(`/plans/${id}/duplicate`, {}, this.today); }
  deletePlan(id: string) { return this.del(`/plans/${id}`); }

  // using a plan
  dashboard(id: string) { return this.get<Dashboard>(`/plans/${id}/dashboard`, this.today); }
  log(id: string, day: string) { return this.get<DayLog>(`/plans/${id}/logs/${day}`); }
  saveLog(id: string, day: string, minutes: Record<string, number>, note: string) {
    return this.put<DayLog>(`/plans/${id}/logs/${day}`, { minutes, note });
  }
  board(id: string) { return this.get<Board>(`/plans/${id}/board`); }
  setItemDone(itemId: string, done: boolean) { return this.patch<BoardNode>(`/items/${itemId}`, { done }); }
  revision(id: string, early = false) { return this.get<RevisionView>(`/plans/${id}/revision`, { ...this.today, early }); }
  setRevised(entryId: string, done: boolean) { return this.patch<{ done: boolean }>(`/revision/${entryId}`, { done }, this.today); }

  // LLM configs
  providers() { return this.get<Provider[]>('/llm/providers'); }
  llmConfigs() { return this.get<LlmConfig[]>('/llm/configs'); }
  createLlm(body: LlmIn) { return this.post<LlmConfig>('/llm/configs', body); }
  updateLlm(id: string, body: LlmIn) { return this.put<LlmConfig>(`/llm/configs/${id}`, body); }
  deleteLlm(id: string) { return this.del(`/llm/configs/${id}`); }
}
