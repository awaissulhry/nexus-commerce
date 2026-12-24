/**
 * The invoices that say another sum than the buyer paid, for the accountant. Until 24 December 2026, 12:00 UTC, an invoice
 * counted price x pieces, but the price of an eBay line is already the price of all its pieces (line-worth.ts); and on every
 * channel an invoice knows no shipping and no discount. A paper with a number is never changed: this list says what is on
 * it and what is right.
 *
 * `FiscalInvoice` keeps no sum, so the sum on the paper is worked out by the rule of the moment it was numbered, exactly as
 * a new download prints it, from the order as it is stored now. Right = what the buyer paid: the order's total.
 *
 * eBay is not in the daily takings; a person adds it by hand. `days` says by how much such a day can be too high at most, if
 * its sums came from these invoices or from the lines on the pages of Nexus. Nexus does not know what was typed. READ ONLY.
 */
import prisma from '../../db.js'
import { issuedWithOldSums, pieceWorth } from './line-worth.js'

export interface WrongInvoice {
  number: string; issued: string; orderId: string; orderNo: string; channel: string; currency: string
  /** Cents. `right` null: the channel sent no total. `difference` = on the paper less right; null when nobody can say it. */
  onPaper: number; right: number | null; difference: number | null; vatOnPaper: number; vatRight: number | null
  /** An eBay invoice: the day of the sale (Italian time), whose takings a person may have typed. */
  saleDay: string | null
  why: string
}
export interface ShownOrder { orderId: string; orderNo: string; day: string; currency: string; shown: number; paid: number | null; difference: number | null }
export interface TypedDay { day: string; invoices: number; orders: number; tooHigh: number }
export interface WrongPapers { invoices: WrongInvoice[]; orders: ShownOrder[]; days: TypedDay[] }

interface Line { price: unknown; quantity: number; itVatRatePct: unknown }
interface SoldOrder { id: string; channel: string; channelOrderId: string; totalPrice: unknown; currencyCode: string | null; purchaseDate: Date | null; createdAt: Date; items: Line[] }

const SOLD = {
  id: true, channel: true, channelOrderId: true, totalPrice: true, currencyCode: true, purchaseDate: true, createdAt: true,
  items: { select: { price: true, quantity: true, itVatRatePct: true } },
} as const
const cents = (euros: number) => Math.round(euros * 100)
const add = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' })
const dayOf = (at: Date) => day.format(at)
const rateOf = (line: Line) => (line.itVatRatePct != null ? Number(line.itVatRatePct) : 22)

/** Sum and VAT of a paper whose lines are worth `worth`; with the stamp duty when more than EUR 77.47 has no VAT. */
function paper(lines: readonly Line[], worth: readonly number[]): { sum: number; vat: number } {
  const net = lines.map((line, i) => worth[i] / (1 + rateOf(line) / 100))
  const noVat = add(net.filter((_, i) => rateOf(lines[i]) === 0))
  return { sum: cents(add(worth) + (noVat > 77.47 ? 2 : 0)), vat: cents(add(worth.map((w, i) => w - net[i]))) }
}

export function wrongInvoice(order: SoldOrder, invoice: { invoiceNumber: string; issuedAt: Date }): WrongInvoice | null {
  const right = order.items.map((line) => pieceWorth(order, line) * line.quantity)
  const said = issuedWithOldSums(invoice.issuedAt) ? order.items.map((line) => Number(line.price) * line.quantity) : right
  const goods = add(right)
  const total = Number(order.totalPrice)
  const currency = order.currencyCode ?? 'EUR'
  const euro = currency === 'EUR'
  const onIt = paper(order.items, said)
  // What was paid beside the goods (shipping), or less than them (a discount), goes over the lines by their worth.
  const paid = total > 0 && order.items.length > 0 ? paper(order.items, right.map((w) => (goods > 0 ? (w * total) / goods : total / right.length))) : null
  if (paid && euro && onIt.sum === paid.sum && Math.abs(onIt.vat - paid.vat) <= 1) return null
  const why = [
    ...(cents(add(said)) !== cents(goods) ? ['a line with 2 or more pieces was counted more than once'] : []),
    ...(paid && cents(total) > cents(goods) ? ['shipping or another amount is missing on it'] : []),
    ...(paid && cents(total) < cents(goods) ? ['the discount was not taken off'] : []),
    ...(euro ? [] : [`the buyer paid in ${currency}, the paper says EUR`]),
    ...(paid ? [] : ['the channel sent no total: look at the order there']),
  ]
  return {
    number: invoice.invoiceNumber, issued: dayOf(invoice.issuedAt), orderId: order.id, orderNo: order.channelOrderId, channel: order.channel, currency,
    onPaper: onIt.sum, right: paid?.sum ?? null, difference: paid && euro ? onIt.sum - paid.sum : null, vatOnPaper: onIt.vat, vatRight: paid?.vat ?? null,
    saleDay: order.channel === 'EBAY' ? dayOf(order.purchaseDate ?? order.createdAt) : null, why: why.join('; ') || 'rounding',
  }
}

