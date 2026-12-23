import { Injectable, computed, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Session, createClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

/** Cliente único de Supabase. La sesión se guarda en el navegador y se renueva sola. */
export const supabase = createClient(environment.supabaseUrl, environment.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly router = inject(Router);
  readonly session = signal<Session | null>(null);
  readonly email = computed(() => this.session()?.user.email ?? '');
  /** Se resuelve cuando ya se leyó la sesión guardada (o el ?code= del enlace mágico). */
  readonly ready: Promise<void>;

  constructor() {
    this.ready = supabase.auth.getSession().then(({ data }) => this.session.set(data.session));
    supabase.auth.onAuthStateChange((event, session) => {
      this.session.set(session);
      if (event === 'SIGNED_OUT') void this.router.navigate(['/login']);
    });
  }

  /**
   * Envía el código de un solo uso a mi correo. shouldCreateUser: false = nunca crea cuentas,
   * aunque el registro quedara abierto por error en el panel.
   */
  async sendCode(email: string): Promise<'sent' | 'wait' | 'error'> {
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (!error) return 'sent';
    if (error.status === 429) return 'wait';
    // Un correo sin acceso también da error; respondemos igual que si se hubiera enviado
    // para no revelar cuál es el correo del dueño.
    return error.status && error.status < 500 ? 'sent' : 'error';
  }

  /** Entra con el código del correo. Funciona en cualquier navegador y en la app instalada. */
  async verifyCode(email: string, code: string): Promise<'ok' | 'invalid' | 'error'> {
    const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });
    if (!error) return 'ok';
    return error.status && error.status < 500 ? 'invalid' : 'error';
  }

  async signOut(): Promise<void> {
    await supabase.auth.signOut();
  }
}

/** Solo deja pasar con sesión iniciada. */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router); // inject() solo funciona antes del primer await
  await auth.ready;
  return auth.session() ? true : router.parseUrl('/login');
};

/** La pantalla de entrada no tiene sentido si ya hay sesión. */
export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready;
  return auth.session() ? router.parseUrl('/') : true;
};
