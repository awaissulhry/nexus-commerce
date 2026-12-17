import { BLANK_DRAFT, type ReturnDraft } from './model'

/**
 * s4 (N29, Q1 = A) — where an unsent "New return or claim" waits: this browser's IndexedDB (database `nexus-returns-draft`), one draft per
 * person and door (the office: and company), its photos' bytes beside it. It leaves with Send or Discard. A browser without IndexedDB (a
 * private window, a test) keeps it in memory: `lasting` is false then, and the window says "until you close this page", never more.
 */
export interface DraftKeeper {
  readonly lasting: boolean
  load(owner: string): Promise<ReturnDraft>
  save(owner: string, draft: ReturnDraft): Promise<void>
  putBytes(owner: string, fileId: string, bytes: Blob): Promise<void>
  bytes(owner: string, fileId: string): Promise<Blob | null>
  dropBytes(owner: string, fileIds: readonly string[]): Promise<void>
  /** The draft and every byte of it. */
  clear(owner: string): Promise<void>
}

export const draftOwner = (door: 'portal' | 'office', person: string, companyId: string | null): string => [door, companyId ?? '', person].join(':')

export function memoryDrafts(): DraftKeeper {
  const drafts = new Map<string, ReturnDraft>()
  const files = new Map<string, Blob>()
  const at = (owner: string, fileId: string) => `${owner}/${fileId}`
  return {
    lasting: false,
    load: async (owner) => drafts.get(owner) ?? BLANK_DRAFT,
    save: async (owner, draft) => void drafts.set(owner, draft),
    putBytes: async (owner, fileId, bytes) => void files.set(at(owner, fileId), bytes),
    bytes: async (owner, fileId) => files.get(at(owner, fileId)) ?? null,
    dropBytes: async (owner, ids) => ids.forEach((id) => files.delete(at(owner, id))),
    clear: async (owner) => {
      drafts.delete(owner)
      for (const key of [...files.keys()]) if (key.startsWith(`${owner}/`)) files.delete(key)
    },
  }
}

const DB = 'nexus-returns-draft'
const DRAFTS = 'drafts'
const FILES = 'files'

const answer = <T>(work: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    work.onsuccess = () => resolve(work.result)
    work.onerror = () => reject(work.error)
  })

const opened = (factory: IDBFactory): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const opening = factory.open(DB, 1)
    opening.onupgradeneeded = () => {
      const db = opening.result
      if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS)
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES)
    }
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  })

/** Files are stored under `[owner, fileId]`, so one owner's are one range. */
export function browserDrafts(factory: IDBFactory): DraftKeeper {
  let db: Promise<IDBDatabase> | null = null
  const store = async (name: string, mode: IDBTransactionMode) => {
    db ??= opened(factory)
    return (await db).transaction(name, mode).objectStore(name)
  }
  return {
    lasting: true,
    load: async (owner) => ((await answer((await store(DRAFTS, 'readonly')).get(owner))) as ReturnDraft | undefined) ?? BLANK_DRAFT,
    save: async (owner, draft) => void (await answer((await store(DRAFTS, 'readwrite')).put(draft, owner))),
    putBytes: async (owner, fileId, bytes) => void (await answer((await store(FILES, 'readwrite')).put(bytes, [owner, fileId]))),
    bytes: async (owner, fileId) => ((await answer((await store(FILES, 'readonly')).get([owner, fileId]))) as Blob | undefined) ?? null,
    dropBytes: async (owner, ids) => {
      const files = await store(FILES, 'readwrite')
      await Promise.all(ids.map((id) => answer(files.delete([owner, id]))))
    },
    clear: async (owner) => {
      await answer((await store(DRAFTS, 'readwrite')).delete(owner))
      await answer((await store(FILES, 'readwrite')).delete(IDBKeyRange.bound([owner], [owner, []])))
    },
  }
}

/** The browser's keeper; a browser that refuses its database (a private window) falls back to memory, once and for this visit. */
export async function openDrafts(): Promise<DraftKeeper> {
  try {
    if (typeof indexedDB === 'undefined') return memoryDrafts()
    const keeper = browserDrafts(indexedDB)
    await keeper.load('')
    return keeper
  } catch {
    return memoryDrafts()
  }
}
