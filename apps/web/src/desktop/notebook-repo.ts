import { Injectable } from '@angular/core';
import { Notebook } from '../app/core/models';
import { call } from './bridge';

/** Cuadernos en esta computadora. Mismos métodos que la versión web. */
@Injectable({ providedIn: 'root' })
export class NotebookRepo {
  list(): Promise<Notebook[]> { return call('notebooks.list'); }
  create(name: string): Promise<Notebook> { return call('notebooks.create', { name }); }
  rename(id: string, name: string): Promise<void> { return call('notebooks.rename', { id, name }); }
  stats(id: string): Promise<{ items: number; conversations: number }> { return call('notebooks.stats', { id }); }
  remove(id: string): Promise<void> { return call('notebooks.remove', { id }); }
  usage(): Promise<{ files: number; db: number; free?: number }> { return call('usage'); }
}
