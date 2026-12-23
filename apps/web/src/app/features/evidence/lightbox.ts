import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, OnDestroy, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { MemoryItem } from '../../core/models';
import { Icon } from '../../shared/icon';

/** Visor de una captura ampliada. */
@Component({
  selector: 'fx-lightbox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Captura ampliada', '(document:keydown.escape)': 'close.emit()' },
  styles: `
    :host { position: absolute; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: 28px; }
    .backdrop { position: absolute; inset: 0; border: 0; padding: 0; background: var(--overlay); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); cursor: zoom-out; }
    .box { position: relative; display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 1000px; max-height: 100%; padding: 14px; border-radius: 26px; background: var(--panel); border: 1px solid var(--line); box-shadow: 0 30px 80px rgba(0,0,0,.35); }
    img { display: block; width: 100%; max-height: calc(100dvh - 250px); object-fit: contain; border-radius: 16px; background: #000; }
    .foot { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 0 4px 2px; }
    .min0 { min-width: 0; }
    .row { display: flex; align-items: center; gap: 8px; }
    .title { font-size: 14.5px; font-weight: 700; }
    .text { font-size: 11.5px; color: var(--text-2); margin-top: 8px; white-space: pre-line; line-height: 1.6; max-height: 84px; overflow-y: auto; }
    .x { width: 42px; height: 42px; border-radius: 999px; flex-shrink: 0; }
  `,
  template: `
    <button type="button" class="backdrop" tabindex="-1" (click)="close.emit()" aria-label="Cerrar visor"></button>
    <div class="box fx-msg">
      <img [src]="item().imageUrl" [alt]="item().title">
      <div class="foot">
        <div class="min0">
          <div class="row"><span class="fx-badge b-img">captura</span><span class="title">{{ item().title }}</span></div>
          <div class="fx-mono text">{{ item().content }}</div>
        </div>
        <button #x type="button" class="fx-ghost x fx-center" (click)="close.emit()" aria-label="Cerrar">
          <fx-icon name="x" [size]="16" [stroke]="2.4" />
        </button>
      </div>
    </div>
  `,
})
export class Lightbox implements OnDestroy {
  readonly item = input.required<MemoryItem>();
  readonly close = output();
  private readonly x = viewChild.required<ElementRef<HTMLButtonElement>>('x');
  /** Para devolver el foco al botón que abrió el visor. */
  private readonly opener = inject(DOCUMENT).activeElement as HTMLElement | null;

  constructor() {
    afterNextRender(() => this.x().nativeElement.focus());
  }

  ngOnDestroy(): void {
    this.opener?.focus();
  }
}
