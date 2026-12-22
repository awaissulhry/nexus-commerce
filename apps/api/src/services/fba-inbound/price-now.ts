/**
 * The price of a choice as Amazon has it NOW (plan mcp-tools PR 9): the placement and its carriers read again, so a booking a
 * person approved earlier goes only at exactly the price they approved. Reads only.
 */
import { fbaChoicePrice, type FbaChoicePrice } from '@nexus/shared/fba-booking'
import type {
  FbaAgreedPrice, FbaChoiceRequest, FbaFee, FbaPackingSnapshot, FbaPlacementOption, FbaPlanOptions, FbaTransportOption,
} from '@nexus/shared/fba-send'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'

export const feeOf = (i: amazon.AmazonIncentive): FbaFee => ({
  type: i.type ?? null, target: i.target ?? null, description: i.description ?? null,
  value: i.value && typeof i.value.amount === 'number' ? { amount: i.value.amount, currency: i.value.code } : null,
})
export const transportOf = (o: amazon.TransportationOption): FbaTransportOption => ({
  transportationOptionId: o.transportationOptionId, shipmentId: o.shipmentId, carrierName: o.carrier?.name ?? null, carrierCode: o.carrier?.alphaCode ?? null,
  shippingMode: o.shippingMode, shippingSolution: o.shippingSolution,
  quote: o.quote?.cost ? { cost: { amount: o.quote.cost.amount, currency: o.quote.cost.code }, expiresAt: o.quote.expiration ?? null, voidableUntil: o.quote.voidableUntil ?? null } : null,
  preconditions: Array.isArray(o.preconditions) ? o.preconditions : [],
  pickup: o.carrierAppointment?.startTime ? { start: o.carrierAppointment.startTime, end: o.carrierAppointment.endTime ?? o.carrierAppointment.startTime } : null,
})

export const money = (cents: number, currency: string): string => `${currency === 'EUR' ? '€' : `${currency} `}${(cents / 100).toFixed(2)}`
/** "€12.50 (carrier €12.50, Amazon fee €0.00)". */
export const priceWords = (p: FbaAgreedPrice): string => `${money(p.carrierCents + Math.max(0, p.feeCents), p.currency)} (carrier ${money(p.carrierCents, p.currency)}, Amazon fee ${money(Math.max(0, p.feeCents), p.currency)})`
export const samePrice = (a: FbaAgreedPrice, b: FbaAgreedPrice): boolean => a.carrierCents === b.carrierCents && a.feeCents === b.feeCents && a.currency === b.currency

/** `placed` = Amazon already accepted this placement. `options` = the plan's options with the chosen one as Amazon has it now:
 *  there when only the price moved, so the window can show the new price. */
export type PriceCheck = { placed: boolean } & ({ ok: true; price: FbaChoicePrice } | { ok: false; words: string; options?: FbaPlanOptions })

/**
 * Is the choice still offered at the agreed price? A placement Amazon already accepted no longer ends; its carrier still
 * must have the agreed price. A read that fails throws: no answer is never "the same price".
 */
export async function agreedPriceAtAmazon(
  at: { accountId: string; amazonPlanId: string; options: FbaPlanOptions; packing: FbaPackingSnapshot | null; now: Date },
  choice: FbaChoiceRequest, agreed: FbaAgreedPrice,
): Promise<PriceCheck> {
  const placements = await amazon.allPages(async (token) => {
    const page = await amazon.listPlacementOptions(at.accountId, at.amazonPlanId, token)
    return { items: page.placementOptions, nextToken: page.nextToken }
  })
  const there = placements.find((p) => p.placementOptionId === choice.placementOptionId)
  const placed = there?.status === 'ACCEPTED'
  const stored = at.options.placements.find((p) => p.placementOptionId === choice.placementOptionId)
  if (!there || !stored || (there.status !== 'OFFERED' && !placed)) return { placed, ok: false, words: 'Amazon does not offer this placement option any more' }
  const transports = (await amazon.allPages(async (token) => {
    const page = await amazon.listTransportationOptions(at.accountId, at.amazonPlanId, { placementOptionId: choice.placementOptionId, paginationToken: token })
    return { items: page.transportationOptions, nextToken: page.nextToken }
  })).map(transportOf)
  const fresh: FbaPlacementOption = {
    ...stored, status: there.status, expiresAt: placed ? null : there.expiration ?? null, fees: (there.fees ?? []).map(feeOf), discounts: (there.discounts ?? []).map(feeOf),
    shipments: stored.shipments.map((s) => ({ ...s, transport: transports.filter((t) => t.shipmentId === s.shipmentId) })),
  }
  const read = fbaChoicePrice({ ...at.options, expiresAt: null, placements: [fresh] }, at.packing, choice, at.now.toISOString())
  if (read.ok === false) return { placed, ...read }
  if (!samePrice(read.price, agreed)) {
    const options = { ...at.options, placements: at.options.placements.map((p) => (p === stored ? fresh : p)) }
    return { placed, ok: false, words: `Amazon's price is now ${priceWords(read.price)}, not the approved ${priceWords(agreed)}`, options }
  }
  return { placed, ok: true, price: read.price }
}
