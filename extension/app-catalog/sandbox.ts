import { selectTarget } from '../hal/site-events';
import { sandboxes as workers } from '../kernel/instances';
import { appStorageKey, installedApps, type authorizeLaunch, type InstalledSnapshot } from './manager';
import { createSyscalls } from '../kernel/registry';
import { createSandboxMessageReader, type SampleResult } from './sandbox-messages';

export type { SampleResult } from './sandbox-messages';

const stopError = () => new Error('应用运行已停止。');

export async function runSandboxApp(
  { app, capabilities, executable, expires, catalogDigest, input }: Awaited<ReturnType<typeof authorizeLaunch>> & { input?: string }, signal: AbortSignal,
): Promise<SampleResult> {
  if (executable.runtime !== 'javascript') throw new Error('此应用需要工作流运行时。');
  const { source } = executable;
  const id = app.entry.id;
  signal.throwIfAborted();
  const network = capabilities.includes('events.network');
  const target = network || capabilities.includes('events.navigation') ? await selectTarget(id, network) : undefined;
  const deadline = Math.min(expires, Date.now() + 5000);
  signal.throwIfAborted();

  function current(state: InstalledSnapshot | undefined) {
    const installed = state?.apps.find(item => item.entry.id === id);
    return (!catalogDigest || state?.digest === catalogDigest) && installed?.enabled && installed.entry.manifestSha256 === app.entry.manifestSha256
      && !state.revoked.includes(app.entry.manifestSha256)
      && capabilities.every(capability => installed.grants.includes(capability)) ? installed : undefined;
  }

  const instance = workers.start(id, signal);
  try {
    return await new Promise<SampleResult>((resolve, reject) => {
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
        instance.finish(error ? instance.signal.aborted ? 'stopped' : 'failed' : 'completed');
        if (error) reject(error);
        else resolve(result);
      }

      function abort() { finish(stopError()); }
      function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
        if (area === 'local' && Object.hasOwn(changes, appStorageKey)
          && !current(changes[appStorageKey].newValue as InstalledSnapshot | undefined)) instance.stop();
      }

      const session = createSyscalls(id, capabilities, async () => {
        const installed = current(await installedApps());
        return !!installed && !done && Date.now() < deadline;
      }, input, target);

      async function handle(message: unknown) {
        if (done) return;
        const data = readMessage(message);
        const state = current(await installedApps());
        if (done) return;
        if (!state || Date.now() >= deadline) throw stopError();
        switch (data?.type) {
          case 'request': {
            const { requestId } = data;
            const result = await session.invoke(data);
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
      instance.defer(() => iframe.remove());
      instance.defer(() => channel.port1.close());
      instance.defer(() => channel.port1.postMessage({ type: 'stop' }));
      instance.defer(() => channel.port2.close());
      instance.defer(() => session.close());
      const onRemoved = ({ permissions = [] }: chrome.permissions.Permissions) => {
        if (target || permissions.some(permission => capabilities.includes('events.' + permission))) instance.stop();
      };
      if (capabilities.some(name => name.startsWith('events.'))) {
        chrome.permissions.onRemoved.addListener(onRemoved);
        instance.defer(() => chrome.permissions.onRemoved.removeListener(onRemoved));
      }
      instance.defer(() => chrome.storage.onChanged.removeListener(changed));
      instance.defer(() => clearTimeout(timer));
      instance.signal.addEventListener('abort', abort, { once: true });
      instance.defer(() => instance.signal.removeEventListener('abort', abort));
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
  } finally {
    instance.finish('failed');
  }
}
