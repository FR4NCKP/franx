// Tipos del frontend. Siguen el modelo de datos de Supabase (sección 5)
// para que las fases 2 a 4 solo cambien de dónde salen los datos.

export type ItemType = 'img' | 'url' | 'note' | 'doc';
export type ItemStatus = 'pending' | 'indexing' | 'ready' | 'error';

export interface MemoryItem {
  id: string;
  type: ItemType;
  title: string;
  /** Nota, texto OCR o resumen del enlace. */
  content: string;
  url?: string;
  /** Ruta en el bucket privado: <user_id>/<item_id>.webp */
  imagePath?: string;
  /** Nombre original del documento (solo tipo doc). */
  fileName?: string;
  /** URL para mostrarla: firmada (corta duración) o local mientras se sube. */
  imageUrl?: string;
  status: ItemStatus;
  /** 'quota' = la cuota gratis del día se acabó; si no, el mensaje del error. */
  error?: string;
  createdAt: number;
}

/** Una cita [n] de una respuesta (tabla message_sources). */
export interface Source {
  n: number;
  /** null si el recuerdo se eliminó: se muestra "Fuente eliminada". */
  itemId: string | null;
  quote: string;
  bm25: number;
  vec: number;
  rrf: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  /** Texto plano; las respuestas usan `código` y [n] para las citas. */
  content: string;
  sources: Source[];
  latencyMs?: number;
  streaming?: boolean;
  createdAt: number;
}

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'cite'; n: number };

export interface Notebook {
  id: string;
  name: string;
  createdAt: number;
  /** Cuántos recuerdos tiene. */
  items: number;
}

export type Tab = 'mem' | 'chat' | 'ev';
export type Filter = 'all' | ItemType;

export const BADGE: Record<ItemType, string> = { img: 'imagen', url: 'enlace', note: 'nota', doc: 'documento' };
