import { valuationKey } from '@nexus/factory-domain/inventory/ledger/valuation'
import { unitCostPerBase } from '@nexus/factory-domain/inventory/receipts/rules'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { stockContextOf, assertWholeWarehouse } from './access'
import { LEDGER_SELECT, valueMovesInCommand } from './post-moves'
import { priceStands } from './waits'

/**
 * The floor's moves get their value afterwards (plan A1 §2.6: the floor never sees or writes a cost; factory-db
 * StockValuation is office only). On `inventory.moved` with `valued: false` and `changesValue: true` (a floor receipt,
 * issue, return), the worker values the move as the event's tenant's system caller, through command() (audited, the
 * event as its cause), with the same basis as an office move: a RECEIPT move at its purchase order line's price per base
 * unit (receipts' unitCostPerBase, when the order's currency is the material's), else the lot's cost, else the item's
 * standard cost. Once:
 * the valuation's key is `move:<moveId>` and the command's Idempotency-Key is the move's, so a repeated event or a
 * retried job finds it valued and writes nothing. A move with no cost basis, or of goods whose price is not known yet (./waits),
 * stays unvalued (the stock overview and the ledger check say so).
 *
 * Listed in background.ts HANDLERS for the worker: floorMoveValuationHandler().
 */
export function floorMoveValuationHandler(): EventHandler {
  return defineHandler({
    name: 'inventory.valueFloorMoves',
    events: ['inventory.moved'],
    async handle(event, { caller }) {
      const payload = event.payload as { moveId: string; valued: boolean; changesValue: boolean }
      if (payload.valued || !payload.changesValue) return
      await valueMove(caller, payload.moveId, event.eventId)
    },
  })
}

/**
 * Values one move that has no value yet (system callers only). Answers whether it is valued now. `again`: what gives it a cost now that did not when
 * it was asked before (the order written afterwards, the material's first cost): a new question, not the old answer.
 */
export async function valueMove(caller: CommandCaller, moveId: string, causationId?: string, again?: string): Promise<boolean> {
  const context = stockContextOf(caller)
  assertWholeWarehouse(context, INVENTORY_STOCK_VIEW) // B-PR-10: the warehouse needs every customer
  if (context.audience !== 'system') throw new Error('valueMove runs as the system (the worker)')
  const before = await caller.withClient(async (client) => ({
    move: await client.stockMove.findUnique({ where: { id: moveId }, select: LEDGER_SELECT }),
    valued: (await client.stockValuation.findUnique({ where: { tenantId_idempotencyKey: { tenantId: context.tenantId, idempotencyKey: valuationKey(moveId) } }, select: { id: true } })) !== null,
  }))
  if (!before.move) return false
  if (before.valued) return true
  const { result } = await command(
    caller,
    { name: 'inventory.valueMove', idempotencyKey: again ? `inventory-value:${moveId}:${again}` : `inventory-value:${moveId}`, input: { moveId }, ...(causationId ? { causationId } : {}) },
    async (tools) => {
      const move = before.move!
      // A floor receipt's move is valued as the office's: at its order line's price per base unit (B-W1-33).
      const cost = await receiptCostOf(tools.tx, move)
      const valued = await valueMovesInCommand(tools, [{ ...move, baseQuantity: move.baseQuantity.toString() }], [{ cost }])
      if (!valued.has(move.id)) {
        // Nothing gives it a cost: recorded, so the attempt is audited and a repeat answers from the receipt.
        // B-W2b-309 (SAL-306): a customer's own lot is never valued (not a missing cost).
        const owned = move.lotId ? ((await tools.tx.lot.findUnique({ where: { id: move.lotId }, select: { ownerPartyId: true } }))?.ownerPartyId ?? null) : null
        tools.audit({ action: 'inventory.value', recordType: 'StockMove', recordId: move.id, companyId: move.companyId, siteId: move.siteId, after: { valued: false }, reason: owned ? "The customer's own material: never valued." : 'No cost yet: the goods wait for their price, or neither the lot nor the material has one.' })
      }
      return { valued: valued.has(move.id) }
    },
  )
  return result.valued
}

type Asked = { readonly id: string; readonly reason: string; readonly receiptLineId: string | null; readonly reversalOfId: string | null; readonly itemId: string; readonly lotId: string | null; readonly fromLocationId: string | null; readonly toLocationId: string | null }
type Known = { readonly method: 'PURCHASE_PRICE' | 'LOT_COST'; readonly unitCost: string }

/**
 * The cost this move would have had if everything had been known when it was posted. A delivery's own move: the price of its order line, in the
 * material's currency, per base unit. What came into a lot that has no value yet: the cost its goods left the other plant with, or, for a part split
 * from a delivered lot, the price of that delivery. Null otherwise (the lot's or the standard cost then).
 */
async function receiptCostOf(tx: CommandTx, move: Asked): Promise<Known | null> {
  if (move.reversalOfId !== null) return null
  if (move.reason === 'RECEIPT') return move.receiptLineId === null ? null : priceOfDelivery(tx, move.receiptLineId, move.itemId)
  if (move.lotId === null || move.toLocationId === null || move.fromLocationId !== null) return null
  if ((await tx.stockValuation.findFirst({ where: { lotId: move.lotId }, select: { id: true } })) !== null) return null
  const { transferLineId } = await tx.stockMove.findUniqueOrThrow({ where: { id: move.id }, select: { transferLineId: true } })
  if (transferLineId !== null) {
    const left = await tx.stockValuation.findFirst({ where: { move: { is: { transferLineId, reason: 'TRANSFER_OUT', reversalOfId: null } } }, orderBy: { id: 'asc' }, select: { unitCost: true } })
    return left ? { method: 'LOT_COST', unitCost: left.unitCost.toString() } : null
  }
  const lot = await tx.lot.findUnique({ where: { id: move.lotId }, select: { receiptLineId: true } })
  return lot?.receiptLineId ? priceOfDelivery(tx, lot.receiptLineId, move.itemId) : null
}

async function priceOfDelivery(tx: CommandTx, receiptLineId: string, itemId: string): Promise<Known | null> {
  const line = await tx.goodsReceiptLine.findUnique({ where: { id: receiptLineId }, select: { purchaseOrderLineId: true } })
  if (!line?.purchaseOrderLineId) return null
  const orderLine = await tx.purchaseOrderLine.findUnique({ where: { id: line.purchaseOrderLineId }, select: { unitPrice: true, quantity: true, baseQuantity: true, purchaseOrder: { select: { revision: true, status: true, currency: true } } } })
  // "Price as agreed" (0) is no price, and one that can still be taken back is none yet: the goods wait, they are never worth 0.
  if (!orderLine || !orderLine.baseQuantity.greaterThan(0) || !priceStands(orderLine)) return null
  const item = await tx.item.findUnique({ where: { id: itemId }, select: { currency: true } })
  if (!item || orderLine.purchaseOrder.currency !== item.currency) return null
  return { method: 'PURCHASE_PRICE', unitCost: unitCostPerBase({ unitPrice: orderLine.unitPrice.toString(), quantity: orderLine.quantity.toString(), baseQuantity: orderLine.baseQuantity.toString() }) }
}
