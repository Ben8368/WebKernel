// 受信宿主选择挂载点，应用只能访问自己目录下的有限文本槽位。
export type AppFile = {
  read(): Promise<string>;
  write(text: string, allowed: () => Promise<boolean>): Promise<boolean>;
};
const limit = 8192;

function databaseFile(app: string, name: string): AppFile {
  async function access(text?: string, allowed?: () => Promise<boolean>) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('kernel-vfs', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (allowed && !await allowed()) throw new Error('文件授权失效。');
      return await new Promise<string>((resolve, reject) => {
        const tx = db.transaction('files', text === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('files');
        const key = [app, name];
        const request = text === undefined ? store.get(key) : store.put(text, key);
        tx.oncomplete = () => resolve(text ?? request.result ?? '');
        tx.onabort = () => reject(tx.error ?? new Error('文件事务已中止。'));
      });
    } finally { db.close(); }
  }
  return { read: () => access(), async write(text, allowed) { await access(text, allowed); return true; } };
}

function fileHandle(file: FileSystemFileHandle): AppFile {
  return {
    async read() {
      const blob = await file.getFile();
      if (blob.size > limit * 4) throw new Error('文件超过读取上限。');
      return blob.text();
    },
    async write(text, allowed) {
      if (!await allowed()) return false;
      const stream = await file.createWritable({ keepExistingData: false });
      try {
        await stream.write(text);
        if (!await allowed()) { await stream.abort(); return false; }
        await stream.close();
        return true;
      } catch (error) { await stream.abort().catch(() => {}); throw error; }
    },
  };
}

export class AppFiles {
  private files = new Map<string, AppFile>();
  private temporary = new Map<string, string>();
  private closed = false;
  constructor(private app: string) {}

  async open(path: string) {
    if (this.closed || this.files.size >= 4 || typeof path !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(this.app)) return;
    const match = /^(tmp|db|opfs)\/(0|[1-9]|1[0-5])$/.exec(path);
    if (!match) return;
    const [, mount, name] = match;
    let file: AppFile;
    if (mount === 'tmp') {
      file = {
        read: async () => this.temporary.get(name) ?? '',
        write: async (text, allowed) => {
          if (!await allowed()) return false;
          this.temporary.set(name, text);
          return true;
        },
      };
    } else if (mount === 'db') file = databaseFile(this.app, name);
    else {
      const root = await navigator.storage.getDirectory();
      const base = await root.getDirectoryHandle('kernel-vfs', { create: true });
      const dir = await base.getDirectoryHandle(this.app, { create: true });
      file = fileHandle(await dir.getFileHandle(name, { create: true }));
    }
    if (this.closed || this.files.size >= 4) return;
    const handle = crypto.randomUUID();
    this.files.set(handle, file);
    return handle;
  }
  async read(handle: string) {
    const file = this.files.get(handle);
    if (!file) return;
    const value = await file.read();
    if (this.files.has(handle) && typeof value === 'string' && value.length <= limit) return value;
  }
  async write(handle: string, text: string, current: () => Promise<boolean>) {
    const file = this.files.get(handle);
    if (!file || typeof text !== 'string' || text.length > limit) return false;
    return file.write(text, async () => await current() && this.files.has(handle));
  }
  release(handle: string) { return this.files.delete(handle); }
  close() { this.closed = true; this.files.clear(); this.temporary.clear(); }
}
