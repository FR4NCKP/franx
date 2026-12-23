import { Injectable } from '@angular/core';
import { supabase } from './auth';
import { ApiError } from './memory-repo';
import { Notebook } from './models';

const BUCKET = 'captures';

/** Cuadernos (universidad, trabajo, personal…) y el espacio usado del plan gratuito. */
@Injectable({ providedIn: 'root' })
export class NotebookRepo {
  async list(): Promise<Notebook[]> {
    const { data, error } = await supabase.from('notebooks').select('id, name, created_at, items(count)').order('created_at', { ascending: true });
    if (error) throw new ApiError(500, 'No pude cargar tus cuadernos');
    return (data ?? []).map(toNotebook);
  }

  async create(name: string): Promise<Notebook> {
    const { data, error } = await supabase.from('notebooks').insert({ name: clean(name) }).select('id, name, created_at').single();
    if (error || !data) throw new ApiError(500, 'No pude crear el cuaderno');
    return toNotebook(data);
  }

  async rename(id: string, name: string): Promise<void> {
    const { error } = await supabase.from('notebooks').update({ name: clean(name) }).eq('id', id);
    if (error) throw new ApiError(500, 'No pude renombrar el cuaderno');
  }

  /** Cuántos recuerdos y conversaciones se irían al borrarlo. */
  async stats(id: string): Promise<{ items: number; conversations: number }> {
    const [it, cv] = await Promise.all([
      supabase.from('items').select('id', { count: 'exact', head: true }).eq('notebook_id', id),
      supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('notebook_id', id),
    ]);
    if (it.error || cv.error) throw new ApiError(500, 'No pude revisar el cuaderno');
    return { items: it.count ?? 0, conversations: cv.count ?? 0 };
  }

  /** Borra primero los archivos de sus recuerdos y luego el cuaderno (recuerdos y conversaciones van en cascada). */
  async remove(id: string): Promise<void> {
    const { data, error } = await supabase.from('items').select('image_path').eq('notebook_id', id).not('image_path', 'is', null);
    if (error) throw new ApiError(500, 'No pude borrar el cuaderno');
    const paths = (data ?? []).map((r) => r.image_path as string);
    for (let i = 0; i < paths.length; i += 100) await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100));
    const del = await supabase.from('notebooks').delete().eq('id', id);
    if (del.error) throw new ApiError(500, 'No pude borrar el cuaderno');
  }

  /** Bytes de mis archivos y tamaño de la base de datos. */
  async usage(): Promise<{ files: number; db: number; free?: number }> {
    const { data, error } = await supabase.rpc('usage').single<{ files_bytes: number; db_bytes: number }>();
    if (error || !data) throw new ApiError(500, 'No pude medir el espacio');
    return { files: Number(data.files_bytes), db: Number(data.db_bytes) };
  }
}

function clean(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, 60);
}

function toNotebook(r: { id: string; name: string; created_at: string; items?: { count: number }[] }): Notebook {
  return { id: r.id, name: r.name, createdAt: Date.parse(r.created_at), items: r.items?.[0]?.count ?? 0 };
}
