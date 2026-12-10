(() => {
  const toggleKey = Symbol.for('oai-ads-workflow.overlay');
  if (globalThis[toggleKey]?.()) return;

  const host = document.createElement('div');
  const root = host.attachShadow({mode: 'closed'});
  const style = new CSSStyleSheet();
  style.replaceSync(`
    :host {
      all: initial !important;
      position: fixed !important;
      top: 16px !important;
      right: 16px !important;
      width: 420px !important;
      height: min(580px, calc(100vh - 32px)) !important;
      display: block !important;
      z-index: 2147483647 !important;
      pointer-events: none !important;
      background: transparent !important;
    }
    @media (max-width: 460px) {
      :host {
        top: 8px !important;
        right: 8px !important;
        left: 8px !important;
        width: auto !important;
        height: min(580px, calc(100vh - 16px)) !important;
      }
    }
    iframe {
      display: block;
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      border: 0;
      border-radius: 28px;
      color-scheme: light;
      background: rgba(246, 251, 252, .20);
      box-shadow: 0 18px 46px rgba(25, 54, 76, .13);
      backdrop-filter: blur(15px) saturate(145%) contrast(102%);
      pointer-events: auto;
    }
    iframe[data-theme="dark"] {
      color-scheme: dark;
      background: rgba(19, 28, 37, .42);
      box-shadow: 0 18px 46px rgba(0, 8, 20, .34);
      backdrop-filter: blur(18px) saturate(155%) contrast(104%);
    }
    @media (prefers-reduced-transparency: reduce) {
      iframe { background: #e8f0f3; backdrop-filter: none; }
      iframe[data-theme="dark"] { background: #1b2731; backdrop-filter: none; }
    }
    iframe[hidden] { display: none; }
  `);
  const frame = document.createElement('iframe');
  frame.title = 'AutoOAI';
  frame.hidden = true;
  root.adoptedStyleSheets = [style];
  root.append(frame);

  const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
  let visible = true;
  let ready = false;
  let disposed = false;
  const listeners = new AbortController();
  const options = {capture: true, signal: listeners.signal};
  const observer = new MutationObserver(() => {
    if (!host.isConnected) dispose();
  });
  const timeout = setTimeout(() => {
    if (!ready && visible) chrome.runtime.sendMessage({type: 'location-checker:open-panel-tab'}).catch(() => {});
    dispose();
  }, 10_000);

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timeout);
    listeners.abort();
    observer.disconnect();
    host.remove();
    delete globalThis[toggleKey];
  }

  function setVisible(show) {
    visible = show;
    frame.hidden = !show || !ready;
    if (ready) {
      const message = show
        ? {type: 'location-checker:show-overlay', theme: pageTheme()}
        : {type: 'location-checker:hide-overlay'};
      frame.contentWindow?.postMessage(message, extensionOrigin);
    }
  }

  globalThis[toggleKey] = () => {
    if (!host.isConnected) {
      dispose();
      return false;
    }
    setVisible(!visible);
    return true;
  };

  document.documentElement.append(host);
  observer.observe(document.documentElement, {childList: true});
  document.addEventListener('pointerdown', event => {
    if (event.isTrusted && ready && visible && !event.composedPath().includes(host)) setVisible(false);
  }, options);
  document.addEventListener('keydown', event => {
    if (event.isTrusted && visible && event.key === 'Escape') setVisible(false);
  }, options);
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== extensionOrigin) return;
    if (event.data?.type === 'location-checker:overlay-theme' && ['light', 'dark'].includes(event.data.theme)) {
      frame.dataset.theme = event.data.theme;
      clearTimeout(timeout);
      ready = true;
      frame.hidden = !visible;
    }
    if (event.data?.type === 'location-checker:dismiss-overlay') setVisible(false);
  }, {signal: listeners.signal});

  chrome.runtime.sendMessage({type: 'location-checker:open-overlay'}).then(token => {
    if (disposed) return;
    if (!token) {
      dispose();
      return;
    }
    const url = new URL(chrome.runtime.getURL('panel.html'));
    url.hash = new URLSearchParams({token, theme: pageTheme()}).toString();
    frame.src = url.href;
  }).catch(dispose);

  function pageTheme() {
    const html = getComputedStyle(document.documentElement);
    const body = document.body ? getComputedStyle(document.body) : html;
    const background = luminance(body.backgroundColor) ?? luminance(html.backgroundColor);
    if (background != null) return background < .42 ? 'dark' : 'light';
    const text = luminance(body.color) ?? luminance(html.color);
    if (text > .7) return 'dark';
    if (text != null && text < .3) return 'light';
    const scheme = `${html.colorScheme} ${body.colorScheme}`;
    return scheme.includes('dark') && !scheme.includes('light') ? 'dark' : 'light';
  }

  function luminance(color) {
    const channels = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
    if (!channels || Number(channels[4] ?? 1) <= .9) return null;
    const [red, green, blue] = channels.slice(1, 4).map(value => {
      const channel = Number(value) / 255;
      return channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    return .2126 * red + .7152 * green + .0722 * blue;
  }
})();
