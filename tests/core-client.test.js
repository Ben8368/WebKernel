import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCoreConfig } from '../extension/lib/core-config.ts';
import { isRuntimeAssetSource } from '../extension/lib/core-client.ts';

test('runtime assets must finish downloading from an HTTPS GitHub origin', () => {
  assert.equal(isRuntimeAssetSource('https://github.com/'), true);
  assert.equal(isRuntimeAssetSource('https://release-assets.githubusercontent.com/'), true);
  for (const source of ['', 'http://github.com/', 'https://other.githubusercontent.com/',
    'https://example.test/', 'https://github.com:123/', 'blob:https://github.com/example']) {
    assert.equal(isRuntimeAssetSource(source), false);
  }
});

test('public GitHub runtime config gates extension compatibility and kill switch', async t => {
  const configUrl = 'https://raw.githubusercontent.com/Ben8368/oai-ads-workflow-core/main/runtime-config.json';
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
  response = Response.json({ schemaVersion: 2, enabled: true, minimumExtensionVersion: '0.2.0', minimumCoreVersion: '1.0.0', latestCoreVersion: '1.0.0', releaseWindows: {}, revokedBuildIds: [] });
  await assert.rejects(loadCoreConfig(), /版本过旧/);
});
