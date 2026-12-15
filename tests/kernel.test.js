import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { changePermission, permissionLabels } from '../extension/kernel/permissions.ts';
import { acquireLease, powerStatus, withLease } from '../extension/kernel/power.ts';
import { registerWorkspaceCommands, startRouter } from '../extension/kernel/workspace-ipc.ts';
import { copyDiagnostics } from '../extension/hal/offscreen.ts';
import { bindCapabilities, createSyscalls, syscalls } from '../extension/kernel/registry.ts';
import { InstanceManager, instanceSnapshot, windows } from '../extension/kernel/instances.ts';
import { createTaskRuntime } from '../extension/kernel/task-runtime.ts';
import { capabilityMatrix } from '../extension/hal/matrix.ts';
import { createSandboxMessageReader } from '../extension/app-catalog/sandbox-messages.ts';

test('系统调用版本、结构、授权和资源句柄仅在本实例有效', async () => {
  const api = createSyscalls('a', ['sample.records', 'crypto.sha256', 'input.text'], async () => true, '文本');
  const other = createSyscalls('a', ['sample.records'], async () => true);
  const request = (method, input = {}) => ({ version: 1, method, input });
  const call = (method, input) => api.invoke(request(method, input));
  const message = { type: 'request', requestId: 1, ...request('crypto.sha256', { text: 'abc' }) };
  const read = createSandboxMessageReader();
  for (const wrong of [{ version: 2 }, { args: '' }, { input: { text: {} } }, { input: { handle: '', text: '' } },
    { input: { text: 'x'.repeat(65) } }, { input: { extra: '' } }]) assert.throws(() => read({ ...message, ...wrong }));
  assert.deepEqual(read(message), message);
  assert.throws(() => read(message));
  assert.equal(new Set(syscalls.map(s => s.method)).size, syscalls.length);
  assert.ok(syscalls.every(s => s.version === 1 && s.capability && s.input && s.output));
  assert.match((await api.invoke(message)).value.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual((await call('input.text')).value, { text: '文本' });
  assert.ok((await call('input.text', { text: '' })).error);
  assert.ok((await call('sample.read')).error);
  assert.ok((await call('crypto.sha256', { handle: 'abc' })).error);
  const handle = (await call('sample.open')).value;
  assert.ok((await call('sample.open')).value);
  assert.ok((await call('sample.open')).error);
  assert.ok((await other.invoke(request('sample.get', handle))).error);
  assert.equal((await call('sample.get', handle)).value.records.length, 2);
  assert.deepEqual((await call('sample.close', handle)).value, { ok: true });
  assert.ok((await call('sample.get', handle)).error);
  api.close();
  assert.ok((await call('input.text')).error);
  other.close();
});

test('文件句柄拒绝路径越界、跨实例、超额写入和撤权后的使用', async () => {
  let allowed = true;
  const first = createSyscalls('files', ['vfs.app'], async () => allowed);
  const second = createSyscalls('files', ['vfs.app'], async () => true);
  const call = (method, input, runner = first) => runner.invoke({ version: 1, method: 'vfs.' + method, input });
  for (const text of ['tmp/16', '../db/0', 'opfs/../1', 'tmp/01', 'tmp/0/']) assert.ok((await call('open', { text })).error);
  const file = (await call('open', { text: 'tmp/0' })).value;
  assert.ok((await call('write', { ...file, text: '内容' })).value.ok);
  assert.ok((await call('write', { ...file, text: 'x'.repeat(8193) })).error);
  assert.ok((await call('read', file, second)).error);
  assert.deepEqual((await call('read', file)).value, { text: '内容' });
  allowed = false;
  assert.ok((await call('read', file)).error);
  first.close();
  allowed = true;
  assert.ok((await call('read', file)).error);
  const next = (await call('open', { text: 'tmp/0' }, second)).value;
  assert.equal((await call('read', next, second)).value.text, '');
  second.close();
});

test('下载事件按扩展过滤，计数有界，撤权不再投递，退出移除监听', async t => {
  let receive;
  let granted = true;
  globalThis.chrome = { runtime: { id: 'host' }, permissions: { contains: async () => granted },
    downloads: { onCreated: { addListener: fn => { receive = fn; }, removeListener: () => { receive = undefined; } } } };
  t.after(() => delete globalThis.chrome);
  const session = createSyscalls('demo', ['events.downloads'], async () => true);
  const call = (method, input = {}) => session.invoke({version: 1, method: 'events.downloads.' + method, input});
  const subscription = (await call('open')).value;
  receive({ byExtensionId: 'other' });
  assert.deepEqual((await call('read', subscription)).value.events, []);
  for (let n = 0; n < 300; n++) receive({ byExtensionId: 'host', url: 'private' });
  assert.deepEqual((await call('read', subscription)).value.events, [{type: 'created', count: 255}]);
  granted = false;
  assert.ok((await call('read', subscription)).error);
  session.close();
  assert.equal(receive, undefined);
});

test('站点事件按实例、主文档与来源过滤，导航或撤权清除计数与监听', async t => {
  function event() {
    const listeners = new Set();
    return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn),
      emit: data => [...listeners].forEach(fn => fn(data)), listeners };
  }
  const origin = 'https://example.test';
  const target = { origin, tabId: 5, documentId: 'current' };
  const detail = { ...target, frameId: 0, url: origin + '/private', initiator: origin };
  const committed = event(), history = event(), completed = event(), removed = event();
  globalThis.chrome = {
    permissions: { contains: async () => true, onRemoved: removed }, tabs: { onRemoved: event() },
    webNavigation: { onCommitted: committed, onHistoryStateUpdated: history, onReferenceFragmentUpdated: event(),
      getFrame: async () => detail }, webRequest: { onCompleted: completed },
  };
  t.after(() => delete globalThis.chrome);
  const session = createSyscalls('demo', ['events.navigation', 'events.network'], async () => true, '', target);
  const other = createSyscalls('other', ['events.network'], async () => true);
  const call = (method, input = {}, client = session) => client.invoke({ version: 1, method: 'events.' + method, input });
  assert.ok((await call('network.open', {}, other)).error);
  const net = (await call('network.open')).value;
  const nav = (await call('navigation.open')).value;
  for (const patch of [{ tabId: 6 }, { frameId: 1 }, { documentId: 'old' }, { url: origin + '.evil/' }, { initiator: '' }]) {
    completed.emit({ ...detail, ...patch });
  }
  completed.emit(detail);
  history.emit(detail);
  assert.ok((await call('network.read', net, other)).error);
  assert.deepEqual((await call('network.read', net)).value.events, [{type: 'completed', count: 1}]);
  assert.deepEqual((await call('navigation.read', nav)).value.events, [{type: 'navigation', count: 1}]);
  completed.emit(detail);
  committed.emit({ ...detail, documentId: 'next' });
  assert.ok((await call('network.read', net)).error);
  assert.equal(completed.listeners.size, 0);
  const next = (await call('navigation.open')).value;
  removed.emit({ origins: [origin + '/*'] });
  assert.ok((await call('navigation.read', next)).error);
  assert.equal(history.listeners.size, 0);
  session.close();
  other.close();
});

