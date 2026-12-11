import './background';
import { createLocationController } from './location-check/controller';
import { type Command } from './location-check/state';
import { openQueueStore } from './location-check/store';

const wakeAlarm = 'location-check-resume';
const locationCheck = createLocationController(openQueueStore(), async active => {
  if (!active) await chrome.alarms.clear(wakeAlarm);
  else if (!await chrome.alarms.get(wakeAlarm)) await chrome.alarms.create(wakeAlarm, { periodInMinutes: 0.5 });
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === wakeAlarm) void locationCheck.kick();
});
chrome.runtime.onStartup.addListener(() => { void locationCheck.kick(); });
chrome.runtime.onInstalled.addListener(() => { void locationCheck.kick(); });

const commands = new Set(['read', 'start', 'pause', 'recover', 'add', 'retry', 'reset-upload', 'settings']);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'location-check' || sender.id !== chrome.runtime.id
    || sender.url?.split('#')[0] !== chrome.runtime.getURL('workspace.html')
    || !commands.has(message.command?.type)) return false;
  locationCheck.command(message.command as Command).then(
    ({ appArtifacts, ...queue }) => respond({ queue }),
    error => respond({ error: error instanceof Error ? error.message : String(error) }),
  );
  return true;
});
// Alarms may be removed across browser restarts or extension reloads.
void locationCheck.kick();
