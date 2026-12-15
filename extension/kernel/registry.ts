import { browserFeatures, browserPermissions, browserSystem, localStorageArea } from '../hal/browser';
import { listActiveDownloads } from '../hal/downloads';
import { AppFiles } from '../hal/files';
import { EventSubscriptions } from './events';

type Definition = {
  capability: string;
  permission?: chrome.runtime.ManifestPermission;
  input: 'none' | 'text' | 'handle' | 'write';
  output: keyof typeof checks;
  local?: boolean;
  run: (key: string, arg: string | undefined, session: Session, text?: string) => unknown;
};

const sample = [{ name: '测试记录 A', count: 3 }, { name: '测试记录 B', count: 2 }];
const denied = { error: 'permission-denied' } as const;
const short = (v: unknown) => typeof v === 'string' && v.length <= 64;
const checks: Record<'preference' | 'ok' | 'count' | 'idle' | 'platform' | 'digest' | 'text' | 'features' | 'handle' | 'records' | 'events',
  (value: unknown) => boolean> = {
  preference: (v: unknown) => v === null || short(v),
  ok: (v: unknown) => v === true,
  count: (v: number) => Number.isSafeInteger(v) && v >= 0,
  idle: (v: string) => ['active', 'idle', 'locked'].includes(v),
  platform: (v: { os: string; arch: string }) => short(v?.os) && short(v?.arch),
  digest: (v: string) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v),
  text: (v: string) => typeof v === 'string' && v.length <= 32768,
  features: (v: object) => Object.values(v).every(value => typeof value === 'boolean'),
  handle: (v: string) => short(v) && v.length === 36,
  records: (v: unknown) => v === sample,
  events: (v: unknown) => Array.isArray(v) && v.length <= 2 && v.every(item =>
    ['activated', 'removed', 'created', 'navigation', 'completed'].includes(item.type) && Number.isInteger(item.count) && item.count >= 1 && item.count <= 255),
};

class Session {
  private handles = new Map<string, typeof sample>();
  closed = false;
  readonly files: AppFiles;
  readonly events: EventSubscriptions;
  constructor(readonly input: string, id = '', readonly current: () => Promise<boolean> = async () => false,
    target?: ConstructorParameters<typeof EventSubscriptions>[0]) {
    this.events = new EventSubscriptions(target);
    this.files = new AppFiles(id);
  }
  open() {
    if (this.handles.size >= 2) return;
    const handle = crypto.randomUUID();
    this.handles.set(handle, sample);
    return handle;
  }
  get(handle: string) { return this.handles.get(handle); }
  release(handle: string) { return this.handles.delete(handle); }
  close() { this.closed = true; this.handles.clear(); this.files.close(); this.events.close(); }
}

// 只有宿主可以选择存储键。句柄仅在创建它的实例中有效。
const methods = new Map<string, Definition>([
  ['vfs.open', { input: 'text', output: 'handle', capability: 'vfs.app', run: (_, path, s) => s.files.open(path) }],
  ['vfs.read', { input: 'handle', output: 'text', capability: 'vfs.app', run: (_, h, s) => s.files.read(h) }],
  ['vfs.write', { input: 'write', output: 'ok', capability: 'vfs.app', run: (_, h, s, text) => s.files.write(h, text, s.current) }],
  ['vfs.close', { input: 'handle', output: 'ok', capability: 'vfs.app', run: (_, h, s) => s.files.release(h) }],
  ['storage.read', { input: 'none', output: 'preference', capability: 'storage.app', permission: 'storage',
    run: async key => (await localStorageArea.get(key))[key] ?? null }],
  ['storage.write', { input: 'text', output: 'ok', capability: 'storage.app', permission: 'storage',
    run: async (key, value) => { await localStorageArea.set({ [key]: value }); return true; } }],
  ['system.memory', { input: 'none', output: 'count', capability: 'system.memory', permission: 'system.memory',
    run: async () => Math.round((await browserSystem.readMemory()).availableCapacity / 1048576) }],
  ['system.idle', { input: 'none', output: 'idle', capability: 'system.idle', permission: 'idle', run: async () => browserSystem.idle() }],
  ['system.platform', { input: 'none', output: 'platform', capability: 'system.platform', run: async () => {
    const { os, arch } = await browserSystem.platform();
    return { os, arch };
  } }],
  ['system.cpu', { input: 'none', output: 'count', capability: 'system.cpu', permission: 'system.cpu',
    run: async () => (await browserSystem.readCpu()).numOfProcessors }],
  ['system.displays', { input: 'none', output: 'count', capability: 'system.displays', permission: 'system.display',
    run: () => browserSystem.displayCount() }],
  ['downloads.active', { input: 'none', output: 'count', capability: 'downloads.active', permission: 'downloads',
    run: async () => (await listActiveDownloads()).length }],
  ['crypto.sha256', { input: 'text', output: 'digest', capability: 'crypto.sha256', run: async (_, value) => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  } }],

  ['input.text', { local: true, capability: 'input.text', input: 'none', output: 'text', run: (_, __, s) => s.input }],
  ['host.capabilities', { local: true, capability: 'host.capabilities', input: 'none', output: 'features', run: () => browserFeatures() }],
  ['sample.read', { local: true, capability: 'sample.read', input: 'none', output: 'records', run: () => sample }],
  ['sample.open', { local: true, capability: 'sample.records', input: 'none', output: 'handle', run: (_, __, s) => s.open() }],
  ['sample.get', { local: true, capability: 'sample.records', input: 'handle', output: 'records', run: (_, h, s) => s.get(h) }],
  ['sample.close', { local: true, capability: 'sample.records', input: 'handle', output: 'ok', run: (_, h, s) => s.release(h) }],
]);

