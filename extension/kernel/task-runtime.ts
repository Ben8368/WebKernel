import { registerWatchdog, scheduleWatchdog, withLease } from './power';
import { tasks } from './instances';
export type TaskStore<State> = { load(): Promise<State>; save(state: State): Promise<void> };

export function createTaskRuntime<State>(
  store: TaskStore<State>,
  process: (signal: AbortSignal, progress: () => void) => Promise<void>,
  onError: (error: unknown) => void,
  appId: string = crypto.randomUUID(),
) {
  let lane = Promise.resolve<unknown>(undefined);
  let worker: { instance: ReturnType<typeof tasks.start>; done: Promise<void> } | undefined;
  let resumePending = false;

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
    const instance = tasks.start(appId);
    const done = Promise.resolve().then(() => {
      instance.signal.throwIfAborted();
      return withLease('task', progress => process(instance.signal, progress));
    }).catch(error => {
      if (!instance.signal.aborted) {
        instance.finish('failed');
        onError(error);
      }
    }).finally(() => {
      instance.finish('completed');
      worker = undefined;
      if (resumePending) {
        resumePending = false;
        void kick();
      }
    });
    worker = { instance, done };
    return done;
  }

  return {
    serialize, update, kick,
    pause(reason: Error) { resumePending = false; worker?.instance.stop(reason); },
    resume() { if (worker) resumePending = true; else void kick(); },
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
