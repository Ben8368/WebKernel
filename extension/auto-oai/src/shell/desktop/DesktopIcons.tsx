import { appRegistry } from 'auto-oai-src/shell/apps/appRegistry'
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore'

export function DesktopIcons() {
  const openWindow = useWindowStore(state => state.openWindow)
  return (
    <nav className="icon-grid" aria-label="桌面应用">
      {appRegistry.map(app => (
        <button type="button" key={app.id} id={`desktop-${app.id}`} className="app-icon"
          title={app.title} onClick={() => openWindow(app.id)}>
          <span className="app-icon-img"><img src={app.icon} alt="" draggable={false} /></span>
          <span className="app-icon-label">{app.title}</span>
        </button>
      ))}
    </nav>
  )
}
