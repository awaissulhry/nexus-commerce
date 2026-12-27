/**
 * The papers for the tax office that do not say what the buyer paid, for the accountant. Two lists that must never be mixed:
 *
 *   papers     WRONG. Until 24 December 2026 every paper counted price × pieces, but the price of an eBay line is already the
 *              price of all its pieces; and a paper says € also when the buyer paid in another money. Nexus counted these wrong
 *   goodsOnly  NOT wrong: they say the goods at their full price, without shipping and discounts, because the business counts
 *              that way until a person turns the other way on (services/paper-rule.ts). Papers of today can stand here
 *
 * `right` of a wrong paper follows the way the business counts now: the goods alone, or what the buyer paid.
 *
 * Papers stay as they are (services/fiscal-paper.ts). It reads only what is stored: the invoices and credit notes that have a
 * number but no kept sums, the days of takings that are over, and the eBay orders with 2 or more pieces in a line. Nexus never
 * kept a copy of a paper, so the sum on it is worked out again by the rule of the moment it was issued, from the order as it is
 * stored now.
 *
 * eBay is not in the takings: a person adds it by hand (insights/takings.ts gives the right sums). Whoever copied such a
 * wrong sum typed too much on the day of the sale: `typedDays` says at most how much. Nexus does not know what was typed.
 * READ ONLY.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { MissingBusinessIdentityError, requireCompanyIdentity } from '../business-identity.service.js'
import { oldTakingsOf, takingsDay, takingsOf, takingsPlaceOf, TAKINGS_ORDERS, TAKINGS_SELECT, type TakingsOrder } from '../corrispettivi.service.js'
import { bolloOf, creditSums, drawPaper, drawUnkeptPaper, goodsOf, keptSums, PAPER_ORDER_SELECT, paperDay, paperOf, printedDay, type Drawn, type PaperOrder } from '../fiscal-paper.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { oldLineAmount, paidOf, unkeptLine, valuesOf } from '../orders/line-money.js'
import { countsWhatWasPaid, paperRule, type PaperRule } from '../paper-rule.js'

export interface WrongPaper {
  kind: 'INVOICE' | 'CREDIT_NOTE' | 'DAY'
  /** 00012/2026, NC-00003/2026, or the day of the takings. */
  number: string
  /** The day it was issued; for takings the day itself. */
  day: string
  order: { id: string; number: string; channel: string } | null
  currency: string
  onPaper: number
  /** For a paper of `goodsOnly`: what the buyer paid. null: the channel sent no total, nobody can say it. */
  right: number | null
  /** On the paper less right: above 0 = the paper shows more. */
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
  /** Does this business count what the buyer paid now? */
  on: boolean
  papers: WrongPaper[]
  counts: { invoices: number; creditNotes: number }
  tooMuch: number
  /** Euro cents, over the wrong papers in euro. */
  sums: { onPaper: number; right: number; vatOnPaper: number; vatRight: number }
  goodsOnly: WrongPaper[]
  goodsOnlyCounts: { invoices: number; creditNotes: number; days: number }
  ebayOrders: EbayOrderShown[]
  typedDays: TypedDay[]
}

const cents = (euros: number) => Math.round(euros * 100)
const STEP = 500

const ORDER = { id: true, ...PAPER_ORDER_SELECT } satisfies Prisma.OrderSelect
const SOLD = { ...ORDER, purchaseDate: true, createdAt: true } satisfies Prisma.OrderSelect

/** What Nexus counted wrong on this paper, in words for the accountant; none = the goods on it are right. */
function mistakesOf(order: PaperOrder, issuedAt: Date): string[] {
  const said = cents(order.items.reduce((s, i) => s + unkeptLine(order.channel, i, issuedAt).all, 0))
  const goods = valuesOf(order).reduce((a, b) => a + b, 0)
  // A price of one piece is rounded: up to a cent for each piece is no mistake.
  const rounding = order.items.reduce((n, i) => n + i.quantity, 0)
  return [
    ...(Math.abs(said - goods) > rounding ? ['a line with 2 or more pieces was counted more than once'] : []),
    ...((order.currencyCode ?? 'EUR') !== 'EUR' ? [`the buyer paid in ${order.currencyCode}, the paper says €`] : []),
  ]
}
/** What the buyer paid beside the goods, or less than them. */
function besideGoods(order: PaperOrder): string[] {
  const paid = paidOf(order)
  return [
    ...(paid.discount > 0 ? ['without the discount'] : []), ...(paid.shipping + paid.other > 0 ? ['without the shipping'] : []),
    ...(paid.notes.includes('NO_TOTAL') ? ['the channel sent no total: look at the order there'] : []),
  ]
}

interface Sums { gross: number; vat: number }
type Paper = Pick<WrongPaper, 'kind' | 'number' | 'day' | 'order' | 'currency' | 'saleDay'>
interface Found { wrong?: WrongPaper; goodsOnly?: WrongPaper }

