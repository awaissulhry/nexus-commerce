/**
 * Pricing › Sales and offers: ONE list of everything that makes a price lower (or other) for some days, on every channel.
 *
 *   SALE          a sale of this page, of an event, or an eBay markdown from before (`PriceSale`)
 *   TYPED         a sale typed on listings in the Studio or by a file, put together by product and days
 *   EVENT         a price action of an event that has not begun (it becomes a SALE when it starts)
 *   BUY_MORE      "buy 2, pay less" on eBay (`EbayVolumePromotion`)
 *   PRICE_CHANGE  a new master price for a later day (`ScheduledProductChange`)
 *
 * What a sale sold is counted by the one rule of Insights, on its products, its markets and its days, beside the same
 * number of days just before it.
 */
import { keepOf } from '@nexus/shared/price-keep'
import prisma from '../../../db.js'
import { resolveAtp } from '../../atp.service.js'
import { addDays, dayOf, daysBetween, rangeOfDays } from '../../numbers/period.js'
import { readSales } from '../../numbers/sales.js'
import { HELD_PRICE_ROWS } from '../../pim/follower-price.js'
import type { SaleLine } from '../../numbers/definition.js'
import { offerMoments, saleWhen, todayIn, zoneOfMarket } from '../sale-days.js'
import { money } from '../money-words.js'
import { cents } from '../prices/price-now.js'
import { priceBook } from '../prices/price-book.js'
import { losesMoney, priceTable, type PriceCell, type PriceColumn, type PriceRow, type PriceSize, type PriceTable } from '../prices/prices-read.js'
import { overlaps, wayOf, type SaleAsk } from './sale-plan.js'
import { adoptMarkdowns } from './sale-records.js'
import { typedPrices } from './sale-write.js'
import { findLeftovers, type Leftovers } from './leftovers.js'

export type SaleKind = 'SALE' | 'TYPED' | 'EVENT' | 'BUY_MORE' | 'PRICE_CHANGE'
export type SaleStateCode = 'LIVE' | 'UNDER_FLOOR' | 'PLANNED' | 'STOCK_SHORT' | 'BY_HAND' | 'NOT_BACK' | 'NOT_SENT' | 'ENDED' | 'DRAFT'
export interface SaleRow {
  id: string
  kind: SaleKind
  when: 'RUNNING' | 'PLANNED' | 'ENDED'
  name: string
  products: Array<{ key: string; name: string; colour: string | null; photo: string | null }>
  productCount: number
  sizes: number
  how: { type: 'PERCENT' | 'AMOUNT' | 'PRICE' | 'TIERS' | 'FROM_TO'; value: number | null; currency: string | null; /** FROM_TO: the lowest of its sizes; `…Most`: the highest, when they differ. */ fromCents?: number | null; toCents?: number | null; fromMost?: number; toMost?: number; tiers?: Array<{ minQty: number; percentOff: number }> }
  /** Column keys of Prices, and their names. */
  where: string[]
  whereNames: string[]
  firstDay: string | null
  lastDay: string | null
  /** RUNNING: day 3 of 27. PLANNED: in 8 days. ENDED: 4 days ago. */
  day: number | null
  days: number | null
  sold: { pieces: number; before: number } | null
  /** The lowest margin of its prices; null = a cost is not known, or there is nothing to work out. */
  lowest: { margin: number; name: string; where: string } | null
  state: { code: SaleStateCode; words: string }
  /** PLANNED and RUNNING: pieces here, and about how many are needed until its last day (as they sold in the last 30 days). */
  stock: { here: number; needed: number } | null
  /** Other sales on the same prices and days. */
  overlaps: string[]
  /** Prices the channel did not take or give back, in its words. */
  problems: Array<{ sku: string; where: string; words: string }>
  actions: Array<'END' | 'CHANGE' | 'AGAIN' | 'PUT_BACK' | 'BY_HAND'>
  /** For "Change" and "Do again": the window opens filled in. */
  ask: Omit<SaleAsk, 'only'> | null
  /** The mark of the sale as it was read. "Change" sends it back: another one = somebody changed it since. */
  seen?: string
  /** TYPED: what "End now" ends. */
  listingIds?: string[]
  /** PRICE_CHANGE: every size it is for. One row = one product, one day. */
  changeIds?: string[]
  productIds?: string[]
  /** PRICE_CHANGE: the planned price of each product, in the order of `productIds`. */
  toCents?: Array<number | null>
}
export interface SalesList { rows: SaleRow[]; counts: { RUNNING: number; PLANNED: number; ENDED: number }; channels: Array<{ channel: string; way: string; words: string; held: string | null }>; /** Ended here, and never on eBay: they wait for a person. */ leftovers: Leftovers | null; money: boolean; at: string }

