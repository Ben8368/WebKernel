import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { changePermission, permissionLabels } from '../extension/kernel/permissions.ts';
import { acquireLease, powerStatus, withLease } from '../extension/kernel/power.ts';
import { registerWorkspaceCommands, startRouter } from '../extension/kernel/workspace-ipc.ts';
import { copyDiagnostics } from '../extension/hal/offscreen.ts';
import { bindCapabilities } from '../extension/kernel/registry.ts';

test('沙箱存储隔离，撤权、越权及超长参数均拒绝', async t => {
  let allowed = true;
  const data = {};
  globalThis.chrome = { permissions: { contains: async () => true }, storage: { local: {
    set: async patch => Object.assign(data, patch), get: async () => data,
  } } };
  t.after(() => delete globalThis.chrome);
  const first = bindCapabilities('first', ['storage.app'], async () => allowed);
  const second = bindCapabilities('second', ['storage.app'], async () => true);
  assert.equal((await first('storage.write', '设置')).value, true);
  assert.equal((await first('storage.read')).value, '设置');
  assert.equal((await second('storage.read')).value, null);
  assert.ok((await first('storage.write', 'x'.repeat(65))).error);
  assert.ok((await first('system.memory')).error);
  allowed = false;
  assert.ok((await first('storage.read')).error);
});

test('内核源码不能引用具体应用、站点或 Shell', async () => {
  for (const path of await readdir('extension', { recursive: true })) {
    if (!/\.tsx?$/.test(path)) continue;
    assert.doesNotMatch(await readFile(`extension/${path}`, 'utf8'), /location-check|xiaohongshu|doubao|workspace-settings|@os\/|@webos\/|from ['"]react['"]/, path);
  }
});

test('可选权限声明与内核登记一致，拒绝未登记和必选权限', async t => {
  const manifest = JSON.parse(await readFile('extension/manifest.json'));
  assert.deepEqual(Object.keys(permissionLabels).sort(), manifest.optional_permissions.sort());
  globalThis.chrome = { runtime: { getManifest: () => manifest }, permissions: { request: request => request } };
  t.after(() => delete globalThis.chrome);
  assert.deepEqual(changePermission('<all_urls>', true), { origins: ['<all_urls>'] });
  assert.deepEqual(changePermission('history', true), { permissions: ['history'] });
  for (const key of ['constructor', 'storage', 'debugger', 'unlimitedStorage']) {
    assert.throws(() => changePermission(key, true));
  }
});

test('租约有上限且异常时释放，离屏文档串行创建并清理', async t => {
  assert.throws(() => acquireLease('x', 240001));
  await assert.rejects(withLease('x', async () => { throw Error('中断'); }));
  assert.equal(powerStatus().leases, 0);
  const events = [];
  globalThis.chrome = { permissions: { contains: async () => true },
    runtime: { ContextType: {}, getURL: x => x, getContexts: async () => [], sendMessage: async ({ id, text }) => ({ id, ok: !!text }) },
    offscreen: { Reason: {}, createDocument: async () => events.push('create'), closeDocument: async () => events.push('close') } };
  t.after(() => delete globalThis.chrome);
  await Promise.all([assert.rejects(copyDiagnostics('')), copyDiagnostics('ok')]);
  assert.deepEqual(events, ['create', 'close', 'create', 'close']);
});

test('IPC 绑定顶层文档，不接受其他文档重放或未注册方法', async t => {
  let listen, calls = 0;
  globalThis.chrome = { runtime: { id: 'host', getURL: path => `chrome-extension://host/${path}`,
    onMessage: { addListener: fn => { listen = fn; } } } };
  t.after(() => delete globalThis.chrome);
  registerWorkspaceCommands('demo', new Set(['run']), async () => ++calls);
  startRouter();
  const sender = { id: 'host', url: chrome.runtime.getURL('workspace.html'), frameId: 0, documentId: 'one' };
  const hello = { channel: 'webkernel', protocolVersion: 1, method: 'kernel.hello', requestId: crypto.randomUUID() };
  assert.equal(listen(hello, { ...sender, frameId: 1 }, assert.fail), false);
  const session = await new Promise(resolve => listen(hello, sender, resolve));
  const request = { ...hello, params: {}, method: 'demo.run', sessionId: session.result, bootId: session.bootId, requestId: crypto.randomUUID() };
  const send = (msg, who = sender) => new Promise(resolve => listen(msg, who, resolve));
  assert.equal((await send(request, { ...sender, documentId: 'two' })).code, 'STALE_SESSION');
  assert.equal((await send({ ...request, method: 'constructor' })).ok, false);
  const responses = await Promise.all([send(request), send(request)]);
  assert.equal(responses.filter(r => r.ok).length, 1);
  assert.equal(calls, 1);
});
