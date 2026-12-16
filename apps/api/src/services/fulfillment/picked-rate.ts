/**
 * Outbound v2 (ov2/api-label-buy-guard) — Buy label buys the rate the person picked, at no more than the price they saw,
 * or nothing. POST /fulfillment/shipments/:id/print-label takes the picked rate as an optional body
 * `{ source, carrier, serviceName, priceCents, currencyCode }`; the server quotes again and compares before any charge:
 *
 *   - the picked service is not offered now (or the quote could not be read) → 409 RATE_GONE, nothing bought;
 *   - its source is not where this parcel's label is bought (e.g. an Amazon rate picked and Buy pressed before the
 *     service change landed) → 409 SOURCE_MISMATCH { carrier, picked }, nothing bought;
 *   - it costs more now, or in another currency → 409 PRICE_CHANGED { now }, nothing bought; a lower price buys.
 *
 * `exactPrice: true` (Claude's buy tool) refuses a lower price too: PRICE_CHANGED. No body (or `{}`) keeps the old
 * behaviour for the callers that send none (the old list).
 *
 * When money already moved and the final write could not apply, the answers say so: LABEL_BOUGHT_STATE_CHANGED (a label
 * was bought) and VOIDED_STATE_CHANGED (the carrier voided it). SHIPMENT_STATE stays for "nothing happened".
 */

export interface PickedRate {
  /** Where the label is bought: the rate's `source` (SENDCLOUD, AMAZON_BUY_SHIPPING). */
  source: string
  /** The rate's carrier name ('' when the rate named none). */
  carrier: string
  serviceName: string
  /** The price the person saw, in cents. */
  priceCents: number
  currencyCode: string
  /** Only this price: a lower one is refused as well. */
  exactPrice?: true
}

/** A rate as quoted now, in the same terms. */
export interface QuotedRate {
  carrier: string
  serviceName: string
  priceCents: number
  currencyCode: string
}

export type PickedRateParse = { ok: true; picked: PickedRate | null } | { ok: false; body: { error: string; code: 'RATE_INVALID' } }

const PICK_KEYS = ['source', 'carrier', 'serviceName', 'priceCents', 'currencyCode'] as const

/** The picked rate of a print-label body: null when the body names none (no body, `{}`), refused when it is partial. */
export function parsePickedRate(body: unknown): PickedRateParse {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: true, picked: null }
  const b = body as Record<string, unknown>
  if (!PICK_KEYS.some((k) => b[k] !== undefined && b[k] !== null)) return { ok: true, picked: null }
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : null)
  const source = text(b.source)
  const serviceName = text(b.serviceName)
  const carrier = b.carrier === undefined || b.carrier === null ? '' : text(b.carrier)
  const currencyCode = text(b.currencyCode)?.toUpperCase() ?? null
  const priceCents = b.priceCents
  const refuse = (error: string): PickedRateParse => ({ ok: false, body: { error, code: 'RATE_INVALID' } })
  if (!source) return refuse('The picked rate needs its source (SENDCLOUD or AMAZON_BUY_SHIPPING).')
  if (!serviceName) return refuse('The picked rate needs its serviceName.')
  if (carrier === null) return refuse('The picked rate\'s carrier must be text.')
  if (typeof priceCents !== 'number' || !Number.isInteger(priceCents) || priceCents < 0) return refuse('The picked rate needs priceCents: the price seen, in whole cents.')
  if (!currencyCode || !/^[A-Z]{3}$/.test(currencyCode)) return refuse('The picked rate needs its currencyCode (e.g. EUR).')
  return { ok: true, picked: { source, carrier, serviceName, priceCents, currencyCode, ...(b.exactPrice === true ? { exactPrice: true as const } : {}) } }
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toUpperCase()

/** The same service: the same name, and the same carrier when the pick names one. */
export function sameService(picked: Pick<PickedRate, 'carrier' | 'serviceName'>, quoted: Pick<QuotedRate, 'carrier' | 'serviceName'>): boolean {
  return quoted.serviceName === picked.serviceName && (!picked.carrier || norm(quoted.carrier) === norm(picked.carrier))
}

