import { useEffect, useState, type ReactNode } from 'react'
import { appStorageKey, authorizeLaunch, installedApps, type InstalledSnapshot } from '../../../../app-catalog/manager'
import { getDesktopApp } from './appRegistry'

function launchableApp(snapshot: InstalledSnapshot | undefined, id: string) {
  const app = snapshot?.apps.find(item => item.entry.id === id)
  return app?.enabled && !snapshot.revoked.includes(app.entry.manifestSha256) ? app : undefined
}

function authorizationKey(snapshot: InstalledSnapshot | undefined, id: string) {
  const app = launchableApp(snapshot, id)
  return app ? JSON.stringify([app.entry.manifestSha256, app.grants]) : undefined
}

export function useInstalledApps(appId?: string) {
  const [state, setState] = useState<{ snapshot?: InstalledSnapshot; revision: number }>({ revision: 0 })
  useEffect(() => {
    let active = true
    let changed = false
    function apply(snapshot: InstalledSnapshot | undefined) {
      // Invalidate on each transition, including storage events batched into one render.
      setState(previous => ({
        snapshot,
        revision: previous.revision + Number(
          appId !== undefined && authorizationKey(previous.snapshot, appId) !== authorizationKey(snapshot, appId),
        ),
      }))
    }
    function update(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area !== 'local' || !Object.hasOwn(changes, appStorageKey)) return
      changed = true
      if (active) apply(changes[appStorageKey].newValue as InstalledSnapshot | undefined)
    }
    chrome.storage.onChanged.addListener(update)
    void installedApps().then(value => {
      if (active && !changed) apply(value)
    }).catch(() => {})
    return () => {
      active = false
      chrome.storage.onChanged.removeListener(update)
    }
  }, [appId])
  return state
}

export function AppAccess({ id, children }: { id: string; children: ReactNode }) {
  const { snapshot, revision } = useInstalledApps(id)
  if (!snapshot) return <p role="status">正在读取安装状态…</p>
  const app = launchableApp(snapshot, id)
  if (!app) return <p role="alert">应用已停用、卸载或撤销。</p>
  return <AuthorizedApp key={revision} id={id} digest={app.entry.manifestSha256}>{children}</AuthorizedApp>
}

function AuthorizedApp({ id, digest, children }: { id: string; digest: string; children: ReactNode }) {
  const [authorization, setAuthorization] = useState<{ error?: string }>()
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    void authorizeLaunch(id).then(({ app, executable, expires }) => {
      if (!active) return
      if (app.entry.manifestSha256 !== digest
        || (executable.runtime !== 'desktop' && executable.runtime !== 'workflow')
        || executable.windowId !== id || !getDesktopApp(id)) {
        throw new Error('签名应用入口与工作台界面不匹配。')
      }
      setAuthorization({})
      function checkExpiry() {
        const remaining = expires - Date.now()
        if (remaining <= 0) {
          setAuthorization({ error: '签名目录已过期，请重新打开应用。' })
        } else {
          timer = setTimeout(checkExpiry, Math.min(remaining, 2 ** 31 - 1))
        }
      }
      checkExpiry()
    }).catch(error => {
      if (active) setAuthorization({ error: error instanceof Error ? error.message : String(error) })
    })
    return () => { active = false; clearTimeout(timer) }
  }, [id, digest])

  if (!authorization) return <p role="status">正在验证应用…</p>
  if (authorization.error) return <p role="alert">{authorization.error}</p>
  return children
}