interface Spot { row: PriceRow; size: PriceSize; key: string; column: PriceColumn; cell: PriceCell }
/** Shopify: what the store gets back after the sale, as it was noted on the first day. */
export interface PutBack { follow?: boolean; priceCents?: number | null; compareAt?: number | null }
/** `was`, `old`, `currency`, `back`: only of a line of a `PriceSale`. */
interface Part { spot: Spot | null; productId: string | null; sku: string; column: string; saleCents: number | null; state: string; words: string | null; listingId?: string | null; wasCents?: number | null; oldCents?: number | null; currency?: string; back?: PutBack | null }
interface Draft extends Omit<SaleRow, 'products' | 'productCount' | 'sizes' | 'whereNames' | 'day' | 'days' | 'sold' | 'lowest' | 'state' | 'stock' | 'overlaps' | 'problems'> { parts: Part[]; /** A price change: its products, also when no market follows them. */ own?: PriceRow[]; createdAt: Date; code?: { code: SaleStateCode; words: string } }

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
/** Ended sales stand here for so long, until a person wants the older ones too. */
const ENDED_DAYS = 180

/** One price of a sale, with all that is known of it. */
export interface SaleLineNow {
  listingId: string | null; productId: string | null; sku: string; name: string; colour: string | null; size: string | null; where: string; column: string; currency: string | null
  /** The price without the sale, the sale price, and the lowest price of the 30 days before (the old price a buyer may read). */
  wasCents: number | null; saleCents: number | null; oldCents: number | null
  /** What Nexus holds there now: with the sale, and without it. */
  nowCents: number | null; normalCents: number | null
  state: string; words: string | null; back: PutBack | null
  /** Pieces that can be sold now; null for a sale that is over. */
  pieces: number | null
}
export const salesList = async (money: boolean, now = new Date(), older = false): Promise<SalesList> => (await salesWithLines(money, now, older)).list
/** The list, and the prices of each of its rows (by the id of the row). */
export async function salesWithLines(money: boolean, now = new Date(), older = false): Promise<{ list: SalesList; lines: Map<string, SaleLineNow[]> }> {
  await adoptMarkdowns()
  const since = new Date(older ? 0 : now.getTime() - ENDED_DAYS * 86_400_000), most = older ? 3_000 : 300
  const [table, book, sales, volumes, changes, actions] = await Promise.all([
    priceTable({ now }), priceBook(now),
    prisma.priceSale.findMany({ where: { OR: [{ endedAt: null }, { endedAt: { gte: since } }] }, include: { lines: true }, orderBy: { firstDay: 'desc' }, take: most }),
    prisma.ebayVolumePromotion.findMany({ where: { OR: [{ status: { not: 'ENDED' } }, { updatedAt: { gte: since } }] }, orderBy: { createdAt: 'desc' }, take: older ? most : 200 }),
    prisma.scheduledProductChange.findMany({ where: { kind: 'PRICE', OR: [{ status: { in: ['PENDING', 'APPLYING', 'UNKNOWN', 'FAILED'] } }, { appliedAt: { gte: since } }], status: { not: 'CANCELLED' } }, orderBy: { scheduledFor: 'asc' }, take: most }),
    prisma.retailEventPriceAction.findMany({ where: { isActive: true, event: { isActive: true, endDate: { gte: new Date(`${dayOf(now, 'Europe/Rome')}T00:00:00Z`) } } }, include: { event: true }, take: 100 }),
  ])
  const today = dayOf(now, book.ctx.place.timeZone)
  const spots = new Map<string, Spot>()
  const byProduct = new Map<string, { row: PriceRow; size: PriceSize }>()
  const bySku = new Map<string, { row: PriceRow; size: PriceSize }>()
  const column = new Map(table.columns.map((c) => [c.key, c]))
  for (const row of table.rows) for (const size of row.sizes) {
    byProduct.set(size.productId, { row, size }); bySku.set(size.sku, { row, size })
    for (const [key, cell] of Object.entries(size.cells)) spots.set(cell.listingId, { row, size, key, column: column.get(key)!, cell })
  }

  // The places of a sale stand in the order of the columns of Prices, whatever order the database gives.
  const order = new Map(table.columns.map((c, i) => [c.key, i]))
  const inOrder = (keys: Iterable<string>) => [...new Set(keys)].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b))
  const drafts: Draft[] = []
  const [no, waits] = await Promise.all([refusedSales(sales, spots), waitingBack(sales, spots)])
  const made = new Set(sales.map((s) => s.madeFrom))
  for (const s of sales) {
    const first = iso(s.firstDay)!
    const last = iso(s.lastDay)
    const whens = s.lines.map((l) => saleWhen({ start: first, end: last ?? '9999-12-31' }, todayIn(l.marketplace, now)))
    const when = s.endedAt ? 'ENDED' : whens.every((w) => w === 'PLANNED') ? 'PLANNED' : whens.every((w) => w === 'ENDED') ? 'ENDED' : 'RUNNING'
    // Taken back before its first day: no buyer ever saw it.
    if ((s.endedAt && dayOf(s.endedAt, book.ctx.place.timeZone) < first && ['PERSON', 'CLAUDE'].includes(s.source)) || (last !== null && last < first)) continue
    const where = inOrder(s.lines.map((l) => (l.channelListingId && spots.get(l.channelListingId)?.key) || `${l.channel}:${l.marketplace}`))
    const parts = s.lines.map((l): Part => ({ spot: spots.get(l.channelListingId ?? '') ?? null, productId: l.productId, sku: l.sku, column: (l.channelListingId && spots.get(l.channelListingId)?.key) || `${l.channel}:${l.marketplace}`, saleCents: cents(l.salePrice), listingId: l.channelListingId, wasCents: cents(l.wasPrice), oldCents: cents(l.lowestBefore), currency: l.currency, back: l.putBack as PutBack | null, ...(no.has(l.id) ? { state: 'REFUSED', words: no.get(l.id)! } : { state: waits.has(l.id) ? 'WAITS_BACK' : l.state, words: l.words ?? dearer(l, spots.get(l.channelListingId ?? '')) }) }))
    drafts.push({
      id: s.id, kind: 'SALE', when, name: s.name, how: { type: s.how as 'PERCENT', value: Number(s.value), currency: s.currency }, where, firstDay: first, lastDay: when === 'ENDED' && s.endedAt ? minDay(last, dayOf(s.endedAt, book.ctx.place.timeZone)) : last, parts, createdAt: s.createdAt,
      seen: s.updatedAt.toISOString(), ask: { name: s.name, how: s.how as SaleAsk['how'], value: s.how === 'PERCENT' ? Number(s.value) : cents(s.value)!, currency: s.currency, endsIn90: s.endsIn90, firstDay: first, lastDay: last ?? first, productIds: [...new Set(s.lines.flatMap((l) => l.productId ?? []))], where, own: when === 'PLANNED' ? typedPrices(s) : {} },
      actions: parts.some((p) => p.state === 'NOT_BACK') ? ['PUT_BACK'] : when === 'ENDED' ? ['AGAIN'] : when === 'RUNNING' ? ['END', 'CHANGE'] : parts.every((p) => wayOf(p.column.split(':')[0]) === 'BY_HAND') ? ['BY_HAND', 'CHANGE', 'END'] : ['CHANGE', 'END'],
    })
  }
  drafts.push(...typedSales(spots, today), ...volumes.map((v) => volumeRow(v, bySku, today)), ...changeGroups(changes, byProduct).map((g) => changeRow(g, byProduct, table, now)))
  for (const a of actions) {
    if (made.has(`action:${a.id}`)) continue
    const first = iso(a.event.startDate)!
    drafts.push({
      id: `event:${a.eventId}`, kind: 'EVENT', when: first > today ? 'PLANNED' : 'RUNNING', name: a.event.name, how: { type: a.action === 'PERCENT_OFF' ? 'PERCENT' : 'PRICE', value: Number(a.value), currency: a.action === 'PERCENT_OFF' ? null : table.master },
      where: table.columns.filter((c) => c.channel === 'AMAZON' && (!a.channel || a.channel === c.channel) && (!a.marketplace || a.marketplace === c.market)).map((c) => c.key), firstDay: first, lastDay: iso(a.event.endDate), createdAt: a.createdAt, ask: null, actions: ['END'],
      parts: [...spots.values()].filter((s) => s.column.channel === 'AMAZON' && !s.cell.off && (!a.channel || a.channel === 'AMAZON') && (!a.marketplace || a.marketplace === s.column.market) && (!a.productType || a.productType === s.row.type))
        .map((s) => ({ spot: s, productId: s.size.productId, sku: s.size.sku, column: s.key, saleCents: s.cell.normalCents === null ? null : a.action === 'PERCENT_OFF' ? Math.round(s.cell.normalCents * (1 - Number(a.value) / 100)) : cents(a.value), state: 'PLANNED', words: null })),
      code: first > today ? { code: 'PLANNED', words: 'An event. It starts by itself on Amazon' } : { code: 'NOT_SENT', words: 'An event that did not start. Make a sale of it' },
    })
  }

  const [soldLines, stock] = await Promise.all([soldIn(drafts, today, book.ctx), stockOf(drafts)])
  for (const d of drafts) d.where = inOrder(d.where)
  const rows = drafts.map((d): SaleRow => finish(d, { table, today, soldLines, stock, sold30: book.sold, drafts, money, column }))
  const rank = { RUNNING: 0, PLANNED: 1, ENDED: 2 }
  rows.sort((a, b) => rank[a.when] - rank[b.when] || (a.when === 'PLANNED' ? (a.firstDay ?? '').localeCompare(b.firstDay ?? '') : (b.lastDay ?? '9999').localeCompare(a.lastDay ?? '9999') * (a.when === 'RUNNING' ? -1 : 1)) || a.name.localeCompare(b.name))
  const count = (when: SaleRow['when']) => rows.filter((r) => r.when === when).length
  const lines = new Map(drafts.map((d) => [d.id, d.parts.map((p): SaleLineNow => ({
    listingId: p.listingId ?? p.spot?.cell.listingId ?? null, productId: p.productId, sku: p.sku, name: p.spot?.row.name ?? p.sku, colour: p.spot?.row.colour ?? null, size: p.spot?.size.size ?? null, where: placeWords(column, p.column), column: p.column,
    currency: p.currency ?? column.get(p.column)?.currency ?? null, wasCents: p.wasCents ?? p.spot?.cell.normalCents ?? null, saleCents: p.saleCents, oldCents: p.oldCents ?? null, nowCents: p.spot?.cell.priceCents ?? null, normalCents: p.spot?.cell.normalCents ?? null, state: p.state, words: p.words, back: p.back ?? null, pieces: (p.productId && stock.get(p.productId)) ?? null,
  }))]))
  return { lines, list: { rows, counts: { RUNNING: count('RUNNING'), PLANNED: count('PLANNED'), ENDED: count('ENDED') }, channels: channelWords(table), leftovers: await findLeftovers(now), money, at: now.toISOString() } }
}
/** A place in words: "Amazon IT", "Shopify". */
const placeWords = (columns: ReadonlyMap<string, PriceColumn>, key: string) => { const c = columns.get(key); return c ? [c.channelName, c.market === 'GLOBAL' ? '' : c.market].filter(Boolean).join(' ') : key.replace(':', ' ') }
const minDay = (a: string | null, b: string) => (a === null || b < a ? b : a)

