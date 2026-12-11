import type { CoreIdentity } from '../lib/core-client';
import type { Artifact, Entry } from '../app-catalog/protocol';
import type { DriverIdentity } from '../drivers/xhs-search';
import type { ErrorCode } from '../kernel/errors';

export const searchOrigin = 'https://www.xiaohongshu.com/*';
export const visionOrigin = 'https://www.doubao.com/*';
export const siteOrigins = [searchOrigin, visionOrigin, 'https://*.xiaohongshu.com/*', 'https://*.xhscdn.com/*'];

export const selectors = {
  card: 'section.note-item, div.note-item',
  cover: 'a.cover img, img.cover, a[href*="/explore/"] img, a[href*="/search_result/"] img',
  editor: 'textarea.semi-input-textarea, textarea, [contenteditable="true"][role="textbox"], [contenteditable="true"][data-placeholder]',
  send: '[data-testid="chat_input_send_button"], [data-testid="send_button"], button[aria-label="发送"], button[title="发送"], [role="button"][aria-label="发送"], button[aria-label="Send"]',
  composer: '',
  attachments: '',
  reply: '[data-testid*="assistant"], [data-message-role="assistant"], [data-role="assistant"], [class*="markdown"]',
};
export const defaults = { ...selectors, delay: 8, timeout: 240 };
export type Settings = typeof defaults;
export type Cover = { url: string; noteUrl: string; title?: string };
export type Result = { index: number; result: string; confidence: string; reason: string };
export type Chat = { tabId: number; documentId: string; url: string };
export type AppIdentity = Pick<Entry, 'id' | 'version' | 'manifestSha256'>;
export type Job = {
  id: string;
  place: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'uncertain' | 'historical' | 'review';
  phase: string;
  sources: Cover[];
  results: Result[];
  error: string;
  errorCode?: ErrorCode;
  token: string;
  aiUrl: string;
  aiTab?: number | null;
  chat?: Chat;
  core?: CoreIdentity;
  application?: AppIdentity;
  searchDriver?: DriverIdentity;
  replyUntil?: number;
};
export type Run = { id: string; recoveryId?: string };
export type TaskEvent = {
  at: number;
  jobId: string;
  status: Job['status'];
  phase: string;
  errorCode?: ErrorCode;
};
export type Queue = { jobs: Job[]; settings: Settings; active: Run | null; nextAt: number; appArtifacts?: Artifact[]; events?: TaskEvent[] };
export type QueueView = Omit<Queue, 'appArtifacts'>;

export function recordTaskEvent(queue: Queue, job: Job) {
  const { id: jobId, status, phase, errorCode } = job;
  queue.events = [...(queue.events ?? []).slice(-99), { at: Date.now(), jobId, status, phase, errorCode }];
}
export type Command =
  | { type: 'read' | 'pause' | 'retry' }
  | { type: 'add'; places: string[] }
  | { type: 'start'; consent: boolean }
  | { type: 'recover' | 'reset-upload'; id: string }
  | { type: 'settings'; settings: Settings };

export function normalizeSettings(input: Partial<Settings> = {}): Settings {
  const output = { ...defaults };
  for (const key of Object.keys(selectors) as (keyof typeof selectors)[]) {
    const value = input[key];
    if (typeof value === 'string' && value.length <= 1000 && (value.trim() || !defaults[key])) output[key] = value.trim();
  }
  for (const [key, min, max] of [['delay', 8, 300], ['timeout', 60, 600]] as const) {
    if (Number.isInteger(input[key]) && input[key] >= min && input[key] <= max) output[key] = input[key];
  }
  return output;
}

export function emptyJob(id: string, place: string): Job {
  return { id, place, status: 'pending', phase: '', sources: [], results: [], error: '', token: '', aiUrl: '' };
}

export function interruptedStatus(phase: string): Job['status'] {
  if (phase === 'sending' || phase === 'reply') return 'uncertain';
  return phase === 'uploading' || phase === 'prepared' || phase === '上传5张图片' || phase === '填写核验提示词' || phase === '检查发送授权' ? 'review' : 'failed';
}

export function migrateLegacy(legacy?: { jobs?: Job[]; config?: Partial<Settings> }): Queue {
  const jobs: Job[] = Array.isArray(legacy?.jobs) ? legacy.jobs.map(job => {
    if (job.status === 'running' || job.status === 'failed' && interruptedStatus(job.phase) !== 'failed') {
      return { ...job, status: interruptedStatus(job.phase), errorCode: 'TASK_INTERRUPTED', error: '旧任务中断，请核对原会话后继续。' };
    }
    return job;
  }) : [];
  return { jobs, settings: normalizeSettings(legacy?.config), active: null, nextAt: 0 };
}

export function conversationUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.origin === 'https://www.doubao.com' && !url.username && !url.password && /^\/chat\/[\w-]+\/?$/.test(url.pathname)) {
      return `${url.origin}${url.pathname.replace(/\/$/, '')}`;
    }
  } catch {
    // A missing or invalid address cannot identify a conversation.
  }
}
