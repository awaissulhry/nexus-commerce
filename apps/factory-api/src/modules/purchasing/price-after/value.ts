import { markMoney } from '@nexus/factory-domain/money/marked'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { priceIsKnown, worthPerBaseOf } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { command, type CommandCaller } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { valueMove } from '../../inventory/ledger/valuation'
import { lotsSentOn } from '../../inventory/ledger/waits'
import type { Reader } from '../store'

/**
 * Goods get the value they waited for. When the price of what came is known at last (the order was written afterwards, or its lines have their price
 * now), or somebody writes the usual cost of a material that had none, the worker values every move of them that has no value yet, the oldest first
 * and what came in before what went out: so what left meanwhile leaves at the cost its lot came in with. A move that has a value keeps it. The
 * costs of the work orders that waited for these values follow by themselves (costing/actual's catch-up).
 *
 * Nothing takes the usual cost while the price of its delivery is not known (inventory/ledger/waits): the price that comes is the value it gets.
 *
 * A material without lots knows no lot's cost: with its first price it takes that price as its usual cost, when it had none. Then
 * inventory.receipt_priced says so, once per delivery (the price variance of a company that takes it at the delivery).
 */

/** The moves of these lots, of these deliveries' lines and of these materials without lots that have no value: ins first, then by time, and what left a plant before it came to the other. */
async function waitingMoves(db: Reader, of: { readonly companyId: string; readonly lotIds: readonly string[]; readonly receiptLineIds: readonly string[]; readonly itemIds: readonly string[] }): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT m.id FROM "StockMove" m
     WHERE (m."lotId" = ANY(${[...of.lotIds]}::uuid[]) OR m."receiptLineId" = ANY(${[...of.receiptLineIds]}::uuid[])
            OR (m."companyId" = ${of.companyId}::uuid AND m."lotId" IS NULL AND m."itemId" = ANY(${[...of.itemIds]}::uuid[])))
       AND NOT EXISTS (SELECT 1 FROM "StockValuation" v WHERE v."tenantId" = m."tenantId" AND v."moveId" = m.id)
     ORDER BY (m.reason <> 'RECEIPT'), m."occurredAt", (m."toLocationId" IS NOT NULL), m.id`
  return rows.map((row) => row.id)
}

/** Values what came on this order and what became of it; answers how many moves have a value now. */
export async function valueGoodsOf(system: CommandCaller, purchaseOrderId: string, causationId: string, /** The price is new: the delivery says so, also when its goods had a value by then. */ priced: boolean): Promise<number> {
  const facts = await system.withClient(async (db) => {
    const order = await db.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { id: true, companyId: true, siteId: true, currency: true } })
    if (!order) return null
    const lines = await db.goodsReceiptLine.findMany({
      where: { purchaseOrderLine: { is: { purchaseOrderId, OR: [{ unitPrice: { gt: 0 } }, { noInvoice: { not: null } }] } }, receipt: { is: { status: 'POSTED' } } },
      select: { id: true, itemId: true, hideCount: true, baseQuantity: true, receipt: { select: { id: true, number: true } }, lots: { select: { id: true } }, item: { select: { tracking: true, standardCost: true, currency: true } }, purchaseOrderLine: { select: { uom: true, unitPrice: true, quantity: true, baseQuantity: true, noInvoice: true, worthPerBase: true } } },
      orderBy: [{ receiptId: 'asc' }, { seq: 'asc' }],
    })
    return { order, lines, lotIds: await lotsSentOn(db, lines.flatMap((line) => line.lots.map((lot) => lot.id))) }
  })
  if (!facts || facts.lines.length === 0) return 0
  const { order, lines, lotIds } = facts
  const find = () => system.withClient((db) => waitingMoves(db, { companyId: order.companyId, lotIds, receiptLineIds: lines.map((line) => line.id), itemIds: lines.filter((line) => line.lots.length === 0).map((line) => line.itemId) }))
  const waiting = await find()
  for (const line of waiting.length === 0 ? [] : lines) {
    if (line.lots.length > 0 || line.item.standardCost !== null) continue
    const first = worthPerBaseOf(line.purchaseOrderLine!, order.currency, line.item.currency, line)
    // A present says nothing of what the thing costs.
    if (first === null || !priceIsKnown(first)) continue
    await command(system, { name: 'purchasing.firstCost', idempotencyKey: `first-cost-${order.id}-${line.itemId}`, input: { itemId: line.itemId, purchaseOrderId: order.id }, causationId }, async (tools) => {
      const { count } = await tools.tx.item.updateMany({ where: { id: line.itemId, standardCost: null }, data: { standardCost: first, version: { increment: 1 } } })
      if (count === 0) {
        tools.audit({ action: 'product.materials.firstCostKept', recordType: 'Item', recordId: line.itemId, companyId: order.companyId, after: { purchaseOrderId: order.id } }) // somebody wrote one in this moment: it stays
        return { set: false }
      }
      tools.audit({ action: 'product.materials.firstCost', recordType: 'Item', recordId: line.itemId, companyId: order.companyId, before: { standardCost: markMoney('cost', null) }, after: { standardCost: markMoney('cost', decimalText(first)), purchaseOrderId: order.id }, reason: 'Its first purchase price.' })
      return { set: true }
    })
  }
  let valued = 0
  for (const id of waiting) if (await valueMove(system, id, causationId, causationId)) valued += 1
  if (!priced && valued === 0) return 0
  for (const receipt of new Map(lines.map((line) => [line.receipt.id, line.receipt])).values()) {
    await command(system, { name: 'purchasing.goodsValued', idempotencyKey: `goods-valued-${order.id}-${receipt.id}-${causationId}`, input: { purchaseOrderId: order.id, receiptId: receipt.id }, causationId }, async (tools) => {
      tools.audit({ action: 'inventory.receipt.priced', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: order.companyId, siteId: order.siteId, after: { purchaseOrderId: order.id } })
      tools.emit({ type: 'inventory.receipt_priced', subject: receipt.id, companyId: order.companyId, siteId: order.siteId, payload: { receiptId: receipt.id, number: receipt.number, purchaseOrderId: order.id } })
      return { said: true }
    })
  }
  return valued
}

/** Somebody wrote the usual cost of a material: what lies there without a value takes it, but for the goods that wait for their own price. */
export async function valueMaterial(system: CommandCaller, itemId: string, causationId: string): Promise<number> {
  const waiting = await system.withClient(async (db) => {
    const item = await db.item.findUnique({ where: { id: itemId }, select: { standardCost: true } })
    if (!item || !priceIsKnown(item.standardCost)) return []
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM "StockMove" m
       WHERE m."itemId" = ${itemId}::uuid AND NOT EXISTS (SELECT 1 FROM "StockValuation" v WHERE v."tenantId" = m."tenantId" AND v."moveId" = m.id)
       ORDER BY (m.reason <> 'RECEIPT'), m."occurredAt", m.id`
    return rows.map((row) => row.id)
  })
  let valued = 0
  for (const id of waiting) if (await valueMove(system, id, causationId, causationId)) valued += 1
  return valued
}

