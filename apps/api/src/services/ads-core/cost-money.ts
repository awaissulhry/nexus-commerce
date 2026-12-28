/**
 * What a product costs stands in the money of the business (`masterCurrency`, euro). What it sells for stands in the money of its
 * market. Until 28 December 2026 the ads took the one off the other as if both were the same money: €40 off 1,399 kr. What a sale
 * leaves for ads was then far too high in Sweden, Poland and Turkey, and a little too low in the United Kingdom.
 *
 * The rates are the stored ones that Insights and the prices count with (numbers/sales.ts `readRates`): the rate of the day, else the
 * last one before it, else the first one after it. A currency without any stored rate has none: the cost is NOT KNOWN there, never 1:1.
 */
import { masterCurrency } from '../fx-rate.service.js'
import { readRates } from '../numbers/sales.js'
import { rateOn } from '../pim/floor-today.js'
import { allMarketCurrencyRows, marketCurrency, marketCurrencyAcrossChannels } from '../pim/market-currency.js'

const code = (currency: string | null | undefined): string | null => { const c = currency?.trim().toUpperCase(); return c && /^[A-Z]{3}$/.test(c) ? c : null }
const orNull = <T>(read: () => T): T | null => { try { return read() } catch { return null } }

export interface CostMoney {
  /** The money that costs are kept in. */
  master: string
  /** How much of `currency` one unit of the master's money was on a day (YYYY-MM-DD). null: nobody knows it, or not even which money it is. */
  rate: (currency: string | null, day: string) => number | null
  /** The money of a sale. `said`: what the order or the listing says. EUR is also what stands there when nobody said it, so then the market wins. */
  moneyOf: (channel: string, market: string, said?: string | null) => string | null
  /** The money of a market whose channel is not known, or stands before it (`EBAY_GB`); null when its channels disagree or nobody knows it. */
  moneyAt: (market: string) => string | null
}

export async function openCostMoney(): Promise<CostMoney> {
  const [{ perEuro }, markets] = await Promise.all([readRates(), allMarketCurrencyRows()]), master = masterCurrency()
  return {
    master,
    rate: (currency, day) => (!currency ? null : currency === master ? 1 : rateOn(perEuro, master, currency, day)),
    moneyOf: (channel, market, said) => { const own = code(said); return own && own !== 'EUR' ? own : orNull(() => marketCurrency(channel, market, markets)) ?? own },
    moneyAt: (market) => { const own = /^([A-Z]+)_([A-Z]{2})$/.exec(market); return orNull(() => (own ? marketCurrency(own[1]!, own[2]!, markets) : marketCurrencyAcrossChannels(market, markets))) },
  }
}

/** A cost in the money of a sale; null when the cost or the rate is not known. */
export const inSaleMoney = (costCents: number | null, rate: number | null): number | null => (costCents === null || rate === null ? null : Math.round(costCents * rate))
