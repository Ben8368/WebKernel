import { migrateLegacy, type Queue } from './state';
import type { TaskStore } from '../kernel/task-runtime';
import { openTaskStore } from '../kernel/task-storage';

export type QueueStore = TaskStore<Queue>;

export function openQueueStore(): QueueStore {
  return openTaskStore('auto-oai-location-check', async () => {
    const { locationChecker_v1 } = await chrome.storage.local.get('locationChecker_v1');
    return migrateLegacy(locationChecker_v1);
  });
}
