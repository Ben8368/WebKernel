const pendingOverlays = new Map();
const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
const authorizationLifetime = 30_000;

chrome.action.onClicked.addListener(tab => {
  if (tab.id == null) return;
  if (!tab.url?.startsWith('https://')) {
    openPanelTab();
    return;
  }
  chrome.scripting.executeScript({
    target: {tabId: tab.id},
    files: ['overlay.js'],
  }).catch(error => {
    console.warn('无法打开地点核验浮窗，改为打开独立页面', error);
    openPanelTab();
  });
});

function openPanelTab() {
  return chrome.tabs.create({url: chrome.runtime.getURL('panel.html')})
    .catch(error => console.warn('无法打开 AutoOAI 独立页面', error));
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const tabId = sender.tab?.id;
  if (sender.id !== chrome.runtime.id || tabId == null) return;

  if (message?.type === 'location-checker:open-panel-tab' && sender.frameId === 0 && sender.url?.startsWith('https://')) {
    openPanelTab();
    return;
  }

  if (message?.type === 'location-checker:open-overlay' && sender.frameId === 0 && sender.url?.startsWith('https://')) {
    const now = Date.now();
    for (const [id, authorization] of pendingOverlays) {
      if (authorization.expires <= now) pendingOverlays.delete(id);
    }
    const token = crypto.randomUUID();
    pendingOverlays.set(tabId, {token, expires: now + authorizationLifetime});
    respond(token);
  }

  if (message?.type === 'location-checker:claim-overlay' && sender.frameId > 0 &&
      sender.origin === extensionOrigin && new URL(sender.url).pathname === '/panel.html') {
    const authorization = pendingOverlays.get(tabId);
    if (authorization?.token === message.token && authorization.expires > Date.now()) {
      pendingOverlays.delete(tabId);
      respond({tabId});
    }
  }
});