/**
 * "Sent" and "on" say that Nexus gave the price to the queue. When the channel refused that very row, no buyer sees the sale: its words, by line.
 * A later price that was refused says nothing about a sale the channel took before.
 */
async function refusedSales(sales: ReadonlyArray<{ createdAt: Date; lines: ReadonlyArray<{ id: string; channelListingId: string | null; way: string; state: string; salePrice: unknown }> }>, spots: ReadonlyMap<string, Spot>): Promise<Map<string, string>> {
  const lines = sales.flatMap((s) => s.lines.flatMap((l) => { const send = spots.get(l.channelListingId ?? '')?.cell.send; return (l.way === 'AMAZON' || l.way === 'SHOPIFY') && (l.state === 'SENT' || l.state === 'ON') && send?.state === 'REFUSED' ? [{ ...l, since: s.createdAt, words: send.words ?? 'The channel did not take the price.' }] : [] }))
  if (!lines.length) return new Map()
  const taken = await prisma.outboundSyncQueue.findMany({ where: { channelListingId: { in: lines.map((l) => l.channelListingId!) }, syncType: 'PRICE_UPDATE', syncStatus: 'SUCCESS', createdAt: { gte: new Date(Math.min(...lines.map((l) => l.since.getTime()))) } }, select: { channelListingId: true, createdAt: true, payload: true } })
  const had = (l: (typeof lines)[number]) => taken.some((q) => { const p = q.payload as { price?: unknown; salePrice?: unknown } | null; return q.channelListingId === l.channelListingId && q.createdAt >= l.since && cents(l.way === 'AMAZON' ? p?.salePrice : p?.price) === cents(l.salePrice) })
  return new Map(lines.flatMap((l) => (had(l) ? [] : [[l.id, l.words] as const])))
}

