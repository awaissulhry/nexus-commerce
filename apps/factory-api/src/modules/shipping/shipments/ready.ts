import { said } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid' // s2-lines-tabs
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { readyBySalesOrder } from '@nexus/factory-domain/shipping/shipments'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { mayOn, officeContextOf } from '../access'
import { cellCounts, mayShipUnreleased } from '../cells'
import { netReleased } from '@nexus/factory-domain/shipping/shipments'
import { SHIPPING_UNRELEASED_OVERRIDE } from '@nexus/factory-domain/shipping/overrides/permissions'
import { looseScope } from './backorder'
import { finishedInStockByCell } from './stock'
// B-W2b-386 (LOG-018, LOG-110): each cell's ship-by day, each order's site cut-off today and its risk.
import { earliestDay, riskOf, type QueueRisk } from '@nexus/factory-domain/shipping/queue/risk'
import { serverClock } from '../../../core/time'
import { sitesToday } from '../../../core/today'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { shipByLookup } from '../queue/promise'
import { pieceKey } from '@nexus/factory-domain/shipping-packages/rules'
import { promisedPieces } from '../packages/pieces'
import { cutOffToday, siteDaysOf } from '../queue/site-day'
// B-OP-070 (order page N6, "ship together"): the same customer's other orders, each with its verdict against the asked one.
import { joinProblems, joinShipmentOf, joinVerdict, type JoinVerdict } from '@nexus/factory-domain/shipping/shipments'
import { joinOrderOf, joinOrdersOf, type JoinOrderRow } from './orders-of'
import type { FactoryClient } from '@nexus/factory-db'
// N33: the page's filter bar.
import { READY_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { dayPasses, type DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, choiceOf } from '../../../platform/list-filters/where'
import { twinNamesOf } from '../twin-names'
import { openDeliveryOfOrder } from '../../brand-book/orders'

/**
 * What is ready to ship (SCR-066; LOG-001, LOG-002, GAP-002): per sales order, each work order cell that quality
 * released and that shipments do not hold yet, i.e. its releases less their reversals less its lines on shipments
 * that are not CANCELLED. Only open orders (not CANCELLED, not CLOSED) and open lines (owr-gh-s2-ready-closed: not closed short).
 * Office only: a cell reaches the caller when its grants reach its company, site and party.
 *
 * B-W2a-48 (W1's gap: the list was read whole, in memory): a page of orders at a time, chosen in SQL (the orders with a
 * cell that can still ship, by number; `cursor` = the last order of the page before), then each order's cells read and
 * checked with can() as before. Each cell also says how many of its garments its work order has in finished goods
 * (`inStock`): those leave from stock when the shipment leaves (shipments/stock.ts).
 */

export interface ReadyQuery {
  readonly siteId?: string | undefined
  readonly salesOrderId?: string | undefined
  readonly partyId?: string | undefined
  readonly cursor?: string | undefined
  readonly limit?: number | undefined
  /** B-W2b-386: minutes before the cut-off from which garments due today and on no shipment are at risk. */
  readonly warnMinutes?: number | undefined
  /** B-OP-070: '1' with salesOrderId: the same customer's other open orders too, each with shipsWith. */
  readonly together?: '1' | '0' | undefined
  /** owr-b-68 (BLOCKS D22, D45): '1' — also a BATCH style's garments not released yet, for a person with the right. */
  readonly unreleased?: '1' | '0' | undefined
  /** N33: the page's filter bar. */
  readonly f?: string | undefined
}

/** N33: what the bar asks of the orders in SQL (null: not asked). */
interface ReadyBar {
  readonly customers: readonly string[] | null
  readonly orders: readonly string[] | null
  readonly sites: readonly string[] | null
}

export const READY_PAGE = 100

/** The name and the town of an order's delivery address (SalesOrder.shipTo, as it was accepted); null: it says neither. */
function placeOfOrder(shipTo: unknown): { name: string | null; city: string | null } | null {
  const wordOf = (key: 'name' | 'city'): string | null => {
    const value = typeof shipTo === 'object' && shipTo !== null ? (shipTo as Record<string, unknown>)[key] : null
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
  }
  const [name, city] = [wordOf('name'), wordOf('city')]
  return name === null && city === null ? null : { name, city }
}

/**
 * N33: the filter bar first. The customer, the order and the site go into the page's own SQL; the day promised is worked out from the
 * cells, so pages are read until this one is full (or the orders end): a filter never leaves a short page while more orders match. An
 * order on no shipment yet has no carrier: a carrier in the bar finds none here.
 */
export async function readyToShip(caller: CommandCaller, query: ReadyQuery) {
  const asks = asksOf(actorOf(officeContextOf(caller)), READY_FILTERS, query.f)
  if (asks.has('carrier')) return { orders: [], nextCursor: null }
  const bar: ReadyBar = { customers: choiceOf(asks, 'customer') ?? null, orders: choiceOf(asks, 'order') ?? null, sites: choiceOf(asks, 'site') ?? null }
  const due = asks.get('shipBy') as DayAsk | undefined
  if (!due) return readyPage(caller, query, bar)
  const clock = await caller.withClient((client) => sitesToday(client, serverClock.now()))
  const limit = query.limit ?? READY_PAGE
  const orders: Awaited<ReturnType<typeof readyPage>>['orders'] = []
  let cursor = query.cursor
  for (;;) {
    const page = await readyPage(caller, { ...query, cursor }, bar)
    orders.push(...page.orders.filter((order) => dayPasses(due, order.shipBy?.day ?? null, clock.of(order.shipBy?.siteId))))
    if (orders.length > limit) return { orders: orders.slice(0, limit), nextCursor: orders[limit - 1]!.salesOrderId }
    if (!page.nextCursor) return { orders, nextCursor: null }
    cursor = page.nextCursor
  }
}

async function readyPage(caller: CommandCaller, query: ReadyQuery, bar: ReadyBar) {
  const context = officeContextOf(caller)
  const scope = looseScope(actorOf(context), SHIPPING_VIEW)
  const limit = query.limit ?? READY_PAGE
  if (!scope) return { orders: [], nextCursor: null }
  // owr-b-68 (BLOCKS D22, D45): asked, and the caller holds shipping.unreleased.override somewhere (each cell checked below).
  const withUnreleased = query.unreleased === '1' && looseScope(actorOf(context), SHIPPING_UNRELEASED_OVERRIDE) !== null
  return caller.withClient(async (client) => {
    // B-OP-070: "ship together" — the asked order's customer (only when the caller may see the order): the page is that
    // customer's orders, never another customer's (by query; the line FK carries the party too).
    const asked = query.together === '1' && query.salesOrderId && isUuid(query.salesOrderId) ? (await joinOrdersOf(client, [query.salesOrderId])).get(query.salesOrderId) : undefined
    const together = asked && mayOn(context, SHIPPING_VIEW, { companyId: asked.companyId, partyId: asked.partyId }) ? asked : null
    const orderFilter = together ? null : (query.salesOrderId ?? null)
    const partyFilter = together ? together.partyId : (query.partyId ?? null)
    if (together && query.partyId && query.partyId !== together.partyId) return { orders: [], nextCursor: null }
    const cursor = query.cursor && isUuid(query.cursor) ? query.cursor : null
    // The page of open orders with a cell (repair work orders aside) that can still ship, in the caller's scope (loosely:
    // each cell is checked with can() below).
    const page = await client.$queryRaw<{ id: string; number: string }[]>`
      SELECT o.id, o.number
        FROM "SalesOrder" o
       WHERE o.status::text NOT IN ('CANCELLED', 'CLOSED')
         AND (${orderFilter}::uuid IS NULL OR o.id = ${orderFilter}::uuid)
         AND (${partyFilter}::uuid IS NULL OR o."partyId" = ${partyFilter}::uuid)
         AND (${bar.orders === null}::boolean OR o.id = ANY(${[...(bar.orders ?? [])]}::uuid[]))
         AND (${bar.customers === null}::boolean OR o."partyId" = ANY(${[...(bar.customers ?? [])]}::uuid[]))
         AND (${cursor}::uuid IS NULL OR o.id > ${cursor}::uuid)
         AND EXISTS (
           SELECT 1
             FROM "WorkOrderSize" c
             JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId"
             JOIN "WorkOrder" w ON w.id = c."workOrderId"
            WHERE l."orderId" = o.id
              AND w.kind::text <> 'REPAIR'
              -- owr-gh-s2-ready-closed (glitch hunt F5): a line closed short ships nothing more (orderCapChecks' stop): its cells are not ready
              AND l."closedShortQuantity" IS NULL
              AND (${query.siteId ?? null}::uuid IS NULL OR c."siteId" = ${query.siteId ?? null}::uuid)
              AND (${bar.sites === null}::boolean OR c."siteId" = ANY(${[...(bar.sites ?? [])]}::uuid[]))
              AND (${scope.companies === null}::boolean OR w."companyId" = ANY(${scope.companies ?? []}::uuid[]))
              AND (${scope.sites === null}::boolean OR c."siteId" = ANY(${scope.sites ?? []}::uuid[]))
              AND (${scope.parties === null}::boolean OR c."partyId" = ANY(${scope.parties ?? []}::uuid[]))
              AND (
                COALESCE((SELECT SUM(q.quantity) FROM "QualityRelease" q WHERE q."workOrderSizeId" = c.id), 0)
                - COALESCE((SELECT SUM(r.quantity) FROM "QualityReleaseReversal" r WHERE r."workOrderSizeId" = c.id), 0)
                - COALESCE((SELECT SUM(sl.quantity) FROM "ShipmentLine" sl JOIN "Shipment" s ON s.id = sl."shipmentId" WHERE sl."workOrderSizeId" = c.id AND s.status::text <> 'CANCELLED' AND NOT (s.status::text = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL)), 0) > 0
                -- owr-b-68 (BLOCKS D22, D45): a BATCH style's cell with garments not released yet and on no shipment
                OR (${withUnreleased}::boolean
                    AND (SELECT st."garmentTracking"::text FROM "Style" st WHERE st.id = w."styleId") = 'BATCH'
                    AND c.quantity - GREATEST(
                          COALESCE((SELECT SUM(q.quantity) FROM "QualityRelease" q WHERE q."workOrderSizeId" = c.id), 0)
                          - COALESCE((SELECT SUM(r.quantity) FROM "QualityReleaseReversal" r WHERE r."workOrderSizeId" = c.id), 0),
                          COALESCE((SELECT SUM(sl.quantity) FROM "ShipmentLine" sl JOIN "Shipment" s ON s.id = sl."shipmentId" WHERE sl."workOrderSizeId" = c.id AND s.status::text <> 'CANCELLED' AND NOT (s.status::text = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL)), 0)) > 0)
              ))
       ORDER BY o.id
       LIMIT ${limit + 1}`
    const orderIds = page.slice(0, limit).map((row) => row.id)
    const nextCursor = page.length > limit ? orderIds[orderIds.length - 1]! : null
    if (orderIds.length === 0) return { orders: [], nextCursor }
    // owb-ss-lm1a (look match, ship.js officeShip "2 of 2 pieces ready"): every garment each order asks for (its goods lines; a fee is no garment).
    const orderedOf = new Map(
      (await client.salesOrderLine.groupBy({ by: ['orderId'], where: { takenOut: false, orderId: { in: orderIds }, kind: { not: 'FEE' } }, _sum: { quantity: true } })).map((row) => [row.orderId, row._sum.quantity ?? 0]),
    )
    // One query after another: a scoped client's transaction has one connection.
    const cells = await client.workOrderSize.findMany({
      // B-W2a-12: a repaired garment goes back with its repair's DDT (B-W2a-17), never on a shipment of the order.
      // owr-gh-s2-ready-closed (glitch hunt F5): nor a line closed short — "Ship the whole order" and One shipment send every listed cell,
      // and a closed line's cell is a stop that cannot be passed (backorder.ts orderCapChecks).
      where: { salesOrderLine: { orderId: { in: orderIds }, closedShortQuantity: null }, workOrder: { kind: { not: 'REPAIR' } }, AND: [query.siteId ? { siteId: query.siteId } : {}, bar.sites ? { siteId: { in: [...bar.sites] } } : {}] },
      select: {
        id: true,
        siteId: true,
        partyId: true,
        size: true,
        quantity: true,
        colourwayId: true,
        salesOrderLineId: true,
        colourway: { select: { code: true, name: true } },
        workOrder: { select: { id: true, number: true, batchNumber: true, companyId: true, styleId: true, style: { select: { code: true, name: true, garmentTracking: true } } } },
        salesOrderLine: { select: { seq: true, shipTo: true /* s2-lines-tabs (D8) */, order: { select: { id: true, number: true, customerRef: true, status: true, shipTo: true, companyId: true, partyId: true, party: { select: { code: true, legalName: true, tradeName: true } } } } } },
      },
    })
    // B-W2b-275: the cells of these orders' lines, as the query asks (a SAMPLE cell may name no line and never ships here).
    const ofLines = cells.flatMap((cell) =>
      cell.salesOrderLine && cell.salesOrderLineId !== null && cell.partyId !== null ? [{ ...cell, salesOrderLineId: cell.salesOrderLineId, partyId: cell.partyId, salesOrderLine: cell.salesOrderLine }] : [],
    )
    const visible = ofLines
      .filter((cell) => mayOn(context, SHIPPING_VIEW, { companyId: cell.workOrder.companyId, siteId: cell.siteId, partyId: cell.partyId }))
      .sort(
        (a, b) =>
          a.salesOrderLine.order.id.localeCompare(b.salesOrderLine.order.id) ||
          a.salesOrderLine.seq - b.salesOrderLine.seq ||
          a.workOrder.id.localeCompare(b.workOrder.id) ||
          a.colourway.code.localeCompare(b.colourway.code) ||
          a.size.localeCompare(b.size, undefined, { numeric: true }),
      )
    const counts = await cellCounts(client, visible.map((cell) => cell.id))
    const inStock = await finishedInStockByCell(
      client,
      visible.map((cell) => ({ cellId: cell.id, workOrderId: cell.workOrder.id, styleId: cell.workOrder.styleId, colourwayId: cell.colourwayId, size: cell.size })),
    )
    // owr-b-68 (BLOCKS D22, D45): a BATCH cell's garments not released yet and on no shipment — only for the right over the cell.
    const beforeRelease = new Map(
      visible.map((cell) => {
        const count = counts.get(cell.id)!
        const may = withUnreleased && cell.workOrder.style.garmentTracking === 'BATCH' && mayShipUnreleased(context, { companyId: cell.workOrder.companyId, siteId: cell.siteId, partyId: cell.partyId })
        return [cell.id, may ? Math.max(0, cell.quantity - Math.max(netReleased(count), count.onShipments)) : 0]
      }),
    )
    const groups = readyBySalesOrder(
      visible.map((cell) => ({ ...cell, workOrderSizeId: cell.id, salesOrderId: cell.salesOrderLine.order.id, ...counts.get(cell.id)! })),
      (cell) => (beforeRelease.get(cell.id) ?? 0) > 0,
    )
    // B-W2b-386: the ship-by day of each cell (the current promise of its line and size) and, per order, its earliest one
    // against the cut-off today of that cell's site (its default carrier's, else the site's): released garments due and on
    // no shipment yet are not packed by the cut-off.
    const now = serverClock.now()
    const shipBy = await shipByLookup(client, visible.map((cell) => ({ salesOrderLineId: cell.salesOrderLineId, size: cell.size })))
    const days = await siteDaysOf(client, [...new Set(visible.map((cell) => cell.siteId))], now)
    const dueOf = (cells: readonly { readonly salesOrderLineId: string; readonly size: string; readonly siteId: string }[]) => {
      const day = earliestDay(cells.map((cell) => shipBy(cell.salesOrderLineId, cell.size)))
      const site = day === null ? null : days.get(cells.find((cell) => shipBy(cell.salesOrderLineId, cell.size) === day)!.siteId)
      if (day === null || !site) return { shipBy: null, risk: 'NO_DATE' as QueueRisk }
      const cutOff = cutOffToday(site, site.defaultCarrierCode ?? 'none', now)
      const risk = riskOf({ shipBy: day, today: site.today, now, status: null, held: false, siteOpen: site.open, cutOffAt: cutOff?.at ?? null, dayEnd: site.dayEnd, warnMinutes: query.warnMinutes })
      return { shipBy: { day, siteId: site.siteId, cutOff: cutOff ? { time: cutOff.time, at: toUtcIso(cutOff.at), source: cutOff.source, minutesLeft: cutOff.minutesLeft, passed: cutOff.passed } : null }, risk }
    }
    // B-OP-070: each other order's verdict against the asked one (its site: the one asked, else that of its first ready garment).
    const shipsWithOf = together ? await shipsWithReader(client, together, groups, query.siteId) : () => null
    // The asked order first, then the customer's others by number.
    // What customers asked for as a package is said on the row: it goes there first.
    const places = [...new Map(visible.map((cell) => [`${cell.workOrder.companyId}|${cell.partyId}`, { companyId: cell.workOrder.companyId, partyId: cell.partyId }])).values()].flatMap(({ companyId, partyId }) => (partyId ? [{ companyId, partyId }] : []))
    const promised = places.length > 0 ? await promisedPieces(client, places) : new Map<string, never>()
    const twins = await twinNamesOf(client, groups.map((group) => group.cells[0]!.salesOrderLine.order.partyId))
    // The place is said only beside a line that goes somewhere else: only those orders are asked.
    const direct = new Set<string>()
    for (const group of groups) {
      const { order } = group.cells[0]!.salesOrderLine
      if (group.cells.some((cell) => cell.salesOrderLine.shipTo !== null) && (await openDeliveryOfOrder(client, order.id))) direct.add(order.id)
    }
    const ordered = together ? [...groups.filter((group) => group.salesOrderId === together.id), ...groups.filter((group) => group.salesOrderId !== together.id)] : groups
    return {
      orders: ordered.map((group) => {
        const order = group.cells[0]!.salesOrderLine.order
        return {
          ...dueOf(group.cells),
          shipsWith: shipsWithOf(group.salesOrderId, group.cells.map((cell) => cell.siteId)),
          salesOrderId: order.id,
          number: order.number,
          customerRef: order.customerRef,
          status: order.status,
          companyId: order.companyId,
          partyId: order.partyId,
          party: { ...order.party, tradeName: twins.get(order.partyId) ?? order.party.tradeName },
          ordered: orderedOf.get(order.id) ?? 0,
          // "Deliver directly" goes to the customer's own customer, and not to the order's address: then nothing is said of the place.
          goesTo: direct.has(order.id) ? null : placeOfOrder(order.shipTo),
          cells: group.cells.map((cell) => ({
            workOrderSizeId: cell.id,
            workOrderId: cell.workOrder.id,
            workOrderNumber: cell.workOrder.number,
            batchNumber: cell.workOrder.batchNumber,
            siteId: cell.siteId,
            salesOrderLineId: cell.salesOrderLineId,
            lineSeq: cell.salesOrderLine.seq,
            lineShipTo: (cell.salesOrderLine.shipTo ?? null) as LineShipTo | null, // s2-lines-tabs (D8): read with shipping.view: who ships reads where to (N22)
            styleCode: cell.workOrder.style.code,
            styleName: cell.workOrder.style.name,
            colourwayCode: cell.colourway.code,
            colourwayName: cell.colourway.name,
            size: cell.size,
            pieces: cell.quantity,
            released: cell.released,
            reversed: cell.reversed,
            onShipments: cell.onShipments,
            shippable: cell.shippable,
            inStock: Math.min(inStock.get(cell.id) ?? 0, cell.shippable),
            beforeRelease: beforeRelease.get(cell.id) ?? 0,
            serialTracked: cell.workOrder.style.garmentTracking === 'SERIAL',
            // B-W2b-386: the current promise of the cell's line and size.
            shipBy: shipBy(cell.salesOrderLineId, cell.size),
            promised: (promised.get(pieceKey(cell)) ?? []).map((entry) => ({ packageId: entry.packageId, seq: entry.seq, quantity: entry.quantity })),
          })),
        }
      }),
      nextCursor,
    }
  })
}

/**
 * B-OP-070 (order page N6, "ship together"): may another order of the customer ship with the asked one — joinProblems
 * against a new shipment of the asked order from its site (the one asked, else that of its first ready garment): another
 * delivery address, another site, another currency (B-OP-047: the hold of several orders is gone; owr-s2-21: the customer's account
 * hold no longer stops a ship-together either — a customer hold stops only new orders).
 */
async function shipsWithReader(
  client: FactoryClient,
  asked: JoinOrderRow,
  groups: readonly { readonly salesOrderId: string; readonly cells: readonly { readonly siteId: string }[] }[],
  siteId: string | undefined,
): Promise<(salesOrderId: string, siteIds: readonly string[]) => JoinVerdict | null> {
  const own = groups.find((group) => group.salesOrderId === asked.id)
  const from = siteId ?? own?.cells[0]?.siteId ?? null
  const site = from ? await client.site.findUnique({ where: { id: from }, select: { companyId: true } }) : null
  const shipment = joinShipmentOf(joinOrderOf(asked), { number: null, status: 'DRAFT', siteId: from ?? '', siteCompanyId: site?.companyId ?? asked.companyId })
  const others = await joinOrdersOf(client, groups.map((group) => group.salesOrderId).filter((id) => id !== asked.id))
  // Goods that go straight to somebody the customer named travel with no other order.
  const straight = new Set<string>()
  for (const id of others.size === 0 ? [] : [asked.id, ...others.keys()]) if (await openDeliveryOfOrder(client, id)) straight.add(id)
  return (salesOrderId, siteIds) => {
    if (salesOrderId === asked.id) return null
    const row = others.get(salesOrderId)
    if (!row) return { allowed: false, code: 'CUSTOMER', why: 'Sales order not found.' }
    if (straight.has(salesOrderId) || straight.has(asked.id)) return { allowed: false, code: 'SHIP_TO', why: said(`${row.number} and ${asked.number} do not go to the same person.`, `${row.number} e ${asked.number} non vanno alla stessa persona.`) }
    return joinVerdict(joinProblems(shipment, joinOrderOf(row, from ? [...new Set(siteIds)] : undefined)))
  }
}
