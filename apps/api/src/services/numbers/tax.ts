/**
 * The tax read: VAT by country and rate, what is missing, and the lists for the accountant. It reads the same book as every
 * other page, so its sales are the sales of Overview.
 *
 * Every order stands in one row: where the buyer is, and at which rate. Refunds are taken off on the day they were paid.
 * An order whose country has no rate keeps its row with "Not known" for the VAT; its sales are worked out with the usual
 * rate of that country and are marked. The accountant must check all of it; Nexus sends nothing to the tax office.
 */
import prisma from '../../db.js'
import type { SaleLine } from './definition.js'
import { addMonths, addDays, businessPlace, type Range } from './period.js'
import type { Book } from './numbers.js'
import { isCompanyBuyer, takingsWith } from '../corrispettivi.service.js'
import { drawnCreditNote, drawnInvoice, keptSums, PAPER_ORDER_SELECT, printedDay } from '../fiscal-paper.js'
import { keptWords } from '../orders/paper-buyer.js'
import { shipToOf } from '../orders/ship-to.js'
import type { Reading } from './sales.js'
import { areaName, countryName, vatPercentOn } from './vat.js'

export type TaxGroup = 'HOME' | 'EU' | 'COMPANY' | 'UK' | 'OUTSIDE' | 'NO_COUNTRY'
export interface TaxRow {
  group: TaxGroup
  country: string | null
  area: string | null
  name: string
  /** Percent; null = not known. */
  ratePercent: number | null
  orders: number
  sales: number
  /** Money that went back, without VAT. */
  refunds: number
  /** VAT of the sales less the VAT of the refunds, in euro; null = the rate is not known. */
  vat: number | null
  /** Pounds stay pounds in the UK row: what Amazon took, in its own money. */
  vatOwn: { currency: string; cents: number } | null
  /** Who pays this VAT to the state. */
  paidBy: 'US' | 'CHANNEL' | 'COMPANY' | 'NOBODY'
}
export interface TaxFix {
  kind: 'NO_RATE' | 'TWO_RATES' | 'NO_COUNTRY' | 'COMPANY_NUMBER' | 'SENT_FROM' | 'NO_PRICE' | 'NO_FX' | 'DAY_SUMS'
  country: string | null
  area: string | null
  orders: number
  paid: number
  title: string
  detail: string
  usualPercent: number | null
  /** TWO_RATES: the rate that counts here, and the one prices and invoices use. */
  rates: { counts: number; market: number } | null
  orderIds: string[]
}

const groupOf = (l: Pick<SaleLine, 'vatPlace'>): TaxGroup => l.vatPlace
const ORDER: TaxGroup[] = ['HOME', 'EU', 'COMPANY', 'UK', 'OUTSIDE', 'NO_COUNTRY']

/** Pure: the rows of the VAT table. */
export function taxRows(book: Pick<Book, 'lines' | 'refunds'>): TaxRow[] {
  type Acc = TaxRow & { ids: Set<string>; known: boolean; own: Map<string, number> }
  const rows = new Map<string, Acc>()
  const rowOf = (x: { vatPlace: SaleLine['vatPlace']; country: string | null; area?: string | null; vatPercent: number | null; channel: string }): Acc => {
    const group = groupOf(x)
    // UK: only on Amazon the channel takes the VAT.
    const byChannel = group === 'UK' && x.channel === 'AMAZON'
    const key = [group, x.country, x.area ?? '', x.vatPercent ?? '?', byChannel].join('|')
    let row = rows.get(key)
    if (!row) {
      row = {
        group, country: x.country, area: x.area ?? null, name: x.area && x.country ? areaName(x.country, x.area) : countryName(x.country), ratePercent: x.vatPercent, orders: 0, sales: 0, refunds: 0, vat: 0, vatOwn: null,
        paidBy: byChannel ? 'CHANNEL' : group === 'COMPANY' ? 'COMPANY' : x.vatPercent === 0 ? 'NOBODY' : 'US', ids: new Set(), known: x.vatPercent !== null, own: new Map(),
      }
      rows.set(key, row)
    }
    return row
  }
  for (const l of book.lines) {
    if (l.apart) continue
    const row = rowOf(l)
    if (l.orderId) row.ids.add(l.orderId); else row.orders += l.orders
    row.sales += l.netEur!
    row.vat! += l.paidEur! - l.netEur!
    if (l.currency !== 'EUR') row.own.set(l.currency, (row.own.get(l.currency) ?? 0) + l.paidCents! - l.netCents!)
  }
  for (const r of book.refunds) {
    if (r.netEur === null) continue
    const row = rowOf(r)
    row.refunds += r.netEur
    row.vat! -= r.paidEur! - r.netEur
    if (r.currency !== 'EUR') row.own.set(r.currency, (row.own.get(r.currency) ?? 0) - (r.paidCents - r.netCents))
  }
  return [...rows.values()].map(({ ids, known, own, ...row }): TaxRow => ({
    ...row, orders: row.orders + ids.size, vat: known ? row.vat : null, vatOwn: row.group === 'UK' && own.size === 1 ? { currency: [...own.keys()][0], cents: [...own.values()][0] } : null,
  })).sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || b.sales - a.sales || a.name.localeCompare(b.name))
}

