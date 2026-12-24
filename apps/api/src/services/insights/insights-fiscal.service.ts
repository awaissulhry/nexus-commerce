/**
 * The VAT report of the old page, over the tax read of services/numbers (tax.ts): the same sales as every other page, each
 * country at its own rate, own dates with their last day, and the chosen channel and market.
 */
import prisma from '../../db.js'
import type { InsightsFilters } from './index.js'
import { euro, groups, insightsBook } from './book.js'
import { readingContext } from '../numbers/sales.js'
import { taxRead } from '../numbers/tax.js'

export interface IvaRateBucket {
  ratePct: number
  label: string
  taxableBase: number
  vatAmount: number
  orderCount: number
}

export interface OssCountryRow {
  country: string
  orderCount: number
  taxableBase: number
  vatAmount: number
}

export interface FiscalKindBucket {
  key: string
  label: string
  orderCount: number
  revenue: number
}

export interface SettlementChannelRow {
  channel: string
  ordersRevenue: number
  refundsValue: number
  /** null: the payouts of the channels are not read. */
  netSettlement: number | null
  ordersCount: number
  refundsCount: number
}

export interface CurrencyBridgeRow {
  code: string
  revenue: number
  share: number
}

export interface CreditNoteLedgerRow {
  id: string
  noteNumber: string | null
  refundId: string
  amount: number
  issuedAt: string
}

export interface FiscalReport {
  window: { from: string; to: string }
  fiscalYear: number
  quarter: number
  totals: {
    grossRevenue: number
    vatCollected: number
    netRevenue: number
    refundsValue: number
    creditNotesValue: number
    invoiceCount: number
    creditNoteCount: number
    b2bRevenue: number
    b2cRevenue: number
  }
  ivaByRate: IvaRateBucket[]
  fiscalKindMix: FiscalKindBucket[]
  ossByCountry: OssCountryRow[]
  intrastatGoods: OssCountryRow[]
  settlement: SettlementChannelRow[]
  currencyBridge: CurrencyBridgeRow[]
  creditNoteLedger: CreditNoteLedgerRow[]
  // DA-RT.3 — fiscal compliance warning. Surfaces orders whose
  // OrderTotal Amazon withholds. Estimate NOT in IVA buckets;
  // operator resolves via manual override before filing.
  fiscalCompliance: {
    awaitingPriceCount: number
    estimatedRevenueCents: number
    note: string
  }
}

