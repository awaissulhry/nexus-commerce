/**
 * Every size of every product: sold, sent back and days of stock, side by side.
 *
 *   sold       pieces of the last 30 days with today, by the one rule of sales (definition.ts)
 *   sent back  pieces the buyers sent back in the last 90 days, of the pieces sold in them; a refused return did not come back
 *   stock for  free pieces here and at Amazon, over the pieces sold a day in the last 30 days. Nothing sold = no number
 *   coming     open deliveries and purchase orders (services/atp.service.ts), with the day and how late they are
 *
 * "Comes back often" and "gone in 7 days" need enough pieces before they speak: one piece of three is no news.
 */
import prisma from '../../db.js'
import { resolveAtp, type ProductAtp } from '../atp.service.js'
import { shipToOf } from '../orders/ship-to.js'
import { reasonOf } from '../returns/desk/reasons.js'
import { compareSizes, returnFitDirection, sizeKey } from '../reviews/review-fit.js'
import { marketOf, type SaleLine } from './definition.js'
import { addDays, dayOf, daysBetween, rangeOfDays } from './period.js'
import { readProducts, sharedSku, type ProductInfo } from './products.js'
import { readSales, readingContext, type Reading } from './sales.js'

export const SOLD_DAYS = 30
export const BACK_DAYS = 90
const SOON_DAYS = 7
const MIN_SOLD_FOR_STOCK = 3
const MIN_SOLD_FOR_BACK = 8
const MIN_BACK = 3

export interface Coming { pieces: number; day: string | null; lateDays: number; order: { id: string; number: string } | null }
export interface SizeCell {
  productId: string
  sku: string
  size: string | null
  sold: number
  salesEur: number
  soldLong: number
  back: number
  /** Percent of the pieces of 90 days; null below 8 pieces. */
  backPercent: number | null
  backOften: boolean
  /** What most of these buyers said about the fit. */
  backWhy: 'small' | 'large' | null
  stock: number
  /** null: nothing sold in 30 days, so nobody can say. */
  stockDays: number | null
  soonGone: boolean
  coming: Coming | null
  costKnown: boolean
  /** Stock × cost; null without a cost. */
  stockEur: number | null
}
export interface SizeRow { groupId: string; name: string; colour: string | null; sku: string; photo: string | null; brand: string | null; type: string | null; sold: number; cells: SizeCell[] }
export interface SizeMap { rows: SizeRow[]; /** Rows that share their sizes stand under one head. */ scales: Array<{ sizes: string[]; groupIds: string[] }> }

const percent = (part: number, of: number) => (of > 0 ? Math.round((part / of) * 1000) / 10 : 0)

export function comingOf(atp: ProductAtp | undefined, today: string): Coming | null {
  if (!atp) return null
  const day = (at: Date | string | null | undefined) => (at ? new Date(at).toISOString().slice(0, 10) : null)
  const parts = [
    ...atp.openShipments.filter((s) => s.countsAsSupply && s.remainingUnits > 0).map((s) => ({ pieces: s.remainingUnits, day: day(s.expectedAt), order: null as Coming['order'] })),
    ...atp.openPurchaseOrders.filter((p) => p.countsAsSupply && p.remainingUnits > 0).map((p) => ({ pieces: p.remainingUnits, day: day(p.expectedAt), order: { id: p.purchaseOrderId, number: p.poNumber } })),
  ].sort((a, b) => (a.day ?? '9999').localeCompare(b.day ?? '9999'))
  if (!parts.length) return null
  const first = parts[0]
  return { pieces: parts.reduce((s, p) => s + p.pieces, 0), day: first.day, lateDays: first.day && first.day < today ? daysBetween(first.day, today) : 0, order: first.order ?? parts.find((p) => p.order)?.order ?? null }
}

interface Back { productId: string; pieces: number; why: string | null }

