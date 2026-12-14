import { registerWatchdog, scheduleWatchdog, withLease } from './power';
export type TaskStore<State> = { load(): Promise<State>; save(state: State): Promise<void> };

export function createTaskRuntime<State>(
  store: TaskStore<State>,
  process: (signal: AbortSignal, progress: () => void) => Promise<void>,
  onError: (error: unknown) => void,
) {
  let lane = Promise.resolve<unknown>(undefined);
  let worker: { abort: AbortController; done: Promise<void> } | undefined;

  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = lane.then(operation);
    lane = result.catch(() => {});
    return result;
  }

  function update<T>(operation: (state: State) => T | Promise<T>): Promise<T> {
    return serialize(async () => {
      const state = await store.load();
      const value = await operation(state);
      await store.save(state);
      return value;
    });
  }

  function kick() {
    if (worker) return worker.done;
    const abort = new AbortController();
    const done = Promise.resolve().then(() => withLease('task', progress => process(abort.signal, progress))).catch(error => {
      if (!abort.signal.aborted) onError(error);
    }).finally(() => { worker = undefined; });
    worker = { abort, done };
    return done;
  }

  return {
    serialize, update, kick,
    pause: (reason: Error) => worker?.abort.abort(reason),
    resume: () => { if (worker) void worker.done.then(kick); else void kick(); },
  };
}

export function registerTaskWakeup(name: string, create: (schedule: (active: boolean) => Promise<void>) => () => Promise<void>) {
  registerWatchdog(name);
  const kick = create(active => scheduleWatchdog(name, active));
  let recovering: Promise<void> | undefined;
  function recover() {
    recovering ??= kick().catch(error => console.warn('恢复后台任务失败', error))
      .finally(() => { recovering = undefined; });
  }
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === name) recover(); });
  chrome.runtime.onStartup.addListener(recover);
  chrome.runtime.onInstalled.addListener(recover);
  recover();
}
