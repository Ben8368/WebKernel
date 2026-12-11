import './background';
import { registerTaskWakeup } from './kernel/task-runtime';
import { registerWorkspaceCommands, registerWorkspaceEvents } from './kernel/workspace-ipc';
import { createLocationController } from './location-check/controller';
import { type Command, type QueueView } from './location-check/state';
import { openQueueStore } from './location-check/store';

const commands = new Set(['read', 'start', 'pause', 'recover', 'add', 'retry', 'reset-upload', 'settings']);
registerTaskWakeup('location-check-resume', schedule => {
  const notify = registerWorkspaceEvents('location-check');
  const store = openQueueStore();
  const locationCheck = createLocationController({
    load: store.load,
    async save(queue) { await store.save(queue); notify(); },
  }, schedule);
  registerWorkspaceCommands<Command, { queue: QueueView }>('location-check', commands, async command => {
    const { appArtifacts, ...queue } = await locationCheck.command(command);
    return { queue };
  });
  return locationCheck.kick;
});
