/**
 * What a paper for the tax office says, line by line: the invoice, its XML, the credit note and the takings of a day. There are
 * two ways, and the business chooses (paper-rule.ts):
 *
 * THE GOODS ONLY (as Nexus always did; so it stays until a person turns the other way on): each line at its full price,
 * without shipping and discounts. Drawn by drawUnkeptPaper; the number keeps no sums.
 *
 * WHAT THE BUYER PAID (paperOf, drawPaper). The sums come from @nexus/shared/order-lines (through orders/line-money.ts):
 *   ITEM      each line of the order at its full price, with its discount on the same line. A discount the channel names for
 *             a line stays on that line; one without a line is shared over the lines by their value
 *   SHIPPING  what was paid for shipping, when the channel says it
 *   OTHER     what was paid on top without a name (eBay's shipping is not stored): the sum is sure, the name is not
 * Shipping follows the VAT rate of the goods it came with, so with two rates it is shared over both.
 *
 * A PAPER WITH A NUMBER NEVER CHANGES. What the buyer paid is kept with the number (`sums`), and every later page and XML is
 * drawn from it. A number without `sums` is drawn by the rule of the moment it was issued (drawUnkeptPaper), right or wrong;
 * Insights › Tax names the wrong ones, and apart from them the ones without shipping and discounts (insights/wrong-papers.ts).
 */
import type { Prisma } from '@prisma/client'
import { share, type PaidNote } from '@nexus/shared/order-lines'
import { vatReason, type VatReason } from '@nexus/shared/vat-reasons'
import { dayOf } from './numbers/period.js'
import { orderedSkuOf } from './orders/change-size/changes.js'
import { MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, paidOf, unkeptLine, valuesOf, type MoneyItem, type MoneyOrder } from './orders/line-money.js'

export const DEFAULT_VAT = 22
export const SHIPPING_WORDS = 'Spese di spedizione'
export const OTHER_WORDS = 'Spedizione e altri importi'

export interface PaperLine {
  kind: 'ITEM' | 'SHIPPING' | 'OTHER'
  /** The SKU the buyer ordered (also when another size is sent, orders/change-size/), or the words of the shipping line. */
  name: string
  pieces: number
  vatPercent: number
  /** Before the discount. */
  fullCents: number
  paidCents: number
}
export interface PaperSums {
  rule: 'PAID'
  currency: string
  totalCents: number
  /** All discounts together; each stands on its line (full − paid). */
  discountCents: number
  lines: PaperLine[]
  notes: PaidNote[]
}
export interface PaperOrder extends MoneyOrder {
  channelOrderId?: string
  currencyCode?: string | null
  items: ReadonlyArray<MoneyItem & { sku: string; orderedSku: string | null; itVatRatePct?: unknown; itVatNature?: string | null }>
}

/** What a query must select for a paper; the lines in the order they came. */
export const PAPER_ORDER_SELECT = {
  channelOrderId: true, currencyCode: true, ...MONEY_ORDER_SELECT,
  items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { sku: true, orderedSku: true, productId: true, orderedProductId: true, itVatRatePct: true, itVatNature: true, ...MONEY_ITEM_SELECT } },
} satisfies Prisma.OrderSelect

/** A paper cannot be made: the words say why, and what to do. */
export class PaperRefused extends Error {}

export const vatOfItem = (item: { itVatRatePct?: unknown }, usual = DEFAULT_VAT): number => (item.itVatRatePct != null ? Number(item.itVatRatePct) : usual)

/** What the buyer paid for this order, as the lines of a paper. */
export function paperOf(order: PaperOrder, usualVat = DEFAULT_VAT): PaperSums {
  const paid = paidOf(order)
  const lines: PaperLine[] = order.items.map((item, i) => ({ kind: 'ITEM', name: orderedSkuOf(item), pieces: item.quantity, vatPercent: vatOfItem(item, usualVat), fullCents: paid.lines[i].value, paidCents: paid.lines[i].paid }))
  // An order without a line can still have a sum: it stands as one line, with the usual rate.
  const byRate = lines.length ? [...new Set(lines.map((l) => l.vatPercent))] : [usualVat]
  const weights = byRate.map((rate) => lines.filter((l) => l.vatPercent === rate).reduce((s, l) => s + l.paidCents, 0))
  const extra = (kind: 'SHIPPING' | 'OTHER', name: string, cents: number) => {
    if (cents > 0) share(cents, weights).forEach((part, i) => { if (part > 0) lines.push({ kind, name, pieces: 1, vatPercent: byRate[i], fullCents: part, paidCents: part }) })
  }
  extra('SHIPPING', SHIPPING_WORDS, paid.shipping)
  extra('OTHER', OTHER_WORDS, paid.other)
  return { rule: 'PAID', currency: order.currencyCode ?? 'EUR', totalCents: paid.total, discountCents: paid.discount, lines, notes: paid.notes }
}

