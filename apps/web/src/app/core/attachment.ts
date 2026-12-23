// Lo que se adjunta en la barra de captura: una captura (ya comprimida) o un documento.
import { Compressed, ImageError, MAX_UPLOAD, compressImage } from './image';

export type Attachment =
  | ({ kind: 'img'; preview: string } & Compressed)
  | { kind: 'doc'; blob: Blob; ext: string; name: string };

/** Documentos que Franx sabe leer. PDF, Word y Excel los convierte el Worker; el resto es texto plano. */
const DOCS: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
};

/** Valor para <input accept>: capturas y documentos. */
export const ACCEPT = 'image/png,image/jpeg,image/webp,' + Object.keys(DOCS).map((e) => '.' + e).join(',') + ',' + Object.values(DOCS).join(',');

export function isImage(file: Blob): boolean {
  return /^image\/(png|jpeg|webp)$/.test(file.type);
}

/** Convierte un archivo elegido, pegado, arrastrado o compartido en un adjunto listo para guardar. */
export async function toAttachment(file: File): Promise<Attachment> {
  if (isImage(file)) {
    const c = await compressImage(file);
    return { kind: 'img', ...c, preview: URL.createObjectURL(c.blob) };
  }
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  const mime = DOCS[ext];
  if (!mime) throw new ImageError('Puedo guardar capturas (PNG, JPG, WebP) y documentos PDF, Word, Excel, TXT, MD o CSV');
  if (file.size > MAX_UPLOAD) throw new ImageError(`El documento pesa más de ${MAX_UPLOAD / 1024 / 1024} MB`);
  if (file.size === 0) throw new ImageError('El archivo está vacío');
  // El tipo del navegador a veces viene vacío o distinto: uso el que corresponde a la extensión.
  const blob = file.type === mime ? file : new Blob([file], { type: mime });
  return { kind: 'doc', blob, ext, name: file.name.slice(0, 255) };
}
