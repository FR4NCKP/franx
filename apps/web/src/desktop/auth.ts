import { Injectable, inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

/** En la app instalada no hay cuentas: se entra directo. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly email = () => '';
  async sendCode(_email: string): Promise<'sent' | 'wait' | 'error'> { return 'error'; }
  async verifyCode(_email: string, _code: string): Promise<'ok' | 'invalid' | 'error'> { return 'error'; }
  async signOut(): Promise<void> { /* no hay sesión que cerrar */ }
}

export const authGuard: CanActivateFn = () => true;
export const guestGuard: CanActivateFn = () => inject(Router).parseUrl('/');
