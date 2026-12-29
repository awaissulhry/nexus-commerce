import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { UNPLANNED_LIMITS } from '@nexus/factory-domain/inventory/unplanned/rules'
import type { CommandTools } from '../../../core/command'
import { holdPlaceInCommand } from '../deliveries/places'
import { askBuyerInCommand } from './buyer'
import { receiveUnplannedInCommand } from './floor'
import { readUnplanned, readUnplannedLines } from './store'

/**
 * Goods without an order that somebody kept ("it is ours") and that are taken out of stock again, by either way back of the office: they still
 * lie here, so they wait aside again as before, under a new number (a receipt taken back never opens again), and the buyer is asked again. The
 * new one names the old one, where the photo of the paper stays; the old one's history names the new one. Null: not such goods.
 */
export async function waitAgain(tools: CommandTools, receipt: { readonly id: string; readonly kind: string; readonly purchaseOrderId: string | null }, by: string | null): Promise<string | null> {
  if (receipt.kind !== 'UNPLANNED') return null
  // An order on it may be the one written afterwards, with their price: then they were kept without one all the same.
  if (receipt.purchaseOrderId !== null && (await tools.tx.auditLog.count({ where: { recordType: 'GoodsReceipt', recordId: receipt.id, action: 'inventory.stockedWithoutOrder' } })) === 0) return null
  const was = (await readUnplanned(tools.tx, receipt.id))!
  const lines = await readUnplannedLines(tools.tx, receipt.id)
  const site = { id: was.siteId, companyId: was.companyId }
  // The place they waited in may be out of use since: then the hold shelf.
  const before = was.holdingLocationId ? await tools.tx.location.findUnique({ where: { id: was.holdingLocationId }, select: { id: true, status: true } }) : null
  const place = before?.status === 'ACTIVE' ? before : await holdPlaceInCommand(tools, site)
  const { receiptId, number } = await receiveUnplannedInCommand(tools, {
    site,
    supplierId: was.supplierId,
    placeId: place.id,
    again: true,
    body: {
      supplierDdtNumber: was.supplierDdtNumber,
      supplierDdtDate: was.supplierDdtDate ? businessDate(was.supplierDdtDate, 'UTC') : null,
      receivedAt: toUtcIso(was.receivedAt),
      note: [`↩ ${was.number}`, was.note].filter(Boolean).join(' · ').slice(0, UNPLANNED_LIMITS.text),
      lines: lines.map((line) => ({ itemId: line.itemId, itemColourId: line.itemColourId, quantity: line.quantity.toString(), uom: line.uom, hideCount: line.hideCount, note: line.note })),
    },
  })
  tools.audit({ action: 'inventory.waitsAgain', recordType: 'GoodsReceipt', recordId: was.id, companyId: was.companyId, siteId: was.siteId, after: { receiptId, number } })
  await askBuyerInCommand(tools, receiptId, by)
  return number
}
