/**
 * "I am at the warehouse" on this device, for one session (the person and when their session started): a reload opens the warehouse at once,
 * not the baskets for a moment. The office's own word (the session's mark) is asked once and wins. No storage: the baskets for that moment.
 */
const KEY = 'nexus-floor-at-warehouse'

const store = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

export function warehouseKept(sessionKey: string): boolean {
  try {
    return store()?.getItem(KEY) === sessionKey
  } catch {
    return false
  }
}

export function keepWarehouse(sessionKey: string, on: boolean): void {
  try {
    if (on) store()?.setItem(KEY, sessionKey)
    else store()?.removeItem(KEY)
  } catch {
    // A browser that refuses storage: the office is asked again after the next reload.
  }
}