/**
 * The goods alone, each line at its right full price: what a paper of today says while the business counts the goods only.
 * To compare with (insights/wrong-papers.ts) and for eBay beside the takings; a paper itself is drawn by drawUnkeptPaper.
 */
export function goodsOf(order: PaperOrder, usualVat = DEFAULT_VAT): PaperSums {
  const values = valuesOf(order)
  return {
    rule: 'PAID', currency: order.currencyCode ?? 'EUR', totalCents: values.reduce((a, b) => a + b, 0), discountCents: 0, notes: [],
    lines: order.items.map((item, i) => ({ kind: 'ITEM', name: orderedSkuOf(item), pieces: item.quantity, vatPercent: vatOfItem(item, usualVat), fullCents: values[i], paidCents: values[i] })),
  }
}

/** The sums that go with a new number, when the business counts what the buyer paid. Refused when nobody knows what the buyer paid: a number cannot be taken back. */
export function sumsForNumber(order: PaperOrder): PaperSums {
  const sums = paperOf(order)
  const name = order.channelOrderId ? `Order ${order.channelOrderId}` : 'This order'
  if (sums.notes.includes('NO_TOTAL')) throw new PaperRefused(`${name}: the channel sent no total, so Nexus does not know what the buyer paid. No number was taken. Look at the order on its channel, and read the order again.`)
  if (sums.totalCents <= 0) throw new PaperRefused(`${name}: the buyer paid nothing. No number was taken.`)
  return sums
}

/**
 * What a person must know about the sums of a new invoice, as a note on the order: the channel left something open and
 * Nexus had to put it somewhere. null: nothing was open.
 */
export function noteWords(invoiceNumber: string, sums: PaperSums): string | null {
  const amount = (cents: number) => `${(cents / 100).toFixed(2)} ${sums.currency}`
  const other = sums.lines.filter((l) => l.kind === 'OTHER').reduce((s, l) => s + l.paidCents, 0)
  const words = [
    ...(sums.notes.includes('REST_NOT_NAMED') ? [`The buyer paid ${amount(other)} more than the pieces${sums.lines.some((l) => l.kind === 'SHIPPING') ? ' and the shipping' : ''}. The channel did not say what it is, most often the shipping. On the invoice it stands as "${OTHER_WORDS}".`] : []),
    ...(sums.notes.includes('DISCOUNT_SHARED') ? [`The buyer got ${amount(sums.discountCents)} off. The channel did not say on which piece, so it is shared over the lines by their price.`] : []),
  ]
  return words.length ? `Invoice ${invoiceNumber}: ${words.join(' ')} Check it before you send the invoice.` : null
}

/**
 * A credit note: the money that goes back, on the pieces that came back (`back`, by the name on the paper). Money above their price
 * is their shipping. Pieces that are not on the paper, or more money than both: shared over all its lines, as without `back`.
 */
export function creditSums(paper: Pick<PaperSums, 'lines' | 'currency'>, amountCents: number, back: ReadonlyArray<{ name: string; pieces: number }> = []): PaperSums {
  const only = back.length ? onlyBack(paper, amountCents, back) : null
  if (only) return only
  const parts = share(amountCents, paper.lines.map((l) => l.paidCents))
  return { rule: 'PAID', currency: paper.currency, totalCents: amountCents, discountCents: 0, lines: paper.lines.map((l, i) => ({ ...l, fullCents: parts[i], paidCents: parts[i] })).filter((l) => l.paidCents > 0), notes: [] }
}

function onlyBack(paper: Pick<PaperSums, 'lines' | 'currency'>, amountCents: number, back: ReadonlyArray<{ name: string; pieces: number }>): PaperSums | null {
  const wanted = new Map<string, number>()
  for (const b of back) wanted.set(b.name, (wanted.get(b.name) ?? 0) + b.pieces)
  const goods = paper.lines.flatMap((l): PaperLine[] => {
    const pieces = l.kind === 'ITEM' ? Math.min(l.pieces, wanted.get(l.name) ?? 0) : 0
    if (pieces <= 0) return []
    wanted.set(l.name, wanted.get(l.name)! - pieces)
    return [{ ...l, pieces, paidCents: Math.round((l.paidCents * pieces) / l.pieces) }]
  })
  if ([...wanted.values()].some((n) => n > 0) || !goods.length) return null
  const worth = goods.reduce((n, l) => n + l.paidCents, 0)
  const extra = paper.lines.filter((l) => l.kind !== 'ITEM' && l.paidCents > 0)
  const rest = Math.max(0, amountCents - worth)
  if (rest > extra.reduce((n, l) => n + l.paidCents, 0) || worth <= 0) return null
  const put = (lines: PaperLine[], cents: number) => { const parts = share(cents, lines.map((l) => l.paidCents)); return lines.map((l, i) => ({ ...l, fullCents: parts[i], paidCents: parts[i] })) }
  return { rule: 'PAID', currency: paper.currency, totalCents: amountCents, discountCents: 0, lines: [...put(goods, amountCents - rest), ...(rest ? put(extra, rest) : [])].filter((l) => l.paidCents > 0), notes: [] }
}