export async function computeFiscalReport(filters: InsightsFilters): Promise<FiscalReport> {
  const [book, ctx] = await Promise.all([insightsBook(filters), readingContext()])
  const { current } = book
  const within = { gte: current.range.from, lt: current.range.to }
  const [tax, kinds, invoiceCount, creditNotes] = await Promise.all([
    taxRead(current, ctx),
    prisma.order.findMany({ where: { id: { in: [...new Set(current.lines.map((l) => l.orderId).filter(Boolean))] } }, select: { id: true, fiscalKind: true } }),
    prisma.fiscalInvoice.count({ where: { issuedAt: within } }),
    prisma.creditNote.findMany({ where: { issuedAt: within }, orderBy: { issuedAt: 'desc' }, select: { id: true, creditNoteNumber: true, refundId: true, amountCents: true, issuedAt: true } }),
  ])
  const kindOf = new Map(kinds.map((o) => [o.id, o.fiscalKind]))
  const byKind = groups(book, (f) => (f.kind === 'SALE' ? kindOf.get(f.line!.orderId) ?? 'UNSET' : null)).now
  const byChannel = groups(book, (f) => f.channel).now
  const rates = new Map<number, IvaRateBucket>()
  const countries = new Map<string, OssCountryRow>()
  for (const r of tax.rows) {
    if (r.ratePercent !== null && r.ratePercent > 0) {
      const slot = rates.get(r.ratePercent) ?? { ratePct: r.ratePercent, label: `${r.ratePercent}%`, taxableBase: 0, vatAmount: 0, orderCount: 0 }
      rates.set(r.ratePercent, { ...slot, taxableBase: slot.taxableBase + r.sales - r.refunds, vatAmount: slot.vatAmount + (r.vat ?? 0), orderCount: slot.orderCount + r.orders })
    }
    if (r.group === 'EU') {
      const slot = countries.get(r.country!) ?? { country: r.country!, orderCount: 0, taxableBase: 0, vatAmount: 0 }
      countries.set(r.country!, { ...slot, orderCount: slot.orderCount + r.orders, taxableBase: slot.taxableBase + r.sales - r.refunds, vatAmount: slot.vatAmount + (r.vat ?? 0) })
    }
  }
  const inEuro = <T extends { taxableBase: number; vatAmount: number }>(rows: Iterable<T>) => [...rows].map((r) => ({ ...r, taxableBase: euro(r.taxableBase), vatAmount: euro(r.vatAmount) })).sort((a, b) => b.taxableBase - a.taxableBase)
  const creditNoteLedger = creditNotes.map((cn) => ({ id: cn.id, noteNumber: cn.creditNoteNumber, refundId: cn.refundId, amount: cn.amountCents / 100, issuedAt: cn.issuedAt.toISOString() }))
  const currencies = new Map<string, number>()
  for (const l of current.lines) if (l.paidEur !== null) currencies.set(l.currency, (currencies.get(l.currency) ?? 0) + l.paidEur)
  const noPrice = tax.fix.find((f) => f.kind === 'NO_PRICE')?.orders ?? 0
  const month = Number(current.range.firstDay.slice(5, 7))
  return {
    window: book.window,
    fiscalYear: Number(current.range.firstDay.slice(0, 4)),
    quarter: Math.ceil(month / 3),
    totals: {
      grossRevenue: euro(tax.totals.paid),
      vatCollected: euro(tax.totals.paid - tax.totals.sales),
      netRevenue: euro(tax.totals.sales),
      refundsValue: euro(tax.totals.refunds),
      creditNotesValue: euro(creditNotes.reduce((s, c) => s + c.amountCents, 0)),
      invoiceCount,
      creditNoteCount: creditNotes.length,
      b2bRevenue: euro(byKind.get('B2B')?.sales ?? 0),
      b2cRevenue: euro(byKind.get('B2C')?.sales ?? 0),
    },
    ivaByRate: inEuro(rates.values()),
    fiscalKindMix: [...byKind].map(([key, t]) => ({ key, label: key === 'B2B' ? 'B2B (invoice)' : key === 'B2C' ? 'B2C (receipt)' : 'Unset', orderCount: t.orders, revenue: euro(t.sales) })),
    ossByCountry: inEuro(countries.values()),
    // It was a copy of the OSS rows. Nexus does not know the goods codes, the weights and the flow that Intrastat needs.
    intrastatGoods: [],
    // "Net settlement" was orders less refunds, without a fee and without a payout. Nexus does not read the payouts yet.
    settlement: [...byChannel].map(([channel, t]) => ({ channel, ordersRevenue: euro(t.sales), refundsValue: euro(t.refunds), netSettlement: null, ordersCount: t.orders, refundsCount: t.refundedOrders })),
    currencyBridge: [...currencies].map(([code, cents]) => ({ code, revenue: euro(cents), share: tax.totals.paid > 0 ? cents / tax.totals.paid : 0 })).sort((a, b) => b.revenue - a.revenue),
    creditNoteLedger,
    fiscalCompliance: {
      awaitingPriceCount: noPrice,
      estimatedRevenueCents: 0,
      note: tax.fix.length ? tax.fix.map((f) => `${f.title}. ${f.detail}`).join(' ') : 'Nothing is missing in this period.',
    },
  }
}

export function fiscalReportToCsv(report: FiscalReport): string {
  const lines: string[] = []
  lines.push('Italian Fiscal Report')
  lines.push(`window,${report.window.from},${report.window.to}`)
  lines.push(`fiscal_year,${report.fiscalYear}`)
  lines.push(`quarter,Q${report.quarter}`)
  lines.push('')
  lines.push('Totals')
  lines.push(`gross_revenue,${report.totals.grossRevenue}`)
  lines.push(`vat_collected,${report.totals.vatCollected}`)
  lines.push(`net_revenue,${report.totals.netRevenue}`)
  lines.push(`refunds_value,${report.totals.refundsValue}`)
  lines.push(`credit_notes_value,${report.totals.creditNotesValue}`)
  lines.push(`b2b_revenue,${report.totals.b2bRevenue}`)
  lines.push(`b2c_revenue,${report.totals.b2cRevenue}`)
  lines.push('')
  lines.push('IVA by rate')
  lines.push('rate_pct,taxable_base,vat_amount,order_count')
  for (const b of report.ivaByRate) {
    lines.push(`${b.ratePct},${b.taxableBase},${b.vatAmount},${b.orderCount}`)
  }
  lines.push('')
  lines.push('OSS by country')
  lines.push('country,orders,taxable_base,vat_amount')
  for (const r of report.ossByCountry) {
    lines.push(`${r.country},${r.orderCount},${r.taxableBase},${r.vatAmount}`)
  }
  lines.push('')
  lines.push('Settlement by channel')
  lines.push('channel,orders_revenue,refunds_value,net_settlement,orders_count,refunds_count')
  for (const s of report.settlement) {
    lines.push(
      `${s.channel},${s.ordersRevenue},${s.refundsValue},${s.netSettlement ?? 'not known'},${s.ordersCount},${s.refundsCount}`,
    )
  }
  return lines.join('\n')
}
