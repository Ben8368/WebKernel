import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { appStorageKey, assertCatalogAdvance, authorizeLaunch, installApp, refreshCatalog } from '../extension/app-catalog/manager.ts';
import { createSandboxMessageReader } from '../extension/app-catalog/sandbox-messages.ts';
import { fetchArtifact, verifyArtifact, verifyCatalog } from '../extension/app-catalog/protocol.ts';
import { createSandboxCapabilities } from '../extension/kernel/capabilities.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const sha256 = value => createHash('sha256').update(value).digest('hex');

function envelope(document, signer = privateKey) {
  const bytes = Buffer.from(JSON.stringify(document));
  return JSON.stringify({ keyId: 'core-app-v1', body: bytes.toString('base64'), signature: sign('RSA-SHA256', bytes, signer).toString('base64') });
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

test('an app rotation build verifies both catalog signers and old pinned packages', async t => {
  const next = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const unrelated = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const newPublicKey = next.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = key;
  globalThis.__CORE_APP_ROTATION_PUBLIC_KEY_B64__ = newPublicKey;
  t.after(() => {
    delete globalThis.__CORE_APP_PUBLIC_KEY_B64__;
    delete globalThis.__CORE_APP_ROTATION_PUBLIC_KEY_B64__;
  });
  const now = Date.now();
  const catalog = {
    type: 'app-catalog', schemaVersion: 1, sequence: 1, issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 60_000).toISOString(), apps: [], revokedManifestDigests: [],
  };
  const source = 'self.onmessage = () => {}';
  const manifest = {
    type: 'app-package', schemaVersion: 1, id: 'sandbox-sample', version: '1.0.0', minimumHostVersion: '0.1.0',
    hostApiVersion: 1, capabilities: ['sample.read'], entry: { file: 'app.js', size: source.length, sha256: sha256(source) },
  };
  function artifact(signer) {
    const manifestText = envelope(manifest, signer);
    return { entry: { id: manifest.id, version: manifest.version, title: '样例', description: '', manifestSha256: sha256(manifestText) }, manifestText, source };
  }
  for (const signer of [privateKey, next.privateKey]) {
    assert.equal((await verifyCatalog(envelope(catalog, signer), now)).sequence, 1);
    assert.deepEqual((await verifyArtifact(artifact(signer), '0.1.0')).capabilities, ['sample.read']);
  }
  await assert.rejects(verifyCatalog(envelope(catalog, unrelated.privateKey), now), /签名验证失败/);
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = newPublicKey;
  delete globalThis.__CORE_APP_ROTATION_PUBLIC_KEY_B64__;
  await assert.rejects(verifyArtifact(artifact(privateKey), '0.1.0'), /签名验证失败/);
  assert.deepEqual((await verifyArtifact(artifact(next.privateKey), '0.1.0')).capabilities, ['sample.read']);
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

test('signed runtime selects the verified executable and accepts legacy packages', async t => {
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = key;
  t.after(() => { delete globalThis.__CORE_APP_PUBLIC_KEY_B64__; });
  const definition = {
    schemaVersion: 1,
    view: { title: '核验', placesLabel: '地点', consent: '同意', startLabel: '开始', resultsLabel: '结果' },
    workflow: {
      start: ['find-covers', 'read-images', 'open-chat', 'build-prompt', 'prepare-chat', 'submit', 'collect-reply'],
      recover: 'collect-reply', stableReplyReads: 3,
    },
  };
  const source = JSON.stringify(definition);
  const manifest = {
    type: 'app-package', schemaVersion: 1, id: 'location-check', version: '1.0.0', minimumHostVersion: '0.1.0',
    hostApiVersion: 2, capabilities: ['location.check'],
    entry: { file: 'location-check.json', size: Buffer.byteLength(source), sha256: sha256(source) },
  };
  const artifact = (overrides, content = source) => {
    const doc = { ...manifest, ...overrides };
    const manifestText = envelope(doc);
    return {
      entry: { id: doc.id, version: doc.version, title: '核验', description: '', manifestSha256: sha256(manifestText) },
      manifestText, source: content,
    };
  };
  for (const runtime of [undefined, 'workflow']) {
    assert.deepEqual(await verifyArtifact(artifact({ runtime }), '0.1.0'), {
      executable: { runtime: 'workflow', windowId: 'location-check', definition, dependencies: [] }, capabilities: ['location.check'],
    });
  }
  for (const overrides of [
    { runtime: 'javascript' }, { runtime: null }, { runtime: 'constructor' },
    { runtime: 'workflow', hostApiVersion: 1 }, { runtime: 'workflow', id: 'another-app' },
    { runtime: 'workflow', capabilities: ['sample.read'] }, { runtime: 'workflow', entry: { ...manifest.entry, file: 'app.js' } },
    { runtime: 'javascript', hostApiVersion: 1, capabilities: [], entry: { ...manifest.entry, file: 'app.js' } },
    { dependencies: ['other-app'] },
  ]) {
    await assert.rejects(verifyArtifact(artifact(overrides), '0.1.0'), /清单字段/);
  }
  const malformed = JSON.stringify({ ...definition, workflow: { ...definition.workflow, recover: 'submit' } });
  await assert.rejects(verifyArtifact(artifact({
    runtime: 'workflow', entry: { ...manifest.entry, size: Buffer.byteLength(malformed), sha256: sha256(malformed) },
  }, malformed), '0.1.0'), /流程无效/);
});

test('a failed update preserves the installed version and a later catalog preserves revocations', async t => {
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = key;
  let saved;
  let failedWrite = false;
  let index;
  function release(version) {
    const source = 'self.onmessage = () => {}';
    const id = 'sandbox-sample';
    const manifestText = envelope({
      type: 'app-package', schemaVersion: 1, id, version, minimumHostVersion: '0.1.0',
      hostApiVersion: 1, capabilities: ['sample.read'],
      entry: { file: 'app.js', size: Buffer.byteLength(source), sha256: sha256(source) },
    });
    return { entry: { id, version, title: '样例', description: '', manifestSha256: sha256(manifestText) }, manifestText, source };
  }
  function publish(sequence, apps, revokedManifestDigests = []) {
    const now = Date.now();
    index = envelope({ type: 'app-catalog', schemaVersion: 1, sequence, apps, revokedManifestDigests,
      issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 60_000).toISOString() });
  }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_key, action) => action() } });
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '0.2.0' }) }, storage: { local: {
    get: async () => ({ [appStorageKey]: structuredClone(saved) }),
    async set(changes) {
      const next = changes[appStorageKey];
      if (failedWrite && next.apps[0]?.entry.version === '1.1.0') throw new Error('Storage write failed');
      saved = structuredClone(next);
    },
  } } };
  t.after(() => {
    delete navigator.locks;
    delete globalThis.chrome;
    delete globalThis.__CORE_APP_PUBLIC_KEY_B64__;
  });
  t.mock.method(globalThis, 'fetch', async url => {
    const response = new Response(index);
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
  const previous = release('1.0.0');
  const next = release('1.1.0');
  publish(1, [previous.entry]);
  await installApp({ artifact: previous }, ['sample.read']);
  publish(2, [next.entry]);
  failedWrite = true;
  await assert.rejects(installApp({ artifact: next }, ['sample.read']), /Storage write failed/);
  assert.equal((await authorizeLaunch(previous.entry.id)).app.entry.version, '1.0.0');
  failedWrite = false;
  await installApp({ artifact: next }, ['sample.read']);
  assert.equal((await authorizeLaunch(next.entry.id)).app.entry.version, '1.1.0');
  publish(3, [], [next.entry.manifestSha256]);
  await assert.rejects(authorizeLaunch(next.entry.id), /撤销/);
  publish(4, [next.entry]);
  await assert.rejects(refreshCatalog(), /缺少已生效的撤销记录/);
});

