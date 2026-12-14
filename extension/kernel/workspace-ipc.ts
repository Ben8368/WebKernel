import { PlatformError } from './errors';
import { bootId } from './power';

const protocolVersion = 1;
const channel = 'webkernel';
const methods = new Map<string, (params: any) => Promise<unknown>>();
const sessions = new Map<string, string>();
const requests = new Map<string, Promise<unknown>>();

function isWorkspace(sender?: chrome.runtime.MessageSender) {
  return sender?.id === chrome.runtime.id && sender.frameId === 0 && !!sender.documentId
    && sender.url?.split('#')[0] === chrome.runtime.getURL('workspace.html');
}

export function registerWorkspaceCommands<C extends { type: string }, R>(
  service: string, commands: ReadonlySet<string>, execute: (command: C) => Promise<R>,
) {
  for (const type of commands) {
    const method = `${service}.${type}`;
    if (methods.has(method)) throw new Error('重复注册内核方法。');
    methods.set(method, params => execute({ ...params, type }));
  }
}

export function startRouter() {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!isWorkspace(sender) || message?.channel !== channel || message.protocolVersion !== protocolVersion
      || typeof message.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(message.requestId)) return false;
    const { requestId, method, params, sessionId } = message;
    const document = sender.documentId!;
    const reply = (data: object) => respond({ protocolVersion, bootId, requestId, ...data });
    if (method === 'kernel.hello') {
      if (!sessions.has(document)) {
        if (sessions.size >= 64) sessions.delete(sessions.keys().next().value!);
        sessions.set(document, crypto.randomUUID());
      }
      reply({ ok: true, result: sessions.get(document) });
      return false;
    }
    if (message.bootId !== bootId || !sessionId || sessions.get(document) !== sessionId) {
      reply({ ok: false, code: 'STALE_SESSION' });
      return false;
    }
    const run = methods.get(method);
    if (!run || !params || typeof params !== 'object' || Array.isArray(params)) {
      reply({ ok: false, code: 'INVALID_REQUEST' });
      return false;
    }
    const key = `${sessionId}:${requestId}`;
    if (requests.has(key) || requests.size >= 256) {
      reply({ ok: false, code: 'DUPLICATE_OR_BUSY' });
      return false;
    }
    const pending = Promise.resolve().then(() => run(params));
    requests.set(key, pending);
    pending.then(result => reply({ ok: true, result }), error => reply({
      ok: false, error: error instanceof Error ? error.message : '调用失败。',
      code: error instanceof PlatformError ? error.code : 'CALL_FAILED',
    })).finally(() => requests.delete(key));
    return true;
  });
}

async function exchange(method: string, params: unknown, identity?: { bootId: string; sessionId: string }) {
  const requestId = crypto.randomUUID();
  const reply = await chrome.runtime.sendMessage({ channel, protocolVersion, requestId, method, params, ...identity });
  if (reply?.protocolVersion !== protocolVersion || reply.requestId !== requestId || !reply.bootId) throw new Error('内核响应无效。');
  return reply;
}

let session: Promise<{ bootId: string; sessionId: string }> | undefined;
export async function invoke<T>(method: string, params: object = {}): Promise<T> {
  for (let i = 0; i < 2; i++) {
    session ??= exchange('kernel.hello', {}).then(reply => {
      if (!reply.ok || !reply.result) throw new Error('内核握手失败。');
      return { bootId: reply.bootId, sessionId: reply.result };
    }).catch(error => { session = undefined; throw error; });
    const identity = await session;
    const reply = await exchange(method, params, identity);
    // 只有服务端明确未执行时才允许重试。通道断开或响应丢失不能重放写操作。
    if (reply.code === 'STALE_SESSION') { session = undefined; continue; }
    if (!reply.ok || reply.bootId !== identity.bootId) throw new Error(reply.error || '内核拒绝了调用。');
    return reply.result;
  }
  throw new Error('内核连接已改变，请重新确认任务状态。');
}

export function registerWorkspaceEvents(service: string) {
  const ports = new Set<chrome.runtime.Port>();
  let sequence = 0;
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== `workspace:${service}`) return;
    if (!isWorkspace(port.sender)) { port.disconnect(); return; }
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.postMessage({ type: 'ready', bootId, sequence });
  });
  return () => {
    sequence++;
    for (const port of ports) {
      try { port.postMessage({ type: 'changed', bootId, sequence }); }
      catch { ports.delete(port); }
    }
  };
}

export function subscribeWorkspaceEvents(service: string, changed: () => void) {
  let port: chrome.runtime.Port | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let delay = 250;
  let closed = false;
  function reconnect() {
    if (closed) return;
    timer = setTimeout(connect, delay);
    delay = Math.min(delay * 2, 15_000);
  }
  function connect() {
    try {
      port = chrome.runtime.connect({ name: `workspace:${service}` });
      port.onMessage.addListener(message => {
        if (closed) return;
        if (message.type === 'ready') { delay = 250; changed(); }
        if (message.type === 'changed') changed();
      });
      port.onDisconnect.addListener(() => { void chrome.runtime.lastError; reconnect(); });
    } catch { reconnect(); }
  }
  connect();
  return () => { closed = true; clearTimeout(timer); port?.disconnect(); };
}