function channelWords(table: PriceTable): SalesList['channels'] {
  const words: Record<string, string> = { AMAZON: 'starts and ends it by itself', EBAY: 'starts and ends it by itself', SHOPIFY: 'has no sale dates: we put the price in and take it back', ETSY: 'lets no app make a sale: we remind you, you do it by hand', WOOCOMMERCE: 'gets no sale from Nexus: we remind you, you do it by hand' }
  return [...new Set(table.columns.map((c) => c.channel))].map((channel) => ({ channel, way: wayOf(channel), words: words[channel] ?? '', held: channel === 'EBAY' && process.env.NEXUS_EBAY_MARKDOWN_LIVE !== '1' ? 'Nexus may not send discounts to eBay yet' : null }))
}

/**
 * The sale is over, and its listing was paused at that moment: the old price is kept in Nexus until the pause ends, and buyers still get the sale
 * price. The kept price must be the end of this very sale: it says that the sale is over (Amazon) or what is crossed out now (Shopify), and no
 * later sale had the price. Any other price that waits in a pause is no matter of it. Answers the lines.
 */
async function waitingBack(sales: ReadonlyArray<{ lines: ReadonlyArray<{ id: string; channelListingId: string | null; way: string; state: string; words: string | null; startedAt: Date | null; endedAt: Date | null }> }>, spots: ReadonlyMap<string, Spot>): Promise<Set<string>> {
  const all = sales.flatMap((s) => s.lines), over = all.filter((l) => (l.way === 'SHOPIFY' || l.way === 'AMAZON') && l.state === 'ENDED' && !!l.words && spots.get(l.channelListingId ?? '')?.cell.send?.state === 'HELD')
  if (!over.length) return new Set()
  const kept = await prisma.outboundSyncQueue.findMany({ where: { ...HELD_PRICE_ROWS, channelListingId: { in: over.map((l) => l.channelListingId!) } }, select: { channelListingId: true, payload: true } })
  const ends = (l: (typeof over)[number]) => kept.some((q) => { const p = (q.payload ?? {}) as { saleRemoved?: unknown }; return q.channelListingId === l.channelListingId && (l.way === 'AMAZON' ? p.saleRemoved === true : 'compareAtPrice' in p) })
  const later = (l: (typeof over)[number]) => all.some((x) => x.id !== l.id && x.channelListingId === l.channelListingId && x.startedAt !== null && l.endedAt !== null && x.startedAt >= l.endedAt)
  return new Set(over.filter((l) => ends(l) && !later(l)).map((l) => l.id))
}

