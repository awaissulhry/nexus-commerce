/** The part of `GET /ebay-ads/dashboard` the Overview reads: the keyword campaigns of eBay, which have a budget a day. */
import type { AdsPlacesDay } from '@nexus/shared/ads-places'
import { ebayMarket } from '../_shared/ebayMarket'

export interface CpcPlace { marketplace: string; currency: string | null; campaigns: number; dailyBudgetCents?: number; ydayFeesCents?: number; limitedCount: number }
export interface EbayDashboard { pacing: { cpc: { places?: CpcPlace[] } } }
export interface CpcHere { campaigns: number; limitedCount: number; money: Array<{ currency: string; dailyBudgetCents?: number; ydayFeesCents?: number }> }

/** Pure: only the chosen markets, and each currency on its own. Null: none of them is chosen, or it is not read. */
export function cpcHere(d: EbayDashboard | null | undefined, has: (channel: string, market: string) => boolean): CpcHere | null {
  const mine = (d?.pacing.cpc.places ?? []).filter((p) => has('EBAY', ebayMarket(p.marketplace)))
  if (!mine.length) return null
  const plus = (a: number | undefined, b: number | undefined) => (a === undefined || b === undefined ? undefined : a + b), money = new Map<string, CpcHere['money'][number]>()
  for (const p of mine) { const currency = p.currency ?? 'EUR', at = money.get(currency); money.set(currency, at ? { currency, dailyBudgetCents: plus(at.dailyBudgetCents, p.dailyBudgetCents), ydayFeesCents: plus(at.ydayFeesCents, p.ydayFeesCents) } : { currency, dailyBudgetCents: p.dailyBudgetCents, ydayFeesCents: p.ydayFeesCents }) }
  return { campaigns: mine.reduce((n, p) => n + p.campaigns, 0), limitedCount: mine.reduce((n, p) => n + p.limitedCount, 0), money: [...money.values()].sort((a, b) => Number(b.currency === 'EUR') - Number(a.currency === 'EUR') || a.currency.localeCompare(b.currency)) }
}

/** What the ads sold on one day: channel by channel, and inside one channel each currency beside the other. Two channels are never one sum. */
export function salesOfDay(sales: AdsPlacesDay['sales']): Array<Array<{ currency: string; cents: number | undefined }>> {
  const by = new Map<string, Array<{ currency: string; cents: number | undefined }>>()
  for (const x of sales) { const at = by.get(x.channel), one = { currency: x.currency, cents: x.salesCents }; if (at) at.push(one); else by.set(x.channel, [one]) }
  return [...by.values()]
}
