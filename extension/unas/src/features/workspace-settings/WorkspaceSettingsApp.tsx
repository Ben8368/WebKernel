import { useEffect, useRef, useState } from 'react'
import { readStoredGrant, updateStoredGrant, type DirectoryGrant } from './directoryGrantStore'

type DirectoryPicker = (options: { mode: 'read'; id: string }) => Promise<DirectoryGrant['handle']>
type Workspace = { grant?: DirectoryGrant; permission?: PermissionState }

export default function WorkspaceSettingsApp() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const working = useRef(false)
  const { grant, permission } = workspace ?? {}
  const picker = (window as Window & { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker

  async function refresh() {
    const saved = await readStoredGrant()
    setWorkspace({ grant: saved })
    const permission = await saved?.handle.queryPermission({ mode: 'read' })
    setWorkspace({ grant: saved, permission })
  }

  async function run(action?: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError('')
    let actionError = ''
    try {
      await action?.()
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        actionError = error instanceof Error ? error.message : '目录授权操作失败。'
      }
    }
    try {
      await refresh()
      setError(actionError)
    } catch {
      setError(actionError || '无法读取目录授权，请重新校验或更换目录。')
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    const recheck = () => { if (!document.hidden) void run() }
    void run()
    window.addEventListener('focus', recheck)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      window.removeEventListener('focus', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [])

  async function selectDirectory() {
    if (!picker) throw new Error('当前浏览器不支持本地目录选择。')
    const handle = await picker.call(window, { mode: 'read', id: 'autooai-workspace' })
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted') {
      throw new Error('浏览器未授予所选目录的读取权限。')
    }
    await updateStoredGrant(grant?.id, { schemaVersion: 1, id: crypto.randomUUID(), createdAt: Date.now(), handle })
  }

  async function restoreDirectory(current: DirectoryGrant) {
    if (await current.handle.requestPermission({ mode: 'read' }) !== 'granted') {
      throw new Error('浏览器未恢复目录权限。可以重试或更换目录。')
    }
  }

  return (
    <main className="business-app">
      <section className="business-card" aria-label="本地目录">
        <h2>本地目录</h2>
        <p>{grant ? <strong>{grant.handle.name}</strong> : workspace ? '尚未关联目录' : '正在读取目录设置…'}</p>
        {grant && <p role="status">
          {permission === 'granted' ? '已获得读取权限' : permission ? '需要恢复读取权限' : '读取权限待校验'}
        </p>}
        {!picker && <p>当前浏览器不支持本地目录选择。</p>}
        <div className="business-actions">
          <button type="button" disabled={busy || !picker || !workspace}
            onClick={() => void run(selectDirectory)}>{grant ? '更换目录' : '选择目录'}</button>
          {grant && <>
            {permission !== 'granted' && <button type="button" disabled={busy}
              onClick={() => void run(() => restoreDirectory(grant))}>恢复授权</button>}
            <button type="button" disabled={busy} onClick={() => void run()}>校验权限</button>
            <button type="button" disabled={busy} onClick={() => void run(() => updateStoredGrant(grant.id))}>解除关联</button>
          </>}
          {!workspace && !busy && <button type="button" onClick={() => void run()}>重新读取</button>}
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  )
}