/** The price without the sale fell to the sale price or under it while the sale runs: buyers would pay less without it. */
const dearer = (l: { state: string }, spot: Spot | undefined): string | null =>
  (l.state === 'ON' || l.state === 'SENT') && spot?.cell.sale && spot.cell.normalCents !== null && spot.cell.needs?.includes('SALE_HIGH')
    ? `The price without the sale is ${money(spot.cell.normalCents, spot.column.currency)} now: ${spot.cell.normalCents < spot.cell.sale.priceCents ? 'buyers pay more in the sale' : 'the sale takes nothing off'}. End it, or change the price.` : null

/** Sales typed on listings: one row for a product in its colour with the same days. */
function typedSales(spots: ReadonlyMap<string, Spot>, today: string): Draft[] {
  const groups = new Map<string, Draft>()
  for (const s of spots.values()) {
    const { cell } = s
    const typed = cell.sale && !cell.sale.saleId ? { cents: cell.sale.priceCents, first: cell.sale.from, last: cell.sale.until } : cell.next && !cell.next.name ? { cents: cell.next.priceCents, first: cell.next.from, last: cell.next.until } : null
    if (!typed || cell.off) continue
    const id = `typed:${s.row.key}|${typed.first ?? ''}|${typed.last ?? ''}`
    const known = groups.get(id)
    const part: Part = { spot: s, productId: s.size.productId, sku: s.size.sku, column: s.key, saleCents: typed.cents, state: 'SENT', words: null }
    if (known) { known.parts.push(part); known.listingIds!.push(cell.listingId); if (!known.where.includes(s.key)) known.where.push(s.key); if (known.how.value !== typed.cents / 100) known.how.value = null; continue }
    groups.set(id, { id, kind: 'TYPED', when: typed.first && typed.first > today ? 'PLANNED' : 'RUNNING', name: s.row.name, how: { type: 'PRICE', value: typed.cents / 100, currency: s.column.currency }, where: [s.key], firstDay: typed.first, lastDay: typed.last, createdAt: new Date(0), ask: null, actions: ['END'], parts: [part], listingIds: [cell.listingId] })
  }
  return [...groups.values()]
}

type Volume = Awaited<ReturnType<typeof prisma.ebayVolumePromotion.findMany>>[number]
function volumeRow(found: Volume, bySku: ReadonlyMap<string, { row: PriceRow; size: PriceSize }>, today: string): Draft {
  const v = { ...found, ...offerMoments(found, found.marketplace) }
  const key = `EBAY:${v.marketplace}`
  const tiers = (Array.isArray(v.tiers) ? v.tiers : []) as unknown as Array<{ minQty: number; percentOff: number }>
  const skus = (Array.isArray(v.skus) ? v.skus : []) as string[]
  const best = Math.max(0, ...tiers.map((t) => t.percentOff))
  // Its moments are midnight at the market: the last one is the first moment after the last day.
  const zone = zoneOfMarket(v.marketplace)
  const first = v.startDate && dayOf(v.startDate, zone)
  const last = v.endDate && dayOf(new Date(v.endDate.getTime() - 1), zone)
  const draft = !v.externalPromotionId && v.status !== 'ENDED'
  const when = v.status === 'ENDED' || (last && last < today) ? 'ENDED' : draft || (first && first > today) ? 'PLANNED' : 'RUNNING'
  return {
    id: `buymore:${v.id}`, kind: 'BUY_MORE', when, name: v.name, how: { type: 'TIERS', value: tiers[0]?.percentOff ?? null, currency: null, tiers }, where: [key], firstDay: first, lastDay: last, createdAt: v.createdAt, ask: null,
    actions: when === 'ENDED' ? [] : draft ? ['CHANGE'] : ['END'], ...(draft ? { code: { code: 'DRAFT' as const, words: v.lastSyncError ?? 'Not sent to eBay yet' } } : {}),
    parts: skus.flatMap((sku): Part[] => { const p = bySku.get(sku); const cell = p?.size.cells[key]; return p && cell ? [{ spot: { ...p, key, column: null as never, cell }, productId: p.size.productId, sku, column: key, saleCents: cell.normalCents === null ? null : Math.round(cell.normalCents * (1 - best / 100)), state: 'SENT', words: null }] : [{ spot: null, productId: p?.size.productId ?? null, sku, column: key, saleCents: null, state: 'SENT', words: null }] }),
  }
}

