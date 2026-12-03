import { isFloorLocale, type FloorLocale } from '../lib/i18n/locales'

/**
 * owr-s5-f4 (look18 N6; floor.json languageDialog.signedIn "Your language on this phone until you sign out") — the language a signed-in
 * person chose for THIS session survives a page reload: kept in the tab's sessionStorage, by the session (the person and when their
 * session started: a new sign-in is a new session), and forgotten at sign-out. Another person on the same device never gets it: a read
 * answers only the session it was kept for (a crew's people each their own). Pure apart from the storage; no storage (a browser that
 * refuses it, the server): nothing is kept and a reload speaks the person's own language, as before.
 */

const KEY = 'nexus-floor-session-locale'
/** At most this many sessions' languages are kept (a crew on one tablet); the oldest goes first. */
const KEEP = 8

/** Where the languages are kept (the tab's sessionStorage in the browser). */
export interface SessionLocaleMemory {
  get(): string | null
  set(value: string): void
  remove(): void
}

/** The tab's sessionStorage, every read and write in a try (a refusal keeps nothing). */
export function sessionLocaleMemory(): SessionLocaleMemory {
  const store = (): Storage | null => {
    try {
      return typeof window === 'undefined' ? null : window.sessionStorage
    } catch {
      return null
    }
  }
  return {
    get: () => {
      try {
        return store()?.getItem(KEY) ?? null
      } catch {
        return null
      }
    },
    set: (value) => {
      try {
        store()?.setItem(KEY, value)
      } catch {
        // A browser that refuses storage: the choice lasts until the next reload.
      }
    },
    remove: () => {
      try {
        store()?.removeItem(KEY)
      } catch {
        // Nothing kept, nothing to forget.
      }
    },
  }
}

/** Whose session: the person and when their session started. */
export const sessionKeyOf = (me: { readonly worker: { readonly id: string }; readonly session: { readonly startedAt: string } }): string => `${me.worker.id}@${me.session.startedAt}`

function kept(memory: SessionLocaleMemory): [string, FloorLocale][] {
  try {
    const value: unknown = JSON.parse(memory.get() ?? '[]')
    return Array.isArray(value) ? value.filter((row): row is [string, FloorLocale] => Array.isArray(row) && typeof row[0] === 'string' && isFloorLocale(row[1])) : []
  } catch {
    return []
  }
}

/** The language this session chose (null: none kept for it). */
export function readSessionLocale(memory: SessionLocaleMemory, sessionKey: string): FloorLocale | null {
  return kept(memory).find(([key]) => key === sessionKey)?.[1] ?? null
}

/** Keep the language this session chose (the newest choice of a session wins). */
export function keepSessionLocale(memory: SessionLocaleMemory, sessionKey: string, locale: FloorLocale): void {
  memory.set(JSON.stringify([...kept(memory).filter(([key]) => key !== sessionKey), [sessionKey, locale]].slice(-KEEP)))
}

/** Sign-out: nothing of anyone's session language stays on the device. */
export function forgetSessionLocales(memory: SessionLocaleMemory): void {
  memory.remove()
}
