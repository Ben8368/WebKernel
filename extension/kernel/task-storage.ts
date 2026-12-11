import type { TaskStore } from './task-runtime';

export function openTaskStore<State>(databaseName: string, migrate: () => Promise<State>): TaskStore<State> {
  const storeName = 'state';
  const stateKey = 'queue';
  let opened: Promise<IDBDatabase> | undefined;

  function database() {
    if (opened) return opened;
    function invalidate() {
      if (opened === connection) opened = undefined;
    }
    const connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = invalidate;
        db.onversionchange = () => { db.close(); invalidate(); };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => {
      invalidate();
      throw error;
    });
    return opened = connection;
  }

  async function save(state: State) {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite', { durability: 'strict' });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('任务记录写入已中止。'));
      transaction.objectStore(storeName).put(state, stateKey);
    });
  }

  return {
    async load() {
      const db = await database();
      const saved = await new Promise<State | undefined>((resolve, reject) => {
        const request = db.transaction(storeName).objectStore(storeName).get(stateKey);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (saved !== undefined) return saved;
      const migrated = await migrate();
      await save(migrated);
      return migrated;
    },
    save,
  };
}
