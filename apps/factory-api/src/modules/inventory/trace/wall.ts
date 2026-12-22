import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { can, reachesEveryParty, type Actor, type Permission, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import type { TraceEdgeView, TraceFacts, TraceGraph } from '@nexus/factory-domain/inventory/trace/graph'
import { nodeKey, TRACE_OTHER_CUSTOMERS, type TraceReach, type TraceSide } from '@nexus/factory-domain/inventory/trace/rules'
import { reachesWorkOrder } from '../../production/work-orders/scope'
import { seesEveryCustomer } from '../../quality/wall'
import type { StartRecord } from './load'

/**
 * FR-1c (fix round 2026-12-21, P2 hard review § 1a row 15; the brand wall, Owner rule 2026-11-16: "One brand must not be able
 * to see anything related to any other brand. But we, as the production unit, should be able to see it all. And manage it all
 * as well."): the trace's customer wall. The trace (find, graph, the dated report) read every customer's work orders and
 * shipments for anyone with inventory.stock.view on the company and site, and the Read-only template holds that permission and
 * can be limited to some customers (RoleAssignment.partyIds). Now a person limited to some customers gets only what they reach:
 *
 *   - a work order, and what is of it (its sizes, bundles, garment serials, subcontract orders): through B-PR-03's
 *     reachesWorkOrder (a work order of no customer: every-customer readers only);
 *   - a shipment, and its customer: through the shipment's party;
 *   - a lot of a customer's own material (Lot.ownerPartyId: sent to us for its orders), its hides and its receipt: through that
 *     party; our own lots, hides, receipts and suppliers stay as they were (the site rule only).
 *
 * What they do not reach is not sent at all: the graph is built from the facts they reach (so levels, gaps, counts and
 * "customers received" count only those), and where the full graph links a node they see to one they do not, ONE neutral node
 * (TRACE_OTHER_CUSTOMERS: no id, no code, no quantity on its edges) says a link exists. A record of a customer they reach at a
 * site their grants do not reach keeps the old site rule (counted, never shown: `restricted`). A person who reaches every
 * customer (the production unit, the stores) reads nothing more and gets the trace exactly as before.
 */

type Place = { readonly companyId: string; readonly siteId: string }

/** Whose a record is: customer work (`work`: a work order and what is of it; no customer = every customer only) or a record of one party (none = ours). */
export interface TraceOwner {
  readonly work: boolean
  readonly partyId: string | null
}

/**
 * How far the permission reaches a record: SEEN (its company, site and customer); SITE (a customer the person reaches elsewhere,
 * only its site out of reach: the site rule's — no details, never called another customer's); OTHER_CUSTOMER (another customer's:
 * not sent at all).
 */
export type WallReach = 'SEEN' | 'SITE' | 'OTHER_CUSTOMER'

export function wallReach(actor: Actor, permission: Permission, place: Place, owner: TraceOwner): WallReach {
  const at = { companyId: place.companyId, siteId: place.siteId }
  const reached = owner.work ? reachesWorkOrder(actor, permission, { ...at, partyId: owner.partyId }) : can(actor, permission, owner.partyId ? { ...at, partyId: owner.partyId } : at)
  if (reached) return 'SEEN'
  const company = { companyId: place.companyId }
  const customerReached = owner.partyId ? can(actor, permission, { ...company, partyId: owner.partyId }) : owner.work ? reachesEveryParty(actor, permission, company) : true
  return can(actor, permission, at) || !customerReached ? 'OTHER_CUSTOMER' : 'SITE'
}

/** True when the record is another customer's for this person (wallReach OTHER_CUSTOMER); a site-only miss stays the site rule's. */
export function walled(actor: Actor, permission: Permission, place: Place, owner: TraceOwner): boolean {
  return wallReach(actor, permission, place, owner) === 'OTHER_CUSTOMER'
}

/**
 * FR-1c, for the other inventory reads that name a work order (roll history, leather photos, protector recall, receipt blockers):
 * how far the reader reaches it. A person who reaches every customer: SEEN, always, as before (no site or company check added).
 */
export function workOrderReach(actor: Actor, permission: Permission, order: Place & { readonly partyId: string | null }): WallReach {
  return seesEveryCustomer(actor, permission) ? 'SEEN' : wallReach(actor, permission, order, { work: true, partyId: order.partyId })
}

/**
 * FR-1c: a lot of a customer's own material (Lot.ownerPartyId) that is another customer's for this reader (ours, or every-customer
 * readers: never). FR-1g: a reader who holds NO grant of `permission` (the floor without the view, the system caller) is walled from
 * every customer's own lot: ask it only behind the caller's own gate of that permission. A list of a work order's stock asks
 * otherCustomersLotIds() instead (the work order's customer, never the reader's grants).
 */
export function lotWalled(actor: Actor, permission: Permission, lot: Place & { readonly ownerPartyId: string | null }): boolean {
  return lot.ownerPartyId !== null && !seesEveryCustomer(actor, permission) && walled(actor, permission, lot, { work: false, partyId: lot.ownerPartyId })
}

/**
 * FR-1g (fix round 2026-12-21; the brand wall): of these lots, the ones lotWalled() keeps from this reader (a customer's own lot of
 * another customer) — for the reserve. One read; none for a reader who reaches every customer. As lotWalled(): a reader with no
 * grant of `permission` is walled from every customer's own lot (only behind the caller's own gate of that permission).
 */
export async function walledLotIds(db: FactoryClient | CommandTx, actor: Actor, permission: Permission, lotIds: readonly (string | null)[]): Promise<Set<string>> {
  const ids = [...new Set(lotIds.filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0 || seesEveryCustomer(actor, permission)) return new Set()
  const owned = await db.lot.findMany({ where: { id: { in: ids }, ownerPartyId: { not: null } }, select: { id: true, companyId: true, siteId: true, ownerPartyId: true } })
  return new Set(owned.filter((lot) => lotWalled(actor, permission, lot)).map((lot) => lot.id))
}

/**
 * FR-1g: of these lots, the ones that are another customer's own material for THIS work order — the database's own rule for a work
 * order's stock (Reservation_customer_owned, StockMove_customer_owned): a work order takes our own lots (no owner) and its own
 * customer's, never another customer's. It asks no reader's grant: whoever works on the work order already reaches its customer
 * (mayPick), and the floor and the system read it as the office does. FR-1j (review d): "its own customer" is the database's
 * factory_work_order_only_for_party — the one customer EVERY cell of the work order names (a SAMPLE of a customer's round, whose
 * cells name none, takes no customer's own lot; nor does a work order with no cells). One more read, only when a lot has an owner.
 */
export async function otherCustomersLotIds(db: FactoryClient | CommandTx, workOrder: { readonly id: string }, lotIds: readonly (string | null)[]): Promise<Set<string>> {
  const ids = [...new Set(lotIds.filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return new Set()
  const owned = await db.lot.findMany({ where: { id: { in: ids }, ownerPartyId: { not: null } }, select: { id: true, ownerPartyId: true } })
  if (owned.length === 0) return new Set()
  const customer = await cellCustomerOf(db, workOrder)
  return new Set(owned.filter((lot) => lot.ownerPartyId !== customer).map((lot) => lot.id))
}

/** FR-1j: the one customer every cell of the work order names (factory_work_order_only_for_party), or null (none, several, no cell). */
export async function cellCustomerOf(db: FactoryClient | CommandTx, workOrder: { readonly id: string }): Promise<string | null> {
  const cells = await db.workOrderSize.findMany({ where: { workOrderId: workOrder.id }, select: { partyId: true }, distinct: ['partyId'] })
  return cells.length === 1 ? (cells[0]!.partyId ?? null) : null
}

/** FR-1g: these balances of a site without another customer's own lots for this work order (otherCustomersLotIds), as read. */
export async function workOrderBalances<T extends { readonly lotId: string | null }>(db: FactoryClient | CommandTx, workOrder: { readonly id: string }, rows: readonly T[]): Promise<T[]> {
  const other = await otherCustomersLotIds(db, workOrder, rows.map((row) => row.lotId))
  return other.size === 0 ? [...rows] : rows.filter((row) => !row.lotId || !other.has(row.lotId))
}

/**
 * FR-1g (fix round 2026-12-21; the brand wall): lotWalled() as a list filter. With the owner as a nullable party column,
 * scopeWhere() keeps a lot only where one grant reaches its company, its site and its owner (can()'s rule): our own lots (no
 * owner) as before, a customer's own lot only for a person who reaches that customer there. For a person who reaches every
 * customer the filter is the same as before (no party clause), so they read nothing more.
 */
export const OWNED_LOT_SCOPE: ScopeColumns = { company: 'companyId', site: 'siteId', party: { field: 'ownerPartyId', nullable: true } }

/** Whose the start is (a record that is gone: customer work of no customer, so only every-customer readers pass). */
export async function ownerOfStart(client: FactoryClient, start: StartRecord): Promise<TraceOwner> {
  const work = (partyId: string | null | undefined): TraceOwner => ({ work: true, partyId: partyId ?? null })
  switch (start.kind) {
    case 'LOT': {
      const row = await client.lot.findUnique({ where: { id: start.id }, select: { ownerPartyId: true } })
      return row ? { work: false, partyId: row.ownerPartyId } : work(null)
    }
    case 'HIDE': {
      const row = await client.hide.findUnique({ where: { id: start.id }, select: { lot: { select: { ownerPartyId: true } } } })
      return row ? { work: false, partyId: row.lot.ownerPartyId } : work(null)
    }
    case 'WORK_ORDER':
      return work((await client.workOrder.findUnique({ where: { id: start.id }, select: { partyId: true } }))?.partyId)
    case 'BUNDLE':
      return work((await client.bundle.findUnique({ where: { id: start.id }, select: { workOrder: { select: { partyId: true } } } }))?.workOrder.partyId)
    case 'SERIAL':
      return work((await client.garmentSerial.findUnique({ where: { id: start.id }, select: { workOrderSize: { select: { workOrder: { select: { partyId: true } } } } } }))?.workOrderSize.workOrder.partyId)
    case 'SHIPMENT': {
      const row = await client.shipment.findUnique({ where: { id: start.id }, select: { partyId: true } })
      return row ? { work: false, partyId: row.partyId } : work(null)
    }
  }
}

/** The start's customer is another's for this person (its company and site are the caller's own check). Every-customer readers: never. */
export async function startWalled(client: FactoryClient, actor: Actor, permission: Permission, start: StartRecord): Promise<boolean> {
  if (seesEveryCustomer(actor, permission)) return false
  return walled(actor, permission, start, await ownerOfStart(client, start))
}

export interface TraceWall {
  /** The facts the person reaches: the graph they get is built from these. */
  readonly facts: TraceFacts
  /** The node keys of what they do not reach (another customer's): never sent. */
  readonly hidden: ReadonlySet<string>
}

/** The trace's facts less what this person does not reach (see the header); read for a person limited to some customers only. */
export async function wallFacts(client: FactoryClient, actor: Actor, permission: Permission, facts: TraceFacts): Promise<TraceWall> {
  const orderIds = facts.workOrders.map((row) => row.id)
  const lotIds = facts.lots.map((lot) => lot.id)
  const orderRows = orderIds.length ? await client.workOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, partyId: true } }) : []
  const lotRows = lotIds.length ? await client.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, ownerPartyId: true } }) : []
  const orderParty = new Map<string, string | null>(orderRows.map((row) => [row.id, row.partyId]))
  const lotOwner = new Map<string, string | null>(lotRows.map((row) => [row.id, row.ownerPartyId]))

  // Not read back (gone meanwhile): hidden, as customer work of no customer.
  const hiddenOrders = new Set(facts.workOrders.filter((row) => !orderParty.has(row.id) || walled(actor, permission, row, { work: true, partyId: orderParty.get(row.id) ?? null })).map((row) => row.id))
  const hiddenLots = new Set(
    facts.lots
      .filter((lot) => {
        if (!lotOwner.has(lot.id)) return true
        const owner = lotOwner.get(lot.id) ?? null
        return owner !== null && walled(actor, permission, lot, { work: false, partyId: owner })
      })
      .map((lot) => lot.id),
  )
  const hiddenShipments = new Set(facts.shipments.filter((shipment) => walled(actor, permission, shipment, { work: false, partyId: shipment.partyId })).map((shipment) => shipment.id))
  const hiddenHides = new Set(facts.hides.filter((hide) => hiddenLots.has(hide.lotId)).map((hide) => hide.id))
  const hiddenReceipts = new Set(
    facts.receipts
      .filter((receipt) => {
        const lots = facts.lots.filter((lot) => lot.receiptId === receipt.id)
        return lots.length > 0 && lots.every((lot) => hiddenLots.has(lot.id))
      })
      .map((receipt) => receipt.id),
  )
  // A customer node: hidden when every shipment of it in the trace is.
  const customers = [...new Set(facts.shipments.map((shipment) => shipment.partyId))]
  const hiddenCustomers = customers.filter((partyId) => facts.shipments.filter((shipment) => shipment.partyId === partyId).every((shipment) => hiddenShipments.has(shipment.id)))

  const ofHiddenOrder = (row: { readonly workOrderId: string | null }) => row.workOrderId !== null && hiddenOrders.has(row.workOrderId)
  const ofHiddenMaterial = (row: { readonly lotId: string | null; readonly hideId: string | null }) => (row.lotId !== null && hiddenLots.has(row.lotId)) || (row.hideId !== null && hiddenHides.has(row.hideId))
  const hiddenLines = new Set(facts.lines.filter((line) => hiddenOrders.has(line.workOrderId) || hiddenShipments.has(line.shipmentId)).map((line) => line.id))

  const hidden = new Set<string>([
    ...[...hiddenOrders].map((id) => nodeKey('WORK_ORDER', id)),
    ...facts.cells.filter(ofHiddenOrder).map((cell) => nodeKey('CELL', cell.id)),
    ...facts.bundles.filter(ofHiddenOrder).map((bundle) => nodeKey('BUNDLE', bundle.id)),
    ...facts.serials.filter(ofHiddenOrder).map((serial) => nodeKey('SERIAL', serial.id)),
    ...facts.subcontracts.filter(ofHiddenOrder).map((order) => nodeKey('SUBCONTRACT', order.id)),
    ...[...hiddenShipments].map((id) => nodeKey('SHIPMENT', id)),
    ...hiddenCustomers.map((id) => nodeKey('CUSTOMER', id)),
    ...[...hiddenLots].map((id) => nodeKey('LOT', id)),
    ...[...hiddenHides].map((id) => nodeKey('HIDE', id)),
    ...[...hiddenReceipts].map((id) => nodeKey('RECEIPT', id)),
  ])
  return {
    hidden,
    facts: {
      ...facts,
      lots: facts.lots.filter((lot) => !hiddenLots.has(lot.id)),
      hides: facts.hides.filter((hide) => !hiddenHides.has(hide.id)),
      receipts: facts.receipts.filter((receipt) => !hiddenReceipts.has(receipt.id)),
      issues: facts.issues.filter((move) => !ofHiddenOrder(move) && !ofHiddenMaterial(move)),
      workOrders: facts.workOrders.filter((row) => !hiddenOrders.has(row.id)),
      cells: facts.cells.filter((cell) => !ofHiddenOrder(cell)),
      cuts: facts.cuts.filter((cut) => !ofHiddenOrder(cut) && !ofHiddenMaterial(cut)),
      bundles: facts.bundles.filter((bundle) => !ofHiddenOrder(bundle)),
      // A garment of ours on a line of another customer's shipment: the line is not named.
      serials: facts.serials.filter((serial) => !ofHiddenOrder(serial)).map((serial) => (serial.shipmentLineId !== null && hiddenLines.has(serial.shipmentLineId) ? { ...serial, shipmentLineId: null } : serial)),
      lines: facts.lines.filter((line) => !hiddenLines.has(line.id)),
      shipments: facts.shipments.filter((shipment) => !hiddenShipments.has(shipment.id)),
      subcontracts: facts.subcontracts.filter((order) => !ofHiddenOrder(order)).map((order) => ({ ...order, kit: order.kit.filter((line) => !ofHiddenMaterial(line)) })),
    },
  }
}

