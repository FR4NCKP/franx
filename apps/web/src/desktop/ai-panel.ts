import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { Icon } from '../app/shared/icon';
// Desde core, como el resto de la app: importarlo de './ai' crearía una segunda copia del estado.
import { Ai, LocalStatus } from '../app/core/ai';

/** "Tu IA": elegir quién responde, con su clave y su modelo. */
@Component({
  selector: 'fx-ai-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fx-ai-title', '(document:keydown.escape)': 'ai.open.set(false)' },
  styleUrl: './ai-panel.css',
  templateUrl: './ai-panel.html',
})
export class AiPanel {
  readonly ai = inject(Ai);
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');

  readonly picked = signal(this.ai.state()?.provider ?? 'groq');
  readonly cur = computed(() => this.ai.state()?.providers.find((p) => p.id === this.picked()));
  readonly active = computed(() => this.ai.state()?.provider === this.picked());

  readonly key = signal('');
  readonly editing = signal(false);
  readonly confirming = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly ok = signal('');
  /** null = todavía mirando si Ollama está listo. */
  readonly local = signal<LocalStatus | null>(null);
  readonly pct = signal<number | null>(null);
  private pulling?: AbortController;

  constructor() {
    afterNextRender(() => this.box().nativeElement.focus());
    // Al cerrar, la descarga se detiene; al reintentar sigue desde donde quedó.
    inject(DestroyRef).onDestroy(() => this.pulling?.abort());
    if (this.picked() === 'local') void this.checkLocal();
  }

  pick(id: string): void {
    if (this.busy()) return;
    this.picked.set(id);
    this.reset();
    if (id === 'local') void this.checkLocal();
  }

  save(): Promise<void> {
    const p = this.cur()!;
    return this.try(async () => {
      await this.ai.saveKey(p.id, this.key());
      this.reset();
      this.ok.set(`Listo: ${p.name} responderá tus preguntas.`);
    });
  }

  use(): Promise<void> {
    const p = this.cur()!;
    return this.try(async () => {
      await this.ai.choose(p.id);
      this.ok.set(`Listo: ${p.name} responderá tus preguntas.`);
    });
  }

  model(value: string): Promise<void> { return this.try(() => this.ai.setModel(this.picked(), value)); }

  remove(): Promise<void> {
    return this.try(async () => {
      await this.ai.removeKey(this.picked());
      this.reset();
      this.ok.set('Clave borrada de esta computadora.');
    });
  }

  checkLocal(): Promise<void> {
    this.local.set(null);
    return this.try(async () => this.local.set(await this.ai.local()), () => this.local.set('stopped'));
  }

  async pull(): Promise<void> {
    const c = (this.pulling = new AbortController());
    this.pct.set(0);
    await this.try(async () => {
      try {
        await this.ai.pull((p) => this.pct.set(p), c.signal);
        this.local.set('ready');
      } catch (e) { if (!c.signal.aborted) throw e; }
    });
    this.pct.set(null);
  }
  cancelPull(): void { this.pulling?.abort(); }

  private reset(): void {
    this.key.set('');
    this.editing.set(false);
    this.confirming.set(false);
    this.error.set('');
    this.ok.set('');
  }

  private async try(fn: () => Promise<void>, failed?: () => void): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.ok.set('');
    try { await fn(); } catch (e) {
      failed?.();
      this.error.set(e instanceof Error ? e.message : 'Algo falló. Inténtalo otra vez.');
    } finally { this.busy.set(false); }
  }
}
