import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, output, signal, viewChild } from '@angular/core';
import { environment } from '../../../environments/environment';
import { Ai } from '../../core/ai';
import { Icon } from '../../shared/icon';
import { Mark } from '../../shared/mark';

const STEPS = [
  { title: 'Guarda lo que ves', text: 'Entra a un cuaderno y pega una imagen con Ctrl+V, un link o escribe una nota. Franx detecta solo qué es y lo deja listo para buscar.' },
  { title: 'Pregunta como hablas', text: 'Sin palabras exactas. Escribe tu duda en el chat y Franx busca en todo lo que guardaste en ese cuaderno, también dentro de tus imágenes.' },
  { title: 'Verifica cada respuesta', text: 'Las respuestas traen citas como [1]. Tócalas y verás la imagen o el fragmento exacto de donde salió cada dato.' },
  ...(environment.desktop ? [{ title: 'Elige tu IA', text: 'Es quien redacta las respuestas. Hay opciones gratuitas y una que funciona sin internet. Sin IA, Franx te muestra los fragmentos que encuentra.' }] : []),
];

/** Bienvenida de 3 pasos (4 en la app instalada), con ilustraciones hechas con la propia interfaz. */
@Component({
  selector: 'fx-welcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Mark],
  host: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fx-wtitle', '(document:keydown.escape)': 'close.emit()' },
  styleUrl: './welcome.css',
  templateUrl: './welcome.html',
})
export class Welcome {
  readonly close = output();

  readonly step = signal(0);
  readonly cur = computed(() => STEPS[this.step()]);
  readonly dots = STEPS.map((_, i) => i);
  readonly last = computed(() => this.step() === STEPS.length - 1);
  readonly desktop = environment.desktop;
  private readonly ai = inject(Ai);
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');

  chooseAi(): void {
    this.close.emit();
    this.ai.open.set(true);
  }

  constructor() {
    afterNextRender(() => this.box().nativeElement.focus());
  }
}
