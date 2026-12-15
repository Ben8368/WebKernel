// 仅接收父页面交付的一次性专用端口，应用 Worker 无法取得此端口。
window.addEventListener('message', function init(event) {
  if (
    event.source !== parent ||
    event.origin !== 'chrome-extension://' + location.host ||
    !event.ports[0] ||
    event.data?.api !== 1
  )
    return;
  window.removeEventListener('message', init);
  const port = event.ports[0];
  const { script, css, context } = event.data;
  Object.defineProperty(globalThis, 'webKernel', { value: { port, ...context } });
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const element = document.createElement('script');
  element.src = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
  const failed = () => port.postMessage({ failed: true });
  window.addEventListener('error', failed, { once: true });
  element.onerror = failed;
  element.onload = () => {
    URL.revokeObjectURL(element.src);
    window.removeEventListener('error', failed);
    port.postMessage({ loaded: true });
  };
  document.head.append(element);
});
