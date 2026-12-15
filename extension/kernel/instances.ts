type Terminal = 'completed' | 'failed' | 'stopped';
type State = 'running' | 'suspended' | Terminal;

// 挂起只在调用方声明的安全检查点生效。普通沙箱禁止自动重放。
class Instance {
  readonly instanceId = crypto.randomUUID();
  private controller = new AbortController();
  readonly signal = this.controller.signal;
  private resources: (() => void)[] = [];
  private wake?: () => void;
  private phase: State = 'running';
  get state() { return this.phase; }

  constructor(readonly suspendable: boolean, private remove: () => void) {}

  defer(cleanup: () => void) {
    if (this.active()) this.resources.push(cleanup);
    else cleanup();
  }

  private active() { return this.phase === 'running' || this.phase === 'suspended'; }

  suspend() {
    if (!this.suspendable || this.phase !== 'running') return false;
    this.phase = 'suspended';
    return true;
  }

  resume() {
    if (this.phase !== 'suspended') return false;
    this.phase = 'running';
    this.wake?.();
    return true;
  }

  async checkpoint() {
    while (this.phase === 'suspended') {
      if (this.wake) throw new Error('同一实例不能并行等待检查点。');
      await new Promise<void>(resolve => { this.wake = resolve; });
      this.wake = undefined;
    }
    this.signal.throwIfAborted();
    if (!this.active()) throw new Error('应用实例已经结束。');
  }

  stop(cause?: Error) { this.finish('stopped', cause); }
  finish(reason: Terminal, cause?: Error) {
    if (!this.active()) return;
    this.phase = reason;
    if (reason === 'stopped') this.controller.abort(cause);
    this.wake?.();
    for (const dispose of this.resources.reverse()) {
      try { dispose(); } catch { /* 继续释放其余资源。 */ }
    }
    this.resources.length = 0;
    this.remove();
  }
}

export class InstanceManager {
  private instances = new Map<string, Instance>();
  get(id: string) { return this.instances.get(id); }
  has(id: string) { return this.instances.has(id); }
  active() { return this.instances.entries(); }
  snapshot() {
    return Array.from(this.instances, ([appId, instance]) => ({
      appId, instanceId: instance.instanceId, state: instance.state,
    }));
  }
  stopAll() { for (const instance of this.instances.values()) instance.stop(); }

  start(id: string, parent?: AbortSignal, suspendable = false) {
    parent?.throwIfAborted();
    if (this.has(id)) throw new Error('应用实例已在运行。');
    const instance = new Instance(suspendable, () => this.instances.delete(id));
    this.instances.set(id, instance);
    if (parent) {
      const stop = () => instance.stop();
      parent.addEventListener('abort', stop, { once: true });
      instance.defer(() => parent.removeEventListener('abort', stop));
    }
    return instance;
  }
}

export const windows = new InstanceManager();
export const sandboxes = new InstanceManager();
export const tasks = new InstanceManager();

export function instanceSnapshot() {
  return [
    ...windows.snapshot().map(row => ({ ...row, kind: 'window' as const })),
    ...sandboxes.snapshot().map(row => ({ ...row, kind: 'sandbox' as const })),
    ...tasks.snapshot().map(row => ({ ...row, kind: 'task' as const })),
  ];
}
