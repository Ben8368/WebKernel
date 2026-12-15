// 受信宿主选择挂载点，应用只能访问自己目录下的有限文本槽位。
export type AppFile = {
  read(): Promise<string>;
  write(text: string, allowed: () => Promise<boolean>): Promise<boolean>;
};
const limit = 8192;

function databaseFile(app: string, name: string): AppFile & { remove(): Promise<void> } {
  async function access(text?: string | null, allowed?: () => Promise<boolean>) {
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
        const request = text === undefined ? store.get(key) : text === null ? store.delete(key) : store.put(text, key);
        tx.oncomplete = () => resolve(text ?? request.result ?? '');
        tx.onabort = () => reject(tx.error ?? new Error('文件事务已中止。'));
      });
    } finally { db.close(); }
  }
  return { read: () => access(), remove: () => access(null).then(() => {}), async write(text, allowed) { await access(text, allowed); return true; } };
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

// 文件选择、导出和删除只由宿主界面触发，沙箱无法选择本机路径。
export function persistentSlot(app: string, path: string) {
  const match = /^(db|opfs)\/(0|[1-9]|1[0-5])$/.exec(path);
  if (!match || !/^[a-z][a-z0-9-]{0,39}$/.test(app)) throw new Error('文件位置无效。');
  const [, mount, name] = match;
  if (mount === 'db') return databaseFile(app, name);
  async function directory(create: boolean) {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle('kernel-vfs', { create });
    return base.getDirectoryHandle(app, { create });
  }
  async function open(create: boolean) {
    return fileHandle(await (await directory(create)).getFileHandle(name, { create }));
  }
  return {
    async read() { return (await open(false)).read(); },
    async write(text: string, current: () => Promise<boolean>) {
      if (text.length > limit || !await current()) return false;
      return (await open(true)).write(text, current);
    },
    async remove() { await (await directory(false)).removeEntry(name); },
  };
}

export async function selectedText(file: File) {
  if (file.size > limit * 4) throw new Error('文件过大。');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  if (text.length > limit || text.includes('\0')) throw new Error('请选择最多 8192 个字符的 UTF-8 文本。');
  return text;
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
