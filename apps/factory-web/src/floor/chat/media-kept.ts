/**
 * The photos and voice messages that wait on this phone for the network (the words wait in the person's book, seen.ts). Each stands under its message's
 * own id, for its person: nobody else on the device sees or sends it. In the browser's IndexedDB (database `nexus-floor-chat`), so a closed page or an
 * empty battery loses nothing; it goes as soon as its message went, or was refused. A browser that keeps nothing (a private window, no room left) says so
 * at once: then the person is told that it needs the network.
 */
export interface MediaKeeper {
  /** False: this device could not keep it. */
  put(id: string, blob: Blob): Promise<boolean>
  get(id: string): Promise<Blob | null>
  drop(id: string): Promise<void>
}

/** The most that wait at once: a phone is no archive. */
export const MEDIA_KEPT = 20

/** In memory: a test, a browser without IndexedDB (for this visit alone, so `put` says no). */
export function memoryMedia(keeps = true): MediaKeeper {
  const kept = new Map<string, Blob>()
  return { put: async (id, blob) => (keeps ? (kept.set(id, blob), true) : false), get: async (id) => kept.get(id) ?? null, drop: async (id) => void kept.delete(id) }
}

const DB = 'nexus-floor-chat'
const STORE = 'media'
/** The bytes, not a Blob: some phones lose a Blob of a store that was opened again. */
interface Kept {
  readonly id: string
  readonly type: string
  readonly bytes: ArrayBuffer
}

const done = <T>(work: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    work.onsuccess = () => resolve(work.result)
    work.onerror = () => reject(work.error)
  })

export function indexedDbMedia(factory: IDBFactory): MediaKeeper {
  let opened: Promise<IDBDatabase> | null = null
  const open = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const opening = factory.open(DB, 1)
      opening.onupgradeneeded = () => {
        if (!opening.result.objectStoreNames.contains(STORE)) opening.result.createObjectStore(STORE, { keyPath: 'id' })
      }
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    }).catch((error: unknown) => {
      opened = null
      throw error
    }))
  const store = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE)
  return {
    put: async (id, blob) => {
      try {
        const row: Kept = { id, type: blob.type, bytes: await blob.arrayBuffer() }
        await done((await store('readwrite')).put(row))
        return true
      } catch {
        return false
      }
    },
    get: async (id) => {
      try {
        const row = (await done((await store('readonly')).get(id))) as Kept | undefined
        return row ? new Blob([row.bytes], { type: row.type }) : null
      } catch {
        return null
      }
    },
    drop: async (id) => {
      try {
        await done((await store('readwrite')).delete(id))
      } catch {
        // It stays until the browser clears it: its message is gone, so nothing sends it again.
      }
    },
  }
}

let shared: MediaKeeper | null = null
/** This phone's keeper. */
export function phoneMedia(): MediaKeeper {
  if (!shared) {
    try {
      shared = typeof indexedDB === 'undefined' ? memoryMedia(false) : indexedDbMedia(indexedDB)
    } catch {
      shared = memoryMedia(false)
    }
  }
  return shared
}
/** A test's own keeper; null: this phone's again. */
export const usePhoneMedia = (keeper: MediaKeeper | null): void => void (shared = keeper)
