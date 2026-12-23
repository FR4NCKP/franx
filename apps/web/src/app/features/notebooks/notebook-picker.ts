import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { FranxStore } from '../../core/franx-store';
import { Icon } from '../../shared/icon';

/** Selector de cuaderno en la cabecera: cambiar, crear, renombrar y borrar. */
@Component({
  selector: 'fx-notebook-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { '(document:click)': 'outside($event)', '(document:keydown.escape)': 'close()' },
  styles: `
    :host { position: relative; display: block; min-width: 0; }
    .pick { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 26px; margin-top: 2px; padding: 0 8px 0 9px;
      border: 1px solid var(--line-2); border-radius: 999px; background: var(--panel-2); color: var(--text-2); font-size: 12.5px; font-weight: 700; }
    .pick:hover, .pick[aria-expanded='true'] { background: var(--brand-soft); color: var(--brand-ink); border-color: transparent; }
    .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .pop { position: absolute; top: calc(100% + 8px); left: 0; z-index: 40; width: 270px; max-width: calc(100vw - 32px); padding: 6px;
      border-radius: var(--blob-1); background: var(--panel); border: 1px solid var(--line-2); box-shadow: 0 18px 44px rgba(20,32,18,.18); }
    .label { padding: 8px 12px 6px; font-size: 11px; font-weight: 700; color: var(--text-3); }
    .list { max-height: 260px; overflow-y: auto; }
    .row { width: 100%; min-height: 40px; padding: 0 12px; display: flex; align-items: center; gap: 10px; border: 0; border-radius: 14px;
      background: transparent; color: var(--text); font-size: 13px; font-weight: 600; text-align: left; }
    .row:hover:not(:disabled) { background: var(--hover); }
    .row.is-on { background: var(--brand-soft); color: var(--brand-ink); }
    .row:disabled { color: var(--text-3); cursor: default; }
    .row .name { flex: 1; min-width: 0; }
    .danger:hover:not(:disabled) { background: var(--danger-soft); color: var(--danger-ink); }
    .sep { height: 1px; margin: 6px 4px; background: var(--line); }
    .form { display: flex; gap: 6px; padding: 4px; }
    .input { flex: 1; min-width: 0; height: 38px; padding: 0 12px; border-radius: 999px; border: 1.5px solid var(--line-2); background: var(--panel-2); font-size: 13px; }
    .input:focus { border-color: var(--brand); outline: none; }
    .ok { height: 38px; padding: 0 14px; border: 0; border-radius: 999px; font-size: 12.5px; font-weight: 700; }
  `,
  template: `
    <button type="button" class="pick" (click)="toggle()" aria-haspopup="menu" [attr.aria-expanded]="open()"
      [attr.aria-label]="'Cuaderno: ' + (store.notebook()?.name ?? '') + '. Cambiar de cuaderno'" title="Cambiar de cuaderno">
      <fx-icon name="book" [size]="14" [stroke]="2" />
      <span class="name">{{ store.notebook()?.name ?? '…' }}</span>
      <fx-icon name="chevron-down" [size]="13" [stroke]="2.4" />
    </button>
    @if (open()) {
      <div class="pop fx-msg" role="menu">
        <div class="label">Tus cuadernos</div>
        <div class="list fx-scroll">
          @for (nb of store.notebooks(); track nb.id) {
            <button type="button" class="row" role="menuitemradio" [class.is-on]="nb.id === store.notebookId()"
              [attr.aria-checked]="nb.id === store.notebookId()" (click)="pick(nb.id)">
              <fx-icon name="book" [size]="15" /><span class="name">{{ nb.name }}</span>
              @if (nb.id === store.notebookId()) { <fx-icon name="check" [size]="15" [stroke]="2.4" /> }
            </button>
          }
        </div>
        <div class="sep"></div>
        @if (mode() === 'list') {
          <button type="button" class="row" role="menuitem" (click)="startNew()"><fx-icon name="plus" [size]="15" />Nuevo cuaderno</button>
          <button type="button" class="row" role="menuitem" (click)="startRename()"><fx-icon name="pen" [size]="15" />Renombrar “{{ store.notebook()?.name }}”</button>
          <button type="button" class="row danger" role="menuitem" (click)="remove()" [disabled]="store.notebooks().length <= 1 || busy()"
            [title]="store.notebooks().length <= 1 ? 'Necesitas al menos un cuaderno' : ''">
            <fx-icon name="trash" [size]="15" />Borrar este cuaderno
          </button>
        } @else {
          <form class="form" (submit)="$event.preventDefault(); save(field.value)">
            <input #field class="input" maxlength="60" [value]="mode() === 'rename' ? (store.notebook()?.name ?? '') : ''"
              [attr.aria-label]="mode() === 'new' ? 'Nombre del cuaderno nuevo' : 'Nuevo nombre del cuaderno'"
              [placeholder]="mode() === 'new' ? 'Ej.: Universidad' : 'Nombre'" (keydown.escape)="$event.stopPropagation(); mode.set('list')" />
            <button type="submit" class="ok fx-save" [disabled]="busy()">{{ mode() === 'new' ? 'Crear' : 'Guardar' }}</button>
          </form>
        }
      </div>
    }
  `,
})
export class NotebookPicker {
  readonly store = inject(FranxStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly open = signal(false);
  readonly mode = signal<'list' | 'new' | 'rename'>('list');
  readonly busy = signal(false);

  toggle(): void {
    this.open.set(!this.open());
    this.mode.set('list');
  }

  close(): void {
    this.open.set(false);
    this.mode.set('list');
  }

  outside(e: Event): void {
    // composedPath: el botón pulsado puede haber salido del DOM al cambiar de modo.
    if (!e.composedPath().includes(this.host.nativeElement)) this.close();
  }

  pick(id: string): void {
    this.close();
    void this.store.openNotebook(id);
  }

  startNew(): void { this.mode.set('new'); this.focusField(); }
  startRename(): void { this.mode.set('rename'); this.focusField(); }

  async save(value: string): Promise<void> {
    if (!value.trim() || this.busy()) return;
    this.busy.set(true);
    const ok = this.mode() === 'new'
      ? await this.store.createNotebook(value)
      : await this.store.renameNotebook(this.store.notebookId()!, value);
    this.busy.set(false);
    if (ok) this.close();
  }

  async remove(): Promise<void> {
    const nb = this.store.notebook();
    if (!nb || this.busy()) return;
    this.busy.set(true);
    try {
      const s = await this.store.notebookStats(nb.id);
      const msg = `¿Borrar el cuaderno “${nb.name}”?\n\nSe borrarán ${s.items} ${s.items === 1 ? 'recuerdo' : 'recuerdos'} y ${s.conversations} ${s.conversations === 1 ? 'conversación' : 'conversaciones'}. No se puede deshacer.`;
      if (confirm(msg)) { this.close(); await this.store.deleteNotebook(nb.id); }
    } catch {
      this.store.say('No pude revisar el cuaderno. Inténtalo de nuevo.');
    } finally {
      this.busy.set(false);
    }
  }

  private focusField(): void {
    setTimeout(() => this.host.nativeElement.querySelector<HTMLInputElement>('.input')?.select());
  }
}
