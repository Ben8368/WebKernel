import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { requireCurrentSearchDriver, resolveSearchDriver, verifyDriverCatalog, verifySearchDriver } from '../extension/drivers/xhs-search.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const hash = text => createHash('sha256').update(text).digest('hex');
const definition = {
  type: 'site-driver', schemaVersion: 1, id: 'xhs-search', version: '1.0.0',
  origin: 'https://www.xiaohongshu.com', operation: 'read-search-covers', selectors: { card: '.card', cover: 'img' },
};

function envelope(document, keyId = 'core-driver-v1') {
  const body = Buffer.from(JSON.stringify(document));
  return JSON.stringify({ keyId, body: body.toString('base64'), signature: sign('RSA-SHA256', body, privateKey).toString('base64') });
}

const asset = envelope(definition);
const identity = { id: definition.id, version: definition.version, sha256: hash(asset) };
const now = Date.now();
const document = {
  type: 'driver-catalog', schemaVersion: 1, sequence: 1, driver: identity, revokedDigests: [],
  issuedAt: new Date(now - 1_000).toISOString(), expiresAt: new Date(now + 60_000).toISOString(),
};

test('driver verification requires a separate trust root, fixed scope, digest, and current catalog', async () => {
  const { driver, fence } = await verifyDriverCatalog(envelope(document), key, now);
  assert.deepEqual(driver, identity);
  assert.equal((await verifySearchDriver(asset, key, driver, fence.expires)).card, '.card');
  await assert.rejects(verifyDriverCatalog(envelope(document, 'core-app-v1'), key, now), /密钥标识/);
  await assert.rejects(verifyDriverCatalog(envelope(document), key, now + 60_000), /有效期/);
  await assert.rejects(verifySearchDriver(asset + ' ', key, driver, fence.expires), /摘要/);
  const foreign = envelope({ ...definition, origin: 'https://example.com' });
  await assert.rejects(verifySearchDriver(foreign, key, { ...driver, sha256: hash(foreign) }, fence.expires), /不兼容/);
});

test('newly revoked drivers fail closed and catalog rollback cannot restore them', async t => {
  let storage = {};
  let index = envelope(document);
  const globals = {
    __CORE_DRIVER_PUBLIC_KEY_B64__: key,
    chrome: { storage: { local: {
      async get() { return storage; },
      async set(next) { storage = next; },
    } } },
    navigator: { locks: { request: (_name, fn) => fn() } },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  t.mock.method(globalThis, 'fetch', async url => {
    const response = new Response(url.endsWith('/drivers.json') ? index : asset);
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
  const driver = await resolveSearchDriver();
  await requireCurrentSearchDriver(driver);
  index = envelope({ ...document, sequence: 2, driver: null, revokedDigests: [identity.sha256] });
  await assert.rejects(resolveSearchDriver(), /没有可用/);
  await assert.rejects(requireCurrentSearchDriver(driver), /撤销/);
  index = envelope(document);
  await assert.rejects(resolveSearchDriver(), /回退/);
  index = envelope({ ...document, sequence: 3 });
  await assert.rejects(resolveSearchDriver(), /撤销记录被移除/);
});
