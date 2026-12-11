import { sleep } from '../lib/workflow-data';
import type { Artifact } from '../app-catalog/protocol';
import { executePlace, recoverReply, taskServices, type TaskServices } from './executor';
import { emptyJob, interruptedStatus, normalizeSettings, type Command, type Job, type Queue, type Run } from './state';
import { type QueueStore } from './store';

const paused = () => new Error('用户已暂停核验。');

export function createLocationController(store: QueueStore, schedule: (active: boolean) => Promise<void>, services: TaskServices = taskServices) {
  let lane = Promise.resolve<unknown>(undefined);
  let worker: { abort: AbortController; done: Promise<void> } | undefined;
  let unsavedResult: Job | undefined;

  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = lane.then(operation);
    lane = result.catch(() => {});
    return result;
  }

  function update<T>(operation: (queue: Queue) => T | Promise<T>): Promise<T> {
    return serialize(async () => {
      const queue = await store.load();
      const value = await operation(queue);
      await saveQueue(queue);
      return value;
    });
  }

  function saveQueue(queue: Queue) {
    const retained = new Set(queue.jobs.filter(job => job.status === 'running' || job.status === 'uncertain')
      .map(job => job.application?.manifestSha256));
    if (queue.appArtifacts) queue.appArtifacts = queue.appArtifacts.filter(bundle => retained.has(bundle.entry.manifestSha256));
    return store.save(queue);
  }

  async function processRun(signal: AbortSignal) {
    await serialize(async () => { if ((await store.load()).active) await schedule(true); });
    while (!signal.aborted) {
      const queue = await serialize(() => store.load());
      const run = queue.active;
      if (!run) {
        if (queue.jobs.some(job => job.status === 'running')) {
          await update(state => {
            if (state.active) return;
            for (const job of state.jobs.filter(job => job.status === 'running')) {
              Object.assign(job, { status: interruptedStatus(job.phase), error: '上次任务中断，请核对后继续。' });
            }
          });
        }
        await serialize(async () => { if (!(await store.load()).active) await schedule(false); });
        return;
      }
      const remaining = queue.nextAt - Date.now();
      if (remaining > 20_000) return;
      if (remaining > 0) await sleep(remaining);
      signal.throwIfAborted();

      const interrupted = queue.jobs.find(job => job.status === 'running');
      const job = interrupted ?? queue.jobs.find(job => run.recoveryId ? job.id === run.recoveryId && job.status === 'uncertain' : job.status === 'pending');
      if (!job) {
        await update(state => {
          if (state.active?.id === run.id) {
            state.active = null;
            state.nextAt = 0;
          }
        });
        continue;
      }

      // Persisted send intent is ambiguous even if Chrome never received the call.
      if (interrupted && (job.phase !== 'reply' || !(job.replyUntil > Date.now()))) {
        await recordFailure(run, job, new Error('上次任务中断，请核对后继续。'));
        continue;
      }

      async function checkpoint(patch: Partial<Job>, artifact?: Artifact) {
        signal.throwIfAborted();
        if (patch.status === 'done') unsavedResult = { ...job, ...patch };
        await update(state => {
          if (state.active?.id !== run.id) throw paused();
          const item = state.jobs.find(item => item.id === job.id);
          Object.assign(item, patch);
          if (artifact && !state.appArtifacts?.some(bundle => bundle.entry.manifestSha256 === artifact.entry.manifestSha256)) {
            state.appArtifacts = [...(state.appArtifacts ?? []), artifact];
          }
          if (patch.status === 'done') {
            const pending = !run.recoveryId && state.jobs.some(item => item.status === 'pending');
            state.active = pending ? run : null;
            state.nextAt = pending ? Date.now() + state.settings.delay * 1000 : 0;
          }
        });
        Object.assign(job, patch);
        if (patch.status === 'done') unsavedResult = undefined;
      }

      try {
        if (interrupted || run.recoveryId) {
          if (!interrupted) await checkpoint({ status: 'running', phase: 'reply', replyUntil: Date.now() + 60_000, error: '' });
          let workflow;
          if (job.application) {
            const { id, version, manifestSha256 } = job.application;
            const pinned = queue.appArtifacts?.find(bundle => bundle.entry.id === id && bundle.entry.version === version
              && bundle.entry.manifestSha256 === manifestSha256);
            if (!pinned) throw new Error('缺少原任务的签名应用包。');
            workflow = await services.getLocationWorkflow(pinned);
          }
          await recoverReply(job, queue.settings, checkpoint, signal, services, workflow);
        } else {
          await checkpoint({ status: 'running', phase: 'search', token: `LC${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}` });
          const workflow = await services.getLocationWorkflow();
          const { id, version, manifestSha256 } = workflow.artifact.entry;
          await checkpoint({ application: { id, version, manifestSha256 } }, workflow.artifact);
          await executePlace(job, queue.settings, checkpoint, signal, services, workflow);
        }
      } catch (error) {
        await recordFailure(run, job, error);
      }
    }
  }

  function recordFailure(run: Run, job: Job, error: unknown) {
    return update(queue => {
      const item = queue.jobs.find(item => item.id === job.id);
      if (item?.status === 'running') {
        item.status = interruptedStatus(item.phase);
        item.error = error instanceof Error ? error.message : String(error);
      }
      if (queue.active?.id === run.id) {
        queue.active = null;
        queue.nextAt = 0;
      }
    });
  }

  function kick() {
    if (worker) return worker.done;
    const abort = new AbortController();
    const done = processRun(abort.signal).catch(error => {
      if (!abort.signal.aborted) console.warn('地点核验任务暂时无法推进', error);
    }).finally(() => { worker = undefined; });
    worker = { abort, done };
    return done;
  }

  async function command(message: Command): Promise<Queue> {
    return serialize(async () => {
      const queue = await store.load();
      async function readOnly() {
        const result = unsavedResult;
        if (result) {
          const index = queue.jobs.findIndex(job => job.id === result.id && job.token === result.token);
          const original = queue.jobs[index];
          if (original?.status === 'uncertain') {
            queue.jobs[index] = result;
            try { await saveQueue(queue); unsavedResult = undefined; }
            catch { queue.jobs[index] = original; }
          }
          if (unsavedResult && index >= 0) {
            queue.jobs[index] = { ...result, status: 'historical', error: '结果暂存于内存，请导出。' };
          }
        }
        return queue;
      }
      if (message.type === 'read') return readOnly();
      if (message.type === 'pause') {
        queue.active = null;
        queue.nextAt = 0;
        worker?.abort.abort(paused());
        await saveQueue(queue);
        await schedule(false);
        return queue;
      }
      if (queue.active || queue.jobs.some(job => job.status === 'running')) throw new Error('任务正在运行或暂停中，请稍候。');
      switch (message.type) {
        case 'add': {
          if (!Array.isArray(message.places) || message.places.some(place => typeof place !== 'string')) throw new Error('地点列表无效。');
          const existing = new Set(queue.jobs.map(job => job.place));
          const fresh = [...new Set(message.places.map(place => place.trim()).filter(Boolean))].filter(place => !existing.has(place));
          if (fresh.some(place => Array.from(place).length > 300)) throw new Error('地点名称不能超过 300 字。');
          if (queue.jobs.length + fresh.length > 500) throw new Error('队列最多 500 个地点，请分批。');
          queue.jobs.push(...fresh.map(place => emptyJob(crypto.randomUUID(), place)));
          break;
        }
        case 'settings':
          queue.settings = normalizeSettings(message.settings);
          break;
        case 'retry':
          queue.jobs = queue.jobs.map(job => job.status === 'failed' ? emptyJob(job.id, job.place) : job);
          break;
        case 'reset-upload':
          queue.jobs = queue.jobs.map(job => job.id === message.id && job.status === 'review' ? emptyJob(job.id, job.place) : job);
          break;
        case 'start':
          if (message.consent !== true) throw new Error('请确认图片使用与提交授权。');
          if (!queue.jobs.some(job => job.status === 'pending')) throw new Error('没有待处理地点。');
          await services.requireSitePermissions();
          queue.active = { id: crypto.randomUUID() };
          break;
        case 'recover':
          if (!queue.jobs.some(job => job.id === message.id && job.status === 'uncertain')) throw new Error('该任务没有待核对的发送记录。');
          await services.requireSitePermissions(true);
          queue.active = { id: crypto.randomUUID(), recoveryId: message.id };
          break;
      }
      if (queue.active) await schedule(true);
      await saveQueue(queue);
      if (queue.active) {
        // A previous loop may still be unwinding a pause or a scheduled delay.
        if (worker) void worker.done.then(kick);
        else void kick();
      }
      return queue;
    });
  }

  return { command, kick };
}
