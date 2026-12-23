import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { Ai } from '../../core/ai';
import { AiPanel } from '../../core/ai-panel';
import { AuthService } from '../../core/auth';
import { ExportService } from '../../core/export';
import { ApiError } from '../../core/memory-repo';
import { takeShared } from '../../core/share';
import { FranxStore } from '../../core/franx-store';
import { Tab } from '../../core/models';
import { ThemeService, Viewport } from '../../core/theme';
import { UpdateButton, Updates } from '../../core/updates';
import { WindowButtons } from '../../core/window-buttons';
import { Omnibox } from '../capture/omnibox';
import { ChatPanel } from '../chat/chat-panel';
import { EvidencePanel } from '../evidence/evidence-panel';
import { Lightbox } from '../evidence/lightbox';
import { MemoryPanel } from '../memory/memory-panel';
import { Welcome } from '../onboarding/welcome';
import { NotebookHome } from '../notebooks/notebook-home';
import { NotebookPicker } from '../notebooks/notebook-picker';
import { Icon, IconName } from '../../shared/icon';
import { Mark } from '../../shared/mark';

const FILES_LIMIT = 1024 ** 3;
const DB_LIMIT = 500 * 1024 ** 2;
const WARN_PCT = 80;
/** App instalada: aviso cuando al disco le queda menos de 1 GB. */
const LOW_DISK = 1024 ** 3;
const gb = (b: number) => (b / 1024 ** 3).toFixed(1).replace('.', ',') + ' GB';
const mb = (b: number) => { const v = b / 1024 ** 2; return (v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v)) + ' MB'; };

@Component({
  selector: 'fx-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, Icon, Mark, Omnibox, MemoryPanel, ChatPanel, EvidencePanel, Lightbox, Welcome, NotebookHome, NotebookPicker, WindowButtons, UpdateButton, AiPanel],
  host: { '(document:click)': 'closeMenu($event)', '(document:keydown.escape)': 'closeMenu($event)' },
  styleUrl: './workspace.css',
  templateUrl: './workspace.html',
})
export class Workspace {
  readonly store = inject(FranxStore);
  readonly theme = inject(ThemeService);
  readonly vp = inject(Viewport);
  readonly auth = inject(AuthService);
  readonly ai = inject(Ai);
  readonly updates = inject(Updates);
  readonly desktop = environment.desktop;
  private readonly exporter = inject(ExportService);
  readonly menuOpen = signal(false);
  /** Web: plan gratuito de Supabase, archivos (1 GB) y base (500 MB). App instalada: disco de la computadora. */
  readonly meters = computed(() => {
    const u = this.store.usage();
    if (this.desktop) {
      const used = (u?.files ?? 0) + (u?.db ?? 0);
      const free = u?.free ?? 0;
      const pct = u ? Math.round((used / (used + free || 1)) * 1000) / 10 : 0;
      return [{ label: 'Espacio', pct, warn: !!u && free < LOW_DISK, text: u ? `${mb(used)} · ${gb(free)} libres` : '…' }];
    }
    const row = (label: string, used: number | undefined, limit: number, limitText: string) => {
      const pct = used == null ? 0 : Math.min(100, Math.round((used / limit) * 1000) / 10);
      return { label, pct, warn: pct >= WARN_PCT, text: used == null ? '…' : `${mb(used)} de ${limitText}` };
    };
    return [row('Archivos', u?.files, FILES_LIMIT, '1 GB'), row('Base de datos', u?.db, DB_LIMIT, '500 MB')];
  });
  readonly lowSpace = computed(() => this.meters().some((m) => m.warn));

  constructor() {
    // Carga la memoria y luego guarda lo que se haya compartido desde otra app (Android).
    void this.store.load().then(() => takeShared(this.store));
  }

  /** Texto de progreso mientras se arma el .zip (null = no exportando). */
  readonly exporting = signal<string | null>(null);

  async exportMemory(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set('Preparando…');
    try {
      const saved = await this.exporter.download((t) => this.exporting.set(t));
      this.menuOpen.set(false);
      if (this.desktop && saved) this.store.say('Listo: tu respaldo quedó guardado. Guárdalo también fuera de esta computadora.');
    } catch (e) {
      this.store.say(e instanceof ApiError ? e.message : 'No pude exportar tu memoria. Inténtalo de nuevo.');
    } finally {
      this.exporting.set(null);
    }
  }

  /** Texto de progreso mientras se importa un respaldo (null = no importando). Solo en la app. */
  readonly importing = signal<string | null>(null);

  async importMemory(): Promise<void> {
    if (this.importing()) return;
    this.importing.set('Preparando…');
    try {
      const done = await this.exporter.restore((t) => this.importing.set(t));
      this.menuOpen.set(false);
      if (done) {
        await this.store.load();
        this.store.say(done);
      }
    } catch (e) {
      this.store.say(e instanceof ApiError ? e.message : 'No pude importar ese respaldo.');
    } finally {
      this.importing.set(null);
    }
  }

  openAi(): void {
    this.menuOpen.set(false);
    this.ai.open.set(true);
  }

  checkUpdates(): void {
    this.menuOpen.set(false);
    void this.updates.check(true);
  }

  signOut(): void {
    this.menuOpen.set(false);
    void this.auth.signOut();
  }

  /** Cierra el menú al tocar fuera o con Escape. */
  toggleMenu(): void {
    const next = !this.menuOpen();
    this.menuOpen.set(next);
    if (next) void this.store.refreshStorage();
  }

  closeMenu(e: Event): void {
    if (e instanceof KeyboardEvent || !(e.target as HTMLElement).closest('.menu')) this.menuOpen.set(false);
  }

  readonly tabs: { key: Tab; label: string; icon: IconName }[] = [
    { key: 'mem', label: 'Memoria', icon: 'layers' },
    { key: 'chat', label: 'Preguntar', icon: 'chat' },
    { key: 'ev', label: 'Evidencia', icon: 'shield' },
  ];

  readonly modeCls = computed(() => {
    const s = this.store;
    if (this.vp.mobile()) return 'm-mob tab-' + s.tab();
    return 'm-desk' + (s.memOpen() ? '' : ' mem-closed') + (s.evOpen() ? '' : ' ev-closed');
  });

  readonly lightboxItem = computed(() => {
    const id = this.store.lightboxId();
    const it = id ? this.store.byId().get(id) : null;
    return it?.imageUrl ? it : null;
  });

  openWelcome(): void {
    this.store.welcome.set(true);
  }

}
