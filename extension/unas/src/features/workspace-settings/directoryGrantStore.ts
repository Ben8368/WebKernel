export type DirectoryGrant = {
  schemaVersion: 1
  id: string
  createdAt: number
  handle: FileSystemDirectoryHandle & {
    queryPermission(options: { mode: 'read' }): Promise<PermissionState>
    requestPermission(options: { mode: 'read' }): Promise<PermissionState>
  }
}

// Keep the database and record keys used by the previous file manager.
const DATABASE_NAME = 'unas-file-workspace-v1'
const STORE_NAME = 'directory-grants'
const RECORD_KEY = 'active-read-directory'

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME)
    request.onerror = () => reject(request.error ?? new Error('无法打开目录授权存储。'))
    request.onsuccess = () => resolve(request.result)
  })
}

export async function readStoredGrant() {
  const database = await openDatabase()
  try {
    return await new Promise<DirectoryGrant | undefined>((resolve, reject) => {
      const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(RECORD_KEY)
      request.onerror = () => reject(request.error ?? new Error('无法读取目录授权。'))
      request.onsuccess = () => resolve(request.result as DirectoryGrant | undefined)
    })
  } finally { database.close() }
}

export async function updateStoredGrant(expectedId: string | undefined, grant?: DirectoryGrant) {
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      let conflict = false
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(conflict
        ? new Error('另一个工作台已更改目录设置。请确认当前目录后重试。')
        : transaction.error ?? new Error('无法保存目录设置。'))

      // Serialize the comparison and update so an older tab cannot overwrite a newer grant.
      const request = store.get(RECORD_KEY)
      request.onsuccess = () => {
        if (request.result?.id !== expectedId) {
          conflict = true
          transaction.abort()
        } else if (grant) {
          store.put(grant, RECORD_KEY)
        } else {
          store.delete(RECORD_KEY)
        }
      }
    })
  } finally { database.close() }
}
