/**
 * The papers for the tax office that say another sum than the buyer paid. Until 24 December 2026 every paper counted
 * price × pieces, but the price of an eBay line is already the price of all its pieces; and no paper knew a discount or the
 * shipping. Those papers stay as they are (services/fiscal-paper.ts): this list tells the accountant which ones, with the
 * sum on the paper and the right one.
 *
 * It reads only what is stored: the invoices and credit notes that have a number but no kept sums, the days of takings that
 * were over before the repair, and the eBay orders with 2 or more pieces in a line. Nexus never kept a copy of a paper, so
 * the sum on it is worked out again by the rule of the moment it was issued, from the order as it is stored now.
 *
 * eBay is not in the takings: a person adds it by hand (insights/takings.ts gives the right sums). Whoever copied such a
 * wrong sum typed too much on the day of the sale: `typedDays` says at most how much. Nexus does not know what was typed.
 * READ ONLY.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { MissingBusinessIdentityError, requireCompanyIdentity } from '../business-identity.service.js'
import { oldTakingsOf, takingsDay, takingsOf, takingsRuleFrom, TAKINGS_ORDERS, TAKINGS_SELECT, type TakingsOrder } from '../corrispettivi.service.js'
import { bolloOf, creditSums, drawPaper, drawUnkeptPaper, keptSums, PAPER_ORDER_SELECT, paperOf, type Drawn, type PaperOrder, type PaperSums } from '../fiscal-paper.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { oldLineAmount, paidOf, unkeptLine, valuesOf } from '../orders/line-money.js'

export interface WrongPaper {
  kind: 'INVOICE' | 'CREDIT_NOTE' | 'DAY'
  /** 00012/2026, NC-00003/2026, or the day of the takings. */
  number: string
  /** The day it was issued; for takings the day itself. */
  day: string
  order: { id: string; number: string; channel: string } | null
  currency: string
  onPaper: number
  /** null: the channel sent no total, nobody can say it. */
  right: number | null
  /** On the paper less right: above 0 = the paper shows too much. */
  difference: number | null
  /** The day of the sale, Italian time: for an eBay invoice the day whose takings a person typed. null: not eBay. */
  saleDay: string | null
  vatOnPaper: number
  vatRight: number | null
  why: string
}
/** An eBay order with 2 or more pieces in a line that is on no invoice: its lines stood too high on the pages of Nexus. */
export interface EbayOrderShown { id: string; number: string; day: string; currency: string; shown: number; right: number; difference: number; paid: number | null }
/** At most this much too high, if the eBay sums of that day were typed from the wrong invoices or from the old pages. */
export interface TypedDay { day: string; invoices: number; orders: number; tooHigh: number }

export interface WrongPapers {
  papers: WrongPaper[]
  counts: { invoices: number; creditNotes: number; days: number }
  tooMuch: number
  /** Euro cents, over the papers in euro. */
  sums: { onPaper: number; right: number; vatOnPaper: number; vatRight: number }
  ebayOrders: EbayOrderShown[]
  typedDays: TypedDay[]
}

const cents = (euros: number) => Math.round(euros * 100)
const utcDay = (at: Date) => at.toISOString().slice(0, 10)
const STEP = 500

const ORDER = { id: true, ...PAPER_ORDER_SELECT } satisfies Prisma.OrderSelect
const SOLD = { ...ORDER, purchaseDate: true, createdAt: true } satisfies Prisma.OrderSelect

/** Why the two sums differ, in words for the accountant. */
function whyOf(order: PaperOrder, issuedAt: Date | null): string {
  const paid = paidOf(order)
  const said = order.items.reduce((s, i) => s + (issuedAt ? unkeptLine(order.channel, i, issuedAt).all : oldLineAmount(i)), 0)
  const words = [
    ...(cents(said) !== valuesOf(order).reduce((a, b) => a + b, 0) ? ['a line with 2 or more pieces was counted more than once'] : []),
    ...(paid.discount > 0 ? ['the discount was not taken off'] : []),
    ...(paid.shipping + paid.other > 0 ? ['the shipping was left out'] : []),
    ...((order.currencyCode ?? 'EUR') !== 'EUR' ? [`the buyer paid in ${order.currencyCode}, the paper says €`] : []),
    ...(paid.notes.includes('NO_TOTAL') ? ['the channel sent no total: look at the order there'] : []),
  ]
  return words.length ? words.join('; ') : 'rounding'
}

