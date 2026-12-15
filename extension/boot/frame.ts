import type { Image } from './image';

type Invoke = (method: string, args: any[]) => Promise<unknown>;
export function mount(image: Image, role: 'desktop' | 'services', invoke: Invoke, context: object = {}, authorize?: () => Promise<void>) {
  const iframe = document.createElement('iframe');
  iframe.title = role === 'desktop' ? 'WebOS' : '系统服务';
  iframe.sandbox.add('allow-scripts');
  if (role === 'desktop') iframe.sandbox.add('allow-downloads');
  iframe.hidden = true;
  const { port1: port, port2 } = new MessageChannel();
  let pending = 0,
    last = 0;
  function close() {
    iframe.remove();
    port.close();
  }
  const ready = new Promise<void>((resolve, reject) => {
    let settled = false, rendered = false, loaded = false;
    const timer = setTimeout(() => fail(), 15000);
    function fail() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      close();
      reject(new Error('系统组件未能启动。'));
    }
    port.onmessage = async ({ data }) => {
      if (data?.failed) return fail();
      if (data?.rendered) rendered = true;
      if (data?.loaded) loaded = true;
      if (loaded && (role !== 'desktop' || rendered) && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
      if (data?.rendered || data?.loaded) return;
      const { id, method, args } = data ?? {};
      if (!Number.isSafeInteger(id) || id <= last || typeof method !== 'string' || !Array.isArray(args)) return;
      last = id;
      pending++;
      try {
        if (authorize) await authorize();
        if (pending > 64 || Date.now() >= image.meta.expires) throw new Error('系统已过期或请求过多。');
        port.postMessage({ id, value: await invoke(method, args) });
      } catch (error) {
        port.postMessage({ id, error: error.message || '系统调用失败', code: error.code });
      } finally {
        pending--;
      }
    };
    iframe.onload = () => {
      iframe.onload = null;
      iframe.contentWindow.postMessage(
        { api: 1, script: image.system[role], css: role === 'desktop' ? image.system.theme : '', context },
        '*',
        [port2],
      );
    };
    iframe.src = chrome.runtime.getURL('guest.html');
    document.body.append(iframe);
  });
  return { iframe, ready, close, port };
}
