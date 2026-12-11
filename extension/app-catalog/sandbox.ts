import { appStorageKey, installedApps, type authorizeLaunch, type InstalledSnapshot } from './manager';
import { createSandboxCapabilities } from '../kernel/capabilities';

export type SampleResult = { title: string; rows: string[] };

const stopError = () => new Error('应用运行已停止。');

export async function runSandboxApp(
  { app, capabilities, executable, expires }: Awaited<ReturnType<typeof authorizeLaunch>>, signal: AbortSignal,
): Promise<SampleResult> {
  if (executable.runtime !== 'javascript') throw new Error('此应用需要工作流运行时。');
  const { source } = executable;
  const id = app.entry.id;
  signal.throwIfAborted();
  const session = createSandboxCapabilities(capabilities);

  function current(state: InstalledSnapshot | undefined) {
    const installed = state?.apps.find(item => item.entry.id === id);
    return installed?.enabled && installed.entry.manifestSha256 === app.entry.manifestSha256
      && !state.revoked.includes(app.entry.manifestSha256)
      && capabilities.every(capability => installed.grants.includes(capability)) ? installed : undefined;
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
      session.close();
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
          const result = session.invoke(method, data.args, state.grants);
          channel.port1.postMessage({ type: 'response', requestId, ...result });
          break;
        }
        case 'result':
          if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 120 || !Array.isArray(data.rows)
            || data.rows.length > 20 || !Array.from(data.rows).every(row => typeof row === 'string' && row.length <= 200)) {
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
    async function start() {
      if (done) return;
      const state = current(await installedApps());
      if (done) return;
      if (!state || Date.now() >= expires) throw stopError();
      iframe.contentWindow.postMessage({ type: 'run-app', source }, '*', [channel.port2]);
    }

    iframe.addEventListener('load', () => { void start().catch(finish); }, { once: true });
    iframe.src = chrome.runtime.getURL('app-sandbox.html');
    document.body.append(iframe);
  });
}
