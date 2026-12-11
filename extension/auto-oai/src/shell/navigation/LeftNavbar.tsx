import { getRegisteredApp } from 'auto-oai-src/shell/apps/appRegistry'
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore'
import { DockIcon } from './DockIcon'

const dockControls = [['传输', 'transfers'], ['通知', 'bell'], ['账号', 'user'], ['设置', 'gear']] as const

export function LeftNavbar() {
  const { windows, openWindow, minimizeWindow, focusWindow } = useWindowStore()
  const topZ = Math.max(0, ...windows.filter(item => !item.isMinimized).map(item => item.zIndex))

  return (
    <nav className="mt-left-nav" aria-label="桌面导航">
      <div className="mt-left-nav__section mt-left-nav__section--top">
        <button type="button" className="sb-btn" title="显示桌面" aria-label="显示桌面"
          disabled={topZ === 0} onClick={() => windows.forEach(item => minimizeWindow(item.id))}>
          <img src="/static/dock/desktop.png" alt="" />
        </button>
        <button type="button" className="sb-btn" title="全部应用" aria-label="全部应用" disabled>
          <img src="/static/dock/launchpad.png" alt="" />
        </button>
      </div>
      <div className="mt-left-nav__sep" />
      <div className="mt-left-nav__section mt-left-nav__section--apps">
        {windows.map(item => {
          const app = getRegisteredApp(item.appType)
          const active = item.zIndex === topZ && !item.isMinimized
          return (
            <button key={item.id} type="button" title={app.title} aria-label={`切换到${app.title}`}
              aria-pressed={active} className={`mt-left-nav__app-btn${active ? ' mt-left-nav__app-btn--active' : ''}`}
              onClick={() => {
                if (item.isMinimized) openWindow(item.appType)
                else if (active) minimizeWindow(item.id)
                else focusWindow(item.id)
              }}>
              <img src={app.icon} alt="" />
            </button>
          )
        })}
      </div>
      <div className="mt-left-nav__section mt-left-nav__section--bottom">
        {dockControls.map(([label, icon]) => (
          <button key={icon} type="button" className="mt-left-nav__utility" title={label} aria-label={label} disabled>
            <DockIcon name={icon} />
          </button>
        ))}
      </div>
    </nav>
  )
}
