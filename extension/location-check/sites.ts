import { readSearch } from '../adapters/xhs';
import { doubaoPage } from '../adapters/doubao';
import { browserPermissions, browserTabs, executeTopFrame } from '../hal/browser';
import { AI_URL, searchUrl, sleep } from '../lib/workflow-data';
import type { DoubaoAdapter, XhsAdapter } from './site-adapters';
import { conversationUrl, selectors, siteOrigins, visionOrigin, type Chat, type Cover, type Job, type Settings } from './state';

type Poll<T> = { value?: T; reason?: string };
type ImageFile = { name: string; type: string; base64: string };

export async function waitFor<T>(poll: () => Promise<Poll<T>>, until: number, description: string, signal: AbortSignal): Promise<T> {
  let reason = '';
  while (Date.now() < until) {
    signal.throwIfAborted();
    const next = await poll();
    signal.throwIfAborted();
    if (next.value !== undefined) return next.value;
    reason = next.reason || reason;
    await sleep(1000);
  }
  throw new Error(`${description}超时${reason ? `：${reason}` : ''}`);
}

export async function requireSitePermissions(recovery = false) {
  if (!await browserPermissions.hasOrigins(recovery ? [visionOrigin] : siteOrigins)) {
    throw new Error('请从地点核验窗口授权所需的网站访问。');
  }
}

async function loadedTab(tabId: number, origin: string, signal: AbortSignal) {
  return waitFor(async () => {
    const tab = await browserTabs.get(tabId);
    if (tab.status !== 'complete' || tab.pendingUrl && tab.pendingUrl !== tab.url || tab.url === 'about:blank') return {};
    if (!tab.url || new URL(tab.url).origin !== origin) throw new Error('任务标签页已跳转，请检查登录或授权状态。');
    return { value: tab };
  }, Date.now() + 45_000, '网页加载', signal);
}

async function bindChat(tabId: number) {
  const { documentId, result: url } = await executeTopFrame({ tabId }, 'ISOLATED', () => location.href, []);
  const page = new URL(url);
  if (!documentId || page.origin !== new URL(AI_URL).origin || !/^\/chat(?:\/[\w-]+)?\/?$/.test(page.pathname)) {
    throw new Error('无法确认豆包任务会话。');
  }
  return { tabId, documentId, url };
}

async function useChat(chat: Chat, settings: Settings, adapter: DoubaoAdapter, action: string, payload = {}) {
  const expectedPath = action === 'reply' ? undefined : new URL(chat.url).pathname;
  const { result } = await executeTopFrame({ tabId: chat.tabId, documentIds: [chat.documentId] }, 'MAIN', doubaoPage,
    [action, { ...settings, ...adapter }, { ...payload, expectedPath }]);
  if ('error' in result && result.error) throw new Error(result.error);
  return result;
}

export async function findCovers(place: string, settings: Settings, signal: AbortSignal, adapter: XhsAdapter) {
  signal.throwIfAborted();
  const card = settings.card === selectors.card ? adapter.card : settings.card;
  const cover = settings.cover === selectors.cover ? adapter.cover : settings.cover;
  const address = searchUrl(place);
  const { id } = await browserTabs.open({ url: address, active: false });
  try {
    const origin = new URL(address).origin;
    await loadedTab(id, origin, signal);
    const { documentId, result: href } = await executeTopFrame({ tabId: id }, 'ISOLATED', () => location.href, []);
    const target = new URL(href);
    if (!documentId || target.origin !== origin || !/^\/search_result\/?$/.test(target.pathname)
      || target.searchParams.get('keyword') !== place) throw new Error('无法确认小红书搜索任务页面。');
    let previous = '';
    let repeats = 0;
    return await waitFor(async () => {
      const { result } = await executeTopFrame({ tabId: id, documentIds: [documentId] }, 'ISOLATED', readSearch, [place, card, cover]);
      if (result.error) throw new Error(result.error);
      if (result.images.length !== 5) {
        repeats = 0;
        return { reason: `识别到 ${result.images.length}/5 张有效封面` };
      }
      const key = result.images.map(image => image.url).join('\n');
      repeats = key === previous ? repeats + 1 : 1;
      previous = key;
      return repeats >= 3 ? { value: result.images as Cover[] } : {};
    }, Date.now() + 45_000, '小红书图片搜索', signal);
  } finally {
    // Close only the extension's search page if the user has not navigated elsewhere.
    try {
      const tab = await browserTabs.get(id);
      const url = new URL(tab.pendingUrl ?? tab.url);
      if (!tab.active && url.origin === 'https://www.xiaohongshu.com' && /^\/search_result\/?$/.test(url.pathname)
        && url.searchParams.get('keyword') === place) await browserTabs.close(id);
    } catch { }
  }
}

const imageExtensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

export async function readImage(cover: Cover, index: number, signal: AbortSignal): Promise<ImageFile> {
  const url = new URL(cover.url);
  if (url.protocol !== 'https:' || url.username || url.password || !/(^|\.)(xhscdn\.com|xiaohongshu\.com)$/.test(url.hostname)) {
    throw new Error('图片地址不在许可域名。');
  }
  const maxSize = 8 * 1024 * 1024;
  const response = await fetch(url.href, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
  });
  if (!response.ok) throw new Error(`第 ${index + 1} 张图片无法读取 (HTTP ${response.status})。`);
  const type = (response.headers.get('content-type') || '').split(';')[0];
  if (!Object.hasOwn(imageExtensions, type)) throw new Error('图片格式不受支持。');
  if (Number(response.headers.get('content-length')) > maxSize || !response.body) throw new Error('图片超过 8 MB 或无法读取。');
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxSize) {
      await reader.cancel();
      throw new Error('图片超过 8 MB。');
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  let blob = new Blob(chunks, { type });
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width < 120 || bitmap.height < 120) throw new Error('图片尺寸不足。');
    if (blob.size > 2 * 1024 * 1024 || blob.type === 'image/avif') {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
      if (blob.size > 3 * 1024 * 1024) throw new Error('图片压缩后仍过大。');
    }
  } finally {
    bitmap.close();
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  return { name: `image_${index + 1}.${imageExtensions[blob.type]}`, type: blob.type, base64: btoa(parts.join('')) };
}

export async function openChat(settings: Settings, adapter: DoubaoAdapter, signal: AbortSignal) {
  const { id, active } = await browserTabs.open({ url: AI_URL, active: false });
  let owned = !active;
  let firstConversation: string;
  function activated({ tabId }: chrome.tabs.OnActivatedInfo) {
    if (tabId === id) owned = false;
  }
  function updated(tabId: number, change: chrome.tabs.OnUpdatedInfo) {
    if (tabId !== id || !owned) return;
    if (change.pinned) owned = false;
    if (!change.url) return;
    const address = conversationUrl(change.url);
    if (address) {
      firstConversation ??= address;
      if (address !== firstConversation) owned = false;
    } else if (firstConversation || change.url !== AI_URL) {
      owned = false;
    }
  }
  function stopTracking() {
    chrome.tabs.onActivated.removeListener(activated);
    chrome.tabs.onUpdated.removeListener(updated);
  }
  chrome.tabs.onActivated.addListener(activated);
  chrome.tabs.onUpdated.addListener(updated);

  try {
    const tab = await loadedTab(id, new URL(AI_URL).origin, signal);
    if (tab.active || tab.pinned) owned = false;
    const chat = await bindChat(id);
    if (conversationUrl(chat.url)) throw new Error('豆包打开了已有会话，请检查后重试。');
    await waitFor(async () => {
      const state = await useChat(chat, settings, adapter, 'inspect');
      if (!state.ready) return { reason: state.reason };
      if (state.count || state.draft?.trim()) throw new Error('豆包新聊天不为空，已保护现有草稿。');
      return { value: true };
    }, Date.now() + 35_000, '豆包输入区', signal);
    return {
      chat, stopTracking,
      async release(address: string) {
        if (!owned || !conversationUrl(address)) return;
        try {
          const current = await bindChat(id);
          const tab = await browserTabs.get(id);
          if (owned && current.documentId === chat.documentId && conversationUrl(current.url) === address
            && tab.url === current.url && (!tab.pendingUrl || tab.pendingUrl === tab.url) && !tab.active && !tab.pinned) {
            await browserTabs.close(id);
          }
        } catch {
          // A closed, changed or inaccessible tab no longer needs cleanup.
        }
      },
    };
  } catch (error) {
    stopTracking();
    throw error;
  }
}

