import type { LocationHost } from 'webos-apps/location-check/App'
import { browserPermissions } from '../../../../hal/browser'
import { subscribeWorkspaceEvents } from '../../../../kernel/workspace-ipc'
import type { Command, QueueView } from '../../../../location-check/state'
import { siteOrigins, visionOrigin } from '../../../../location-check/state'
import { exportCSV, parseCSV, placesFromRows, readUtf8File } from '../../../../lib/workflow-data'
import { readXlsx } from '../../../../lib/xlsx'

async function command(command: Command): Promise<QueueView> {
  const response = await chrome.runtime.sendMessage({ type: 'location-check', command })
  if (!response?.queue) throw new Error(response?.error ?? '地点核验后台暂不可用。')
  return response.queue
}

async function requestOrigins(origins: string[]) {
  if (!await browserPermissions.requestOrigins(origins)) throw new Error('需要授权访问核验网站。')
}

export const locationHost: LocationHost = {
  read: () => command({ type: 'read' }),
  subscribe: changed => subscribeWorkspaceEvents('location-check', changed),
  async add(text, file) {
    const places = text.split(/\r?\n/)
    if (file) {
      const suffix = file.name.split('.').pop()?.toLowerCase()
      if (suffix === 'xlsx') places.push(...placesFromRows(await readXlsx(file)))
      else if (suffix === 'csv') places.push(...placesFromRows(parseCSV(await readUtf8File(file))))
      else if (suffix === 'txt') places.push(...(await readUtf8File(file)).split(/\r?\n/))
      else throw new Error('请选择 Excel、CSV 或 TXT 文件。')
    }
    await command({ type: 'add', places })
  },
  async start() {
    await requestOrigins(siteOrigins)
    await command({ type: 'start', consent: true })
  },
  async pause() { await command({ type: 'pause' }) },
  async retry() { await command({ type: 'retry' }) },
  async recover(id) {
    await requestOrigins([visionOrigin])
    await command({ type: 'recover', id })
  },
  async exportResults() {
    const { jobs } = await command({ type: 'read' })
    const url = URL.createObjectURL(new Blob([exportCSV(jobs)], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = '地点核验.csv'
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  },
}
