/**
 * "Save and use it": which orders that are not printed yet take the new version of a product, and which keep theirs. Pure: apps/factory-api
 * modules/product/save-and-use reads the facts and writes, the product page says it before the press.
 *
 *   OVER            the order is finished; only a prepared work order of it is left
 *   SHIPPED         it was printed, and pieces of it left already: the rest is made like them
 *   PRINTED_ROUTE   printed, with pieces still to follow and a way of its own through the factory: fixed with its papers
 *   ROUTE_GONE      sales picked a way of the product that the new version has not
 *   PLANNED         a prepared work order of it that the planning board or a question holds
 *   HELD            a prepared work order of it is on hold: nothing of a held one changes until the hold is lifted
 *   TOGETHER        prepared in one work order with an order that stays
 *   YES             the customer said yes to the version it has, and the change is one they see: a person's tick takes it along
 *   LEFT            a person took the tick off
 *
 * What stays is made to its own version: the print says so and asks for a tick (work-orders/release-overrides OLD_VERSION).
 */
export const STAY_WHYS = ['OVER', 'SHIPPED', 'PRINTED_ROUTE', 'ROUTE_GONE', 'PLANNED', 'HELD', 'TOGETHER', 'YES', 'LEFT'] as const
export type StayWhy = (typeof STAY_WHYS)[number]
/** The reasons a person may tick away; the others are facts. */
export const mayTick = (why: StayWhy | null): boolean => why === null || why === 'YES' || why === 'LEFT'

export interface OrderFacts {
  readonly over: boolean
  readonly shipped: boolean
  readonly printedRoute: boolean
  readonly routeGone: boolean
  /** The customer said yes to a version that is different for them. */
  readonly saidYes: boolean
  /** The person's own tick, if they touched it. */
  readonly tick: boolean | null
}

/** Why an order keeps its version; null: it takes the new one. */
export function whyStays(order: OrderFacts): StayWhy | null {
  if (order.over) return 'OVER'
  if (order.shipped) return 'SHIPPED'
  if (order.printedRoute) return 'PRINTED_ROUTE'
  if (order.routeGone) return 'ROUTE_GONE'
  if (order.tick !== null) return order.tick ? null : order.saidYes ? 'YES' : 'LEFT'
  return order.saidYes ? 'YES' : null
}

/** Orders prepared in one work order go together: one that stays holds the others. Answers every order that stays, with its reason. */
export function withPartners(stays: ReadonlyMap<string, StayWhy>, together: readonly (readonly string[])[]): Map<string, StayWhy> {
  const out = new Map(stays)
  for (let grew = true; grew; ) {
    grew = false
    for (const group of together) {
      if (!group.some((id) => out.has(id))) continue
      for (const id of group) {
        if (out.has(id)) continue
        out.set(id, 'TOGETHER')
        grew = true
      }
    }
  }
  return out
}

/** The version in use on a day: the newest that went into use by then. The one the customer looked at when they said yes. */
export function versionOn<Version extends { readonly revision: number; readonly usedFrom: Date | null }>(versions: readonly Version[], at: Date): Version | null {
  return versions.filter((version) => version.usedFrom !== null && version.usedFrom <= at).sort((a, b) => b.revision - a.revision)[0] ?? null
}
