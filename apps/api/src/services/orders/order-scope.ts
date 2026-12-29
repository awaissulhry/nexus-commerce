/**
 * Which orders a list of orders shows, and in which order: ONE reading of the question, for the page, its numbers, its
 * filter buttons, its export and Claude's tools. A filter that stands only in one of them is how a file came to hold other
 * rows than the screen.
 *
 *   dates      "2026-12-24" is that whole day on the clock of the business; a full moment (…T08:00:00Z) is that moment
 *   search     order number, buyer, e-mail, SKU, product title, tracking number (there and back), return number
 *   returns    `hasReturn` = a return is open; `hasRefund` = money went back, by a refund of Nexus or a record of the channel.
 *              Both stand in the `where`: a filter after the page is cut makes every total wrong.
 */
import { Prisma } from '@prisma/client'
import { likeEscaped } from '../../lib/like-pattern.js'
import { SHIP_BY_TIME_ZONE, zoneMidnight } from '../fulfillment/ship-by-urgency.js'

type Where = Prisma.OrderWhereInput
type Query = Record<string, unknown>

export function safeNum(v: unknown, fallback?: number): number | undefined {
  if (v == null) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}
export function csvParam(v: unknown): string[] | undefined {
  if (typeof v !== 'string' || !v || v === 'ALL') return undefined
  return v.split(',').map((s) => s.trim()).filter(Boolean)
}
const word = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Cancelled, paid back or sent back: not in "All" of the old list. */
export const NOT_SOLD = ['CANCELLED', 'REFUNDED', 'RETURNED'] as const
export const OPEN_RETURN = ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTING'] as const
/** A sale in Italy that must have an invoice, and has none. */
export const NO_INVOICE_WHERE: Where = { marketplace: 'IT', status: { in: ['PROCESSING', 'SHIPPED', 'PARTIALLY_SHIPPED', 'DELIVERED'] }, fiscalInvoice: null }
/** Money went back to the buyer. */
export const PAID_BACK_WHERE: Where = { OR: [{ financialTransactions: { some: { transactionType: 'Refund' } } }, { returns: { some: { refunds: { some: { channelStatus: 'POSTED' } } } } }] }

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/
/** The first moment of a day (`plusDays` later), or the moment itself; null = not a date. */
export function momentOf(value: unknown, timeZone: string, plusDays = 0): Date | null {
  const text = word(value)
  const day = DAY_KEY.exec(text)
  if (day) return zoneMidnight(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + plusDays, timeZone)
  const at = text ? new Date(text) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
/** From–to on the day the buyer ordered. A last DAY is counted whole; a last moment is the last one counted. */
export function orderedBetween(from: unknown, to: unknown, timeZone: string): Prisma.DateTimeNullableFilter | null {
  const first = momentOf(from, timeZone)
  const wholeDay = DAY_KEY.test(word(to))
  const last = momentOf(to, timeZone, wholeDay ? 1 : 0)
  if (!first && !last) return null
  return { ...(first ? { gte: first } : {}), ...(last ? (wholeDay ? { lt: last } : { lte: last }) : {}) }
}

/** `%`, `_` and `\` are signs in what a person types, never wildcards. */
const like = (text: string) => ({ contains: likeEscaped(text), mode: 'insensitive' as const })
/** The name on the parcel, under the keys that the channels and a person's correction use (ship-to.ts). */
const onParcel = (text: string): Where[] => {
  const has = (key: string) => ({ path: [key], string_contains: likeEscaped(text), mode: 'insensitive' as const })
  return [['shippingAddress', 'fullName'], ['shippingAddress', 'name'], ['shippingAddress', 'Name'], ['shippingAddressOverride', 'name']].map(([column, key]): Where => ({ [column]: has(key) }))
}
/** Every place an order can be found by; null = nothing is searched. */
export function searchWhere(q: unknown): Where | null {
  const text = word(q).slice(0, 100)
  if (!text) return null
  // People type the number of a shop order as they see it: "#1482".
  const number = text.replace(/^#/, '')
  return {
    OR: [
      { channelOrderId: like(number) }, { customerName: like(text) }, { customerEmail: like(text) },
      // eBay gives a nickname as the buyer, Shopify the one who paid: the name a person reads stands on the parcel.
      ...onParcel(text),
      { shopifyMetadata: { path: ['name'], string_contains: text } },
      { items: { some: { OR: [{ sku: like(text) }, { orderedSku: like(text) }, { product: { name: like(text) } }] } } },
      { shipments: { some: { trackingNumber: like(text), deletedAt: null } } },
      { returns: { some: { OR: [{ rmaNumber: like(text) }, { returnTrackingNumber: like(text) }] } } },
    ],
  }
}

const PRESET_DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }
const TYPES: Record<string, Where> = {
  PRIME: { isPrime: true },
  BUSINESS: { amazonMetadata: { path: ['IsBusinessOrder'], equals: true } },
  // A buyer of another channel has no mark at all: "not business" must hold for an empty one too, and a plain NOT drops those.
  STANDARD: { AND: [{ OR: [{ isPrime: false }, { isPrime: null }] }, { OR: [{ amazonMetadata: { equals: Prisma.DbNull } }, { amazonMetadata: { path: ['IsBusinessOrder'], equals: Prisma.DbNull } }, { amazonMetadata: { path: ['IsBusinessOrder'], not: true } }] }] },
}
const abandonedAfterDays = () => { const days = Number(process.env.NEXUS_AWAITING_PRICE_ABANDONMENT_DAYS ?? 60); return Number.isFinite(days) && days > 0 ? Math.trunc(days) : 60 }

/** The filters every number of a list shares: all of them but the state (that is what the numbers count). */
export function orderFilters(q: Query, timeZone = SHIP_BY_TIME_ZONE, now = new Date()): Where[] {
  const all: Where[] = [{ deletedAt: q.deleted === 'true' ? { not: null } : null }]
  const add = (where: Where | null | undefined | false) => { if (where) all.push(where) }
  const channels = csvParam(q.channel)
  add(channels?.length && { channel: { in: channels as never } })
  const markets = csvParam(q.marketplace)
  add(markets?.length && { marketplace: { in: markets } })
  const methods = csvParam(q.fulfillment)
  add(methods?.length && { fulfillmentMethod: { in: methods } })
  add(word(q.customerEmail) && { customerEmail: like(word(q.customerEmail)) })
  const preset = PRESET_DAYS[word(q.dateRange)]
  const between = orderedBetween(word(q.dateFrom) || (preset ? new Date(now.getTime() - preset * 86_400_000).toISOString() : ''), q.dateTo, timeZone)
  add(between && { purchaseDate: between })
  const types = (csvParam(q.orderType) ?? []).flatMap((type) => TYPES[type] ?? [])
  add(types.length && { OR: types })
  add(searchWhere(q.search))
  if (q.awaitingPrice === 'true' || q.abandonedAwaitingPrice === 'true') {
    // Amazon keeps the price of an order back for a while; after some weeks it never comes, and a person types it.
    const cutoff = new Date(now.getTime() - abandonedAfterDays() * 86_400_000)
    add({ channel: 'AMAZON', totalPrice: 0, items: { some: { quantity: { gt: 0 } } }, purchaseDate: q.awaitingPrice === 'true' ? { gte: cutoff } : { lt: cutoff } })
  }
  const tags = csvParam(q.tags)
  add(tags?.length && { tags: { some: { tagId: { in: tags } } } })
  const reviews = csvParam(q.reviewStatus)
  add(reviews?.length && { reviewRequests: { some: { status: { in: reviews as never } } } })
  add(q.reviewEligible === 'true' && { deliveredAt: { not: null }, reviewRequests: { none: {} }, returns: { none: { status: { in: [...OPEN_RETURN] } } } })
  if (q.hasReturn === 'true') add({ returns: { some: { status: { in: [...OPEN_RETURN] } } } })
  if (q.hasReturn === 'false') add({ returns: { none: { status: { in: [...OPEN_RETURN] } } } })
  if (q.hasRefund === 'true') add(PAID_BACK_WHERE)
  if (q.hasRefund === 'false') add({ financialTransactions: { none: { transactionType: 'Refund' } }, returns: { none: { refunds: { some: { channelStatus: 'POSTED' } } } } })
  return all
}

export interface OrderListScope { where: Where; orderBy: Prisma.OrderOrderByWithRelationInput[]; page: number; pageSize: number }

/** The list's filters, sort and paging from its query string. */
export function orderListScope(q: Query, timeZone = SHIP_BY_TIME_ZONE, now = new Date()): OrderListScope {
  const page = Math.max(1, Math.floor(safeNum(q.page, 1) ?? 1))
  const pageSize = Math.min(500, Math.max(1, Math.floor(safeNum(q.pageSize, 50) ?? 50)))
  // "ALL" says that a person chose the tab All; as no state at all it leaves out what is not sold any more.
  const states = csvParam(q.status)?.filter((state) => state !== 'ALL')
  const state: Where = q.noInvoice === 'true' ? NO_INVOICE_WHERE : { status: states?.length ? { in: states as never } : { notIn: [...NOT_SOLD] } }
  const dir = q.sortDir === 'asc' ? 'asc' as const : 'desc' as const
  const sorts: Record<string, Prisma.OrderOrderByWithRelationInput[]> = {
    createdAt: [{ createdAt: dir }], updatedAt: [{ updatedAt: dir }], totalPrice: [{ totalPrice: dir }], customer: [{ customerName: dir }], channel: [{ channel: dir }, { marketplace: 'asc' }], status: [{ status: dir }], purchaseDate: [{ purchaseDate: dir }],
  }
  // The id last: rows with the same value keep their place, so no order stands on two pages and none on neither.
  return { where: { AND: [...orderFilters(q, timeZone, now), state] }, orderBy: [...(sorts[word(q.sortBy)] ?? sorts.purchaseDate), { id: dir }], page, pageSize }
}
