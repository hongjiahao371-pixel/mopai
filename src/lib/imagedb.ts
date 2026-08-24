/**
 * 导入的 Word 图片（base64）体积太大，不适合 localStorage，
 * 用 IndexedDB 持久化：刷新 / 重开页面后图片照常显示。
 * 所有失败都静默降级——图片丢了顶多预览显示补图提示，不影响写作。
 */

const DB_NAME = 'mopai'
const STORE = 'kv'
const IMAGE_KEY = 'draft-images'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = fn(tx.objectStore(STORE))
        let result: T
        req.onsuccess = () => {
          result = req.result
        }
        tx.oncomplete = () => {
          db.close()
          resolve(result)
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error)
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
      }),
  )
}

export async function saveImageMap(map: Record<string, string>): Promise<boolean> {
  try {
    await run('readwrite', (store) => store.put(map, IMAGE_KEY))
    return true
  } catch (e) {
    console.warn('图片持久化失败：', e)
    return false
  }
}

export async function loadImageMap(): Promise<Record<string, string> | null> {
  try {
    const result = await run('readonly', (store) => store.get(IMAGE_KEY))
    return result && typeof result === 'object' ? (result as Record<string, string>) : null
  } catch {
    return null
  }
}

export async function clearImageMap(): Promise<void> {
  try {
    await run('readwrite', (store) => store.delete(IMAGE_KEY))
  } catch {
    // 静默失败
  }
}
