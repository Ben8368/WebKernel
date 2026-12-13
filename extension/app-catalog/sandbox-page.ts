import { createSandboxMessageReader } from './sandbox-messages';

window.addEventListener('message', function start(event) {
  if (event.source !== parent || event.origin !== `chrome-extension://${location.host}`
    || event.data?.type !== 'run-app' || typeof event.data.source !== 'string' || event.ports.length !== 1) return;
  window.removeEventListener('message', start);
  const [port] = event.ports;
  const url = URL.createObjectURL(new Blob([event.data.source], { type: 'text/javascript' }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } catch {
    URL.revokeObjectURL(url);
    port.postMessage({ type: 'error', message: '当前 Chromium 无法启动受限的应用沙箱。' });
    port.close();
    return;
  }
  const timer = setTimeout(stop, 5000);
  const readMessage = createSandboxMessageReader();
  function stop() {
    clearTimeout(timer);
    worker.terminate();
    URL.revokeObjectURL(url);
    port.close();
  }
  window.addEventListener('pagehide', stop, { once: true });
  worker.onmessage = ({ data }) => {
    try {
      const message = readMessage(data);
      port.postMessage(message);
      if (message.type !== 'request') stop();
    } catch (error) {
      port.postMessage({ type: 'error', message: error instanceof Error ? error.message : '沙箱应用运行失败。' });
      stop();
    }
  };
  worker.onerror = () => {
    port.postMessage({ type: 'error', message: '沙箱应用运行失败。' });
    stop();
  };
  port.onmessage = ({ data }) => {
    if (data?.type === 'stop') stop();
    else if (data?.type === 'response') worker.postMessage(data);
  };
  worker.postMessage({ type: 'start' });
});
