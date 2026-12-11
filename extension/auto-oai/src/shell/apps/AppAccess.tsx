import { useEffect, useState, type ReactNode } from 'react'
import { appStorageKey, authorizeLaunch, installedApps, type InstalledSnapshot } from '../../../../app-catalog/manager'
import { getDesktopApp } from './appRegistry'

export function useInstalledApps() {
  const [snapshot, setSnapshot] = useState<InstalledSnapshot>()
  useEffect(() => {
    let active = true
    let changed = false
    function update(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area !== 'local' || !Object.hasOwn(changes, appStorageKey)) return
      changed = true
      if (active) setSnapshot(changes[appStorageKey].newValue as InstalledSnapshot | undefined)
    }
    chrome.storage.onChanged.addListener(update)
    void installedApps().then(value => {
      if (active && !changed) setSnapshot(value)
    }).catch(() => {})
    return () => {
      active = false
      chrome.storage.onChanged.removeListener(update)
    }
  }, [])
  return snapshot
}

export function AppAccess({ id, children }: { id: string; children: ReactNode }) {
  const snapshot = useInstalledApps()
  const app = snapshot?.apps.find(item => item.entry.id === id)
  const digest = app?.enabled && !snapshot.revoked.includes(app.entry.manifestSha256) ? app.entry.manifestSha256 : undefined
  const grants = app?.grants.join(',')
  const [authorization, setAuthorization] = useState<{ digest?: string; grants?: string; error?: string }>({})

  useEffect(() => {
    if (!digest) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    void authorizeLaunch(id).then(({ app, executable, expires }) => {
      if (!active) return
      if (app.entry.manifestSha256 !== digest
        || (executable.runtime !== 'desktop' && executable.runtime !== 'workflow')
        || executable.windowId !== id || !getDesktopApp(id)) {
        throw new Error('签名应用入口与工作台界面不匹配。')
      }
      setAuthorization({ digest, grants })
      function checkExpiry() {
        const remaining = expires - Date.now()
        if (remaining <= 0) {
          setAuthorization({ digest, grants, error: '签名目录已过期，请重新打开应用。' })
        } else {
          timer = setTimeout(checkExpiry, Math.min(remaining, 2 ** 31 - 1))
        }
      }
      checkExpiry()
    }).catch(error => {
      if (active) setAuthorization({ digest, grants, error: error instanceof Error ? error.message : String(error) })
    })
    return () => { active = false; clearTimeout(timer) }
  }, [id, digest, grants])

  if (!snapshot) return <p role="status">正在读取安装状态…</p>
  if (!digest) return <p role="alert">应用已停用、卸载或撤销。</p>
  if (authorization.digest !== digest || authorization.grants !== grants) return <p role="status">正在验证应用…</p>
  if (authorization.error) return <p role="alert">{authorization.error}</p>
  return children
}
