/**
 * Who asked for a new password on this device. The server names only the first letter and the domain of a link's address, so the
 * page cannot sign in with it. When the link is opened where it was asked for, the address is still here (for the hour the link
 * lives); anywhere else the person types it, or their password manager does.
 */
const KEY = 'nexus:new-password-for'
const HOUR = 3_600_000

/** Does the address belong to "m•••@shop.example"? */
export function fits(mail: string, shown: string): boolean {
  const [a, b] = [mail.trim().toLowerCase(), shown.toLowerCase()]
  return a.length > 0 && a[0] === b[0] && a.slice(a.lastIndexOf('@')) === b.slice(b.lastIndexOf('@'))
}
export function keepAsked(mail: string, now = Date.now()): void {
  try { localStorage.setItem(KEY, JSON.stringify({ mail, until: now + HOUR })) } catch { /* private window: typed later */ }
}
export function askedHere(shown: string, now = Date.now()): string {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { mail?: unknown; until?: unknown } | null
    if (kept && !(Number(kept.until) > now)) localStorage.removeItem(KEY)
    return kept && typeof kept.mail === 'string' && Number(kept.until) > now && fits(kept.mail, shown) ? kept.mail : ''
  } catch { return '' }
}
export function forgetAsked(): void { try { localStorage.removeItem(KEY) } catch { /* nothing kept */ } }
