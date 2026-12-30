import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { joinProblems, joinShipmentOf, joinVerdict, type JoinShipment, type ShipmentStatus } from '@nexus/factory-domain/shipping/shipments'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { assertMay, mayOn, officeContextOf } from '../access'
import { readShipment } from '../store'
import { legOf } from '../warehouse-leg/store'
import { customerAddressOf } from '../warehouse-leg/way'
import { JOIN_ORDER_SELECT, joinOrderOf, joinOrdersOf, ordersOfShipment, shipmentsOfOrderWhere } from './orders-of'

/**
 * Which orders may join a shipment, and which shipments an order may join. Apart from ./orders-of, which nearly every reader asks for a shipment's orders:
 * where the goods go on to asks the packages and the customer's wishes, and the search or a mail that only names an order loads none of them.
 */

type Reader = FactoryClient | CommandTx

/**
 * The shipment an order would join, as joinProblems reads it: its first order, its site's company. owr-s2-21 (the Owner, 2026-11-30:
 * a customer hold stops only new orders): the customer's account hold no longer stops a join (owr-s3-12: its code CUSTOMER_HOLD is gone).
 */
export async function joinShipmentFacts(
  db: Reader,
  shipment: { /** One that is there: when it goes to our warehouse first, its orders are held against where the customer wants the goods, not against our warehouse. */ readonly id?: string; readonly number: string | null; readonly status: ShipmentStatus; readonly siteId: string; readonly salesOrderId: string; readonly shipTo?: unknown },
): Promise<JoinShipment | null> {
  const first = (await joinOrdersOf(db, [shipment.salesOrderId])).get(shipment.salesOrderId)
  if (!first) return null
  const site = await db.site.findUnique({ where: { id: shipment.siteId }, select: { companyId: true } })
  // Where they go on to: the order's address, or the person the customer named for it.
  const place = shipment.id !== undefined && (await legOf(db, shipment.id)) !== null ? await customerAddressOf(db, { id: shipment.id, salesOrderId: shipment.salesOrderId }) : shipment.shipTo
  return joinShipmentOf(joinOrderOf(first), { number: shipment.number, status: shipment.status, siteId: shipment.siteId, siteCompanyId: site?.companyId ?? '', ...(place === undefined ? {} : { shipTo: place }) })
}

// ---- GET /shipping/shipments/:shipmentId/orders/candidates ------------------------------------------------------------

/** Orders that are over (nothing more ships for them): never offered. */
const OVER = ['CANCELLED', 'CLOSED', 'SHIPPED', 'DELIVERED'] as const

const MAX_CANDIDATES = 50

/**
 * shipping.view: the shipment's customer's other open orders, each with its verdict `joinable {allowed, why}` (joinProblems,
 * B-OP-047: no hold of several orders any more). Only the shipment's own customer (by query and by the line FK), only orders the caller
 * may see; never another customer's order, also for a person who sees every customer.
 */
export async function shipmentOrderCandidates(caller: CommandCaller, shipmentId: string) {
  const context = officeContextOf(caller)
  // As shipments.ts officeShipment (not imported: it imports this file): out of the caller's scope, as an unknown id.
  const found = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, found)
  const shipment = found!
  return caller.withClient(async (client) => {
    const on = await ordersOfShipment(client, shipment)
    const facts = await joinShipmentFacts(client, shipment)
    const rows = await client.salesOrder.findMany({
      where: { partyId: shipment.partyId, status: { notIn: [...OVER] }, id: { notIn: on } },
      select: { ...JOIN_ORDER_SELECT, customerRef: true },
      orderBy: { id: 'asc' },
      take: MAX_CANDIDATES * 2,
    })
    const visible = rows.filter((row) => row.partyId === shipment.partyId && mayOn(context, SHIPPING_VIEW, { companyId: row.companyId, partyId: row.partyId })).slice(0, MAX_CANDIDATES)
    return {
      shipmentId: shipment.id,
      number: shipment.number,
      orders: visible.map((row) => ({
        salesOrderId: row.id,
        number: row.number,
        customerRef: row.customerRef,
        status: row.status as string,
        joinable: facts ? joinVerdict(joinProblems(facts, joinOrderOf(row))) : { allowed: false, code: 'CUSTOMER' as const, why: 'Sales order not found.' },
      })),
    }
  })
}

// ---- GET /shipping/shipments/joinable?salesOrderId= ---------------------------------------------------------------------

/**
 * shipping.view: the DRAFT shipments of the order's customer it is not on yet, each with its verdict `joinable {allowed,
 * why}`. An order the caller may not see (another customer's for a person limited to some) is answered as an unknown one.
 */
export async function joinableShipments(caller: CommandCaller, query: { readonly salesOrderId: string }) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const order = isUuid(query.salesOrderId) ? await client.salesOrder.findUnique({ where: { id: query.salesOrderId }, select: JOIN_ORDER_SELECT }) : null
    if (!order || !mayOn(context, SHIPPING_VIEW, { companyId: order.companyId, partyId: order.partyId })) throw new NotFoundError('Sales order not found.')
    const rows = await client.shipment.findMany({
      where: { partyId: order.partyId, status: 'DRAFT', NOT: shipmentsOfOrderWhere(order.id) },
      select: { id: true, number: true, status: true, companyId: true, siteId: true, partyId: true, salesOrderId: true, shipTo: true },
      orderBy: { id: 'asc' },
      take: MAX_CANDIDATES * 2,
    })
    const visible = rows.filter((row) => row.partyId === order.partyId && mayOn(context, SHIPPING_VIEW, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId })).slice(0, MAX_CANDIDATES)
    const shipments = []
    // One query after another: a scoped client's transaction has one connection.
    for (const row of visible) {
      const facts = await joinShipmentFacts(client, { id: row.id, number: row.number, status: row.status, siteId: row.siteId, salesOrderId: row.salesOrderId, shipTo: row.shipTo })
      shipments.push({ shipmentId: row.id, number: row.number, status: row.status, siteId: row.siteId, joinable: facts ? joinVerdict(joinProblems(facts, joinOrderOf(order))) : { allowed: false, code: 'CUSTOMER' as const, why: 'Shipment not found.' } })
    }
    return { salesOrderId: order.id, number: order.number, shipments }
  })
}
