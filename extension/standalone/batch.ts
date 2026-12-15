import { createSandboxMessageReader } from '../app-catalog/sandbox-messages';

// 离屏文档仅接受后台分派的一组只读输入，不提供工作台命令。
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL('background.js')
    || message?.type !== 'batch.read.v1' || typeof message.source !== 'string' || typeof message.input !== 'string'
    || message.input.length > 32768 || message.source.length > 65536 || document.querySelector('iframe')) return false;
  const frame = document.createElement('iframe');
  frame.sandbox.add('allow-scripts');
  frame.src = chrome.runtime.getURL('app-sandbox.html');
  const { port1, port2 } = new MessageChannel();
  const read = createSandboxMessageReader();
  const timeout = setTimeout(() => finish(), 5000);
  function finish(result?: unknown) {
    clearTimeout(timeout);
    port1.close();
    frame.remove();
    respond(result ?? null);
  }
  port1.onmessage = ({ data }) => {
    try {
      const item = read(data);
      if (item.type === 'result') return finish(item);
      if (item.type !== 'request' || item.method !== 'input.text' || item.args !== undefined
        || Object.keys(item.input ?? {}).length) return finish();
      port1.postMessage({ type: 'response', requestId: item.requestId,
        value: item.version === 1 ? { text: message.input } : message.input });
    } catch { finish(); }
  };
  frame.onload = () => frame.contentWindow!.postMessage({ type: 'run-app', source: message.source }, '*', [port2]);
  document.body.append(frame);
  return true;
});
