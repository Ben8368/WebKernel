import { useRef, useState, type FormEvent } from 'react'
import {
  cancelBrowserDownload, downloadName, downloadProgress, isDirectDownloadUrl, startBrowserDownload,
} from 'unas-src/platform/browser/browserDownloads'
import { useActiveDownloads } from 'unas-src/platform/browser/useActiveDownloads'

export default function DownloaderApp() {
  const { items, error } = useActiveDownloads()
  const [urls, setUrls] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const submitting = useRef(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const batch = [...new Set(urls.split('\n').map(url => url.trim()).filter(Boolean))]
    if (!batch.length || submitting.current) return
    setNotice('')
    setActionError('')
    if (batch.some(url => !isDirectDownloadUrl(url))) {
      setActionError('请输入 HTTPS 文件直链。仅本机链接支持 HTTP。')
      return
    }
    submitting.current = true
    setBusy(true)
    const failed: string[] = []
    try {
      for (const url of batch) {
        try { await startBrowserDownload(url) }
        catch { failed.push(url) }
      }
      setUrls(failed.join('\n'))
      if (batch.length > failed.length) setNotice(`已提交 ${batch.length - failed.length} 项下载。`)
      if (failed.length) setActionError(`${failed.length} 项下载启动失败，可以重试剩余链接。`)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <main className="business-app">
      <form className="business-card" onSubmit={submit}>
        <label htmlFor="download-urls">文件直链（每行一个）</label>
        <textarea id="download-urls" value={urls} rows={4} disabled={busy} onChange={event => setUrls(event.target.value)} />
        <div className="business-actions">
          <button type="submit" disabled={busy || !urls.trim()}>开始下载</button>
          <button type="button" onClick={() => {
            void chrome.tabs.create({ url: 'chrome://downloads/' }).catch(() => setActionError('无法打开 Chrome 下载记录。'))
          }}>Chrome 下载记录</button>
        </div>
        {notice && <p role="status">{notice}</p>}
      </form>
      {actionError && <p role="alert">{actionError}</p>}
      <section className="business-card" aria-label="当前下载">
        <h2>当前下载</h2>
        {error ? <p role="alert">{error}</p>
          : !items ? <p>正在读取下载状态…</p>
            : items.length === 0 ? <p>当前没有下载</p>
              : items.map(item => {
                const progress = downloadProgress(item)
                return (
                  <div className="download-row" key={item.id}>
                    <span>{downloadName(item)}</span>
                    <span>{item.paused ? '已暂停 · ' : ''}{progress === undefined ? '大小未知' : `${progress}%`}</span>
                    <button type="button" onClick={() => {
                      setActionError('')
                      void cancelBrowserDownload(item.id).catch(() => setActionError('无法取消此下载。'))
                    }}>取消</button>
                  </div>
                )
              })}
      </section>
    </main>
  )
}
