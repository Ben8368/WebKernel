import { useInstalledApps } from 'auto-oai-src/shell/apps/AppAccess'
import { appRegistry } from 'auto-oai-src/shell/apps/appRegistry'
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore'

export function DesktopIcons() {
  const openWindow = useWindowStore(state => state.openWindow)
  const { snapshot } = useInstalledApps()
  const available = appRegistry.filter(app => app.id === 'app-center' || snapshot?.apps.some(item =>
    item.entry.id === app.id && item.enabled && !snapshot.revoked.includes(item.entry.manifestSha256)))
  return (
    <nav className="icon-grid" aria-label="桌面应用">
      {available.map(app => (
        <button type="button" key={app.id} id={`desktop-${app.id}`} className="app-icon"
          title={app.title} onClick={() => openWindow(app.id)}>
          <span className="app-icon-img"><img src={app.icon} alt="" draggable={false} /></span>
          <span className="app-icon-label">{app.title}</span>
        </button>
      ))}
    </nav>
  )
}
