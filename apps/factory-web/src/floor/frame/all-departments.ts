/**
 * N27 (the Owner, 2026-12-17: the team leader's Baskets tab, "All departments" too) — a team leader's All departments survives a page
 * reload: kept in the tab's sessionStorage by the session (the person and when their session started, session-locale.ts's key), and
 * forgotten at sign-out (FloorApp). A view only: the server's session keeps its department. Another session never reads it. No storage
 * (a browser that refuses it, the server): nothing is kept and a reload shows the session's department, as before.
 */

const KEY = 'nexus-floor-all-departments'
/** At most this many sessions are kept (a crew on one tablet); the oldest goes first. */
const KEEP = 8

const store = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

function kept(): string[] {
  try {
    const value: unknown = JSON.parse(store()?.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : []
  } catch {
    return []
  }
}

/** This session chose All departments on this device. */
export const allDepartmentsKept = (sessionKey: string): boolean => kept().includes(sessionKey)

/** Keep (on) or forget (off) this session's All departments. */
export function keepAllDepartments(sessionKey: string, on: boolean): void {
  try {
    const rest = kept().filter((key) => key !== sessionKey)
    store()?.setItem(KEY, JSON.stringify((on ? [...rest, sessionKey] : rest).slice(-KEEP)))
  } catch {
    // A browser that refuses storage: the choice lasts until the next reload.
  }
}

/** Sign-out: nobody's All departments stays on the device. */
export function forgetAllDepartments(): void {
  try {
    store()?.removeItem(KEY)
  } catch {
    // Nothing kept, nothing to forget.
  }
}
