/** The files of Insights: the table a person sees, and the lists for the accountant. Amounts in euro with a dot, one line a row. */
import type { Asked, SalesGroup, TaxFile } from './tabs.js'
import type { TakingsWhy } from '../corrispettivi.service.js'
import type { InvoiceBuyer } from '../numbers/tax.js'
import { overviewTab, partInName, profitTab, salesTab, taxBook, taxTab } from './tabs.js'
import { takingsByDay, type DaySums, type TakingsDay } from './takings.js'
import { wrongPapers, type WrongPaper } from './wrong-papers.js'

type Cell = string | number | null | undefined
export interface TabFile { name: string; body: string }

const euro = (cents: number | null | undefined) => (cents === null || cents === undefined ? 'not known' : (cents / 100).toFixed(2))
/** A text that starts like a formula would run in a spreadsheet: it gets a quote mark in front. */
const cell = (value: Cell): string => {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
// The mark at the start lets Excel read é, ü and € right.
const table = (head: string[], rows: Cell[][]) => `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
/** The days, and the chosen part when it is not everything: `2026-11-01_2026-11-30_only-ebay`. */
const days = (ask: Asked) => `${ask.period.firstDay}_${ask.period.lastDay}${partInName(ask.filter)}`
const wholeDays = (ask: Asked) => `${ask.period.firstDay}_${ask.period.lastDay}`

/** Money without a rate is not 0.00 in a file either. */
const salesCell = (r: { sales: number; noRate: string | null }): Cell => (r.noRate ? `no exchange rate for ${r.noRate}` : euro(r.sales))

export async function overviewFile(ask: Asked, money: boolean): Promise<TabFile> {
  const { days: points } = await overviewTab(ask, money)
  return {
    name: `insights-overview_${days(ask)}.csv`,
    body: table(['Day', 'Part', 'Sales without VAT', 'Orders', 'Pieces', 'Refunds', ...(money ? ['Ads', 'Profit'] : [])],
      points.map((p) => [p.day, p.part === 'NOW' ? 'this period' : 'before', euro(p.sales), p.orders, p.pieces, euro(p.refunds), ...(money ? [euro(p.ads), euro(p.profit)] : [])])),
  }
}

export async function salesFile(ask: Asked, by: SalesGroup): Promise<TabFile> {
  const { rows, totals } = await salesTab(ask, by)
  return {
    name: `insights-sales-by-${by}_${days(ask)}.csv`,
    body: table(['Name', 'Kind', 'SKU', 'Sales without VAT', 'Change %', 'Orders', 'Pieces', 'Per piece', 'Share %', 'Sent back % (90 days)', 'Stock', 'Stock for days'], [
      ...rows.map((r) => [r.name, r.sub, r.sku, salesCell(r), r.change, r.orders, r.pieces, r.perPiece === null ? '' : euro(r.perPiece), r.share, r.sentBackPercent, r.stock, r.stockDays]),
      ['All', '', '', salesCell(totals), totals.change, totals.orders, totals.pieces, '', 100, totals.sentBackPercent, '', ''],
    ]),
  }
}

export async function profitFile(ask: Asked): Promise<TabFile> {
  const { products, totals, adsWithoutProduct } = await profitTab(ask)
  /** Only when we paid one in these days: else the file looks as it always did. */
  const labels = (cents: number): Cell[] => (totals.returnLabels ? [euro(cents)] : []), noLabels: Cell[] = totals.returnLabels ? [''] : []
  const row = (name: string, sub: Cell, sku: Cell, r: { pieces: number; sales: number; noRate: string | null; refunds: number; fees: number; shipping: number; returnLabels: number; ads: number; goods: number | null; profit: number | null; margin: number | null; why: string | null }): Cell[] =>
    [name, sub, sku, r.pieces, salesCell(r), euro(r.refunds), euro(r.fees), euro(r.shipping), ...labels(r.returnLabels), euro(r.ads), euro(r.goods), euro(r.profit), r.margin, r.why]
  return {
    name: `insights-profit_${days(ask)}.csv`,
    body: table(['Name', 'Colour or size', 'SKU', 'Pieces', 'Sales without VAT', 'Refunds', 'Channel fees', 'Shipping', ...(totals.returnLabels ? ['Return labels'] : []), 'Ads', 'Product cost', 'Profit', 'Margin %', 'Why'], [
      ...products.flatMap((p) => [row(p.name, p.sub, p.sku, p), ...p.sizes.map((s) => row(p.name, s.size, s.sku, s))]),
      ['Ads without a product', '', '', '', '', '', '', '', ...noLabels, euro(adsWithoutProduct), '', euro(-adsWithoutProduct), '', ''],
      ['Not counted: sizes without a cost', '', '', '', euro(totals.notCountedSales), '', '', '', ...noLabels, '', '', euro(totals.notCounted), '', ''],
      row('All', '', '', totals),
    ]),
  }
}

const OUTSIDE: Record<TakingsWhy, string> = {
  NO_COUNTRY: 'no country known', OTHER_MONEY: 'paid in another money', AREA: 'goes to Livigno or Campione', ABROAD: 'goes to another country', COMPANY: 'a company', PAID_BACK: 'paid back whole', BIN: 'in the recycle bin',
}
const GROUPS: Record<string, string> = { HOME: 'Home country', EU: 'EU buyers (OSS)', COMPANY: 'EU companies', UK: 'United Kingdom', OUTSIDE: 'Outside EU VAT', NO_COUNTRY: 'No country' }
const PAYS: Record<string, string> = { US: 'you', CHANNEL: 'the channel', COMPANY: 'the buying company', NOBODY: 'no VAT' }

const BUYERS: Record<InvoiceBuyer, string> = { COMPANY: 'Company', PRIVATE: 'Private', NOT_MARKED: 'Not marked' }
const IN_TAKINGS = { FILE: 'yes: in the file of the day', EBAY: 'perhaps: eBay, if you added its sums by hand' } as const

const VAT_HEAD = ['Group', 'Country', 'VAT %', 'Orders', 'Sales without VAT', 'Refunds without VAT', 'VAT', 'Who pays it']
type Tax = Awaited<ReturnType<typeof taxTab>>
/** The same table for the CSV and for Excel: whole euros and cents as numbers, "not known" as words. */
export const vatRows = (rows: Tax['rows']): Cell[][] => rows.map((r) => [GROUPS[r.group], r.name, r.ratePercent ?? 'not known', r.orders, r.sales / 100, r.refunds / 100, r.vat === null ? 'not known' : r.vat / 100, PAYS[r.paidBy]])

/** VAT by country and rate as an Excel file. */
export async function vatWorkbook(tax: Tax): Promise<Buffer> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet(tax.part ? `Only ${tax.part}`.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) : 'VAT by country', { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.addRow(VAT_HEAD).font = { bold: true }
  for (const row of vatRows(tax.rows)) sheet.addRow(row as Array<string | number>)
  sheet.addRow(['All', '', '', tax.totals.orders, tax.totals.sales / 100, tax.totals.refunds / 100, tax.totals.vatToPay / 100, 'you, without the countries that have no rate']).font = { bold: true }
  for (const [i, width] of [20, 22, 10, 10, 18, 20, 14, 44].entries()) sheet.getColumn(i + 1).width = width
  for (const column of [5, 6, 7]) sheet.getColumn(column).numFmt = '#,##0.00'
  return Buffer.from(await book.xlsx.writeBuffer())
}

const TAKINGS_HEAD = ['Day', 'What', 'Orders', 'VAT %', 'Without VAT', 'VAT', 'With VAT', 'Note']
const TAKINGS_RULE = 'Shop and typed in, to private buyers at home, in euro. A buyer without a VAT number and without a company name is private, also when nobody marked them. What is left out has a line of its own'
type SumCell = (cents: number | null | undefined) => Cell

/** The lines of one day, the same for the CSV and for Excel; `sum` writes an amount in a column of its own ("12.50", or the number 12.5). */
function takingsRows(d: TakingsDay, sum: SumCell): Cell[][] {
  const byRate = (what: string, sums: DaySums, note: string): Cell[][] => sums.byRate.map((r) => [d.day, what, sums.orders, r.rate, sum(r.net), sum(r.vat), sum(r.net + r.vat), note])
  const joined = (words: Array<string | false | 0 | null | undefined>) => words.filter(Boolean).join('; ')
  return [
    ...byRate('In the file of the day', d.file, joined([d.goodsOnly && d.file.sum !== d.file.buyersPaid && `without shipping and discounts: the buyers paid ${euro(d.file.buyersPaid)}`, d.file.toCheck && `${d.file.toCheck} orders without a total`,
      d.file.notMarked.length && `${d.file.notMarked.length} of them: nobody marked this buyer (${d.file.notMarked.map((o) => o.number).join(', ')})`, d.file.before && `by the earlier rule this day said ${euro(d.file.before.sum)} from ${d.file.before.orders} orders`])),
    ...(!d.file.byRate.length && d.file.before ? [[d.day, 'In the file of the day', 0, '', '', '', sum(0), `by the earlier rule this day said ${euro(d.file.before.sum)} from ${d.file.before.orders} orders`]] : []),
    ...(d.file.paidBack ? [[d.day, 'Shop and typed in, paid back on this day', '', '', '', '', sum(-d.file.paidBack), 'not taken off above']] : []),
    ...d.file.outside.flatMap((o) => o.orders.map((x): Cell[] => [d.day, `Not in the file: ${OUTSIDE[o.why]}`, 1, '', '', '', x.currency === 'EUR' ? sum(x.paid) : '', `${x.number}: ${euro(x.paid)} ${x.currency}`])),
    ...byRate('Not inside: eBay', d.ebay, joined([d.goodsOnly && d.ebay.sum !== d.ebay.buyersPaid && `without shipping and discounts: the buyers paid ${euro(d.ebay.buyersPaid)}`, d.ebay.withInvoice.orders && `${d.ebay.withInvoice.orders} of these orders have an invoice: ${euro(d.ebay.withInvoice.sum)}`])),
    ...(d.ebay.paidBack ? [[d.day, 'eBay, paid back on this day', '', '', '', '', sum(-d.ebay.paidBack), 'not taken off above']] : []),
    ...d.ebay.toCheck.map((order) => [d.day, 'eBay, look at this order', 1, '', '', '', 'not known', `${order}: no total, no country, Livigno or Campione, or not paid in euro. It is in no sum`]),
  ]
}

const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
/** The takings by day as an Excel file: a sheet for each month, days as dates, amounts as numbers in euro. The same lines as the CSV. */
export async function takingsWorkbook(ask: Asked): Promise<{ name: string; body: Buffer }> {
  const { days: perDay } = await takingsByDay(ask.period)
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  const months = new Map<string, TakingsDay[]>()
  for (const d of perDay) months.set(d.day.slice(0, 7), [...(months.get(d.day.slice(0, 7)) ?? []), d])
  for (const [month, ofMonth] of months) {
    const sheet = book.addWorksheet(monthName(month), { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.addRow(TAKINGS_HEAD).font = { bold: true }
    for (const [day, ...rest] of ofMonth.flatMap((d) => takingsRows(d, (cents) => (cents === null || cents === undefined ? 'not known' : cents / 100)))) {
      // An empty text in a cell is not an empty cell: Excel would count it.
      sheet.addRow([new Date(`${day}T00:00:00Z`), ...rest.map((value) => (value === '' ? null : value))])
    }
    for (const [i, width] of [12, 40, 9, 9, 14, 12, 14, 90].entries()) sheet.getColumn(i + 1).width = width
    sheet.getColumn(1).numFmt = 'dd/mm/yyyy'
    for (const column of [5, 6, 7]) sheet.getColumn(column).numFmt = '#,##0.00 "€"'
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: TAKINGS_HEAD.length } }
  }
  // Stands last, so that the file opens on the numbers. A file without a sheet does not open at all.
  const about = book.addWorksheet('About this list')
  for (const line of [`Takings by day, ${ask.period.firstDay} to ${ask.period.lastDay}`, `${TAKINGS_RULE}.`, 'Always the whole business. Amounts in euro.', ...(perDay.length ? [] : ['No sale to a private buyer at home in these days.'])]) about.addRow([line])
  about.getColumn(1).width = 120
  about.getColumn(1).alignment = { wrapText: true, vertical: 'top' }
  return { name: `takings-by-day_${wholeDays(ask)}.xlsx`, body: Buffer.from(await book.xlsx.writeBuffer()) }
}

export async function taxFile(ask: Asked, file: TaxFile): Promise<TabFile> {
  const name = `insights-tax-${file}_${days(ask)}.csv`
  if (file === 'orders') {
    const book = await taxBook(ask)
    const orders = new Map<string, { line: (typeof book.lines)[number]; paid: number; net: number; netEur: number | null }>()
    for (const l of book.lines) {
      if (!l.orderId || l.paidCents === null) continue
      const o = orders.get(l.orderId) ?? { line: l, paid: 0, net: 0, netEur: 0 }
      orders.set(l.orderId, { ...o, paid: o.paid + l.paidCents, net: o.net + l.netCents!, netEur: o.netEur === null || l.netEur === null ? null : o.netEur + l.netEur })
    }
    return { name, body: table(['Day', 'Order', 'Channel', 'Market', 'Country', 'VAT %', 'Currency', 'Paid with VAT', 'Without VAT', 'VAT', 'Without VAT in euro'], [...orders.values()].map(({ line: l, paid, net, netEur }) => [l.day, l.orderNo, l.channel, l.market, l.country, l.vatPercent ?? 'not known', l.currency, euro(paid), euro(net), l.vatPercent === null ? 'not known' : euro(paid - net), euro(netEur)])) }
  }
  // Of any day, not only of the chosen ones: a paper is wrong until the accountant has put it right. Papers that say the goods
  // only stand apart: they are not wrong (wrong-papers.ts).
  if (file === 'wrong-papers') {
    const { papers, goodsOnly, ebayOrders, typedDays } = await wrongPapers()
    const KIND = { INVOICE: 'Invoice', CREDIT_NOTE: 'Credit note', DAY: 'Takings of the day' }
    const line = (what: string, p: WrongPaper): Cell[] => [what, KIND[p.kind], p.number, p.day, p.order?.number, p.order?.channel, p.currency, euro(p.onPaper), euro(p.right), p.difference === null ? 'not known' : euro(p.difference), euro(p.vatOnPaper), euro(p.vatRight), p.saleDay, p.why]
    return { name: 'papers-to-check.csv', body: table(['What', 'Paper', 'Number', 'Day', 'Order', 'Channel', 'Currency', 'Sum on the paper', 'Right sum, or what the buyer paid', 'Too much (minus: too little)', 'VAT on the paper', 'Right VAT, or VAT of what the buyer paid', 'Day of the eBay sale', 'Why'], [
      ...papers.map((p) => line('Nexus counted it wrong', p)),
      ...goodsOnly.map((p) => line('The goods only, without shipping and discounts', p)),
      ...ebayOrders.map((o) => ['Nexus showed it wrong', 'eBay order without an invoice', '', o.day, o.number, 'EBAY', o.currency, euro(o.shown), euro(o.right), euro(o.difference), '', '', o.day, 'no paper: its lines stood too high on the pages of Nexus']),
      ...typedDays.map((d) => ['Perhaps typed wrong', 'eBay sums typed by hand', '', d.day, '', 'EBAY', 'EUR', '', '', euro(d.tooHigh), '', '', d.day, `at most this much too high, if they were copied from ${[d.invoices && `${d.invoices} invoice${d.invoices === 1 ? '' : 's'} above`, d.orders && `${d.orders} order${d.orders === 1 ? '' : 's'} above`].filter(Boolean).join(' and ')}. Nexus does not know what was typed`]),
    ]) }
  }
  if (file === 'takings') {
    const { days: perDay } = await takingsByDay(ask.period)
    // Always of the whole business, whatever was chosen on the page.
    return { name: `takings-by-day_${wholeDays(ask)}.csv`, body: table(TAKINGS_HEAD, [['', 'Rule of this list', '', '', '', '', '', TAKINGS_RULE], ...perDay.flatMap((d) => takingsRows(d, euro))]) }
  }
  const tax = await taxTab(ask)
  if (file === 'invoices') return { name, body: table(['Number', 'Day', 'Buyer', 'Who buys', 'Country', 'VAT number', 'Currency', 'Without VAT', 'VAT', 'State', 'In the takings too'], tax.invoices.map((i) => [i.number, i.day, i.name, BUYERS[i.buyer], i.country, i.vatId, i.currency, euro(i.net), euro(i.vat), i.state, i.takings ? IN_TAKINGS[i.takings] : 'no'])) }
  if (file === 'paid-before') return { name, body: table(['Day of the money', 'Return', 'Order', 'Channel', 'Market', 'Currency', 'What a person wrote', "What Amazon's record says (can be without VAT)"], tax.paidBefore.map((b) => [b.day, b.rmaNumber, b.orderNumber, b.channel, b.market, b.currencyCode, euro(b.amountCents), b.amazonCents === null ? '' : euro(b.amazonCents)])) }
  if (file === 'credit-notes') return { name, body: table(['Number', 'Day', 'Order', 'Why', 'Currency', 'Without VAT', 'State'], tax.creditNotes.map((n) => [n.number, n.day, n.orderNo, n.why, n.currency, euro(n.net), n.state])) }
  const rows = file === 'oss' ? tax.rows.filter((r) => r.group === 'EU') : tax.rows
  return { name, body: table(VAT_HEAD, rows.map((r) => [GROUPS[r.group], r.name, r.ratePercent ?? 'not known', r.orders, euro(r.sales), euro(r.refunds), euro(r.vat), PAYS[r.paidBy]])) }
}
