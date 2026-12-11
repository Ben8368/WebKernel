import { create } from 'zustand'

import type { AppId } from 'auto-oai-src/shell/apps/appRegistry'
import { DEFAULT_WINDOW_PRESET } from 'auto-oai-src/shell/windows/appPresentation'
import type { WindowBounds } from 'auto-oai-src/shell/windows/windowGeometry'

export interface DesktopWindowState {
  id: string
  appType: AppId
  width: number
  height: number
  x: number
  y: number
  isMinimized: boolean
  isMaximized: boolean
  zIndex: number
}

interface WindowStore {
  windows: DesktopWindowState[]
  maxZ: number
  openWindow: (appType: AppId) => void
  closeWindow: (id: string) => void
  minimizeWindow: (id: string) => void
  maximizeWindow: (id: string) => void
  focusWindow: (id: string) => void
  dragWindow: (id: string, x: number, y: number) => void
  resizeWindow: (id: string, bounds: WindowBounds) => void
}

let counter = 0

export const useWindowStore = create<WindowStore>()((set, get) => ({
  windows: [],
  maxZ: 100,

  openWindow: (appType) => {
    const existing = get().windows.find(window => window.appType === appType)
    if (existing) {
      if (existing.isMinimized) {
        set((s) => ({ windows: s.windows.map((w) => w.id === existing.id ? { ...w, isMinimized: false } : w) }))
      }
      get().focusWindow(existing.id)
      return
    }
    const count = get().windows.length
    const id = `w-${++counter}`
    const newZ = get().maxZ + 1
    const offset = (count % 5) * 30
    const preset = DEFAULT_WINDOW_PRESET
    set((s) => ({
      windows: [...s.windows, {
        id,
        appType,
        width: preset.width,
        height: preset.height,
        x: preset.x + offset,
        y: preset.y + offset,
        isMinimized: false,
        isMaximized: false,
        zIndex: newZ,
      }],
      maxZ: newZ,
    }))
  },

  closeWindow: (id) => set((s) => ({ windows: s.windows.filter((w) => w.id !== id) })),

  minimizeWindow: (id) => set((s) => ({
    windows: s.windows.map((w) => w.id === id ? { ...w, isMinimized: true } : w),
  })),

  maximizeWindow: (id) => set((s) => ({
    windows: s.windows.map((w) => w.id === id ? { ...w, isMaximized: !w.isMaximized } : w),
  })),

  focusWindow: (id) => set((s) => {
    const target = s.windows.find((w) => w.id === id)
    if (!target || target.zIndex === s.maxZ) return s
    const nz = s.maxZ + 1
    return { windows: s.windows.map((w) => w.id === id ? { ...w, zIndex: nz } : w), maxZ: nz }
  }),

  dragWindow: (id, x, y) => set((s) => ({
    windows: s.windows.map((w) => w.id === id && !w.isMaximized ? { ...w, x, y } : w),
  })),

  resizeWindow: (id, bounds) => set((s) => ({
    windows: s.windows.map((w) => w.id === id && !w.isMaximized ? { ...w, ...bounds } : w),
  })),

}))
