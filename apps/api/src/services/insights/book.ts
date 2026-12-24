/**
 * The one way the reports of this folder read sales, refunds and profit: the book of services/numbers, for the filters of
 * a page. The reports only choose the groups and the names of their answer.
 *
 * Several reports of one page ask for the same days at the same moment (the start page asks for five): they share one read
 * for a few seconds.
 */
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { addDays, dayOf, daysOf, type Range } from '../numbers/period.js'
import { readBook, tally, type Book, type Fact, type Totals } from '../numbers/numbers.js'
import { resolveCompareRange, resolveWindowRange, type InsightsFilters } from './index.js'

const SHARED_MS = 5_000
const books = new WorkspaceCache<string, { at: number; read: Promise<InsightsBook> }>(20)

export interface InsightsBook {
  current: Book
  compare: Book | null
  window: { from: string; to: string }
  compareWindow: { from: string; to: string } | null
  days: string[]
  compareDays: string[]
}

export const rangeOf = (range: { from: Date; to: Date }, timeZone: string): Range => ({ ...range, firstDay: dayOf(range.from, timeZone), lastDay: dayOf(new Date(range.to.getTime() - 1), timeZone) })

export function insightsBook(filters: InsightsFilters, opts: { costs?: boolean } = {}): Promise<InsightsBook> {
  const costs = opts.costs === true
  const current = resolveWindowRange(filters)
  const compare = resolveCompareRange(filters, current)
  // The other side ends "now" when today is in: the minute is close enough to share it.
  const key = JSON.stringify([current, compare?.from, compare && Math.floor(compare.to.getTime() / 60_000), filters.channels, filters.markets, filters.brands, costs])
  const held = books.get(key)
  if (held && Date.now() - held.at < SHARED_MS) return held.read
  const read = (async (): Promise<InsightsBook> => {
    const zone = filters.timeZone ?? 'Europe/Rome'
    const [a, b] = [rangeOf(current, zone), compare ? rangeOf(compare, zone) : null]
    const [now, before] = await Promise.all([readBook(a, filters, { costs }), b ? readBook(b, filters, { costs }) : null])
    return {
      current: now, compare: before, days: daysOf(a.firstDay, a.lastDay), compareDays: b ? daysOf(b.firstDay, b.lastDay) : [],
      window: { from: current.from.toISOString(), to: current.to.toISOString() }, compareWindow: compare ? { from: compare.from.toISOString(), to: compare.to.toISOString() } : null,
    }
  })()
  books.set(key, { at: Date.now(), read })
  read.catch(() => { if (books.get(key)?.read === read) books.delete(key) })
  return read
}

/** The same groups on both sides. */
export function groups(book: InsightsBook, keyOf: (fact: Fact) => string | null, ads: 'products' | 'days' = 'products'): { now: Map<string, Totals>; before: Map<string, Totals> } {
  return { now: tally(book.current, keyOf, ads), before: book.compare ? tally(book.compare, keyOf, ads) : new Map() }
}

export const euro = (cents: number): number => Math.round(cents) / 100
export const change = (now: number, before: number): number | null => (before === 0 ? (now === 0 ? 0 : null) : ((now - before) / before) * 100)
export const CHANNEL_LABELS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', WOOCOMMERCE: 'WooCommerce', ETSY: 'Etsy', MANUAL: 'Manual' }
export { addDays }
