import { bindings } from '@product/bindings';
import { registryLabels } from './registry';
import { browserFeatures } from '../hal/browser';

export type Capability = string;

export const capabilityLabels: Record<Capability, string> = {
  ...registryLabels,
  'input.text': '读取本次运行手动输入的文本（最多 32,768 字符）',
  'sample.read': '读取内置的合成测试数据',
  ...Object.assign({}, ...bindings.map(rule => 'labels' in rule ? rule.labels : {})),
  'host.capabilities': '查看浏览器适配层支持的功能',
  'sample.records': '在本次运行中读取内置的合成测试记录',
};

export function requireAppGrants(declared: readonly Capability[], grants: readonly Capability[]) {
  if (declared.some(capability => !grants.includes(capability))) throw new Error('应用所需权限未获授权。');
}

const sample = [{ name: '测试记录 A', count: 3 }, { name: '测试记录 B', count: 2 }];
const denied = { error: 'permission-denied' } as const;

export function createSandboxCapabilities(declared: readonly Capability[], input = '') {
  const resources = new Set<string>();
  let closed = false;
  const sandboxMethods = {
    'input.text': {
      capability: 'input.text',
      run: (args: unknown) => args === undefined && typeof input === 'string' && input.length <= 32768 ? { value: input } : denied,
    },
    'sample.read': { capability: 'sample.read', run: (args: unknown) => args === undefined ? { value: sample } : denied },
    'host.capabilities': {
      capability: 'host.capabilities',
      run: (args: unknown) => args === undefined ? { value: browserFeatures() } : denied,
    },
    'sample.open': {
      capability: 'sample.records',
      run(args: unknown) {
        if (args !== undefined || resources.size >= 2) return denied;
        const handle = crypto.randomUUID();
        resources.add(handle);
        return { value: handle };
      },
    },
    'sample.get': {
      capability: 'sample.records',
      run: (args: unknown) => typeof args === 'string' && resources.has(args) ? { value: sample } : denied,
    },
    'sample.close': {
      capability: 'sample.records',
      run: (args: unknown) => typeof args === 'string' && resources.delete(args) ? { value: true } : denied,
    },
  } satisfies Record<string, { capability: Capability; run(args: unknown): unknown }>;

  return {
    close() { closed = true; resources.clear(); },
    invoke(method: unknown, args: unknown, grants: readonly Capability[]) {
      if (closed || typeof method !== 'string' || !Object.hasOwn(sandboxMethods, method)) return denied;
      const handler = sandboxMethods[method as keyof typeof sandboxMethods];
      if (!declared.includes(handler.capability) || !grants.includes(handler.capability)) return denied;
      return handler.run(args);
    },
  };
}