/** The kept sums of a number, or null for a number that says the goods only. */
export const keptSums = (sums: unknown): PaperSums | null => (sums && typeof sums === 'object' && (sums as PaperSums).rule === 'PAID' ? sums as PaperSums : null)

/** `each…`: one piece before the discount. `discount`: with VAT, of the whole line; `eachDiscountNet`: without VAT, of one piece. */
export interface DrawnLine { name: string; pieces: number; vatPercent: number; gross: number; net: number; vat: number; eachGross: number; eachNet: number; discount: number; eachDiscountNet: number }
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
    lines: sums.lines.map((l, i) => {
      const pieces = l.pieces || 1, paidEach = net[i] / 100 / pieces, off = l.fullCents - l.paidCents
      const eachNet = off > 0 ? l.fullCents / 100 / (1 + l.vatPercent / 100) / pieces : paidEach
      return { name: l.name, pieces: l.pieces, vatPercent: l.vatPercent, gross: l.paidCents / 100, net: net[i] / 100, vat: (l.paidCents - net[i]) / 100, eachGross: l.fullCents / 100 / pieces, eachNet, discount: off / 100, eachDiscountNet: eachNet - paidEach }
    }),
    byRate, net: total / 100, vat: (sums.totalCents - total) / 100, gross: sums.totalCents / 100, discount: sums.discountCents / 100,
  }
}

/**
 * The amounts of a paper without kept sums: the goods only, never a discount or the shipping. By the rule of the moment it
 * was issued, so that it never changes: before 24 December 2026, 12:00 UTC, price × pieces on every channel; after it an
 * eBay line once. Always in "€", and not rounded, as it always was. `paidBackCents`: a credit note shares this over the lines.
 */
export function drawUnkeptPaper(order: Pick<PaperOrder, 'channel' | 'items'>, issuedAt: Date, { usualVat = DEFAULT_VAT, paidBackCents }: { usualVat?: number; paidBackCents?: number } = {}): Drawn {
  const said = order.items.map((item) => unkeptLine(order.channel, item, issuedAt))
  const all = said.reduce((s, l) => s + l.all, 0)
  const factor = paidBackCents === undefined ? 1 : all > 0 ? paidBackCents / 100 / all : 1
  const byRate = new Map<number, { net: number; vat: number }>()
  const lines = order.items.map((item, i): DrawnLine => {
    const vatPercent = vatOfItem(item, usualVat)
    const gross = said[i].all * factor
    const net = gross / (1 + vatPercent / 100)
    const slot = byRate.get(vatPercent) ?? { net: 0, vat: 0 }
    byRate.set(vatPercent, { net: slot.net + net, vat: slot.vat + (gross - net) })
    return { name: orderedSkuOf(item), pieces: item.quantity, vatPercent, gross, net, vat: gross - net, eachGross: said[i].each, eachNet: item.quantity > 0 ? net / item.quantity : net, discount: 0, eachDiscountNet: 0 }
  })
  const sum = (of: (l: DrawnLine) => number) => lines.reduce((s, l) => s + of(l), 0)
  return { lines, byRate, net: sum((l) => l.net), vat: sum((l) => l.vat), gross: sum((l) => l.net) + sum((l) => l.vat), discount: 0 }
}

/** THE amounts of an invoice with a number, wherever they are shown: kept with it, else the goods only, by the rule of its moment. */
export const drawnInvoice = (paper: { sums: unknown; issuedAt: Date }, order: Pick<PaperOrder, 'channel' | 'items'>, usualVat = DEFAULT_VAT): Drawn => { const sums = keptSums(paper.sums); return sums ? drawPaper(sums) : drawUnkeptPaper(order, paper.issuedAt, { usualVat }) }
/** The same of a credit note: without kept sums, the refund's part of the full price of each line. */
export const drawnCreditNote = (paper: { sums: unknown; issuedAt: Date; amountCents: number }, order: Pick<PaperOrder, 'channel' | 'items'>): Drawn => { const sums = keptSums(paper.sums); return sums ? drawPaper(sums) : drawUnkeptPaper(order, paper.issuedAt, { paidBackCents: paper.amountCents }) }
/**
 * From this day on, a paper and a day of takings follow the clock of the business: midnight in Rome, not midnight UTC (01:00 there).
 * Everything of before keeps the day in UTC, as Nexus always counted it: it may be with the tax office already. So 31 December 2026
 * is one hour shorter, and nothing stands in two days or in none.
 */
