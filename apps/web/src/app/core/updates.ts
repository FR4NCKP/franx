import { ChangeDetectionStrategy, Component, Injectable, signal } from '@angular/core';

/** La web siempre está al día: las actualizaciones solo existen en la app instalada (src/desktop/updates.ts). */
@Injectable({ providedIn: 'root' })
export class Updates {
  readonly current = signal('');
  readonly next = signal<{ version: string; size: number } | null>(null);
  readonly checking = signal(false);
  async check(_asked = false): Promise<void> {}
}

@Component({ selector: 'fx-update-button', changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class UpdateButton {}
