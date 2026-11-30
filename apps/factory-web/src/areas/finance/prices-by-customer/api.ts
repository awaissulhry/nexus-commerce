import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { PricesAct, PriceTab } from '../../../lib/prices-sheet/model'
import { notEqualSchema, priceLineAnswerSchema, pricesReadSchema, type PricesRead } from '../../../lib/prices-sheet/schema'

/**
 * owr-s4-4 step 4.3 — Finance › Prices by customer's calls (server A, build/briefs/owr-s4-server-A.md § "Shape", office routes): the read
 * needs the office price right (pricelists.view) AND the price grain, over the customers the person reaches (`partyId` optional); typing
 * our price needs pricelists.manage too. Our price is typed on an ORDER line only, through the order's amendment rules (`priceSource`
 * HAND); "Back to the agreed price" writes the live agreed price (AGREED). A DRAFT / SENT line is refused with words (lead answer 4).
 */

export const readOfficePrices = (api: ApiClient, query: { readonly tab: PriceTab; readonly q: string; readonly partyId: string | null }, signal?: AbortSignal): Promise<PricesRead> =>
  api.get('/pricing/prices', { query: { tab: query.tab, q: query.q.trim() || undefined, partyId: query.partyId ?? undefined }, schema: pricesReadSchema, signal })

/** The ONE red count (owr-s4-2 `notEqualCount`) over the customers the person reaches, or one customer's. */
export const readOfficeNotEqual = (api: ApiClient, partyId: string | null = null, signal?: AbortSignal): Promise<number> =>
  api.get('/pricing/prices/not-equal', { query: { partyId: partyId ?? undefined }, schema: notEqualSchema, signal }).then((answer) => answer.notEqual)

/** Our price on an ORDER line, at the line's own version (`factory.version`; 409 when stale). */
export const setOurPrice = (api: ApiClient, lineId: string, body: { orderId: string; price: string; version: number }) =>
  api.request('PUT', `/pricing/prices/lines/${encodeURIComponent(lineId)}`, { body, schema: priceLineAnswerSchema, idempotencyKey: newIdempotencyKey() })

export const backToAgreed = (api: ApiClient, lineId: string, body: { orderId: string; version: number }) =>
  api.post(`/pricing/prices/lines/${encodeURIComponent(lineId)}/back`, { body, schema: priceLineAnswerSchema, idempotencyKey: newIdempotencyKey() })

/** One act of the Prices sheet through its office route: how many lines it changed. */
export async function runOfficePricesAct(api: ApiClient, act: PricesAct): Promise<number> {
  switch (act.kind) {
    case 'ours':
      await setOurPrice(api, act.line.lineId, { orderId: act.order.id, price: act.price, version: act.line.factory.version ?? 0 })
      return 1
    case 'back':
      await backToAgreed(api, act.line.lineId, { orderId: act.order.id, version: act.line.factory.version ?? 0 })
      return 1
    case 'own':
    case 'take':
      // The customer's acts: only the customer changes its own price (the window: "Only the customer changes its own price.").
      throw new Error(`prices: "${act.kind}" is not an office act`)
  }
}
