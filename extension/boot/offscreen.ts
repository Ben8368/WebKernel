import { mount } from './frame';
import { disk, installed, type Image } from './image';
import { openTaskStore } from '../kernel/task-storage';

let running: ReturnType<typeof start>;
let lane = Promise.resolve();
function start(image: Image) {
  const digest = image.meta.sha256;
  const ids = image.system.modules.filter((m) => m.service).map((m) => m.id);
  const stores = new Map(
    ids.map((id) => {
      const key = 'auto-oai-' + id;
      return [key, openTaskStore(key, async () => null)];
    }),
  );
  const view = mount(image, 'services', async (method, args) => {
    if (method === 'store.load' || method === 'store.save') {
      const store = stores.get(args[0]);
      if (!store) throw new Error('任务存储未授权。');
      return method === 'store.load' ? store.load() : store.save(args[1]);
    }
    const result = await chrome.runtime.sendMessage({ target: 'syscall', digest, method, args });
    if (!result?.ok) throw Object.assign(new Error(result?.error || '内核连接已中断。'), { code: result?.code });
    return result.value;
  });
  const pending = new Map<string, (reply: any) => void>();
  view.port.addEventListener('message', ({ data }) => {
    if (ids.includes(data?.changed)) {
      void chrome.runtime.sendMessage({ target: 'changed', service: data.changed }).catch(() => {});
    } else if (data?.request) pending.get(data.request)?.(data);
  });
  async function send(method: string, params?: unknown) {
    await view.ready;
    return new Promise((resolve, reject) => {
      const request = crypto.randomUUID();
      const timer = setTimeout(() => {
        pending.delete(request);
        reject(new Error('服务响应超时，请核对任务状态。'));
      }, 90000);
      pending.set(request, (reply) => {
        clearTimeout(timer);
        pending.delete(request);
        if (reply.error) reject(new Error(reply.error));
        else resolve(reply.value);
      });
      view.port.postMessage({ request, method, params });
    });
  }
  return {
    digest,
    channel: image.channel,
    send,
    ready: view.ready.then(() => Promise.all(ids.map((id) => send(id + '-resume')))),
    port: view.port,
    close() {
      view.close();
      pending.forEach((done) => done({ error: '系统已切换。' }));
    },
  };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('background.js')) return false;
  if (message.target === 'event') {
    running?.port.postMessage(message);
    return false;
  }
  if (message.target !== 'services') return false;
  const { digest, method, params } = message;
  const ready = lane.then(async () => {
    if (running?.digest !== digest || running?.channel !== message.channel) {
      running?.close();
      running = undefined;
      const image = await installed(await disk.load());
      if (digest !== image.meta.sha256 || message.channel !== image.channel) throw new Error('服务版本已变化。');
      running = start(image);
    }
    try {
      await running.ready;
    } catch (error) {
      running.close();
      running = undefined;
      throw error;
    }
  });
  lane = ready.catch(() => {});
  ready
    .then(() => (method ? running.send(method, params) : true))
    .then(
      (value) => respond({ ok: true, value }),
      (error) => respond({ error: error.message }),
    );
  return true;
});
