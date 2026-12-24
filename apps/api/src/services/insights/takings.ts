/**
 * The takings of each day (corrispettivi) as the file of that day says them, and beside them what is NOT inside: eBay. The
 * file never holds eBay (services/corrispettivi.service.ts); a person adds it by hand, so they need its right sums, by VAT
 * rate. Both sides of a day count the same way (services/paper-rule.ts): the goods only, or what the buyers paid; `buyersPaid`
 * always says the second one. Information only: no file and no sum of the takings changes. READ ONLY.
 *
 * WHICH eBay ORDERS: sold on that day (time of the business), not cancelled, to a private buyer at home. Apart, never in the
 * sum: orders to companies (they get an invoice) and to other countries (OSS), money that was paid back on that day, and
 * the orders a person must look at, with their number: no total, no country, or not paid in euro.
 */
import prisma from '../../db.js'
import { MissingBusinessIdentityError, requireCompanyIdentity } from '../business-identity.service.js'
import { goodsTakingsOf, oldTakingsOf, takingsDay, takingsOf, TAKINGS_ORDERS, TAKINGS_SELECT, type Takings, type TakingsOrder } from '../corrispettivi.service.js'
import { centsOf } from '../orders/line-money.js'
import { shipToCountryOf } from '../orders/ship-to.js'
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
  /** `toCheck`: orders without a total. */
  file: DaySums & { toCheck: number }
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
const group = <T,>(rows: readonly T[], key: (row: T) => string) => { const out = new Map<string, T[]>(); for (const row of rows) out.set(key(row), [...(out.get(key(row)) ?? []), row]); return out }

async function fileHeld(): Promise<string | null> {
  try { await requireCompanyIdentity(['vat'], 'the daily corrispettivi'); return null } catch (error) { if (error instanceof MissingBusinessIdentityError) return error.message; throw error }
}

export async function takingsByDay(period: Pick<Period, 'firstDay' | 'lastDay' | 'from' | 'to' | 'timeZone'>): Promise<TakingsAnswer> {
  const [first, last] = [takingsDay(period.firstDay).start, takingsDay(period.lastDay).end]
  const sold = (gte: Date, lte: Date) => [{ OR: [{ purchaseDate: { gte, lte } }, { purchaseDate: null, createdAt: { gte, lte } }] }]
  const ctx = await readingContext()
  const [inFile, ebay, refunds, rule, held] = await Promise.all([
    prisma.order.findMany({ where: { ...TAKINGS_ORDERS, AND: sold(first, last) }, select: TAKINGS_SELECT }),
    prisma.order.findMany({
      where: { channel: 'EBAY', deletedAt: null, status: { not: 'CANCELLED' }, AND: sold(period.from, new Date(period.to.getTime() - 1)) },
      select: { ...TAKINGS_SELECT, fiscalKind: true, marketplace: true, shippingAddress: true, fiscalInvoice: { select: { id: true } } },
    }),
    readRefunds(period, ctx, ['EBAY']), paperRule(), fileHeld(),
  ])
  // Who bought: a company, somebody abroad, or a private buyer at home.
  const home = (country: string | null) => (country === 'GB' ? 'UK' : country) === ctx.place.country
  const priv = ebay.filter((o) => o.fiscalKind !== 'B2B')
  const placed = priv.map((o) => ({ order: o, country: shipToCountryOf({ shippingAddress: o.shippingAddress }) ?? (o.marketplace === 'IT' ? 'IT' : null) }))
  const abroad = placed.filter((o) => o.country !== null && !home(o.country))
  const clear = (o: (typeof placed)[number]) => o.country !== null && (o.order.currencyCode ?? 'EUR') === 'EUR' && (centsOf(o.order.totalPrice) ?? 0) > 0
  const atHome = placed.filter((o) => o.country === null || home(o.country))
  const back = refunds.lines.filter((r) => r.country === null || home(r.country))
  const companies = new Set((back.length ? await prisma.order.findMany({ where: { id: { in: [...new Set(back.flatMap((r) => r.orderId ?? []))] }, fiscalKind: 'B2B' }, select: { id: true } }) : []).map((o) => o.id))

  const files = group(inFile, (o) => (o.purchaseDate ?? o.createdAt).toISOString().slice(0, 10))
  const ebayDays = group(atHome, ({ order }) => dayOf(order.purchaseDate ?? order.createdAt, period.timeZone))
  const backDays = group(back.filter((r) => !r.orderId || !companies.has(r.orderId)), (r) => r.day)
  const days = daysOf(period.firstDay, period.lastDay).flatMap((day): TakingsDay[] => {
    const [own, sales, paidBack] = [files.get(day) ?? [], ebayDays.get(day) ?? [], (backDays.get(day) ?? []).reduce((s, r) => s + (r.paidEur ?? 0), 0)]
    if (!own.length && !sales.length && !paidBack) return []
    const goodsOnly = !countsWhatWasPaid(rule, day)
    const paid = takingsOf(own)
    const byRule = (orders: TakingsOrder[]) => (goodsOnly ? goodsTakingsOf(orders) : takingsOf(orders))
    const sure: TakingsOrder[] = sales.filter(clear).map((o) => o.order)
    const invoiced = sales.filter((o) => clear(o) && o.order.fiscalInvoice).map((o) => o.order)
    return [{
      day, goodsOnly, file: { ...sumsOf(own.length, goodsOnly ? oldTakingsOf(own) : paid, paid), toCheck: paid.toCheck.length },
      ebay: { ...sumsOf(sure.length, byRule(sure), takingsOf(sure)), withInvoice: { orders: invoiced.length, sum: all(byRule(invoiced)) }, paidBack, toCheck: sales.filter((o) => !clear(o)).map((o) => o.order.channelOrderId) },
    }]
  })
  return { on: rule.on, days, apart: { companies: ebay.length - priv.length, abroad: abroad.length }, fileHeld: held }
}
