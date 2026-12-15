import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { syscalls } from '../extension/kernel/registry.ts';

const inputs = { none: '', text: ', input: { text: string }', handle: ', input: { handle: string }',
  write: ', input: { handle: string; text: string }' };
const outputs = { count: 'number', ok: 'true', platform: '{ os: string; arch: string }', idle: "'active' | 'idle' | 'locked'",
  handle: 'string', preference: 'string | null', text: 'string', features: 'Record<string, boolean>', digest: 'string',
  events: 'Array<{ type: string; count: number }>', records: 'Array<{ name: string; count: number }>' };

export function generateTypes() {
  const lines = ['// 由 WebKernel 的 scripts/syscall-types.mjs 生成。SDK 3，系统调用 v1。', 'interface WebOsSyscall {'];
  for (const { version, method, capability, input, output } of syscalls) {
    if (version !== 1 || !Object.hasOwn(inputs, input) || !Object.hasOwn(outputs, output)) throw new Error('未知的系统调用类型。');
    if (capability === 'sample.read') continue;
    lines.push('  /** ' + capability + ' */', "  (method: '" + method + "'" + inputs[input] + '): Promise<{ ' + output + ': ' + outputs[output] + ' }>;');
  }
  lines.push('}', 'declare function runApp(main: (host: { syscall: WebOsSyscall }) => Promise<{ title: string; rows: string[] }>): void;', '');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeFile(resolve(process.env.WEBOS_WORKSPACE || '../WebOS', 'sdk/syscall.d.ts'), generateTypes());
}