export interface TaxRead {
  rows: TaxRow[]
  totals: { orders: number; sales: number; refunds: number; /** What we owe: without the UK (Amazon pays) and without rates that are not known. */ vatToPay: number; paid: number; refundedPaid: number }
  /** Names of the rows whose VAT is not in the total. */
  notInVat: string[]
  fix: TaxFix[]
  oss: { countries: number; missing: string[]; dueDay: string | null }
  months: Array<{ month: string; orders: number; sales: number; refunds: number }>
}

/** The OSS return is due at the end of the month after the quarter. Null when the days are not one whole quarter. */
export function ossDueDay(range: Pick<Range, 'firstDay' | 'lastDay'>): string | null {
  const start = range.firstDay
  const quarter = start.endsWith('-01') && [1, 4, 7, 10].includes(Number(start.slice(5, 7))) && addDays(addMonths(start, 3), -1) === range.lastDay
  return quarter ? addDays(addMonths(start, 4), -1) : null
}

export function taxRead(book: Book, ctx: Reading): TaxRead {
  const rows = taxRows(book)
  const add = (of: (r: TaxRow) => number) => rows.reduce((s, r) => s + of(r), 0)
  const months = new Map<string, { ids: Set<string>; dayOrders: number; sales: number; refunds: number }>()
  const month = (day: string) => { const key = day.slice(0, 7); let m = months.get(key); if (!m) months.set(key, (m = { ids: new Set(), dayOrders: 0, sales: 0, refunds: 0 })); return m }
  for (const l of book.lines) if (!l.apart) { const m = month(l.day); if (l.orderId) m.ids.add(l.orderId); else m.dayOrders += l.orders; m.sales += l.netEur! }
  for (const r of book.refunds) if (r.netEur !== null) month(r.day).refunds += r.netEur
  const eu = rows.filter((r) => r.group === 'EU')
  const missing = eu.filter((r) => r.vat === null).map((r) => r.name)
  return {
    rows,
    totals: {
      orders: new Set(book.lines.filter((l) => !l.apart && l.orderId).map((l) => l.orderId)).size + book.lines.reduce((s, l) => s + (l.apart ? 0 : l.orders), 0),
      sales: add((r) => r.sales), refunds: add((r) => r.refunds), vatToPay: add((r) => (r.paidBy === 'US' ? r.vat ?? 0 : 0)),
      paid: book.lines.reduce((s, l) => s + (l.paidEur ?? 0) * (l.apart ? 0 : 1), 0), refundedPaid: book.refunds.reduce((s, r) => s + (r.paidEur ?? 0), 0),
    },
    notInVat: [...new Set(rows.filter((r) => r.vat === null || r.paidBy === 'CHANNEL').map((r) => r.name))],
    fix: taxFixes(book, ctx),
    oss: { countries: new Set(eu.map((r) => r.country)).size, missing: [...new Set(missing)], dueDay: ossDueDay(book.range) },
    months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([key, m]) => ({ month: key, orders: m.ids.size + m.dayOrders, sales: m.sales, refunds: m.refunds })),
  }
}

