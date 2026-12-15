import { extensionReleasePage } from '../lib/release-source';
import { mount } from './frame';
import type { Image } from './image';
import { invoke } from '../kernel/workspace-ipc';
import {
  appDirectory,
  authorizeLaunch,
  prepareApp,
  refreshCatalog,
  installApp,
  setAppState,
} from '../app-catalog/manager';
import { profiles, disk, installed } from './image';
import { capabilityLabels } from '../kernel/capabilities';
import { runSandboxApp } from '../app-catalog/sandbox';
import { assertCoreReady } from '../lib/core-client';
import { browserSystem } from '../hal/browser';
import { cancelBrowserDownload, listActiveDownloads, startBrowserDownload } from '../hal/downloads';

export function desktop(image: Image) {
  profiles(image);
  const runs = new Map<string, AbortController>();
  const origins = new Set(image.system.modules.flatMap((m) => m.origins ?? []));
  const issues = Object.create(null);
  const view = mount(
    image,
    'desktop',
    async (method, args) => {
      const [a, b, c] = args;
      switch (method) {
        case 'system.status':
        case 'system.policy':
        case 'system.copy':
        case 'system.extension-update':
          return invoke('kernel.' + method.slice(7), { value: a });
        case 'system.open-update': {
          const update = await invoke<{ version: string }>('kernel.extension-update');
          if (!update || update.version !== a) throw new Error('更新版本已变化。');
          await chrome.tabs.create({ url: extensionReleasePage(update.version) });
          return;
        }
        case 'system.core':
          return assertCoreReady();
        case 'system.cpu':
          return browserSystem.readCpu();
        case 'system.memory':
          return browserSystem.readMemory();
        case 'system.platform':
          return browserSystem.platform();
        case 'downloads.start':
          return startBrowserDownload(a);
        case 'downloads.list':
          return listActiveDownloads();
        case 'downloads.cancel':
          return cancelBrowserDownload(a);
        case 'packages.refresh': {
          const catalog = await refreshCatalog();
          for (const entry of catalog.apps) issues[entry.id] = appDirectory.incompatibility(entry);
          return { catalog, issues };
        }
        case 'packages.prepare':
          return prepareApp(a);
        case 'packages.install':
          return installApp(a, b);
        case 'packages.state':
          if (!['enable', 'disable', 'remove'].includes(b)) throw new Error('操作无效。');
          return setAppState(a, b);
        case 'packages.authorize':
          return authorizeLaunch(a);
        case 'packages.stop':
          return runs.get(a)?.abort();
        case 'packages.run': {
          if (runs.has(a)) throw new Error('实例已启动。');
          const controller = new AbortController();
          runs.set(a, controller);
          try {
            const authorized = await authorizeLaunch(b);
            if (authorized.app.entry.manifestSha256 !== c?.digest) throw new Error('应用版本已改变。');
            return await runSandboxApp({ ...authorized, input: c.input }, controller.signal);
          } finally {
            runs.delete(a);
          }
        }
        case 'sites.request':
          if (!Array.isArray(a) || !a.length || !a.every((o) => origins.has(o)))
            throw new Error('未声明网站权限。');
          return chrome.permissions.request({ origins: a });
        case 'service.command':
          if (image.system.modules.some((m) => m.service && m.id === a)) {
            return invoke('kernel.dispatch', { digest: image.meta.sha256, service: a, command: b });
          }
      }
      throw new Error('未声明的系统调用。');
    },
    { version: chrome.runtime.getManifest().version, labels: capabilityLabels },
    async () => {
      const current = await installed(await disk.load());
      if (current.meta.sha256 !== image.meta.sha256) throw new Error('系统镜像已变更，请重新启动。');
      image.meta = current.meta;
      image.channel = current.channel;
    },
  );
  const stop = appDirectory.observe((state) => view.port.postMessage({ event: 'apps', value: state }));
  const changed = (msg: any, sender: chrome.runtime.MessageSender) => {
    if (
      sender.id === chrome.runtime.id &&
      sender.url === chrome.runtime.getURL('offscreen.html') &&
      msg?.target === 'changed'
    ) {
      view.port.postMessage({ event: msg.service });
    }
  };
  chrome.runtime.onMessage.addListener(changed);
  return {
    ...view,
    close() {
      stop();
      chrome.runtime.onMessage.removeListener(changed);
      for (const run of runs.values()) run.abort();
      view.close();
    },
  };
}
