import { Injectable } from '@angular/core';
import { strToU8, zipSync, Zippable } from 'fflate';
import { supabase } from './auth';

const PAGE = 1000;

/**
 * "Exportar mi memoria": el plan gratuito de Supabase no tiene backups automáticos.
 * Arma un .zip en el navegador con un JSON de recuerdos y conversaciones, más las capturas y los documentos.
 * Los embeddings no se incluyen: se regeneran al volver a indexar.
 */
@Injectable({ providedIn: 'root' })
export class ExportService {
  async build(onProgress?: (text: string) => void): Promise<Blob> {
    onProgress?.('Leyendo tus recuerdos…');
    const [notebooks, items, conversations, messages, sources] = await Promise.all([
      all('notebooks', 'id, name, created_at'),
      all('items', 'id, notebook_id, type, title, content, url, image_path, file_name, status, created_at'),
      all('conversations', 'id, notebook_id, title, created_at, updated_at'),
      all('messages', 'id, conversation_id, role, content, latency_ms, created_at'),
      all('message_sources', 'id, message_id, n, item_id, quote, score_bm25, score_vec, score_rrf'),
    ]);

    const files: Zippable = {};
    const withFile = items.filter((it) => it['image_path']);
    let done = 0;
    const fileOf = (it: Record<string, unknown>) => zipPath(it);
    for (const it of withFile) {
      onProgress?.(`Descargando archivos… ${++done} de ${withFile.length}`);
      const { data } = await supabase.storage.from('captures').download(String(it['image_path']));
      // Capturas y PDF ya vienen comprimidos: se guardan tal cual; el texto sí se comprime.
      if (data) files[fileOf(it)] = [new Uint8Array(await data.arrayBuffer()), { level: it['type'] === 'img' ? 0 : 6 }];
    }

    const json = {
      app: 'Franx',
      version: 2,
      exportedAt: new Date().toISOString(),
      notebooks,
      items: items.map((it) => ({ ...it, archivo: it['image_path'] ? fileOf(it) : null })),
      conversations,
      messages,
      message_sources: sources,
    };
    files['franx-memoria.json'] = strToU8(JSON.stringify(json, null, 2));
    onProgress?.('Armando el archivo…');
    const zip = zipSync(files, { level: 6 });
    return new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
  }

  /** Importar un respaldo solo existe en la app instalada. */
  async restore(_onProgress?: (text: string) => void): Promise<string | null> { return null; }

  async download(onProgress?: (text: string) => void): Promise<boolean> {
    const blob = await this.build(onProgress);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `franx-memoria-${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }
}

async function all(table: string, cols: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(table).select(cols).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error('No pude leer ' + table);
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Ruta dentro del .zip: imagenes/<id>.webp o documentos/<id>-<nombre original>. */
function zipPath(it: Record<string, unknown>): string {
  const stored = String(it['image_path']).split('/').pop() ?? 'archivo';
  if (it['type'] !== 'doc') return 'imagenes/' + stored;
  const name = String(it['file_name'] || stored).replace(/[\/:*?"<>|]+/g, '_');
  return `documentos/${String(it['id']).slice(0, 8)}-${name}`;
}