test('HAL 矩阵覆盖清单权限并区分接口存在、声明和授权，不执行被探测的方法', async () => {
  const manifest = JSON.parse(await readFile('extension/manifest.json'));
  const browser = { runtime: { getManifest: () => manifest, getPlatformInfo: async () => ({ os: 'win' }) },
    permissions: { getAll: async () => ({ permissions: ['storage'] }) }, idle: { queryState: assert.fail } };
  const rows = await capabilityMatrix(browser);
  const disabled = rows.filter(row => ['debugger', 'nativeMessaging'].includes(row.permission));
  assert.equal(disabled.length, 2);
  assert.ok(disabled.every(row => row.declaration === 'absent' && !row.granted));
  assert.ok(disabled.every(row => row.availability === '默认禁用'));
  assert.deepEqual(rows.filter(row => !disabled.includes(row)).flatMap(row => row.permission ? [row.permission] : []).sort(),
    [...manifest.permissions, ...manifest.optional_permissions].sort());
  assert.ok(rows.every(row => row.minimumChrome === '120' && row.platform === 'win'));
  const idle = rows.find(row => row.api === 'idle');
  assert.equal(idle.declaration, 'optional');
  assert.equal(idle.since, 116);
  assert.equal(rows.find(row => row.api === 'alarms').since, 120);
  assert.equal(rows.find(row => row.api === 'contextMenus').since, null);
  assert.equal(idle.present, true);
  assert.equal(idle.granted, false);
  assert.equal(idle.availability, '待授权');
  const storage = rows.find(row => row.permission === 'storage');
  assert.equal(storage.granted, true);
  assert.equal(storage.present, false);
  assert.equal(storage.availability, '接口缺失');
  manifest.optional_permissions = [];
  assert.equal((await capabilityMatrix(browser)).find(row => row.api === 'idle').declaration, 'absent');
  assert.equal((await capabilityMatrix(browser)).find(row => row.api === 'idle').availability, '当前构建未声明');
});

