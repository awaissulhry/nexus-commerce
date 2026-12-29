/**
 * What a product costs stands in the money of the business (`masterCurrency`, euro). What it sells for stands in the money of its
 * market. Until 28 December 2026 the ads took the one off the other as if both were the same money: €40 off 1,399 kr. What a sale
 * leaves for ads was then far too high in Sweden, Poland and Turkey, and a little too low in the United Kingdom.
 *
 * The rates are the stored ones that Insights and the prices count with (numbers/sales.ts `readRates`): the rate of the day, else the
 * last one before it, else the first one after it.
 *
 * No rate, or an old one, never gives ads more room than they had before 28 December:
 *
 *   none   a currency without any stored rate, or nobody knows which money a sale was in: the cost comes off as it is, as it always did.
 *          Without a cost there would be no limit at all. The right number counts once a rate comes (`putCostsInMarketMoney`, `writeLimits`)
 *   old    the last rate is more than 30 days old: it counts, or 1 to 1, the one that takes more off
 *
 * Ads settings say which currency it is (`ratesSay`).
 */
import { adsPlaceName } from '@nexus/shared/ads-places'
import { masterCurrency } from '../fx-rate.service.js'
import { readRates } from '../numbers/sales.js'
import { rateOn } from '../pim/floor-today.js'
import { allMarketCurrencyRows, marketCurrency, marketCurrencyAcrossChannels } from '../pim/market-currency.js'

const code = (currency: string | null | undefined): string | null => { const c = currency?.trim().toUpperCase(); return c && /^[A-Z]{3}$/.test(c) ? c : null }
const orNull = <T>(read: () => T): T | null => { try { return read() } catch { return null } }

/** A rate may be this old, in days, counted from the day it is asked for. The stored ones come every day. */
export const OLD_RATE_DAYS = 30
const daysFrom = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000

export interface CostMoney {
  /** The money that costs are kept in. */
  master: string
  /** How much of `currency` one unit of the master's money was on a day (YYYY-MM-DD); an old rate as above. null: none was ever stored, or nobody knows which money it is. */
  rate: (currency: string | null, day: string) => number | null
  /** The day of the last rate, when it is too old on that day; null: it is not, or there is none. */
  oldSince: (currency: string, day: string) => string | null
  /** The money of a sale. `said`: what the order or the listing says. EUR is also what stands there when nobody said it, so then the market wins. */
  moneyOf: (channel: string, market: string, said?: string | null) => string | null
  /** The money of a market whose channel is not known, or stands before it (`EBAY_GB`); null when its channels disagree or nobody knows it. */
  moneyAt: (market: string) => string | null
}

export async function openCostMoney(): Promise<CostMoney> {
  const [{ perEuro, rows }, markets] = await Promise.all([readRates(), allMarketCurrencyRows()]), master = masterCurrency(), days = new Map<string, string[]>()
  for (const r of rows) { const list = days.get(r.currency); if (list) list.push(r.day); else days.set(r.currency, [r.day]) }
  // A rate stands against the euro: with another master's money two of them are read, and the older one says how old the answer is.
  const oldSince = (currency: string, day: string) => { const last = [currency, master].flatMap((c) => days.get(c)?.filter((d) => d <= day).at(-1) ?? []).sort()[0]; return last && daysFrom(last, day) > OLD_RATE_DAYS ? last : null }
  return {
    master, oldSince,
    rate: (currency, day) => {
      if (!currency || currency === master) return currency ? 1 : null
      const rate = rateOn(perEuro, master, currency, day)
      return rate !== null && oldSince(currency, day) ? Math.max(rate, 1) : rate
    },
    moneyOf: (channel, market, said) => { const own = code(said); return own && own !== 'EUR' ? own : orNull(() => marketCurrency(channel, market, markets)) ?? own },
    moneyAt: (market) => { const own = /^([A-Z]+)_([A-Z]{2})$/.exec(market); return orNull(() => (own ? marketCurrency(own[1]!, own[2]!, markets) : marketCurrencyAcrossChannels(market, markets))) },
  }
}

/** A cost in the money of a sale; without a rate as it is. null: the cost is not known. */
export const inSaleMoney = (costCents: number | null, rate: number | null): number | null => (costCents === null ? null : Math.round(costCents * (rate ?? 1)))

const dayWords = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
/** For Ads settings: which currency of these markets has no rate, or an old one, and what counts meanwhile. Empty: all is well. */
export async function ratesSay(markets: ReadonlyArray<{ shop: 'AMAZON' | 'EBAY'; market: string }>, day: string): Promise<string[]> {
  const money = await openCostMoney(), where = new Map<string, string[]>()
  for (const { shop, market } of markets) { const c = money.moneyOf(shop, market); if (c && c !== money.master) where.set(c, [...(where.get(c) ?? []), adsPlaceName(shop, market)]) }
  return [...where].sort(([a], [b]) => a.localeCompare(b)).flatMap(([currency, at]) => {
    const old = money.oldSince(currency, day), what = `${currency} (${at.join(', ')})`
    if (money.rate(currency, day) === null) return [`Nexus has no exchange rate for ${what}, so it cannot turn the cost of your products into that money. What ads may cost there stays as it always was, and it can be wrong. It gets right in the night after a rate comes.`]
    return old ? [`The last exchange rate for ${what} is from ${dayWords(old)}. That is more than ${OLD_RATE_DAYS} days ago, so Nexus is careful: ads may never cost more there than with that rate. New sales count with the next rate as soon as it comes.`] : []
  })
}
