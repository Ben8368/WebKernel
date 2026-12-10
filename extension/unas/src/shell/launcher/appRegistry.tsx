import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { WorkbenchAppId } from '#contracts'

import { APP_ICON_PATHS } from 'unas-src/shared/icons'

// Declarative only: lazy chunks, no runtime side effects. Workspace connection is owned by WorkspaceAppContent.
const DownloaderApp = lazy(() => import('unas-src/features/downloader/DownloaderApp').then((module) => ({ default: module.DownloaderApp })))
const FileManagerApp = lazy(() => import('unas-src/features/file-manager/FileManagerApp').then((module) => ({ default: module.FileManagerApp })))
const FileWorkspaceModeControl = lazy(() => import('unas-src/features/file-manager/FileWorkspaceModeControl').then(module => ({ default: module.FileWorkspaceModeControl })))

export type RegisteredApp = {
  id: WorkbenchAppId
  title: string
  label: string
  icon: string
  component: ComponentType | LazyExoticComponent<ComponentType>
  headerStatus?: ComponentType | LazyExoticComponent<ComponentType>
  status: 'stable' | 'beta' | 'hidden'
}

export const appRegistry: RegisteredApp[] = [
  { id: 'file-manager', label: '文件管理', title: '文件管理', icon: APP_ICON_PATHS.fileManager, component: FileManagerApp, headerStatus: FileWorkspaceModeControl, status: 'stable' },
  { id: 'fetcher', label: '下载', title: '下载', icon: APP_ICON_PATHS.fetcher, component: DownloaderApp, status: 'stable' },
]

const appRegistryById = new Map(appRegistry.map((app) => [app.id, app]))

export function getRegisteredApp(appId: string): RegisteredApp | undefined {
  return appRegistryById.get(appId as WorkbenchAppId)
}

export function getAppMetadata(appId: string): Pick<RegisteredApp, 'id' | 'title' | 'label' | 'icon'> | undefined {
  const app = getRegisteredApp(appId)
  if (!app) return undefined
  return {
    id: app.id,
    title: app.title,
    label: app.label,
    icon: app.icon,
  }
}

export function getLauncherApps(): RegisteredApp[] {
  return appRegistry.filter((app) => app.status === 'stable' || app.status === 'beta')
}
