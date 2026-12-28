/**
 * The takings of each day (corrispettivi) as the file of that day says them, and beside them what is NOT inside: eBay. The
 * file never holds eBay (services/corrispettivi.service.ts); a person adds it by hand, so they need its right sums, by VAT
 * rate. Both sides of a day count the same way (services/paper-rule.ts): the goods only, or what the buyers paid; `buyersPaid`
 * always says the second one. Information only: no file and no sum of the takings changes. READ ONLY.
 *
 * WHICH ORDERS: one rule for both sides (corrispettivi.service.ts takingsPlaceOf), so a day never counts an order here that the
 * file would leave out. What the file leaves out is named with its reason, the buyers nobody marked are named too, and so is
 * what the day said by the rule until 25 December 2026, when that was another sum. Money that went back to buyers of the file is said
 * on its day (`file.paidBack`); like eBay's it is in no sum.
 *
 * eBay: sold on that day (time of the business), not cancelled. Apart, never in the sum: orders to companies (they get an
 * invoice) and to other countries (OSS), money that was paid back on that day, and the orders a person must look at, with
 * their number: no total, no country, Livigno and Campione, or not paid in euro.
 */
import prisma from '../../db.js'
import { MissingBusinessIdentityError, requireCompanyIdentity } from '../business-identity.service.js'
import { EBAY_SALES, goodsTakingsOf, oldTakingsOf, splitTakings, takingsDay, takingsOf, takingsPaidBack, takingsPlaceOf, TAKINGS_ORDERS, TAKINGS_SELECT, wasInside, type Takings, type TakingsOrder, type TakingsOutside } from '../corrispettivi.service.js'
import { paperDay } from '../fiscal-paper.js'
import { centsOf } from '../orders/line-money.js'
import { dayOf, daysOf, type Period } from '../numbers/period.js'
import { readRefunds } from '../numbers/refunds.js'
import { readingContext } from '../numbers/sales.js'
import { countsWhatWasPaid, paperRule } from '../paper-rule.js'

/** Cents, with VAT where nothing else is said. */
export interface DaySums { orders: number; /** What this day counts. */ sum: number; /** What the buyers paid, with shipping and less discounts. */ buyersPaid: number; byRate: Array<{ rate: number; net: number; vat: number }> }
export interface TakingsDay {
  day: string
  /** This day counts the goods only, without shipping and discounts. */
  goodsOnly: boolean
  /** `paidBack`: went back to buyers of the file on this day, not taken off. `toCheck`: orders without a total. `notMarked`: inside, but nobody marked the buyer. `before`: the sum by the rule until 25 December 2026, null when it is the same. */
  file: DaySums & { paidBack: number; toCheck: number; notMarked: TakingsOutside['orders']; outside: TakingsOutside[]; before: { orders: number; sum: number } | null }
  ebay: DaySums & { withInvoice: { orders: number; sum: number }; paidBack: number; toCheck: string[] }
}
export interface TakingsAnswer {
  /** Do new takings count what the buyers paid (services/paper-rule.ts)? */
  on: boolean
  days: TakingsDay[]
  /** eBay orders of these days that never belong in the takings. */
  apart: { companies: number; abroad: number }
  /** Why the file of a day cannot be made for this business; null when it can. */
  fileHeld: string | null
}

const cents = (euros: number) => Math.round(euros * 100)
const all = (t: Takings) => cents(t.totalImponibile + t.totalImposta)
const sumsOf = (orders: number, t: Takings, paid: Takings): DaySums => ({ orders, sum: all(t), buyersPaid: all(paid), byRate: t.byRate.map((r) => ({ rate: r.rate, net: cents(r.imponibile), vat: cents(r.imposta) })) })
const ordersOf = (orders: readonly TakingsOrder[]): TakingsOutside['orders'] => orders.map((o) => ({ id: o.id, number: o.channelOrderId, paid: centsOf(o.totalPrice) || null, currency: o.currencyCode ?? 'EUR' }))
const group = <T,>(rows: readonly T[], key: (row: T) => string) => { const out = new Map<string, T[]>(); for (const row of rows) out.set(key(row), [...(out.get(key(row)) ?? []), row]); return out }

async function fileHeld(): Promise<string | null> {
  try { await requireCompanyIdentity(['vat'], 'the daily corrispettivi'); return null } catch (error) { if (error instanceof MissingBusinessIdentityError) return error.message; throw error }
}

