import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ymd } from './dates';
import { Card, DayLog, Item, Plan, PlanExport, PlanIn, Starter, Summary, TokenOut, User } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api`;

  private get<T>(path: string, params?: Record<string, string | boolean>) {
    return firstValueFrom(this.http.get<T>(this.base + path, { params }));
  }
  private post<T>(path: string, body: unknown, params?: Record<string, string>) {
    return firstValueFrom(this.http.post<T>(this.base + path, body, { params }));
  }
  private put<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.put<T>(this.base + path, body));
  }
  private patch<T>(path: string, body: unknown, params?: Record<string, string>) {
    return firstValueFrom(this.http.patch<T>(this.base + path, body, { params }));
  }
  private del(path: string) {
    return firstValueFrom(this.http.delete<void>(this.base + path));
  }

  // auth
  authConfig() { return this.get<{ google_client_id: string; dev_login: boolean }>('/auth/config'); }
  googleLogin(credential: string) { return this.post<TokenOut>('/auth/google', { credential }); }
  devLogin(email: string, name: string) { return this.post<TokenOut>('/auth/dev', { email, name }); }
  me() { return this.get<User>('/auth/me'); }

  // plans
  plans() { return this.get<Plan[]>('/plans'); }
  createPlan(body: PlanIn) { return this.post<Plan>('/plans', body); }
  updatePlan(id: string, body: PlanIn) { return this.put<Plan>(`/plans/${id}`, body); }
  deletePlan(id: string) { return this.del(`/plans/${id}`); }
  starters() { return this.get<Starter[]>('/plans/starters'); }
  fromStarter(key: string, start?: string) {
    return this.post<Plan>(`/plans/starters/${key}`, {}, start ? { start } : undefined);
  }
  exportPlan(id: string) { return this.get<PlanExport>(`/plans/${id}/export`); }
  importPlan(body: PlanExport) { return this.post<Plan>('/plans/import', body); }
  summary(id: string) { return this.get<Summary>(`/plans/${id}/summary`, { today: ymd() }); }

  // items
  items(planId: string) { return this.get<Item[]>(`/plans/${planId}/items`); }
  addItem(planId: string, body: Partial<Item>) { return this.post<Item>(`/plans/${planId}/items`, body); }
  updateItem(id: string, body: Partial<Item>) { return this.patch<Item>(`/items/${id}`, body, { today: ymd() }); }
  deleteItem(id: string) { return this.del(`/items/${id}`); }

  // logs
  log(planId: string, day: string) { return this.get<DayLog>(`/plans/${planId}/logs/${day}`); }
  saveLog(planId: string, day: string, body: Omit<DayLog, 'day'>) {
    return this.put<DayLog>(`/plans/${planId}/logs/${day}`, body);
  }

  // cards
  cards(planId: string, due = false) {
    return this.get<Card[]>(`/plans/${planId}/cards`, { due, today: ymd() });
  }
  addCard(planId: string, body: Partial<Card>) {
    return this.post<Card>(`/plans/${planId}/cards`, body, { today: ymd() });
  }
  review(id: string, result: 'got' | 'forgot') {
    return this.post<Card>(`/cards/${id}/review`, { result, today: ymd() });
  }
  deleteCard(id: string) { return this.del(`/cards/${id}`); }
}