function compare(paper: Pick<WrongPaper, 'kind' | 'number' | 'day' | 'order' | 'currency' | 'why'>, old: { gross: number; vat: number }, right: { gross: number; vat: number } | null): WrongPaper | null {
  const [onPaper, vatOnPaper] = [cents(old.gross), cents(old.vat)]
  const euro = paper.currency === 'EUR'
  if (right && euro && onPaper === cents(right.gross) && Math.abs(vatOnPaper - cents(right.vat)) <= 1) return null
  return { ...paper, saleDay: null, onPaper, right: right && cents(right.gross), difference: right && euro ? onPaper - cents(right.gross) : null, vatOnPaper, vatRight: right && cents(right.vat) }
}

async function oldInvoices(timeZone: string): Promise<WrongPaper[]> {
  const rows = await prisma.fiscalInvoice.findMany({ where: { sums: { equals: Prisma.DbNull } }, orderBy: [{ issuedAt: 'asc' }, { sequenceNumber: 'asc' }], select: { invoiceNumber: true, issuedAt: true, order: { select: SOLD } } })
  const withBollo = (paper: Drawn) => ({ gross: paper.gross + bolloOf(paper), vat: paper.vat })
  return rows.flatMap(({ order, ...inv }) => {
    const right = paperOf(order)
    const wrong = compare(
      { kind: 'INVOICE', number: inv.invoiceNumber, day: dayOf(inv.issuedAt, timeZone), order: { id: order.id, number: order.channelOrderId, channel: order.channel }, currency: order.currencyCode ?? 'EUR', why: whyOf(order, inv.issuedAt) },
      withBollo(drawUnkeptPaper(order, inv.issuedAt)), right.notes.includes('NO_TOTAL') ? null : withBollo(drawPaper(right)))
    return wrong ? [{ ...wrong, saleDay: order.channel === 'EBAY' ? dayOf(order.purchaseDate ?? order.createdAt, timeZone) : null }] : []
  })
}

/** Only a company gets one as a paper. Its sum is what was paid back and is right; its VAT was shared by the wrong lines. */
async function oldCreditNotes(timeZone: string): Promise<WrongPaper[]> {
  const rows = await prisma.creditNote.findMany({
    where: { sums: { equals: Prisma.DbNull }, refund: { return: { order: { fiscalKind: 'B2B' } } } }, orderBy: [{ issuedAt: 'asc' }, { sequenceNumber: 'asc' }],
    select: { creditNoteNumber: true, issuedAt: true, amountCents: true, originalInvoice: { select: { sums: true } }, refund: { select: { return: { select: { order: { select: ORDER } } } } } },
  })
  return rows.flatMap((note) => {
    const order = note.refund.return.order
    if (!order?.items.length) return []
    const lines: PaperSums = keptSums(note.originalInvoice?.sums) ?? paperOf(order)
    return compare(
      { kind: 'CREDIT_NOTE', number: note.creditNoteNumber, day: dayOf(note.issuedAt, timeZone), order: { id: order.id, number: order.channelOrderId, channel: order.channel }, currency: order.currencyCode ?? 'EUR', why: 'the VAT was shared over the lines by their wrong sums' },
      drawUnkeptPaper(order, note.issuedAt, { paidBackCents: note.amountCents }), drawPaper(creditSums(lines, note.amountCents))) ?? []
  })
}

/** Days of takings that were over before the repair. A business without a VAT number could never make such a file. */
async function oldDays(): Promise<WrongPaper[]> {
  const from = await takingsRuleFrom()
  if (!from) return []
  try { await requireCompanyIdentity(['vat'], 'the daily corrispettivi') } catch (error) { if (error instanceof MissingBusinessIdentityError) return []; throw error }
  const days = new Map<string, TakingsOrder[]>()
  for (let after: string | undefined; ;) {
    const orders = await prisma.order.findMany({ where: TAKINGS_ORDERS, orderBy: { id: 'asc' }, take: STEP, ...(after ? { cursor: { id: after }, skip: 1 } : {}), select: TAKINGS_SELECT })
    for (const o of orders) {
      const day = utcDay(o.purchaseDate ?? o.createdAt)
      if (takingsDay(day).end < from) days.set(day, [...(days.get(day) ?? []), o])
    }
    if (orders.length < STEP) break
    after = orders[orders.length - 1].id
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).flatMap(([day, orders]) => {
    const [old, right] = [oldTakingsOf(orders), takingsOf(orders)]
    const why = [...new Set(orders.map((o) => whyOf(o, null)).filter((w) => w !== 'rounding').flatMap((w) => w.split('; ')))].join('; ')
    return compare({ kind: 'DAY', number: day, day, order: null, currency: 'EUR', why: why || 'rounding' },
      { gross: old.totalImponibile + old.totalImposta, vat: old.totalImposta }, right.toCheck.length ? null : { gross: right.totalImponibile + right.totalImposta, vat: right.totalImposta }) ?? []
  })
}

