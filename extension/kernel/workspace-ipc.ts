import { PlatformError } from './errors';

function isWorkspace(sender?: chrome.runtime.MessageSender) {
  return sender?.id === chrome.runtime.id
    && sender.url?.split('#')[0] === chrome.runtime.getURL('workspace.html');
}

export function registerWorkspaceCommands<Command extends { type: string }, Response>(
  channel: string, commands: ReadonlySet<string>, execute: (command: Command) => Promise<Response>,
) {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== channel || !isWorkspace(sender) || !commands.has(message.command?.type)) return false;
    execute(message.command as Command).then(respond,
      error => respond({
        error: error instanceof Error ? error.message : String(error),
        errorCode: error instanceof PlatformError ? error.code : undefined,
      }));
    return true;
  });
}

export function registerWorkspaceEvents(channel: string) {
  const ports = new Set<chrome.runtime.Port>();
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== `workspace:${channel}`) return;
    if (!isWorkspace(port.sender)) {
      port.disconnect();
      return;
    }
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
  });
  return () => {
    for (const port of ports) {
      try { port.postMessage({ type: 'changed' }); }
      catch { ports.delete(port); }
    }
  };
}

export function subscribeWorkspaceEvents(channel: string, changed: () => void) {
  const port = chrome.runtime.connect({ name: `workspace:${channel}` });
  port.onMessage.addListener(message => { if (message?.type === 'changed') changed(); });
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; });
  return () => port.disconnect();
}
