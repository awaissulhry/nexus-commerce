/**
 * The money of an order's lines, from the stored rows: @nexus/shared/order-lines says what a line is worth and what the
 * buyer paid; this file brings it what each channel recorded about discounts and shipping, and says the same rule in SQL.
 *
 * NO reader multiplies `OrderItem.price` by the quantity itself: for eBay the price is already the price of the whole line
 * (order-line-money.guard.vitest.test.ts fails on a new one).
 *
 * Where a discount and the shipping come from:
 *   Amazon   on each line: ItemPrice, PromotionDiscount, ShippingPrice, ShippingDiscount (v0 order items, stored as sent)
 *   eBay     on each line: the sum of its discounts. The shipping is not stored: what was paid on top has no name
 *   Shopify  on each line: discount_allocations; on the order: shipping_lines, less a code for free shipping
 *   Etsy     on the order: the shipping. A discount has no line
 *   others   nothing: the order's total alone
 */
import { Prisma } from '@prisma/client'
import { lineValues, paidOrder, partCents, pieceCents, type OrderLineRead, type PaidOrder } from '@nexus/shared/order-lines'

export interface MoneyItem { quantity: number; price: unknown; externalLineItemId?: string | null; amazonMetadata?: unknown; ebayMetadata?: unknown }
export interface MoneyOrder { channel: string; totalPrice: unknown; shopifyMetadata?: unknown; etsyMetadata?: unknown; items: readonly MoneyItem[] }

/** What a query must select so that discounts and shipping are known. */
export const MONEY_ITEM_SELECT = { quantity: true, price: true, externalLineItemId: true, amazonMetadata: true, ebayMetadata: true } as const
export const MONEY_ORDER_SELECT = { channel: true, totalPrice: true, shopifyMetadata: true, etsyMetadata: true } as const

type Bag = Record<string, unknown>
const bag = (value: unknown): Bag => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Bag : {})
const list = (value: unknown): Bag[] => (Array.isArray(value) ? value.map(bag) : [])
/** Cents of an amount as a number or a text; null when there is none. */
export const centsOf = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}
const amazonCents = (value: unknown) => centsOf(bag(value).Amount)
const etsyCents = (value: unknown) => { const m = bag(value); const n = Number(m.amount) / Number(m.divisor); return Number.isFinite(n) ? Math.round(n * 100) : null }
const sum = (values: ReadonlyArray<number | null>) => values.reduce<number>((a, b) => a + (b ?? 0), 0)

function shopifyLine(order: MoneyOrder, item: MoneyItem): number | null {
  if (!item.externalLineItemId) return null
  const line = list(bag(order.shopifyMetadata).line_items).find((l) => String(l.id) === item.externalLineItemId)
  if (!line) return null
  return Array.isArray(line.discount_allocations) ? sum(list(line.discount_allocations).map((d) => centsOf(d.amount))) : centsOf(line.total_discount)
}

const readLine = (order: MoneyOrder) => (item: MoneyItem): OrderLineRead => {
  const amazon = order.channel === 'AMAZON' ? bag(item.amazonMetadata) : {}
  return {
    pieces: item.quantity, priceCents: centsOf(item.price) ?? 0, channelCents: amazonCents(amazon.ItemPrice),
    discountCents: order.channel === 'AMAZON' ? amazonCents(amazon.PromotionDiscount)
      : order.channel === 'EBAY' ? centsOf(bag(item.ebayMetadata).discountAmount)
      : order.channel === 'SHOPIFY' ? shopifyLine(order, item) : null,
  }
}

/**
 * What the buyer paid for the parcel at our own shop. A code for free shipping stands in one of three places, and which one is not sure: in
 * the discounted price, beside it as the code's share of the line, or only in the list of the codes. The lowest answer is the right one, and
 * nothing is taken off twice. Without this the code was taken off the goods (30 December 2026).
 */
function shopifyShipping(shop: Bag): number | null {
  if (!Array.isArray(shop.shipping_lines)) return null
  const lines = list(shop.shipping_lines).map((l) => {
    const price = centsOf(l.price) ?? centsOf(l.discounted_price) ?? 0
    return { price, paid: Math.max(0, Math.min(price, centsOf(l.discounted_price) ?? price, price - sum(list(l.discount_allocations).map((d) => centsOf(d.amount))))) }
  })
  const [full, paid] = [sum(lines.map((l) => l.price)), sum(lines.map((l) => l.paid))]
  const codes = sum(list(shop.discount_codes).filter((c) => c.type === 'shipping').map((c) => centsOf(c.amount)))
  return Math.min(paid, Math.max(0, full - codes))
}

function shippingOf(order: MoneyOrder): number | null {
  if (order.channel === 'AMAZON') {
    const lines = order.items.map((i) => bag(i.amazonMetadata))
    if (!lines.some((l) => amazonCents(l.ItemPrice) !== null)) return null
    return sum(lines.map((l) => (amazonCents(l.ShippingPrice) ?? 0) - (amazonCents(l.ShippingDiscount) ?? 0)))
  }
  if (order.channel === 'SHOPIFY') return shopifyShipping(bag(order.shopifyMetadata))
  if (order.channel === 'ETSY') return etsyCents(bag(bag(order.etsyMetadata).money).total_shipping_cost)
  return null
}

