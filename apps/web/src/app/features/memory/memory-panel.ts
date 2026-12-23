import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FranxStore } from '../../core/franx-store';
import { BADGE, Filter, MemoryItem } from '../../core/models';
import { host, relativeTime } from '../../core/text';
import { environment } from '../../../environments/environment';
import { Icon } from '../../shared/icon';

const FILTERS: [Filter, string][] = [['all', 'Todos'], ['img', 'Imágenes'], ['url', 'Enlaces'], ['note', 'Notas'], ['doc', 'Docs']];

@Component({
  selector: 'fx-memory-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'fx-panel p-mem', role: 'region', 'aria-label': 'Mi Memoria', '(document:click)': 'closeMove($event)', '(document:keydown.escape)': 'moveFor.set(null)' },
  styleUrl: './memory-panel.css',
  templateUrl: './memory-panel.html',
})
export class MemoryPanel {
  readonly store = inject(FranxStore);
  readonly badge = BADGE;
  readonly desktop = environment.desktop;
  readonly filters = computed(() => FILTERS.map(([key, label]) => ({ key, label, count: this.store.counts()[key] })));
  /** Recuerdo con el menú "Mover a…" abierto. */
  readonly moveFor = signal<string | null>(null);
  readonly otherNotebooks = computed(() => this.store.notebooks().filter((n) => n.id !== this.store.notebookId()));

  closeMove(e: Event): void {
    if (this.moveFor() && !(e.target as HTMLElement).closest('.mv, .mv-pop')) this.moveFor.set(null);
  }

  when(it: MemoryItem): string {
    return relativeTime(it.createdAt);
  }

  /** Una línea de vista previa: el dominio, o la primera línea útil del texto. */
  snippet(it: MemoryItem): string {
    if (it.type === 'url') return host(it.url);
    if (it.type === 'doc') return it.status === 'indexing' ? 'Leyendo el documento…' : it.fileName ?? '';
    if (it.status === 'indexing' && it.type === 'img') return 'Extrayendo texto con OCR…';
    const lines = it.content.split('\n');
    return (it.type === 'img' && lines[0]?.startsWith('$ ') ? lines[2] : lines[0]) ?? '';
  }
}
