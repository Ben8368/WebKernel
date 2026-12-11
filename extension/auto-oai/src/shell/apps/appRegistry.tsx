import { lazy } from 'react'
import { locationHost } from 'auto-oai-src/features/location-check/host'

const LocationApp = lazy(() => import('webos-apps/location-check/App'))

export const appRegistry = [
  {
    id: 'app-center',
    title: '应用中心',
    icon: '/static/app/icons/default/store.png',
    component: lazy(() => import('auto-oai-src/features/app-center/AppCenter')),
  },
  {
    id: 'location-check',
    title: 'AutoOAI',
    icon: '/static/app/icons/installed/location-check.png',
    component: () => <LocationApp host={locationHost} />,
  },
  {
    id: 'workspace-settings',
    title: '文件管理',
    icon: '/static/app/icons/installed/workspace-settings.png',
    component: lazy(() => import('webos-apps/workspace-settings/App')),
  },
  {
    id: 'fetcher',
    title: '下载',
    icon: '/static/app/icons/installed/fetcher.png',
    component: lazy(() => import('webos-apps/fetcher/App')),
  },
] as const

export type AppId = (typeof appRegistry)[number]['id']

export function getRegisteredApp(id: AppId) {
  return appRegistry.find(app => app.id === id)!
}

export function getDesktopApp(id: string) {
  return appRegistry.find(app => app.id !== 'app-center' && app.id === id)
}
