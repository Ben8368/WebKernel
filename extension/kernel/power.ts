export type Policy = 'eco' | 'balanced' | 'performance';
export const bootId = crypto.randomUUID();
const startedAt = Date.now();
const leases = new Map<string, { task: string; expiresAt: number }>();
const scheduled = new Set<string>();
let timer: ReturnType<typeof setInterval> | undefined;
let policy: Policy = 'balanced';

function sweep() {
  for (const [id, lease] of leases) if (lease.expiresAt <= Date.now()) leases.delete(id);
  const running = policy === 'performance' && leases.size > 0;
  if (running && !timer) timer = setInterval(() => {
    sweep();
    if (timer) void chrome.runtime.getPlatformInfo().catch(() => {});
  }, 25_000);
  if (!running && timer) { clearInterval(timer); timer = undefined; }
}

export function acquireLease(task: string, ttl: number) {
  sweep();
  if (!task || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > 240_000 || leases.size >= 32) throw new Error('无效的任务租约。');
  const id = crypto.randomUUID();
  leases.set(id, { task, expiresAt: Date.now() + ttl });
  sweep();
  return () => { leases.delete(id); sweep(); };
}

export async function withLease<T>(task: string, work: () => Promise<T>) {
  const release = acquireLease(task, 240_000);
  try { return await work(); } finally { release(); }
}

export function powerStatus() {
  sweep();
  return { bootId, startedAt, policy, leases: leases.size, watchdogs: scheduled.size };
}

export async function setPolicy(value: unknown) {
  if (value !== 'eco' && value !== 'balanced' && value !== 'performance') throw new Error('未知调度策略。');
  await chrome.storage.local.set({ kernelPower: value });
  policy = value;
  sweep();
  for (const name of scheduled) await scheduleWatchdog(name, true);
  return powerStatus();
}

let restoring: Promise<void>;
export function restorePolicy() {
  return restoring ??= chrome.storage.local.get('kernelPower').then(({ kernelPower }) => {
    if (kernelPower === 'eco' || kernelPower === 'performance') policy = kernelPower;
    sweep();
  });
}

export async function scheduleWatchdog(name: string, active: boolean) {
  await restorePolicy();
  if (!active) {
    await chrome.alarms.clear(name);
    scheduled.delete(name);
    return;
  }
  const periodInMinutes = policy === 'eco' ? 2 : 0.5;
  if ((await chrome.alarms.get(name))?.periodInMinutes !== periodInMinutes) {
    await chrome.alarms.create(name, { periodInMinutes });
  }
  scheduled.add(name);
}
