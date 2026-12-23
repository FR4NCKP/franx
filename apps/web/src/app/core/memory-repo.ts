import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { AuthService, supabase } from './auth';
import { ItemStatus, ItemType, MemoryItem } from './models';

const BUCKET = 'captures';
const PAGE = 60;
const SIGNED_TTL = 3600;

interface ItemRow {
  id: string;
  type: ItemType;
  title: string;
  content: string | null;
  url: string | null;
  image_path: string | null;
  file_name: string | null;
  status: ItemStatus;
  error: string | null;
  created_at: string;
}

const COLS = 'id, type, title, content, url, image_path, file_name, status, error, created_at';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Acceso a los recuerdos: Supabase (con mi sesión y RLS) y el Worker para indexar. */
@Injectable({ providedIn: 'root' })
export class MemoryRepo {
  private readonly auth = inject(AuthService);

  get userId(): string {
    const id = this.auth.session()?.user.id;
    if (!id) throw new ApiError(401, 'Sin sesión');
    return id;
  }

  /** Recuerdos más recientes, paginados por fecha. */
  async list(notebookId: string, before?: number): Promise<{ items: MemoryItem[]; more: boolean }> {
    let q = supabase.from('items').select(COLS).eq('notebook_id', notebookId).order('created_at', { ascending: false }).limit(PAGE + 1);
    if (before) q = q.lt('created_at', new Date(before).toISOString());
    const { data, error } = await q;
    if (error) throw new ApiError(500, 'No pude cargar tu memoria');
    const rows = (data ?? []) as ItemRow[];
    const items = await this.withImages(rows.slice(0, PAGE).map(toItem));
    return { items, more: rows.length > PAGE };
  }

  /** Estado actual de algunos recuerdos (para seguir la indexación). */
  async refresh(ids: string[]): Promise<MemoryItem[]> {
    if (!ids.length) return [];
    const { data, error } = await supabase.from('items').select(COLS).in('id', ids);
    if (error) throw new ApiError(500, 'No pude actualizar tus recuerdos');
    return ((data ?? []) as ItemRow[]).map(toItem);
  }

  /** Sube una captura o un documento a mi carpeta privada del bucket. */
  async uploadFile(itemId: string, blob: Blob, ext: string): Promise<string> {
    const path = `${this.userId}/${itemId}.${ext}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, upsert: false });
    if (error) throw new ApiError(500, 'No pude subir el archivo');
    return path;
  }

  async insert(item: { id: string; notebookId: string; type: ItemType; title: string; content?: string; url?: string; imagePath?: string; fileName?: string }): Promise<void> {
    const { error } = await supabase.from('items').insert({
      id: item.id, notebook_id: item.notebookId, type: item.type, title: item.title, content: item.content ?? null,
      url: item.url ?? null, image_path: item.imagePath ?? null, file_name: item.fileName ?? null, status: 'pending',
    });
    if (error) throw new ApiError(500, 'No pude guardar el recuerdo');
  }

  /** Pasa el recuerdo a otro cuaderno (sus fragmentos lo siguen por el join de la búsqueda). */
  async move(itemId: string, notebookId: string): Promise<void> {
    const { error } = await supabase.from('items').update({ notebook_id: notebookId }).eq('id', itemId);
    if (error) throw new ApiError(500, 'No pude mover el recuerdo');
  }

  /** Descarga el documento original. La pestaña se abre antes del await para que el navegador no la bloquee. */
  async openFile(item: MemoryItem): Promise<void> {
    const win = window.open('', '_blank');
    try {
      const url = await this.fileUrl(item);
      if (win) win.location.href = url; else location.href = url;
    } catch (e) {
      win?.close();
      throw e;
    }
  }

  /** Leer una captura con otra IA solo existe en la app instalada. */
  async readImage(_id: string): Promise<void> {}

  /** URL firmada (1 minuto) para descargar un documento con su nombre original. */
  private async fileUrl(item: MemoryItem): Promise<string> {
    if (!item.imagePath) throw new ApiError(404, 'El recuerdo no tiene archivo');
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(item.imagePath, 60, { download: item.fileName || true });
    if (error || !data) throw new ApiError(500, 'No pude abrir el documento');
    return data.signedUrl;
  }

  /** Borra el recuerdo (sus fragmentos se borran en cascada) y su archivo. */
  async remove(item: MemoryItem): Promise<void> {
    const { error } = await supabase.from('items').delete().eq('id', item.id);
    if (error) throw new ApiError(500, 'No pude eliminar el recuerdo');
    if (item.imagePath) await supabase.storage.from(BUCKET).remove([item.imagePath]);
  }

  /** Pide al Worker que indexe el recuerdo (OCR, lectura del enlace, fragmentos y embeddings). */
  async ingest(itemId: string): Promise<void> {
    const token = this.auth.session()?.access_token;
    if (!token) throw new ApiError(401, 'Sin sesión');
    const res = await fetch(`${environment.apiUrl}/ingest/${itemId}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    }).catch(() => { throw new ApiError(0, 'No pude conectar con Franx'); });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, body.error ?? 'Franx no pudo procesar el recuerdo');
    }
  }

  /** URLs firmadas de corta duración para mostrar las capturas (el bucket es privado). */
  async withImages(items: MemoryItem[]): Promise<MemoryItem[]> {
    // Solo las capturas se muestran como imagen; los documentos se abren aparte (openFile).
    const paths = items.filter((it) => it.type === 'img' && it.imagePath).map((it) => it.imagePath!);
    if (!paths.length) return items;
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, SIGNED_TTL);
    const byPath = new Map<string, string>();
    for (const d of data ?? []) if (d.path && d.signedUrl) byPath.set(d.path, d.signedUrl);
    return items.map((it) => (it.imagePath && byPath.has(it.imagePath) ? { ...it, imageUrl: byPath.get(it.imagePath) } : it));
  }

}

function toItem(r: ItemRow): MemoryItem {
  return {
    id: r.id, type: r.type, title: r.title, content: r.content ?? '', url: r.url ?? undefined,
    imagePath: r.image_path ?? undefined, fileName: r.file_name ?? undefined, status: r.status, error: r.error ?? undefined,
    createdAt: Date.parse(r.created_at),
  };
}
