/**
 * ISR v2 ST-14 — Stock sync › History (`?tab=history`, board S18), as pure functions. No React: the tests import it.
 *
 * The rows are GET /sync-control/audit's (server paged; one scope and one field at most). What committed, not what was
 * asked: a row is one field of one target, before → after, by an actor (an e-mail, `excel:<e-mail>`, `system:…`).
 */
import { actorWords } from './syncRulesModel'
import { channelWord } from './syncModel'

export { actorWords }

export interface AuditRow {
  id: string
  createdAt: string
  actor: string
  scopeType: string
  scopeName: string | null
  field: string
  before: unknown
  after: unknown
  reason: string | null
}

export interface AuditPage { total: number; page: number; pageSize: number; rows: AuditRow[] }

export const SCOPE_WORDS: Record<string, string> = { LISTING: 'Listing', MEMBERSHIP: 'Membership', LOCATION: 'Location', POLICY: 'Policy' }
export const scopeWords = (scope: string): string => SCOPE_WORDS[scope.toUpperCase()] ?? scope

/** The fields the server writes to History (ST-1 §2.3, the Excel import's `mode`, a removed policy's `policy`). */
export const HISTORY_FIELDS = [
  'followMasterQuantity', 'pinnedUntil', 'pinnedQuantity', 'stockBuffer', 'syncPaused', 'pausedUntil', 'zeroPin', 'followPool',
  'mode', 'syncRoutes', 'sourceLocationCodes', 'pushesPaused', 'newListingDefaultMode', 'policy',
] as const

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/**
 * A before / after value in words: a one-key object is its value (`{ syncRoutes: [] }` → "(everywhere)" for routes), a
 * list is joined, a time is "21 Dec 09:00" (`time`), null is "—". Long values end in "…".
 */
export function valueWords(v: unknown, time: (iso: string) => string, max = 80): string {
  const text = valueText(v, time)
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function valueText(v: unknown, time: (iso: string) => string): string {
  if (v == null) return '—'
  if (typeof v === 'string') return ISO.test(v) ? time(v) : v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.length ? v.map((x) => valueText(x, time)).join(', ') : '(everywhere)'
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined)
    if (entries.length === 0) return '—'
    if (entries.length === 1) return valueText(entries[0]![1], time)
    return entries.map(([k, x]) => `${k}: ${valueText(x, time)}`).join(' · ')
  }
  return String(v)
}

/** A policy's audit name in words: `ETSY:*` → "Etsy · all markets", `EBAY:DE@acc` → "eBay · DE · one account". */
export function targetWords(row: Pick<AuditRow, 'scopeType' | 'scopeName'>): string {
  const name = row.scopeName ?? ''
  if (row.scopeType !== 'POLICY') return name || '—'
  const m = /^([A-Z]+):([^@]*)(@.+)?$/.exec(name)
  if (!m) return name || '—'
  const market = m[2] === '*' || m[2] === '' ? 'all markets' : m[2]!
  return [channelWord(m[1]!), market, m[3] ? 'one account' : ''].filter(Boolean).join(' · ')
}

/** The empty grid's words: nothing recorded yet, or nothing matches the filters. */
export function historyEmptyWords(filtered: boolean): { title: string; description: string } {
  return filtered
    ? { title: 'No change matches these filters', description: 'Clear the filters to see every change.' }
    : { title: 'No stock sync change yet', description: 'Every switch, pin, hold, route and policy change is written here with before → after.' }
}