async function ebayOrdersShown(timeZone: string): Promise<EbayOrderShown[]> {
  const rows = await prisma.order.findMany({
    where: { channel: 'EBAY', deletedAt: null, status: { not: 'CANCELLED' }, items: { some: { quantity: { gt: 1 } } }, fiscalInvoice: null },
    orderBy: { purchaseDate: 'asc' }, take: 5000, select: SOLD,
  })
  return rows.flatMap((o) => {
    const shown = cents(o.items.reduce((s, i) => s + oldLineAmount(i), 0))
    const right = valuesOf(o).reduce((a, b) => a + b, 0)
    const paid = paidOf(o)
    return shown === right ? [] : [{ id: o.id, number: o.channelOrderId, day: dayOf(o.purchaseDate ?? o.createdAt, timeZone), currency: o.currencyCode ?? 'EUR', shown, right, difference: shown - right, paid: paid.notes.includes('NO_TOTAL') ? null : paid.total }]
  })
}

/** Per day of the sale: what a person typed too much at most, when they copied the sums of the wrong invoices or old pages. */
export function typedDaysOf(invoices: readonly WrongPaper[], orders: readonly EbayOrderShown[]): TypedDay[] {
  const days = new Map<string, TypedDay>()
  const add = (day: string, what: 'invoices' | 'orders', cents: number) => {
    const slot = days.get(day) ?? { day, invoices: 0, orders: 0, tooHigh: 0 }
    days.set(day, { ...slot, [what]: slot[what] + 1, tooHigh: slot.tooHigh + cents })
  }
  for (const p of invoices) if (p.saleDay && (p.difference ?? 0) > 0) add(p.saleDay, 'invoices', p.difference!)
  for (const o of orders) { const over = o.shown - (o.paid ?? o.right); if (o.currency === 'EUR' && over > 0) add(o.day, 'orders', over) }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

const held = new WorkspaceCache<'papers', { at: number; answer: WrongPapers }>(1)
export const forgetWrongPapers = () => held.clear()

export async function wrongPapers(): Promise<WrongPapers> {
  const known = held.get('papers')
  if (known && Date.now() - known.at < 10 * 60_000) return known.answer
  const { timeZone } = await businessPlace()
  const [invoices, creditNotes, days, ebayOrders] = await Promise.all([oldInvoices(timeZone), oldCreditNotes(timeZone), oldDays(), ebayOrdersShown(timeZone)])
  const papers = [...invoices, ...creditNotes, ...days]
  const sure = papers.filter((p) => p.currency === 'EUR' && p.right !== null)
  const sum = (of: (p: WrongPaper) => number | null) => sure.reduce((s, p) => s + (of(p) ?? 0), 0)
  const answer: WrongPapers = {
    papers, counts: { invoices: invoices.length, creditNotes: creditNotes.length, days: days.length }, tooMuch: papers.filter((p) => (p.difference ?? 0) > 0).length,
    sums: { onPaper: sum((p) => p.onPaper), right: sum((p) => p.right), vatOnPaper: sum((p) => p.vatOnPaper), vatRight: sum((p) => p.vatRight) }, ebayOrders, typedDays: typedDaysOf(invoices, ebayOrders),
  }
  held.set('papers', { at: Date.now(), answer })
  return answer
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** The red line of "Fix first"; null when every paper is right. */
export function papersFix({ papers, counts, tooMuch, ebayOrders }: WrongPapers) {
  if (!papers.length && !ebayOrders.length) return null
  const line = { kind: 'WRONG_PAPERS' as const, country: null, area: null, orders: papers.length || ebayOrders.length, paid: 0, usualPercent: null, rates: null, list: [] }
  // No paper of Nexus is wrong, but a person can have copied these orders for the accountant.
  if (!papers.length) return { ...line, title: `${many(ebayOrders.length, 'eBay order')} showed too much`, detail: 'The lines stood too high on the pages of Nexus. If somebody copied them for the accountant, they must see the list.' }
  const all = tooMuch === papers.length
  return {
    ...line,
    title: `${many(papers.length, 'paper')} ${papers.length === 1 ? 'shows' : 'show'} ${all ? 'too much' : 'a wrong sum'}`,
    detail: `${[counts.invoices && many(counts.invoices, 'invoice'), counts.creditNotes && many(counts.creditNotes, 'credit note'), counts.days && many(counts.days, 'day of takings', 'days of takings')].filter(Boolean).join(', ')}. Your accountant must see them.`,
  }
}
