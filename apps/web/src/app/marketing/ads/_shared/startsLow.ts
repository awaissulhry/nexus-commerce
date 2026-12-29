/**
 * What is made while a stop holds its campaign or its ad group starts at the stop's low bid, and its own bid comes when the stop ends (the server decides it:
 * start-under-stop.ts). Pure: the words beside the number, before the press and after it.
 */
import type { AdsManagerLow, AdsManagerSetBy } from '@nexus/shared/ads-manager'
import { SPONSORED_BRANDS, SPONSORED_PRODUCTS } from '@nexus/shared/ads-ad-product'
import { marketLimitsOf } from '@nexus/shared/ads-market-limits'
import { formatMoney } from '../_shell/adsMarkets'

export const startsLowWords = (nowCents: number, bidCents: number, currency: string | null | undefined): string =>
  `Starts at ${formatMoney(nowCents / 100, currency ?? 'EUR', 2)} while the stop holds; ${formatMoney(bidCents / 100, currency ?? 'EUR', 2)} comes when it ends`

/** Into which line it goes: a campaign or an ad group of the Ad Manager. */
export interface Place { channel: string; market: string | null; currency: string | null; kind?: string; low?: AdsManagerLow | null; setBy?: AdsManagerSetBy | null }
/** The low bid that a new one starts at there. Null: it starts with its own (no stop, a stop that is over, eBay, a campaign that the Brain runs). */
export function lowStart(at: Place | null | undefined): number | null {
  if (!at?.low || at.low.goingBack || at.channel !== 'AMAZON' || at.setBy?.kind === 'brain') return null
  const least = marketLimitsOf(at.market)?.adProducts[at.kind?.startsWith('sb') ? SPONSORED_BRANDS : SPONSORED_PRODUCTS]?.bid.min
  return Math.max(at.low.floorCents ?? 2, least ?? 2)
}
/** Beside a bid that is typed. Null: nothing to say. */
export function startsLow(at: Place | null | undefined, bidCents: number | null): string | null {
  const low = lowStart(at)
  return low != null && bidCents != null && bidCents > low ? startsLowWords(low, bidCents, at!.currency) : null
}
