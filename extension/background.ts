const workspaceUrl = chrome.runtime.getURL('workspace.html')
let openingTab: chrome.tabs.Tab | undefined

function isWorkspaceUrl(url?: string) {
  return url?.split('#')[0] === workspaceUrl
}

async function openWorkspace() {
  // Query actual extension contexts as well as tabs, whose URLs may be hidden.
  const [contexts, tabs] = await Promise.all([
    chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] }),
    chrome.tabs.query({}),
  ])
  const context = contexts.find(item => item.frameId === 0 && isWorkspaceUrl(item.documentUrl))
  const knownTab = tabs.find(tab => isWorkspaceUrl(tab.url) || isWorkspaceUrl(tab.pendingUrl))
  const pendingTab = tabs.find(tab => tab.id === openingTab?.id && tab.status === 'loading')
  const workspace = tabs.find(tab => tab.id === context?.tabId) ?? knownTab ?? pendingTab

  if (workspace?.id !== undefined) {
    const active = await chrome.tabs.update(workspace.id, { active: true }).catch(async error => {
      // The tab may have closed between lookup and activation.
      if (await chrome.tabs.get(workspace.id).catch(() => undefined)) throw error
    })
    if (active) {
      await chrome.windows.update(active.windowId, { focused: true })
      return
    }
  }

  openingTab = await chrome.tabs.create({ url: workspaceUrl })
}

chrome.action.onClicked.addListener(() => {
  navigator.locks.request('auto-oai-open-workspace', openWorkspace)
    .catch(error => console.warn('无法打开 AutoOAI 工作台', error))
})