export function goodsValueHandler(): EventHandler {
  return defineHandler({
    name: 'purchasing.valueGoods',
    events: ['purchase_order.sent', 'purchase_order.priced', 'material.standard_cost_changed', 'inventory.receipt_reversed'],
    async handle(event, { caller }) {
      if (event.type === 'material.standard_cost_changed') await valueMaterial(caller, (event.payload as { itemId: string }).itemId, event.eventId)
      else if (event.type === 'inventory.receipt_reversed') {
        // What left while these goods waited, waits for nothing now: it was out of what is left on the shelf.
        const { receiptId } = event.payload as { receiptId: string }
        const lines = await caller.withClient((db) => db.goodsReceiptLine.findMany({ where: { receiptId, lots: { none: {} } }, select: { itemId: true } }))
        for (const itemId of new Set(lines.map((line) => line.itemId))) await valueMaterial(caller, itemId, event.eventId)
      }
      else {
        // An order that a person sends for new goods has none of them yet; one written for goods that are here goes with them.
        const { purchaseOrderId, goodsAreHere } = event.payload as { purchaseOrderId: string; goodsAreHere?: boolean }
        await valueGoodsOf(caller, purchaseOrderId, event.eventId, event.type === 'purchase_order.priced' || goodsAreHere === true)
      }
    },
  })
}
