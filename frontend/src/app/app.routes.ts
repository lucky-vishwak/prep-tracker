import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth';
import { Shell } from './layout/shell';

export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./features/login/login.page').then(m => m.LoginPage), title: 'Sign in · Prep tracker' },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      { path: 'dashboard', loadComponent: () => import('./features/dashboard/dashboard.page').then(m => m.DashboardPage), title: 'Dashboard · Prep tracker' },
      { path: 'board', loadComponent: () => import('./features/board/board.page').then(m => m.BoardPage), title: 'Plan board · Prep tracker' },
      { path: 'revision', loadComponent: () => import('./features/revision/revision.page').then(m => m.RevisionPage), title: 'Revision · Prep tracker' },
      { path: 'plans', loadComponent: () => import('./features/plans/plans.page').then(m => m.PlansPage), title: 'Plans · Prep tracker' },
      { path: 'settings/:section', loadComponent: () => import('./features/settings/settings.page').then(m => m.SettingsPage), title: 'Settings · Prep tracker' },
      { path: 'settings', pathMatch: 'full', redirectTo: 'settings/llm' },
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
