import { assertCoreReady, getCorePrompt, parseCoreReply } from '../lib/core-client';
import { getLocationWorkflow, getSiteAdapter } from './application';
import type { Artifact } from '../app-catalog/protocol';
import * as sites from './sites';
import { conversationUrl, type Chat, type Job, type Settings } from './state';
import { legacyDoubaoAdapter, type DoubaoAdapter, type XhsAdapter } from './site-adapters';

export const taskServices = { ...sites, assertCoreReady, getCorePrompt, parseCoreReply, getLocationWorkflow, getSiteAdapter };
export type TaskServices = typeof taskServices;
type Checkpoint = (patch: Partial<Job>) => Promise<void>;
type Workflow = Awaited<ReturnType<typeof getLocationWorkflow>>;

export async function recoverReply(job: Job, settings: Settings, save: Checkpoint, signal: AbortSignal, services: TaskServices, workflow?: Workflow, doubao: DoubaoAdapter = legacyDoubaoAdapter) {
  if (job.application && !workflow) throw new Error('缺少原任务的签名应用包。');
  if (!/^LC[A-Za-z0-9]{20}$/.test(job.token)) throw new Error('原任务没有可验证的核验编号。');
  const stableReads = workflow?.definition.workflow.stableReplyReads ?? 3;
  await services.requireSitePermissions(true);
  const core = await services.assertCoreReady(job.core);
  const chat = await services.reconnectChat(job, signal, settings, doubao);
  await save({ chat, core });
  let previous = '';
  let parsedText = '';
  let repeats = 0;
  const results = await sites.waitFor(async () => {
    const reply = await services.readChat(chat, settings, doubao, job.token, job.aiUrl);
    const address = conversationUrl(reply.url);
    if (address && address !== job.aiUrl) await save({ aiUrl: address });
    const raw = reply.text || '';
    if (reply.composerText?.includes(job.token) || !raw.includes(job.token)) {
      repeats = 0;
      return { reason: '等待同一核验编号的完整回复' };
    }
    if (!raw.includes(`END_${job.token}`)) {
      repeats = 0;
      return { reason: '等待同一核验编号的完整回复' };
    }
    repeats = raw === previous ? repeats + 1 : 1;
    previous = raw;
    if (repeats < stableReads || parsedText === raw) return { reason: '等待符合格式的稳定回复' };
    parsedText = raw;
    if (workflow) await services.getLocationWorkflow(workflow.artifact);
    const parsed = await services.parseCoreReply(raw, job.token, core);
    return parsed ? { value: parsed } : { reason: '等待符合格式的稳定回复' };
  }, job.replyUntil, '豆包回复', signal);
  await save({ status: 'done', phase: '', results, error: '', errorCode: undefined });
}

export async function executePlace(job: Job, settings: Settings, save: Checkpoint, signal: AbortSignal, services: TaskServices, workflow: Workflow,
  adapters: { xhs: XhsAdapter; doubao: DoubaoAdapter; doubaoArtifact: Artifact }) {
  await services.requireSitePermissions();
  const core = await services.assertCoreReady();
  await save({ core });
  const files: Awaited<ReturnType<TaskServices['readImage']>>[] = [];
  let opened: Awaited<ReturnType<TaskServices['openChat']>>;
  let chat: Chat;
  let prompt: string;

  try {
    for (const step of workflow.definition.workflow.start) {
      signal.throwIfAborted();
      switch (step) {
        case 'find-covers': {
          await save({ phase: 'search' });
          const covers = await services.findCovers(job.place, settings, signal, adapters.xhs);
          if (covers.length !== 5) throw new Error('地点核验需要 5 张有效封面。');
          await save({ sources: covers });
          break;
        }
        case 'read-images':
          await save({ phase: 'images' });
          for (const [index, cover] of job.sources.entries()) files.push(await services.readImage(cover, index, signal));
          break;
        case 'open-chat':
          opened = await services.openChat(settings, adapters.doubao, signal);
          chat = opened.chat;
          break;
        case 'build-prompt':
          prompt = await services.getCorePrompt(job.place, job.token, core);
          break;
        case 'prepare-chat':
          await services.getLocationWorkflow(workflow.artifact);
          await services.getSiteAdapter('doubao-adapter', adapters.doubaoArtifact);
          await services.requireSitePermissions();
          await services.assertCoreReady(core);
          await save({ chat, aiUrl: chat.url, phase: 'uploading' });
          signal.throwIfAborted();
          await services.prepareChat(chat, settings, adapters.doubao, files, prompt, job.token, signal);
          await save({ phase: 'prepared' });
          break;
        case 'submit':
          await services.getLocationWorkflow(workflow.artifact);
          await services.getSiteAdapter('doubao-adapter', adapters.doubaoArtifact);
          await services.requireSitePermissions(true);
          await services.assertCoreReady(core);
          await save({ phase: 'sending' });
          signal.throwIfAborted();
          await services.sendChat(chat, settings, adapters.doubao, job.token, prompt);
          await save({ phase: 'reply', replyUntil: Date.now() + settings.timeout * 1000 });
          break;
        case 'collect-reply':
          await recoverReply(job, settings, save, signal, services, workflow, adapters.doubao);
          await opened.release(job.aiUrl);
          return;
      }
    }
  } finally {
    opened?.stopTracking();
  }
}
