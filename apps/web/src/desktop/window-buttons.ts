import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Icon } from '../app/shared/icon';
import { bridge } from './bridge';

/** A pantalla completa no hay barra de Windows: Franx pone sus botones. En ventana solo ofrece volver. */
@Component({
  selector: 'fx-window-buttons',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  styles: `
    :host { display: flex; gap: 2px; padding-left: 8px; border-left: 1px solid var(--line-2); }
    button { width: 38px; height: 38px; border: 0; border-radius: 999px; background: transparent; color: var(--text-2); }
    button:hover { background: var(--hover); color: var(--text); }
    .close:hover { background: var(--rose); color: #fff; }
  `,
  template: `
    @if (full()) {
      <button type="button" class="fx-center" (click)="act('minimize')" aria-label="Minimizar" title="Minimizar"><fx-icon name="minus" [size]="17" /></button>
      <button type="button" class="fx-center" (click)="act('fullscreen')" aria-label="Salir de pantalla completa" title="Salir de pantalla completa (F11)"><fx-icon name="shrink" [size]="16" /></button>
      <button type="button" class="fx-center close" (click)="act('close')" aria-label="Cerrar Franx" title="Cerrar Franx"><fx-icon name="x" [size]="17" /></button>
    } @else {
      <button type="button" class="fx-center" (click)="act('fullscreen')" aria-label="Pantalla completa" title="Pantalla completa (F11)"><fx-icon name="expand" [size]="16" /></button>
    }
  `,
})
export class WindowButtons {
  readonly full = signal(true);

  constructor() {
    void bridge.window('state').then((on) => this.full.set(!!on));
    bridge.onFullScreen((on) => this.full.set(on));
  }

  act(action: 'minimize' | 'fullscreen' | 'close'): void { void bridge.window(action); }
}