test('sandbox messages have independent quotas and bounded arguments', () => {
  const read = createSandboxMessageReader();
  const request = { type: 'request', requestId: 1, method: 'sample.read' };
  assert.deepEqual(read({ ...request, padding: 'ignored' }), { ...request, args: undefined });
  assert.throws(() => read(request), /请求次数或编号/);
  for (let requestId = 2; requestId <= 8; requestId++) read({ ...request, requestId });
  assert.throws(() => read({ ...request, requestId: 9 }), /请求次数或编号/);
  const next = createSandboxMessageReader();
  assert.throws(() => next({ ...request, args: ['invalid'] }), /参数无效/);
  assert.deepEqual(next(request), { ...request, args: undefined });
  assert.throws(() => next({ type: 'result', title: '结果', rows: Array(21).fill('测试') }), /无效的测试结果/);
});

test('sandbox kernel requires both declared capability and current grant', () => {
  const capabilities = ['sample.read'];
  const denied = { error: 'permission-denied' };
  const session = createSandboxCapabilities(capabilities);
  assert.equal(session.invoke('sample.read', undefined, capabilities).value.length, 2);
  assert.deepEqual(session.invoke('sample.read', undefined, []), denied);
  assert.deepEqual(createSandboxCapabilities([]).invoke('sample.read', undefined, capabilities), denied);
  assert.deepEqual(session.invoke('sample.read', [], capabilities), denied);
  for (const method of ['location.check', 'browser.tabs.open', 'constructor', ['sample.read']]) {
    assert.deepEqual(createSandboxCapabilities([method]).invoke(method, undefined, [method]), denied);
  }
});

