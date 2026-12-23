import { ChangeDetectionStrategy, Component, Injectable, computed, inject, signal } from '@angular/core';
import { FranxStore } from '../app/core/franx-store';
import { ApiError } from '../app/core/memory-repo';
import { Icon } from '../app/shared/icon';
import { call, run } from './bridge';

const EVERY = 6 * 3600_000;

/** Versiones nuevas de Franx: se buscan al abrir y cada 6 horas. Nada se descarga ni se instala sin pulsar el botón. */
@Injectable({ providedIn: 'root' })
export class Updates {
  private readonly store = inject(FranxStore);
  readonly current = signal('');
  readonly next = signal<{ version: string; size: number } | null>(null);
  readonly checking = signal(false);
  readonly step = signal<'new' | 'downloading' | 'ready' | 'installing'>('new');
  readonly pct = signal(0);

  constructor() {
    void call<{ version: string; updated: boolean }>('update.state').then((s) => {
      this.current.set(s.version);
      if (s.updated) this.store.say(`Listo: Franx se actualizó a la versión ${s.version}.`);
    });
    void this.check();
    setInterval(() => void this.check(), EVERY);
  }

  /** `asked`: la persona lo pidió desde el menú, así que siempre recibe una respuesta. */
  async check(asked = false): Promise<void> {
    if (this.checking()) return;
    this.checking.set(true);
    try {
      if (this.step() === 'new') this.next.set(await call('update.check'));
      const n = this.next();
      if (asked) this.store.say(n ? `Hay una versión nueva, la ${n.version}. Pulsa el botón de actualizar, arriba.` : `Ya tienes la última versión, la ${this.current()}.`);
    } catch (e) {
      if (asked) this.fail(e);
    } finally {
      this.checking.set(false);
    }
  }

  async download(): Promise<void> {
    this.store.notice.set(null);
    this.pct.set(0);
    this.step.set('downloading');
    try {
      await run('update.download', {}, (_t, pct) => this.pct.set(pct as number));
      this.step.set('ready');
    } catch (e) {
      this.step.set('new');
      this.fail(e);
    }
  }

  async install(): Promise<void> {
    if (!confirm(`Franx se cerrará para instalar la versión ${this.next()!.version} y volverá a abrirse sola. Puede tardar uno o dos minutos.\n\nTus recuerdos se conservan.`)) return;
    this.step.set('installing');
    try { await call('update.install'); } catch (e) {
      this.step.set('ready');
      this.fail(e);
    }
  }

  private fail(e: unknown): void { this.store.say(e instanceof ApiError ? e.message : 'No se pudo actualizar Franx. Inténtalo otra vez.'); }
}

/** Aparece arriba solo cuando hay una versión nueva. */
@Component({
  selector: 'fx-update-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  styles: `
    :host { display: block; }
    button { position: relative; overflow: hidden; width: 100%; height: 44px; padding: 0 18px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 999px; background: var(--sun-soft); color: var(--sun-ink); font-size: 13px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
    button:hover { filter: brightness(1.04) saturate(1.15); }
    button:disabled { cursor: progress; }
    .bar { position: absolute; inset: auto 0 0 0; height: 4px; background: currentColor; transform-origin: left; transition: transform .3s; }
  `,
  template: `
    <button type="button" [disabled]="busy()" (click)="u.step() === 'ready' ? u.install() : u.download()" [title]="title()">
      <fx-icon [name]="u.step() === 'ready' ? 'refresh' : 'download'" [size]="16" />{{ label() }}
      @if (u.step() === 'downloading') { <span class="bar" [style.transform]="'scaleX(' + u.pct() / 100 + ')'"></span> }
    </button>
  `,
})
export class UpdateButton {
  readonly u = inject(Updates);
  readonly busy = computed(() => this.u.step() === 'downloading' || this.u.step() === 'installing');
  readonly label = computed(() => ({ new: 'Actualizar Franx', downloading: `Descargando ${this.u.pct()} %`, ready: 'Instalar y reiniciar', installing: 'Instalando…' })[this.u.step()]);
  readonly title = computed(() => {
    const n = this.u.next();
    return n ? `Versión ${n.version} (tienes la ${this.u.current()}). Descarga de hasta ${Math.round(n.size / 1e6)} MB` : '';
  });
}
