import { onlyWaits } from '@nexus/factory-domain/inventory/stock-now/rows'
import { coverOf, coverShares, shortPartsOf, usefulPurchasesOf, type CoverShare, type MissingCover, type ShortPart } from '@nexus/factory-domain/planning/readiness/missing'
import { ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { Lying } from '../../inventory/stock-now/lying'
import { stockNeedsOf } from './missing'
import { purchaseFactsOf, type LivePlan } from './service'

/** It lies in the house, it is ours, and only its test or its check is missing. */
export const waitsHere = (part: Lying): boolean => !part.place.away && part.lot?.ownerPartyId == null && onlyWaits(part.hold?.why ?? null)

/** Of what lies in the house and is ours: what only waits for its test or its check, by `<item>|<colour or nothing>`. */
export function waitingOf(lying: readonly Lying[]): Map<string, Decimal> {
  const waits = new Map<string, Decimal>()
  for (const part of lying) {
    if (!waitsHere(part)) continue
    const key = `${part.balance.itemId}|${part.balance.itemColourId ?? ''}`
    waits.set(key, (waits.get(key) ?? ZERO).plus(part.balance.onHand))
  }
  return waits
}

/**
 * WHAT IS STILL TO BUY of a material a site misses: THE one answer (factory-domain planning/readiness/missing coverOf says what each part means)
 * for Stock, Today, the list "To buy" and the order window, so no page asks to buy what another page says is here or on its way.
 *
 *   coversOf(live, lying)   by `<item>|<colour or nothing>`, from the site's plan counted now and what lies there now (inventory/stock-now/lying)
 *
 *   whoseTurn(live, covers) the same, shared out over the orders: whose goods wait here, whose are on a draft, for whom is still to buy
 *
 * Reads nothing itself; a material that misses nothing has no entry.
 */
export function coversOf(live: LivePlan, lying: readonly Lying[]): Map<string, MissingCover> {
  const waits = waitingOf(lying)
  const orders = new Map(live.inputs.purchases.map((line) => [line.purchaseOrderLineId, { id: line.purchaseOrderId, status: line.purchaseOrderStatus }]))
  const purchases = new Map<string, ReturnType<typeof usefulPurchasesOf>>()
  for (const [index, line] of live.plan.requirements.entries()) {
    const key = `${line.itemId}|${line.itemColourId ?? ''}`
    purchases.set(key, [...(purchases.get(key) ?? []), ...usefulPurchasesOf(live.plan.netting[index]!.pegging, (id) => orders.get(id))])
  }
  const covers = new Map<string, MissingCover>()
  for (const [key, need] of stockNeedsOf(live)) {
    const cover = coverOf({ missing: need.missing, waits: (waits.get(key) ?? ZERO).toFixed(4), purchases: purchases.get(key) ?? [], today: live.today })
    if (cover) covers.set(key, cover)
  }
  return covers
}

/** By the same key: each demand that misses the material, with what of it is on an order that did not go yet and what is still to buy. */
export function whoseTurn(live: LivePlan, covers: ReadonlyMap<string, MissingCover>): Map<string, CoverShare[]> {
  const purchaseOf = purchaseFactsOf(live)
  const parts = new Map<string, ShortPart[]>()
  for (const [index, line] of live.plan.requirements.entries()) {
    const key = `${line.itemId}|${line.itemColourId ?? ''}`
    if (covers.has(key)) parts.set(key, [...(parts.get(key) ?? []), ...shortPartsOf(live.plan.netting[index]!.pegging, purchaseOf)])
  }
  return new Map([...parts].map(([key, all]) => [key, coverShares(all, covers.get(key)!)]))
}
