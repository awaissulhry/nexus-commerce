/**
 * That a set-up of the authenticator waits for its code, over a reload of the page. "Open in my app" leaves the browser, and a phone may throw
 * the page away meanwhile: read again, the page would start a new set-up, and the key already in the app would never fit. The server keeps the
 * waiting key; the page only has to know THAT one waits, so it asks for the code instead of starting anew. Never the key itself: a copy of it in
 * a browser would be a second key to the account. In this tab, looked at for ten minutes, for the session that began it. No storage: a reload
 * starts anew, as before.
 */
export interface WaitingSetup {
  /** A new phone's app takes the old one's place. */
  readonly replace: boolean
}

export interface SetupMemory {
  get(): string | null
  set(value: string): void
  remove(): void
}

const KEY = 'nexus-authenticator-setup'
const KEEP_MS = 10 * 60_000

/** The tab's sessionStorage, every read and write in a try (a refusal keeps nothing). */
export function setupMemory(): SetupMemory {
  const quietly = <T,>(work: (store: Storage) => T): T | null => {
    try {
      return typeof window === 'undefined' ? null : work(window.sessionStorage)
    } catch {
      return null
    }
  }
  return {
    get: () => quietly((store) => store.getItem(KEY)),
    set: (value) => void quietly((store) => store.setItem(KEY, value)),
    remove: () => void quietly((store) => store.removeItem(KEY)),
  }
}

/** The person and their session: a new sign-in never reads what another one began. */
export const setupOwnerOf = (me: { readonly user: { readonly id: string }; readonly session: { readonly createdAt: string } }): string => `${me.user.id}|${me.session.createdAt}`

export function keepSetup(memory: SetupMemory, owner: string, setup: WaitingSetup, now: number): void {
  memory.set(JSON.stringify({ owner, at: now, replace: setup.replace }))
}

/**
 * The set-up this session began less than ten minutes ago and that still waits (`mfa` as the server says it: a first one while the app is off, a
 * new phone's while it is on); anything else in the memory is thrown away.
 */
export function keptSetup(memory: SetupMemory, owner: string, mfa: { readonly enabled: boolean; readonly setupWaits?: boolean | undefined }, now: number): WaitingSetup | null {
  const text = memory.get()
  if (text === null) return null
  try {
    const kept = JSON.parse(text) as Record<string, unknown>
    const age = typeof kept.at === 'number' ? now - kept.at : Number.NaN
    if (kept.owner === owner && age >= 0 && age <= KEEP_MS && typeof kept.replace === 'boolean' && kept.replace === mfa.enabled && mfa.setupWaits === true) return { replace: kept.replace }
  } catch {
    // Not ours: thrown away below.
  }
  memory.remove()
  return null
}
