import { instanceSnapshot } from './instances';

export type Policy = 'eco' | 'balanced' | 'performance';
export const bootId = crypto.randomUUID();
const startedAt = Date.now();
const leases = new Map<string, { task: string; expiresAt: number }>();
const scheduled = new Set<string>();
const registered = new Set<string>();
const leaseWindow = 240_000;
const maxContinuous = 30 * 60_000;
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
  if (!task || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > leaseWindow || leases.size >= 32) throw new Error('无效的任务租约。');
  const id = crypto.randomUUID();
  const start = Date.now();
  const lease = { task, expiresAt: start + ttl };
  leases.set(id, lease);
  sweep();
  const release = () => { leases.delete(id); sweep(); };
  return Object.assign(release, { progress() {
    sweep();
    if (leases.has(id)) lease.expiresAt = Math.min(Date.now() + ttl, start + maxContinuous);
  } });
}

export async function withLease<T>(task: string, work: (progress: () => void) => Promise<T>) {
  const release = acquireLease(task, leaseWindow);
  try { return await work(release.progress); } finally { release(); }
}

export function powerStatus() {
  sweep();
  return { bootId, startedAt, policy, leases: leases.size, watchdogs: scheduled.size, instances: instanceSnapshot() };
}

let lane = Promise.resolve();
function serialize<T>(operation: () => Promise<T>) {
  const result = lane.then(operation);
  lane = result.then(() => {}, () => {});
  return result;
}

export function registerWatchdog(name: string) {
  if (!name || registered.has(name)) throw new Error('任务闹钟名称无效或重复。');
  registered.add(name);
}

export function setPolicy(value: unknown) {
  return serialize(async () => {
    await restorePolicy();
    if (value !== 'eco' && value !== 'balanced' && value !== 'performance') throw new Error('未知调度策略。');
    await chrome.storage.local.set({ kernelPower: value });
    policy = value;
    sweep();
    for (const name of scheduled) await ensureAlarm(name);
    return powerStatus();
  });
}

async function restore() {
  const [{ kernelPower }, alarms] = await Promise.all([
    chrome.storage.local.get('kernelPower'), chrome.alarms.getAll(),
  ]);
  if (kernelPower === 'eco' || kernelPower === 'performance') policy = kernelPower;
  // 只接管本次启动已注册的任务；任务读取持久化状态后再决定补建或清除。
  for (const { name } of alarms) if (registered.has(name)) scheduled.add(name);
  sweep();
}

let restoring: Promise<void> | undefined;
export function restorePolicy() {
  return restoring ??= restore().catch(error => { restoring = undefined; throw error; });
}

export function scheduleWatchdog(name: string, active: boolean) {
  return serialize(async () => {
    await restorePolicy();
    if (active) return ensureAlarm(name);
    await chrome.alarms.clear(name);
    scheduled.delete(name);
  });
}

async function ensureAlarm(name: string) {
  const periodInMinutes = policy === 'eco' ? 2 : 0.5;
  if ((await chrome.alarms.get(name))?.periodInMinutes !== periodInMinutes) {
    await chrome.alarms.create(name, { periodInMinutes });
  }
  scheduled.add(name);
}
