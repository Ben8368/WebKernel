import { migrateLegacy, type Queue } from './state';

export type QueueStore = { load(): Promise<Queue>; save(queue: Queue): Promise<void> };

export function openQueueStore(): QueueStore {
  let opened: Promise<IDBDatabase> | undefined;

  function database() {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('auto-oai-location-check', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('state');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opened;
  }

  async function save(queue: Queue) {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('state', 'readwrite', { durability: 'strict' });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('任务记录写入已中止。'));
      transaction.objectStore('state').put(queue, 'queue');
    });
  }

  return {
    async load() {
      const db = await database();
      const saved = await new Promise<Queue | undefined>((resolve, reject) => {
        const request = db.transaction('state').objectStore('state').get('queue');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (saved) return saved;
      const { locationChecker_v1 } = await chrome.storage.local.get('locationChecker_v1');
      const migrated = migrateLegacy(locationChecker_v1);
      await save(migrated);
      return migrated;
    },
    save,
  };
}
