/**
 * GET /advertising/overview/export — the page as Excel (one sheet for each part), or only one table as CSV. The numbers are those of
 * the reads of the page itself. A file has all lines of the choice, not the 12 of the screen. Money that a person may not see is
 * not in their file: the filter of the JSON answers does not reach a file, so each column says which right it needs.
 */
import type { AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerPortfolioLine, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { adsMarketName, type AdsPlacesSummary } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { managerLines } from '../manager/lines.service.js'
import type { ManagerRights } from '../manager/query.js'
import { adsPlacesSummary, type ChoiceQuery, type WindowQuery } from '../places/places.service.js'
import { overviewDays, overviewProfit } from './profit.js'

export const OVERVIEW_TABLES = ['product', 'portfolio', 'campaign', 'channel', 'market', 'day'] as const
export type OverviewTableId = (typeof OVERVIEW_TABLES)[number]
type Cell = string | number | null
type Right = keyof ManagerRights
/** `need`: a list asks for all of them. */
export interface SheetColumn { label: string; need?: Right | readonly Right[]; money?: true }
export interface Sheet { name: string; columns: SheetColumn[]; rows: Cell[][] }
type Ask = WindowQuery & ChoiceQuery

/** Ads cost, or profit, out of all sales: with one of the two in hand it gives the other away, so it needs both rights. */
const SHARE: readonly Right[] = ['adSpend', 'revenue'], OF_SALES: readonly Right[] = ['margins', 'revenue']
const may = (rights: ManagerRights, need: Right | readonly Right[] | undefined): boolean => !need || (typeof need === 'string' ? rights[need] : need.every((n) => rights[n]))
const col = (label: string, need?: SheetColumn['need']): SheetColumn => ({ label, need, ...(need ? { money: true as const } : {}) }), units = (cents: number | null | undefined): Cell => (cents == null ? null : Math.round(cents) / 100), round = (v: number | null | undefined, n = 2): Cell => (v == null ? null : Math.round(v * 10 ** n) / 10 ** n)
const COST = col('Ads cost', 'adSpend'), SALES = col('Sales from ads', 'adSpend'), ACOS = col('ACoS %', 'adSpend'), COUNTS = [col('Orders from ads'), col('Clicks'), col('Views')]

/** All pages of a list. */
async function everyLine<L>(level: 'products' | 'portfolios' | 'campaigns', q: Ask, rights: ManagerRights): Promise<L[]> {
  const out: L[] = []
  for (let page = 1, pages = 1; page <= pages && page <= 50; page++) {
    const a = await managerLines({ ...q, level, page, size: 200, ...(rights.adSpend ? { sort: 'spend' as const, dir: 'desc' as const } : { sort: 'name' as const, dir: 'asc' as const }), sets: level === 'campaigns' ? ['settings'] : [], filters: { ranges: {}, ...(level === 'campaigns' ? { status: ['on', 'sleeping', 'paused', 'ended', 'archived'] } : {}) } }, rights) as unknown as AdsManagerAnswer & { lines: L[] }
    out.push(...a.lines); pages = a.page.pages
  }
  return out
}
const STATUS: Record<string, string> = { on: 'On', sleeping: 'On, very low bids', paused: 'Paused', archived: 'Archived', ended: 'Ended', draft: 'Draft' }

export async function tableSheet(by: OverviewTableId, q: Ask, rights: ManagerRights, summary?: AdsPlacesSummary): Promise<Sheet> {
  const market = (m: string | null) => (m ? adsMarketName(m) : '')
  if (by === 'product') return {
    name: 'Products', columns: [col('Product'), col('SKU'), col('Currency'), COST, col('Sales from Amazon ads', 'adSpend'), col('Sales from eBay ads', 'adSpend'), col('All shop sales', 'revenue'), col('Ads out of all sales %', SHARE), ...COUNTS, col('Profit after ads', 'margins'), col('Pieces in stock'), col('Days of stock')],
    rows: (await everyLine<AdsManagerProductLine>('products', q, rights)).flatMap((l) => [...new Set([...l.cost.map((x) => x.currency), ...l.shop.map((x) => x.currency)])].map((c, i): Cell[] => {
      const of = <T extends { currency: string }>(xs: T[]) => xs.find((x) => x.currency === c), sale = (ch: string) => l.sales.find((s) => s.currency === c && s.channel === ch)?.salesCents
      return [l.name, l.sku, c, units(of(l.cost)?.spendCents ?? 0), units(sale('AMAZON')), units(sale('EBAY')), units(of(l.shop)?.grossRevenueCents), round(of(l.shop)?.tacos), ...(i ? [null, null, null] : [l.orders, l.clicks, l.views]), units(of(l.profit)?.profitAfterAdsCents), i ? null : l.stock?.units ?? null, i ? null : l.stock?.days ?? null]
    })),
  }
  if (by === 'portfolio') return {
    name: 'Portfolios', columns: [col('Portfolio'), col('Market'), col('Campaigns'), col('Currency'), col('Budgets a day', 'adSpend'), COST, SALES, ACOS, ...COUNTS],
    rows: (await everyLine<AdsManagerPortfolioLine>('portfolios', q, rights)).map((l) => [l.name, market(l.market), l.campaigns.all - l.campaigns.archived, l.currency, units(l.budgetsCents), units(l.numbers.spendCents), units(l.numbers.salesCents), round(l.numbers.acos), l.numbers.orders, l.numbers.clicks, l.numbers.views]),
  }
  if (by === 'campaign') return {
    name: 'Campaigns', columns: [col('Campaign'), col('Channel'), col('Market'), col('State'), col('Currency'), col('Budget a day', 'adSpend'), COST, SALES, ACOS, ...COUNTS],
    rows: (await everyLine<AdsManagerCampaignLine>('campaigns', q, rights)).map((l) => [l.name, channelLabel(l.channel), market(l.market), STATUS[l.status] ?? l.status, l.currency, units(l.settings?.budgetCents), units(l.numbers.spendCents), units(l.numbers.salesCents), round(l.numbers.acos), l.numbers.orders, l.numbers.clicks, l.numbers.views]),
  }
  if (by === 'day') {
    const items = []; for (let page = 1, pages = 1; page <= pages && page <= 20; page++) { const a = await overviewDays({ ...q, cost: 'all', sort: 'date', dir: 'desc', page, size: 5000 }); items.push(...a.items); pages = a.page.pages }
    return {
      name: 'Profit by day', columns: [col('Day'), col('Product'), col('SKU'), col('Market'), col('Currency'), col('Sold'), col('Sales', 'revenue'), col('Product cost', 'margins'), col('Fees and shipping', 'margins'), col('Ads', 'adSpend'), col('Profit', 'margins'), col('Profit of sales %', OF_SALES), col('Not known')],
      rows: items.map((d) => [d.date, d.product.name, d.product.sku, market(d.market), d.currency, d.units, units(d.grossRevenueCents), units(d.productCostCents), units(d.feesCents), units(d.spendCents), units(d.profitAfterAdsCents), round(d.marginPct), [...d.missing.map((m) => ({ product_cost: 'product cost', fee: 'fee of Amazon', shipping: 'shipping' })[m]), ...(d.estimated ? ['cost is an estimate'] : [])].join(', ')]),
    }
  }
  const s = summary ?? await adsPlacesSummary({ ...q, split: 'market' }, { orderByCost: rights.adSpend })
  if (by === 'channel') return { name: 'Channels', columns: [col('Channel'), col('Currency'), COST, SALES, ACOS, ...COUNTS], rows: s.channels.flatMap((c) => c.numbers.cost.map((m, i): Cell[] => { const x = c.sales.find((y) => y.currency === m.currency); return [c.label, m.currency, units(m.spendCents), units(x?.salesCents), round(x?.acos), ...(i ? [null, null, null] : [round(c.numbers.orders), c.numbers.clicks, c.numbers.views])] })) }
  return { name: 'Markets', columns: [col('Market'), col('Currency'), COST, ...COUNTS], rows: s.parts.flatMap((p) => p.numbers.cost.map((m, i): Cell[] => [p.label, m.currency, units(m.spendCents), ...(i ? [null, null, null] : [round(p.numbers.orders), p.numbers.clicks, p.numbers.views])])) }
}

const NEEDS = { c: 'adSpend', r: 'revenue', m: 'margins' } as const
/** The first sheets: the numbers on top of the page, and each day. A line whose amount a person may not see is not there: how much it changed says something about it too. */
function topSheets(s: AdsPlacesSummary, profit: Awaited<ReturnType<typeof overviewProfit>>, rights: ManagerRights): Sheet[] {
  const rows: Cell[][] = [], line = (what: string, currency: string, value: Cell, need: 'c' | 'r' | 'm', pct: number | null | undefined) => rights[NEEDS[need]] && rows.push([what, currency, need === 'c' ? value : null, need === 'r' ? value : null, need === 'm' ? value : null, round(pct)])
  for (const c of s.total.numbers.cost) line('Ads cost', c.currency, units(c.spendCents), 'c', s.total.compare?.cost.find((x) => x.currency === c.currency)?.spendChangePct)
  for (const c of s.channels) for (const x of c.sales) line(`Sales from ${c.label} ads`, x.currency, units(x.salesCents), 'c', x.salesChangePct)
  for (const x of s.shop.sums) { const was = s.shop.compare?.sums.find((y) => y.currency === x.currency); line('All shop sales', x.currency, units(x.grossRevenueCents), 'r', was?.revenueChangePct); if (may(rights, SHARE)) line('Ads cost out of all sales %', x.currency, round(x.tacos), 'c', null) }
  for (const x of s.shop.profit.sums) line('Profit after ads', x.currency, units(x.profitAfterAdsCents), 'm', null)
  const currencies = s.total.numbers.cost.map((c) => c.currency), of = new Map(profit.days.map((d) => [d.date, d.sums]))
  return [
    { name: 'Numbers', columns: [col('What'), col('Currency'), col('Of the ads', 'adSpend'), col('Of the shops', 'revenue'), col('Profit', 'margins'), col('Change, %')], rows: [[`${s.window.from} to ${s.window.to}`, null, null, null, null, null], ...rows] },
    { name: 'Days', columns: [col('Day'), ...currencies.map((c) => col(`Ads cost, ${c}`, 'adSpend')), ...s.channels.flatMap((c) => c.sales.map((x) => col(`Sales from ${c.label} ads, ${x.currency}`, 'adSpend'))), ...COUNTS, ...currencies.map((c) => col(`Profit after ads, ${c}`, 'margins'))],
      rows: s.days.map((d) => [d.date, ...currencies.map((c) => units(d.numbers.cost.find((x) => x.currency === c)?.spendCents)), ...s.channels.flatMap((c) => c.sales.map((x) => units(d.sales.find((y) => y.channel === c.channel && y.currency === x.currency)?.salesCents))), round(d.numbers.orders), d.numbers.clicks, d.numbers.views, ...currencies.map((c) => units(of.get(d.date)?.find((x) => x.currency === c)?.profitCents))]) },
  ]
}

/** Pure: only the columns this person may see. */
export function seen(sheet: Sheet, rights: ManagerRights): Sheet {
  const keep = sheet.columns.map((c) => may(rights, c.need))
  return { ...sheet, columns: sheet.columns.filter((_, i) => keep[i]), rows: sheet.rows.map((r) => r.filter((_, i) => keep[i])) }
}
/** A text that a table program would read as a formula is written as text. */
const plain = (v: Cell): Cell => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v)
export function csvOf(sheet: Sheet): string {
  const cell = (v: Cell) => { const t = v == null ? '' : String(plain(v)); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  return `\uFEFF${[sheet.columns.map((c) => c.label), ...sheet.rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}
export async function workbookOf(sheets: readonly Sheet[]): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default, wb = new ExcelJS.Workbook()
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name, { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = s.columns.map((c, i) => ({ header: c.label, width: Math.min(60, Math.max(c.label.length + 2, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2))), style: c.money ? { numFmt: '#,##0.00' } : {} }))
    ws.getRow(1).font = { bold: true }
    for (const r of s.rows) ws.addRow(r.map(plain))
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

export async function overviewFile(q: Ask & { what: 'page' | 'table'; by: OverviewTableId }, rights: ManagerRights): Promise<{ name: string; type: string; body: Buffer | string }> {
  const ask: Ask = { from: q.from, to: q.to, at: q.at, channels: q.channels, markets: q.markets }
  if (q.what === 'table') { const s = seen(await tableSheet(q.by, ask, rights), rights); return { name: `ads-${s.name.toLowerCase().replace(/\s+/g, '-')}.csv`, type: 'text/csv; charset=utf-8', body: csvOf(s) } }
  const [summary, profit] = await Promise.all([adsPlacesSummary({ ...ask, split: 'market' }, { orderByCost: rights.adSpend }), overviewProfit(ask)]), sheets = topSheets(summary, profit, rights)
  for (const by of OVERVIEW_TABLES) sheets.push(await tableSheet(by, ask, rights, summary))
  return { name: `ads-overview-${summary.window.from}-${summary.window.to}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: await workbookOf(sheets.map((s) => seen(s, rights))) }
}
