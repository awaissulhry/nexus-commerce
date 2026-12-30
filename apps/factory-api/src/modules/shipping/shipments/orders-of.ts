import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { joinProblems, joinShipmentOf, joinVerdict, type JoinOrder, type JoinProblem, type JoinShipment, type ShipmentStatus } from '@nexus/factory-domain/shipping/shipments'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { DocumentReference } from '@nexus/factory-domain/documents/model'
import { customerOrderRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { assertMay, mayOn, officeContextOf } from '../access'
import { liveDdts } from '../ddt/live'
import { readShipment, type ShipmentHeader } from '../store'
import { legOf } from '../warehouse-leg/store'
import { customerAddressOf } from '../warehouse-leg/way'

/**
 * B-OP-040 (order page N6, lines-derived; lead pick 2): a shipment's orders are the orders of its lines. Shipment.salesOrderId
 * stays its FIRST order (the header's, the one it was made for): it is always one of them, also before any line. Every reader
 * that needs "the orders of a shipment" asks this file (`ordersOfShipment`, `orderIdsOfShipments`, `orderRefsOfShipments`),
 * and every reader that goes from an order to its shipments asks `shipmentsOfOrderWhere` (the first order, or a line of it).
 *
 * The same set as the database's `factory_order_shipments` (B-OP-005, #1704): a shipment is on its first order even with no
 * line of it, and on every order of its lines. Floor rule (B-OP-005): the floor reads none of Shipment's origin /
 * externalDdtNumber / externalDdtDate / manualTrackingUrl, so every Shipment read here names its columns.
 *
 * The brand wall: a line's FK carries partyId ([tenantId, partyId, salesOrderLineId] → SalesOrderLine), so a shipment's orders
 * are only ever of its own customer, for every login. Never call it as the floor: the floor reads no sales order (R-8).
 *
 * Since B-OP-047 deleted MULTI_ORDER_OFF (factory-domain shipping/shipments), a shipment may carry a second order: every answer
 * here is then the first order alone, so moving a reader changes nothing visible.
 */

type Reader = FactoryClient | CommandTx

export interface ShipmentKey {
  readonly id: string
  readonly salesOrderId: string
}

/** An order as the shipping readers name it. */
export interface ShipmentOrderRef {
  readonly id: string
  readonly number: string
  readonly customerRef: string | null
  /** The customer's own running number (the portal and the tracking page name the order by it). */
  readonly customerSeq: number | null
  readonly status: string
  readonly language: string
}

/** Oldest first: an id holds the time it was made (a number may be random). */
const byAge = (a: { readonly id: string }, b: { readonly id: string }) => a.id.localeCompare(b.id)

/** The ids of each shipment's orders: its first order first, then the other orders of its lines, oldest first. */
export async function orderIdsOfShipments(db: Reader, shipments: readonly ShipmentKey[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(shipments.map((shipment) => [shipment.id, [shipment.salesOrderId]]))
  const ids = [...out.keys()].filter(isUuid)
  if (ids.length === 0) return out
  const rows = await db.$queryRaw<{ shipmentId: string; orderId: string; number: string }[]>`
    SELECT DISTINCT sl."shipmentId"::text AS "shipmentId", l."orderId"::text AS "orderId", o.number
      FROM "ShipmentLine" sl
      JOIN "SalesOrderLine" l ON l.id = sl."salesOrderLineId"
      JOIN "SalesOrder" o ON o.id = l."orderId"
     WHERE sl."shipmentId" = ANY(${ids}::uuid[])`
  const others = new Map<string, { id: string; number: string }[]>()
  for (const row of rows) {
    if (out.get(row.shipmentId)?.[0] === row.orderId) continue
    others.set(row.shipmentId, [...(others.get(row.shipmentId) ?? []), { id: row.orderId, number: row.number }])
  }
  for (const [shipmentId, orders] of others) out.set(shipmentId, [out.get(shipmentId)![0]!, ...orders.sort(byAge).map((order) => order.id)])
  return out
}

/** One shipment's orders: the first order first (B-OP-047: one or several). */
export async function ordersOfShipment(db: Reader, shipment: ShipmentKey): Promise<string[]> {
  return (await orderIdsOfShipments(db, [shipment])).get(shipment.id)!
}

/** Each shipment's orders with what the shipping readers print of them, the first order first. */
export async function orderRefsOfShipments(db: Reader, shipments: readonly ShipmentKey[]): Promise<Map<string, ShipmentOrderRef[]>> {
  const ids = await orderIdsOfShipments(db, shipments)
  const wanted = [...new Set([...ids.values()].flat())]
  const rows = wanted.length > 0 ? await db.salesOrder.findMany({ where: { id: { in: wanted } }, select: { id: true, number: true, customerRef: true, customerSeq: true, status: true, language: true } }) : []
  const byId = new Map(rows.map((row) => [row.id, row]))
  return new Map([...ids].map(([shipmentId, orderIds]) => [shipmentId, orderIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))]))
}

