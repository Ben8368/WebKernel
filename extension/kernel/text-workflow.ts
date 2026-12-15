import { sha256 } from '../lib/signed-distribution';
import type { SampleResult } from '../app-catalog/sandbox-messages';

// 每组都是独立的只读沙箱运行。检查点只记录已完成的前缀，不保存待处理的原文。
export type TextCheckpoint = {
  schemaVersion: 1; manifestSha256: string; inputSha256: string; total: number; results: SampleResult[];
};

export function canBatch(capabilities: readonly string[]) {
  return capabilities.length === 1 && capabilities[0] === 'input.text';
}

export async function runTextWorkflow(
  text: string, manifestSha256: string, previous: TextCheckpoint | undefined, signal: AbortSignal,
  execute: (input: string) => Promise<SampleResult>, commit: (next: TextCheckpoint) => Promise<void>,
) {
  if (typeof text !== 'string' || text.length > 32768) throw new Error('分组文本超过长度限制。');
  const groups = text.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/).filter(group => group.trim());
  if (!groups.length || groups.length > 16) throw new Error('请输入 1 至 16 组文本，用空行分隔。');
  const inputSha256 = await sha256(new TextEncoder().encode(JSON.stringify(groups)));
  const total = groups.length;
  if (previous && (previous.schemaVersion !== 1 || previous.manifestSha256 !== manifestSha256
    || previous.total !== total || previous.inputSha256 !== inputSha256 || !Array.isArray(previous.results)
    || previous.results.length >= total)) throw new Error('无法继续，请核对原始分组文本和应用版本。');
  let results = previous?.results ?? [];
  for (const group of groups.slice(results.length)) {
    signal.throwIfAborted();
    const result = await execute(group);
    signal.throwIfAborted();
    results = [...results, result];
    await commit({ schemaVersion: 1, manifestSha256, inputSha256, total, results });
  }
}
