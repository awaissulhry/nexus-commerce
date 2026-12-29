/**
 * PES.7 — reading the ads payload honestly. Pure, tested.
 *
 * 🔴 **ACOS is `null` when there are no ad sales, and that is not 0%.**
 *
 * Measured on the wire: a search term with `spendCents: 759, adSalesCents: 0, acos: null` — money
 * spent, nothing returned. Rendering that as "0%" says the campaign was free and perfectly
 * efficient; rendering it as "—" says the number is missing. Both are wrong. The honest reading is
 * "spent, no sales", which is the worst outcome on the table and must not look like the best.
 *
 * 🔴 **A parent has no ad rows of its own — they belong to the variants.** Measured on
 * GALE-JACKET: the parent returns 0 for every identifier it has (`productId`, `sku`, and its own
 * `amazonAsin` B0FXD0620C), while **every child sampled returns 93–107 product ads and 70–76
 * campaigns**. B0FXFA789A, the ASIN the ad rows actually reference, belongs to one child
 * (GALE-JACKET-BLACK-MEN-XL), not to the parent.
 *
 * So "no ads are running against this product" is true of the parent ROW and false about the
 * family, and an operator reads it as the family. This is the same shape as the sales finding in
 * `readAnalytics` and gets the same treatment: name where the figures live rather than report an
 * absence that reads as a zero.
 *
 * The query still carries every identifier the product has (the route ORs them), because on a
 * CHILD it is the ASIN that matches and neither `productId` nor `sku` would.
 */
import { moneyText } from './readAnalytics'
import type { AdCampaign, AdSearchTerm, AdsSummary, ProductAdsPayload } from './types'

/** Every identifier we hold, because only one of them matches. */
export function adsQuery(args: {
  productId: string
  sku?: string | null
  asin?: string | null
  windowDays: number
}): string {
  const q = new URLSearchParams({ windowDays: String(args.windowDays), productId: args.productId })
  if (args.sku) q.set('sku', args.sku)
  if (args.asin) q.set('asin', args.asin)
  return q.toString()
}

export type EfficiencyReading =
  | { kind: 'acos'; percent: number; label: string }
  /** Spend with no return. The number is undefined; the situation is not. */
  | { kind: 'spentNoSales'; label: string }
  /** Nothing spent, so there is nothing to be efficient about. */
  | { kind: 'noSpend'; label: string }

export function readEfficiency(row: { spendCents: number; adSalesCents: number; acos: number | null }): EfficiencyReading {
  if (row.spendCents <= 0) return { kind: 'noSpend', label: 'No spend' }
  if (row.acos === null || row.adSalesCents <= 0) {
    return { kind: 'spentNoSales', label: 'No sales' }
  }
  return { kind: 'acos', percent: row.acos, label: `${row.acos.toFixed(1)}%` }
}

/** Money, from the integer cents the wire carries. Never float arithmetic on the way in. */
export function money(cents: number, currency: string | null): string {
  const value = (cents / 100).toFixed(2)
  return currency ? moneyText(cents / 100, currency) : value
}

/** The ads' money in ONE currency. Campaigns of two markets can spend in two; those are never added. */
export interface AdsMoney { currency: string | null; spendCents: number; adSalesCents: number; acos: number | null }

export interface AdsReading {
  hasAds: boolean
  /** Why the ads are not known: the read failed. `null` = it was read (and there may be none). */
  failed: string | null
  summary: AdsSummary | null
  /** One line per currency, the largest spend first. */
  money: AdsMoney[]
  campaigns: AdCampaign[]
  searchTerms: AdSearchTerm[]
  /** Campaigns that spent money and returned none — the ones worth looking at first. */
  spendingNothingBack: number
  /** Campaigns with no impressions at all in the window: they are not running, whatever the status says. */
  silent: number
  windowDays: number
}

/**
 * The totals per currency. One currency (or none named): the server's own summary. More than one: the campaigns' sums per
 * currency — the summary adds them all into one number and only looked like the first campaign's currency.
 */
function moneyPerCurrency(summary: AdsSummary | null, campaigns: readonly AdCampaign[]): AdsMoney[] {
  const currencies = [...new Set(campaigns.map((c) => c.currencyCode))]
  if (currencies.length <= 1) return summary ? [{ currency: currencies[0] ?? null, spendCents: summary.totalSpendCents, adSalesCents: summary.totalAdSalesCents, acos: summary.acos }] : []
  return currencies.map((currency) => {
    const mine = campaigns.filter((c) => c.currencyCode === currency)
    const spendCents = mine.reduce((s, c) => s + c.spendCents, 0), adSalesCents = mine.reduce((s, c) => s + c.adSalesCents, 0)
    return { currency, spendCents, adSalesCents, acos: adSalesCents > 0 ? (spendCents / adSalesCents) * 100 : null }
  }).sort((a, b) => b.spendCents - a.spendCents)
}

/** `failure` = the read's own error: the page then says the ads are not known, never "No ads are running". */
export function readAds(payload: ProductAdsPayload | null, failure: string | null = null): AdsReading {
  if (failure !== null || !payload || payload.productAds === 0) {
    return {
      hasAds: false, failed: failure, summary: null, money: [], campaigns: [], searchTerms: [],
      spendingNothingBack: 0, silent: 0, windowDays: payload?.windowDays ?? 0,
    }
  }
  const campaigns = payload.campaigns ?? []
  return {
    hasAds: true,
    failed: null,
    summary: payload.summary,
    money: moneyPerCurrency(payload.summary, campaigns),
    campaigns,
    searchTerms: payload.searchTerms ?? [],
    spendingNothingBack: campaigns.filter((c) => c.spendCents > 0 && c.adSalesCents <= 0).length,
    silent: campaigns.filter((c) => c.impressions === 0).length,
    windowDays: payload.windowDays,
  }
}

/**
 * The sentence above the campaign table.
 *
 * 🔴 Leads with money that returned nothing, not with the campaign count. "74 campaigns" is a
 * number an operator can do nothing with; "12 spent and returned nothing" is a decision.
 */
export function adsHeadline(
  reading: AdsReading,
  product?: { isParent: boolean },
): string {
  if (reading.failed !== null) return 'Nexus could not read the ads, so it does not know if this product is advertised.'
  if (!reading.hasAds) {
    return product?.isParent
      ? 'Nexus keeps ads per variant. Open a variant in the list above to see its ads.'
      : 'No ads are running for this product.'
  }
  const bits: string[] = []
  if (reading.money.length > 0) bits.push(`${reading.money.map((m) => money(m.spendCents, m.currency)).join(' and ')} spent in ${reading.windowDays} days`)
  if (reading.spendingNothingBack > 0) {
    bits.push(`${reading.spendingNothingBack} campaign${reading.spendingNothingBack === 1 ? '' : 's'} spent money and sold nothing`)
  }
  if (reading.silent > 0) {
    bits.push(`${reading.silent} ${reading.silent === 1 ? 'was' : 'were'} not shown to anyone`)
  }
  return bits.length > 0 ? `${bits.join(' · ')}.` : `${reading.campaigns.length} campaigns.`
}

/** A search term carries its market and no currency: the one its market's campaigns spend in. */
export function termCurrency(term: Pick<AdSearchTerm, 'marketplace'>, campaigns: readonly AdCampaign[]): string | null {
  const found = [...new Set(campaigns.filter((c) => c.marketplace === term.marketplace && c.currencyCode).map((c) => c.currencyCode))]
  return found.length === 1 ? found[0] : null
}
