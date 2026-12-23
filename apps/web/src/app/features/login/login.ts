import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth';
import { Icon } from '../../shared/icon';
import { Mark } from '../../shared/mark';

/**
 * Entrada con un código de un solo uso enviado a mi correo (sin contraseña ni enlace).
 * Sirve igual en cualquier navegador y en la app instalada. No hay registro: solo el dueño tiene cuenta.
 */
@Component({
  selector: 'fx-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Mark],
  styleUrl: './login.css',
  template: `
    <main class="card fx-msg">
      <div class="brand">
        <fx-mark [box]="42" [icon]="24" [radius]="14" [glow]="true" />
        <span class="brand-name">Franx</span>
      </div>

      @if (state() === 'sent') {
        <div class="sent fx-msg">
          <h1 class="title">Escribe tu código</h1>
          <p class="text" role="status">Si <strong>{{ email() }}</strong> tiene acceso a Franx, te llegó un correo con un código. Escríbelo aquí.</p>
          <form class="form" (submit)="$event.preventDefault(); enter()">
            <label for="fx-code" class="sr-only">Código del correo</label>
            <div class="field">
              <input #codeField id="fx-code" class="fx-input input code fx-mono" type="text" inputmode="numeric" autocomplete="one-time-code"
                maxlength="10" [value]="code()" (input)="onCode(codeField.value)" placeholder="Código" [disabled]="checking()">
              <button type="submit" class="fx-save go" [disabled]="checking() || code().length < 6">
                {{ checking() ? 'Entrando…' : 'Entrar' }}<fx-icon name="arrow-right" [size]="15" [stroke]="2.6" />
              </button>
            </div>
            @if (codeError(); as err) { <p class="msg" role="alert">{{ err }}</p> }
          </form>
          <div class="row">
            <button type="button" class="fx-ghost again" (click)="reset()">Usar otro correo</button>
            <button type="button" class="fx-ghost again" (click)="send()" [disabled]="resending()">{{ resending() ? 'Enviando…' : 'Enviar otro código' }}</button>
          </div>
        </div>
      } @else {
        <h1 class="title">Hola de nuevo</h1>
        <p class="text">Te envío un código a tu correo para entrar, sin contraseña.</p>
        <form class="form" (submit)="$event.preventDefault(); send()">
          <label for="fx-email" class="sr-only">Tu correo</label>
          <div class="field">
            <input #f id="fx-email" class="fx-input input" type="email" autocomplete="email" required
              [value]="email()" (input)="email.set(f.value)" placeholder="tu@correo.com" [disabled]="state() === 'sending'">
            <button type="submit" class="fx-save go" [disabled]="state() === 'sending'">
              {{ state() === 'sending' ? 'Enviando…' : 'Enviar código' }}<fx-icon name="arrow-right" [size]="15" [stroke]="2.6" />
            </button>
          </div>
          @if (state() === 'wait') {
            <p class="msg" role="alert">Ya pediste varios códigos seguidos. Usa el último que te llegó o vuelve a intentarlo en unos minutos.</p>
          } @else if (state() === 'error') {
            <p class="msg" role="alert">No pude enviar el código. Revisa tu conexión e inténtalo otra vez.</p>
          }
        </form>
      }
    </main>
  `,
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly codeField = viewChild<ElementRef<HTMLInputElement>>('codeField');

  readonly email = signal('');
  readonly state = signal<'idle' | 'sending' | 'sent' | 'wait' | 'error'>('idle');
  readonly code = signal('');
  readonly checking = signal(false);
  readonly resending = signal(false);
  readonly codeError = signal<string | null>(null);

  async send(): Promise<void> {
    const email = this.email().trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || this.state() === 'sending' || this.resending()) return;
    const again = this.state() === 'sent';
    if (again) this.resending.set(true); else this.state.set('sending');
    const r = await this.auth.sendCode(email);
    this.resending.set(false);
    if (again && r !== 'sent') { this.codeError.set(r === 'wait' ? 'Espera unos minutos antes de pedir otro código.' : 'No pude enviar el código.'); return; }
    this.state.set(r);
    this.code.set('');
    this.codeError.set(again ? null : this.codeError());
    if (r === 'sent') setTimeout(() => this.codeField()?.nativeElement.focus(), 50);
  }

  onCode(raw: string): void {
    this.code.set(raw.replace(/\D/g, ''));
    this.codeError.set(null);
  }

  async enter(): Promise<void> {
    if (this.checking() || this.code().length < 6) return;
    this.checking.set(true);
    const r = await this.auth.verifyCode(this.email().trim().toLowerCase(), this.code());
    this.checking.set(false);
    if (r === 'ok') { void this.router.navigateByUrl('/'); return; }
    this.codeError.set(r === 'invalid'
      ? 'Código incorrecto o vencido. Revisa el último correo o pide otro código.'
      : 'No pude comprobar el código. Revisa tu conexión.');
  }

  reset(): void {
    this.state.set('idle');
    this.code.set('');
    this.codeError.set(null);
  }
}