export async function takingsByDay(period: Pick<Period, 'firstDay' | 'lastDay' | 'from' | 'to' | 'timeZone'>): Promise<TakingsAnswer> {
  const [first, last] = [takingsDay(period.firstDay, period.timeZone).start, takingsDay(period.lastDay, period.timeZone).end]
  const sold = (gte: Date, lte: Date) => [{ OR: [{ purchaseDate: { gte, lte } }, { purchaseDate: null, createdAt: { gte, lte } }] }]
  const ctx = await readingContext()
  const [inFile, ebay, refunds, rule, held, fileBack] = await Promise.all([
    prisma.order.findMany({ where: { ...TAKINGS_ORDERS, AND: sold(first, last) }, select: TAKINGS_SELECT }),
    prisma.order.findMany({
      where: { ...EBAY_SALES, AND: sold(period.from, new Date(period.to.getTime() - 1)) },
      select: { ...TAKINGS_SELECT, fiscalInvoice: { select: { id: true } } },
    }),
    readRefunds(period, ctx, ['EBAY']), paperRule(), fileHeld(), takingsPaidBack(first, last),
  ])
  // An eBay order that was paid back stays a sale of its day; its money stands apart (`paidBack`).
  const home = (country: string | null) => country === ctx.place.country
  const placed = ebay.map((order) => { const why = takingsPlaceOf({ ...order, status: 'DELIVERED' }, ctx.place.country); return { order, why: why ?? ((centsOf(order.totalPrice) ?? 0) > 0 ? null : 'NO_TOTAL' as const) } })
  const atHome = placed.filter((o) => o.why !== 'COMPANY' && o.why !== 'ABROAD')
  const back = refunds.lines.filter((r) => r.country === null || home(r.country))
  const companies = new Set((back.length ? await prisma.order.findMany({ where: { id: { in: [...new Set(back.flatMap((r) => r.orderId ?? []))] }, fiscalKind: 'B2B' }, select: { id: true } }) : []).map((o) => o.id))

  const files = group(inFile, (o) => paperDay(o.purchaseDate ?? o.createdAt, period.timeZone))
  const ebayDays = group(atHome, ({ order }) => dayOf(order.purchaseDate ?? order.createdAt, period.timeZone))
  const backDays = group(back.filter((r) => !r.orderId || !companies.has(r.orderId)), (r) => r.day)
  const days = daysOf(period.firstDay, period.lastDay).flatMap((day): TakingsDay[] => {
    const [ofDay, sales, paidBack] = [files.get(day) ?? [], ebayDays.get(day) ?? [], (backDays.get(day) ?? []).reduce((s, r) => s + (r.paidEur ?? 0), 0)]
    if (!ofDay.length && !sales.length && !paidBack && !fileBack.get(day)) return []
    const { inside: own, notMarked, outside } = splitTakings(ofDay, ctx.place.country)
    const then = ofDay.filter(wasInside)
    const goodsOnly = !countsWhatWasPaid(rule, day)
    const paid = takingsOf(own)
    const byRule = (orders: TakingsOrder[]) => (goodsOnly ? goodsTakingsOf(orders) : takingsOf(orders))
    const sure: TakingsOrder[] = sales.filter((o) => !o.why).map((o) => o.order)
    const invoiced = sales.filter((o) => !o.why && o.order.fiscalInvoice).map((o) => o.order)
    const fileOf = (orders: TakingsOrder[]) => all(goodsOnly ? oldTakingsOf(orders) : takingsOf(orders))
    return [{
      day, goodsOnly, file: { ...sumsOf(own.length, goodsOnly ? oldTakingsOf(own) : paid, paid), paidBack: fileBack.get(day) ?? 0, toCheck: paid.toCheck.length,
        notMarked: ordersOf(notMarked), outside, before: then.length === own.length && fileOf(then) === fileOf(own) ? null : { orders: then.length, sum: fileOf(then) } },
      ebay: { ...sumsOf(sure.length, byRule(sure), takingsOf(sure)), withInvoice: { orders: invoiced.length, sum: all(byRule(invoiced)) }, paidBack, toCheck: sales.filter((o) => o.why).map((o) => o.order.channelOrderId) },
    }]
  })
  const apart = (why: 'COMPANY' | 'ABROAD') => placed.filter((o) => o.why === why).length
  return { on: rule.on, days, apart: { companies: apart('COMPANY'), abroad: apart('ABROAD') }, fileHeld: held }
}
