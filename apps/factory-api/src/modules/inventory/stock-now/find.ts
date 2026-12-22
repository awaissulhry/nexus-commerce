import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { basketFacts } from '../../production/baskets/board-store'
import { basketNameOfCode, codeSearchOf } from '../../production/baskets/name'
import { workOrderWhere } from '../../production/work-orders/scope'
import { searchShipments } from '../../shipping/queue/search'
import { officeContextOf } from '../ledger/access'
import { PARTY_SELECT, partyName } from '../stock/read-kit'
import { lyingAt } from './lying'

/**
 * "WHERE IS IT?" beyond the shelves: the search of the page Stock also finds one hide by its tag, a suit in its basket (where it is worked on
 * now) and a box that is packed or on its way. Each part only with its own right and only the customers the reader reaches: a basket with
 * workorders.view (its place, never who works on it), a box with shipping.view. What a person may not see is not said to be there.
 */

const EACH = 6

export type Beyond =
  | { readonly kind: 'HIDE'; readonly id: string; readonly code: string; readonly name: string; readonly quantity: string; readonly uom: Uom; readonly place: { readonly code: string; readonly name: string } | null }
  | { readonly kind: 'BASKET'; readonly id: string; readonly name: string; readonly what: string; readonly size: string; readonly orderId: string | null; readonly orderNumber: string | null; readonly customer: string | null; readonly where: { readonly it: string; readonly en: string } | null; readonly ready: boolean; readonly since: string | null }
  | { readonly kind: 'BOX'; readonly id: string; readonly number: string; readonly customer: string; readonly orderNumber: string; readonly boxes: number; readonly status: string; readonly left: string | null; readonly carrier: string | null }

export async function findBeyond(caller: CommandCaller, ask: { readonly term: string; readonly siteId?: string | undefined }): Promise<Beyond[]> {
  const out = await caller.withClient((client) => hidesAndBaskets(caller, client, ask))
  // The search of the shipments takes a connection of its own: never while this one is held.
  if (holds(actorOf(officeContextOf(caller)), SHIPPING_VIEW)) {
    const { shipments } = await searchShipments(caller, { q: ask.term, siteId: ask.siteId, companyId: officeContextOf(caller).companyId, limit: EACH })
    for (const row of shipments) out.push({ kind: 'BOX', id: row.id, number: row.number, customer: row.partyName, orderNumber: row.salesOrderNumber, boxes: row.parcels, status: row.status, left: row.shippedAt, carrier: row.carrierName })
  }
  return out
}

async function hidesAndBaskets(caller: CommandCaller, client: FactoryClient, ask: { readonly term: string; readonly siteId?: string | undefined }): Promise<Beyond[]> {
  const actor = actorOf(officeContextOf(caller))
  const has = (value: string) => ({ contains: value, mode: 'insensitive' as const })
  // One plant, else every plant of the company the screen works in.
  const { companyId } = officeContextOf(caller)
  const site = ask.siteId ? { siteId: ask.siteId } : {}
  const own = !ask.siteId && companyId ? { is: { companyId } } : undefined
  const out: Beyond[] = []

  const hides = await client.hide.findMany({ where: { AND: [{ lot: { is: scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.LotWhereInput } }, site, own ? { lot: own } : {}, { code: has(ask.term) }, { state: { notIn: ['CONSUMED', 'SCRAPPED', 'RETURNED'] } }] }, orderBy: { code: 'asc' }, take: EACH, select: { id: true, code: true, siteId: true, lot: { select: { item: { select: { name: true, baseUom: true } } } } } })
  for (const siteId of new Set(hides.map((hide) => hide.siteId))) {
    const lying = await lyingAt(client, siteId, { hideId: { in: hides.filter((hide) => hide.siteId === siteId).map((hide) => hide.id) } })
    for (const hide of hides.filter((row) => row.siteId === siteId)) {
      const part = lying.find((row) => row.balance.hideId === hide.id)
      if (part) out.push({ kind: 'HIDE', id: hide.id, code: hide.code, name: hide.lot.item.name, quantity: quantityText(part.balance.onHand), uom: hide.lot.item.baseUom as Uom, place: { code: part.place.code, name: part.place.name } })
    }
  }

  if (holds(actor, WORKORDERS_VIEW)) {
    const order = { salesOrderLine: { is: { order: { is: { OR: [{ number: has(ask.term) }, { customerRef: has(ask.term) }] } } } } }
    const { facts } = await basketFacts(
      client,
      { AND: [{ workOrder: { is: workOrderWhere(actor, WORKORDERS_VIEW) } }, site, own ? { workOrder: own } : {}, { OR: [{ code: has(codeSearchOf(ask.term)) }, { workOrder: { is: { number: has(ask.term) } } }, { workOrderSize: { is: order } }] }] },
      serverClock.now(),
    )
    const shown = facts.slice(0, EACH)
    const parties = new Map((await client.party.findMany({ where: { id: { in: shown.flatMap((fact) => (fact.partyId ? [fact.partyId] : [])) } }, select: PARTY_SELECT })).map((row) => [row.id, partyName(row)?.name ?? '']))
    const orders = new Map((await client.salesOrder.findMany({ where: { id: { in: shown.flatMap((fact) => (fact.salesOrderId ? [fact.salesOrderId] : [])) } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
    for (const fact of shown) {
      out.push({
        kind: 'BASKET',
        id: fact.bundleId,
        name: basketNameOfCode(fact.code),
        what: fact.label ?? '',
        size: fact.size,
        orderId: fact.salesOrderId,
        orderNumber: fact.salesOrderId ? (orders.get(fact.salesOrderId) ?? null) : null,
        customer: fact.partyId ? (parties.get(fact.partyId) ?? null) : null,
        where: fact.department ? { it: fact.department.nameI18n['it'] ?? fact.department.name, en: fact.department.nameI18n['en'] ?? fact.department.name } : null,
        ready: fact.ready,
        since: fact.since ? toUtcIso(fact.since) : null,
      })
    }
  }
  return out
}