const row = (paper: Paper, on: Sums, right: Sums | null, why: string): WrongPaper => {
  const [onPaper, vatOnPaper] = [cents(on.gross), cents(on.vat)]
  return { ...paper, onPaper, right: right && cents(right.gross), difference: right && paper.currency === 'EUR' ? onPaper - cents(right.gross) : null, vatOnPaper, vatRight: right && cents(right.vat), why }
}
const same = (a: Sums, b: Sums) => cents(a.gross) === cents(b.gross) && Math.abs(cents(a.vat) - cents(b.vat)) <= 1

/** `goods` = the goods alone, counted right; `paid` = what the buyer paid, null when nobody knows it. */
function judge(paper: Paper, on: Sums, { goods, paid }: { goods: Sums; paid: Sums | null }, mistakes: string[], beside: string[], rule: PaperRule): Found {
  if (mistakes.length) return { wrong: row(paper, on, rule.on ? paid : goods, [...mistakes, ...(rule.on ? beside : [])].join('; ')) }
  return paid && same(on, paid) ? {} : { goodsOnly: row({ ...paper, saleDay: null }, on, paid, beside.join('; ') || 'rounding') }
}

const orderOf = (o: { id: string; channelOrderId: string; channel: string }) => ({ id: o.id, number: o.channelOrderId, channel: o.channel })

async function invoices(timeZone: string, rule: PaperRule): Promise<Found[]> {
  const rows = await prisma.fiscalInvoice.findMany({ where: { sums: { equals: Prisma.DbNull } }, orderBy: [{ issuedAt: 'asc' }, { sequenceNumber: 'asc' }], select: { id: true, invoiceNumber: true, fiscalYear: true, issuedAt: true, order: { select: SOLD } } })
  // Only on a number from before the stamp duty stands in the total (fiscal-paper.ts).
  const before = new Set((await prisma.fiscalInvoice.findMany({ where: { sums: { equals: Prisma.DbNull }, words: { equals: Prisma.DbNull } }, select: { id: true } })).map((i) => i.id))
  return rows.map(({ order, ...inv }) => {
    const withBollo = (paper: Drawn) => ({ gross: paper.gross + (before.has(inv.id) ? bolloOf(paper) : 0), vat: paper.vat })
    const paid = paperOf(order)
    return judge(
      { kind: 'INVOICE', number: inv.invoiceNumber, day: printedDay(inv, timeZone), order: orderOf(order), currency: order.currencyCode ?? 'EUR', saleDay: order.channel === 'EBAY' ? dayOf(order.purchaseDate ?? order.createdAt, timeZone) : null },
      withBollo(drawUnkeptPaper(order, inv.issuedAt)), { goods: withBollo(drawPaper(goodsOf(order))), paid: paid.notes.includes('NO_TOTAL') ? null : withBollo(drawPaper(paid)) },
      mistakesOf(order, inv.issuedAt), besideGoods(order), rule)
  })
}

/** Only a company gets one as a paper. Its sum is what was paid back and is right; its VAT was shared by the lines of then. */
async function creditNotes(timeZone: string, rule: PaperRule): Promise<Found[]> {
  const rows = await prisma.creditNote.findMany({
    where: { sums: { equals: Prisma.DbNull }, refund: { return: { order: { fiscalKind: 'B2B' } } } }, orderBy: [{ issuedAt: 'asc' }, { sequenceNumber: 'asc' }],
    select: { creditNoteNumber: true, fiscalYear: true, issuedAt: true, amountCents: true, originalInvoice: { select: { sums: true } }, refund: { select: { return: { select: { order: { select: ORDER } } } } } },
  })
  return rows.map((note) => {
    const order = note.refund.return.order
    if (!order?.items.length) return {}
    const [on, goods, paid] = [drawUnkeptPaper(order, note.issuedAt, { paidBackCents: note.amountCents }), drawPaper(creditSums(goodsOf(order), note.amountCents)), drawPaper(creditSums(keptSums(note.originalInvoice?.sums) ?? paperOf(order), note.amountCents))]
    const pounds = (order.currencyCode ?? 'EUR') !== 'EUR' ? [`the buyer paid in ${order.currencyCode}, the paper says €`] : []
    return judge(
      { kind: 'CREDIT_NOTE', number: note.creditNoteNumber, day: printedDay(note, timeZone), order: orderOf(order), currency: order.currencyCode ?? 'EUR', saleDay: null },
      on, { goods, paid }, [...(same(on, goods) ? [] : ['the VAT was shared over the lines by their wrong sums']), ...pounds], same(on, goods) ? ['the VAT is shared over the lines without shipping and discount'] : [], rule)
  })
}

