import { Injectable } from '@angular/core';
import { run } from './bridge';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Exportar e importar en la app instalada: el .zip se escribe y se lee directo en el disco. */
@Injectable({ providedIn: 'root' })
export class ExportService {
  /** false si la persona cerró la ventana sin elegir dónde guardar. */
  download(onProgress?: (text: string) => void): Promise<boolean> {
    return run('backup.export', {}, (_t, text) => onProgress?.(text as string));
  }

  /** Devuelve qué se importó, ya redactado, o null si la persona canceló. */
  async restore(onProgress?: (text: string) => void): Promise<string | null> {
    const r = await run<{ added: number; known: number; failed: number } | null>('backup.import', {}, (_t, text) => onProgress?.(text as string));
    if (!r) return null;
    return [
      r.added ? `Importé ${count(r.added, 'recuerdo', 'recuerdos')}.` : 'No había recuerdos nuevos.',
      r.known ? `${count(r.known, 'ya lo tenías', 'ya los tenías')}.` : '',
      r.failed ? `${count(r.failed, 'no se pudo leer', 'no se pudieron leer')}.` : '',
    ].filter(Boolean).join(' ');
  }
}
