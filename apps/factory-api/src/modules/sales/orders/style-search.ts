import type { Prisma } from '@nexus/factory-db'
import { listPriceOf } from '../quotes/list-price'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { officeOrder } from './moves'
import { orderPriceChain } from './pricing'
// owr-s4-1 (step 1.3): a product with an agreed price of the customer is priced too (the one price function's rows).
import { agreedStylesOf } from '../../pricing/agreed-or-list'
import type { Reader } from './store'
import { companyDay } from '../../../core/zones'

/**
 * B-OL-033 (order lines plan, 18 F1 and F24) — the style search for an order: "Add a style" on the order's Lines tab
 * (`GET /product/styles?forOrder=<orderId>`, modules/product/styles listStyles). Owner rule 2026-11-16: "One brand must not be
 * able to see anything related to any other brand". The plain style search follows the person's reach, so the Owner and Sales
 * met another customer's private-label styles while adding to this customer's order (only the save refused them,
 * ../line-checks/private-label.ts). For an order it answers:
 *
 *   which styles  our own collection (no brand) and the order's customer's own private-label styles — a rider's team's too, as
 *                 the save allows them (B-W2b-290) — of the order's company (or every company's); never another customer's,
 *                 still within the person's own reach of styles; who reads the order of a rider finds the rider's team's styles
 *   the order     read as the person reads it (orders.view over its customer): an order they may not see, of another customer
 *                 or unknown, is "Sales order not found." in the same words
 *   priced        per active colourway, whether the customer's price list prices it (./pricing.ts orderPriceChain, the chain a
 *                 new line of the order is priced from): a yes or no, never the price, so every reader of the search may know it
 *                 (F24: Sales holds a colour with no list price in the dialog; someone who sees prices types it). owr-s4-1: or
 *                 whether the customer has an agreed (or offered) price for the product with the order's company in a leather
 *                 (A/modules/pricing agreedStylesOf: the one price function's rows) — the line takes it once its leather is
 *                 chosen (S4 lead answer 9: one price everywhere)
 */

/** One active colourway of a listed style, as the search for an order names it. */
export interface OrderColourway {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly listPriced: boolean
}

export interface OrderStyleSearch {
  /** The order's customer and its team: their own styles are the order's to take, also for who reaches the customer and not its team. */
  readonly own: readonly string[]
  /** The styles the order may take (beside the person's own reach and the search's other filters). */
  readonly where: Prisma.StyleWhereInput
  /** The active colourways of these styles, by style, each with whether the customer's price list prices it. */
  colourwaysOf(db: Reader, styleIds: readonly string[]): Promise<Map<string, OrderColourway[]>>
}

export async function orderStyleSearch(caller: CommandCaller, orderId: string): Promise<OrderStyleSearch> {
  const order = await officeOrder(caller, orderId)
  const team = await caller.withClient((client) => client.party.findUnique({ where: { id: order.partyId }, select: { teamPartyId: true } }))
  const own = [order.partyId, ...(team?.teamPartyId ? [team.teamPartyId] : [])]
  return {
    own,
    where: { AND: [{ OR: [{ brandPartyId: null }, { brandPartyId: { in: own } }] }, { OR: [{ companyId: order.companyId }, { companyId: null }] }] },
    async colourwaysOf(db, styleIds) {
      const out = new Map<string, OrderColourway[]>()
      if (styleIds.length === 0) return out
      const rows = await db.colourway.findMany({ where: { styleId: { in: [...styleIds] }, status: 'ACTIVE', OR: [{ brandPartyId: null }, { brandPartyId: { in: own } }] /* s2-lines-tabs (D7) */ }, select: { id: true, styleId: true, code: true, name: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
      const now = serverClock.now()
      const { party, chain } = await orderPriceChain(db, order, now, styleIds)
      const agreed = await agreedStylesOf(db, { companyId: order.companyId, partyId: order.partyId, day: await companyDay(db, order.companyId, now), styleIds })
      for (const row of rows) {
        const list = out.get(row.styleId) ?? []
        list.push({ id: row.id, code: row.code, name: row.name, listPriced: agreed.has(row.styleId) || listPriceOf(chain, order.taxMode, party, row.styleId, row.id) !== null })
        out.set(row.styleId, list)
      }
      return out
    },
  }
}
