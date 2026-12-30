import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { said, DomainError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandTools } from '../../../core/command'
import { withdrawPending } from '../../../platform/approvals/engine'
import { readOrder, type OrderRow, type Reader } from '../store'

/**
 * Goods that came without an order, and the order that is written for them afterwards. The receipt names the order while the order is still a draft
 * (the seconds of the Undo, a rule's yes), so nobody writes a second one; taken back, the names go away again and the goods wait for their price as
 * before (202701020401_price_after_the_goods_guards refuses everything else on a posted receipt).
 */

const ORDER_NAMED = 'inventory.receipt.orderNamed'

/** The receipts of our own goods that nobody wrote an order for, over the reach of purchasing.view. */
export const noOrderWhere = (actor: Actor): Prisma.GoodsReceiptWhereInput => ({
  AND: [scopeWhere(actor, PURCHASING_VIEW, { company: 'companyId', site: 'siteId', party: 'supplierId' }) as Prisma.GoodsReceiptWhereInput, { status: 'POSTED', purchaseOrderId: null, kind: { not: 'CUSTOMER_SUPPLIED' } }],
})

/** The goods of a first draft that are here already: the draft was written for them. */
export const goodsHereOf = (db: Reader, orderId: string) => db.goodsReceipt.findMany({ where: { purchaseOrderId: orderId, status: 'POSTED', purchaseOrder: { is: { revision: 1, status: { in: ['DRAFT', 'PENDING_APPROVAL'] } } } }, select: { id: true, number: true } })

/** Such a draft never goes to the supplier as an order for new goods: its price is written, or it is taken back. */
export async function refuseAsNewOrder(db: Reader, order: Pick<OrderRow, 'id' | 'number'>): Promise<void> {
  const here = await goodsHereOf(db, order.id)
  if (here.length === 0) return
  const words = said(`The goods of order ${order.number} are here already (${here.map((receipt) => receipt.number).join(', ')}): it is not sent to the supplier. Write their price again, or take the order back.`, `La merce dell’ordine ${order.number} è già qui (${here.map((receipt) => receipt.number).join(', ')}): l’ordine non si manda più. Scrivi di nuovo il suo prezzo, o riprendi l’ordine.`)
  throw new DomainError('conflict', words, [{ path: 'refusal/GOODS_ARE_HERE', message: words }])
}

/** Inside a command: the receipt names the order, then each line its line of it. */
export async function tieGoods(tools: CommandTools, receipt: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly number: string }, order: { readonly id: string; readonly number: string }, pairs: readonly { readonly receiptLineId: string; readonly orderLineId: string }[]): Promise<void> {
  const { tx } = tools
  const { count } = await tx.goodsReceipt.updateMany({ where: { id: receipt.id, status: 'POSTED', purchaseOrderId: null }, data: { purchaseOrderId: order.id, version: { increment: 1 } } })
  if (count !== 1) throw new InvalidStateError(`Receipt ${receipt.number} has its order already: read it again.`, `Il ricevimento ${receipt.number} ha già il suo ordine: rileggilo.`)
  for (const pair of pairs) await tx.goodsReceiptLine.update({ where: { id: pair.receiptLineId }, data: { purchaseOrderLineId: pair.orderLineId, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: ORDER_NAMED, recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, before: { purchaseOrderId: null }, after: { purchaseOrderId: order.id, number: order.number, lines: pairs.length } })
}

/** Inside a command on a first draft: these lines of it (or all) let go of the goods; a receipt with no line left names no order any more. */
export async function untieGoods(tools: CommandTools, order: Pick<OrderRow, 'id' | 'number' | 'status' | 'revision' | 'companyId' | 'siteId'>, lineIds?: readonly string[]): Promise<void> {
  const { tx } = tools
  if (order.revision !== 1 || (order.status !== 'DRAFT' && order.status !== 'PENDING_APPROVAL')) return
  const here = await goodsHereOf(tx, order.id)
  for (const receipt of here) {
    await tx.goodsReceiptLine.updateMany({ where: { receiptId: receipt.id, purchaseOrderLineId: lineIds ? { in: [...lineIds] } : { not: null } }, data: { purchaseOrderLineId: null, version: { increment: 1 } } })
    if ((await tx.goodsReceiptLine.count({ where: { receiptId: receipt.id, purchaseOrderLineId: { not: null } } })) > 0) continue
    await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { purchaseOrderId: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: ORDER_NAMED, recordType: 'GoodsReceipt', recordId: receipt.id, companyId: order.companyId, siteId: order.siteId, before: { purchaseOrderId: order.id, number: order.number }, after: { purchaseOrderId: null } })
  }
}

