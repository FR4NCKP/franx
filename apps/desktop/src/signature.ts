import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';

/** Clave pública de las actualizaciones. La privada no está en GitHub: la tiene solo quien publica Franx (sign.ts). */
export const PUBLIC_KEY = 'MCowBQYDK2VwAyEAHG1Yqe+3omImeeNQmiV2irRLFwRdesWetuXqVzhPLME=';

/** Lo que se firma: la versión y el contenido exacto del instalador, para que la firma de uno no sirva para otro. */
export const signedText = (version: string, sha512: string) => Buffer.from(`Franx actualización\n${version}\n${sha512}`);

export async function sha512(path: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest('base64');
}

/** ¿Este archivo es la versión que dice ser, firmada por quien publica Franx? */
export async function isSigned(path: string, version: string, signature: unknown, publicKey = PUBLIC_KEY): Promise<boolean> {
  if (typeof signature !== 'string') return false;
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  return verify(null, signedText(version, await sha512(path)), key, Buffer.from(signature, 'base64'));
}