/** The neutral node of an answer: how sure, on which sides, and its edges (no quantity: no number of another customer's). */
export interface OtherCustomers {
  readonly reach: TraceReach
  readonly sides: readonly TraceSide[]
  readonly edges: readonly TraceEdgeView[]
}

/**
 * Where the full graph links a node the person gets (`shown`) to one of another customer's (`hidden`): one edge to (or from) the
 * neutral node per node and link, `exact` when any such link is. Null: nothing of another customer's touches what they get.
 */
export function otherCustomersOf(full: TraceGraph, shown: TraceGraph, hidden: ReadonlySet<string>): OtherCustomers | null {
  const kept = new Set(shown.nodes.map((node) => node.key))
  const fullNodes = new Map(full.nodes.map((node) => [node.key, node]))
  const edges = new Map<string, TraceEdgeView>()
  const sides = new Set<TraceSide>()
  let reach: TraceReach = 'POSSIBLE'
  for (const edge of full.edges) {
    const fromHidden = hidden.has(edge.from)
    const toHidden = hidden.has(edge.to)
    if (fromHidden === toHidden) continue
    if (!kept.has(fromHidden ? edge.to : edge.from)) continue
    const other = fullNodes.get(fromHidden ? edge.from : edge.to)
    for (const side of other?.sides ?? []) if (side !== 'START') sides.add(side)
    if (other?.reach === 'EXACT') reach = 'EXACT'
    const from = fromHidden ? TRACE_OTHER_CUSTOMERS : edge.from
    const to = fromHidden ? edge.to : TRACE_OTHER_CUSTOMERS
    const key = `${from}|${to}|${edge.link}`
    edges.set(key, { from, to, link: edge.link, exact: (edges.get(key)?.exact ?? false) || edge.exact, quantity: null, uom: null })
  }
  if (edges.size === 0) return null
  return { reach, sides: [...sides].sort(), edges: [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.link.localeCompare(b.link)) }
}