test('同一应用的窗口与后台独立退出，暂停取消排队恢复并保留退出原因', async t => {
  const win = windows.start('demo', undefined, true);
  t.after(() => win.stop());
  const gate = Promise.withResolvers();
  const reason = new Error('暂停');
  let runs = 0;
  const runtime = createTaskRuntime({}, async signal => {
    runs++;
    await gate.promise;
    assert.equal(signal.reason, reason);
  }, assert.fail, 'demo');
  const done = runtime.kick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(instanceSnapshot().map(item => item.kind), ['window', 'task']);
  win.suspend();
  assert.equal(instanceSnapshot()[0].state, 'suspended');
  win.stop();
  assert.equal(powerStatus().instances.length, 1);
  runtime.resume();
  runtime.resume();
  runtime.pause(reason);
  gate.resolve();
  await done;
  assert.equal(runs, 1);
  assert.deepEqual(instanceSnapshot(), []);
  assert.equal(powerStatus().leases, 0);
});

test('连续唤醒合并为一次后续运行，失败后实例和租约均释放', async () => {
  const errors = [];
  let runs = 0;
  const runtime = createTaskRuntime({}, async () => { if (++runs === 2) throw new Error('失败'); }, e => errors.push(e), 'demo');
  const done = runtime.kick();
  runtime.resume();
  runtime.resume();
  await done;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runs, 2);
  assert.equal(errors.length, 1);
  assert.deepEqual(instanceSnapshot(), []);
  assert.equal(powerStatus().leases, 0);
});

test('实例在检查点挂起，停止后回收一次，异常不阻塞其余资源释放', async () => {
  const manager = new InstanceManager();
  const parent = new AbortController();
  const first = manager.start('a', parent.signal, true);
  const second = manager.start('b');
  assert.throws(() => manager.start('a'), /运行/);
  const events = [];
  first.defer(() => events.push(1));
  first.defer(() => { throw new Error('释放失败'); });
  first.defer(() => events.push(2));
  assert.equal(second.suspend(), false);
  assert.equal(first.suspend(), true);
  const pending = first.checkpoint().then(() => events.push(0));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, []);
  assert.equal(first.resume(), true);
  await pending;
  first.suspend();
  const stopped = first.checkpoint();
  parent.abort();
  await assert.rejects(stopped, /abort/i);
  first.stop();
  assert.deepEqual(events, [0, 2, 1]);
  assert.equal(first.resume(), false);
  assert.equal(second.state, 'running');
  const replacement = manager.start('a');
  assert.notEqual(first.instanceId, replacement.instanceId);
  replacement.finish('failed');
  manager.stopAll();
  assert.equal([...manager.active()].length, 0);
});
import { createReleaseSource, releaseSource } from '../extension/lib/release-source.ts';
import { canBatch, runTextWorkflow } from '../extension/kernel/text-workflow.ts';

test('构建配置隔离应用与宿主仓库，拒绝 URL、路径穿越和未知版本', () => {
  const config = { schemaVersion: 1, repository: 'org/apps', branch: 'stable', extensionRepository: 'org/kernel' };
  const source = createReleaseSource(config);
  assert.equal(source.index('registry/catalog.json'), 'https://raw.githubusercontent.com/org/apps/stable/registry/catalog.json');
  assert.equal(source.asset('v1', 'app.js'), 'https://github.com/org/apps/releases/download/v1/app.js');
  assert.equal(source.extensionReleasePage('1.0.0'), 'https://github.com/org/kernel/releases/tag/v1.0.0');
  assert.equal(releaseSource.index('registry/catalog.json'), 'https://raw.githubusercontent.com/Ben8368/WebOS/main/registry/catalog.json');
  for (const invalid of [{ schemaVersion: 2 }, { repository: 'https://example.org' }, { branch: '..' },
    { branch: 'a%2fb' }, { extensionRepository: 'a/b?x' }]) assert.throws(() => createReleaseSource({ ...config, ...invalid }));
  assert.throws(() => source.asset('v1', '../app.js'));
  assert.throws(() => source.index('../catalog.json'));
  assert.equal(source.acceptsAsset('https://user@github.com/'), false);
});

