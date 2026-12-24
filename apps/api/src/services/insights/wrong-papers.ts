/**
 * The papers for the tax office that say another sum than the buyer paid. Until 24 December 2026 every paper counted
 * price × pieces, but the price of an eBay line is already the price of all its pieces; and no paper knew a discount or the
 * shipping. Those papers stay as they are (services/fiscal-paper.ts): this list tells the accountant which ones, with the
 * sum on the paper and the right one.
 *
 * It reads only what is stored: the invoices and credit notes that have a number from before, the days of takings that were
 * over before the repair, and the eBay orders with 2 or more pieces in a line. Nexus never kept a copy of a paper, so the
 * sum on it is worked out again by the rule of then, from the order as it is stored now. READ ONLY.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { MissingBusinessIdentityError, requireCompanyIdentity } from '../business-identity.service.js'
import { oldTakingsOf, takingsDay, takingsOf, takingsRuleFrom, TAKINGS_ORDERS, TAKINGS_SELECT, type TakingsOrder } from '../corrispettivi.service.js'
import { bolloOf, creditSums, drawOldPaper, drawPaper, keptSums, paperOf, type Drawn, type PaperOrder, type PaperSums } from '../fiscal-paper.js'
import { MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, oldLineAmount, paidOf, valuesOf } from '../orders/line-money.js'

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
  vatOnPaper: number
  vatRight: number | null
  why: string
}
/** An eBay order with 2 or more pieces in a line that is on no invoice: its lines stood too high on the pages of Nexus. */
export interface EbayOrderShown { id: string; number: string; day: string; currency: string; shown: number; right: number; difference: number; paid: number | null }

export interface WrongPapers {
  papers: WrongPaper[]
  counts: { invoices: number; creditNotes: number; days: number }
  tooMuch: number
  /** Euro cents, over the papers in euro. */
  sums: { onPaper: number; right: number; vatOnPaper: number; vatRight: number }
  ebayOrders: EbayOrderShown[]
  /** eBay orders to private buyers: the takings never held them. */
  ebayOutsideTakings: number
}

const cents = (euros: number) => Math.round(euros * 100)
const dayOf = (at: Date) => at.toISOString().slice(0, 10)
const STEP = 500

const ITEMS = { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { sku: true, orderedSku: true, itVatRatePct: true, ...MONEY_ITEM_SELECT } } satisfies Prisma.Order$itemsArgs
const ORDER = { id: true, channelOrderId: true, currencyCode: true, ...MONEY_ORDER_SELECT, items: ITEMS } satisfies Prisma.OrderSelect