/** What the buyer paid, down to the line. Give it ALL lines of the order, in one order. */
export const paidOf = (order: MoneyOrder): PaidOrder =>
  paidOrder({ channel: order.channel, totalCents: centsOf(order.totalPrice), shippingCents: shippingOf(order), lines: order.items.map(readLine(order)) })

/** The value of one line read without its order, in cents: the total cannot help to read an old row. */
export const valueOfLine = (channel: string, item: MoneyItem): number => valuesOf({ channel, totalPrice: null, items: [item] })[0]

/** Each line's value before a discount, in cents. Give it ALL lines of the order. */
export const valuesOf = (order: MoneyOrder): number[] => lineValues(order.channel, centsOf(order.totalPrice) ?? 0, order.items.map(readLine(order)))

/**
 * The two amounts a page shows for a line: one piece, and the whole line. In euros (or the order's money), as the API sends
 * prices. `price` of an answer is ALWAYS the price of one piece.
 */
export function linePrices(order: MoneyOrder): Array<{ price: number; lineTotal: number }> {
  const values = valuesOf(order)
  return order.items.map((item, i) => ({ price: pieceCents(values[i], item.quantity) / 100, lineTotal: values[i] / 100 }))
}

/**
 * What the pieces in a parcel are worth, as paid (a label, a customs form, a return). `pieces` are the parcel's own lines:
 * each points at its line of the order and says how many of it are inside.
 */
export function worthOfPieces(order: Omit<MoneyOrder, 'items'> & { items: ReadonlyArray<MoneyItem & { id: string }> }, pieces: ReadonlyArray<{ id: string; quantity: number }>): Array<{ each: number; all: number }> {
  const paid = paidOf(order).lines
  return pieces.map((piece) => {
    const i = order.items.findIndex((item) => item.id === piece.id)
    if (i < 0) return { each: 0, all: 0 }
    return { each: pieceCents(paid[i].paid, order.items[i].quantity) / 100, all: partCents(paid[i].paid, order.items[i].quantity, piece.quantity) / 100 }
  })
}

/**
 * The value of one order line in SQL, before a discount, in the money of the order: `lineValues` said for a query. `o` and
 * `i` are the aliases of "Order" and "OrderItem" (words of the code, never a value from outside).
 */
export function lineValueSql(o = 'o', i = 'i'): Prisma.Sql {
  const [O, I] = [Prisma.raw(o), Prisma.raw(i)]
  const all = (test: Prisma.Sql) => Prisma.sql`(SELECT ${test} FROM "OrderItem" x WHERE x."orderId" = ${O}.id)`
  const amount = Prisma.sql`${I}."amazonMetadata"->'ItemPrice'->>'Amount'`
  return Prisma.sql`(CASE
    WHEN ${I}.quantity = 1 THEN ${I}.price
    WHEN ${O}.channel::text = 'EBAY' THEN CASE WHEN ${O}."totalPrice" > 0 AND ${all(Prisma.sql`ABS(SUM(x.price * x.quantity) - ${O}."totalPrice") <= 0.01 AND ABS(SUM(x.price) - ${O}."totalPrice") > 0.01`)} THEN ${I}.price * ${I}.quantity ELSE ${I}.price END
    WHEN ${O}.channel::text = 'AMAZON' THEN CASE WHEN ${amount} ~ '^[0-9]+([.][0-9]+)?$' THEN (${amount})::numeric
      WHEN ${O}."totalPrice" > 0 AND ${all(Prisma.sql`ABS(SUM(x.price) - ${O}."totalPrice") < ABS(SUM(x.price * x.quantity) - ${O}."totalPrice")`)} THEN ${I}.price ELSE ${I}.price * ${I}.quantity END
    ELSE ${I}.price * ${I}.quantity END)`
}

/**
 * A repair went live at this moment: from then on a paper counts an eBay line once. A paper that says the goods only
 * (services/fiscal-paper.ts) is drawn by the rule of the moment it got its number.
 */
export const LINES_ONCE_SINCE = new Date('2026-12-24T12:00:00.000Z')
/** What a paper without kept sums says for a line: one piece, and all of them. */
export function unkeptLine(channel: string, item: { quantity: number; price: unknown }, issuedAt: Date): { each: number; all: number } {
  const each = issuedAt >= LINES_ONCE_SINCE && channel === 'EBAY' && item.quantity > 0 ? Number(item.price) / item.quantity : Number(item.price)
  return { each, all: each * item.quantity }
}

/** Price × pieces. The file of a day of takings while the business counts the goods only (no eBay order is in it), and what the pages of Nexus showed until 24 December 2026. */
export const oldLineAmount = (item: { quantity: number; price: unknown }): number => Number(item.price) * item.quantity