/** Pure: the cells of all sizes, from the lines of 90 days, the returns and the stock. */
export function buildSizeMap(input: { products: readonly ProductInfo[]; lines: readonly SaleLine[]; backs: readonly Back[]; atp: ReadonlyMap<string, ProductAtp>; today: string }): SizeMap {
  const from30 = addDays(input.today, 1 - SOLD_DAYS)
  const sold = new Map<string, { short: number; eur: number; long: number }>()
  for (const l of input.lines) {
    if (!l.productId) continue
    const s = sold.get(l.productId) ?? { short: 0, eur: 0, long: 0 }
    sold.set(l.productId, s)
    s.long += l.pieces
    if (l.day >= from30) { s.short += l.pieces; s.eur += l.netEur ?? 0 }
  }
  const backs = new Map<string, { pieces: number; small: number; large: number }>()
  for (const b of input.backs) {
    const s = backs.get(b.productId) ?? { pieces: 0, small: 0, large: 0 }
    backs.set(b.productId, s)
    s.pieces += b.pieces
    const way = returnFitDirection(b.why)
    if (way === 'small' || way === 'large') s[way] += b.pieces
  }
  const groups = new Map<string, ProductInfo[]>()
  for (const p of input.products) groups.set(p.groupId, [...(groups.get(p.groupId) ?? []), p])
  const rows = [...groups].map(([groupId, all]): SizeRow => {
    const long = all.map((p) => ({ id: p.id, sold: sold.get(p.id)?.long ?? 0, back: backs.get(p.id)?.pieces ?? 0 }))
    const sum = long.reduce((s, x) => ({ sold: s.sold + x.sold, back: s.back + x.back }), { sold: 0, back: 0 })
    const cells = all.map((p, i): SizeCell => {
      const [s, b, atp] = [sold.get(p.id) ?? { short: 0, eur: 0, long: 0 }, backs.get(p.id), input.atp.get(p.id)]
      const stock = Math.max(0, atp?.totalAvailable ?? 0)
      const stockDays = s.short > 0 ? Math.floor(stock / (s.short / SOLD_DAYS)) : null
      const back = b?.pieces ?? 0
      const backPercent = s.long >= MIN_SOLD_FOR_BACK ? percent(back, s.long) : null
      const others = percent(sum.back - long[i].back, sum.sold - long[i].sold)
      return {
        productId: p.id, sku: p.sku, size: p.size, sold: s.short, salesEur: s.eur, soldLong: s.long, back, backPercent,
        backOften: backPercent !== null && back >= MIN_BACK && backPercent >= 15 && backPercent >= others * 1.5,
        backWhy: !b || b.small === b.large ? null : b.small > b.large ? 'small' : 'large',
        stock, stockDays, soonGone: stockDays !== null && stockDays <= SOON_DAYS && s.short >= MIN_SOLD_FOR_STOCK, coming: comingOf(atp, input.today),
        costKnown: p.costCents !== null, stockEur: p.costCents === null ? null : p.costCents * stock,
      }
    }).sort((a, b) => (a.size && b.size ? compareSizes(a.size, b.size) : a.sku.localeCompare(b.sku)))
    const [first] = all
    return { groupId, name: first.name, colour: first.colour, sku: sharedSku(all.map((p) => p.sku)), photo: all.find((p) => p.photo)?.photo ?? null, brand: first.brand, type: first.type, sold: cells.reduce((s, c) => s + c.sold, 0), cells }
  }).sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name) || (a.colour ?? '').localeCompare(b.colour ?? ''))
  return { rows, scales: scalesOf(rows) }
}

