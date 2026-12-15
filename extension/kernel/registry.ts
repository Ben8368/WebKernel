import { browserPermissions, browserSystem, localStorageArea } from '../hal/browser';
import { listActiveDownloads } from '../hal/downloads';

type Definition = {
  capability: string;
  permission?: chrome.runtime.ManifestPermission;
  run: (key: string, arg: string | undefined) => Promise<unknown>;
};

// 沙箱只有一个宿主命名的短偏好值。请求参数不能选择其他应用或系统存储键。
const methods = new Map<string, Definition>([
  ['storage.read', { capability: 'storage.app', permission: 'storage',
    run: async key => (await localStorageArea.get(key))[key] ?? null }],
  ['storage.write', { capability: 'storage.app', permission: 'storage',
    run: async (key, value) => { await localStorageArea.set({ [key]: value }); return true; } }],
  ['system.memory', { capability: 'system.memory', permission: 'system.memory',
    run: async () => Math.round((await browserSystem.readMemory()).availableCapacity / 1048576) }],
  ['system.idle', { capability: 'system.idle', permission: 'idle', run: async () => browserSystem.idle() }],
  ['system.platform', { capability: 'system.platform', run: async () => {
    const { os, arch } = await browserSystem.platform();
    return { os, arch };
  } }],
  ['system.cpu', { capability: 'system.cpu', permission: 'system.cpu',
    run: async () => (await browserSystem.readCpu()).numOfProcessors }],
  ['system.displays', { capability: 'system.displays', permission: 'system.display',
    run: () => browserSystem.displayCount() }],
  ['downloads.active', { capability: 'downloads.active', permission: 'downloads',
    run: async () => (await listActiveDownloads()).length }],
  ['crypto.sha256', { capability: 'crypto.sha256', run: async (_, value) => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  } }],
]);

export const registryLabels = {
  'storage.app': '读写本应用的偏好值', 'system.memory': '读取可用内存（MiB）',
  'system.platform': '读取操作系统和处理器架构', 'system.cpu': '读取逻辑处理器数量',
  'system.displays': '读取显示器数量', 'downloads.active': '读取 WebOS 进行中的下载数量',
  'system.idle': '读取浏览器空闲状态', 'crypto.sha256': '计算短文本摘要',
};

export function preferenceKey(id: string) { return `kernel:app:${id}:preference`; }

export function bindCapabilities(id: string, declared: readonly string[], current: () => Promise<boolean>) {
  const key = preferenceKey(id);
  const denied = { error: 'permission-denied' } as const;
  return async (method: string, arg?: string) => {
    const handler = methods.get(method);
    if (!handler || !declared.includes(handler.capability)) return denied;
    const acceptsText = method === 'storage.write' || method === 'crypto.sha256';
    if (acceptsText ? typeof arg !== 'string' || arg.length > 64 : arg !== undefined) return denied;
    if (handler.permission && !await browserPermissions.has(handler.permission)) return denied;
    if (!await current()) return denied;
    return { value: await handler.run(key, arg) };
  };
}
