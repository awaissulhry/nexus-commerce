import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { CommandTools } from '../../../core/command'
import { tenantOf } from '../cells'
import { lockShipmentDocuments } from './read'

/**
 * A wrong paper is taken back (product/compliance documents.ts): the copy of it on a shipment goes too, or the customer reads the wrong one
 * beside the right one. Off every shipment that has not left yet; there the right paper is put on as always (attach.ts). What has left keeps
 * its copy: that is what travelled with the goods. The answer says which those are, and how many pieces, so somebody tells the customer.
 */
const STILL_HERE = ['DRAFT', 'PACKED'] as const
const LEFT = ['SHIPPED', 'DELIVERED', 'RETURNED'] as const

export interface WentOut {
  /** The shipments this reader sees. */
  readonly shipments: { readonly id: string; readonly number: string; readonly pieces: number }[]
  /** Those they do not see, as numbers only. */
  readonly others: { readonly shipments: number; readonly pieces: number }
}
type Tools = Pick<CommandTools, 'tx' | 'now' | 'audit' | 'context'>

const copiesOf = (tools: Tools, where: { sourceFileId: string } | { id: { in: string[] } }, status: 'AVAILABLE' | 'REMOVED') =>
  tools.tx.storedFile.findMany({ where: { ...where, recordType: 'Shipment', status }, select: { id: true, recordId: true }, orderBy: { id: 'asc' } })

/** The copies of this file off the shipments that have not left; what they were, and where it went out already. */
export async function takeCopiesOffInCommand(tools: Tools, actor: Actor, source: { readonly fileId: string; readonly styleId: string }): Promise<{ readonly copies: string[]; readonly wentOut: WentOut }> {
  const found = await copiesOf(tools, { sourceFileId: source.fileId }, 'AVAILABLE')
  const ids = [...new Set(found.map((copy) => copy.recordId))].sort()
  for (const id of ids) await lockShipmentDocuments(tools.tx, tenantOf(tools.context), id)
  const shipments = ids.length === 0 ? [] : await tools.tx.shipment.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, status: true, companyId: true, siteId: true, partyId: true }, orderBy: [{ number: 'asc' }, { id: 'asc' }] })
  const here = new Set(shipments.filter((row) => (STILL_HERE as readonly string[]).includes(row.status)).map((row) => row.id))
  const copies = found.filter((copy) => here.has(copy.recordId)).map((copy) => copy.id)
  if (copies.length > 0) await tools.tx.storedFile.updateMany({ where: { id: { in: copies }, status: 'AVAILABLE' }, data: { status: 'REMOVED', updatedAt: tools.now, version: { increment: 1 } } })
  for (const copy of found) if (here.has(copy.recordId)) tools.audit({ action: 'shipping.wrongPaperOff', recordType: 'Shipment', recordId: copy.recordId, ...placeOf(shipments, copy.recordId), after: { fileId: copy.id, sourceFileId: source.fileId } })

  const left = shipments.filter((row) => (LEFT as readonly string[]).includes(row.status))
  const all = left.length === 0 ? [] : await tools.tx.shipmentLine.findMany({ where: { shipmentId: { in: left.map((row) => row.id) } }, select: { shipmentId: true, workOrderId: true, quantity: true } })
  const ofStyle = new Set((all.length === 0 ? [] : await tools.tx.workOrder.findMany({ where: { id: { in: [...new Set(all.map((line) => line.workOrderId))] }, styleId: source.styleId }, select: { id: true } })).map((row) => row.id))
  const lines = all.filter((line) => ofStyle.has(line.workOrderId))
  const piecesOf = (id: string) => lines.filter((line) => line.shipmentId === id).reduce((sum, line) => sum + line.quantity, 0)
  const seen = left.filter((row) => can(actor, SHIPPING_VIEW, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }))
  const others = left.filter((row) => !seen.includes(row))
  return { copies, wentOut: { shipments: seen.map((row) => ({ id: row.id, number: row.number, pieces: piecesOf(row.id) })), others: { shipments: others.length, pieces: others.reduce((sum, row) => sum + piecesOf(row.id), 0) } } }
}

/** The paper is put back: its copies too, on the shipments that are still here. */
export async function putCopiesBackInCommand(tools: Tools, copyIds: readonly string[]): Promise<void> {
  if (copyIds.length === 0) return
  const found = await copiesOf(tools, { id: { in: [...copyIds] } }, 'REMOVED')
  const ids = [...new Set(found.map((copy) => copy.recordId))].sort()
  for (const id of ids) await lockShipmentDocuments(tools.tx, tenantOf(tools.context), id)
  const shipments = ids.length === 0 ? [] : await tools.tx.shipment.findMany({ where: { id: { in: ids }, status: { in: [...STILL_HERE] } }, select: { id: true, companyId: true, siteId: true } })
  const here = new Set(shipments.map((row) => row.id))
  for (const copy of found) {
    if (!here.has(copy.recordId)) continue
    await tools.tx.storedFile.update({ where: { id: copy.id }, data: { status: 'AVAILABLE', updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'shipping.paperOnAgain', recordType: 'Shipment', recordId: copy.recordId, ...placeOf(shipments, copy.recordId), after: { fileId: copy.id } })
  }
}

const placeOf = (shipments: readonly { readonly id: string; readonly companyId: string; readonly siteId: string }[], id: string) => {
  const row = shipments.find((entry) => entry.id === id)!
  return { companyId: row.companyId, siteId: row.siteId }
}