for (const topic of ['tabs', 'downloads', 'navigation', 'network'] as const) {
  const permission = { tabs: 'tabs', downloads: 'downloads', navigation: 'webNavigation', network: 'webRequest' } as const;
  const common = { capability: 'events.' + topic, permission: permission[topic] };
  methods.set(common.capability + '.open', { ...common, input: 'none', output: 'handle', run: (_, __, s) => s.events.open(topic) });
  methods.set(common.capability + '.read', { ...common, input: 'handle', output: 'events', run: (_, h, s) => s.events.take(topic, h) });
  methods.set(common.capability + '.close', { ...common, input: 'handle', output: 'ok', run: (_, h, s) => s.events.release(topic, h) });
}

export const syscalls = [...methods].map(([method, { capability, permission, input, output }]) =>
  Object.freeze({ version: 1, method, capability, permission, input, output }));

export const registryLabels = {
  'vfs.app': '读写本应用的本地文件和临时文件（卸载后保留持久文件）',
  'events.navigation': '统计所选文档的同页导航次数', 'events.network': '统计所选文档的同源请求完成次数',
  'events.tabs': '统计标签页切换和关闭次数', 'events.downloads': '统计本扩展发起的下载次数',
  'storage.app': '读写本应用的偏好值', 'system.memory': '读取可用内存（MiB）',
  'system.platform': '读取操作系统和处理器架构', 'system.cpu': '读取逻辑处理器数量',
  'system.displays': '读取显示器数量', 'downloads.active': '读取 WebOS 进行中的下载数量',
  'system.idle': '读取浏览器空闲状态', 'crypto.sha256': '计算短文本摘要',
};

export function preferenceKey(id: string) { return `kernel:app:${id}:preference`; }


type Request = { method: string; args?: string; version?: 1; input?: Record<string, string> };
function parse(request: Request, declared: readonly string[]) {
  const handler = methods.get(request.method);
  if (!handler || !declared.includes(handler.capability)) return;
  const { input, version } = request;
  if (version !== 1 && (handler.capability === 'vfs.app' || handler.capability.startsWith('events.'))) return;
  let arg = request.args;
  if (version !== undefined) {
    if (version !== 1 || arg !== undefined || !input || typeof input !== 'object' || Array.isArray(input)) return;
    const keys = Object.keys(input);
    if (handler.input === 'write') {
      if (keys.length !== 2 || !keys.includes('handle') || !keys.includes('text')
        || !short(input.handle) || typeof input.text !== 'string' || input.text.length > 8192) return;
      return { handler, arg: input.handle, text: input.text };
    }
    if (handler.input === 'none' ? keys.length !== 0 : keys.length !== 1 || keys[0] !== handler.input) return;
    arg = handler.input === 'none' ? undefined : input[handler.input];
  } else if (input !== undefined) return;
  if (handler.input === 'none' ? arg !== undefined : !short(arg)) return;
  return { handler, arg };
}

function checked(handler: Definition, value: unknown, version?: number) {
  if (!checks[handler.output](value)) return denied;
  return version === 1 ? { value: { [handler.output]: value } } : { value };
}

export function createSyscalls(id: string, declared: readonly string[], current: () => Promise<boolean>, input = '',
  target?: ConstructorParameters<typeof EventSubscriptions>[0]) {
  const session = new Session(input, id, current, target);
  const key = preferenceKey(id);
  return {
    close() { session.close(); },
    async invoke(request: Request) {
      const call = parse(request, declared);
      if (session.closed || !call) return denied;
      const { handler, arg } = call;
      const allowed = async () => (!handler.permission || await browserPermissions.has(handler.permission))
        && await current() && !session.closed;
      if (!await allowed() || session.closed) return denied;
      let value: unknown;
      try {
        value = await handler.run(key, arg, session, call.text);
      } catch (error) {
        if (handler.capability === 'vfs.app') return { error: 'file-unavailable' } as const;
        throw error;
      }
      if (!await allowed() || session.closed) return denied;
      return checked(handler, value, request.version);
    },
  };
}

// 保留旧版同步本地调用。异步 HAL 与新版请求均经上面的实例入口。
export function createSandboxCapabilities(declared: readonly string[], input = '') {
  const session = new Session(input);
  return {
    close() { session.close(); },
    invoke(method: string, args: string | undefined, grants: readonly string[]) {
      const call = parse({ method, args }, declared);
      if (session.closed || !call?.handler.local || !grants.includes(call.handler.capability)) return denied;
      return checked(call.handler, call.handler.run('', call.arg, session));
    },
  };
}

export function bindCapabilities(id: string, declared: readonly string[], current: () => Promise<boolean>) {
  const calls = createSyscalls(id, declared, current);
  return (method: string, args?: string) => calls.invoke({ method, args });
}