/**
 * What becomes of the order of a delivery that is taken back: an order that came first WAITS for its goods again; one that was written for these goods
 * GOES with them, for nobody ever ordered anything, and STAYS once an invoice of it is here (the office decides then).
 */
export type OrderAfterwards = 'WAITS' | 'GOES' | 'STAYS'

export async function ordersAfterwards(db: Reader, receipts: readonly { readonly id: string; readonly purchaseOrderId: string | null }[]): Promise<ReadonlyMap<string, OrderAfterwards>> {
  const tied = receipts.flatMap((row) => (row.purchaseOrderId ? [{ id: row.id, orderId: row.purchaseOrderId }] : []))
  if (tied.length === 0) return new Map()
  const named = await db.auditLog.findMany({ where: { recordType: 'GoodsReceipt', recordId: { in: tied.map((row) => row.id) }, action: ORDER_NAMED }, select: { recordId: true, after: true } })
  const writtenFor = tied.filter((row) => named.some((entry) => entry.recordId === row.id && (entry.after as { readonly purchaseOrderId?: unknown } | null)?.purchaseOrderId === row.orderId))
  const invoiced = new Set(
    writtenFor.length === 0
      ? []
      : (await db.supplierInvoiceLine.findMany({ where: { purchaseOrderLine: { is: { purchaseOrderId: { in: writtenFor.map((row) => row.orderId) } } }, invoice: { is: { status: { not: 'VOIDED' } } } }, select: { purchaseOrderLine: { select: { purchaseOrderId: true } } } })).map((line) => line.purchaseOrderLine?.purchaseOrderId),
  )
  return new Map(tied.map((row) => [row.id, writtenFor.includes(row) ? (invoiced.has(row.orderId) ? 'STAYS' : 'GOES') : 'WAITS'] as const))
}

const takenOff = async (tools: CommandTools, order: Pick<OrderRow, 'id' | 'number' | 'status' | 'companyId' | 'siteId'>, reason: string): Promise<void> => {
  await tools.tx.purchaseOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelledAt: tools.now, cancelReason: reason, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'purchasing.cancel', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, reason, before: { status: order.status }, after: { status: 'CANCELLED' } })
  tools.emit({ type: 'purchase_order.cancelled', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, from: order.status, revokedLinkIds: [], outboundId: null } })
}

/**
 * Inside the command that takes a delivery back: the order that was written for these goods goes with them, for nobody ever ordered anything.
 * Before the reversal, while that order did not go yet; after it, once it went and nothing of it is here any more. An order that came first stays
 * and waits for its goods again; so does one whose invoice is here (the accountant decides). Answers whether an order went.
 */
export async function orderGoesWithGoods(tools: CommandTools, receipt: { readonly id: string; readonly number: string; readonly purchaseOrderId: string | null }, when: 'BEFORE' | 'AFTER', byId: string | null): Promise<boolean> {
  const { tx } = tools
  const order = receipt.purchaseOrderId ? await readOrder(tx, receipt.purchaseOrderId) : null
  if (!order) return false
  const reason = `Delivery ${receipt.number} was taken back: this order was written for it.`
  const first = order.revision === 1 && (order.status === 'DRAFT' || order.status === 'PENDING_APPROVAL')
  if (when === 'BEFORE') {
    if (!first) return false
    if (order.status === 'PENDING_APPROVAL') await withdrawPending(tools, { kind: 'PURCHASE_ORDER', recordId: order.id, byId, words: reason })
    const now = (await readOrder(tx, order.id))!
    await untieGoods(tools, now)
    await takenOff(tools, now, reason)
    return true
  }
  if (order.status !== 'SENT' && order.status !== 'CONFIRMED') return false
  if ((await ordersAfterwards(tx, [receipt])).get(receipt.id) !== 'GOES') return false
  await takenOff(tools, order, reason)
  return true
}
