import { useState } from 'react'
import { assertCoreReady } from '../../../../lib/core-client'
import { useActiveDownloads } from 'auto-oai-src/platform/browser/useActiveDownloads'
import { readBrowserSystemMetrics, readSystemDetails } from 'auto-oai-src/platform/system/systemMetrics'
import { useVisibilityPolling } from 'auto-oai-src/shared/hooks/useVisibilityPolling'

import { DownloadTasks } from './DownloadTasks'
import { GaugeSvg } from './GaugeSvg'
import { compactCpuModel, formatBytes, formatCompactUptime, healthScore, healthStatus } from './utils'

const platformNames = { win: 'Windows', mac: 'macOS', linux: 'Linux', cros: 'ChromeOS', android: 'Android', openbsd: 'OpenBSD', fuchsia: 'Fuchsia' }
const coreCheckIntervalMs = 60_000

type CoreStatus = { state: 'checking' | 'ready' | 'unavailable'; description: string; version?: string }

export function RightPanel() {
  const [isOpen, setIsOpen] = useState(() => !matchMedia('(max-width: 600px)').matches)
  const [system, setSystem] = useState<Awaited<ReturnType<typeof readBrowserSystemMetrics>>>()
  const [details, setDetails] = useState<Awaited<ReturnType<typeof readSystemDetails>>>()
  const [error, setError] = useState('')
  const [core, setCore] = useState<CoreStatus>({ state: 'checking', description: '正在检查核心。' })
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
  }, 30000, isOpen)

  useVisibilityPolling(async signal => {
    let status: CoreStatus
    try {
      if (!globalThis.chrome?.runtime?.getManifest) throw new Error('请在已安装的扩展中检查核心状态。')
      const identity = await assertCoreReady()
      status = { state: 'ready', description: `Core v${identity.coreVersion} 已就绪。`, version: identity.coreVersion }
    } catch (error) {
      status = {
        state: 'unavailable',
        description: error instanceof Error && error.message ? error.message : '无法检查核心状态。',
      }
    }
    if (!signal.aborted) setCore(status)
  }, coreCheckIntervalMs)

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
        aria-description={core.description}
        aria-controls="runtime-status-panel" aria-expanded={isOpen} onClick={() => setIsOpen(open => !open)}>
        <span className="rp-core-indicator" data-state={core.state} title={isOpen ? core.description : undefined} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <rect x="5" y="5" width="14" height="14" rx="3" />
            <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
            <path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3" />
          </svg>
          核心
          <span className="rp-core-version">{core.version ? `v${core.version}` : 'v—'}</span>
        </span>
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
          <section className="rp-card" aria-labelledby="system-status-title">
            <div className="rp-system">
              <div className="rp-runtime">
                <h2 id="system-status-title" className="rp-card-title">运行状态</h2>
                <strong className="rp-system-name">WebVPS</strong>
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
            <div className="rp-system-details">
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
