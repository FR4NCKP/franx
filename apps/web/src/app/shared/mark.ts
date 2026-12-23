import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** El logo de Franx: una semilla musgo con la "F" en Fraunces y un brote verde hoja. */
@Component({
  selector: 'fx-mark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    '[style.width.px]': 'box()',
    '[style.height.px]': 'box()',
    '[style.font-size.px]': 'icon() * 1.15',
    '[style.box-shadow]': "glow() ? '0 8px 22px rgba(79,107,74,.28)' : null",
  },
  styles: `
    :host { position: relative; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
      background: var(--brand); color: var(--on-brand); border-radius: var(--seed); transform: rotate(-8deg);
      font-family: var(--font-display); font-weight: 600; line-height: 1; }
    .f { transform: rotate(8deg) translate(-1px, 1px); }
    .sprout { position: absolute; right: 13%; bottom: 15%; width: 28%; height: 28%; background: var(--on-brand);
      border-radius: 70% 0 70% 0; transform: rotate(8deg); opacity: .9; }
  `,
  template: `<span class="f">F</span>@if (dot()) {<span class="sprout"></span>}`,
})
export class Mark {
  readonly box = input(34);
  readonly icon = input(18);
  /** Se conserva por compatibilidad: la forma ahora es siempre semilla. */
  readonly radius = input(12);
  readonly dot = input(true);
  readonly glow = input(false);
}