/** Why the two sums differ, in words for the accountant. */
function whyOf(order: PaperOrder): string {
  const paid = paidOf(order)
  const words = [
    ...(cents(order.items.reduce((s, i) => s + oldLineAmount(i), 0)) !== valuesOf(order).reduce((a, b) => a + b, 0) ? ['a line with 2 or more pieces was counted more than once'] : []),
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
  return { ...paper, onPaper, right: right && cents(right.gross), difference: right && euro ? onPaper - cents(right.gross) : null, vatOnPaper, vatRight: right && cents(right.vat) }
}

async function oldInvoices(): Promise<WrongPaper[]> {
  const rows = await prisma.fiscalInvoice.findMany({ where: { sums: { equals: Prisma.DbNull } }, orderBy: { issuedAt: 'asc' }, select: { invoiceNumber: true, issuedAt: true, order: { select: ORDER } } })
  const withBollo = (paper: Drawn) => ({ gross: paper.gross + bolloOf(paper), vat: paper.vat })
  return rows.flatMap(({ order, ...inv }) => {
    const right = paperOf(order)
    return compare(
      { kind: 'INVOICE', number: inv.invoiceNumber, day: dayOf(inv.issuedAt), order: { id: order.id, number: order.channelOrderId, channel: order.channel }, currency: order.currencyCode ?? 'EUR', why: whyOf(order) },
      withBollo(drawOldPaper(order.items)), right.notes.includes('NO_TOTAL') ? null : withBollo(drawPaper(right))) ?? []
  })
}

/** Only a company gets one as a paper. Its sum is what was paid back and is right; its VAT was shared by the wrong lines. */
async function oldCreditNotes(): Promise<WrongPaper[]> {
  const rows = await prisma.creditNote.findMany({
    where: { sums: { equals: Prisma.DbNull }, refund: { return: { order: { fiscalKind: 'B2B' } } } }, orderBy: { issuedAt: 'asc' },
    select: { creditNoteNumber: true, issuedAt: true, amountCents: true, originalInvoice: { select: { sums: true } }, refund: { select: { return: { select: { order: { select: ORDER } } } } } },
  })
  return rows.flatMap((note) => {
    const order = note.refund.return.order
    if (!order?.items.length) return []
    const gross = order.items.reduce((s, i) => s + oldLineAmount(i), 0)
    const lines: PaperSums = keptSums(note.originalInvoice?.sums) ?? paperOf(order)
    return compare(
      { kind: 'CREDIT_NOTE', number: note.creditNoteNumber, day: dayOf(note.issuedAt), order: { id: order.id, number: order.channelOrderId, channel: order.channel }, currency: order.currencyCode ?? 'EUR', why: 'the VAT was shared over the lines by their wrong sums' },
      drawOldPaper(order.items, undefined, gross > 0 ? note.amountCents / 100 / gross : 1), drawPaper(creditSums(lines, note.amountCents))) ?? []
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
      const day = dayOf(o.purchaseDate ?? o.createdAt)
      if (takingsDay(day).end < from) days.set(day, [...(days.get(day) ?? []), o])
    }
    if (orders.length < STEP) break
    after = orders[orders.length - 1].id
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).flatMap(([day, orders]) => {
    const [old, right] = [oldTakingsOf(orders), takingsOf(orders)]
    const why = [...new Set(orders.map(whyOf).filter((w) => w !== 'rounding').flatMap((w) => w.split('; ')))].join('; ')
    return compare({ kind: 'DAY', number: day, day, order: null, currency: 'EUR', why: why || 'rounding' },
      { gross: old.totalImponibile + old.totalImposta, vat: old.totalImposta }, right.toCheck.length ? null : { gross: right.totalImponibile + right.totalImposta, vat: right.totalImposta }) ?? []
  })
}

async function ebayOrdersShown(): Promise<EbayOrderShown[]> {
  const rows = await prisma.order.findMany({
    where: { channel: 'EBAY', deletedAt: null, status: { not: 'CANCELLED' }, items: { some: { quantity: { gt: 1 } } }, fiscalInvoice: null },
    orderBy: { purchaseDate: 'asc' }, take: 5000, select: { ...ORDER, purchaseDate: true, createdAt: true },
  })
  return rows.flatMap((o) => {
    const shown = cents(o.items.reduce((s, i) => s + oldLineAmount(i), 0))
    const right = valuesOf(o).reduce((a, b) => a + b, 0)
    const paid = paidOf(o)
    return shown === right ? [] : [{ id: o.id, number: o.channelOrderId, day: dayOf(o.purchaseDate ?? o.createdAt), currency: o.currencyCode ?? 'EUR', shown, right, difference: shown - right, paid: paid.notes.includes('NO_TOTAL') ? null : paid.total }]
  })
}

const held = new WorkspaceCache<'papers', { at: number; answer: WrongPapers }>(1)
export const forgetWrongPapers = () => held.clear()

export async function wrongPapers(): Promise<WrongPapers> {
  const known = held.get('papers')
  if (known && Date.now() - known.at < 10 * 60_000) return known.answer
  const [invoices, creditNotes, days, ebayOrders, ebayOutsideTakings] = await Promise.all([
    oldInvoices(), oldCreditNotes(), oldDays(), ebayOrdersShown(),
    prisma.order.count({ where: { ...TAKINGS_ORDERS, channel: 'EBAY', deletedAt: null } }),
  ])
  const papers = [...invoices, ...creditNotes, ...days]
  const sure = papers.filter((p) => p.currency === 'EUR' && p.right !== null)
  const sum = (of: (p: WrongPaper) => number | null) => sure.reduce((s, p) => s + (of(p) ?? 0), 0)
  const answer: WrongPapers = {
    papers, counts: { invoices: invoices.length, creditNotes: creditNotes.length, days: days.length }, tooMuch: papers.filter((p) => (p.difference ?? 0) > 0).length,
    sums: { onPaper: sum((p) => p.onPaper), right: sum((p) => p.right), vatOnPaper: sum((p) => p.vatOnPaper), vatRight: sum((p) => p.vatRight) }, ebayOrders, ebayOutsideTakings,
  }
  held.set('papers', { at: Date.now(), answer })
  return answer
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** The red line of "Fix first"; null when every paper is right. */
export function papersFix({ papers, counts, tooMuch }: WrongPapers) {
  if (!papers.length) return null
  const all = tooMuch === papers.length
  return {
    kind: 'WRONG_PAPERS' as const, country: null, area: null, orders: papers.length, paid: 0, usualPercent: null, rates: null, list: [],
    title: `${many(papers.length, 'paper')} ${papers.length === 1 ? 'shows' : 'show'} ${all ? 'too much' : 'a wrong sum'}`,
    detail: `${[counts.invoices && many(counts.invoices, 'invoice'), counts.creditNotes && many(counts.creditNotes, 'credit note'), counts.days && many(counts.days, 'day of takings', 'days of takings')].filter(Boolean).join(', ')}. Your accountant must see them.`,
  }
}
