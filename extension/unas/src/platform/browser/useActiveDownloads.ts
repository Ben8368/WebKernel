import { useState } from 'react'
import { useVisibilityPolling } from 'unas-src/shared/hooks/useVisibilityPolling'
import { listActiveDownloads } from './browserDownloads'

export function useActiveDownloads(enabled = true) {
  const [snapshot, setSnapshot] = useState<{ items?: chrome.downloads.DownloadItem[]; error?: string }>({})
  useVisibilityPolling(async signal => {
    try {
      const items = await listActiveDownloads()
      if (!signal.aborted) setSnapshot({ items })
    } catch {
      if (!signal.aborted) setSnapshot({ error: '无法读取 Chrome 下载状态。' })
    }
  }, 1000, enabled)
  return snapshot
}
