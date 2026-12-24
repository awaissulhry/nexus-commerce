/**
 * What a paper for the tax office says, line by line: the invoice, its XML, the credit note and the takings of a day. The
 * sums come from @nexus/shared/order-lines (through orders/line-money.ts): what the BUYER PAID.
 *
 *   ITEM      each line of the order as it was paid: its price less its discount. A discount the channel names for a line
 *             stays on that line; one without a line is shared over the lines by their value
 *   SHIPPING  what was paid for shipping, when the channel says it
 *   OTHER     what was paid on top without a name (eBay's shipping is not stored): the sum is sure, the name is not
 * Shipping follows the VAT rate of the goods it came with, so with two rates it is shared over both.
 *
 * A PAPER WITH A NUMBER NEVER CHANGES. Its sums are kept with the number (`sums`), and every later page and XML is drawn
 * from them. A number without `sums` was given before 24 December 2026: its paper is drawn by the rule of then (price ×
 * pieces on every channel, no discount, no shipping), right or wrong, and Insights › Tax names the wrong ones
 * (insights/wrong-papers.ts).
 */
import { share, type PaidNote } from '@nexus/shared/order-lines'
import { orderedSkuOf } from './orders/change-size/changes.js'
import { oldLineAmount, paidOf, type MoneyItem, type MoneyOrder } from './orders/line-money.js'

export const DEFAULT_VAT = 22
export const SHIPPING_WORDS = 'Spese di spedizione'
export const OTHER_WORDS = 'Spedizione e altri importi'

export interface PaperLine {
  kind: 'ITEM' | 'SHIPPING' | 'OTHER'
  /** The SKU the buyer ordered (also when another size is sent, orders/change-size/), or the words of the shipping line. */
  name: string
  pieces: number
  vatPercent: number
  paidCents: number
}
export interface PaperSums {
  rule: 'PAID'
  currency: string
  totalCents: number
  /** Taken off already: the lines are what was paid. */
  discountCents: number
  lines: PaperLine[]
  notes: PaidNote[]
}
export interface PaperOrder extends MoneyOrder {
  channelOrderId?: string
  currencyCode?: string | null
  items: ReadonlyArray<MoneyItem & { sku: string; orderedSku: string | null; itVatRatePct?: unknown }>
}

/** A paper cannot be made: the words say why, and what to do. */
export class PaperRefused extends Error {}

export const vatOfItem = (item: { itVatRatePct?: unknown }, usual = DEFAULT_VAT): number => (item.itVatRatePct != null ? Number(item.itVatRatePct) : usual)

/** What the buyer paid for this order, as the lines of a paper. */
export function paperOf(order: PaperOrder, usualVat = DEFAULT_VAT): PaperSums {
  const paid = paidOf(order)
  const lines: PaperLine[] = order.items.map((item, i) => ({ kind: 'ITEM', name: orderedSkuOf(item), pieces: item.quantity, vatPercent: vatOfItem(item, usualVat), paidCents: paid.lines[i].paid }))
  const byRate = [...new Set(lines.map((l) => l.vatPercent))]
  const weights = byRate.map((rate) => lines.filter((l) => l.vatPercent === rate).reduce((s, l) => s + l.paidCents, 0))
  const extra = (kind: 'SHIPPING' | 'OTHER', name: string, cents: number) => {
    if (cents > 0) share(cents, weights).forEach((part, i) => { if (part > 0) lines.push({ kind, name, pieces: 1, vatPercent: byRate[i], paidCents: part }) })
  }
  extra('SHIPPING', SHIPPING_WORDS, paid.shipping)
  extra('OTHER', OTHER_WORDS, paid.other)
  return { rule: 'PAID', currency: order.currencyCode ?? 'EUR', totalCents: paid.total, discountCents: paid.discount, lines, notes: paid.notes }
}

/** The sums that go with a new number. Refused when nobody knows what the buyer paid: a number cannot be taken back. */
export function sumsForNumber(order: PaperOrder): PaperSums {
  const sums = paperOf(order)
  const name = order.channelOrderId ? `Order ${order.channelOrderId}` : 'This order'
  if (sums.notes.includes('NO_TOTAL')) throw new PaperRefused(`${name}: the channel sent no total, so Nexus does not know what the buyer paid. No number was taken. Look at the order on its channel, and read the order again.`)
  if (sums.totalCents <= 0) throw new PaperRefused(`${name}: the buyer paid nothing. No number was taken.`)
  return sums
}