type Change = Awaited<ReturnType<typeof prisma.scheduledProductChange.findMany>>[number]
/** Sizes of one product that change on the same day are one row, in the order of their sizes. */
function changeGroups(changes: readonly Change[], byProduct: ReadonlyMap<string, { row: PriceRow; size: PriceSize }>): Change[][] {
  const groups = new Map<string, Change[]>()
  for (const c of changes) { const key = `${byProduct.get(c.productId)?.row.key ?? c.productId}|${dayOf(c.scheduledFor, 'Europe/Rome')}|${c.status}`; groups.set(key, [...(groups.get(key) ?? []), c]) }
  const rank = (c: Change) => { const p = byProduct.get(c.productId); return p ? p.row.sizes.indexOf(p.size) : 0 }
  return [...groups.values()].map((g) => g.sort((a, b) => rank(a) - rank(b)))
}
/** "€54.90 → €60.00" of one size, or the lowest and the highest of many. */
function range(mine: ReadonlyArray<{ from: number | null; to: number | null }>): Pick<SaleRow['how'], 'fromCents' | 'toCents' | 'fromMost' | 'toMost'> {
  const ends = (values: Array<number | null>): [number | null, number | undefined] => { const known = values.filter((v): v is number => v !== null); if (!known.length) return [null, undefined]; const [low, high] = [Math.min(...known), Math.max(...known)]; return [low, high > low ? high : undefined] }
  const [[fromCents, fromMost], [toCents, toMost]] = [ends(mine.map((m) => m.from)), ends(mine.map((m) => m.to))]
  return { fromCents, toCents, ...(fromMost === undefined ? {} : { fromMost }), ...(toMost === undefined ? {} : { toMost }) }
}
function changeRow(group: readonly Change[], byProduct: ReadonlyMap<string, { row: PriceRow; size: PriceSize }>, table: PriceTable, now: Date): Draft {
  const c = group[0]
  const mine = group.map((one) => {
    const p = byProduct.get(one.productId)
    const payload = (one.payload ?? {}) as { basePrice?: number; adjustPercent?: number }
    const from = p?.size.masterCents ?? null
    const to = typeof payload.basePrice === 'number' ? cents(payload.basePrice) : from !== null && typeof payload.adjustPercent === 'number' ? Math.round(from * (1 + payload.adjustPercent / 100)) : null
    const cells = Object.entries(p?.size.cells ?? {}).filter(([, cell]) => !cell.off)
    // Only markets that follow the master get the new price; the others keep their own, and that is said.
    return { one, p, from, to, cells, follow: cells.filter(([key, cell]) => cell.follows && table.columns.find((col) => col.key === key)!.currency === table.master) }
  })
  const places = (list: Array<Array<[string, PriceCell]>>) => new Set(list.flatMap((cells) => cells.map(([key]) => key)))
  const follow = places(mine.map((m) => m.follow)), keep = [...places(mine.map((m) => m.cells))].filter((key) => !follow.has(key)).length
  const done = c.status === 'APPLIED'
  const first = dayOf(c.scheduledFor, 'Europe/Rome')
  const stays = keep ? ` ${keep} ${keep === 1 ? 'market keeps its' : 'markets keep their'} own price.` : ''
  return {
    id: `change:${c.id}`, kind: 'PRICE_CHANGE', when: done || c.status === 'FAILED' ? 'ENDED' : 'PLANNED', name: mine[0].p?.row.name ?? 'A product that is gone', how: { type: 'FROM_TO', value: null, currency: table.master, ...range(mine) }, where: [...follow], firstDay: first, lastDay: null, createdAt: c.createdAt, ask: null,
    actions: done || c.status === 'FAILED' ? [] : ['CHANGE', 'END'], changeIds: group.map((g) => g.id), productIds: group.map((g) => g.productId), toCents: mine.map((m) => m.to), own: mine.flatMap((m) => m.p?.row ?? []),
    parts: mine.flatMap((m) => m.follow.map(([key, cell]) => ({ spot: { ...m.p!, key, column: null as never, cell }, productId: m.one.productId, sku: m.p!.size.sku, column: key, saleCents: m.to, state: 'PLANNED', words: null }))),
    code: c.status === 'FAILED' ? { code: 'NOT_SENT', words: c.error ?? 'It did not work.' } : c.status === 'UNKNOWN' ? { code: 'NOT_SENT', words: 'Nobody knows if it was done. Look at the price.' } : done ? { code: 'ENDED', words: `Done.${stays}` } : { code: 'PLANNED', words: `Waits for its day${c.scheduledFor < now ? ', it is due' : ''}.${stays}` },
  }
}

