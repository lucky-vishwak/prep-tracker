import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.interceptor';
import { Shell } from './shell';

export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/login').then(m => m.LoginPage), title: 'Sign in · Prep tracker' },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      { path: 'dashboard', loadComponent: () => import('./pages/dashboard').then(m => m.DashboardPage), title: 'Dashboard · Prep tracker' },
      { path: 'board', loadComponent: () => import('./pages/board').then(m => m.BoardPage), title: 'Plan board · Prep tracker' },
      { path: 'revision', loadComponent: () => import('./pages/revision').then(m => m.RevisionPage), title: 'Revision · Prep tracker' },
      { path: 'plans', loadComponent: () => import('./pages/plans').then(m => m.PlansPage), title: 'Plans · Prep tracker' },
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
