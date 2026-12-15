import '../background';
import { authorizeLaunch, installedApps, saveBatch } from '../app-catalog/manager';
import { canBatch, runTextWorkflow, type TextCheckpoint } from '../kernel/text-workflow';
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
type BackgroundRun = { type: 'run'; id: string; digest: string; catalogDigest: string; input: string; completed: number };
registerWorkspaceCommands('workflow', new Set(['run']), async (params: BackgroundRun) => {
  const { id, digest, catalogDigest, input, completed } = params;
  return navigator.locks.request('kernel:batch:' + id, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('应用正在分组运行。');
    const app = (await installedApps()).apps.find(item => item.entry.id === id);
    if (!app?.enabled || app.entry.manifestSha256 !== digest || !canBatch(app.grants)
      || (app.batch?.results.length ?? 0) !== completed) throw new Error('请核对应用和分组进度。');
    return navigator.locks.request('kernel:offscreen', { ifAvailable: true }, async lane => {
      if (!lane) throw new Error('已有后台分组正在执行。');
      const url = chrome.runtime.getURL('batch.html');
      if ((await chrome.runtime.getContexts({ documentUrls: [url],
        contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] })).length) await chrome.offscreen.closeDocument();
      await chrome.offscreen.createDocument({ url, reasons: [chrome.offscreen.Reason.WORKERS],
        justification: '为用户启动的只读分组提供隔离的应用 Worker。' });
      let expires: number;
      try {
        await runTextWorkflow(input, digest, app.batch, new AbortController().signal, async text => {
          const launch = await authorizeLaunch(id);
          if (!canBatch(launch.capabilities) || launch.app.entry.manifestSha256 !== digest
            || launch.catalogDigest !== catalogDigest || launch.executable.runtime !== 'javascript') {
            throw new Error('分组运行授权已改变。');
          }
          expires = launch.expires;
          const result = await chrome.runtime.sendMessage({ type: 'batch.read.v1', source: launch.executable.source, input: text });
          const data = createSandboxMessageReader()(result);
          if (data.type !== 'result') throw new Error('后台分组运行失败。');
          return { title: data.title, rows: data.rows };
        }, batch => saveBatch(app.entry, batch.results.length - 1, { batch, expires, catalogDigest }));
      } finally { await chrome.offscreen.closeDocument(); }
      return true;
    });
  });
});
startRouter();