/** One shipment's orders with their numbers, the first order first. */
export async function orderRefsOfShipment(db: Reader, shipment: ShipmentKey): Promise<ShipmentOrderRef[]> {
  return (await orderRefsOfShipments(db, [shipment])).get(shipment.id) ?? []
}

/**
 * B-OP-042: the order words of a mail or a paper to the shipment's own customer: every order as the customer names it (its PO,
 * else its own number), null when it has no word for any; never the office's number. Never for a page that may be passed on
 * (the tracking link names its own order).
 */
export function orderWordsOf(orders: readonly Pick<ShipmentOrderRef, 'customerRef' | 'customerSeq'>[]): string | null {
  const refs = [...new Set(orders.flatMap((order) => customerOrderRefOf(order) ?? []))]
  return refs.length > 0 ? refs.join(', ') : null
}

/** B-OP-042: an order as the shipment's papers name it (DDT, customs, proforma). */
export interface PaperOrder {
  readonly id: string
  readonly orderDate: Date
  readonly customerRef: string | null
  readonly customerSeq: number | null
  readonly paymentTerms: string | null
}

/** B-OP-042: every order a shipment carries as its papers name them, the first first. */
export async function paperOrdersOf(db: Reader, shipment: ShipmentKey): Promise<PaperOrder[]> {
  const ids = await ordersOfShipment(db, shipment)
  const rows = await db.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, orderDate: true, customerRef: true, customerSeq: true, paymentTerms: true } })
  return ids.flatMap((id) => rows.filter((row) => row.id === id))
}

/** B-OP-042: one CUSTOMER_ORDER reference per order, as the customer names it, with its day; never the office's number. */
export function orderReferencesOf(orders: readonly PaperOrder[], dayOf: (value: Date) => BusinessDate): DocumentReference[] {
  return orders.flatMap((order): DocumentReference[] => {
    const ref = customerOrderRefOf(order)
    return ref ? [{ kind: 'CUSTOMER_ORDER', number: ref, date: dayOf(order.orderDate) }] : []
  })
}

/** B-OP-042: the payment terms the papers print: the first order's, and each other order's that differ (joined). */
export function paymentTermsOf(orders: readonly PaperOrder[]): string | null {
  if (orders.length <= 1) return orders[0]?.paymentTerms ?? null
  const terms = [...new Set(orders.flatMap((order) => (order.paymentTerms && order.paymentTerms.trim() !== '' ? [order.paymentTerms.trim()] : [])))]
  return terms.length > 0 ? terms.join('; ') : null
}

/** B-OP-042: where an order's lines go among a paper's lines: the first order's first (a large step per order). */
export const orderPlaceOf = (orders: readonly { readonly id: string }[], orderId: string | null | undefined): number => Math.max(0, orders.findIndex((order) => order.id === orderId)) * 1_000_000

/**
 * B-OP-043: the garments of these shipments' lines, by the order each line is of (only `orderIds` when given). A shared
 * shipment's pieces count on each order for its own lines, never the whole shipment on its first order.
 */
export async function piecesByOrderOf(db: Reader, shipmentIds: readonly string[], orderIds?: readonly string[]): Promise<Map<string, number>> {
  const ids = [...new Set(shipmentIds)].filter(isUuid)
  if (ids.length === 0 || (orderIds !== undefined && orderIds.length === 0)) return new Map()
  const rows = await db.$queryRaw<{ orderId: string; pieces: number }[]>`
    SELECT l."orderId"::text AS "orderId", COALESCE(SUM(sl.quantity), 0)::int AS pieces
      FROM "ShipmentLine" sl
      JOIN "SalesOrderLine" l ON l.id = sl."salesOrderLineId"
     WHERE sl."shipmentId" = ANY(${ids}::uuid[])
       AND (${orderIds === undefined}::boolean OR l."orderId" = ANY(${[...(orderIds ?? [])]}::uuid[]))
     GROUP BY l."orderId"`
  return new Map(rows.map((row) => [row.orderId, Number(row.pieces)]))
}

/** B-OP-045: the earliest promise date among the orders each shipment carries (absent: none of them has one). */
export async function earliestPromisesOf(db: Reader, shipments: readonly ShipmentKey[]): Promise<Map<string, Date>> {
  const ids = await orderIdsOfShipments(db, shipments)
  const wanted = [...new Set([...ids.values()].flat())]
  const rows = wanted.length > 0 ? await db.salesOrder.findMany({ where: { id: { in: wanted } }, select: { id: true, promiseDate: true } }) : []
  const promiseOf = new Map(rows.flatMap((row) => (row.promiseDate ? [[row.id, row.promiseDate] as const] : [])))
  const out = new Map<string, Date>()
  for (const [shipmentId, orderIds] of ids) {
    const dates = orderIds.flatMap((id) => (promiseOf.has(id) ? [promiseOf.get(id)!] : []))
    if (dates.length > 0) out.set(shipmentId, dates.reduce((earliest, date) => (date.getTime() < earliest.getTime() ? date : earliest)))
  }
  return out
}

