import '../background';
import { installedApps, saveBatch } from '../app-catalog/manager';
import { canBatch, type TextCheckpoint } from '../kernel/text-workflow';
import { createSandboxMessageReader } from '../app-catalog/sandbox-messages';
import { registerWorkspaceCommands, startRouter } from '../kernel/workspace-ipc';
import { powerStatus, restorePolicy } from '../kernel/power';

registerWorkspaceCommands('kernel', new Set(['status']), async () => {
  await restorePolicy();
  return powerStatus();
});
// 服务工作线程是分组进度的唯一写入方。消息丢失后重新读取持久状态，不重放写入。
type Commit = { type: 'checkpoint'; id: string; batch: TextCheckpoint; catalogDigest: string; expires: number };
registerWorkspaceCommands('workflow', new Set(['checkpoint']), async ({ id, batch, catalogDigest, expires }: Commit) => {
  const app = (await installedApps()).apps.find(item => item.entry.id === id);
  if (!app || !canBatch(app.grants) || batch?.schemaVersion !== 1 || !Number.isInteger(batch.total)
    || batch.total < 1 || batch.total > 16 || !Array.isArray(batch.results) || !batch.results.length
    || batch.results.length > batch.total || !/^[a-f0-9]{64}$/.test(batch.inputSha256)
    || app.batch && (app.batch.total !== batch.total || app.batch.results.length !== batch.results.length - 1
      || app.batch.results.some((result, index) => result.title !== batch.results[index]?.title
        || JSON.stringify(result.rows) !== JSON.stringify(batch.results[index].rows)))) {
    throw new Error('分组检查点无效。');
  }
  const read = createSandboxMessageReader();
  const results = batch.results.map(({ title, rows }) => {
    read({ type: 'result', title, rows });
    return { title, rows };
  });
  await saveBatch(app.entry, results.length - 1, { batch: { schemaVersion: 1, results, total: batch.total,
    manifestSha256: batch.manifestSha256, inputSha256: batch.inputSha256 }, expires, catalogDigest });
  return results.length;
});
startRouter();
