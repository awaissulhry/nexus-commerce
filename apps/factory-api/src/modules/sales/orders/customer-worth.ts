import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { worthByCurrency, worthGroupOf, type WorthOrder } from '@nexus/factory-domain/sales/orders/customer-worth'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { PARTY_SCOPE } from '../../parties/store'
import { priceChecksOf } from '../brand-prices/columns'
import { officeContextOf } from './access'
import { ownOrdersOf } from './on-the-order'
import { whereOf } from './orders'
import { LEFT, type Reader } from './store'

/**
 * owr-s2-32 (C-O10c, the customer's Money tab: the design's green line "Orders in work: € … Delivered: € …" and Balance's "In work ·
 * Delivered · Orders", prototype rec.js:221-224) — GET /sales/customers/:partyId/order-worth (./customer-worth-contract.ts). ADDITIVE:
 * a read of its own; no other route's answer changes. A read: no command, no event, nothing written.
 *
 * THE BRAND WALL. The customer first, as customer-waits.ts: it exists and the reader reaches it — orders.view over it (the orders' own
 * scope) or parties.view over it (the customer page's) — else 404 "Customer not found." (a person limited to customer B asking for
 * customer A learns nothing, not even that A exists). Its orders then as the orders list scopes them (./orders.ts whereOf: orders.view
 * over the order, or the designer's own orders: on-the-order.ts ownOrdersOf), of THIS customer only (partyId equality, in SQL), and of
 * the page's company when `companyId` is named. Every fact below is read for those orders only.
 *
 * THE MONEY GRAIN. The counts are every reader's. Each amount (the nets, the lines not equal) is computed and sent ONLY for a reader
 * holding the price grain, and is money.price-marked in the contract besides (the serializer drops it for anyone else): Sales, the
 * designers and the floor read no amount.
 *
 * THE GROUPS (factory-domain sales/orders/customer-worth.ts, the base's nine words): a SHIPPED order is Delivered once every shipment
 * that left arrived and no leg waits at our warehouse — the facts the orders sheet reads for its life word (./sheet.ts), read here only
 * for the SHIPPED orders. Waiting for a yes and cancelled orders have no worth (left out in SQL).
 */

const NO_WORTH: readonly SalesOrderStatus[] = ['PENDING_APPROVAL', 'CANCELLED']
const CHUNK = 500

export interface CustomerWorthQuery {
  readonly companyId?: string | undefined
}

/** GET /sales/customers/:partyId/order-worth (see the file's head). */
export async function customerWorth(caller: CommandCaller, partyId: string, query: CustomerWorthQuery = {}) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!isUuid(partyId)) throw new NotFoundError('Customer not found.')
  const withPrice = heldGrains(actor).has('price')
  return caller.withClient(async (db) => {
    // ONE clause for "either right" (anyOf), as customer-waits.ts: Prisma drops an empty object inside OR.
    const reached = await db.party.findFirst({
      where: { AND: [{ id: partyId }, anyOf([scopeWhere(actor, ORDERS_VIEW, { party: 'id' }), scopeWhere(actor, PARTIES_VIEW, PARTY_SCOPE)]) as Prisma.PartyWhereInput] },
      select: { id: true },
    })
    if (!reached) throw new NotFoundError('Customer not found.')
    const where: Prisma.SalesOrderWhereInput = {
      AND: [whereOf(context, { partyId, ...(query.companyId ? { companyId: query.companyId } : {}) }, businessDate(serverClock.now()), await ownOrdersOf(db, context)), { partyId }, { status: { notIn: [...NO_WORTH] } }],
    }
    const orders = await db.salesOrder.findMany({ where, select: { id: true, status: true, currency: true, netAmount: true }, orderBy: [{ id: 'asc' }] })
    const facts = await shippedFactsOf(
      db,
      orders.filter((order) => order.status === 'SHIPPED').map((order) => order.id),
    )
    const counted: WorthOrder[] = []
    const countedIds: string[] = []
    for (const order of orders) {
      const group = worthGroupOf({ status: order.status, ...(facts.get(order.id) ?? {}) })
      if (!group) continue
      counted.push({ currency: order.currency, net: order.netAmount, group })
      countedIds.push(order.id)
    }
    const currencies = worthByCurrency(counted).map((entry) => ({
      currency: entry.currency,
      inWork: { orders: entry.inWork.orders, ...(withPrice ? { amount: asMoney('price', entry.inWork.net) } : {}) },
      delivered: { orders: entry.delivered.orders, ...(withPrice ? { amount: asMoney('price', entry.delivered.net) } : {}) },
    }))
    return {
      partyId,
      orders: counted.length,
      currencies,
      ...(withPrice ? { linesNotEqual: asMoney('price', await linesNotEqualOf(db, where, new Set(countedIds))) } : {}),
    }
  })
}

/** A SHIPPED order's shipments that left and arrived, and whether a leg waits at our warehouse (the sheet's facts), by order id. */
async function shippedFactsOf(db: Reader, ids: readonly string[]): Promise<Map<string, { shipments: { left: number; delivered: number }; atOurWarehouse: boolean }>> {
  const out = new Map<string, { shipments: { left: number; delivered: number }; atOurWarehouse: boolean }>()
  for (let start = 0; start < ids.length; start += CHUNK) {
    const chunk = ids.slice(start, start + CHUNK)
    for (const id of chunk) out.set(id, { shipments: { left: 0, delivered: 0 }, atOurWarehouse: false })
    for (const shipment of await db.shipment.findMany({ where: { salesOrderId: { in: chunk }, status: { in: [...LEFT] } }, select: { salesOrderId: true, status: true } })) {
      const entry = shipment.salesOrderId ? out.get(shipment.salesOrderId) : undefined
      if (!entry) continue
      entry.shipments.left += 1
      if (shipment.status === 'DELIVERED') entry.shipments.delivered += 1
    }
    for (const leg of await db.shipmentWarehouseLeg.findMany({ where: { shipment: { salesOrderId: { in: chunk } }, arrivedAt: { not: null }, forwardedAt: null }, select: { shipment: { select: { salesOrderId: true } } } })) {
      const entry = leg.shipment.salesOrderId ? out.get(leg.shipment.salesOrderId) : undefined
      if (entry) entry.atOurWarehouse = true
    }
  }
  return out
}

/**
 * The lines of the counted orders whose price is not equal to the customer's own (the price check's ONE rule, brand-prices/columns.ts
 * priceChecksOf; a difference accepted by hand is no longer "not equal"). Only the orders with a customer's price are checked.
 */
async function linesNotEqualOf(db: Reader, where: Prisma.SalesOrderWhereInput, counted: ReadonlySet<string>): Promise<number> {
  const priced = (await db.salesOrder.findMany({ where: { AND: [where, { brandPrices: { some: {} } }] }, select: { id: true }, orderBy: [{ id: 'asc' }] })).map((row) => row.id).filter((id) => counted.has(id))
  if (priced.length === 0) return 0
  let lines = 0
  for (const check of (await priceChecksOf(db, priced)).values()) if (check.priceMatch === 'NOT_EQUAL' && !check.accepted) lines += check.priceNotEqualLines
  return lines
}
