/**
 * Outbound v2 (U3, board O10c) — what the order popup says when the backend refuses a step. Each code is a real answer
 * of the API; the banner says what happened and what to do, in plain words, never the code. Pure: Node tests import it.
 * An unknown refusal shows the API's own words (they are written for people) and says nothing was changed only when
 * that is known (a 4xx).
 */
import { commandConflict } from '@/lib/command-key'
import { centsWords } from '../../_lib/money'
import type { Tone } from './orderModalModel'

export interface RefusalBanner {
  tone: Extract<Tone, 'danger' | 'warning' | 'info'>
  title: string
  desc?: string
  /** The one fix the banner offers: read the order again. */
  reload?: boolean
}

export interface RefusalBody {
  code?: string; error?: string; message?: string; reason?: string; carrier?: string; channel?: string
  /** PRICE_CHANGED: the rate's price now. */
  now?: { priceCents?: number; currencyCode?: string; serviceName?: string; carrier?: string }
}

const CARRIER: Record<string, string> = { AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', SENDCLOUD: 'Sendcloud' }

export function refusalBanner(status: number, body: RefusalBody | null, ctx?: { channel?: string }): RefusalBanner {
  const code = body?.code ?? ''
  const carrier = CARRIER[body?.carrier ?? ''] ?? 'The carrier'
  const channel = ctx?.channel ?? 'The channel'
  switch (code) {
    case 'SHIPMENT_STATE':
      return { tone: 'warning', title: 'Someone else changed this parcel', desc: 'Nothing was done twice. Reload to see it as it is.', reload: true }
    case 'SHIPMENT_EXISTS':
      return { tone: 'info', title: 'This order already has a shipment', desc: 'A teammate or another tab created it a moment ago; no second shipment was made.', reload: true }
    case 'ORDER_CLOSED':
      return { tone: 'warning', title: 'This order is cancelled: it gets no new shipment', desc: 'Close this window; the list drops it on the next refresh.' }
    // The buyer was asked, or somebody holds it: the server's sentence says why and until when.
    case 'ORDER_WAITS':
      return { tone: 'warning', title: 'The parcel waits', desc: body?.error || 'Release it first, or let the wait end by itself.', reload: true }
    // A cancel asks the channel first; the server's sentence says what the channel did.
    case 'EBAY_REFUSED': case 'AMAZON_REFUSED': case 'SHOPIFY_REFUSED': case 'ORDER_TOO_FAR': case 'LABEL_BUYING':
      return { tone: 'warning', title: 'The order is not cancelled', desc: body?.error || `${channel} did not take the cancel. Nothing was cancelled.` }
    case 'EBAY_NOT_SURE': case 'AMAZON_NOT_SURE': case 'SHOPIFY_NOT_SURE':
      return { tone: 'danger', title: `Not sure whether ${channel} cancelled it`, desc: body?.error || `Look at the order on ${channel} before you do anything else.`, reload: true }
    // A cancel is open at the channel: the parcel stands still until it is answered.
    case 'CANCEL_OPEN':
      return { tone: 'warning', title: 'Do not ship this parcel', desc: body?.error || 'A cancel of this order is asked at the channel.', reload: true }
    // Shopify is asked for another size: which one the order says is not clear yet.
    case 'CHANGE_OPEN':
      return { tone: 'warning', title: 'The size is not clear yet', desc: body?.error || 'Shopify is being asked for another size in this order.', reload: true }
    case 'BUYER_BLOCKED':
      return { tone: 'warning', title: 'You do not ship to this buyer', desc: body?.error || 'A person blocked this buyer. Cancel the order, or press “Ship anyway” in the order.', reload: true }
    case 'LABEL_STATE_UNKNOWN':
      return { tone: 'danger', title: `${carrier} did not answer`, desc: 'The label may have been bought: check with the carrier before buying again.' }
    case 'VOID_IN_SELLER_CENTRAL':
      return { tone: 'warning', title: 'Void this label in Seller Central', desc: 'It was bought before Nexus kept Amazon\'s shipment id, so Nexus cannot void it. Seller Central, Manage Orders.' }
    case 'VOID_STATE_UNKNOWN':
      return { tone: 'danger', title: 'Unknown whether the label was voided', desc: `${carrier} did not answer. The label is kept: check it with the carrier before voiding again.` }
    case 'CARRIER_REFUSED':
      return { tone: 'danger', title: `${carrier} refused${body?.reason ? `: ${body.reason}` : ''}`, desc: 'Nothing was changed in Nexus.' }
    case 'TRACKING_ALREADY_SENT':
      return { tone: 'info', title: `${channel} already has this parcel's tracking`, desc: `Change it on ${channel}. Nexus does not send a second tracking number.` }
    case 'TRACKING_CHANGED':
      return { tone: 'warning', title: 'Another number stands on this parcel now', desc: body?.error || 'Somebody typed it after you opened this window. Nothing was saved.', reload: true }
    // ov2/order-parcels (lead FIX, contract ov2/api-label-buy-guard): the label purchase guards.
    case 'RATE_GONE':
      return { tone: 'warning', title: 'This rate is not offered any more', desc: 'Nothing was bought. Pick a rate again from the fresh list.' }
    case 'SOURCE_MISMATCH':
      return { tone: 'info', title: 'The picked rate was not saved on the parcel yet', desc: body?.error || 'Nothing was bought. Pick the rate again, then buy.' }
    case 'PRICE_CHANGED':
      return { tone: 'warning', title: `The price changed${body?.now?.priceCents != null ? ` to ${centsWords(body.now.priceCents, body.now.currencyCode)}` : ''}`, desc: 'Nothing was bought. Check the rate, then buy again.' }
    // Money moved: the server's own words say what was bought or voided and where to check it.
    case 'LABEL_BOUGHT_STATE_CHANGED':
      return { tone: 'danger', title: 'A label was bought, but the parcel changed meanwhile', desc: body?.error || 'Check the label with the carrier before you buy again.', reload: true }
    case 'VOIDED_STATE_CHANGED':
      return { tone: 'danger', title: 'The label was voided, but the parcel changed meanwhile', desc: body?.error || 'Check the parcel with the carrier before you buy a new label.', reload: true }
    case 'ADDRESS_INVALID':
      return { tone: 'danger', title: 'The address did not pass the check', desc: 'No label was bought and nothing was paid. Fix the address, then try again.' }
  }
  const words = body?.error ?? body?.message
  if (status >= 400 && status < 500) return { tone: 'danger', title: words || 'Nexus refused this step', desc: 'Nothing was changed.' }
  return { tone: 'danger', title: words || 'The server did not answer', desc: 'It may or may not have happened: reload the order before trying again.', reload: true }
}

/**
 * Outbound v2 (ov2/order-parcels) — the answer does not say whether the step happened: no answer at all, a gateway
 * (502 / 503 / 504) or a bare 500 without a code. The screen then never says "failed": it keeps the confirm open and
 * asks the person to check before pressing again. A coded answer (CARRIER_REFUSED, VOID_STATE_UNKNOWN, …) is a real one.
 */

export function unknownOutcome(status: number | null, body: RefusalBody | null): boolean {
  if (status == null) return true
  // The carrier did not answer the buy or the void: coded, but the outcome is still not known (lead RE-REVIEW A1).
  if (body?.code === 'LABEL_STATE_UNKNOWN' || body?.code === 'VOID_STATE_UNKNOWN') return true
  // The key layer: the same keyed step is still running (409), or its key already ran another attempt (422).
  if (commandConflict(status, body)) return true
  if (body?.code) return false
  return status === 500 || status === 502 || status === 503 || status === 504
}
