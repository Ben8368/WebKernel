import { appStorageKey, authorizeLaunch, installedApps, type InstalledSnapshot } from './manager';
import { locationAppId } from '../location-check/definition';

export type SampleResult = { title: string; rows: string[] };

const sample = [ { name: '测试记录 A', count: 3 }, { name: '测试记录 B', count: 2 } ];
const stopError = () => new Error('应用运行已停止。');

export async function runSandboxApp(id: string, signal: AbortSignal): Promise<SampleResult> {
  if (id === locationAppId) throw new Error('请在地点核验工作台打开此应用。');
  const { app, capabilities, expires } = await authorizeLaunch(id);
  signal.throwIfAborted();

  function current(state: InstalledSnapshot | undefined) {
    const installed = state?.apps.find(item => item.entry.id === id);
    return installed?.enabled && installed.entry.manifestSha256 === app.entry.manifestSha256
      && !state.revoked.includes(app.entry.manifestSha256) ? installed : undefined;
  }

  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const iframe = document.createElement('iframe');
    iframe.sandbox.add('allow-scripts');
    iframe.hidden = true;
    iframe.title = '应用沙箱';
    const requests = new Set<number>();
    let done = false;

    function finish(error?: Error, result?: SampleResult) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      chrome.storage.onChanged.removeListener(changed);
      channel.port1.postMessage({ type: 'stop' });
      channel.port1.close();
      iframe.remove();
      if (error) reject(error);
      else resolve(result);
    }

    function abort() { finish(stopError()); }
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area === 'local' && Object.hasOwn(changes, appStorageKey)
        && !current(changes[appStorageKey].newValue as InstalledSnapshot | undefined)) abort();
    }

    async function handle(data: any) {
      if (done) return;
      const state = current(await installedApps());
      if (done) return;
      if (!state || Date.now() >= expires) throw stopError();
      switch (data?.type) {
        case 'request': {
          const { requestId, method } = data;
          if (!Number.isSafeInteger(requestId) || requestId < 1 || requests.has(requestId) || requests.size >= 8) {
            throw new Error('应用请求次数或编号无效。');
          }
          requests.add(requestId);
          const allowed = method === 'sample.read' && data.args === undefined
            && capabilities.includes('sample.read') && state.grants.includes('sample.read');
          channel.port1.postMessage(allowed ? { type: 'response', requestId, value: sample }
            : { type: 'response', requestId, error: 'permission-denied' });
          break;
        }
        case 'result':
          if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 120 || !Array.isArray(data.rows)
            || data.rows.length > 20 || !data.rows.every(row => typeof row === 'string' && row.length <= 200)) {
            throw new Error('应用返回了无效的测试结果。');
          }
          finish(undefined, { title: data.title, rows: data.rows });
          break;
        case 'error':
          finish(new Error(typeof data.message === 'string' ? data.message.slice(0, 160) : '沙箱应用运行失败。'));
          break;
        default:
          throw new Error('应用发送了无效的消息。');
      }
    }

    const timer = setTimeout(() => finish(new Error('沙箱应用运行超时，已终止。')), Math.min(5000, expires - Date.now()));
    signal.addEventListener('abort', abort, { once: true });
    chrome.storage.onChanged.addListener(changed);
    channel.port1.onmessage = ({ data }) => { void handle(data).catch(finish); };
    channel.port1.onmessageerror = () => finish(new Error('无法读取沙箱消息。'));
    iframe.addEventListener('load', () => {
      if (!done) iframe.contentWindow.postMessage({ type: 'run-app', source: app.source }, '*', [channel.port2]);
    }, { once: true });
    iframe.src = chrome.runtime.getURL('app-sandbox.html');
    document.body.append(iframe);
  });
}
