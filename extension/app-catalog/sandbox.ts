import { appStorageKey, installedApps, type authorizeLaunch, type InstalledSnapshot } from './manager';
import { createSandboxCapabilities } from '../kernel/capabilities';
import { bindCapabilities } from '../kernel/registry';
import { createSandboxMessageReader, type SampleResult } from './sandbox-messages';

export type { SampleResult } from './sandbox-messages';

const stopError = () => new Error('应用运行已停止。');

export async function runSandboxApp(
  { app, capabilities, executable, expires, catalogDigest, input }: Awaited<ReturnType<typeof authorizeLaunch>> & { input?: string }, signal: AbortSignal,
): Promise<SampleResult> {
  if (executable.runtime !== 'javascript') throw new Error('此应用需要工作流运行时。');
  const { source } = executable;
  const deadline = Math.min(expires, Date.now() + 5000);
  const id = app.entry.id;
  signal.throwIfAborted();
  const session = createSandboxCapabilities(capabilities, input);

  function current(state: InstalledSnapshot | undefined) {
    const installed = state?.apps.find(item => item.entry.id === id);
    return (!catalogDigest || state?.digest === catalogDigest) && installed?.enabled && installed.entry.manifestSha256 === app.entry.manifestSha256
      && !state.revoked.includes(app.entry.manifestSha256)
      && capabilities.every(capability => installed.grants.includes(capability)) ? installed : undefined;
  }

  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const iframe = document.createElement('iframe');
    iframe.sandbox.add('allow-scripts');
    iframe.hidden = true;
    iframe.title = '应用沙箱';
    const readMessage = createSandboxMessageReader();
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

    const invoke = bindCapabilities(id, capabilities, async () => {
      const installed = current(await installedApps());
      return !!installed && !done && Date.now() < deadline;
    });

    async function handle(message: unknown) {
      if (done) return;
      const data = readMessage(message);
      const state = current(await installedApps());
      if (done) return;
      if (!state || Date.now() >= deadline) throw stopError();
      switch (data?.type) {
        case 'request': {
          const { requestId, method } = data;
          const local = session.invoke(method, data.args, state.grants);
          const result = 'error' in local ? await invoke(method, data.args) : local;
          const valid = current(await installedApps());
          if (done || Date.now() >= deadline || !valid) return finish(stopError());
          channel.port1.postMessage({ type: 'response', requestId, ...result });
          break;
        }
        case 'result':
          finish(undefined, { title: data.title, rows: data.rows });
          break;
        case 'error':
          finish(new Error(data.message));
          break;
      }
    }

    const timer = setTimeout(() => finish(new Error('沙箱应用运行超时，已终止。')), Math.max(0, deadline - Date.now()));
    signal.addEventListener('abort', abort, { once: true });
    chrome.storage.onChanged.addListener(changed);
    channel.port1.onmessage = ({ data }) => { void handle(data).catch(error => finish(error instanceof Error ? error : stopError())); };
    channel.port1.onmessageerror = () => finish(new Error('无法读取沙箱消息。'));
    async function start() {
      if (done) return;
      const state = current(await installedApps());
      if (done) return;
      if (!state || Date.now() >= deadline) throw stopError();
      iframe.contentWindow.postMessage({ type: 'run-app', source }, '*', [channel.port2]);
    }

    iframe.addEventListener('load', () => { void start().catch(finish); }, { once: true });
    iframe.src = chrome.runtime.getURL('app-sandbox.html');
    document.body.append(iframe);
  });
}
