/**
 * The money of a report: which markets of the asked days pay in which currency. Money of two currencies is never one sum, so the runner
 * then writes the currency on every line and gives one total for each, and the summary tells one currency at a time.
 */
import prisma from '../../db.js'
import { marketCurrencyRows } from '../pim/market-currency.js'
import { currencyOf } from './places/amazon.js'
import type { ReportSpec } from './ads-report-specs.js'

export interface ReportMoney {
  /** The one with the most lines first. */
  currencies: string[]
  /** SQL that names the currency of a line; null: the report has one currency. */
  sql: string | null
  /** The markets of a currency, among those with lines. */
  marketsOf: (currency: string) => string[]
}
const CODE = /^[A-Z0-9]{2,20}$/, CURRENCY = /^[A-Z]{3}$/

/** Pure: what the markets with lines pay in. A market nobody knows keeps the currency of the report. */
export function moneyFrom(spec: Pick<ReportSpec, 'currency' | 'marketCol'>, markets: ReadonlyArray<{ market: string | null; lines: number }>, currency: (market: string) => string | null): ReportMoney {
  const of = (m: string | null) => { const c = m ? currency(m) : null; return c && CURRENCY.test(c) ? c : spec.currency }, lines = new Map<string, number>()
  for (const m of markets) lines.set(of(m.market), (lines.get(of(m.market)) ?? 0) + m.lines)
  const currencies = [...lines].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c), others = markets.filter((m): m is { market: string; lines: number } => !!m.market && CODE.test(m.market) && of(m.market) !== spec.currency)
  return {
    currencies: currencies.length ? currencies : [spec.currency], marketsOf: (c) => markets.flatMap((m) => (m.market && of(m.market) === c ? [m.market] : [])),
    // Only codes that look like codes reach the SQL.
    sql: currencies.length > 1 && spec.marketCol ? `CASE ${others.map((m) => `WHEN ${spec.marketCol} = '${m.market}' THEN '${of(m.market)}'`).join(' ')} ELSE '${spec.currency}' END` : null,
  }
}

export async function reportMoney(spec: ReportSpec, filters: { whereSql: string; params: readonly unknown[] }): Promise<ReportMoney> {
  if (!spec.marketCol || !spec.metrics.some((m) => m.format === 'money')) return moneyFrom(spec, [], () => null)
  const [rows, currencies] = await Promise.all([prisma.$queryRawUnsafe<Array<{ market: string | null; lines: number }>>(`SELECT ${spec.marketCol} AS market, COUNT(*)::int AS lines FROM ${spec.from} ${filters.whereSql} GROUP BY 1`, ...filters.params), marketCurrencyRows('AMAZON')])
  return moneyFrom(spec, rows, (m) => currencyOf('AMAZON', m, currencies))
}
export const TWO_CURRENCIES = (list: readonly string[]): string => `These markets pay in ${list.slice(0, -1).join(', ')} and ${list.at(-1)}. Money of two currencies is never added, so there is one total for each.`