test('resource handles are bound to one sandbox run and its current grants', () => {
  const capabilities = ['sample.records'];
  const denied = { error: 'permission-denied' };
  const first = createSandboxCapabilities(capabilities);
  const second = createSandboxCapabilities(capabilities);
  const { value: handle } = first.invoke('sample.open', undefined, capabilities);
  assert.equal(first.invoke('sample.get', handle, capabilities).value.length, 2);
  assert.deepEqual(second.invoke('sample.get', handle, capabilities), denied);
  assert.deepEqual(first.invoke('sample.get', handle, []), denied);
  assert.equal(first.invoke('sample.close', handle, capabilities).value, true);
  assert.deepEqual(first.invoke('sample.get', handle, capabilities), denied);
  const { value: other } = first.invoke('sample.open', undefined, capabilities);
  first.close();
  assert.deepEqual(first.invoke('sample.open', undefined, capabilities), denied);
  assert.ok(second.invoke('sample.open', undefined, capabilities).value);
  assert.deepEqual(first.invoke('sample.get', other, capabilities), denied);
});

test('签名工作台拒绝未知 API、重复或未列出的入口，手动输入受授权和会话限制', async t => {
  globalThis.__CORE_APP_PUBLIC_KEY_B64__ = key;
  t.after(() => { delete globalThis.__CORE_APP_PUBLIC_KEY_B64__; });
  const entry = { id: 'test', title: '示例', description: '', version: '1.0.0', manifestSha256: 'a'.repeat(64) };
  const workspace = { kernelApi: 1, osApi: 1, title: '工作台', apps: ['test'] };
  const index = { type: 'app-catalog', schemaVersion: 1, sequence: 1, issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(), apps: [entry], revokedManifestDigests: [], workspace };
  assert.deepEqual((await verifyCatalog(envelope(index))).workspace, workspace);
  for (const patch of [{ kernelApi: 2 }, { osApi: 0 }, { apps: ['test', 'test'] }, { apps: ['missing'] }, { title: '' }]) {
    await assert.rejects(verifyCatalog(envelope({ ...index, workspace: { ...workspace, ...patch } })), /工作台入口/);
  }
  await assert.rejects(verifyCatalog(envelope({ ...index, revokedManifestDigests: [entry.manifestSha256] })), /工作台入口/);
  const grants = ['input.text'];
  const call = (session, allowed = grants) => session.invoke('input.text', undefined, allowed);
  const session = createSandboxCapabilities(grants, '本次输入');
  assert.deepEqual(call(session), { value: '本次输入' });
  assert.ok(call(session, []).error);
  assert.ok(call(createSandboxCapabilities([], '内容')).error);
  assert.ok(call(createSandboxCapabilities(grants, 'a'.repeat(32769))).error);
  session.close();
  assert.ok(call(session).error);
});