const spotKey = (productId: string, channel: string, market: string) => `${productId}|${channel}|${market === 'GLOBAL' ? '*' : market}`
/** The pieces sold, for every day a sale of the list needs. One read for all rows. */
async function soldIn(drafts: readonly Draft[], today: string, ctx: Parameters<typeof readSales>[1]): Promise<Map<string, Array<{ day: string; pieces: number }>>> {
  const firsts = drafts.filter((d) => d.when !== 'PLANNED' && d.firstDay && d.kind !== 'PRICE_CHANGE').map((d) => addDays(d.firstDay!, -Math.max(1, daysBetween(d.firstDay!, minDay(d.lastDay, today)) + 1)))
  const out = new Map<string, Array<{ day: string; pieces: number }>>()
  if (!firsts.length) return out
  const from = [...firsts].sort()[0]
  const floor = addDays(today, -400)
  const lines: SaleLine[] = await readSales(rangeOfDays(from < floor ? floor : from, today, ctx.place.timeZone), ctx)
  for (const l of lines) {
    if (!l.productId) continue
    for (const key of [spotKey(l.productId, l.channel, l.market), spotKey(l.productId, l.channel, 'GLOBAL')]) { const list = out.get(key); if (list) list.push({ day: l.day, pieces: l.pieces }); else out.set(key, [{ day: l.day, pieces: l.pieces }]) }
  }
  return out
}

async function stockOf(drafts: readonly Draft[]): Promise<Map<string, number>> {
  const products = new Map(drafts.filter((d) => d.when !== 'ENDED' && (d.kind === 'SALE' || d.kind === 'TYPED')).flatMap((d) => d.parts.flatMap((p) => (p.productId ? [[p.productId, p.sku] as const] : []))))
  const atp = await resolveAtp({ products: [...products].map(([id, sku]) => ({ id, sku })) })
  return new Map([...atp].map(([id, a]) => [id, Math.max(0, a.totalAvailable)]))
}

function finish(d: Draft, at: { table: PriceTable; today: string; soldLines: Map<string, Array<{ day: string; pieces: number }>>; stock: Map<string, number>; sold30: ReadonlyMap<string, number>; drafts: readonly Draft[]; money: boolean; column: Map<string, PriceColumn> }): SaleRow {
  const { parts, own, createdAt: _createdAt, code, ...row } = d
  const families = new Map((own ?? parts.flatMap((p) => p.spot?.row ?? [])).map((r) => [r.key, r] as const))
  const ids = [...new Set(d.productIds ?? parts.flatMap((p) => p.productId ?? []))]
  const end = minDay(d.lastDay, at.today)
  const length = d.firstDay && d.lastDay ? daysBetween(d.firstDay, d.lastDay) + 1 : null
  const place = (key: string) => placeWords(at.column, key)

  let sold: SaleRow['sold'] = null
  if (d.when !== 'PLANNED' && d.firstDay && d.kind !== 'PRICE_CHANGE') {
    const span = daysBetween(d.firstDay, end) + 1
    const before = addDays(d.firstDay, -span)
    sold = { pieces: 0, before: 0 }
    for (const key of new Set(parts.flatMap((p) => (p.productId ? [spotKey(p.productId, p.column.split(':')[0], p.column.split(':')[1])] : [])))) {
      for (const l of at.soldLines.get(key) ?? []) { if (l.day >= d.firstDay && l.day <= end) sold.pieces += l.pieces; else if (l.day >= before && l.day < d.firstDay) sold.before += l.pieces }
    }
  }

  const margins = parts.flatMap((p) => {
    const facts = p.spot && p.spot.cell.parts !== null ? at.table.parts[p.spot.cell.parts] : null
    const keep = facts && p.saleCents ? keepOf(p.saleCents, facts) : null, floor = p.spot?.cell.floorCents ?? null
    return keep ? [{ margin: keep.margin, name: p.spot!.row.name, where: place(p.column), under: (floor !== null && p.saleCents! < floor) || losesMoney(keep) }] : []
  })
  const low = margins.length ? margins.reduce((a, b) => (b.margin < a.margin ? b : a)) : null

  let stock: SaleRow['stock'] = null
  if (d.when !== 'ENDED' && (d.kind === 'SALE' || d.kind === 'TYPED') && d.lastDay) {
    const left = Math.max(1, daysBetween(d.when === 'RUNNING' ? at.today : d.firstDay ?? at.today, d.lastDay) + 1)
    stock = { here: ids.reduce((s, id) => s + (at.stock.get(id) ?? 0), 0), needed: Math.ceil(ids.reduce((s, id) => s + (at.sold30.get(id) ?? 0), 0) / 30 * left) }
  }
  const mine = new Set(parts.flatMap((p) => p.spot?.cell.listingId ?? []))
  const others = d.when === 'ENDED' || d.kind === 'PRICE_CHANGE' ? [] : at.drafts.filter((o) => o !== d && o.when !== 'ENDED' && o.kind !== 'PRICE_CHANGE' && overlaps({ first: d.firstDay ?? at.today, last: d.lastDay }, { first: o.firstDay ?? at.today, last: o.lastDay }) && o.parts.some((p) => p.spot && mine.has(p.spot.cell.listingId)))
  return {
    ...row, whereNames: d.where.map(place), products: [...families.values()].slice(0, 3).map((r) => ({ key: r.key, name: r.name, colour: r.colour, photo: r.photo })), productCount: families.size, sizes: ids.length,
    day: d.when === 'RUNNING' ? (d.firstDay ? daysBetween(d.firstDay, at.today) + 1 : null) : d.when === 'PLANNED' ? (d.firstDay ? daysBetween(at.today, d.firstDay) : null) : d.lastDay ? daysBetween(d.lastDay, at.today) : null, days: length,
    sold, stock, overlaps: [...new Set(others.map((o) => o.name))], lowest: at.money && low ? { margin: low.margin, name: low.name, where: low.where } : null,
    problems: parts.filter((p) => p.words && ['REFUSED', 'NOT_BACK', 'WAITS_BACK', 'SENT', 'ON'].includes(p.state)).slice(0, 50).map((p) => ({ sku: p.sku, where: place(p.column), words: p.words! })),
    state: code ?? stateOf(d, parts, stock, at.money && margins.some((m) => m.under)),
  }
}

