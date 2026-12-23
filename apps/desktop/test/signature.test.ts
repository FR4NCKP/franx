import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PUBLIC_KEY, isSigned, sha512, signedText } from '../src/signature.ts';

test('solo acepta el instalador y la versión exactos que firmó la clave de Franx', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'franx-firma-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a.exe');
  writeFileSync(file, 'instalador bueno');
  const mine = generateKeyPairSync('ed25519');
  const other = generateKeyPairSync('ed25519');
  const pub = mine.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const by = async (k: typeof mine, version: string) => sign(null, signedText(version, await sha512(file)), k.privateKey).toString('base64');
  const good = await by(mine, '2.0.0');

  assert.equal(await isSigned(file, '2.0.0', good, pub), true);
  assert.equal(await isSigned(file, '2.0.1', good, pub), false, 'la firma de otra versión');
  assert.equal(await isSigned(file, '2.0.0', await by(other, '2.0.0'), pub), false, 'la clave de otra persona');
  assert.equal(await isSigned(file, '2.0.0', good), false, 'la clave real no firmó esto');
  for (const bad of [undefined, null, '', 'x', 7, ['a'], good.slice(4)]) assert.equal(await isSigned(file, '2.0.0', bad, pub), false);
  writeFileSync(file, 'instalador malo');
  assert.equal(await isSigned(file, '2.0.0', good, pub), false, 'otro contenido');
  assert.equal(Buffer.from(PUBLIC_KEY, 'base64').length, 44);
});
