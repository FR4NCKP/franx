import { Injectable } from '@angular/core';
import { ItemType, MemoryItem } from '../app/core/models';
import { call } from './bridge';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Recuerdos guardados en esta computadora. Mismos métodos que la versión web. */
@Injectable({ providedIn: 'root' })
export class MemoryRepo {
  /** Archivos leídos que esperan a que se guarde su recuerdo: van juntos, en una sola operación. */
  private readonly files = new Map<string, Uint8Array>();

  async list(notebookId: string, before?: number): Promise<{ items: MemoryItem[]; more: boolean }> {
    const r = await call<{ items: MemoryItem[]; more: boolean }>('items.list', { notebookId, before });
    return { ...r, items: await this.withImages(r.items) };
  }

  refresh(ids: string[]): Promise<MemoryItem[]> {
    return call('items.get', { ids });
  }

  async uploadFile(id: string, blob: Blob, ext: string): Promise<string> {
    const path = `${id}.${ext}`;
    this.files.set(path, new Uint8Array(await blob.arrayBuffer()));
    return path;
  }

  async insert({ imagePath, ...item }: { id: string; notebookId: string; type: ItemType; title: string; content?: string; url?: string; imagePath?: string; fileName?: string }): Promise<void> {
    const bytes = imagePath && this.files.get(imagePath);
    if (imagePath) this.files.delete(imagePath);
    await call('items.add', { ...item, ...(bytes ? { bytes, ext: imagePath.split('.').pop() } : {}) });
  }

  move(id: string, notebookId: string): Promise<void> { return call('items.move', { id, notebookId }); }
  remove(item: MemoryItem): Promise<void> { return call('items.remove', { id: item.id }); }
  ingest(id: string): Promise<void> { return call('items.ingest', { id }); }
  /** Abre una copia del documento con el programa que use Windows. */
  openFile(item: MemoryItem): Promise<void> { return call('items.open', { id: item.id }); }
  readImage(id: string): Promise<void> { return call('items.readImage', { id }); }

  async withImages(items: MemoryItem[]): Promise<MemoryItem[]> {
    return items.map((it) => (it.type === 'img' && it.imagePath ? { ...it, imageUrl: '/archivos/' + it.id } : it));
  }
}
