export type SiteTopic = 'navigation' | 'network';
type Target = { tabId: number; documentId: string; origin: string };

// 页面选择和确认都在受信工作台中，应用不能指定地址、标签页或脚本。
export async function selectTarget(app: string, network: boolean): Promise<Target> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const candidates = (await chrome.tabs.query({ currentWindow: true }))
    .filter(item => item.id !== tab?.id && item.id !== undefined && item.url?.startsWith('https://'));
  if (!candidates.length) throw new Error('请先在当前窗口打开已授权的 HTTPS 页面。');
  const index = prompt(app + ' 请求统计当前文档的' + (network ? '同站请求' : '导航') + '次数，请输入页面编号。\n'
    + candidates.map((item, i) => (i + 1) + '. ' + new URL(item.url!).origin + ' · 标签页 ' + item.index).join('\n'));
  const selected = candidates[Number(index) - 1];
  if (!selected) throw new Error('未选择站点。');
  const tabId = selected.id!;
  const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
  const origin = new URL(selected.url!).origin;
  if (!frame?.documentId || frame.url !== selected.url || !await hasGrant(origin, network)) {
    throw new Error('站点或事件授权不可用。');
  }
  return { tabId, origin, documentId: frame.documentId };
}

function hasGrant(origin: string, network: boolean) {
  return chrome.permissions.contains({ origins: [origin + '/*'],
    permissions: network ? ['webNavigation', 'webRequest'] : ['webNavigation'] });
}

export function observeSite(target: Target, topic: SiteTopic, count: (type: string) => void, invalidate: () => void) {
  const { tabId, documentId, origin } = target;
  const network = topic === 'network';
  const cleanups: (() => void)[] = [];
  let live = true;
  function dispose() {
    live = false;
    for (const remove of cleanups.splice(0)) {
      try { remove(); } catch { /* 浏览器撤权后继续移除其他监听。 */ }
    }
  }
  function stop() { dispose(); invalidate(); }
  async function valid() {
    if (!live) return false;
    try {
      const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
      if (frame?.documentId === documentId && new URL(frame.url).origin === origin
        && await hasGrant(origin, network)) return live;
    } catch { /* 文档已消失。 */ }
    stop();
    return false;
  }
  const navigation = (event: { tabId: number; frameId: number; documentId: string; url: string }) => {
    if (event.tabId !== tabId || event.frameId !== 0 || !live) return;
    if (event.documentId !== documentId || !event.url.startsWith(origin + '/')) return stop();
    if (!network) count('navigation');
  };
  const request = (event: { tabId: number; frameId: number; documentId?: string; url: string; initiator?: string }) => {
    if (live && event.tabId === tabId && event.frameId === 0 && event.documentId === documentId
      && event.initiator === origin && event.url.startsWith(origin + '/')) count('completed');
  };
  const removed = (id: number) => { if (id === tabId) stop(); };
  try {
    for (const event of [chrome.webNavigation.onCommitted, chrome.webNavigation.onHistoryStateUpdated,
      chrome.webNavigation.onReferenceFragmentUpdated]) {
      event.addListener(navigation);
      cleanups.push(() => event.removeListener(navigation));
    }
    chrome.tabs.onRemoved.addListener(removed);
    cleanups.push(() => chrome.tabs.onRemoved.removeListener(removed));
    chrome.permissions.onRemoved.addListener(stop);
    cleanups.push(() => chrome.permissions.onRemoved.removeListener(stop));
    if (network) {
      chrome.webRequest.onCompleted.addListener(request, { tabId, urls: [origin + '/*'] });
      cleanups.push(() => chrome.webRequest.onCompleted.removeListener(request));
    }
    return { valid, dispose };
  } catch (error) { dispose(); throw error; }
}
