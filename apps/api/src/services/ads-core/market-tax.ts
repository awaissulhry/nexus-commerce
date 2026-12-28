/**
 * The tax rate inside the prices of a market, and what the shop's ad sales count there. The one reader of both, for
 * left-for-ads.ts.
 *
 *   known    the one source of the business, the same as Insights and the prices have (numbers/vat.ts `vatPercentOn`): what a person
 *            set on the Tax tab for the country, from its day on, else `Marketplace.vatRate`. In North America the till adds the tax:
 *            none is inside the price. Everything else is NOT KNOWN, never a rate of zero.
 *   on       the switch, one for each shop: `taxOutAt` of its automation state (AdsAutomationState, MarketingAutomationState).
 *   onIn     on, and the market is one that the press showed (`taxOutMarkets`). A market that gets ready later, by a release or by a
 *            tax rate somebody fills in, keeps the number of today until a person presses for it: nothing goes down unseen.
 *   rate     what counts. Where the switch is on, the rate that was counted with last (`taxOutRates`): when a person changes the one that
 *            is known, tax-rate-moves.ts writes that into the log and moves this one with it. So no limit moves without a line that says
 *            why, and a rate that is taken away lifts none.
 *   before   the rate before the last such move: a rule goes up in steps from what it set then (ebay-ads-automation.service.ts).
 *   counts   Amazon only: PROVEN_AD_SALES below, market by market. A market is written there after our own numbers proved it.
 *            Until then the number of today stays in force there.
 */
import prisma from '../../db.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { readVatRates, vatPercentOn, type VatRates } from '../numbers/vat.js'
import type { AdSalesCount, TaxedShop, TaxRate } from './left-for-ads.js'

/** What is known of the tax today. */
export interface KnownTax {
  rates: VatRates
  /** Today where the business is: a rate counts from its day on. */
  day: string
  /** The markets of North America whose prices have no tax inside. */
  atTheTill: ReadonlySet<string>
}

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
export function taxRateOf(known: KnownTax, shop: TaxedShop, market: string | null | undefined): TaxRate {
  const code = taxMarket(shop, market)
  if (!/^[A-Z]{2}$/.test(code)) return null
  if (known.atTheTill.has(code)) return 0
  const { percent, from } = vatPercentOn(known.rates, code, null, known.day)
  // A country outside the EU without a rate counts as 0 in Insights. Here that would be the higher limit, so nobody knows it.
  if (percent === null || from === 'OUTSIDE') return null
  // A 0 is believed from a person, not from a column that nobody filled.
  return percent > 0 && percent < 100 ? percent / 100 : percent === 0 && from === 'SET' ? 0 : null
}

export async function knownTax(shop: TaxedShop): Promise<KnownTax> {
  const [rates, place, rows] = await Promise.all([
    readVatRates(), businessPlace(),
    prisma.marketplace.findMany({ where: { channel: shop, region: 'NA', taxInclusive: false }, select: { code: true } }),
  ])
  return { rates, day: dayOf(new Date(), place.timeZone), atTheTill: new Set(rows.map((r) => taxMarket(shop, r.code))) }
}

/** The rate a market counts with while the switch is on, in percent (22 = 22 %), and the one before the last change. */
export type CountedRates = Readonly<Record<string, { pct: number; was?: number }>>
/** As the state of a shop keeps it (`taxOutRates`). Pure. */
export function countedRates(stored: unknown): CountedRates {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(Object.entries(stored as Record<string, { pct?: unknown; was?: unknown } | null>).flatMap(([m, r]) => (typeof r?.pct === 'number' ? [[m, { pct: r.pct, ...(typeof r.was === 'number' ? { was: r.was } : {}) }]] : [])))
}
/** A part of 1 as a percent with at most two digits, as the rates are stored. */
export const taxPct = (rate: number): number => Math.round(rate * 10_000) / 100

/** Everything a reader needs to take the tax out, read once per run. */
export interface TaxView {
  shop: TaxedShop
  /** The switch: engines take the number without tax. */
  on: boolean
  /** The number without tax holds in this market, as far as the switch goes. */
  onIn: (market: string | null | undefined) => boolean
  rate: (market: string | null | undefined) => TaxRate
  /** What is known now: another one than `rate` only until tax-rate-moves.ts has moved it. */
  known: (market: string | null | undefined) => TaxRate
  /** Who says the known rate: `SET` a person on the Tax tab, `MARKET` the market itself; null: nobody, or there is no tax inside. */
  saidBy: (market: string | null | undefined) => 'SET' | 'MARKET' | null
  /** Today where the business is. */
  day: string
  /** The rate that counted before the last change, where the switch is on; null: it never changed. */
  before: (market: string | null | undefined) => TaxRate
  /** The same for two views that count alike: the switch, its markets and the rates. */
  key: string
  counts: (market: string | null | undefined) => AdSalesCount
  /** eBay: the tax it puts on its own fee, a part of 1. */
  taxOnFees: number
}
/** See ebay-margin.ts, "VAT eBay adds on top of seller fees". */
export const TAX_ON_EBAY_FEES = Number(process.env.NEXUS_EBAY_VAT_ON_FEES_PCT ?? 0)

const SWITCH = { taxOutAt: true, taxOutMarkets: true, taxOutRates: true } as const
/** The rates and the switch of the business. Not caught: a run that cannot read them stops, rather than taking the higher number. */
export async function openTax(shop: TaxedShop): Promise<TaxView> {
  const [known, state] = await Promise.all([
    knownTax(shop),
    shop === 'AMAZON'
      ? prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: SWITCH })
      : prisma.marketingAutomationState.findFirst({ where: { channel: shop }, select: SWITCH }),
  ])
  return taxView(shop, state?.taxOutAt != null, known, PROVEN_AD_SALES, state?.taxOutMarkets ?? [], countedRates(state?.taxOutRates))
}

export function taxView(shop: TaxedShop, on: boolean, tax: KnownTax, proven: Readonly<Record<string, AdSalesCount>> = PROVEN_AD_SALES, /** The markets that the press showed. */ pressed: readonly string[] | 'all' = 'all', counted: CountedRates = {}): TaxView {
  const mine = pressed === 'all' ? null : new Set(pressed.map((m) => taxMarket(shop, m)))
  const onIn = (market: string | null | undefined) => on && (!mine || mine.has(taxMarket(shop, market)))
  const known = (market: string | null | undefined) => taxRateOf(tax, shop, market)
  const kept = (market: string | null | undefined, which: 'pct' | 'was') => { const pct = onIn(market) ? counted[taxMarket(shop, market)]?.[which] : undefined; return pct === undefined ? null : pct / 100 }
  const key = JSON.stringify([on, mine ? [...mine].sort() : null, on ? Object.entries(counted).sort(([a], [b]) => a.localeCompare(b)) : null, tax.rates.set, [...tax.rates.markets].sort(([a], [b]) => a.localeCompare(b)), tax.day, [...tax.atTheTill].sort()])
  const saidBy = (market: string | null | undefined) => { const from = known(market) === null ? null : vatPercentOn(tax.rates, taxMarket(shop, market), null, tax.day).from; return from === 'SET' || from === 'MARKET' ? from : null }
  return { shop, on, key, onIn, known, saidBy, day: tax.day, rate: (market) => kept(market, 'pct') ?? known(market), before: (market) => kept(market, 'was'), counts: (market) => (shop === 'AMAZON' ? proven[taxMarket(shop, market)] ?? null : null), taxOnFees: shop === 'EBAY' ? TAX_ON_EBAY_FEES : 0 }
}
