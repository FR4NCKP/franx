import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Los botones de ventana solo existen en la app instalada (src/desktop/window-buttons.ts). */
@Component({ selector: 'fx-window-buttons', changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class WindowButtons {}