/** Days of takings that are over and count the goods only. A business without a VAT number could never make such a file. */
async function days(rule: PaperRule, now: Date): Promise<Found[]> {
  try { await requireCompanyIdentity(['vat'], 'the daily corrispettivi') } catch (error) { if (error instanceof MissingBusinessIdentityError) return []; throw error }
  const { country, timeZone } = await businessPlace()
  const byDay = new Map<string, TakingsOrder[]>()
  for (let after: string | undefined; ;) {
    const orders = await prisma.order.findMany({ where: TAKINGS_ORDERS, orderBy: { id: 'asc' }, take: STEP, ...(after ? { cursor: { id: after }, skip: 1 } : {}), select: TAKINGS_SELECT })
    for (const o of orders) {
      // Only what the file of the day holds.
      if (takingsPlaceOf(o, country)) continue
      const day = paperDay(o.purchaseDate ?? o.createdAt, timeZone)
      if (takingsDay(day, timeZone).end < now && !countsWhatWasPaid(rule, day)) byDay.set(day, [...(byDay.get(day) ?? []), o])
    }
    if (orders.length < STEP) break
    after = orders[orders.length - 1].id
  }
  const sums = (t: { totalImponibile: number; totalImposta: number }) => ({ gross: t.totalImponibile + t.totalImposta, vat: t.totalImposta })
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, orders]) => {
    const [on, paid] = [sums(oldTakingsOf(orders)), takingsOf(orders)]
    return judge({ kind: 'DAY', number: day, day, order: null, currency: 'EUR', saleDay: null }, on, { goods: on, paid: paid.toCheck.length ? null : sums(paid) }, [], [...new Set(orders.flatMap(besideGoods))], rule)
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
export function typedDaysOf(invoices: readonly WrongPaper[], orders: readonly EbayOrderShown[], on: boolean): TypedDay[] {
  const days = new Map<string, TypedDay>()
  const add = (day: string, what: 'invoices' | 'orders', cents: number) => {
    const slot = days.get(day) ?? { day, invoices: 0, orders: 0, tooHigh: 0 }
    days.set(day, { ...slot, [what]: slot[what] + 1, tooHigh: slot.tooHigh + cents })
  }
  for (const p of invoices) if (p.saleDay && (p.difference ?? 0) > 0) add(p.saleDay, 'invoices', p.difference!)
  for (const o of orders) { const over = o.shown - ((on ? o.paid : null) ?? o.right); if (o.currency === 'EUR' && over > 0) add(o.day, 'orders', over) }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

const held = new WorkspaceCache<'papers', { at: number; rule: string; answer: WrongPapers }>(1)
export const forgetWrongPapers = () => held.clear()

export async function wrongPapers(now: Date = new Date()): Promise<WrongPapers> {
  const rule = await paperRule()
  const stamp = JSON.stringify(rule)
  const known = held.get('papers')
  if (known && known.rule === stamp && Date.now() - known.at < 10 * 60_000) return known.answer
  const { timeZone } = await businessPlace()
  const [[inv, notes, takings], ebayOrders] = await Promise.all([Promise.all([invoices(timeZone, rule), creditNotes(timeZone, rule), days(rule, now)]), ebayOrdersShown(timeZone)])
  const wrong = (found: Found[]) => found.flatMap((f) => f.wrong ?? []), goods = (found: Found[]) => found.flatMap((f) => f.goodsOnly ?? [])
  const papers = [...wrong(inv), ...wrong(notes)]
  const sure = papers.filter((p) => p.currency === 'EUR' && p.right !== null)
  const sum = (of: (p: WrongPaper) => number | null) => sure.reduce((s, p) => s + (of(p) ?? 0), 0)
  const answer: WrongPapers = {
    on: rule.on, papers, counts: { invoices: wrong(inv).length, creditNotes: wrong(notes).length }, tooMuch: papers.filter((p) => (p.difference ?? 0) > 0).length,
    sums: { onPaper: sum((p) => p.onPaper), right: sum((p) => p.right), vatOnPaper: sum((p) => p.vatOnPaper), vatRight: sum((p) => p.vatRight) },
    goodsOnly: [...goods(inv), ...goods(notes), ...goods(takings)], goodsOnlyCounts: { invoices: goods(inv).length, creditNotes: goods(notes).length, days: goods(takings).length },
    ebayOrders, typedDays: typedDaysOf(wrong(inv), ebayOrders, rule.on),
  }
  held.set('papers', { at: Date.now(), rule: stamp, answer })
  return answer
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** The red line of "Fix first"; null when Nexus counted every paper right. Papers without shipping and discounts are no mistake. */
export function papersFix({ papers, counts, tooMuch, ebayOrders }: WrongPapers) {
  if (!papers.length && !ebayOrders.length) return null
  const line = { kind: 'WRONG_PAPERS' as const, country: null, area: null, orders: papers.length || ebayOrders.length, paid: 0, usualPercent: null, rates: null, list: [] }
  // No paper of Nexus is wrong, but a person can have copied these orders for the accountant.
  if (!papers.length) return { ...line, title: `${many(ebayOrders.length, 'eBay order')} showed too much`, detail: 'The lines stood too high on the pages of Nexus. If somebody copied them for the accountant, they must see the list.' }
  const all = tooMuch === papers.length
  return {
    ...line,
    title: `${many(papers.length, 'paper')} ${papers.length === 1 ? 'shows' : 'show'} ${all ? 'too much' : 'a wrong sum'}`,
    detail: `${[counts.invoices && many(counts.invoices, 'invoice'), counts.creditNotes && many(counts.creditNotes, 'credit note')].filter(Boolean).join(', ')}. Your accountant must see them.`,
  }
}
