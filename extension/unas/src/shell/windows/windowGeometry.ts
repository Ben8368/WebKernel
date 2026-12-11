type Size = { width: number; height: number }
type WindowViewport = Size & { screen?: { left: number; right: number; top: number; bottom: number } }
export type WindowBounds = Size & { x: number; y: number }
export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se'

const minWidth = 760
const minHeight = 320
const maxOverhangFraction = 2 / 3

export function fitWindow(bounds: WindowBounds, viewport: WindowViewport): WindowBounds {
  const availableWidth = Math.max(1, viewport.width)
  const availableHeight = Math.max(1, viewport.height)
  const width = Math.min(availableWidth, Math.max(Math.min(minWidth, availableWidth), bounds.width))
  const height = Math.min(availableHeight, Math.max(Math.min(minHeight, availableHeight), bounds.height))
  const horizontalOverhang = width * maxOverhangFraction
  const verticalOverhang = height * maxOverhangFraction
  const minX = viewport.screen ? viewport.screen.left - horizontalOverhang : 0
  const maxX = viewport.screen ? viewport.screen.right - (width - horizontalOverhang) : availableWidth - width
  const minY = viewport.screen ? viewport.screen.top - verticalOverhang : 0
  const maxY = viewport.screen ? viewport.screen.bottom - (height - verticalOverhang) : availableHeight - height
  return {
    width,
    height,
    x: Math.min(Math.max(minX, bounds.x), maxX),
    y: Math.min(Math.max(minY, bounds.y), maxY),
  }
}

export function resizeFromCorner(initial: WindowBounds, viewport: WindowViewport, corner: ResizeCorner, dx: number, dy: number): WindowBounds {
  const { x, y, width, height } = fitWindow(initial, viewport)
  const fromLeft = corner.endsWith('w')
  const fromTop = corner.startsWith('n')
  const availableWidth = Math.max(1, viewport.width)
  const availableHeight = Math.max(1, viewport.height)
  const horizontalOverhang = fromLeft
    ? x + width - (viewport.screen?.right ?? availableWidth)
    : (viewport.screen?.left ?? 0) - x
  const verticalOverhang = fromTop
    ? y + height - (viewport.screen?.bottom ?? availableHeight)
    : (viewport.screen?.top ?? 0) - y
  // Keep one third visible when the anchored edge is already outside the screen.
  const minimumWidth = Math.max(Math.min(minWidth, availableWidth), horizontalOverhang / maxOverhangFraction)
  const minimumHeight = Math.max(Math.min(minHeight, availableHeight), verticalOverhang / maxOverhangFraction)
  const widthToDesktopEdge = fromLeft ? x + width : availableWidth - x
  const heightToDesktopEdge = fromTop ? y + height : availableHeight - y
  const maxWidth = Math.min(availableWidth, Math.max(width, widthToDesktopEdge))
  const maxHeight = Math.min(availableHeight, Math.max(height, heightToDesktopEdge))
  const nextWidth = Math.min(maxWidth, Math.max(minimumWidth, width + (fromLeft ? -dx : dx)))
  const nextHeight = Math.min(maxHeight, Math.max(minimumHeight, height + (fromTop ? -dy : dy)))
  return {
    x: fromLeft ? x + width - nextWidth : x,
    y: fromTop ? y + height - nextHeight : y,
    width: nextWidth,
    height: nextHeight,
  }
}
