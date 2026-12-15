import '../background';
import { registerWorkspaceCommands, startRouter } from '../kernel/workspace-ipc';
import { powerStatus, restorePolicy } from '../kernel/power';

registerWorkspaceCommands('kernel', new Set(['status']), async () => {
  await restorePolicy();
  return powerStatus();
});
startRouter();
