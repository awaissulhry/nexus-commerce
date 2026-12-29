import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { saidAlways, DomainError, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { reversalOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_REVERSE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { orderStatusAfter } from '@nexus/factory-domain/inventory/receipts/rules'
import type { PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context' // FR-1c
import { orderGoesWithGoods } from '../../purchasing/price-after/goods'
import { differenceTolerance, lockOrderForReceipt, receiptTolerancesOf, setOrderReceiptProgress } from '../../purchasing/receiving'
import { mayAt, officeContextOf, postedBy, stockContextOf } from '../ledger/access'
import { lockStock, postMoves, type PostedMove } from '../ledger/post-moves'
import { blockersOf, reachesSupplier, receiptDetail } from './read'
// B-W2b-182: a reversed receipt's ship notice waits for the goods again.
import { reopenNoticeAfterReversal } from '../receiving/from-ship-notice'
import { readOrderLines, readReceiptMoves, RECEIPT_COLUMNS, type ReceiptRow, expectedOf } from './store'
import { lockOrder, sayAllInCommand } from './customer'
import { lockGoodsOf, recountInCommand } from '../../sales/customer-materials/store' // owr-s5-gh-server-p2 (S5-21)
import { noteWaitsAgainInCommand } from '../door-notes/notes'
import { untoldGoesToo } from './untold'
import { waitAgain } from '../unplanned/again'

/**
 * Reverse a posted goods receipt (B-W1-32; SCM-121; design rc-reverse): the office, with inventory.reverse and the
 * reason, ONE command on the GoodsReceipt (its version is the edit-conflict guard and its bump locks the row) that posts
 * one mirror move per receipt move through the ledger's postMoves (valued at the original's cost, so the two cancel),
 * makes the receipt REVERSED, rejects its lots (nothing of them is in stock any more: they are never used) and reads the
 * order's progress again (PARTLY_RECEIVED, or back to CONFIRMED / SENT). Nothing is deleted.
 *
 * Only while its stock is untouched: under the stock locks (the ones an issue or a transfer takes), every other move of
 * its lots and hides is summed per place, and anything still at a work order, at another location, scrapped or
 * corrected refuses the reversal with what to do first (factory-domain receipts reversalBlockers). An issue that was
 * undone, or a transfer moved back, sums to nothing. Lock order: the receipt's row → the order's row → the order's
 * receiving lock → the stock locks.
 */

const STATE_WORDS = {
  OPEN: saidAlways('The receipt is open: nothing of it was posted, so there is nothing to reverse.', 'Il ricevimento è aperto: non è stato registrato niente, quindi non c’è niente da stornare.'),
  REVERSED: saidAlways('The receipt was reversed already.', 'Il ricevimento è già stato stornato.'),
  CANCELLED: saidAlways('The receipt was cancelled: nothing of it was posted.', 'Il ricevimento è stato annullato: non ne è stato registrato niente.'),
} as const

export async function reverseReceipt(caller: CommandCaller, receiptId: string, body: { readonly version: number; readonly reason: string; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string): Promise<{ receipt: Awaited<ReturnType<typeof receiptDetail>>; moves: PostedMove[]; waitsAgain: string | null }> {
  const context = officeContextOf(caller)
  const found = isUuid(receiptId) ? await caller.withClient((client) => client.goodsReceipt.findUnique({ where: { id: receiptId }, select: { id: true, companyId: true, siteId: true, supplierId: true } })) : null
  // owr-s5-gh-walls (S5-01, the brand wall): the receipt's supplier is its party, as visibleReceipt reads it.
  const may = (permission: Permission) => found !== null && mayAt(context, permission, found) && reachesSupplier(context, permission, found)
  if (!found || !(may(INVENTORY_STOCK_VIEW) || may(INVENTORY_REVERSE))) throw new NotFoundError('Goods receipt not found.')
  if (!may(INVENTORY_REVERSE)) throw new ForbiddenError('Reversing a receipt needs the right to reverse stock moves.', 'Per annullare un ricevimento serve il permesso di annullare i movimenti di magazzino.')
  const reason = body.reason.trim()
  const key = `inventory.reverseReceipt:${idempotencyKey ?? `g-${newId()}`}`
  const { result } = await command(
    caller,
    { name: 'inventory.reverseReceipt', idempotencyKey, input: { receiptId, ...body }, record: { type: 'GoodsReceipt', id: found.id, expectedVersion: body.version } },
    async (tools) => {
      const { moves, receipt } = await reverseReceiptInCommand(tools, found.id, { reason, key, periodLockOverride: body.periodLockOverride })
      await untoldGoesToo(tools, receipt)
      // Kept without an order and taken out of stock again: the goods still lie here (as "Take back" does, deliveries/back.ts).
      const waitsAgain = await waitAgain(tools, receipt, context.actorId)
      return { receipt: await receiptDetail(tools.tx, tools.context, receipt), moves, waitsAgain }
    },
  )
  return result
}

/** The customer's order a customer's own goods came for (its audit row alone names it), its row locked before any stock, as the receipt does. */
async function orderItCameFor(tools: CommandTools, receiptId: string) {
  const [came] = await tools.tx.auditLog.findMany({ where: { recordType: 'GoodsReceipt', recordId: receiptId, action: 'inventory.receiveFromCustomer' }, select: { after: true }, take: 1 })
  const orderId = (came?.after as { orderId?: unknown } | null)?.orderId
  if (typeof orderId !== 'string') return null
  await lockOrder(tools, orderId)
  return tools.tx.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, number: true, companyId: true, partyId: true } })
}

/**
 * The reversal inside the caller's command, which holds the receipt's row (its version bump) and asked the right to reverse: used by the
 * record's "Reverse" and by "Take back" of a delivery (modules/inventory/deliveries), which also takes back what the press made beside it.
 */
export async function reverseReceiptInCommand(
  tools: CommandTools,
  receiptId: string,
  input: { readonly reason: string; readonly key: string; readonly periodLockOverride?: PeriodLockOverride | undefined },
): Promise<{ receipt: ReceiptRow; moves: PostedMove[] }> {
  const context = stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('inside a command')) })
  const { reason, key } = input
  const { tx, now } = tools
  const by = postedBy(context)
  let receipt = (await tx.goodsReceipt.findUnique({ where: { id: receiptId }, select: RECEIPT_COLUMNS }))!
  if (receipt.status !== 'POSTED') throw new InvalidStateError(STATE_WORDS[receipt.status])
  // An order written for these very goods that did not go yet: it goes with them.
  if (await orderGoesWithGoods(tools, receipt, 'BEFORE', by.createdById)) receipt = (await tx.goodsReceipt.findUnique({ where: { id: receiptId }, select: RECEIPT_COLUMNS }))!
  const order = receipt.purchaseOrderId ? await lockOrderForReceipt(tools, receipt.purchaseOrderId) : null
  const cameFor = receipt.purchaseOrderId ? null : await orderItCameFor(tools, receipt.id)
  if (receipt.kind === 'CUSTOMER_SUPPLIED') await lockGoodsOf(tx, receipt.supplierId)

  // Untouched? Under the stock locks of what it brought, every other move of its lots and hides.
  const moves = await readReceiptMoves(tx, receipt.id)
  await lockStock(tx, context.tenantId, moves.map((move) => ({ siteId: move.siteId, itemId: move.itemId, itemColourId: move.itemColourId, lotId: move.lotId, hideId: move.hideId, locationId: move.toLocationId! })))
  // FR-1c: the refusal names another customer's work order without its number.
  const blockers = await blockersOf(tx, moves, actorOf(context))
  if (blockers.message) throw new DomainError('conflict', blockers.message, blockers.blockers.map((blocker) => ({ path: blocker.path, message: blocker.message })))

  const note = `Receipt ${receipt.number} reversed: ${reason}`
  const posted = await postMoves(
    tools,
    moves.map((move) => ({ ...reversalOf({ ...move, quantity: move.quantity.toString(), baseQuantity: move.baseQuantity.toString() }, note), uom: move.uom })),
    { key, issuePath: (index) => `moves/${index}`, periodLockOverride: input.periodLockOverride },
  )
  await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { status: 'REVERSED', reversedAt: now, reversedById: by.createdById, reversalReason: reason }, select: { id: true } })
  await reopenNoticeAfterReversal(tools, receipt.id)

  // Its lots are rejected: nothing of them is in stock, and they are never used.
  const lines = await tx.goodsReceiptLine.findMany({ where: { receiptId: receipt.id }, select: { id: true } })
  const lots = await tx.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: { id: true, code: true, qualityStatus: true }, orderBy: { code: 'asc' } })
  for (const lot of lots) {
    if (lot.qualityStatus === 'REJECTED') continue
    // RELEASED → BLOCKED → REJECTED: the lot's state machine has no shorter way (the …_supply_guards trigger).
    if (lot.qualityStatus === 'RELEASED') await tx.lot.update({ where: { id: lot.id }, data: { qualityStatus: 'BLOCKED', qualityDecidedAt: now, qualityDecidedById: by.createdById, version: { increment: 1 } }, select: { id: true } })
    await tx.lot.update({ where: { id: lot.id }, data: { qualityStatus: 'REJECTED', qualityNote: note, qualityDecidedAt: now, qualityDecidedById: by.createdById, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'inventory.lotRejected', recordType: 'Lot', recordId: lot.id, companyId: receipt.companyId, siteId: receipt.siteId, reason: note, before: { qualityStatus: lot.qualityStatus }, after: { qualityStatus: 'REJECTED' } })
  }

  let orderStatus: PurchaseOrderStatus | null = null
  if (order) {
    const after = await readOrderLines(tx, order.id)
    const tolerances = await receiptTolerancesOf(tx, order, after.lines)
    orderStatus = orderStatusAfter(
      { status: order.status, confirmed: order.confirmed },
      after.lines.map((line) => ({
        expected: expectedOf(line, after.received.get(line.id) ?? ZERO),
        received: after.received.get(line.id) ?? ZERO,
        // B-W2b-296 (SCM-061): received within the line's tolerance under (its own, else the delivery tolerance).
        ...differenceTolerance(tolerances.get(line.id), line.areaTolerancePct),
        // B-W2a-52: a cancelled or closed-short line takes no more goods: it counts as complete.
        ended: line.cancelledAt !== null || line.closedShortAt !== null,
      })),
    )
    await setOrderReceiptProgress(tools, order, orderStatus, { id: receipt.id, number: receipt.number, reversed: true })
    if (await orderGoesWithGoods(tools, receipt, 'AFTER', by.createdById)) orderStatus = 'CANCELLED' as const
  }
  tools.audit({
    action: 'inventory.reverseReceipt',
    recordType: 'GoodsReceipt',
    recordId: receipt.id,
    companyId: receipt.companyId,
    siteId: receipt.siteId,
    reason,
    before: { status: 'POSTED' },
    after: { status: 'REVERSED', reversedAt: toUtcIso(now), moveIds: posted.map((move) => move.id), rejectedLotIds: lots.map((lot) => lot.id), purchaseOrderStatus: orderStatus },
  })
  tools.emit({
    type: 'inventory.receipt_reversed',
    subject: receipt.id,
    companyId: receipt.companyId,
    siteId: receipt.siteId,
    payload: { receiptId: receipt.id, number: receipt.number, purchaseOrderId: receipt.purchaseOrderId, purchaseOrderStatus: orderStatus, lotIds: lots.map((lot) => lot.id), moveIds: posted.map((move) => move.id), postedBy: by.audience },
  })
  // Taken in from what was written at the door: that waits again. (Goods that wait aside again are asked for already: unplanned/again.ts.)
  if (receipt.kind === 'STANDARD') await noteWaitsAgainInCommand(tools, receipt.id)
  // owr-s5-gh-server-p2 (glitch hunt S5-21): a customer's own goods reversed — its orders' customer materials are counted again in the
  // same command (as the customer receipt and return do), not left "received" until someone presses Recount.
  const { kind } = (await tx.goodsReceipt.findUnique({ where: { id: receipt.id }, select: { kind: true } }))!
  if (kind === 'CUSTOMER_SUPPLIED') {
    // "That is all" was said of what lay here then, so of what it brought for its order it ends with it.
    if (cameFor) await sayAllInCommand(tools, cameFor, false, moves)
    const counted = await recountInCommand(tools, receipt.supplierId)
    for (const changed of counted.orders) tools.emit({ type: 'customer_material.changed', subject: changed.id, companyId: changed.companyId, payload: { orderId: changed.id, number: changed.number, change: 'RECOUNTED', rows: changed.rows, partyId: changed.partyId } })
  }
  const updated = (await tx.goodsReceipt.findUnique({ where: { id: receipt.id }, select: RECEIPT_COLUMNS }))!
  return { receipt: updated, moves: posted }
}
