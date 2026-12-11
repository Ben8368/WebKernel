import { lazy } from 'react'

export const appRegistry = [
  {
    id: 'workspace-settings',
    title: '设置工作区',
    icon: '/static/app/icons/default/files.png',
    component: lazy(() => import('auto-oai-src/features/workspace-settings/WorkspaceSettingsApp')),
  },
  {
    id: 'app-center',
    title: '应用中心',
    icon: '/static/app/icons/default/store.png',
    component: lazy(() => import('auto-oai-src/features/app-center/AppCenter')),
  },
  {
    id: 'fetcher',
    title: '下载',
    icon: '/static/app/icons/default/download.png',
    component: lazy(() => import('auto-oai-src/features/downloader/DownloaderApp')),
  },
  {
    id: 'location-check',
    title: '地点核验',
    icon: '/static/app/icons/default/location-check.svg',
    component: lazy(() => import('auto-oai-src/features/location-check/LocationCheckApp')),
  },
] as const

export type AppId = (typeof appRegistry)[number]['id']

export function getRegisteredApp(id: AppId) {
  return appRegistry.find(app => app.id === id)!
}
