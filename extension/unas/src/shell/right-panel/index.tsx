import { useState } from 'react'
import { useActiveDownloads } from 'unas-src/platform/browser/useActiveDownloads'
import { readBrowserSystemMetrics, readSystemDetails } from 'unas-src/platform/system/systemMetrics'
import { useVisibilityPolling } from 'unas-src/shared/hooks/useVisibilityPolling'

import { DownloadTasks } from './DownloadTasks'
import { GaugeSvg } from './GaugeSvg'
import { compactCpuModel, formatBytes, formatCompactUptime, healthScore, healthStatus } from './utils'

const platformNames = { win: 'Windows', mac: 'macOS', linux: 'Linux', cros: 'ChromeOS', android: 'Android', openbsd: 'OpenBSD', fuchsia: 'Fuchsia' }

export function RightPanel() {
  const [isOpen, setIsOpen] = useState(() => !matchMedia('(max-width: 600px)').matches)
  const [showDetails, setShowDetails] = useState(false)
  const [system, setSystem] = useState<Awaited<ReturnType<typeof readBrowserSystemMetrics>>>()
  const [details, setDetails] = useState<Awaited<ReturnType<typeof readSystemDetails>>>()
  const [error, setError] = useState('')
  const sampleInterval = isOpen ? 1000 : 5000
  const downloads = useActiveDownloads(sampleInterval)

  useVisibilityPolling(async signal => {
    try {
      const result = await readBrowserSystemMetrics(signal)
      if (!signal.aborted) {
        setSystem(result)
        setError('')
      }
    } catch {
      if (!signal.aborted) setError('无法读取系统指标。')
    }
  }, sampleInterval)

  useVisibilityPolling(async signal => {
    const result = await readSystemDetails()
    if (!signal.aborted) setDetails(result)
  }, 30000, isOpen && showDetails)

  const memoryDetail = system?.memoryTotal
    ? `${formatBytes(system.memoryUsed)} / ${formatBytes(system.memoryTotal)}`
    : '不可用'
  const health = healthScore(system?.cpuPercent, system?.memoryPercent)
  const uptime = system ? formatCompactUptime(system.uptimeSeconds) : '等待采样'
  const paused = downloads.items?.filter(item => item.paused).length
  const running = downloads.items && downloads.items.length - (paused ?? 0)
  const uptimeMinutes = system && Math.floor(system.uptimeSeconds / 60)
  const shortUptime = !error && uptimeMinutes !== undefined ? `${uptimeMinutes} 分` : '—'

  return (
    <aside className="mt-right-panel" aria-label="运行状态" data-collapsed={!isOpen || undefined}>
      <button type="button" className="rp-panel-toggle" aria-label={isOpen ? '收起状态面板' : '展开状态面板'}
        aria-controls="runtime-status-panel" aria-expanded={isOpen} onClick={() => setIsOpen(open => !open)}>
        <svg className="rp-expanded-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 5h18M3 10h16M3 15h8" />
            <circle cx="17" cy="16" r="3" />
        </svg>
        <span className="rp-compact-metrics" role="group" aria-label="系统和任务指标" aria-hidden={isOpen}>
            <span className="rp-compact-group rp-compact-tasks">
              <span>下载中</span><strong>{running ?? '—'}</strong>
              <span>已暂停</span><strong>{paused ?? '—'}</strong>
            </span>
            <span className="rp-compact-group">
              <span>运行</span><strong title={uptime}>{shortUptime}</strong>
              <span>资源</span><strong title={healthStatus(health)}>{error ? '—' : (health ?? '—')}</strong>
            </span>
            <span className="rp-compact-group">
              <span>CPU</span><strong>{formatPercent(error ? undefined : system?.cpuPercent)}</strong>
              <span title="内存">RAM</span><strong>{formatPercent(error ? undefined : system?.memoryPercent)}</strong>
            </span>
        </span>
        <svg className="rp-panel-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m7 11 5-5 5 5M7 17l5-5 5 5" />
        </svg>
      </button>

      <div id="runtime-status-panel" className="rp-panel-reveal" inert={!isOpen}>
        <div className="rp-panel-content">
        <section className="rp-card" aria-label="系统状态">
          <div className="rp-system">
            <div className="rp-runtime">
              <button type="button" className="rp-details-toggle" aria-expanded={showDetails} aria-controls="system-details-content"
                title="系统详情" onClick={() => setShowDetails(open => !open)}>
                <span className="rp-card-title">运行状态</span>
                <span className="rp-card-chevron" aria-hidden="true">⌄</span>
              </button>
              <strong className="rp-system-name">AutoOAI</strong>
              <div className="rp-uptime"><span>本次运行</span><strong>{uptime}</strong></div>
            </div>
            <div className="rp-gauges">
              <GaugeSvg value={system?.cpuPercent} label="CPU" />
              <GaugeSvg value={system?.memoryPercent} label="内存" title={memoryDetail}
                display={system?.memoryUsed === undefined ? undefined : formatBytes(system.memoryUsed)} />
              <GaugeSvg value={health} label="资源状态" title={healthStatus(health)}
                display={health === undefined ? undefined : String(health)} />
            </div>
          </div>
          {error && <div className="rp-error" role="alert">{error}</div>}
          <div id="system-details-content" className="rp-system-details" hidden={!showDetails}>
            <Detail label="系统" value={details?.platform ? platformNames[details.platform] : undefined} />
            <Detail label="CPU" value={compactCpuModel(system?.cpuModel)} />
            <Detail label="内存" value={memoryDetail} />
            {system?.cpuTemperature !== undefined && <Detail label="CPU 温度" value={`${system.cpuTemperature.toFixed(1)} °C`} />}
            <Detail label="GPU" value={details?.gpuModel} />
            <Detail label="当前屏幕" value={details?.display} />
          </div>
        </section>

          <DownloadTasks {...downloads} />
        </div>
      </div>
    </aside>
  )
}

function formatPercent(value: number | undefined) {
  return value === undefined ? '—' : `${Math.round(value)}%`
}

function Detail({ label, value }: { label: string; value?: string }) {
  return <div className="rp-system-detail-row"><span>{label}</span><strong title={value}>{value || '不可用'}</strong></div>
}
