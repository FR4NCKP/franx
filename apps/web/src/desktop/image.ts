// En la computadora no hay límite de 1 GB: la captura se guarda sin perder calidad, y así se lee mejor su texto.
const MAX_SIDE = 4096;
export const MAX_UPLOAD = 25 * 1024 * 1024;
const MAX_INPUT = 60 * 1024 * 1024;
const ACCEPTED = /^image\/(png|jpeg|webp)$/;

export class ImageError extends Error {}

export interface Compressed {
  blob: Blob;
  ext: 'png' | 'jpg';
}

/** PNG y JPG quedan tal cual. Solo se convierten las WebP y las imágenes gigantes. */
export async function compressImage(file: Blob): Promise<Compressed> {
  if (!ACCEPTED.test(file.type)) throw new ImageError('Solo acepto imágenes PNG, JPG o WebP');
  if (file.size > MAX_INPUT) throw new ImageError('La imagen es demasiado grande');

  const bitmap = await createImageBitmap(file).catch(() => { throw new ImageError('No pude leer la imagen'); });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.type !== 'image/webp' && file.size <= MAX_UPLOAD) {
    bitmap.close();
    return { blob: file, ext: file.type === 'image/png' ? 'png' : 'jpg' };
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  if (file.type !== 'image/jpeg') {
    const blob = await toBlob(canvas, 'image/png');
    if (blob.size <= MAX_UPLOAD) return { blob, ext: 'png' };
  }
  const blob = await toBlob(canvas, 'image/jpeg');
  if (blob.size > MAX_UPLOAD) throw new ImageError('La captura pesa más de 25 MB');
  return { blob, ext: 'jpg' };
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new ImageError('No pude leer la imagen'))), type, 0.92));
}
