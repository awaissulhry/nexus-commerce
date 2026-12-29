/** What this browser remembers of the advertising lists. A browser that keeps nothing still works, for this visit. */
export const stored = <T,>(key: string, read: (raw: unknown) => T, none: T): T => { try { const raw = window.localStorage.getItem(key); return raw ? read(JSON.parse(raw)) : none } catch { return none } }
export const keepIn = (key: string, value: unknown): void => { try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* for this visit */ } }