/** The shipments that carry an order: made for it (its first order), or with a line of it. */
export const shipmentsOfOrderWhere = (salesOrderId: string): Prisma.ShipmentWhereInput => ({ OR: [{ salesOrderId }, { lines: { some: { salesOrderLine: { orderId: salesOrderId } } } }] })

/** The shipments that carry any of these orders. */
export const shipmentsOfOrdersWhere = (salesOrderIds: readonly string[]): Prisma.ShipmentWhereInput => ({ OR: [{ salesOrderId: { in: [...salesOrderIds] } }, { lines: { some: { salesOrderLine: { orderId: { in: [...salesOrderIds] } } } } }] })

// ---- the facts joinProblems reads -------------------------------------------------------------------------------------

const JOIN_ORDER_SELECT = { id: true, number: true, partyId: true, companyId: true, status: true, shipTo: true, currency: true, taxMode: true, incoterm: true, billTo: true } as const satisfies Prisma.SalesOrderSelect

export type JoinOrderRow = Prisma.SalesOrderGetPayload<{ select: typeof JOIN_ORDER_SELECT }>

export const joinOrderOf = (row: JoinOrderRow, siteIds?: readonly string[]): JoinOrder => ({ ...row, status: row.status as string, ...(siteIds ? { siteIds } : {}) })

/** The orders as joinProblems reads them (an id that is not an order is left out). */
export async function joinOrdersOf(db: Reader, salesOrderIds: readonly string[]): Promise<Map<string, JoinOrderRow>> {
  const ids = [...new Set(salesOrderIds)].filter(isUuid)
  if (ids.length === 0) return new Map()
  return new Map((await db.salesOrder.findMany({ where: { id: { in: ids } }, select: JOIN_ORDER_SELECT })).map((row) => [row.id, row]))
}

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

/** The words of joinProblems for each of these orders against the shipment (an order it does not find: none). */
export async function joinWordsOf(db: Reader, shipment: JoinShipment, salesOrderIds: readonly string[]): Promise<Map<string, JoinProblem[]>> {
  const orders = await joinOrdersOf(db, salesOrderIds)
  return new Map([...orders].map(([id, row]) => [id, joinProblems(shipment, joinOrderOf(row))]))
}

// ---- the event --------------------------------------------------------------------------------------------------------

/**
 * Inside a command that changed a shipment's lines: shipment.orders_changed when the orders it carries changed (before →
 * after), ADDED or REMOVED (a line of another order added, an order's last line removed). With one order per shipment it
 * never fires.
 * B-CW-040 (customer Work tab plan §4): the ADDED event names the orders that came on (`added`), the REMOVED one those that came
 * off (`removed`) — `salesOrderIds` alone (the orders after) cannot say who left. `atCreation`: the command also made the shipment
 * (its shipment.created tells every order it carries, so the office line of this change is not written twice).
 */
export function ordersChanged(tools: CommandTools, shipment: Pick<ShipmentHeader, 'id' | 'number' | 'companyId' | 'siteId' | 'partyId'>, before: readonly string[], after: readonly string[], options: { readonly atCreation?: boolean } = {}): void {
  const added = after.filter((id) => !before.includes(id))
  const removed = before.filter((id) => !after.includes(id))
  if (added.length === 0 && removed.length === 0) return
  const base = { shipmentId: shipment.id, number: shipment.number, salesOrderIds: [...after], partyId: shipment.partyId /* B-SA-004 */ }
  const where = { subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId }
  if (added.length > 0) tools.emit({ type: 'shipment.orders_changed', ...where, payload: { ...base, change: 'ADDED', added, ...(options.atCreation ? { atCreation: true } : {}) } })
  if (removed.length > 0) tools.emit({ type: 'shipment.orders_changed', ...where, payload: { ...base, change: 'REMOVED', removed } })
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

/**
 * The shipment's FIRST order as the customer names it, for a page that may be passed on (a link): it names one order and never says which
 * others travel with it. A mail to the customer names them all (`orderWordsOf`).
 */
export async function firstOrderRefOf(db: Reader, shipment: ShipmentKey): Promise<string | null> {
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { customerRef: true, customerSeq: true } })
  return order ? customerOrderRefOf(order) : null
}

/** The number of the delivery note that counts now, as the portal knows it (../ddt/live); null: none. */
export const liveNoteNumberOf = async (db: Reader, shipmentId: string): Promise<string | null> => (await liveDdts(db, [shipmentId])).get(shipmentId)?.number ?? null
