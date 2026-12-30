import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { expectedOfOrder, linesNotPlanned } from '../../sales/customer-materials/store'
import { officeContextOf } from '../ledger/access'
import { materialPlaces, placeKey, STORING_KINDS } from './places'

/**
 * What a customer still gives for its order, for the window "It came…" of its own material (inventory.receive over the order's plant and that
 * customer): each thing with how much is still to come and its usual place. The press itself is POST /inventory/receipts/customer.
 */
export async function customerWindow(caller: CommandCaller, query: { readonly orderId: string }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const order = isUuid(query.orderId) ? await client.salesOrder.findUnique({ where: { id: query.orderId }, select: { id: true, number: true, companyId: true, partyId: true, party: { select: { legalName: true, tradeName: true } }, lines: { select: { siteId: true } } } }) : null
    if (!order) throw new NotFoundError('Order not found.')
    const named = order.lines.find((line) => line.siteId !== null)?.siteId ?? null
    const plants = named ? [] : await client.site.findMany({ where: { companyId: order.companyId, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true }, orderBy: { code: 'asc' }, take: 1 })
    const siteId = named ?? plants[0]?.id ?? null
    const site = siteId ? await client.site.findUnique({ where: { id: siteId }, select: { id: true, code: true, name: true } }) : null
    if (!site || !can(actor, INVENTORY_RECEIVE, { companyId: order.companyId, siteId: site.id, partyId: order.partyId })) throw new NotFoundError('Order not found.')
    const kept = await client.customerMaterial.findMany({
      where: { orderId: order.id, saidAllAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { itemId: true, itemColourId: true, uom: true, expectedQuantity: true, receivedQuantity: true, item: { select: { id: true, code: true, name: true, kind: true, tracking: true } }, itemColour: { select: { id: true, name: true } } },
    })
    // A line added after the list of the customer's materials was made has no row yet: what it needs is asked all the same (the press plans it).
    const added = await linesNotPlanned(client, order.id)
    const needs = added.length === 0 ? [] : (await expectedOfOrder(client, order, added)).rows
    const items = new Map((await client.item.findMany({ where: { id: { in: needs.map((row) => row.itemId) } }, select: { id: true, code: true, name: true, kind: true, tracking: true } })).map((item) => [item.id, item]))
    const colours = new Map((await client.itemColour.findMany({ where: { id: { in: needs.flatMap((row) => (row.itemColourId ? [row.itemColourId] : [])) } }, select: { id: true, name: true } })).map((colour) => [colour.id, colour]))
    const rows = [
      ...kept.map((row) => ({ ...row, expected: new Dec(row.expectedQuantity.toString()), received: new Dec(row.receivedQuantity.toString()) })),
      ...needs.flatMap((row) => (items.has(row.itemId) ? [{ itemId: row.itemId, itemColourId: row.itemColourId, uom: row.uom as Uom, item: items.get(row.itemId)!, itemColour: (row.itemColourId && colours.get(row.itemColourId)) || null, expected: new Dec(row.expectedQuantity), received: new Dec(0) }] : [])),
    ]
    const here = new Set(rows.filter((row) => row.received.gt(0)).map(placeKey))
    // One line for each material and colour: the same material of two order lines comes in one box.
    const open = new Map<string, { row: (typeof rows)[number]; quantity: Decimal; came: boolean }>()
    for (const row of rows) {
      const left = row.expected.minus(row.received)
      if (!left.gt(0)) continue
      const key = `${placeKey(row)}|${row.uom}`
      const known = open.get(key)
      open.set(key, { row, quantity: known ? known.quantity.plus(left) : left, came: here.has(placeKey(row)) })
    }
    if (open.size === 0) throw new InvalidStateError(`Nothing is still to come from the customer for ${order.number}.`, `Per ${order.number} dal cliente non deve arrivare più nulla.`)
    const usual = await materialPlaces(client, site.id, [...open.values()].map(({ row }) => ({ itemId: row.itemId, itemColourId: row.itemColourId, itemKind: row.item.kind })))
    return {
      order: { id: order.id, number: order.number, companyId: order.companyId },
      customer: { id: order.partyId, name: order.party.tradeName ?? order.party.legalName },
      site,
      lines: [...open.values()].map(({ row, quantity, came }) => {
        const place = usual.get(placeKey(row))
        return { item: { id: row.item.id, code: row.item.code, name: row.item.name, tracking: row.item.tracking }, colour: row.itemColour, uom: row.uom, open: quantityText(quantity.toString()), came, place: place ? { id: place.id, code: place.code, name: place.name } : null }
      }),
      places: await client.location.findMany({ where: { siteId: site.id, status: 'ACTIVE', blockedAt: null, kind: { in: [...STORING_KINDS, 'RECEIVING'] } }, orderBy: { code: 'asc' }, take: 1000, select: { id: true, code: true, name: true } }),
    }
  })
}
