import { DOCUMENT, Injectable, computed, effect, inject, signal } from '@angular/core';
import { readPref, writePref } from './prefs';

export type Theme = 'light' | 'dark';

function media(query: string) {
  const mq = matchMedia(query);
  const s = signal(mq.matches);
  mq.addEventListener('change', () => s.set(mq.matches));
  return s.asReadonly();
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly html = inject(DOCUMENT).documentElement;
  private readonly sysDark = media('(prefers-color-scheme: dark)');
  /** null = seguir al sistema. */
  private readonly choice = signal<Theme | null>(this.saved());
  readonly theme = computed<Theme>(() => this.choice() ?? (this.sysDark() ? 'dark' : 'light'));

  constructor() {
    effect(() => {
      const t = this.theme();
      this.html.classList.toggle('th-light', t === 'light');
      this.html.classList.toggle('th-dark', t === 'dark');
    });
  }

  toggle(): void {
    const t: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.choice.set(t);
    writePref('franx-theme', t);
  }

  private saved(): Theme | null {
    const t = readPref('franx-theme');
    return t === 'light' || t === 'dark' ? t : null;
  }
}

@Injectable({ providedIn: 'root' })
export class Viewport {
  /** Móvil: menos de 760 px de ancho. */
  readonly mobile = media('(max-width: 759.98px)');
}