export async function prepareChat(chat: Chat, settings: Settings, adapter: DoubaoAdapter, files: ImageFile[], prompt: string, token: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const upload = await useChat(chat, settings, adapter, 'upload', { files });
  if (!upload.triggered) throw new Error('豆包上传状态不明确。');
  let repeats = 0;
  await waitFor(async () => {
    const state = await useChat(chat, settings, adapter, 'inspect');
    if (state.count > 5) throw new Error('豆包检测到超过 5 张附件。');
    repeats = state.count === 5 && !state.busy ? repeats + 1 : 0;
    return repeats >= 3 ? { value: true } : { reason: `附件预览 ${state.count ?? 0}/5` };
  }, Date.now() + 90_000, '上传确认', signal);
  signal.throwIfAborted();
  const filled = await useChat(chat, settings, adapter, 'fill', { prompt, token });
  if (!filled.filled) throw new Error('提示词未成功写入。');
  await waitFor(async () => {
    const state = await useChat(chat, settings, adapter, 'inspect');
    return state.enabled && state.count === 5 && !state.busy && state.draft?.trim() === prompt.trim()
      ? { value: true } : { reason: '等待发送按钮、提示词和 5 张附件就绪' };
  }, Date.now() + 20_000, '发送准备', signal);
}

export async function sendChat(chat: Chat, settings: Settings, adapter: DoubaoAdapter, token: string, prompt: string) {
  const result = await useChat(chat, settings, adapter, 'send', { token, prompt });
  if (!result.clicked) throw new Error('发送状态不明确。');
}

export async function reconnectChat(job: Job, signal: AbortSignal, settings: Settings, adapter: DoubaoAdapter): Promise<Chat> {
  const address = conversationUrl(job.aiUrl);
  if (job.chat) {
    try {
      const current = await bindChat(job.chat.tabId);
      if (current.documentId === job.chat.documentId && (!address || conversationUrl(current.url) === address)) return current;
    } catch { }
  }
  if (!job.chat && !address && job.aiUrl === AI_URL && Number.isInteger(job.aiTab) && job.aiTab > 0) {
    signal.throwIfAborted();
    const chat = await bindChat(job.aiTab);
    const original = conversationUrl(chat.url);
    if (original) {
      const reply = await readChat(chat, settings, adapter, job.token, original);
      signal.throwIfAborted();
      if (reply.text?.includes(job.token) && !reply.composerText?.includes(job.token)) return chat;
    }
    throw new Error('旧核验标签页没有原任务编号对应的会话。');
  }
  if (!address) throw new Error('原会话标签已关闭或已导航，且没有可核对的会话地址。');
  signal.throwIfAborted();
  const { id } = await browserTabs.open({ url: address, active: false });
  await loadedTab(id, new URL(AI_URL).origin, signal);
  const chat = await bindChat(id);
  if (conversationUrl(chat.url) !== address) throw new Error('豆包未打开原核验会话。');
  return chat;
}

export async function readChat(chat: Chat, settings: Settings, adapter: DoubaoAdapter, token: string, originalUrl: string) {
  const result = await useChat(chat, settings, adapter, 'reply', { token });
  const address = conversationUrl(originalUrl) ?? conversationUrl(chat.url);
  if (address && conversationUrl(result.url) !== address) throw new Error('豆包已离开原核验会话。');
  return result;
}
