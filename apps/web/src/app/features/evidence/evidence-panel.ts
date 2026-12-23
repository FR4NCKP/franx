import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Ai } from '../../core/ai';
import { EvidenceEntry, FranxStore } from '../../core/franx-store';
import { BADGE } from '../../core/models';
import { citedSpan, clock, host, relativeTime } from '../../core/text';
import { environment } from '../../../environments/environment';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'fx-evidence-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'fx-panel p-ev', role: 'region', 'aria-label': 'Evidencia y fuentes recuperadas' },
  styleUrl: './evidence-panel.css',
  templateUrl: './evidence-panel.html',
})
export class EvidencePanel {
  readonly store = inject(FranxStore);
  readonly ai = inject(Ai);
  readonly desktop = environment.desktop;
  readonly badge = BADGE;
  readonly host = host;

  readonly cards = computed(() => {
    const focus = this.store.focus() ?? this.store.flashN();
    return this.store.evidence().entries.map((e) => this.card(e, focus));
  });

  readonly subtitle = computed(() => {
    const ev = this.store.evidence();
    if (ev.mode === 'preview') return 'Vista rápida · ' + relativeTime(ev.entries[0].item!.createdAt);
    if (ev.mode === 'empty') return 'Esperando una respuesta';
    const n = ev.entries.length;
    if (ev.pending) return 'Recuperando fuentes… ' + n + ' de ' + ev.total;
    return n + (n === 1 ? ' fragmento recuperado' : ' fragmentos recuperados') + ' · ' + clock(this.store.activeMsg()!.createdAt);
  });

  readonly railText = computed(() => {
    const n = this.store.sourceCount();
    return n ? n + (n === 1 ? ' fuente' : ' fuentes') + ' · abrir' : 'Las fuentes aparecen aquí';
  });

  private card({ n, item, source }: EvidenceEntry, focus: number | null) {
    let text = item ? item.content : source?.quote ?? '';
    const chunk = source?.quote ?? '';
    // Subraya la frase exacta que respalda la cita; si no aparece en el texto, el fragmento completo.
    const answer = this.store.activeMsg()?.content ?? '';
    const span = n && chunk ? citedSpan(chunk, answer, n) : chunk;
    let quote = span;
    let idx = quote ? text.indexOf(quote) : -1;
    if (idx < 0 && chunk) { quote = chunk; idx = text.indexOf(chunk); }
    // La app solo trae el comienzo de los textos muy largos: se muestra el fragmento con su frase subrayada.
    if (idx < 0 && chunk) { text = chunk; quote = span; idx = text.indexOf(span); }
    let label = 'Fragmento recuperado';
    if (!item) label = 'Fragmento citado';
    else if (item.type === 'img') label = item.status === 'indexing' ? 'OCR en proceso…' : item.content || item.status !== 'ready' ? 'Texto extraído con OCR' : 'No encontré texto en esta captura';
    else if (item.type === 'doc') label = item.status === 'indexing' ? 'Leyendo el documento…' : 'Texto del documento';
    else if (!n) label = item.type === 'url' ? (this.desktop ? 'Contenido del enlace' : 'Resumen del enlace') : 'Contenido de la nota';
    return {
      n, item, source, label,
      domId: 'ev-' + (n ?? 'preview'),
      // Textos largos (documentos, OCR extenso): solo el contexto alrededor de lo citado.
      pre: idx >= 0 ? tail(text.slice(0, idx)) : head(text),
      hl: idx >= 0 ? quote : '',
      post: idx >= 0 ? head(text.slice(idx + quote.length)) : '',
      focusCls: n && focus != null ? (focus === n ? 'is-focus' : 'is-dim') : '',
      metrics: source ? `rrf ${source.rrf.toFixed(2)} · bm25 ${source.bm25.toFixed(2)} · vec ${source.vec.toFixed(2)}` : '',
    };
  }
}

const CONTEXT = 700;
const tail = (t: string) => (t.length > CONTEXT ? '… ' + t.slice(-CONTEXT).replace(/^\S*\s/, '') : t);
const head = (t: string) => (t.length > CONTEXT * 2 ? t.slice(0, CONTEXT * 2).replace(/\s\S*$/, '') + ' …' : t);