/** A credit note: the money that goes back, shared over the lines of the paper it belongs to. */
export function creditSums(paper: Pick<PaperSums, 'lines' | 'currency'>, amountCents: number): PaperSums {
  const parts = share(amountCents, paper.lines.map((l) => l.paidCents))
  return { rule: 'PAID', currency: paper.currency, totalCents: amountCents, discountCents: 0, lines: paper.lines.map((l, i) => ({ ...l, paidCents: parts[i] })).filter((l) => l.paidCents > 0), notes: [] }
}

/** The kept sums of a number, or null for a number of before. */
export const keptSums = (sums: unknown): PaperSums | null => (sums && typeof sums === 'object' && (sums as PaperSums).rule === 'PAID' ? sums as PaperSums : null)

export interface DrawnLine { name: string; pieces: number; vatPercent: number; gross: number; net: number; vat: number; eachGross: number; eachNet: number }
export interface Drawn { lines: DrawnLine[]; byRate: Map<number, { net: number; vat: number }>; net: number; vat: number; gross: number; discount: number }

/** The amounts to print, in euros. The VAT is worked out once for each rate and shared over its lines, so everything adds up. */
export function drawPaper(sums: PaperSums): Drawn {
  const net = sums.lines.map(() => 0)
  const byRate = new Map<number, { net: number; vat: number }>()
  for (const rate of new Set(sums.lines.map((l) => l.vatPercent))) {
    const own = sums.lines.flatMap((l, i) => (l.vatPercent === rate ? [i] : []))
    const gross = own.reduce((s, i) => s + sums.lines[i].paidCents, 0)
    const base = Math.round(gross / (1 + rate / 100))
    share(base, own.map((i) => sums.lines[i].paidCents)).forEach((cents, n) => { net[own[n]] = cents })
    byRate.set(rate, { net: base / 100, vat: (gross - base) / 100 })
  }
  const total = net.reduce((a, b) => a + b, 0)
  return {
    lines: sums.lines.map((l, i) => ({ name: l.name, pieces: l.pieces, vatPercent: l.vatPercent, gross: l.paidCents / 100, net: net[i] / 100, vat: (l.paidCents - net[i]) / 100, eachGross: l.paidCents / 100 / (l.pieces || 1), eachNet: net[i] / 100 / (l.pieces || 1) })),
    byRate, net: total / 100, vat: (sums.totalCents - total) / 100, gross: sums.totalCents / 100, discount: sums.discountCents / 100,
  }
}

/** The same amounts by the rule of before 24 December 2026, to draw a paper that was numbered then. Never for a new one. */
export function drawOldPaper(items: PaperOrder['items'], usualVat = DEFAULT_VAT, factor = 1): Drawn {
  const byRate = new Map<number, { net: number; vat: number }>()
  const lines = items.map((item): DrawnLine => {
    const vatPercent = vatOfItem(item, usualVat)
    const gross = oldLineAmount(item) * factor
    const net = gross / (1 + vatPercent / 100)
    const slot = byRate.get(vatPercent) ?? { net: 0, vat: 0 }
    byRate.set(vatPercent, { net: slot.net + net, vat: slot.vat + (gross - net) })
    return { name: orderedSkuOf(item), pieces: item.quantity, vatPercent, gross, net, vat: gross - net, eachGross: Number(item.price), eachNet: item.quantity > 0 ? net / item.quantity : net }
  })
  const sum = (of: (l: DrawnLine) => number) => lines.reduce((s, l) => s + of(l), 0)
  return { lines, byRate, net: sum((l) => l.net), vat: sum((l) => l.vat), gross: sum((l) => l.net) + sum((l) => l.vat), discount: 0 }
}

/** €2 stamp duty when more than €77.47 of an invoice is without VAT (DPR 642/72). */
export const bolloOf = (paper: Drawn): number => ((paper.byRate.get(0)?.net ?? 0) > 77.47 ? 2 : 0)
/** The price of one piece in the XML: two to eight decimals, so that price × pieces gives the line's sum. */
export const pieceDecimals = (n: number): string => n.toFixed(8).replace(/0{1,6}$/, '')
