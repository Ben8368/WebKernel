export type TaskStore<State> = { load(): Promise<State>; save(state: State): Promise<void> };

export function createTaskRuntime<State>(
  store: TaskStore<State>,
  process: (signal: AbortSignal) => Promise<void>,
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
    const done = Promise.resolve().then(() => process(abort.signal)).catch(error => {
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
  const kick = create(async active => {
    if (!active) await chrome.alarms.clear(name);
    else if (!await chrome.alarms.get(name)) await chrome.alarms.create(name, { periodInMinutes: 0.5 });
  });
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === name) void kick(); });
  chrome.runtime.onStartup.addListener(() => { void kick(); });
  chrome.runtime.onInstalled.addListener(() => { void kick(); });
  void kick();
}
