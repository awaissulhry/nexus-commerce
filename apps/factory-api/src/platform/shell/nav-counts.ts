import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { can, holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { PRODUCTION_STRUCTURES_MANAGE, PRODUCTION_STRUCTURES_RULES } from '@nexus/factory-domain/production/structures/permissions'
import { ruleDead } from '@nexus/factory-domain/production/structures/rules'
import { SALES_INQUIRIES_VIEW } from '@nexus/factory-domain/sales/inquiries/permissions'
import { SHEET_LIFE_KEEPS } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { noTeamYetAt } from '../../modules/production/order-teams/no-team'
import { companyOf, neverUsedOf, readsAt, rulesOfCompany } from '../../modules/production/structures/facts'
import { waitingCount } from '../../modules/sales/incoming/incoming'
import { seenOrdersWhere, seenRequestsWhere } from '../../modules/sales/orders/access'
import { ownOrdersOf } from '../../modules/sales/orders/on-the-order'
import { looseScope } from '../../modules/shipping/shipments/backorder'
import { heldBackOf } from '../../modules/shipping/shipments/held-back'
import { officePricesNotEqualCount } from './prices-not-equal'

/**
 * owr-b-4 (order workflow, the rest; R2 § 3 C2, coverage O1; prototype ui.js `pageCount`): GET /shell/nav-counts — the office menu's
 * numbers in ONE light read. Each key is sent ONLY to a reader who holds that page's own right, and is counted under the same walls
 * as the page's own list shows BY DEFAULT (so the badge never says more than the page). A key that cannot be known is left out — the
 * shell then shows no badge, never a guessed 0. No price, no name, no id: numbers only. Office only (the manifest): no partner, floor
 * or link session ever calls it, so the brand wall is the office's grants (a person limited to some customers counts only theirs).
 *
 *   orders           Sales › Orders (orders.view, or orders.view.own: the Factory designer) — the sheet's default filter "all"
 *                    (GET /sales/orders/sheet, factory-domain SHEET_LIFE_KEEPS.all: the Sent requests + every order not
 *                    withdrawn; no drafts), through the order wall (#2209, access.ts seenOrdersWhere / seenRequestsWhere: the
 *                    designer counts only the orders she is on, on-the-order.ts).
 *   incoming         Sales › Incoming (sales.inquiries.view) — all that waits there: the requests, sent orders and changes to answer (the
 *                    list's TO_ANSWER) and, for a reader of the orders, the orders that wait for the office's yes: the page draws both
 *                    (a card for each sent order, a line for the rest). The Sales rail's number too (R2 C1).
 *   teams            Production › Teams (workorders.view) — the teams board's "No team yet" column (GET /production/teams/board:
 *                    Confirmed or In production, no team yet, made at the site (its lines, else its work orders: order-teams/no-team.ts), the reader's reach over company, site and
 *                    customer). `siteId` = the shell's site (the board the page draws); none = every site the reader reaches of the
 *                    screen's company, an order once. A site the reader does not reach: no key.
 *   orderStructures  Production › Order structures (production.structures.manage or .rules) — its rules marked "Never used" (GET
 *                    /production/structure-rules `neverUsed`: open and never reached, of the rules the reader is shown) of the
 *                    screen's company; no company named and several reached: no key (the page asks for one company too).
 *   readyToShip      Shipping › Ready to ship (shipping.view) — the orders with garments released and on no shipment (GET
 *                    /shipping/ready: open orders, never a repair, each garment cell checked against the reader's reach).
 *   ourWarehouses    Shipping › Our warehouses (shipping.view) — the shipments "At our warehouse" (GET /shipping/our-warehouses:
 *                    arrived at an active warehouse site of a company the reader reaches, not sent on, under the reader's scope).
 *   pricesNotEqual   Finance › Prices by customer (pricelists.view AND money.price) — the red "not equal" lines: S4's ONE count
 *                    (owr-s4-2 `notEqualCount`), reached through the stub ./prices-not-equal.ts `officePricesNotEqualCount`;
 *                    undefined until S4 fills it (no key).
 * The Baskets board keeps its own count read (GET /production/baskets/board/count, owb-fl-lm9: only on a Production page).
 */

export interface NavCounts {
  orders?: number
  incoming?: number
  teams?: number
  orderStructures?: number
  readyToShip?: number
  ourWarehouses?: number
  pricesNotEqual?: number
}

/** What the read asks of other sessions' code: S4's count (the route passes the stub; a test passes its own to check the gate). */
export interface NavCountsReaders {
  readonly pricesNotEqual: (caller: CommandCaller) => Promise<number | undefined>
}
const READERS: NavCountsReaders = { pricesNotEqual: officePricesNotEqualCount }

/** GET /shell/nav-counts (see the file's head). */
export async function shellNavCounts(caller: CommandCaller, query: { siteId?: string | undefined }, readers: NavCountsReaders = READERS): Promise<NavCounts> {
  const session = caller.factoryContext
  if (!session || session.audience !== 'office') throw new ForbiddenError()
  const context: OfficeContext = session
  const actor = actorOf(context)
  const counts: NavCounts = {}
  // Incoming's own count (its own client): the page's right first, as its route asks.
  if (holds(actor, SALES_INQUIRIES_VIEW)) {
    const { count } = await waitingCount(caller)
    if (count !== null) counts.incoming = count
  }
  await caller.withClient(async (client) => {
    // One query after another: a scoped client's transaction has one connection.
    if (holds(actor, ORDERS_VIEW) || holds(actor, ORDERS_VIEW_OWN)) counts.orders = await ordersCount(client, context)
    if (counts.incoming !== undefined && holds(actor, ORDERS_VIEW)) counts.incoming += await waitsForYesCount(client, context)
    if (holds(actor, WORKORDERS_VIEW)) {
      const teams = await noTeamCount(client, context, query.siteId)
      if (teams !== null) counts.teams = teams
    }
    if (holds(actor, PRODUCTION_STRUCTURES_MANAGE) || holds(actor, PRODUCTION_STRUCTURES_RULES)) {
      const neverUsed = await neverUsedCount(client, context)
      if (neverUsed !== null) counts.orderStructures = neverUsed
    }
    if (holds(actor, SHIPPING_VIEW)) {
      counts.readyToShip = await readyToShipCount(client, context)
      counts.ourWarehouses = await atOurWarehouseCount(client, context)
    }
  })
  if (holds(actor, PRICE_LISTS_VIEW) && holds(actor, 'money.price')) {
    const notEqual = await readers.pricesNotEqual(caller)
    if (typeof notEqual === 'number' && Number.isInteger(notEqual) && notEqual >= 0) counts.pricesNotEqual = notEqual
  }
  return counts
}

/** Sales › Orders: the sheet's "all" — Sent requests + the orders not withdrawn — the reader sees (the order wall). */
async function ordersCount(client: FactoryClient, context: OfficeContext): Promise<number> {
  const keeps = SHEET_LIFE_KEEPS.all
  const own = await ownOrdersOf(client, context)
  // "all" splits nothing (split null): every order of its statuses is a row.
  const orders = keeps.orders.length > 0 ? await client.salesOrder.count({ where: { AND: [seenOrdersWhere(context, own), { status: { in: [...keeps.orders] } }] } }) : 0
  const requests = keeps.requests.length > 0 ? await client.portalOrderRequest.count({ where: { AND: [seenRequestsWhere(context, own), { status: { in: [...keeps.requests] } }] } }) : 0
  return orders + requests
}

/** Sales › Incoming: the orders the sheet's "incoming" keeps, which wait for the office's yes (its requests are counted with the list's). */
async function waitsForYesCount(client: FactoryClient, context: OfficeContext): Promise<number> {
  const own = await ownOrdersOf(client, context)
  return client.salesOrder.count({ where: { AND: [seenOrdersWhere(context, own), { status: { in: [...SHEET_LIFE_KEEPS.incoming.orders] } }] } })
}

/** Production › Teams: the board's "No team yet" of the shell's site, or of every site the reader reaches (null: not this site's). */
async function noTeamCount(client: FactoryClient, context: OfficeContext, siteId: string | undefined): Promise<number | null> {
  const actor = actorOf(context)
  const candidates = siteId
    ? await client.site.findMany({ where: { id: siteId }, select: { id: true, companyId: true, kind: true, status: true } })
    : await client.site.findMany({ where: { status: 'ACTIVE', ...(context.companyId ? { companyId: context.companyId } : {}) }, select: { id: true, companyId: true, kind: true, status: true } })
  const sites = candidates.filter((site) => can(actor, WORKORDERS_VIEW, { companyId: site.companyId, siteId: site.id }))
  if (sites.length === 0) return siteId ? null : 0
  // The board's reach, per site: its company, the site and the order's customer (a customer-limited role counts its own); an order once.
  const counted = new Set<string>()
  for (const site of sites) {
    const waiting = await client.salesOrder.findMany({ where: noTeamYetAt(site), select: { id: true, companyId: true, partyId: true } })
    for (const order of waiting) if (can(actor, WORKORDERS_VIEW, { companyId: order.companyId, siteId: site.id, partyId: order.partyId })) counted.add(order.id)
  }
  return counted.size
}

/** Production › Order structures: the screen's company's rules marked "Never used" that the reader is shown (null: no one company). */
async function neverUsedCount(client: FactoryClient, context: OfficeContext): Promise<number | null> {
  let companyId: string
  try {
    companyId = await companyOf(client, context, [PRODUCTION_STRUCTURES_RULES, PRODUCTION_STRUCTURES_MANAGE], null)
  } catch (error) {
    // "Open this from the page of one company": the page asks for one company; no number without one.
    if (error instanceof ValidationError) return null
    throw error
  }
  if (!readsAt(context, { companyId })) return null
  const rules = await rulesOfCompany(client, companyId)
  // "Never used" reads the WHOLE list (a hidden rule above still takes the orders), the count only the rules the reader is shown.
  const dead = ruleDead(rules)
  const shown = rules.filter((rule) => rule.partyId === null || readsAt(context, { companyId, partyId: rule.partyId }))
  return neverUsedOf(shown.map((rule) => ({ dead: !rule.closed && dead.has(rule.id), closed: rule.closed })))
}

/** Shipping › Ready to ship: the open orders with a garment cell released and on no shipment, each cell within the reader's reach. */
async function readyToShipCount(client: FactoryClient, context: OfficeContext): Promise<number> {
  const scope = looseScope(actorOf(context), SHIPPING_VIEW)
  if (!scope) return 0
  // The page's own rule (modules/shipping/shipments/ready.ts): releases less their reversals less the garments on shipments that
  // are not CANCELLED (nor RETURNED and received back) less those that came back and wait for Quality > 0; a repair never ships here, nor a line that was closed short; a cell names its line
  // and its customer.
  const found = await client.$queryRaw<{ cellId: string; free: number; cameBack: boolean; orderId: string; companyId: string; siteId: string; partyId: string }[]>`
    SELECT * FROM (SELECT c.id AS "cellId",
           (COALESCE((SELECT SUM(q.quantity) FROM "QualityRelease" q WHERE q."workOrderSizeId" = c.id), 0)
         - COALESCE((SELECT SUM(r.quantity) FROM "QualityReleaseReversal" r WHERE r."workOrderSizeId" = c.id), 0)
         - COALESCE((SELECT SUM(sl.quantity) FROM "ShipmentLine" sl JOIN "Shipment" s ON s.id = sl."shipmentId" WHERE sl."workOrderSizeId" = c.id AND s.status::text <> 'CANCELLED' AND NOT (s.status::text = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL)), 0))::int AS free,
           (EXISTS (SELECT 1 FROM "ShipmentLine" sl JOIN "Shipment" s ON s.id = sl."shipmentId" WHERE sl."workOrderSizeId" = c.id AND s.status::text = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL)
            OR EXISTS (SELECT 1 FROM "GarmentSerial" g JOIN "ReturnLine" rl ON rl."garmentSerial" = g.serial WHERE g."workOrderSizeId" = c.id AND rl.disposition::text = 'OURS')) AS "cameBack",
           o.id AS "orderId", w."companyId" AS "companyId", c."siteId" AS "siteId", c."partyId" AS "partyId"
      FROM "SalesOrder" o
      JOIN "SalesOrderLine" l ON l."orderId" = o.id
      JOIN "WorkOrderSize" c ON c."salesOrderLineId" = l.id
      JOIN "WorkOrder" w ON w.id = c."workOrderId"
     WHERE o.status::text NOT IN ('CANCELLED', 'CLOSED')
       AND w.kind::text <> 'REPAIR'
       AND NOT l."takenOut"
       AND l."closedShortQuantity" IS NULL
       AND c."partyId" IS NOT NULL
       AND (${scope.companies === null}::boolean OR w."companyId" = ANY(${scope.companies ?? []}::uuid[]))
       AND (${scope.sites === null}::boolean OR c."siteId" = ANY(${scope.sites ?? []}::uuid[]))
       AND (${scope.parties === null}::boolean OR c."partyId" = ANY(${scope.parties ?? []}::uuid[]))) cell
     WHERE free > 0`
  const held = await heldBackOf(client, found.flatMap((cell) => (cell.cameBack ? [cell.cellId] : [])))
  const cells = found.filter((cell) => cell.free > (held.get(cell.cellId)?.garments ?? 0))
  // The loose SQL scope unites the grants: each cell is checked again with can(), as the page checks it.
  const actor = actorOf(context)
  return new Set(cells.filter((cell) => can(actor, SHIPPING_VIEW, { companyId: cell.companyId, siteId: cell.siteId, partyId: cell.partyId })).map((cell) => cell.orderId)).size
}

/** Shipping › Our warehouses: the shipments at our warehouse (arrived, not sent on) the reader may see. */
async function atOurWarehouseCount(client: FactoryClient, context: OfficeContext): Promise<number> {
  const actor = actorOf(context)
  const sites = (await client.site.findMany({ where: { kind: 'WAREHOUSE', status: 'ACTIVE' }, select: { id: true, companyId: true } })).filter((site) => can(actor, SHIPPING_VIEW, { companyId: site.companyId }))
  if (sites.length === 0) return 0
  return client.shipmentWarehouseLeg.count({
    where: {
      warehouseSiteId: { in: sites.map((site) => site.id) },
      arrivedAt: { not: null },
      forwardedAt: null,
      shipment: { AND: [scopeWhere(actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput, { status: 'SHIPPED' }] },
    },
  })
}