/** An eBay order without an invoice: its lines stood on our pages as price x pieces. */
export function shownOrder(order: SoldOrder): ShownOrder | null {
  const shown = cents(add(order.items.map((line) => Number(line.price) * line.quantity)))
  if (shown === cents(add(order.items.map((line) => pieceWorth(order, line) * line.quantity)))) return null
  const paid = Number(order.totalPrice) > 0 ? cents(Number(order.totalPrice)) : null
  return { orderId: order.id, orderNo: order.channelOrderId, day: dayOf(order.purchaseDate ?? order.createdAt), currency: order.currencyCode ?? 'EUR', shown, paid, difference: paid === null ? null : shown - paid }
}

export function typedDays(invoices: readonly WrongInvoice[], orders: readonly ShownOrder[]): TypedDay[] {
  const days = new Map<string, TypedDay>()
  const put = (at: string, what: 'invoices' | 'orders', over: number) => {
    const slot = days.get(at) ?? { day: at, invoices: 0, orders: 0, tooHigh: 0 }
    days.set(at, { ...slot, [what]: slot[what] + 1, tooHigh: slot.tooHigh + over })
  }
  for (const i of invoices) if (i.saleDay && (i.difference ?? 0) > 0) put(i.saleDay, 'invoices', i.difference!)
  for (const o of orders) if (o.currency === 'EUR' && (o.difference ?? 0) > 0) put(o.day, 'orders', o.difference!)
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

export async function wrongPapers(): Promise<WrongPapers> {
  const [numbered, open] = await Promise.all([
    prisma.fiscalInvoice.findMany({ orderBy: [{ issuedAt: 'asc' }, { sequenceNumber: 'asc' }], select: { invoiceNumber: true, issuedAt: true, order: { select: SOLD } } }),
    prisma.order.findMany({
      where: { channel: 'EBAY', deletedAt: null, status: { not: 'CANCELLED' }, fiscalInvoice: null, items: { some: { quantity: { gt: 1 } } } },
      orderBy: [{ purchaseDate: 'asc' }, { id: 'asc' }], select: SOLD,
    }),
  ])
  const invoices = numbered.flatMap(({ order, ...invoice }) => wrongInvoice(order, invoice) ?? [])
  const orders = open.flatMap((order) => shownOrder(order) ?? [])
  return { invoices, orders, days: typedDays(invoices, orders) }
}

/** One file for the accountant. A text that starts like a formula gets a quote mark in front. */
export function wrongPapersCsv({ invoices, orders, days }: WrongPapers): string {
  const money = (value: number | null) => (value === null ? 'not known' : (value / 100).toFixed(2))
  const cell = (value: string | null) => {
    const text = value === null ? '' : /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const from = (d: TypedDay) => [d.invoices && `${d.invoices} invoice(s) above`, d.orders && `${d.orders} order(s) above`].filter(Boolean).join(' and ')
  const rows: Array<Array<string | null>> = [
    ['What', 'Number', 'Issued', 'Day of the eBay sale', 'Order', 'Channel', 'Currency', 'Sum on the paper', 'Right sum', 'Too much (minus: too little)', 'VAT on the paper', 'Right VAT', 'Why'],
    ...invoices.map((i) => ['Invoice', i.number, i.issued, i.saleDay, i.orderNo, i.channel, i.currency, money(i.onPaper), money(i.right), money(i.difference), money(i.vatOnPaper), money(i.vatRight), i.why]),
    ...orders.map((o) => ['eBay order without an invoice', null, null, o.day, o.orderNo, 'EBAY', o.currency, money(o.shown), money(o.paid), money(o.difference), null, null, 'no paper: its lines stood too high on the pages of Nexus']),
    ...days.map((d) => ['eBay sums typed by hand', null, null, d.day, null, 'EBAY', 'EUR', null, null, money(d.tooHigh), null, null, `at most this much too high, if they were copied from ${from(d)}. Nexus does not know what was typed`]),
  ]
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`
}
