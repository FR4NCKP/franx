// Firma una versión ya armada: agrega `firma` a latest.yml. Uso: node sign.ts [carpeta con latest.yml; por defecto dist]
// La primera vez: node sign.ts --crear-clave. Sin la clave, las apps instaladas no aceptan versiones nuevas: guarda una copia fuera de la computadora.
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isSigned, sha512, signedText } from './src/signature.ts';

const folder = join(homedir(), 'Franx - clave de actualizaciones');
const file = process.env.FRANX_KEY ?? join(folder, 'clave-privada.pem');

if (process.argv[2] === '--crear-clave') {
  if (existsSync(file)) throw new Error('Ya hay una clave en ' + file);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  console.log('Clave privada guardada en:', file);
  console.log('Clave pública, para src/signature.ts:', publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
} else {
  const dir = process.argv[2] ?? join(import.meta.dirname, 'dist');
  const yml = join(dir, 'latest.yml');
  const exe = join(dir, 'Franx-Instalador.exe');
  const text = readFileSync(yml, 'utf8').replace(/^firma: .*\r?\n?/m, '').trimEnd() + '\n';
  const version = text.match(/^version: (\S+)$/m)![1];
  const hash = await sha512(exe);
  if (text.match(/^sha512: (\S+)$/m)?.[1] !== hash) throw new Error('latest.yml no corresponde a este instalador');
  const signature = sign(null, signedText(version, hash), createPrivateKey(readFileSync(file))).toString('base64');
  if (!(await isSigned(exe, version, signature))) throw new Error('La clave privada no corresponde a la pública de src/signature.ts');
  writeFileSync(yml, `${text}firma: ${signature}\n`);
  console.log(`Franx ${version} firmada`);
}
