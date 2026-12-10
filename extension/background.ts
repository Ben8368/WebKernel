import {downloadRoute} from './unas/src/platform/extension/handlers/downloads';
import {linkRoute} from './unas/src/platform/extension/handlers/links';
import {extensionApi} from './unas/src/platform/extension/extensionPlatform';

const workspaceUrl = chrome.runtime.getURL('workspace.html');

async function openWorkspace() {
  const tabs = await chrome.tabs.query({});
  const workspace = tabs.find(tab => [tab.url, tab.pendingUrl].some(url => url?.split('#')[0] === workspaceUrl));
  if (!workspace) {
    await chrome.tabs.create({url: workspaceUrl});
    return;
  }
  await chrome.tabs.update(workspace.id, {active: true});
  await chrome.windows.update(workspace.windowId, {focused: true});
}

chrome.action.onClicked.addListener(() => {
  navigator.locks.request('auto-oai-open-workspace', openWorkspace)
    .catch(error => console.warn('无法打开 AutoOAI 工作台', error));
});

const routes = [downloadRoute, linkRoute];
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const route = routes.find(candidate =>
    candidate.matches(message) && candidate.authorize(sender, chrome.runtime.id, message));
  if (!route) return;
  Promise.resolve(route.handle(message, sender, extensionApi().runtime)).then(respond, () => {
    respond({ok: false, error: '工作台操作失败。'});
  });
  return true;
});