export interface RateGone { error: string; code: 'RATE_GONE' }
export interface PriceChanged {
  error: string
  code: 'PRICE_CHANGED'
  now: { priceCents: number; currencyCode: string; serviceName: string; carrier: string }
  was: { priceCents: number; currencyCode: string }
}

export const money = (cents: number, currency: string) => `${currency === 'EUR' ? '€' : `${currency} `}${(cents / 100).toFixed(2)}`

export function rateGone(picked: PickedRate, why?: string): RateGone {
  return {
    error: why ?? `${picked.serviceName}${picked.carrier ? ` (${picked.carrier})` : ''} is not offered for this parcel now, or the carrier's prices could not be read. Nothing was bought: compare rates again.`,
    code: 'RATE_GONE',
  }
}

/**
 * The refusal for the picked rate against the rate quoted now (null = not offered now), or null when it may be bought:
 * the same service at the same or a lower price (`exactPrice`: the same price only) in the same currency.
 */
export function pickedRateRefusal(picked: PickedRate, now: QuotedRate | null): RateGone | PriceChanged | null {
  if (!now || !Number.isFinite(now.priceCents) || !sameService(picked, now)) return rateGone(picked)
  if (norm(now.currencyCode) !== picked.currencyCode || now.priceCents > picked.priceCents || (picked.exactPrice && now.priceCents !== picked.priceCents)) {
    return {
      error: `${now.serviceName} now costs ${money(now.priceCents, norm(now.currencyCode))}, not ${money(picked.priceCents, picked.currencyCode)}. Nothing was bought.`,
      code: 'PRICE_CHANGED',
      now: { priceCents: now.priceCents, currencyCode: norm(now.currencyCode), serviceName: now.serviceName, carrier: now.carrier },
      was: { priceCents: picked.priceCents, currencyCode: picked.currencyCode },
    }
  }
  return null
}

/** `carrier`: the parcel's carrierCode now; `picked`: the picked rate's source. */
export interface SourceMismatch { error: string; code: 'SOURCE_MISMATCH'; carrier: string; picked: string }

const SOURCE_NAMES: Record<string, string> = { SENDCLOUD: 'Sendcloud', AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', MANUAL: 'a manual label' }
const sourceName = (code: string) => SOURCE_NAMES[code] ?? code

/**
 * The picked rate's source is not where this parcel's label is bought (yet): the rate may well be offered, so never
 * RATE_GONE. Nothing is bought; the caller saves the service (PATCH /service) and presses Buy again.
 */
export function sourceRefusal(picked: PickedRate, carrierCode: string): SourceMismatch | null {
  if (picked.source === carrierCode) return null
  return {
    error: `The picked rate is bought with ${sourceName(picked.source)}, but this parcel is still set to ${sourceName(carrierCode)}. Nothing was bought: wait until the rate is saved on the parcel, then buy again.`,
    code: 'SOURCE_MISMATCH',
    carrier: carrierCode,
    picked: picked.source,
  }
}

/** A label was bought (money moved) but the shipment changed meanwhile, so the label was not recorded on it. */
export function labelBoughtStateChanged(args: { from: string; carrier: string; carrierShipmentId: string | null; trackingNumber: string | null; error: string }) {
  return {
    error: args.error,
    code: 'LABEL_BOUGHT_STATE_CHANGED' as const,
    labelBought: true as const,
    carrier: args.carrier,
    carrierShipmentId: args.carrierShipmentId,
    trackingNumber: args.trackingNumber,
    from: args.from,
    to: 'LABEL_PRINTED',
  }
}

/** The carrier voided the label (money returned) but the shipment changed meanwhile, so its label fields were kept. */
export function voidedStateChanged(args: { from: string; to: string; carrier: string; carrierName: string }) {
  return {
    error: `${args.carrierName} voided the label, but the shipment changed meanwhile, so Nexus did not clear it. The label is void at the carrier: reload before doing anything else with this parcel.`,
    code: 'VOIDED_STATE_CHANGED' as const,
    voided: true as const,
    carrier: args.carrier,
    from: args.from,
    to: args.to,
  }
}
