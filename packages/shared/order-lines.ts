/**
 * What a line of an order is worth, what one piece of it cost, and what the buyer really paid. THE ONLY place that
 * multiplies the price of an order line by its pieces: every page, paper, file and label reads it from here
 * (apps/api/src/services/orders/line-money.ts brings the rows; order-line-money.guard.vitest.test.ts keeps it so).
 *
 * `OrderItem.price` does not mean the same on every channel:
 *   eBay                    the price of the WHOLE line (its `lineItemCost`: one piece × quantity, before a discount)
 *   Amazon                  one piece; an old row can hold the whole line
 *   Shopify, Etsy, others   one piece
 *
 * Amounts are whole cents, in the money of the order, with VAT. Pure.
 */

export interface OrderLineRead {
  pieces: number
  /** `OrderItem.price`, in cents. */
  priceCents: number
  /** The channel's own sum of the whole line, where it is stored (Amazon's ItemPrice). It wins. */
  channelCents?: number | null
  /** What the channel says was taken off this line; null or left out = it did not say. */
  discountCents?: number | null
}

const add = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)

/** Shares whole cents by weight, to the last cent: the parts always add up to the whole. Without any weight: equal parts. */
export function share(cents: number, weights: readonly number[]): number[] {
  if (!weights.length) return []
  const sum = add(weights)
  const by = sum > 0 ? weights : weights.map(() => 1)
  const all = sum > 0 ? sum : weights.length
  const exact = by.map((w) => (cents * w) / all)
  const parts = exact.map(Math.floor)
  let left = cents - add(parts)
  for (const [i] of exact.map((x, i) => [i, x - Math.floor(x)] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    if (left <= 0) break
    parts[i] += 1
    left -= 1
  }
  return parts
}

/** Each line's value before a discount. `lineValueSql` in the API says the same in SQL: change both. */
export function lineValues(channel: string, totalCents: number, lines: readonly OrderLineRead[]): number[] {
  const each = lines.map((l) => l.priceCents * l.pieces)
  const whole = lines.map((l) => l.priceCents)
  const offEach = Math.abs(add(each) - totalCents)
  const offWhole = Math.abs(add(whole) - totalCents)
  const isWhole = channel === 'EBAY'
    // An old repair could have divided the price of an eBay line: only then does "times the pieces" give the total exactly.
    ? !(totalCents > 0 && offEach <= 1 && offWhole > 1)
    // An old Amazon row can hold the whole line: the reading that fits the total is the right one.
    : channel === 'AMAZON' && totalCents > 0 && offWhole < offEach
  return lines.map((l, i) => l.channelCents ?? (isWhole ? whole[i] : each[i]))
}

/** The price of one piece, rounded to the cent. */
export const pieceCents = (lineCents: number, pieces: number): number => (pieces > 0 ? Math.round(lineCents / pieces) : lineCents)

/** What `some` of the line's pieces are worth: worked out from the whole line, so all of them give the line again. */
export const partCents = (lineCents: number, pieces: number, some: number): number => (pieces > 0 ? Math.round((lineCents * some) / pieces) : 0)

export type PaidNote =
  /** The channel sent no total: nobody can say what the buyer paid. The lines stand at their full price. */
  | 'NO_TOTAL'
  /** Less was paid than the lines say, and the channel did not say for which piece: shared by value. */
  | 'DISCOUNT_SHARED'
  /** More was paid than the pieces and the shipping it named: shipping or another amount, the channel did not say which. */
  | 'REST_NOT_NAMED'

export interface PaidOrder {
  /** In the order of the lines given. `paid` = value − discount. */
  lines: Array<{ value: number; discount: number; paid: number }>
  /** What the channel says was paid for shipping. */
  shipping: number
  /** Paid on top, without a name (see REST_NOT_NAMED). */
  other: number
  discount: number
  /** Everything together: the order's total whenever the channel sent one. */
  total: number
  notes: PaidNote[]
}

/**
 * What the buyer paid, down to the line. The channel's total is the truth: lines + shipping + other always give it.
 * A discount the channel names for a line stays on that line; the rest of a discount is shared over the lines by value.
 */
export function paidOrder(order: { channel: string; totalCents: number | null; shippingCents?: number | null; lines: readonly OrderLineRead[] }): PaidOrder {
  const values = lineValues(order.channel, order.totalCents ?? 0, order.lines)
  const off = order.lines.map((l, i) => Math.min(values[i], Math.max(0, l.discountCents ?? 0)))
  const goods = values.map((v, i) => v - off[i])
  let shipping = Math.max(0, order.shippingCents ?? 0)
  const free = order.totalCents === 0 && add(values) > 0 && add(goods) + shipping === 0
  const answer = (other: number, notes: PaidNote[]): PaidOrder => {
    const discount = add(values) - add(goods)
    return { lines: values.map((value, i) => ({ value, discount: value - goods[i], paid: goods[i] })), shipping, other, discount, total: add(goods) + shipping + other, notes }
  }
  if (order.totalCents === null || (order.totalCents <= 0 && !free)) return answer(0, ['NO_TOTAL'])
  const rest = order.totalCents - add(goods) - shipping
  if (rest >= 0) return answer(rest, rest > 0 ? ['REST_NOT_NAMED'] : [])
  // Less was paid than the parts say: first off the pieces, then off the shipping.
  const offGoods = Math.min(-rest, add(goods))
  const before = goods.filter((g) => g > 0).length
  share(offGoods, goods).forEach((cents, i) => { goods[i] -= cents })
  shipping -= -rest - offGoods
  // With one line there is nothing to share: the discount is that line's.
  return answer(0, before > 1 ? ['DISCOUNT_SHARED'] : [])
}

/**
 * For a page: the amount of a line as the API answers it. There `price` is always the price of ONE piece and `lineTotal`
 * the whole line, worked out from the line itself (an answer of an older server has no `lineTotal` yet).
 */
export const lineTotalOf = (line: { price?: number | string | null; quantity?: number | null; lineTotal?: number | null }): number =>
  line.lineTotal ?? Math.round(Number(line.price ?? 0) * Number(line.quantity ?? 0) * 100) / 100
