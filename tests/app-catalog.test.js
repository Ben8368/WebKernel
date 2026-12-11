import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { assertCatalogAdvance } from '../extension/app-catalog/manager.ts';
import { fetchArtifact, verifyCatalog } from '../extension/app-catalog/protocol.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const sha256 = value => createHash('sha256').update(value).digest('hex');

function envelope(document) {
  const bytes = Buffer.from(JSON.stringify(document));
  return JSON.stringify({ keyId: 'core-app-v1', body: bytes.toString('base64'), signature: sign('RSA-SHA256', bytes, privateKey).toString('base64') });
}

test('catalog checks signature, type, expiry, and persisted replay fence', async t => {
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = key;
  t.after(() => { delete globalThis.__CORE_APP_PUBLIC_KEY_B64__; });
  const document = {
    type: 'app-catalog', schemaVersion: 1, sequence: 4, issuedAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(), apps: [], revokedManifestDigests: [],
  };
  const signed = envelope(document);
  const catalog = await verifyCatalog(signed);
  assert.doesNotThrow(() => assertCatalogAdvance({ sequence: 4, digest: catalog.digest }, catalog));
  assert.throws(() => assertCatalogAdvance({ sequence: 4, digest: 'different' }, catalog), /同一序号/);
  assert.throws(() => assertCatalogAdvance({ sequence: 5, digest: catalog.digest }, catalog), /回退/);
  await assert.rejects(verifyCatalog(signed, Date.parse(document.expiresAt)), /过期/);
  await assert.rejects(verifyCatalog(envelope({ ...document, type: 'app-package' })), /协议版本/);
  const tampered = { ...JSON.parse(signed), body: Buffer.from(JSON.stringify({ ...document, sequence: 5 })).toString('base64') };
  await assert.rejects(verifyCatalog(JSON.stringify(tampered)), /签名验证失败/);
});

test('package checks source origin, manifest identity, permissions, and artifact bytes', async t => {
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = key;
  t.after(() => { delete globalThis.__CORE_APP_PUBLIC_KEY_B64__; });
  const source = 'self.onmessage = () => {}';
  const manifest = {
    type: 'app-package', schemaVersion: 1, id: 'sandbox-sample', version: '1.0.0', minimumHostVersion: '0.1.0',
    hostApiVersion: 1, capabilities: ['sample.read'], entry: { file: 'app.js', size: source.length, sha256: sha256(source) },
  };
  const entry = { id: manifest.id, version: manifest.version, title: '样例', description: '', manifestSha256: sha256(envelope(manifest)) };
  let encoded = envelope(manifest);
  let script = source;
  let origin = 'https://release-assets.githubusercontent.com/fixture';
  t.mock.method(globalThis, 'fetch', async url => {
    const response = new Response(url.endsWith('app.js') ? script : encoded);
    Object.defineProperty(response, 'url', { value: origin });
    return response;
  });
  assert.deepEqual((await fetchArtifact(entry, '0.1.0')).capabilities, ['sample.read']);
  await assert.rejects(fetchArtifact(entry, '0.0.1'), /更新的 MV3/);
  script = '0'.repeat(source.length);
  await assert.rejects(fetchArtifact(entry, '0.1.0'), /SHA-256/);
  encoded = envelope({ ...manifest, capabilities: ['network'] });
  await assert.rejects(fetchArtifact(entry, '0.1.0'), /清单.*摘要/);
  await assert.rejects(fetchArtifact({ ...entry, manifestSha256: sha256(encoded) }, '0.1.0'), /清单字段/);
  origin = 'https://example.invalid/fixture';
  await assert.rejects(fetchArtifact(entry, '0.1.0'), /来源无效/);
});
