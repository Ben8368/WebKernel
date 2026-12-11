import { AppAccess } from 'auto-oai-src/shell/apps/AppAccess'
import { getRegisteredApp } from 'auto-oai-src/shell/apps/appRegistry'
import { useEffect, useLayoutEffect, useRef } from 'react'

import { AppWindow } from 'auto-oai-src/shell/windows/AppWindow'
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore'

export function WindowContainer() {
  const { windows, closeWindow, minimizeWindow, maximizeWindow, focusWindow, dragWindow, resizeWindow } = useWindowStore()
  const maxZ = Math.max(0, ...windows.filter((w) => !w.isMinimized).map((w) => w.zIndex))
  const container = useRef<HTMLDivElement>(null)
  const previousApp = useRef<string | undefined>(undefined)
  const activeApp = windows.find(w => !w.isMinimized && w.zIndex === maxZ)?.appType
  useLayoutEffect(() => {
    if (!activeApp && previousApp.current && (document.activeElement === document.body || container.current?.contains(document.activeElement))) {
      document.getElementById('desktop-' + previousApp.current)?.focus({ preventScroll: true })
    }
    previousApp.current = activeApp
  }, [activeApp])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.altKey) return
      const visible = windows.filter((item) => !item.isMinimized).sort((a, b) => a.zIndex - b.zIndex)
      if (event.key === 'F6' && visible.length) {
        event.preventDefault()
        focusWindow(visible[0].id)
      }
      if (event.shiftKey && event.key.toLowerCase() === 'w' && visible.length) {
        event.preventDefault()
        closeWindow(visible[visible.length - 1].id)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [windows, closeWindow, focusWindow])

  return (
    <div ref={container} className="mt-windows">
      {windows.map((w) => {
        const registeredApp = getRegisteredApp(w.appType)
        const C = registeredApp.component
        return (
          <AppWindow
            key={w.id}
            windowId={w.id}
            title={registeredApp.title}
            width={w.width}
            height={w.height}
            x={w.x}
            y={w.y}
            isMaximized={w.isMaximized}
            isMinimized={w.isMinimized}
            isActive={!w.isMinimized && w.zIndex === maxZ}
            zIndex={w.zIndex}
            appType={w.appType}
            onClose={closeWindow}
            onMinimize={minimizeWindow}
            onMaximize={maximizeWindow}
            onFocus={focusWindow}
            onDrag={dragWindow}
            onResize={resizeWindow}
          >
            {w.appType === 'app-center' ? <C /> : <AppAccess id={w.appType}><C /></AppAccess>}
          </AppWindow>
        )
      })}
    </div>
  )
}
