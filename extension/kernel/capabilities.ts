import { bindings } from '@product/bindings';
import { registryLabels } from './registry';
export { createSandboxCapabilities } from './registry';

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
