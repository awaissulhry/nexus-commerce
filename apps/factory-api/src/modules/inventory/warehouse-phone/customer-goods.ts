import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { asTenantSystem } from '../../production/bundles/codes'
import { lockOrder, receiveFromCustomerInCommand } from '../receipts/customer'
import type { Reader } from '../receipts/store'
import { receiverOf } from '../receiving/read'
import { queueLotLabels } from '../receiving/tags'
import { deliveryRefused, keyFor } from './delivery'
import { withUndoLeft } from './undo-left'

/**
 * WHAT A CUSTOMER GIVES FOR ITS OWN ORDER (its zips, its labels), taken in on the warehouse's phone (inventory.receive at the device's own
 * site). It is the office's list "Material from customers" and the office's receipt (../receipts/customer): lots of the customer's own, never
 * valued, never used for another order. The floor reads neither the customers' materials nor the parties, so the system reads and writes them
 * and the record names the worker. NO ANSWER HERE NAMES THE CUSTOMER: the order's number is what the paper in the box says too.
 *
 *   what          what is still to come of an order that is made at this plant (or at no plant yet). It comes in as a lot
 *                 of the customer's own, also a thing we keep without lots; leather kept hide by hide, or a thing kept piece by piece, cannot (as in ../receipts/customer), so it is named (`forOffice`),
 *                 and the phone tells the office that it came
 *   where         at the door, with its label, until its two scans put it away
 *   two at once   the order's row first, then what is open is read again: whoever comes second reads that it changed
 *   the way back  ./delivery takeDeliveryBack, by who took it in
 */

export const CUSTOMER_ORDERS_MOST = 20
const OPEN_ORDERS = ['CONFIRMED', 'IN_PRODUCTION'] as const

interface Goods {
  readonly orderId: string
  readonly number: string
  readonly companyId: string
  readonly partyId: string
  readonly version: number
  readonly lines: { readonly id: string; readonly itemId: string; readonly itemColourId: string | null; readonly name: string; readonly colour: string | null; readonly uom: string; readonly expected: Decimal; readonly open: Decimal; readonly byLot: boolean }[]
}

