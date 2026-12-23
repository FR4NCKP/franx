import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { FranxStore } from '../../core/franx-store';
import { Notebook } from '../../core/models';
import { Icon } from '../../shared/icon';

const TINTS = ['mint', 'sun', 'sky', 'rose'];
const DATE = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });

/** Pantalla inicial: todos los cuadernos, para elegir con cuál trabajar. */
@Component({
  selector: 'fx-notebook-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { role: 'main', '(document:click)': 'outside($event)', '(document:keydown.escape)': 'reset()' },
  styleUrl: './notebook-home.css',
  templateUrl: './notebook-home.html',
})
export class NotebookHome {
  readonly store = inject(FranxStore);
  readonly desktop = environment.desktop;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Id del cuaderno con el menú abierto. */
  readonly menuFor = signal<string | null>(null);
  /** Qué nombre se está escribiendo: el de uno nuevo o el de un cuaderno (su id). */
  readonly editing = signal<string | null>(null);
  readonly busy = signal(false);

  tint(i: number): string { return TINTS[i % TINTS.length]; }

  about(nb: Notebook): string {
    const n = nb.items === 0 ? 'Vacío' : nb.items === 1 ? '1 recuerdo' : `${nb.items} recuerdos`;
    return `${n} · ${DATE.format(nb.createdAt)}`;
  }

  /** La planta echa más hojas cuantos más recuerdos hay: 1, 2, 4, 8… hasta ocho hojas. */
  leaves(nb: Notebook): { x: number; y: number; side: 1 | -1 }[] {
    const n = nb.items ? Math.min(8, 1 + Math.floor(Math.log2(nb.items))) : 0;
    return Array.from({ length: n }, (_, i) => ({ x: 40 + Math.sin(i / 1.6) * 2.5, y: 86 - i * 9.8, side: i % 2 ? -1 : 1 }));
  }

  edit(what: string): void {
    this.menuFor.set(null);
    this.editing.set(what);
    setTimeout(() => this.host.nativeElement.querySelector<HTMLInputElement>('.input')?.select());
  }

  async save(name: string): Promise<void> {
    const what = this.editing();
    if (!what || !name.trim() || this.busy()) return;
    this.busy.set(true);
    const ok = what === 'new' ? await this.store.createNotebook(name) : await this.store.renameNotebook(what, name);
    this.busy.set(false);
    if (ok) this.editing.set(null);
  }

  async remove(nb: Notebook): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    await this.store.deleteNotebook(nb.id);
    this.busy.set(false);
    this.menuFor.set(null);
  }

  reset(): void {
    this.menuFor.set(null);
    this.editing.set(null);
  }

  /** Tocar fuera cierra el menú o deja de editar el nombre. */
  outside(e: Event): void {
    if (!e.composedPath().some((n) => n instanceof HTMLElement && n.matches('.more, .pop, .form, .new'))) this.reset();
  }
}
