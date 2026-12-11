type Size = { width: number; height: number }
export type WindowBounds = Size & { x: number; y: number }
export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se'

const minWidth = 760
const minHeight = 320

export function fitWindow(bounds: WindowBounds, viewport: Size): WindowBounds {
  const availableWidth = Math.max(1, viewport.width)
  const availableHeight = Math.max(1, viewport.height)
  const width = Math.min(availableWidth, Math.max(Math.min(minWidth, availableWidth), bounds.width))
  const height = Math.min(availableHeight, Math.max(Math.min(minHeight, availableHeight), bounds.height))
  return { width, height, x: Math.min(Math.max(0, bounds.x), availableWidth - width), y: Math.min(Math.max(0, bounds.y), availableHeight - height) }
}

export function resizeFromCorner(initial: WindowBounds, viewport: Size, corner: ResizeCorner, dx: number, dy: number): WindowBounds {
  const { x, y, width, height } = fitWindow(initial, viewport)
  const fromLeft = corner.endsWith('w')
  const fromTop = corner.startsWith('n')
  const maxWidth = fromLeft ? x + width : Math.max(1, viewport.width) - x
  const maxHeight = fromTop ? y + height : Math.max(1, viewport.height) - y
  const nextWidth = Math.min(maxWidth, Math.max(minWidth, width + (fromLeft ? -dx : dx)))
  const nextHeight = Math.min(maxHeight, Math.max(minHeight, height + (fromTop ? -dy : dy)))
  return {
    x: fromLeft ? x + width - nextWidth : x,
    y: fromTop ? y + height - nextHeight : y,
    width: nextWidth,
    height: nextHeight,
  }
}
