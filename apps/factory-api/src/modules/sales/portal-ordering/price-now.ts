import { priceShown } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { RequestPriceSource } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import type { LinePrice } from '../../pricing/portal'

/**
 * s2-lines-tabs (PR 4): a Draft / Sent line's price now and WHERE it comes from, as the Prices page says it (A/modules/pricing prices.ts):
 * our price typed by hand first (HAND: it stays the line's price whatever the catalogue says today), else the ONE live price (AGREED ·
 * OFFER · LIST) while the catalogue holds one for the line's colour. No price: no source. Pure; the caller marks both the price grain.
 */
export function priceNowOf(price: LinePrice | null | undefined, live: string | null): { readonly priceNow: string | null; readonly priceSource: RequestPriceSource | null } {
  if (price?.source === 'HAND') return { priceNow: priceShown(price.unitPrice), priceSource: 'HAND' }
  // No answer asked (undefined): `live` is the catalogue's own price, the list's.
  return live === null ? { priceNow: null, priceSource: null } : { priceNow: priceShown(live), priceSource: price?.source ?? 'LIST' }
}
