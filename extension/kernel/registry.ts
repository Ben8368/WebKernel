type Definition = {
  capability: string;
  permission?: chrome.runtime.ManifestPermission;
  run: (key: string, arg: string | undefined) => Promise<unknown>;
};

// 沙箱只有一个宿主命名的短偏好值。请求参数不能选择其他应用或系统存储键。
const methods = new Map<string, Definition>([
  ['storage.read', { capability: 'storage.app', permission: 'storage',
    run: async key => (await chrome.storage.local.get(key))[key] ?? null }],
  ['storage.write', { capability: 'storage.app', permission: 'storage',
    run: async (key, value) => { await chrome.storage.local.set({ [key]: value }); return true; } }],
  ['system.memory', { capability: 'system.memory', permission: 'system.memory',
    run: async () => Math.round((await chrome.system.memory.getInfo()).availableCapacity / 1048576) }],
  ['system.idle', { capability: 'system.idle', permission: 'idle', run: async () => chrome.idle.queryState(60) }],
  ['crypto.sha256', { capability: 'crypto.sha256', run: async (_, value) => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  } }],
]);

export const registryLabels = {
  'storage.app': '读写本应用的偏好值', 'system.memory': '读取可用内存（MiB）',
  'system.idle': '读取浏览器空闲状态', 'crypto.sha256': '计算短文本摘要',
};

export function bindCapabilities(id: string, declared: readonly string[], current: () => Promise<boolean>) {
  const key = `kernel:app:${id}:preference`;
  const denied = { error: 'permission-denied' } as const;
  return async (method: string, arg?: string) => {
    const handler = methods.get(method);
    if (!handler || !declared.includes(handler.capability)) return denied;
    const acceptsText = method === 'storage.write' || method === 'crypto.sha256';
    if (acceptsText ? typeof arg !== 'string' || arg.length > 64 : arg !== undefined) return denied;
    if (handler.permission && !await chrome.permissions.contains({ permissions: [handler.permission] })) return denied;
    if (!await current()) return denied;
    return { value: await handler.run(key, arg) };
  };
}