export const OWN_DAYS_FROM = '2027-01-01'
const utcDay = (at: Date): string => at.toISOString().slice(0, 10)
/** The day of a paper made at this moment, and of a sale in the takings (YYYY-MM-DD). */
export const paperDay = (at: Date, timeZone: string): string => { const own = dayOf(at, timeZone); return own < OWN_DAYS_FROM ? utcDay(at) : own }
/** The year whose row of numbers it takes: the one of its day. */
export const fiscalYearOf = (issuedAt: Date, timeZone: string): number => Number(paperDay(issuedAt, timeZone).slice(0, 4))
/** The day that stands on a paper, printed and in its XML: always a day of the year of its number, also when that was given by an older version. */
export const printedDay = (paper: { issuedAt: Date; fiscalYear: number }, timeZone: string): string =>
  (paper.fiscalYear < Number(OWN_DAYS_FROM.slice(0, 4)) ? utcDay(paper.issuedAt) : paperDay(paper.issuedAt, timeZone))

/** Stamp duty (DPR 642/72): 2 euro on an invoice with more than 77.47 euro without VAT. */
const STAMP = 2, STAMP_ABOVE = 77.47
/** Of a number from before (it keeps no `words`): on every sum without VAT, whatever the reason, and on top of the total. */
export const bolloOf = (paper: Drawn): number => ((paper.byRate.get(0)?.net ?? 0) > STAMP_ABOVE ? STAMP : 0)

type FreeItem = Pick<PaperOrder['items'][number], 'sku' | 'orderedSku' | 'itVatRatePct' | 'itVatNature'>
const withoutVat = <T extends { itVatRatePct?: unknown }>(items: readonly T[]) => items.filter((i) => vatOfItem(i) === 0)
/**
 * Of a new number and of a draft: only for the reasons that owe it (`stamp` in @nexus/shared/vat-reasons), never while nobody
 * chose a reason. The buyer never paid it, so it is named on the paper and does not raise the total.
 */
export function stampOf(paper: Drawn, items: readonly FreeItem[]): number {
  const free = withoutVat(items)
  const owes = (name: string) => !!vatReason((free.find((i) => orderedSkuOf(i) === name) ?? free[0])?.itVatNature)?.stamp
  return paper.lines.reduce((sum, l) => sum + (l.vatPercent === 0 && free.length && owes(l.name) ? l.net : 0), 0) > STAMP_ABOVE ? STAMP : 0
}
/** The reasons of the lines without VAT, for the printed page; `open`: a line has none yet. */
export function reasonsOf(items: readonly FreeItem[]): { reasons: VatReason[]; open: boolean } {
  const all = [...new Set(withoutVat(items).map((i) => vatReason(i.itVatNature)))]
  return { reasons: all.filter((r): r is VatReason => !!r), open: all.includes(null) }
}
/** The price of one piece in the XML: two to eight decimals, so that price × pieces gives the line's sum. */
export const pieceDecimals = (n: number): string => n.toFixed(8).replace(/0{1,6}$/, '')

/**
 * The one reason ("Natura") of the lines with 0 % VAT, for the XML; null when every line has VAT. Without it the tax office
 * refuses the file (00400), so there is no XML then: Nexus never guesses a reason. `kept`: the sums of a number say which
 * lines have 0 %, whatever happened to the order since.
 */
export function reasonWithoutVat(items: ReadonlyArray<{ itVatRatePct?: unknown; itVatNature?: string | null }>, kept?: PaperSums | null): VatReason | null {
  const free = items.filter((i) => vatOfItem(i) === 0)
  if (!(kept ? kept.lines.some((l) => l.vatPercent === 0) : free.length)) return null
  const codes = [...new Set(free.map((i) => i.itVatNature ?? ''))]
  if (!codes.length || codes.includes('')) throw new PaperRefused('A line has 0 % VAT and nobody said why. The tax office takes no electronic invoice without the reason. Open the order, Money and papers, and choose the reason beside the 0 %.')
  if (codes.length > 1) throw new PaperRefused('The lines with 0 % VAT have different reasons. Nexus makes the electronic invoice only for one reason: your accountant makes this one.')
  const reason = vatReason(codes[0])
  if (!reason) throw new PaperRefused(`Nexus does not know the reason "${codes[0]}" for 0 % VAT. Choose it again in the order.`)
  return reason
}