/** The one word a sale has in the list: what needs a person first. Exported for its test. */
export function stateOf(d: Pick<Draft, 'when' | 'kind' | 'createdAt'>, parts: ReadonlyArray<Pick<Part, 'state' | 'column' | 'words'>>, stock: SaleRow['stock'], under: boolean): SaleRow['state'] {
  const n = (state: string) => parts.filter((p) => p.state === state).length
  const live = new Set(parts.filter((p) => p.state === 'SENT' || p.state === 'ON').map((p) => p.column)).size
  const refused = n('REFUSED')
  if (n('NOT_BACK')) return { code: 'NOT_BACK', words: `${n('NOT_BACK')} ${n('NOT_BACK') === 1 ? 'price' : 'prices'} not back` }
  const waitsBack = n('WAITS_BACK')
  if (waitsBack) return { code: 'NOT_BACK', words: `${waitsBack} ${waitsBack === 1 ? 'price not back: its listing is' : 'prices not back: their listings are'} paused` }
  if (d.when === 'ENDED') return { code: 'ENDED', words: refused === parts.length && parts.length ? 'Nothing was sent' : 'Every price is back' }
  if (parts.length && refused === parts.length) return { code: 'NOT_SENT', words: parts[0].words ?? 'The channel did not take it' }
  if (parts.length && parts.every((p) => wayOf(p.column.split(':')[0]) === 'BY_HAND')) return { code: 'BY_HAND', words: d.when === 'PLANNED' ? 'We remind you on the day' : 'Do it by hand today' }
  // It runs, and prices of it still wait: the sending stopped in the middle, and the next run of the clock goes on with them.
  const waiting = d.when === 'RUNNING' && d.kind === 'SALE' ? parts.filter((p) => p.state === 'PLANNED' && wayOf(p.column.split(':')[0]) !== 'BY_HAND').length : 0
  if (waiting && !live) return { code: 'NOT_SENT', words: 'Not sent yet. Nexus tries again by itself' }
  if (waiting) return { code: 'NOT_SENT', words: `Live on ${live}. ${waiting} ${waiting === 1 ? 'price is' : 'prices are'} not sent yet, Nexus tries again by itself` }
  if (stock && stock.needed > stock.here) return { code: 'STOCK_SHORT', words: `${stock.here} here, about ${stock.needed} needed` }
  if (d.when === 'PLANNED') return { code: 'PLANNED', words: stock ? `Stock is enough: ${stock.here}` : 'Waits for its day' }
  if (under) return { code: 'UNDER_FLOOR', words: d.kind !== 'SALE' ? 'Typed on the product' : `You said yes to this on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' }).format(d.createdAt)}` }
  return { code: 'LIVE', words: refused ? `Live on ${live}. ${refused} ${refused === 1 ? 'price was' : 'prices were'} not taken` : `Live on ${live}` }
}
