import { ChangeDetectionStrategy, Component } from '@angular/core';

/** El apartado "Tu IA" solo existe en la app instalada (src/desktop/ai-panel.ts). */
@Component({ selector: 'fx-ai-panel', changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class AiPanel {}
