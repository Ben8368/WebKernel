import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { loadCoreConfig } from '../extension/lib/core-config.ts';
import { isRuntimeAssetSource, verifyRuntimeSignature } from '../extension/lib/core-client.ts';
import { checkExtensionUpdate, findRegisteredUpdate } from '../extension/lib/extension-updates.ts';

test('runtime assets must finish downloading from an HTTPS GitHub origin', () => {
  assert.equal(isRuntimeAssetSource('https://github.com/'), true);
  assert.equal(isRuntimeAssetSource('https://release-assets.githubusercontent.com/'), true);
  for (const source of ['', 'http://github.com/', 'https://other.githubusercontent.com/',
    'https://example.test/', 'https://github.com:123/', 'blob:https://github.com/example']) {
    assert.equal(isRuntimeAssetSource(source), false);
  }
});

test('a Core rotation build accepts both designated keys until the old key is retired', async t => {
  const old = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const next = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = pair => pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const manifest = new TextEncoder().encode('Core runtime manifest fixture').buffer;
  const signature = pair => sign('RSA-SHA256', Buffer.from(manifest), pair.privateKey).toString('base64');
  globalThis.__CORE_RUNTIME_PUBLIC_KEY_B64__ = spki(old);
  t.after(() => {
    delete globalThis.__CORE_RUNTIME_PUBLIC_KEY_B64__;
    delete globalThis.__CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__;
  });
  assert.equal(await verifyRuntimeSignature(manifest, signature(old)), true);
  assert.equal(await verifyRuntimeSignature(manifest, signature(next)), false);
  globalThis.__CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__ = spki(next);
  assert.equal(await verifyRuntimeSignature(manifest, signature(old)), true);
  assert.equal(await verifyRuntimeSignature(manifest, signature(next)), true);
  globalThis.__CORE_RUNTIME_PUBLIC_KEY_B64__ = spki(next);
  delete globalThis.__CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__;
  assert.equal(await verifyRuntimeSignature(manifest, signature(old)), false);
});

test('public GitHub runtime config gates extension compatibility and kill switch', async t => {
  const configUrl = 'https://raw.githubusercontent.com/Ben8368/WebOS/main/runtime-config.json';
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '0.1.0' }) } };
  t.after(() => { delete globalThis.chrome; });
  let response = Response.json({ schemaVersion: 2, enabled: true, minimumExtensionVersion: '0.1.0', minimumCoreVersion: '1.0.0', latestCoreVersion: '1.0.0', releaseWindows: {}, revokedBuildIds: [] });
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, configUrl);
    return response;
  });

  const config = await loadCoreConfig();
  assert.equal(config.enabled, true);
  response = new Response(null, { status: 404 });
  await assert.rejects(loadCoreConfig(), /未公开或运行配置不可访问/);
  response = Response.json({ schemaVersion: 2, enabled: false, minimumExtensionVersion: '0.1.0', minimumCoreVersion: '1.0.0', latestCoreVersion: '1.0.0', releaseWindows: {}, revokedBuildIds: [], maintenanceMessage: '维护中' });
  await assert.rejects(loadCoreConfig(), /维护中/);
  response = Response.json({ schemaVersion: 1, enabled: true, minimumExtensionVersion: '0.1.0', minimumCoreVersion: '1.0.0', latestCoreVersion: '1.0.0', releaseWindows: {}, revokedBuildIds: [] });
  await assert.rejects(loadCoreConfig(), /格式无效/);
  const upgradeConfig = { schemaVersion: 2, enabled: true, minimumExtensionVersion: '0.2.0', minimumCoreVersion: '1.0.0',
    latestCoreVersion: '1.0.0', releaseWindows: { '0.2.0': new Date(Date.now() - 60_000).toISOString() },
    releaseBuildIds: { '0.2.0': 'github-release-42' }, revokedBuildIds: [] };
  response = Response.json(upgradeConfig);
  await assert.rejects(loadCoreConfig(), /版本过旧/);
  response = Response.json(upgradeConfig);
  assert.deepEqual(await checkExtensionUpdate(), {
    version: '0.2.0', releasePage: 'https://github.com/Ben8368/WebKernel/releases/tag/v0.2.0',
  });
  response = Response.json({ ...upgradeConfig, revokedBuildIds: ['github-release-42'] });
  assert.equal(await checkExtensionUpdate(), undefined);
  response = Response.json({ ...upgradeConfig, releaseBuildIds: undefined });
  assert.equal(await checkExtensionUpdate(), undefined);
});

test('update notices use the highest registered Chrome version within its lease', () => {
  const now = Date.parse('2026-12-14T10:00:00.000Z');
  const windows = {
    '0.2.9': '2026-12-14T09:00:00.000Z',
    '0.2.10': '2026-12-14T08:00:00.000Z',
    '1.0.0': '2026-11-14T10:00:00.000Z',
    '1.0.1': '2026-12-15T10:00:00.000Z',
    '1.0.2': 'invalid date',
    '65536.0.0': '2026-12-14T09:00:00.000Z',
    'https://example.invalid': '2026-12-14T09:00:00.000Z',
  };
  const releaseBuildIds = Object.fromEntries(Object.keys(windows).map((v, i) => [v, 'github-release-' + (i + 1)]));
  const config = { minimumExtensionVersion: '0.1.0', releaseWindows: windows, releaseBuildIds, revokedBuildIds: [] };
  assert.equal(findRegisteredUpdate('0.2.3', config, now).version, '0.2.10');
  assert.equal(findRegisteredUpdate('0.2.10', config, now), undefined);
  assert.equal(findRegisteredUpdate('0.2.3', { ...config, minimumExtensionVersion: '1.0.0' }, now), undefined);
  const revoked = { ...config, revokedBuildIds: [releaseBuildIds['0.2.10']] };
  assert.equal(findRegisteredUpdate('0.2.3', revoked, now).version, '0.2.9');
  assert.equal(findRegisteredUpdate('0.2.9', revoked, now), undefined);
  for (const id of [undefined, 42, 'github-release-invalid', ['github-release-42']]) {
    const invalid = { ...config, releaseBuildIds: { '0.2.10': id } };
    assert.equal(findRegisteredUpdate('0.2.3', invalid, now), undefined);
  }
});
