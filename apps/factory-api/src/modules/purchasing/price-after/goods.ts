import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { DomainError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandTools } from '../../../core/command'
import type { OrderRow, Reader } from '../store'

/**
 * Goods that came without an order, and the order that is written for them afterwards. The receipt names the order while the order is still a draft
 * (the seconds of the Undo, a rule's yes), so nobody writes a second one; taken back, the names go away again and the goods wait for their price as
 * before (202701020401_price_after_the_goods_guards refuses everything else on a posted receipt).
 */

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
  const words = `The goods of order ${order.number} are here already (${here.map((receipt) => receipt.number).join(', ')}): it is not sent to the supplier. Write their price again, or take the order back.`
  throw new DomainError('conflict', words, [{ path: 'refusal/GOODS_ARE_HERE', message: words }])
}

/** Inside a command: the receipt names the order, then each line its line of it. */
export async function tieGoods(tools: CommandTools, receipt: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly number: string }, order: { readonly id: string; readonly number: string }, pairs: readonly { readonly receiptLineId: string; readonly orderLineId: string }[]): Promise<void> {
  const { tx } = tools
  const { count } = await tx.goodsReceipt.updateMany({ where: { id: receipt.id, status: 'POSTED', purchaseOrderId: null }, data: { purchaseOrderId: order.id, version: { increment: 1 } } })
  if (count !== 1) throw new InvalidStateError(`Receipt ${receipt.number} has its order already: read it again.`)
  for (const pair of pairs) await tx.goodsReceiptLine.update({ where: { id: pair.receiptLineId }, data: { purchaseOrderLineId: pair.orderLineId, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'inventory.receipt.orderNamed', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, before: { purchaseOrderId: null }, after: { purchaseOrderId: order.id, number: order.number, lines: pairs.length } })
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
    tools.audit({ action: 'inventory.receipt.orderNamed', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: order.companyId, siteId: order.siteId, before: { purchaseOrderId: order.id, number: order.number }, after: { purchaseOrderId: null } })
  }
}
