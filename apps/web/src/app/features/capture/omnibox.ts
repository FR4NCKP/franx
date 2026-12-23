import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FranxStore } from '../../core/franx-store';
import { ACCEPT, Attachment, toAttachment } from '../../core/attachment';
import { ImageError } from '../../core/image';
import { detectType } from '../../core/text';
import { Icon, IconName } from '../../shared/icon';

const KIND: Record<string, { label: string; icon: IconName }> = {
  auto: { label: 'Auto', icon: 'sparkle' },
  img: { label: 'Captura', icon: 'image' },
  url: { label: 'Enlace', icon: 'link' },
  note: { label: 'Nota', icon: 'pen' },
  doc: { label: 'Documento', icon: 'file' },
};

/** Captura rápida: texto, URL, o pegar, arrastrar o adjuntar una captura o un documento. */
@Component({
  selector: 'fx-omnibox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: {
    class: 'fx-omni',
    '[class.fx-drag]': 'drag()',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'drag.set(false)',
    '(drop)': 'onDrop($event)',
    '(document:paste)': 'onDocPaste($event)',
  },
  styleUrl: './omnibox.css',
  template: `
    <span class="fx-kind k-{{ kind() }}" title="Tipo detectado automáticamente">
      <fx-icon [name]="kindInfo().icon" [size]="13" [stroke]="2.2" />{{ kindInfo().label }}
    </span>
    <label for="fx-draft" class="sr-only">Captura rápida: nota, enlace, imagen o documento</label>
    <input #field id="fx-draft" class="fx-input draft" type="text" autocomplete="off"
      [value]="draft()" (input)="draft.set(field.value)" (paste)="onPaste($event)" (keydown.enter)="$event.preventDefault(); save()"
      placeholder="¿Qué quieres recordar? Escribe, pega un link, una captura o un documento">
    @if (file(); as f) {
      <div class="preview fx-pop">
        @if (f.kind === 'img') {
          <img [src]="f.preview" alt="Vista previa de la captura a guardar">
        } @else {
          <span class="doc-chip" [title]="f.name"><fx-icon name="file" [size]="14" /><span class="doc-name">{{ f.name }}</span></span>
        }
        <button type="button" class="clear fx-center" (click)="file.set(null)" [attr.aria-label]="f.kind === 'img' ? 'Quitar imagen' : 'Quitar documento'">
          <fx-icon name="x" [size]="9" [stroke]="3.5" />
        </button>
      </div>
    }
    <label class="fx-iconbtn attach fx-center" title="Adjuntar o arrastrar una captura o un documento (PDF, Word, Excel, TXT)">
      <fx-icon name="paperclip" [size]="19" [stroke]="1.9" />
      <span class="sr-only">Adjuntar captura o documento</span>
      <input type="file" [accept]="accept" class="sr-only" (change)="onFile($event)">
    </label>
    <button type="button" class="fx-save save" [class.is-ok]="saved()" [class.fx-pop]="saved()" (click)="save()">
      @if (saved()) {
        <span class="lbl fx-pop"><fx-icon name="check" [size]="16" [stroke]="3" />¡Guardado!</span>
      } @else {
        <span class="lbl"><fx-icon name="plus" [size]="15" [stroke]="2.6" /><span>Guardar<span class="fx-hide-mob"> en Franx</span></span></span>
      }
    </button>
  `,
})
export class Omnibox {
  private readonly store = inject(FranxStore);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  readonly draft = signal('');
  readonly file = signal<Attachment | null>(null);
  readonly accept = ACCEPT;
  readonly drag = signal(false);
  readonly saved = signal(false);
  readonly kind = computed(() => detectType(this.draft().trim(), this.file()?.kind ?? null));
  readonly kindInfo = computed(() => KIND[this.kind()]);
  private savedTimer?: ReturnType<typeof setTimeout>;

  save(): void {
    if (this.kind() === 'auto') return;
    if (this.kind() === 'note' && this.draft().trim().length > 10_000) { this.store.say('La nota supera los 10 000 caracteres'); return; }
    const [text, file] = [this.draft(), this.file()];
    void this.store.addItem(text, file).then((ok) => {
      // Si no se pudo guardar, devuelvo lo escrito para que no se pierda.
      if (ok || this.draft() || this.file()) return;
      this.draft.set(text);
      this.field().nativeElement.value = text;
      this.file.set(file);
      this.saved.set(false);
    });
    this.draft.set('');
    this.field().nativeElement.value = ''; // si escribí y guardé antes del repintado, Angular no nota el cambio
    this.file.set(null);
    this.saved.set(true);
    clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => this.saved.set(false), 1600);
  }

  onPaste(e: ClipboardEvent): void {
    const file = fileFrom(e.clipboardData);
    if (file) { e.preventDefault(); e.stopPropagation(); void this.read(file); }
  }

  /** Ctrl+V con una imagen o un archivo en cualquier parte que no sea un campo de texto. */
  onDocPaste(e: ClipboardEvent): void {
    const t = e.target as HTMLElement | null;
    if (t?.closest('input, textarea, [contenteditable]')) return;
    const file = fileFrom(e.clipboardData);
    if (file) { e.preventDefault(); void this.read(file); this.field().nativeElement.focus(); }
  }

  onDragOver(e: DragEvent): void {
    e.preventDefault();
    this.drag.set(true);
  }

  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.drag.set(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) void this.read(f);
    else {
      const t = e.dataTransfer?.getData('text');
      if (t) this.draft.set(t);
    }
  }

  onFile(e: Event): void {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (f) void this.read(f);
    input.value = '';
  }

  /** Las capturas se comprimen a WebP (máx. 1600 px, calidad 0.8); los documentos se validan y se guardan tal cual. */
  private async read(file: File): Promise<void> {
    try {
      this.file.set(await toAttachment(file));
    } catch (e) {
      this.store.say(e instanceof ImageError ? e.message : 'No pude leer el archivo');
    }
  }
}

function fileFrom(data: DataTransfer | null): File | null {
  for (const it of Array.from(data?.items ?? [])) {
    if (it.kind === 'file') return it.getAsFile();
  }
  return null;
}
