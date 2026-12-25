/**
 * HARVEST ENGINE — the numbers behind a few terms, for the rows a person sees and for the window of one term (reads only):
 *
 *   weeks    its sales of the last eight whole weeks, over the ad groups asked (the little line in the list)
 *   places   what it did in each of these ad groups over the ledger's window: clicks, orders, spend, sales
 *   first    when it was first seen and first sold there (one term at a time: it looks at every day Nexus has)
 *
 * The ad groups come from the candidate's own row (`sources[].adGroup.id`): only the ones of this business are read. The days
 * are the settled ones, as in the list; the sales are the seven-day sales, as in the term ledger.
 */
import prisma from '../../../db.js'
import { settledBounds } from '../ads-settled-window.js'
import { LEDGER_WINDOW_DAYS, termKey } from '../brain/terms.js'

export const MAX_NUMBER_TERMS = 100
export const WEEKS = 8
const DAY = 86_400_000

export interface TermAsk { id: string; term: string; adGroupIds: readonly string[] }
export interface TermNumbers {
  /** Oldest first; a week without a sale is 0. `from`: its first day. */
  weeks: Array<{ from: string; orders: number; salesCents: number }>
  places: Array<{ adGroupId: string; clicks: number; orders: number; spendCents: number; salesCents: number; acosPct: number | null }>
  firstSeen: string | null
  firstOrder: string | null
}
export interface NumbersAnswer { windowDays: number; until: string; items: Record<string, TermNumbers> }

const dayOf = (d: Date) => d.toISOString().slice(0, 10)

export async function termNumbers(asked: readonly TermAsk[], opts: { now?: Date } = {}): Promise<NumbersAnswer> {
  const { since, until } = settledBounds(LEDGER_WINDOW_DAYS, 'SPONSORED_PRODUCTS', { now: opts.now ?? new Date() })
  const items = asked.slice(0, MAX_NUMBER_TERMS).map((a) => ({ ...a, term: termKey(a.term) }))
  const groupIds = [...new Set(items.flatMap((a) => a.adGroupIds))]
  const groups = groupIds.length ? await prisma.adGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, externalAdGroupId: true } }) : []
  const byExternal = new Map(groups.flatMap((g) => (g.externalAdGroupId ? [[g.externalAdGroupId, g.id] as const] : [])))
  const where = { adGroupId: { in: [...byExternal.keys()] }, query: { in: [...new Set(items.map((a) => a.term))], mode: 'insensitive' as const } }
  const some = byExternal.size > 0 && items.length > 0
  const rows = some ? await prisma.amazonAdsSearchTerm.groupBy({ by: ['adGroupId', 'query', 'date'], where: { ...where, date: { gte: since, lte: until } }, _sum: { clicks: true, orders7d: true, sales7dCents: true, costMicros: true } }) : []
  const [seen, sold] = some && items.length === 1 ? await Promise.all([
    prisma.amazonAdsSearchTerm.aggregate({ where, _min: { date: true } }),
    prisma.amazonAdsSearchTerm.aggregate({ where: { ...where, orders7d: { gt: 0 } }, _min: { date: true } }),
  ]) : [null, null]

  const firstDay = new Date(Date.UTC(until.getUTCFullYear(), until.getUTCMonth(), until.getUTCDate()) - (WEEKS * 7 - 1) * DAY)
  const out: Record<string, TermNumbers> = {}
  for (const a of items) {
    const mine = new Set(a.adGroupIds), weeks = Array.from({ length: WEEKS }, (_, i) => ({ from: dayOf(new Date(firstDay.getTime() + i * 7 * DAY)), orders: 0, salesCents: 0 }))
    const places = new Map([...mine].map((adGroupId) => [adGroupId, { adGroupId, clicks: 0, orders: 0, micros: 0n, salesCents: 0 }]))
    for (const r of rows) {
      const group = byExternal.get(r.adGroupId)
      if (!group || !mine.has(group) || termKey(r.query) !== a.term) continue
      const p = places.get(group)!, orders = r._sum.orders7d ?? 0, sales = r._sum.sales7dCents ?? 0
      p.clicks += r._sum.clicks ?? 0; p.orders += orders; p.salesCents += sales; p.micros += r._sum.costMicros ?? 0n
      const week = weeks[Math.floor((r.date.getTime() - firstDay.getTime()) / (7 * DAY))]
      if (week) { week.orders += orders; week.salesCents += sales }
    }
    out[a.id] = {
      weeks,
      places: [...places.values()].map(({ micros, ...p }) => { const spendCents = Math.round(Number(micros) / 10_000); return { ...p, spendCents, acosPct: p.salesCents > 0 ? Math.round((spendCents / p.salesCents) * 1000) / 10 : null } }),
      firstSeen: seen?._min.date ? dayOf(seen._min.date) : null, firstOrder: sold?._min.date ? dayOf(sold._min.date) : null,
    }
  }
  return { windowDays: LEDGER_WINDOW_DAYS, until: dayOf(until), items: out }
}

/** A harvest's record of the search before it had a keyword of its own (what it was harvested on); null when it has none. */
export interface BeforeHarvest { days: number; clicks: number; orders: number; spendCents: number; salesCents: number; acosPct: number | null }
export function beforeOf(evidence: unknown): BeforeHarvest | null {
  const e = (evidence ?? {}) as { harvestedOn?: unknown }, on = (e.harvestedOn ?? e) as { clicks?: unknown; orders?: unknown; windowDays?: unknown; money?: { spendCents?: unknown; salesCents?: unknown } }
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const clicks = n(on.clicks), orders = n(on.orders), spendCents = n(on.money?.spendCents), salesCents = n(on.money?.salesCents)
  if (clicks == null || orders == null || spendCents == null || salesCents == null) return null
  return { days: n(on.windowDays) ?? LEDGER_WINDOW_DAYS, clicks, orders, spendCents, salesCents, acosPct: salesCents > 0 ? Math.round((spendCents / salesCents) * 1000) / 10 : null }
}

/** The first picture of each product. */
export async function picturesOf(productIds: readonly string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (productIds.length) for (const i of await prisma.productImage.findMany({ where: { productId: { in: [...productIds] } }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { productId: true, url: true } })) out[i.productId] ??= i.url
  return out
}
