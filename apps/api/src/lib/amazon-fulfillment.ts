import { hasFbaFulfilmentCode } from './amazon-fulfilment-programme.js'

/**
 * SAFE-1 (Bulk Operations, 2026-12-08) — the one sentence for a bulk write that tries to set fulfilment. A bulk change
 * never sets it (Owner rule: fulfilment is never bulk-written): FBA ⇄ FBM goes through the Matrix's confirmed
 * "Set fulfilment…" action, which converts the offer on Amazon. Used by bulk-set-field, the bulk sheet writer
 * (`PATCH /products/bulk`) and the bulk job ATTRIBUTE_UPDATE.
 */
export const BULK_FULFILMENT_REFUSAL = 'Fulfilment changes use the Matrix\'s Set fulfilment… action. A bulk change never sets it.'

/** One fail-closed FBA predicate for offer controls and outbound quantity.
 * Explicit FBM never cancels positive Amazon-managed fulfilment evidence. Any fulfilment code that starts with
 * `AMAZON` (FBA, Remote Fulfilment, VCS), in EITHER place a listing stores one and in ANY entry, is that evidence.
 * SAFE-1: the product's `fulfillmentChannel` = FBA is evidence too, beside its `fulfillmentMethod` (fail closed — a
 * cleared method alone can no longer turn an FBA product into one that gets a merchant quantity). */
export function isFbaCoordinate(
  listing: { fulfillmentMethod?: string | null; platformAttributes?: any; product?: { fulfillmentMethod?: string | null; fulfillmentChannel?: string | null } | null } | null | undefined,
  product: { fulfillmentMethod?: string | null; fulfillmentChannel?: string | null } | null | undefined = listing?.product,
  evidence?: { fbaStockQty?: number | null; hasActiveFbaOffer?: boolean | null },
): boolean {
  return String(listing?.fulfillmentMethod ?? '').toUpperCase() === 'FBA' ||
    hasFbaFulfilmentCode(listing?.platformAttributes) || String(product?.fulfillmentMethod ?? '').toUpperCase() === 'FBA' ||
    String(product?.fulfillmentChannel ?? '').toUpperCase() === 'FBA' ||
    (evidence?.fbaStockQty != null && evidence.fbaStockQty > 0) || evidence?.hasActiveFbaOffer === true
}
