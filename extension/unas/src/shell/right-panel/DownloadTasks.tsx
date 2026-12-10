import { useState } from 'react'
import { cancelBrowserDownload, downloadName, downloadProgress } from 'unas-src/platform/browser/browserDownloads'
import { useActiveDownloads } from 'unas-src/platform/browser/useActiveDownloads'

export function DownloadTasks({ visible }: { visible: boolean }) {
  const { items, error } = useActiveDownloads(visible)
  const [actionError, setActionError] = useState('')

  return (
    <div className="rp-card">
      <div className="rp-card-head">
        <div className="rp-card-title">任务中心</div>
        {items && <div className="rp-card-meta">{items.length} 个下载任务</div>}
      </div>
      {error ? <div className="rp-error" role="alert">{error}</div>
        : !items ? <div className="rp-empty">正在读取任务…</div>
          : items.length === 0 ? <div className="rp-empty">当前没有任务</div>
            : items.map(item => {
              const progress = downloadProgress(item)
              return (
                <div key={item.id} className="rp-task-item">
                  <div className="rp-task-head">
                    <div className="rp-task-main">
                      <span className="rp-task-name" title={downloadName(item)}>{downloadName(item)}</span>
                      <span className={`rp-task-status rp-task-status--${item.paused ? 'paused' : 'running'}`}>
                        {item.paused ? '已暂停' : '下载中'}
                      </span>
                    </div>
                    <button type="button" className="rp-task-btn rp-task-btn--stop" onClick={() => {
                      setActionError('')
                      void cancelBrowserDownload(item.id).catch(() => setActionError('无法取消此下载。'))
                    }}>取消</button>
                  </div>
                  <div className="rp-task-progress-row">
                    {progress !== undefined && <div className="rp-progress-bar">
                      <div className="rp-progress-bar-fill" style={{ width: `${progress}%` }} />
                    </div>}
                    <span className="rp-progress-sizes">{progress === undefined ? '大小未知' : `${progress}%`}</span>
                  </div>
                </div>
              )
            })}
      {actionError && <div className="rp-error" role="alert">{actionError}</div>}
    </div>
  )
}
