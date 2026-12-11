import { useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent } from 'react'
import { getRegisteredApp, type AppId } from 'auto-oai-src/shell/apps/appRegistry'
import { fitWindow, resizeFromCorner, type ResizeCorner, type WindowBounds } from 'auto-oai-src/shell/windows/windowGeometry'

const resizeCorners: ResizeCorner[] = ['nw', 'ne', 'sw', 'se']

interface WindowProps {
  windowId: string; title: string; width?: number; height?: number; x?: number; y?: number
  isMaximized: boolean; isMinimized: boolean; isActive: boolean; zIndex: number; appType: AppId
  isLaunchPending?: boolean
  children: ReactNode
  onClose: (id: string) => void; onMinimize: (id: string) => void; onMaximize: (id: string) => void
  onFocus: (id: string) => void; onDrag: (id: string, x: number, y: number) => void
  onResize: (id: string, bounds: WindowBounds) => void
}

export function DesktopWindow({ windowId, title, width = 960, height = 640, x = 0, y = 0,
  isMaximized, isMinimized, isActive, zIndex, appType, isLaunchPending = false, children, onClose, onMinimize, onMaximize, onFocus, onDrag, onResize }: WindowProps) {
  const root = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ width: 960, height: 640, screen: { left: 0, right: 960, top: 0, bottom: 640 } })
  const [hasMoved, setHasMoved] = useState(false)
  const drag = useRef<{ pointerId: number; x: number; y: number; bounds: WindowBounds; corner?: ResizeCorner } | null>(null)
  const boundsViewport = hasMoved ? viewport : { width: viewport.width, height: viewport.height }
  const bounds = fitWindow({ width, height, x, y }, boundsViewport)
  // Keep the title bar reachable while the rest of the window moves above the viewport.
  const titleOffset = isMaximized ? 0 : Math.max(0, viewport.screen.top - bounds.y)
  useLayoutEffect(() => {
    const parent = root.current?.parentElement
    if (!parent) return
    const update = () => {
      const width = parent.clientWidth
      const height = parent.clientHeight
      const rect = parent.getBoundingClientRect()
      const left = -rect.left
      const top = -rect.top
      const right = document.documentElement.clientWidth + left
      const bottom = document.documentElement.clientHeight + top
      setViewport(previous => {
        const screen = previous.screen
        if (previous.width === width && previous.height === height &&
          screen.left === left && screen.right === right && screen.top === top && screen.bottom === bottom) return previous
        return { width, height, screen: { left, right, top, bottom } }
      })
    }
    const observer = new ResizeObserver(update)
    observer.observe(parent)
    update()
    return () => observer.disconnect()
  }, [])

  function start(event: PointerEvent<HTMLDivElement>, corner?: ResizeCorner) {
    if (isMaximized || drag.current || !event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, bounds, corner }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const initial = drag.current
    if (!initial || initial.pointerId !== event.pointerId) return
    const dx = event.clientX - initial.x
    const dy = event.clientY - initial.y
    if (initial.corner) {
      onResize(windowId, resizeFromCorner(initial.bounds, boundsViewport, initial.corner, dx, dy))
      return
    }
    const next = fitWindow({ ...initial.bounds, x: initial.bounds.x + dx, y: initial.bounds.y + dy }, viewport)
    setHasMoved(true)
    onDrag(windowId, next.x, next.y)
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null
  }
  return (
    <div ref={root} role="region" aria-label={title} tabIndex={-1} data-app-id={appType} hidden={isMinimized}
      data-launch-pending={isLaunchPending || undefined}
      className={`mt-window ${isActive ? 'mt-window--active' : ''} ${isMaximized ? 'mt-window--maximized' : ''}`}
      style={{ visibility: isLaunchPending ? 'hidden' : undefined, display: isMinimized ? 'none' : undefined, width: isMaximized ? '100%' : bounds.width, height: isMaximized ? '100%' : bounds.height, left: isMaximized ? 0 : bounds.x, top: isMaximized ? 0 : bounds.y, zIndex }}
      onPointerDown={() => onFocus(windowId)} onFocusCapture={() => { if (!isActive) onFocus(windowId) }}>
      <div className={titleOffset > 0 ? 'mt-window-header mt-window-header--pinned' : 'mt-window-header'}
        style={titleOffset > 0 ? { top: titleOffset } : undefined}
        onPointerDown={(event) => start(event)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
        onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest('button')) onMaximize(windowId) }}>
        <div className="mt-window-brand"><img src={getRegisteredApp(appType).icon} alt="" draggable={false} /><strong>{title}</strong></div>
        <div className="mt-window-controls">
          <button type="button" className="mt-window-btn" aria-label={`最小化${title}`} title="最小化" onClick={() => onMinimize(windowId)}><WindowControlIcon kind="minimize" /></button>
          <button type="button" className="mt-window-btn" aria-label={`${isMaximized ? '还原' : '最大化'}${title}`} title={isMaximized ? '还原' : '最大化'} onClick={() => onMaximize(windowId)}><WindowControlIcon kind={isMaximized ? 'restore' : 'maximize'} /></button>
          <button type="button" className="mt-window-btn mt-window-btn--close" aria-label={`关闭${title}`} title="关闭" onClick={() => onClose(windowId)}><WindowControlIcon kind="close" /></button>
        </div>
      </div>
      <div className="mt-window-body">{children}</div>
      {!isMaximized && resizeCorners.map(corner => (
        <div key={corner} className={`mt-resize-handle mt-resize-${corner}`} aria-hidden="true"
          onPointerDown={event => start(event, corner)} onPointerMove={move} onPointerUp={finish}
          onPointerCancel={finish} onLostPointerCapture={finish} />
      ))}
    </div>
  )
}

function WindowControlIcon({ kind }: { kind: 'minimize' | 'maximize' | 'restore' | 'close' }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {kind === 'minimize' && <path d="M5 12h14" />}
    {kind === 'maximize' && <rect x="5" y="5" width="14" height="14" rx="1.5" />}
    {kind === 'restore' && <><rect x="7" y="5" width="12" height="12" rx="1.5" /><path d="M5 8v10a1 1 0 001 1h10" /></>}
    {kind === 'close' && <><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>}
  </svg>
}
