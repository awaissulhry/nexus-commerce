/** The tax as ads-core/market-tax.ts `knownTax` reads it, made from rows of `Marketplace` written by hand. `set`: what a person set on the Tax tab. */
import { taxMarket, type KnownTax } from '../services/ads-core/market-tax.js'
import type { TaxedShop } from '../services/ads-core/left-for-ads.js'

export interface MarketTaxRow { channel: string; code: string; region: string | null; vatRate: unknown; taxInclusive: boolean }

export function knownFrom(rows: readonly MarketTaxRow[], shop: TaxedShop = 'AMAZON', set: KnownTax['rates']['set'] = [], day = '2026-12-28'): KnownTax {
  const markets = new Map<string, number>()
  // numbers/vat.ts `readVatRates`: a column that nobody filled says nothing, and Amazon's row comes first.
  for (const r of [...rows].sort((a, b) => a.channel.localeCompare(b.channel))) if (r.vatRate != null && !markets.has(r.code)) markets.set(r.code, Number(r.vatRate))
  return { rates: { set: [...set].sort((a, b) => b.fromDay.localeCompare(a.fromDay)), markets }, day, atTheTill: new Set(rows.filter((r) => r.channel === shop && r.region === 'NA' && !r.taxInclusive).map((r) => taxMarket(shop, r.code))) }
}
