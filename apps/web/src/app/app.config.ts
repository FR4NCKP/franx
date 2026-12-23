import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth';

const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], title: 'Entrar · Franx', loadComponent: () => import('./features/login/login').then((m) => m.Login) },
  { path: '', canActivate: [authGuard], title: 'Franx · Segundo Cerebro', loadComponent: () => import('./features/workspace/workspace').then((m) => m.Workspace) },
  { path: '**', redirectTo: '' },
];

export const appConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners(), provideRouter(routes)],
};
