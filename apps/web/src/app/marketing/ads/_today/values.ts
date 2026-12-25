/** The values of the pages of today (Suggestions, Alerts & health, Change log) in the words of a person. Pure. */
import type { AdsTodayValue } from '@nexus/shared/ads-today'
import { DASH, money, percent } from '../campaigns/_manager/format'
import { plainWords } from '../_shared/serverWords'

/** The places in the search, by the shop's own name for each. */
export const LANE: Readonly<Record<string, string>> = { PLACEMENT_TOP: 'Top of search', PLACEMENT_REST_OF_SEARCH: 'Rest of search', PLACEMENT_PRODUCT_PAGE: 'Product pages' }
const WORD: Readonly<Record<string, string>> = {
  on: 'On', paused: 'Paused', shown: 'Shown', block_exact: 'Blocked, exact', block_phrase: 'Blocked, phrase', exact: 'Exact keyword', low: 'Lowest bids', look: 'Only an idea', sweep: 'Its list', ad: 'In the campaign', gone: 'Gone', no_sale: 'No sale',
  active: 'On', enabled: 'On', running: 'On', archived: 'Archived', 'removed from campaign': 'Out of the ads',
}
/** "€0.40", "€0.40 to €0.62", "+24%" (a place), "8.3%" (a rate), "Paused". */
export function valueWords(v: AdsTodayValue | null | undefined, currency: string | null, plus = false): string {
  if (!v) return DASH
  if (v.unit === 'money') return v.to != null ? `${money(Number(v.v), currency)} to ${money(v.to, currency)}` : money(Number(v.v), currency)
  if (v.unit === 'percent') { const n = Number(v.v); return `${plus && n >= 0 ? '+' : ''}${percent(n, Number.isInteger(n) ? 0 : 1)}` }
  return WORD[String(v.v).toLowerCase()] ?? plainWords(String(v.v), { currency })
}
/** Money of more than one currency is never added: "€140 + £12". */
export function sumWords(lines: ReadonlyArray<{ cents: number; currency: string | null }>): string {
  const by = new Map<string, number>()
  for (const l of lines) by.set(l.currency ?? 'EUR', (by.get(l.currency ?? 'EUR') ?? 0) + l.cents)
  const all = [...by].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1])
  return all.length ? all.map(([cur, c]) => money(c, cur, true)).join(' + ') : money(0, lines[0]?.currency ?? 'EUR', true)
}
/** "Today", "Yesterday", "5 days". */
export function ageWords(iso: string, now = new Date()): string {
  const n = daysAgo(iso, now)
  return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days`
}
export function daysAgo(iso: string, now = new Date()): number {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((day(now) - day(new Date(iso))) / 86_400_000)
}
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
/** "a", "a and b", "a, b and c". */
export const listOf = (xs: readonly string[]): string => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