const orders = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'order' : 'orders'}`
const dayWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const money = (cents: number) => `€${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** What a person must repair before the numbers go to the accountant: the most money first inside each kind. */
export function taxFixes(book: Pick<Book, 'lines' | 'range'>, ctx: Pick<Reading, 'rates' | 'home'>): TaxFix[] {
  const groups = new Map<string, { lines: SaleLine[] }>()
  const put = (key: string, line: SaleLine) => { const g = groups.get(key); if (g) g.lines.push(line); else groups.set(key, { lines: [line] }) }
  for (const l of book.lines) {
    if (l.apart === 'NO_PRICE') put('NO_PRICE', l)
    else if (l.apart === 'NO_RATE') put(`NO_FX|${l.currency}`, l)
    else if (!l.country) put('NO_COUNTRY', l)
    else if (l.vatFrom === 'ESTIMATE') put(`NO_RATE|${l.country}|${l.area ?? ''}`, l)
    else if (l.vatPlace === 'COMPANY') put('COMPANY_NUMBER', l)
  }
  const out: TaxFix[] = []
  for (const [key, { lines }] of groups) {
    const [kind, country = null, area = null] = key.split('|') as [TaxFix['kind'], string?, string?]
    const ids = [...new Set(lines.map((l) => l.orderId).filter(Boolean))]
    const n = ids.length + lines.reduce((s, l) => s + l.orders, 0)
    const paid = lines.reduce((s, l) => s + (l.paidEur ?? 0), 0)
    const base = { kind, country: null as string | null, area: null as string | null, orders: n, paid, usualPercent: null as number | null, rates: null, orderIds: ids.slice(0, 200) }
    if (kind === 'NO_RATE') {
      const usual = vatPercentOn(ctx.rates, country!, area || null, book.range.lastDay).usualPercent
      const name = area ? areaName(country!, area) : countryName(country)
      out.push({ ...base, country, area: area || null, usualPercent: usual, title: `${name}: no VAT rate`, detail: area ? `${orders(n)}, ${money(paid)}. This place lies outside the VAT of its country.` : `${orders(n)}, ${money(paid)}. The usual rate there is ${usual} %.` })
    } else if (kind === 'NO_COUNTRY') out.push({ ...base, title: `${orders(n)} without a country`, detail: `${money(paid)} with VAT. ${ids.length ? 'The channel did not say where the buyer is.' : 'The day sums of the channel do not say where the buyer is.'}` })
    else if (kind === 'COMPANY_NUMBER') out.push({ ...base, title: `${orders(n)} to EU companies without VAT`, detail: `${money(paid)}. Nexus cannot check a VAT number yet: check it before you leave the VAT out.` })
    else if (kind === 'NO_PRICE') out.push({ ...base, title: `${orders(n)} without a price`, detail: 'Amazon has not sent the price yet. They are in no sum.' })
    else if (kind === 'NO_FX') out.push({ ...base, title: `${orders(n)} in ${country} without an exchange rate`, detail: `${(lines.reduce((s, l) => s + (l.paidCents ?? 0), 0) / 100).toFixed(2)} ${country}. They are in no sum.` })
  }
  for (const [country, market] of ctx.rates.markets) {
    const lines = book.lines.filter((l) => l.country === country && !l.area && !l.apart)
    const now = vatPercentOn(ctx.rates, country, null, book.range.lastDay)
    if (!lines.length || now.otherPercent === null) continue
    const ids = [...new Set(lines.map((l) => l.orderId).filter(Boolean))]
    out.push({
      kind: 'TWO_RATES', country, area: null, orders: ids.length, paid: lines.reduce((s, l) => s + (l.paidEur ?? 0), 0), usualPercent: now.usualPercent, rates: { counts: now.percent!, market }, orderIds: ids.slice(0, 200),
      title: `${countryName(country)}: two VAT rates`, detail: `${now.percent} % counts here, because you set it. Prices and invoices still use ${market} %.`,
    })
  }
  const fba = [...new Set(book.lines.filter((l) => l.sentByAmazon && !l.apart).map((l) => l.orderId))]
  if (fba.length) out.push({ kind: 'SENT_FROM', country: null, area: null, orders: fba.length, paid: 0, usualPercent: null, rates: null, orderIds: fba.slice(0, 200), title: `Amazon sent ${orders(fba.length)}`, detail: 'Nexus does not know from which country. One that left from abroad can need a VAT number there: see Amazon\'s VAT report.' })
  // Days from before the first order Nexus holds: the channel's sums, without single orders. The list of orders cannot hold them.
  const sums = book.lines.filter((l) => l.source === 'DAY_TOTAL' && !l.apart)
  if (sums.length) {
    const n = sums.reduce((s, l) => s + l.orders, 0)
    out.push({
      kind: 'DAY_SUMS', country: null, area: null, orders: n, paid: sums.reduce((s, l) => s + (l.paidEur ?? 0), 0), usualPercent: null, rates: null, orderIds: [], title: `${orders(n)} only as day sums`,
      detail: `Until ${dayWords(sums.map((l) => l.day).sort().at(-1)!)} Nexus has no single orders: they are not in the file of all orders, and their country is the market, not the buyer's.`,
    })
  }
  const rank: TaxFix['kind'][] = ['NO_RATE', 'NO_COUNTRY', 'NO_PRICE', 'NO_FX', 'DAY_SUMS', 'TWO_RATES', 'COMPANY_NUMBER', 'SENT_FROM']
  return out.sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind) || b.paid - a.paid)
}