/** The orders of this plant whose customer still gives something, the oldest first; `orderId`: only that one. */
async function goodsOf(db: Reader, site: { readonly id: string; readonly companyId: string }, orderId?: string): Promise<Goods[]> {
  const rows = await db.customerMaterial.findMany({
    where: {
      companyId: site.companyId,
      orderLine: { is: { OR: [{ siteId: site.id }, { siteId: null }] } },
      // One order by its id is read whole, also when nothing of it is waited for any more: a press sent again still finds its answer.
      ...(orderId ? { orderId } : { saidAllAt: null, order: { is: { status: { in: [...OPEN_ORDERS] } } }, receivedQuantity: { lt: db.customerMaterial.fields.expectedQuantity } }),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { orderId: true, partyId: true, companyId: true, version: true, saidAllAt: true, itemId: true, itemColourId: true, uom: true, expectedQuantity: true, receivedQuantity: true, item: { select: { name: true, tracking: true } }, itemColour: { select: { name: true } }, order: { select: { number: true, status: true } } },
  })
  const orders = new Map<string, Goods>()
  for (const row of rows) {
    const ended = row.saidAllAt !== null || !(OPEN_ORDERS as readonly string[]).includes(row.order.status)
    const open = ended ? new Dec(0) : Dec.max(0, new Dec(row.expectedQuantity.toString()).minus(new Dec(row.receivedQuantity.toString())))
    const before = orders.get(row.orderId) ?? { orderId: row.orderId, number: row.order.number, companyId: row.companyId, partyId: row.partyId, version: 0, lines: [] }
    const id = `${row.itemId}|${row.itemColourId ?? ''}|${row.uom}`
    const same = before.lines.find((line) => line.id === id)
    // The same thing for two lines of the order is one thing in the box.
    const line = { id, itemId: row.itemId, itemColourId: row.itemColourId, name: row.item.name, colour: row.itemColour?.name ?? null, uom: row.uom as string, expected: new Dec(row.expectedQuantity.toString()).plus(same?.expected ?? 0), open: open.plus(same?.open ?? 0), byLot: row.item.tracking === 'LOT' || row.item.tracking === 'NONE' }
    orders.set(row.orderId, { ...before, version: before.version + row.version, lines: same ? before.lines.map((entry) => (entry === same ? line : entry)) : [...before.lines, line] })
  }
  return [...orders.values()].map((order) => ({ ...order, lines: order.lines.filter((line) => line.open.gt(0)) })).filter((order) => orderId !== undefined || order.lines.length > 0)
}

const siteOf = async (caller: CommandCaller, context: FloorContext) => {
  const site = await caller.withClient((db) => db.site.findUnique({ where: { id: context.siteId }, select: { id: true, companyId: true } }))
  if (!site) throw new NotFoundError('Site not found.')
  return site
}
const reaches = (context: FloorContext, order: Pick<Goods, 'companyId' | 'partyId'>): boolean => can(actorOf(context), INVENTORY_RECEIVE, { companyId: order.companyId, siteId: context.siteId, partyId: order.partyId })

/** The rows of the list: what a customer gives, by the order's number. */
export async function customerGoodsRows(caller: CommandCaller, context: FloorContext) {
  const site = await siteOf(caller, context)
  const orders = (await asTenantSystem(caller, context).withClient((db) => goodsOf(db, site))).filter((order) => reaches(context, order))
  return {
    customers: orders.slice(0, CUSTOMER_ORDERS_MOST).map((order) => ({ id: order.orderId, number: order.number, things: order.lines.length, first: [order.lines[0]!.name, order.lines[0]!.colour].filter(Boolean).join(' ') })),
    customersMore: Math.max(0, orders.length - CUSTOMER_ORDERS_MOST),
  }
}

async function oneOrder(caller: CommandCaller, context: FloorContext, orderId: string) {
  const site = await siteOf(caller, context)
  const [order] = isUuid(orderId) ? await asTenantSystem(caller, context).withClient((db) => goodsOf(db, site, orderId)) : []
  if (!order || !reaches(context, order)) throw new NotFoundError('Nothing of a customer is waited for with this order.')
  return { site, order }
}

/** GET /inventory/warehouse-phone/customer-goods/:orderId */
export async function customerGoodsAtDoor(caller: CommandCaller, orderId: string) {
  const { order } = await oneOrder(caller, receiverOf(caller), orderId)
  return {
    order: { id: order.orderId, number: order.number, version: order.version },
    closed: order.lines.length === 0,
    forOffice: order.lines.filter((line) => !line.byLot).map((line) => [line.name, line.colour].filter(Boolean).join(' ')),
    lines: order.lines.filter((line) => line.byLot).map((line) => ({ id: line.id, name: line.name, colour: line.colour, uom: line.uom, ordered: quantityText(line.expected), open: quantityText(line.open) })),
  }
}

export interface CustomerGoodsBody {
  readonly version: number
  readonly lines: readonly { readonly id: string; readonly came: string }[]
}

/** POST /inventory/warehouse-phone/customer-goods/:orderId */
export async function takeCustomerGoodsIn(caller: CommandCaller & { readonly log?: { warn(details: object, message: string): void } }, orderId: string, body: CustomerGoodsBody, idempotencyKey: string | undefined) {
  const context = receiverOf(caller)
  const { site, order: seen } = await oneOrder(caller, context, orderId)
  const system = asTenantSystem(caller, context)
  const { result } = await command(system, { name: 'inventory.takeCustomerGoodsIn', idempotencyKey: idempotencyKey === undefined ? undefined : keyFor('customer-goods', idempotencyKey), input: { orderId, ...body } }, async (tools) => {
    await lockOrder(tools, seen.orderId)
    const [order] = await goodsOf(tools.tx, site, seen.orderId)
    if (!order || order.version !== body.version) throw deliveryRefused('CHANGED', 'Somebody took it in already, or the office changed it: read it again.')
    // One thing named twice is one thing: the numbers are added up before they are weighed.
    const asked = new Map<string, Decimal>()
    for (const entry of body.lines) asked.set(entry.id, (asked.get(entry.id) ?? new Dec(0)).plus(new Dec(entry.came)))
    const came = [...asked].flatMap(([id, quantity]) => {
      const line = order.lines.find((row) => row.id === id && row.byLot)
      if (!line) throw deliveryRefused('CHANGED', 'This is not waited for any more: read it again.')
      if (quantity.gt(line.open)) throw deliveryRefused('MORE', 'More came than was agreed: take in what was agreed, and tell the office of the rest.')
      return quantity.gt(0) ? [{ line, quantity }] : []
    })
    if (came.length === 0) throw deliveryRefused('NOT_THERE', 'Nothing came: say how many of at least one thing.')
    const dock = await tools.tx.location.findFirst({ where: { siteId: site.id, kind: 'RECEIVING', status: 'ACTIVE', blockedAt: null }, orderBy: { code: 'asc' }, select: { id: true, code: true } })
    if (!dock) throw new InvalidStateError('This site has no place for what comes in: the office makes one.')
    const taken = await receiveFromCustomerInCommand(tools, {
      site,
      party: { id: order.partyId },
      order: { id: order.orderId, number: order.number, companyId: order.companyId, partyId: order.partyId },
      body: { siteId: site.id, partyId: order.partyId, orderId: order.orderId, locationId: dock.id, lines: came.map(({ line, quantity }) => ({ itemId: line.itemId, itemColourId: line.itemColourId, quantity: quantityText(quantity), uom: line.uom as never })) },
      receivedAt: null,
      by: { id: context.actorId, from: 'FLOOR' },
      key: idempotencyKey,
    })
    tools.audit({ action: 'inventory.takeCustomerGoodsIn', recordType: 'GoodsReceipt', recordId: taken.receiptId, companyId: site.companyId, siteId: site.id, after: { number: taken.number, orderId: order.orderId, workerId: context.actorId, deviceId: context.deviceId } })
    const codes = new Map((await tools.tx.lot.findMany({ where: { id: { in: taken.lotIds } }, select: { id: true, code: true } })).map((lot) => [lot.id, lot.code]))
    const nameOf = (line: Goods['lines'][number]) => [line.name, line.colour].filter(Boolean).join(' ')
    return {
      receiptId: taken.receiptId,
      number: taken.number,
      things: came.length,
      atDoor: came.length,
      toMark: came.map(({ line }, index) => ({ name: nameOf(line), code: codes.get(taken.lotIds[index]!)!, place: dock.code as string | null })),
      missing: order.lines.flatMap((line) => {
        const here = came.find((entry) => entry.line === line)?.quantity ?? new Dec(0)
        return line.open.gt(here) && body.lines.some((entry) => entry.id === line.id) ? [{ name: nameOf(line), quantity: quantityText(line.open.minus(here)), uom: line.uom }] : []
      }),
      undoUntil: toUtcIso(new Date(tools.now.getTime() + OWN_UNDO_MINUTES * 60_000)),
    }
  })
  const printed = await queueLotLabels(caller, context, result.receiptId, (error, code) => caller.log?.warn({ err: error, lot: code }, 'warehouse phone: a lot label was refused')).catch((error: unknown) => {
    caller.log?.warn({ err: error, receiptId: result.receiptId }, 'warehouse phone: the lot labels were not printed')
    return new Set<string>()
  })
  return { ...withUndoLeft(result), waiting: null, onHold: [], placed: [], faultsWritten: true, labels: printed.size > 0 ? printed.size : null, toMark: result.toMark.filter((lot) => !printed.has(lot.code)) }
}
