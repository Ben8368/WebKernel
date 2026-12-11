import { assertCoreReady, getCorePrompt, parseCoreReply } from '../lib/core-client';
import { resolveSearchDriver } from '../drivers/xhs-search';
import { getLocationWorkflow } from './application';
import * as sites from './sites';
import { conversationUrl, type Chat, type Job, type Settings } from './state';

export const taskServices = { ...sites, assertCoreReady, getCorePrompt, parseCoreReply, getLocationWorkflow, resolveSearchDriver };
export type TaskServices = typeof taskServices;
type Checkpoint = (patch: Partial<Job>) => Promise<void>;
type Workflow = Awaited<ReturnType<typeof getLocationWorkflow>>;

export async function recoverReply(job: Job, settings: Settings, save: Checkpoint, signal: AbortSignal, services: TaskServices, workflow?: Workflow) {
  if (job.application && !workflow) throw new Error('缺少原任务的签名应用包。');
  if (!/^LC[A-Za-z0-9]{20}$/.test(job.token)) throw new Error('原任务没有可验证的核验编号。');
  const stableReads = workflow?.definition.workflow.stableReplyReads ?? 3;
  await services.requireSitePermissions(true);
  const core = await services.assertCoreReady(job.core);
  const chat = await services.reconnectChat(job, signal, settings);
  await save({ chat, core });
  let previous = '';
  let parsedText = '';
  let repeats = 0;
  const results = await sites.waitFor(async () => {
    const reply = await services.readChat(chat, settings, job.token, job.aiUrl);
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

export async function executePlace(job: Job, settings: Settings, save: Checkpoint, signal: AbortSignal, services: TaskServices, workflow: Workflow) {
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
          const driver = await services.resolveSearchDriver();
          await save({ phase: 'search', searchDriver: driver?.identity });
          const covers = await services.findCovers(job.place, settings, signal, driver);
          if (covers.length !== 5) throw new Error('地点核验需要 5 张有效封面。');
          await save({ sources: covers });
          break;
        }
        case 'read-images':
          await save({ phase: 'images' });
          for (const [index, cover] of job.sources.entries()) files.push(await services.readImage(cover, index, signal));
          break;
        case 'open-chat':
          opened = await services.openChat(settings, signal);
          chat = opened.chat;
          break;
        case 'build-prompt':
          prompt = await services.getCorePrompt(job.place, job.token, core);
          break;
        case 'prepare-chat':
          await services.getLocationWorkflow(workflow.artifact);
          await services.requireSitePermissions();
          await services.assertCoreReady(core);
          await save({ chat, aiUrl: chat.url, phase: 'uploading' });
          signal.throwIfAborted();
          await services.prepareChat(chat, settings, files, prompt, job.token, signal);
          await save({ phase: 'prepared' });
          break;
        case 'submit':
          await services.getLocationWorkflow(workflow.artifact);
          await services.requireSitePermissions(true);
          await services.assertCoreReady(core);
          await save({ phase: 'sending' });
          signal.throwIfAborted();
          await services.sendChat(chat, settings, job.token, prompt);
          await save({ phase: 'reply', replyUntil: Date.now() + settings.timeout * 1000 });
          break;
        case 'collect-reply':
          await recoverReply(job, settings, save, signal, services, workflow);
          await opened.release(job.aiUrl);
          return;
      }
    }
  } finally {
    opened?.stopTracking();
  }
}