const INVOICE_STATE: Record<string, string> = { PENDING: 'Waiting', SENT: 'Sent', ACCEPTED: 'Accepted', REJECTED: 'Refused', NOT_APPLICABLE: 'Not needed' }
const stateOf = (status: string | null) => (status ? INVOICE_STATE[status] ?? status : 'Not sent')

/** Who buys, on an invoice. NOT_MARKED: no VAT number, no company name, and nobody said that it is a private buyer. */
export type InvoiceBuyer = 'COMPANY' | 'PRIVATE' | 'NOT_MARKED'

/**
 * Every invoice with a number and the credit notes of the days, newest first, with what stands ON THE PAPER: its amounts are drawn by
 * the function that draws the invoice and its XML (fiscal-paper.ts), and it belongs to the day that is printed on it.
 *
 * EVERY number: until 27 December 2026 only those of marked companies stood here, so the accountant saw holes in the row and nobody
 * said what was in them. A sale to a private buyer can stand in the takings of its day too: `takings` says so, and it counts once.
 */
export async function taxPapers({ firstDay, lastDay }: Pick<Range, 'firstDay' | 'lastDay'>) {
  const { country: home, timeZone } = await businessPlace()
  // One day more on each side, then by the day on the paper: only `printedDay` says which day that is.
  const within = { gte: new Date(`${addDays(firstDay, -1)}T00:00:00Z`), lt: new Date(`${addDays(lastDay, 2)}T00:00:00Z`) }
  const ofDays = <T extends { issuedAt: Date; fiscalYear: number }>(papers: T[]) => papers.map((paper) => ({ ...paper, day: printedDay(paper, timeZone) })).filter((paper) => paper.day >= firstDay && paper.day <= lastDay)
  const order = { select: { ...PAPER_ORDER_SELECT, customerName: true, shippingAddress: true, partitaIva: true, fiscalKind: true } } as const
  const [allInvoices, allNotes] = await Promise.all([
    prisma.fiscalInvoice.findMany({ where: { issuedAt: within }, orderBy: { issuedAt: 'desc' }, select: { id: true, invoiceNumber: true, fiscalYear: true, issuedAt: true, sdiStatus: true, orderId: true, sums: true, words: true, order } }),
    prisma.creditNote.findMany({ where: { issuedAt: within }, orderBy: { issuedAt: 'desc' }, select: { id: true, creditNoteNumber: true, fiscalYear: true, issuedAt: true, sdiStatus: true, amountCents: true, currencyCode: true, causale: true, sums: true, refund: { select: { reason: true, return: { select: { reason: true, orderId: true, order } } } } } }),
  ])
  const [invoices, notes] = [ofDays(allInvoices), ofDays(allNotes)]
  const takings = await takingsWith(invoices.map((i) => i.orderId), home)
  const cents = (euros: number) => Math.round(euros * 100)
  return {
    invoices: invoices.map((i) => {
      const [drawn, buyer, sent] = [drawnInvoice(i, i.order), keptWords(i.words)?.buyer, shipToOf({ shippingAddress: i.order.shippingAddress })]
      const country = buyer?.country ?? sent.countryCode
      return {
        id: i.id, number: i.invoiceNumber, day: i.day, orderId: i.orderId, buyer: (isCompanyBuyer(i.order) ? 'COMPANY' : i.order.fiscalKind === 'B2C' ? 'PRIVATE' : 'NOT_MARKED') as InvoiceBuyer, takings: takings.get(i.orderId) ?? null, name: buyer?.name ?? sent.company ?? i.order.customerName, country: country === 'GB' ? 'UK' : country, vatId: i.order.partitaIva,
        // A number without kept sums always says euro.
        net: cents(drawn.net), vat: cents(drawn.vat), currency: keptSums(i.sums)?.currency ?? 'EUR', state: stateOf(i.sdiStatus),
      }
    }),
    creditNotes: notes.map((n) => {
      const ret = n.refund.return
      return { id: n.id, number: n.creditNoteNumber, day: n.day, orderId: ret.orderId, orderNo: ret.order?.channelOrderId ?? null, why: ret.reason ?? n.refund.reason ?? n.causale, net: ret.order ? cents(drawnCreditNote(n, ret.order).net) : n.amountCents, currency: n.currencyCode, state: stateOf(n.sdiStatus) }
    }),
  }
}
