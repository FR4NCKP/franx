import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, signal, viewChild } from '@angular/core';
import { environment } from '../../../environments/environment';
import { Ai } from '../../core/ai';
import { FranxStore } from '../../core/franx-store';
import { ChatMessage } from '../../core/models';
import { clock, parseAnswer, relativeTime } from '../../core/text';
import { Icon } from '../../shared/icon';
import { Mark } from '../../shared/mark';

@Component({
  selector: 'fx-chat-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Mark],
  host: {
    class: 'fx-panel p-chat', role: 'region', 'aria-label': 'Preguntar a Franx',
    '(document:click)': 'closeHistory($event)', '(document:keydown.escape)': 'historyOpen.set(false)',
  },
  styleUrl: './chat-panel.css',
  templateUrl: './chat-panel.html',
})
export class ChatPanel {
  readonly store = inject(FranxStore);
  readonly ai = inject(Ai);
  readonly desktop = environment.desktop;
  readonly question = signal('');
  readonly historyOpen = signal(false);
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  readonly views = computed(() =>
    this.store.messages().map((m) => ({
      m,
      time: clock(m.createdAt),
      segs: m.role === 'assistant' ? parseAnswer(m.content, new Set(m.sources.map((s) => s.n))) : [],
      active: this.store.activeMsgId() === m.id && !this.store.previewId(),
    })));

  readonly steps = computed(() => {
    const labels = ['Entendiendo tu pregunta…', 'Buscando en ' + this.store.items().length + ' recuerdos (BM25 + vectores)', 'Ordenando y verificando las citas'];
    const at = this.store.thinkStep();
    return labels.map((label, i) => ({ label, cls: i < at ? 'is-done' : i === at ? 'is-now' : '' }));
  });

  constructor() {
    // Mantiene el final del chat a la vista mientras llegan mensajes o palabras.
    afterRenderEffect(() => {
      this.store.messages();
      this.store.thinking();
      const el = this.scroller().nativeElement;
      el.scrollTop = el.scrollHeight;
    });
  }

  send(q = this.question()): void {
    if (!q.trim() || this.store.busy()) return;
    void this.store.ask(q);
    this.question.set('');
  }

  open(id: string): void {
    this.historyOpen.set(false);
    void this.store.openConversation(id);
  }

  when(ts: number): string {
    return relativeTime(ts);
  }

  closeHistory(e: Event): void {
    if (!(e.target as HTMLElement).closest('.hist')) this.historyOpen.set(false);
  }

  meta(m: ChatMessage): string {
    if (m.streaming) return 'escribiendo…';
    const n = m.sources.length;
    return (n ? n + (n === 1 ? ' fuente' : ' fuentes') : 'sin fuentes') + (m.latencyMs != null ? ' · ' + m.latencyMs + ' ms' : '');
  }

  citeFocused(active: boolean, n: number): boolean {
    if (!active) return false;
    const f = this.store.focus();
    return f === n || (f == null && this.store.flashN() === n);
  }

  plural(n: number): string {
    return n + (n === 1 ? ' fuente' : ' fuentes');
  }
}
