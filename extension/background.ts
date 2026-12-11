const workspaceUrl = chrome.runtime.getURL('workspace.html')
let openingTabId: number | undefined

function isWorkspaceUrl(url?: string) {
  return url?.split('#')[0] === workspaceUrl
}

function targetUrl(tab: chrome.tabs.Tab) {
  return tab.pendingUrl ?? tab.url
}

async function openWorkspace() {
  // Query actual extension contexts as well as tabs, whose URLs may be hidden.
  const [contexts, tabs] = await Promise.all([
    chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] }),
    chrome.tabs.query({}),
  ])
  const context = contexts.find(item => item.frameId === 0 && isWorkspaceUrl(item.documentUrl))
  const contextTab = context && tabs.find(tab => tab.id === context.tabId)
  const contextUrl = contextTab && targetUrl(contextTab)
  const knownTab = tabs.find(tab => isWorkspaceUrl(targetUrl(tab)))

  // Only reuse an unidentifiable tab during its initial workspace load.
  const initialTab = openingTabId === undefined ? undefined : tabs.find(tab => tab.id === openingTabId)
  const initialUrl = initialTab && targetUrl(initialTab)
  const isOpening = initialTab?.status === 'loading' && (!initialUrl || isWorkspaceUrl(initialUrl))
  if (!isOpening) openingTabId = undefined

  const workspace = contextTab && (!contextUrl || isWorkspaceUrl(contextUrl))
    ? contextTab
    : knownTab ?? (isOpening ? initialTab : undefined)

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

  const created = await chrome.tabs.create({ url: workspaceUrl })
  openingTabId = created.status === 'loading' ? created.id : undefined
}

chrome.tabs.onUpdated.addListener((tabId, { status, url }) => {
  if (tabId === openingTabId && (status === 'complete' || (url && !isWorkspaceUrl(url)))) {
    openingTabId = undefined
  }
})

chrome.tabs.onRemoved.addListener(tabId => {
  if (tabId === openingTabId) openingTabId = undefined
})

chrome.action.onClicked.addListener(() => {
  navigator.locks.request('auto-oai-open-workspace', openWorkspace)
    .catch(error => console.warn('无法打开 AutoOAI 工作台', error))
})
