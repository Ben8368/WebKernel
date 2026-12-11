import { browserSystem } from '../../../../hal/browser'

type CpuCounters = { total: number; idle: number }
let previousCpu: CpuCounters | undefined

function cpuLoad(info?: chrome.system.cpu.CpuInfo) {
  if (!info?.processors.length) {
    previousCpu = undefined
    return undefined
  }
  const current = info.processors.reduce((sum, { usage }) => ({
    total: sum.total + usage.total, idle: sum.idle + usage.idle,
  }), { total: 0, idle: 0 })
  const previous = previousCpu
  previousCpu = current
  if (!previous) return undefined
  const total = current.total - previous.total
  const idle = current.idle - previous.idle
  if (total <= 0 || idle < 0 || idle > total) return undefined
  return (1 - idle / total) * 100
}

async function readGpuModel() {
  try {
    const adapter = await navigator.gpu?.requestAdapter()
    return adapter?.info.description || adapter?.info.vendor || undefined
  } catch {
    return undefined
  }
}

export async function readSystemDetails() {
  const [platform, gpuModel] = await Promise.all([
    chrome.runtime.getPlatformInfo().catch(() => undefined),
    readGpuModel(),
  ])

  return {
    platform: platform?.os,
    gpuModel,
    display: `${screen.width} × ${screen.height} CSS 像素`,
  }
}

export async function readBrowserSystemMetrics(signal: AbortSignal) {
  const [cpu, memory] = await Promise.all([
    browserSystem.readCpu().catch(() => undefined),
    browserSystem.readMemory().catch(() => undefined),
  ])
  signal.throwIfAborted()

  const memoryUsed = memory && memory.capacity - memory.availableCapacity
  const memoryPercent = memory && memoryUsed !== undefined && memory.capacity > 0
    ? memoryUsed / memory.capacity * 100
    : undefined

  return {
    cpuPercent: cpuLoad(cpu),
    cpuModel: cpu?.modelName,
    cpuTemperature: cpu?.temperatures.length ? Math.max(...cpu.temperatures) : undefined,
    memoryUsed,
    memoryTotal: memory?.capacity,
    memoryPercent,
    uptimeSeconds: Math.floor(performance.now() / 1000),
    sampledAt: new Date(),
  }
}
