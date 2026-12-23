// Comprime capturas en el navegador antes de subirlas, para ahorrar Storage (1 GB gratis).
const MAX_SIDE = 1600;
const QUALITY = 0.8;
export const MAX_UPLOAD = 5 * 1024 * 1024;
const MAX_INPUT = 30 * 1024 * 1024;
const ACCEPTED = /^image\/(png|jpeg|webp)$/;

export class ImageError extends Error {}

export interface Compressed {
  blob: Blob;
  ext: 'webp' | 'jpg';
}

/** WebP, máximo 1600 px de lado, calidad 0.8. Si el navegador no sabe codificar WebP, usa JPEG. */
export async function compressImage(file: Blob): Promise<Compressed> {
  if (!ACCEPTED.test(file.type)) throw new ImageError('Solo acepto imágenes PNG, JPG o WebP');
  if (file.size > MAX_INPUT) throw new ImageError('La imagen es demasiado grande');

  const bitmap = await createImageBitmap(file).catch(() => { throw new ImageError('No pude leer la imagen'); });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  let blob = await toBlob(canvas, 'image/webp');
  let ext: Compressed['ext'] = 'webp';
  if (blob.type !== 'image/webp') {
    blob = await toBlob(canvas, 'image/jpeg');
    ext = 'jpg';
  }
  if (blob.size > MAX_UPLOAD) throw new ImageError('La captura pesa más de 5 MB incluso comprimida');
  return { blob, ext };
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new ImageError('No pude comprimir la imagen'))), type, QUALITY));
}
