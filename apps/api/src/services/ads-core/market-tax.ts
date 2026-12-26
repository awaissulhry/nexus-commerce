/**
 * The tax rate inside the prices of a market, and what the shop's ad sales count there. The one reader of both, for
 * left-for-ads.ts.
 *
 *   rate     `Marketplace.vatRate` of the business, a fraction. `taxInclusive` is false when nobody filled it, so "no tax inside"
 *            is believed only in North America, where shops add the tax at the till. Everywhere else a row without a rate, or
 *            no row at all, is NOT KNOWN: never a rate of zero.
 *   on       the switch, one for each shop: `taxOutAt` of its automation state (AdsAutomationState, MarketingAutomationState).
 *   onIn     on, and the market is one that the press showed (`taxOutMarkets`). A market that gets ready later, by a release or by a
 *            tax rate somebody fills in, keeps the number of today until a person presses for it: nothing goes down unseen.
 *   counts   Amazon only: PROVEN_AD_SALES below, market by market. A market is written there after our own numbers proved it.
 *            Until then the number of today stays in force there.
 */
import prisma from '../../db.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import type { AdSalesCount, TaxedShop, TaxRate } from './left-for-ads.js'

export interface MarketTaxRow { channel: string; code: string; region: string | null; vatRate: unknown; taxInclusive: boolean }

/**
 * What Amazon's ads reports count as ad sales, by market. Proof: products with one steady price, alone in their ad group; the
 * price of a unit in the ads report ÷ the price in our orders. 1 ÷ (1 + tax) = without tax, 1 = with tax.
 */
export const PROVEN_AD_SALES: Readonly<Record<string, Exclude<AdSalesCount, null>>> = {}

/** A stored market of a shop as the `Marketplace` table writes it: `EBAY_GB`, `GB` → `UK`; an Amazon market id → its code. */
export function taxMarket(shop: TaxedShop, market: string | null | undefined): string {
  const bare = (market ?? '').trim().replace(new RegExp(`^${shop}_`, 'i'), '')
  const code = normalizeMarketplaceCode(bare, '') || bare.toUpperCase()
  return code === 'GB' ? 'UK' : code
}

/** Null: not known. Pure. */
export function taxRateOf(rows: readonly MarketTaxRow[], shop: TaxedShop, market: string | null | undefined): TaxRate {
  const code = taxMarket(shop, market)
  const row = code ? rows.find((r) => r.channel.toUpperCase() === shop && taxMarket(shop, r.code) === code) : undefined
  if (!row) return null
  if (!row.taxInclusive) return row.region === 'NA' ? 0 : null
  const pct = row.vatRate == null ? Number.NaN : Number(row.vatRate)
  return pct > 0 && pct < 100 ? pct / 100 : null
}

export async function marketTaxRows(shop: TaxedShop): Promise<MarketTaxRow[]> {
  return prisma.marketplace.findMany({ where: { channel: shop }, select: { channel: true, code: true, region: true, vatRate: true, taxInclusive: true } })
}

/** Everything a reader needs to take the tax out, read once per run. */
export interface TaxView {
  shop: TaxedShop
  /** The switch: engines take the number without tax. */
  on: boolean
  /** The number without tax holds in this market, as far as the switch goes. */
  onIn: (market: string | null | undefined) => boolean
  rate: (market: string | null | undefined) => TaxRate
  /** The same for two views that count alike: the switch, its markets and the rates. */
  key: string
  counts: (market: string | null | undefined) => AdSalesCount
  /** eBay: the tax it puts on its own fee, a part of 1. */
  taxOnFees: number
}
/** See ebay-margin.ts, "VAT eBay adds on top of seller fees". */
export const TAX_ON_EBAY_FEES = Number(process.env.NEXUS_EBAY_VAT_ON_FEES_PCT ?? 0)

/** The rates and the switch of the business. Not caught: a run that cannot read them stops, rather than taking the higher number. */
export async function openTax(shop: TaxedShop): Promise<TaxView> {
  const [rows, state] = await Promise.all([
    marketTaxRows(shop),
    shop === 'AMAZON'
      ? prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: { taxOutAt: true, taxOutMarkets: true } })
      : prisma.marketingAutomationState.findFirst({ where: { channel: shop }, select: { taxOutAt: true, taxOutMarkets: true } }),
  ])
  return taxView(shop, state?.taxOutAt != null, rows, PROVEN_AD_SALES, state?.taxOutMarkets ?? [])
}

export function taxView(shop: TaxedShop, on: boolean, rows: readonly MarketTaxRow[], proven: Readonly<Record<string, AdSalesCount>> = PROVEN_AD_SALES, /** The markets that the press showed. */ pressed: readonly string[] | 'all' = 'all'): TaxView {
  const mine = pressed === 'all' ? null : new Set(pressed.map((m) => taxMarket(shop, m)))
  const key = JSON.stringify([on, mine ? [...mine].sort() : null, rows.map((r) => [taxMarket(shop, r.code), r.region, r.taxInclusive, r.vatRate == null ? null : Number(r.vatRate)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))])
  return { shop, on, key, onIn: (market) => on && (!mine || mine.has(taxMarket(shop, market))), rate: (market) => taxRateOf(rows, shop, market), counts: (market) => (shop === 'AMAZON' ? proven[taxMarket(shop, market)] ?? null : null), taxOnFees: shop === 'EBAY' ? TAX_ON_EBAY_FEES : 0 }
}