/** One head holds at most this many sizes; a product with more of its own stands under a head of its own. */
const MAX_COLUMNS = 8
/** Rows with mostly the same sizes share one head: S to 3XL, 48 to 58, 40 to 45. */
export function scalesOf(rows: readonly SizeRow[]): SizeMap['scales'] {
  const scales: Array<{ keys: Map<string, string>; groupIds: string[] }> = []
  for (const row of rows) {
    const own = new Map(row.cells.filter((c) => c.size).map((c) => [sizeKey(c.size!), c.size!]))
    if (!own.size) continue
    const fits = scales.find(({ keys }) => {
      const same = [...own.keys()].filter((k) => keys.has(k)).length
      return same * 2 >= Math.min(own.size, keys.size) && keys.size + own.size - same <= Math.max(MAX_COLUMNS, keys.size, own.size)
    })
    if (fits) { for (const [k, v] of own) if (!fits.keys.has(k)) fits.keys.set(k, v); fits.groupIds.push(row.groupId) }
    else scales.push({ keys: own, groupIds: [row.groupId] })
  }
  return scales.map((s) => ({ sizes: [...s.keys.values()].sort(compareSizes), groupIds: s.groupIds }))
}

/** The market of the order it belongs to, by the rule of the sales; without an order what the return itself says. */
function marketOfReturn(back: { marketplace: string | null; order: { marketplace: string | null; shippingAddress: unknown; shippingAddressOverride: unknown } | null }): string {
  if (!back.order) return marketOf(back.marketplace, null)
  const country = shipToOf(back.order).countryCode
  return marketOf(back.order.marketplace, country === 'GB' ? 'UK' : country)
}

/** Every product that can be sold (a size, or a product without sizes), with its last 90 days. */
export async function readSizeMap(opts: { ctx?: Reading; filter?: { channels: readonly string[]; markets: readonly string[] }; now?: Date; /** Returns › Why they come back looks at 30 days or a year too. */ backDays?: number } = {}): Promise<SizeMap & { today: string; lines: SaleLine[]; products: Map<string, ProductInfo> }> {
  const ctx = opts.ctx ?? (await readingContext())
  const filter = opts.filter ?? { channels: [], markets: [] }
  const today = dayOf(opts.now ?? new Date(), ctx.place.timeZone)
  const range = rangeOfDays(addDays(today, 1 - (opts.backDays ?? BACK_DAYS)), today, ctx.place.timeZone)
  const [sellable, all, items, settings] = await Promise.all([
    prisma.product.findMany({ where: { deletedAt: null, status: 'ACTIVE', isParent: false, children: { none: {} } }, select: { id: true, sku: true } }),
    readSales(range, ctx, filter.channels),
    prisma.returnItem.findMany({
      where: { productId: { not: null }, return: { status: { not: 'REJECTED' }, OR: [{ requestedAt: { gte: range.from } }, { requestedAt: null, createdAt: { gte: range.from } }], ...(filter.channels.length ? { channel: { in: [...filter.channels] } } : {}) } },
      select: { productId: true, quantity: true, return: { select: { channel: true, marketplace: true, reason: true, reasonId: true, buyerComment: true, order: { select: { marketplace: true, shippingAddress: true, shippingAddressOverride: true } } } } },
    }),
    prisma.returnSettings.findFirst({ select: { reasonWords: true } }),
  ])
  const lines = filter.markets.length ? all.filter((l) => filter.markets.includes(l.market)) : all
  // Sold and sent back must be of the same market: else a small market gets the returns of all (266.7 % for the UK, 25 December 2026).
  const backs = filter.markets.length ? items.filter((i) => filter.markets.includes(marketOfReturn(i.return))) : items
  const ids = [...new Set([...sellable.map((p) => p.id), ...lines.map((l) => l.productId).filter((id): id is string => !!id)])]
  const [products, atp] = await Promise.all([readProducts(ids), resolveAtp({ products: sellable })])
  const wanted = new Set(ids)
  const map = buildSizeMap({
    products: [...products.values()].filter((p) => wanted.has(p.id)), lines, atp, today,
    // One reading of the reasons for Insights, Reviews and Returns: what a person corrected counts here too.
    backs: backs.map((i) => { const why = reasonOf(i.return, (settings?.reasonWords ?? {}) as Record<string, string>); return { productId: i.productId!, pieces: i.quantity, why: why === 'small' ? 'too small' : why === 'large' ? 'too large' : null } }),
  })
  return { ...map, today, lines, products }
}
