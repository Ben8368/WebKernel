import assert from 'node:assert/strict'
import test from 'node:test'
import { cancelBrowserDownload, listActiveDownloads, startBrowserDownload } from '../extension/auto-oai/src/platform/browser/browserDownloads.ts'
import { healthScore, healthStatus } from '../extension/auto-oai/src/shell/right-panel/utils.ts'

test('the toolbar reuses the workspace during startup and after load, but not subsequent navigations', async t => {
  const workspaceUrl = 'chrome-extension://autooai/workspace.html'
  const tabs = [{ id: 1, windowId: 1, status: 'complete' }]
  const focused = []
  let context
  let click
  let tabUpdated
  let lock = Promise.resolve()
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request(_name, callback) {
        const result = lock.then(callback)
        lock = result.catch(() => {})
        return result
      },
    },
  })
  globalThis.chrome = {
    action: { onClicked: { addListener: listener => { click = listener } } },
    runtime: {
      getURL: () => workspaceUrl,
      ContextType: { TAB: 'TAB' },
      getContexts: async () => context ? [context] : [],
    },
    tabs: {
      onUpdated: { addListener: listener => { tabUpdated = listener } },
      onRemoved: { addListener: () => {} },
      query: async () => tabs,
      create: async ({ url }) => {
        assert.equal(url, workspaceUrl)
        const tab = { id: tabs.length + 1, windowId: 1, status: 'loading' }
        tabs.push(tab)
        return tab
      },
      update: async (id, options) => {
        assert.deepEqual(options, { active: true })
        const tab = tabs.find(tab => tab.id === id)
        focused.push(id)
        return tab
      },
    },
    windows: { update: async (id, options) => assert.deepEqual([id, options], [1, { focused: true }]) },
  }
  t.after(() => { delete globalThis.chrome; delete navigator.locks })
  await import('../extension/background.ts')
  click()
  click()
  await lock
  assert.equal(tabs.length, 2)
  assert.deepEqual(focused, [2])

  // The first load finished, then the user navigated away to a site with hidden URLs.
  tabUpdated(2, { status: 'complete' })
  click()
  await lock
  assert.equal(tabs.length, 3)
  assert.deepEqual(focused, [2])

  tabs[2].status = 'complete'
  context = { tabId: 3, frameId: 0, documentUrl: workspaceUrl }
  click()
  await lock
  assert.equal(tabs.length, 3)
  assert.deepEqual(focused, [2, 3])

  // The old workspace context and committed URL can both still be present during navigation.
  tabs[2].url = workspaceUrl
  tabs[2].pendingUrl = 'https://example.com/'
  tabs[2].status = 'loading'
  click()
  await lock
  assert.equal(tabs.length, 4)
  assert.deepEqual(focused, [2, 3])

  tabUpdated(4, { url: 'https://example.com/' })
  click()
  await lock
  assert.equal(tabs.length, 5)
  assert.deepEqual(focused, [2, 3])
})

test('resource status reports missing samples without changing the score categories', () => {
  assert.equal(healthStatus(healthScore(undefined, 40)), '暂无数据')
  assert.equal(healthStatus(healthScore(30, undefined)), '暂无数据')
  assert.equal(healthStatus(healthScore(10, 20)), '资源充足')
  assert.equal(healthStatus(healthScore(30, 40)), '资源可用')
  assert.equal(healthStatus(healthScore(90, 80)), '资源紧张')
})

test('Chrome downloads reject unsupported URLs and expose or cancel only owned transfers', async t => {
  const owned = { id: 1, state: 'in_progress', byExtensionId: 'autooai' }
  const foreign = { id: 2, state: 'in_progress', byExtensionId: 'another-extension' }
  const cancelled = []
  globalThis.chrome = {
    runtime: { id: 'autooai' },
    downloads: {
      search: async ({ id }) => [owned, foreign].filter(item => id === undefined || item.id === id),
      download: async ({ url }) => { assert.equal(url, 'https://example.com/asset.zip'); return 1 },
      cancel: async id => cancelled.push(id),
    },
  }
  t.after(() => { delete globalThis.chrome })

  for (const url of ['file:///asset.zip', 'https://example.com/playlist.m3u8', 'http://example.com/asset.zip', 'https://user:secret@example.com/asset.zip']) {
    assert.throws(() => startBrowserDownload(url), /文件直链/)
  }
  assert.equal(await startBrowserDownload('https://example.com/asset.zip'), 1)
  assert.deepEqual(await listActiveDownloads(), [owned])
  await assert.rejects(cancelBrowserDownload(foreign.id), /只能取消/)
  await cancelBrowserDownload(owned.id)
  assert.deepEqual(cancelled, [owned.id])
})
