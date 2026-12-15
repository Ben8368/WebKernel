import { readLimited, assertCoreReady } from '../lib/core-client';
import { installedApps } from '../app-catalog/manager';
import { executeTopFrame } from '../hal/browser';
import { interact } from '../hal/document';
import type { Image } from './image';

const owned = new Set<number>();
function event(name: string, ...params: unknown[]) {
  void chrome.runtime.sendMessage({ target: 'event', event: name, params }).catch(() => {});
}
chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (owned.delete(tabId)) event('tabs.activated', { tabId });
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (!owned.has(id)) return;
  if (change.pinned) owned.delete(id);
  event('tabs.updated', id, { url: change.url, pinned: change.pinned, status: change.status });
});
chrome.tabs.onRemoved.addListener((id) => owned.delete(id));

export async function siteCall(image: Image, method: string, args: any[]) {
  const [a, b, c] = args;
  const { modules } = image.system;
  async function authorizedOrigins() {
    const state = await installedApps();
    const enabled = (id: string) => {
      const app = state.apps.find((item) => item.entry.id === id);
      return (
        app?.enabled &&
        !state.revoked.includes(app.entry.manifestSha256) &&
        modules.find((m) => m.id === id)?.capabilities?.every((name) => app.grants.includes(name))
      );
    };
    const origins = modules
      .filter((m) => m.service && enabled(m.id))
      .flatMap((m) => m.dependencies)
      .filter(enabled)
      .flatMap((id) => modules.find((m) => m.id === id)?.origins ?? []);
    return origins;
  }
  const origins = await authorizedOrigins();
  if (method === 'sites.has')
    return (
      Array.isArray(a) &&
      a.length &&
      a.every((o) => origins.includes(o)) &&
      chrome.permissions.contains({ origins: a })
    );
  async function allowed(raw: string, currentOrigins = origins) {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !currentOrigins.some((origin) => {
        const host = origin.slice(8, -2);
        return host.startsWith('*.')
          ? url.hostname === host.slice(2) || url.hostname.endsWith(host.slice(1))
          : url.hostname === host;
      }) ||
      !(await chrome.permissions.contains({ origins: [url.origin + '/*'] }))
    )
      throw new Error('站点未授权。');
    return url;
  }
  if (method === 'tabs.open') {
    const { id, active } = await chrome.tabs.create({ url: (await allowed(a)).href, active: false });
    if (!active) owned.add(id);
    return { id, active };
  }
  if (method === 'page.image') {
    const response = await fetch(await allowed(a), {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(25000),
    });
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !/^image\/(jpeg|png|webp|avif)$/.test(type)) throw new Error('图片格式不受支持。');
    const bytes = new Uint8Array(await readLimited(response, 8 * 1024 * 1024, '图片过大。'));
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { type, base64: btoa(text) };
  }
  const tabId = typeof a === 'number' ? a : a?.tabId;
  if (!Number.isInteger(tabId) || tabId <= 0) throw new Error('无效的标签页。');
  const { active, pinned, url, pendingUrl, status } = await chrome.tabs.get(tabId);
  if (!url && pendingUrl && method === 'tabs.get') return { status: 'loading' };
  const { origin } = await allowed(url);
  if (method === 'tabs.get') return { active, pinned, url, pendingUrl, status };
  if (pendingUrl && pendingUrl !== url) throw new Error('网页正在跳转。');
  if (method === 'tabs.close' && !active && !pinned && owned.has(tabId)) {
    await chrome.tabs.remove(tabId);
    owned.delete(tabId);
    return;
  }
  if (method === 'page.bind') return executeTopFrame({ tabId }, 'ISOLATED', () => location.href, []);
  if (
    method === 'page.action' &&
    a.documentIds?.length === 1 &&
    ['read', 'attach', 'upload', 'fill', 'send'].includes(b)
  ) {
    if (b !== 'read') {
      if (!owned.has(tabId) || active || pinned || !c.core?.wasmHash)
        throw new Error('任务标签页的所有权已变化。');
      await assertCoreReady(c.core);
      await allowed(url, await authorizedOrigins());
      const tab = await chrome.tabs.get(tabId);
      if (!owned.has(tabId) || tab.active || tab.pinned || tab.url !== url || (tab.pendingUrl && tab.pendingUrl !== url)) throw new Error('任务标签页已变化。');
    }
    return executeTopFrame({ tabId, documentIds: [a.documentIds[0]] }, 'ISOLATED', interact, [origin, b, c]);
  }
  throw new Error('未允许的页面操作。');
}
