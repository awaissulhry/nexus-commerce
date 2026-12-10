import type { EligibleShippingService } from '../amazon-pushback/buy-shipping.js'

/**
 * Which Amazon Buy Shipping service print-label buys.
 *
 * Amazon issues a new ShippingServiceOfferId on every eligibility call, so the id saved when the person picked a rate
 * never matches at purchase. The picked service is found in this order:
 *   1. the saved code is a current offer id (a pick made moments ago),
 *   2. the saved code is Amazon's stable ShippingServiceId (what the rates read saves now),
 *   3. the saved service name equals Amazon's ShippingServiceName.
 * Several offers of the same service: the cheapest of them. No saved code: the cheapest service of all (unchanged).
 * A saved code that matches nothing is GONE: the caller buys nothing — never another service in its place.
 */
export type BuyShippingPick =
  | { kind: 'cheapest'; service: EligibleShippingService }
  | { kind: 'picked'; service: EligibleShippingService; by: 'offerId' | 'serviceId' | 'serviceName' }
  | { kind: 'gone' }

const cheapestOf = (services: readonly EligibleShippingService[]): EligibleShippingService =>
  services.reduce((a, b) => (a.rate.amount <= b.rate.amount ? a : b))

export function pickBuyShippingService(
  eligibility: readonly EligibleShippingService[],
  saved: { serviceCode: string | null | undefined; serviceName: string | null | undefined },
): BuyShippingPick {
  const code = saved.serviceCode?.trim()
  if (!code) return { kind: 'cheapest', service: cheapestOf(eligibility) }

  const byOffer = eligibility.filter((s) => s.shippingServiceOfferId === code)
  if (byOffer.length) return { kind: 'picked', service: cheapestOf(byOffer), by: 'offerId' }

  const byId = eligibility.filter((s) => s.shippingServiceId && s.shippingServiceId === code)
  if (byId.length) return { kind: 'picked', service: cheapestOf(byId), by: 'serviceId' }

  const name = saved.serviceName?.trim()
  const byName = name ? eligibility.filter((s) => s.shippingServiceName === name) : []
  if (byName.length) return { kind: 'picked', service: cheapestOf(byName), by: 'serviceName' }

  return { kind: 'gone' }
}
