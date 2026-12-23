import { Injectable, computed, signal } from '@angular/core';

/** Elegir la IA solo existe en la app instalada (src/desktop/ai.ts). En la web la pone el servidor. */
@Injectable({ providedIn: 'root' })
export class Ai {
  readonly open = signal(false);
  readonly missing = computed(() => false);
  readonly name = computed(() => '');
  readonly sees = computed(() => false);
}