test('只读分组按完成前缀恢复，取消、输入变化和写入失败都停止后续步骤', async () => {
  assert.equal(canBatch(['input.text']), true);
  assert.equal(canBatch(['input.text', 'storage.app']), false);
  const controller = new AbortController();
  const calls = [];
  let saved;
  const run = (text, previous, digest = 'a', commit = async next => { saved = next; }, signal = controller.signal) =>
    runTextWorkflow(text, digest, previous, signal, async group => {
      calls.push(group);
      return { title: '结果', rows: [] };
    }, commit);
  const text = '第一组\r\n \r\n第二组\n\n第三组';
  for (const invalid of [' ', 'a'.repeat(32769), Array(17).fill('a').join('\n\n')]) await assert.rejects(run(invalid));
  await assert.rejects(run(text, undefined, 'a', async next => { saved = next; controller.abort(); }), /abort/i);
  assert.equal(saved.results.length, 1);
  assert.doesNotMatch(JSON.stringify(saved), /第一组|第二组/);
  const fresh = new AbortController().signal;
  await assert.rejects(run(text, saved, 'b', undefined, fresh), /核对/);
  await assert.rejects(run(text + 'x', saved, 'a', undefined, fresh), /核对/);
  await assert.rejects(run(text, saved, 'a', async () => { throw new Error('写入失败'); }, fresh), /写入失败/);
  assert.deepEqual(calls, ['第一组', '第二组']);
  await run(text, saved, 'a', undefined, fresh);
  assert.deepEqual(calls, ['第一组', '第二组', '第二组', '第三组']);
  assert.equal(saved.results.length, 3);
  await assert.rejects(run(text, saved, 'a', undefined, fresh), /核对/);
});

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

test('租约有上限且异常时释放，剪贴板复用离屏文档且不打断后台任务', async t => {
  assert.throws(() => acquireLease('x', 240001));
  await assert.rejects(withLease('x', async () => { throw Error('中断'); }));
  assert.equal(powerStatus().leases, 0);
  const events = [];
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    locks: { request: async (name, callback) => {
      assert.equal(name, 'webkernel-offscreen');
      return callback();
    } },
  } });
  t.after(() => {
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    else delete globalThis.navigator;
  });
  globalThis.chrome = { permissions: { contains: async () => true },
    runtime: { ContextType: {}, getURL: x => x, getContexts: async () => events.length ? [{}] : [], sendMessage: async ({ id, text }) => ({ id, ok: !!text }) },
    offscreen: { Reason: {}, createDocument: async () => events.push('create'), closeDocument: async () => events.push('close') } };
  t.after(() => delete globalThis.chrome);
  await Promise.all([assert.rejects(copyDiagnostics('')), copyDiagnostics('ok')]);
  assert.deepEqual(events, ['create']);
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

test('HAL 只返回授权的汇总值，每次复查当前权限且不暴露浏览器对象', async t => {
  const allowed = new Set(['downloads', 'system.cpu']);
  let active = true;
  let queries = 0;
  globalThis.chrome = {
    permissions: { contains: async ({ permissions }) => permissions.every(p => allowed.has(p)) },
    runtime: { id: 'self', getPlatformInfo: async () => ({ os: 'win', arch: 'x86-64', extra: 'hidden' }) },
    system: {
      display: { getInfo: async () => { queries++; return [{ name: 'hidden' }]; } },
      cpu: { getInfo: async () => ({ numOfProcessors: 8, modelName: 'hidden' }) },
    },
    downloads: { search: async () => [{ byExtensionId: 'self', url: 'hidden' }, { byExtensionId: 'other' }] },
  };
  t.after(() => delete globalThis.chrome);
  const call = bindCapabilities('demo', ['system.platform', 'system.displays', 'system.cpu', 'downloads.active'], async () => active);
  assert.deepEqual(await call('system.platform'), { value: { os: 'win', arch: 'x86-64' } });
  assert.deepEqual(await call('system.cpu'), { value: 8 });
  assert.deepEqual(await call('downloads.active'), { value: 1 });
  assert.ok((await call('system.displays')).error);
  assert.equal(queries, 0);
  allowed.add('system.display');
  assert.deepEqual(await call('system.displays'), { value: 1 });
  assert.ok((await call('system.displays', 'one')).error);
  active = false;
  assert.ok((await call('system.displays')).error);
  assert.equal(queries, 1);
  assert.ok((await call('system.platform')).error);
});
