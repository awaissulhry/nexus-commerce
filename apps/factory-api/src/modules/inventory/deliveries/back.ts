import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_REVERSE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../ledger/access'
import { reverseReceiptInCommand } from '../receipts/reverse'
import { untoldGoesToo } from '../receipts/untold'
import { waitAgain } from '../unplanned/again'

/**
 * "Take back…" of a delivery (inventory.reverse over its site and supplier): the goods are "not here" again and the order waits for them, as
 * long as nothing of them was used; else the refusal names what used them (receipts/reverse.ts). In the same command goes what the press made
 * beside it: a bad delivery nobody told the supplier about is cancelled, and so is what was only noted as missing. A bad delivery the
 * supplier heard of stays: the answer names it, a person closes it on its page.
 */
export async function takeBackDelivery(caller: CommandCaller, receiptId: string, body: { readonly reason?: string | null | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const found = isUuid(receiptId) ? await caller.withClient((client) => client.goodsReceipt.findUnique({ where: { id: receiptId }, select: { id: true, companyId: true, siteId: true, supplierId: true, version: true } })) : null
  const place = found ? { companyId: found.companyId, siteId: found.siteId, partyId: found.supplierId } : null
  if (!found || !place || !(can(actor, INVENTORY_STOCK_VIEW, place) || can(actor, INVENTORY_REVERSE, place))) throw new NotFoundError('Goods receipt not found.')
  if (!can(actor, INVENTORY_REVERSE, place)) throw new ForbiddenError('Taking a delivery back needs the right to reverse stock moves.', 'Per riprendere indietro una consegna serve il permesso di annullare i movimenti di magazzino.')
  const reason = body.reason?.trim() || 'Taken back right after the press.'
  const { result } = await command(caller, { name: 'inventory.deliveryBack', idempotencyKey, input: { receiptId, ...body }, record: { type: 'GoodsReceipt', id: found.id, expectedVersion: found.version } }, async (tools) => {
    const { receipt } = await reverseReceiptInCommand(tools, found.id, { reason, key: `inventory.deliveryBack:${idempotencyKey ?? `g-${newId()}`}` })
    const { cancelled, told } = await untoldGoesToo(tools, receipt)
    const waitsAgain = await waitAgain(tools, receipt, context.actorId)
    tools.audit({ action: 'inventory.deliveryTakenBack', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, reason, after: { number: receipt.number, cancelled, told: told?.number ?? null } })
    return { receipt: { id: receipt.id, number: receipt.number, status: 'REVERSED' as const }, told, waitsAgain }
  })
  return result
}
