const directDownloadExtensions = new Set([
  '3gp', 'aac', 'avi', 'flac', 'flv', 'gif', 'jpeg', 'jpg', 'm4a', 'm4v', 'mkv', 'mov', 'mp3', 'mp4',
  '7z', 'apk', 'bin', 'csv', 'deb', 'dmg', 'doc', 'docx', 'exe', 'gz', 'iso', 'msi', 'mpeg', 'mpg',
  'oga', 'ogg', 'ogv', 'opus', 'pdf', 'pkg', 'rar', 'rpm', 'tar', 'ts', 'txt', 'wav', 'webm', 'webp',
  'wmv', 'xls', 'xlsx', 'zip',
])

export function isDirectDownloadUrl(value: string): boolean {
  if (value.length > 4096) return false
  try {
    const url = new URL(value.trim())
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password) return false
    const extension = url.pathname.toLowerCase().split('.').pop() || ''
    return directDownloadExtensions.has(extension)
  } catch {
    return false
  }
}

export function startBrowserDownload(url: string) {
  if (!isDirectDownloadUrl(url)) throw new Error('请输入支持的文件直链。')
  return chrome.downloads.download({ url: url.trim(), conflictAction: 'uniquify', saveAs: false })
}

export async function listActiveDownloads() {
  const downloads = await chrome.downloads.search({ state: 'in_progress', orderBy: ['-startTime'], limit: 0 })
  return downloads.filter(item => item.byExtensionId === chrome.runtime.id)
}

export async function cancelBrowserDownload(id: number) {
  const [item] = await chrome.downloads.search({ id })
  if (!item || item.byExtensionId !== chrome.runtime.id) throw new Error('只能取消由 AutoOAI 发起的下载。')
  if (item.state === 'in_progress') await chrome.downloads.cancel(id)
}

export function downloadName(item: chrome.downloads.DownloadItem) {
  return item.filename.split(/[\\/]/).filter(Boolean).at(-1) || `下载 ${item.id}`
}

export function downloadProgress(item: chrome.downloads.DownloadItem) {
  if (item.totalBytes <= 0) return undefined
  return Math.max(0, Math.min(100, Math.round(item.bytesReceived / item.totalBytes * 100)))
}
