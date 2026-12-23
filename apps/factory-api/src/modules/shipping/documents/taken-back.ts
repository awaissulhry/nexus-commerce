import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { CommandTools } from '../../../core/command'
import { tenantOf } from '../cells'
import { lockShipmentDocuments } from './read'

/**
 * A wrong paper is taken back, or a new version takes its place (product/compliance documents.ts): the copy of it on a shipment goes too, or the customer reads the wrong one
 * beside the right one. Off every shipment that is still here (goods that stand in our own warehouse are here too); there the right paper is
 * put on as always (attach.ts). What has left keeps its copy: that is what travelled with the goods. The answer says which those are, and how
 * many pieces, so somebody tells the customer.
 *
 * The copies are found by their CONTENT: a shipment has one copy of each content (one PDF may be both papers, or the same file was added
 * again, or somebody put the PDF on by hand), so the file it was once copied from says too little. While another paper in force of goods on that shipment has the same content, the
 * copy is that paper's and stays.
 */
const NOT_SHIPPED = ['DRAFT', 'PACKED'] as const
const SHIPPED = ['SHIPPED', 'DELIVERED', 'RETURNED'] as const
/** Not shipped, or on its way to our own warehouse, or standing there whole: once a piece of it went on by itself, the paper travelled with it. */
const HERE = { OR: [{ status: { in: [...NOT_SHIPPED] } }, { status: 'SHIPPED' as const, warehouseLeg: { forwardedAt: null }, warehouseParts: { none: { takenBackAt: null } } }] }

export interface WentOut {
  /** The shipments this reader sees. */
  readonly shipments: { readonly id: string; readonly number: string; readonly pieces: number }[]
  /** How many more they do not see. */
  readonly others: number
}
type Tools = Pick<CommandTools, 'tx' | 'now' | 'audit' | 'context'>

const paperCopies = (tools: Tools, where: { sha256: string } | { id: { in: string[] } }, status: 'AVAILABLE' | 'REMOVED') =>
  tools.tx.storedFile.findMany({ where: { ...where, recordType: 'Shipment', status }, select: { id: true, recordId: true, sha256: true }, orderBy: { id: 'asc' } })

const hereAmong = async (tools: Tools, ids: readonly string[]): Promise<Set<string>> =>
  new Set((ids.length === 0 ? [] : await tools.tx.shipment.findMany({ where: { AND: [{ id: { in: [...ids] } }, HERE] }, select: { id: true } })).map((row) => row.id))

/** What a paper is for: a product at one revision (goods take the paper of the revision they were made to). */
export interface PaperOf {
  readonly styleId: string
  readonly revision: number
}

/** The goods on each of these shipments, by the paper they take. */
async function goodsOn(tools: Tools, ids: readonly string[]) {
  const lines = ids.length === 0 ? [] : await tools.tx.shipmentLine.findMany({ where: { shipmentId: { in: [...ids] } }, select: { id: true, shipmentId: true, workOrderId: true, quantity: true } })
  const orders = lines.length === 0 ? [] : await tools.tx.workOrder.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.workOrderId))] } }, select: { id: true, styleId: true, styleRevisionId: true } })
  const revisionIds = [...new Set(orders.flatMap((order) => (order.styleRevisionId ? [order.styleRevisionId] : [])))]
  const revisions = new Map((revisionIds.length === 0 ? [] : await tools.tx.styleRevision.findMany({ where: { id: { in: revisionIds } }, select: { id: true, revision: true } })).map((row) => [row.id, row.revision]))
  // Goods that stand in our own warehouse while some of them went on: only those that went took the paper with them.
  const stands = new Set((ids.length === 0 ? [] : await tools.tx.shipment.findMany({ where: { id: { in: [...ids] }, status: 'SHIPPED', warehouseLeg: { arrivedAt: { not: null }, forwardedAt: null } }, select: { id: true } })).map((row) => row.id))
  const went = stands.size === 0 ? [] : await tools.tx.shipmentWarehousePartLine.findMany({ where: { shipmentId: { in: [...stands] }, part: { takenBackAt: null } }, select: { shipmentLineId: true, quantity: true } })
  const out = (line: (typeof lines)[number]): number => (stands.has(line.shipmentId) ? went.filter((entry) => entry.shipmentLineId === line.id).reduce((sum, entry) => sum + entry.quantity, 0) : line.quantity)
  const orderOf = new Map(orders.map((order) => [order.id, { styleId: order.styleId, revision: order.styleRevisionId ? (revisions.get(order.styleRevisionId) ?? null) : null }]))
  const takes = (workOrderId: string, paper: PaperOf): boolean => {
    const order = orderOf.get(workOrderId)
    return order !== undefined && order.styleId === paper.styleId && (order.revision === null || order.revision === paper.revision)
  }
  return {
    /** The pieces that went out with the paper. */
    pieces: (shipmentId: string, paper: PaperOf): number => lines.filter((line) => line.shipmentId === shipmentId && takes(line.workOrderId, paper)).reduce((sum, line) => sum + out(line), 0),
    any: (shipmentId: string, papers: readonly PaperOf[]): boolean => lines.some((line) => line.shipmentId === shipmentId && papers.some((paper) => takes(line.workOrderId, paper))),
  }
}

/**
 * The copies of this paper off the shipments that are still here; what they were, and where it went out already. `stillPaperOf`: what a
 * paper in force with the same content is for (this very product too, when its other paper is the same PDF).
 */
export async function takeCopiesOffInCommand(tools: Tools, actor: Actor, source: { readonly sha256: string; readonly paperOf: PaperOf; readonly stillPaperOf: readonly PaperOf[] }): Promise<{ readonly copies: string[]; readonly wentOut: WentOut }> {
  const found = await paperCopies(tools, { sha256: source.sha256 }, 'AVAILABLE')
  const ids = [...new Set(found.map((copy) => copy.recordId))].sort()
  for (const id of ids) await lockShipmentDocuments(tools.tx, tenantOf(tools.context), id)
  const shipments = ids.length === 0 ? [] : await tools.tx.shipment.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, status: true, companyId: true, siteId: true, partyId: true }, orderBy: [{ number: 'asc' }, { id: 'asc' }] })
  const here = await hereAmong(tools, ids)
  const goods = await goodsOn(tools, ids)
  const copies = found.filter((copy) => here.has(copy.recordId) && !goods.any(copy.recordId, source.stillPaperOf))
  if (copies.length > 0) await tools.tx.storedFile.updateMany({ where: { id: { in: copies.map((copy) => copy.id) }, status: 'AVAILABLE' }, data: { status: 'REMOVED', updatedAt: tools.now, version: { increment: 1 } } })
  for (const copy of copies) tools.audit({ action: 'shipping.wrongPaperOff', recordType: 'Shipment', recordId: copy.recordId, ...placeOf(shipments, copy.recordId), after: { fileId: copy.id } })

  const left = shipments.filter((row) => (SHIPPED as readonly string[]).includes(row.status) && !here.has(row.id))
  const piecesOf = (id: string) => goods.pieces(id, source.paperOf)
  // The same content may be the paper of other goods: only shipments with goods of this paper.
  const withIt = left.filter((row) => piecesOf(row.id) > 0)
  const seen = withIt.filter((row) => can(actor, SHIPPING_VIEW, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }))
  return { copies: copies.map((copy) => copy.id), wentOut: { shipments: seen.map((row) => ({ id: row.id, number: row.number, pieces: piecesOf(row.id) })), others: withIt.length - seen.length } }
}

/** The paper is in force again: its copies come back too, on the shipments that are still here. */
export async function putCopiesBackInCommand(tools: Tools, copyIds: readonly string[]): Promise<void> {
  if (copyIds.length === 0) return
  const found = await paperCopies(tools, { id: { in: [...copyIds] } }, 'REMOVED')
  const ids = [...new Set(found.map((copy) => copy.recordId))].sort()
  for (const id of ids) await lockShipmentDocuments(tools.tx, tenantOf(tools.context), id)
  const here = await hereAmong(tools, ids)
  const shipments = ids.length === 0 ? [] : await tools.tx.shipment.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, siteId: true } })
  // One copy of each content: another paper with the same content may have put its own on meanwhile.
  const there = new Set((found.length === 0 ? [] : await tools.tx.storedFile.findMany({ where: { recordType: 'Shipment', recordId: { in: ids }, sha256: { in: found.map((copy) => copy.sha256) }, status: 'AVAILABLE' }, select: { recordId: true, sha256: true } })).map((copy) => `${copy.recordId} ${copy.sha256}`))
  for (const copy of found) {
    if (!here.has(copy.recordId) || there.has(`${copy.recordId} ${copy.sha256}`)) continue
    await tools.tx.storedFile.update({ where: { id: copy.id }, data: { status: 'AVAILABLE', updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'shipping.paperOnAgain', recordType: 'Shipment', recordId: copy.recordId, ...placeOf(shipments, copy.recordId), after: { fileId: copy.id } })
  }
}

const placeOf = (shipments: readonly { readonly id: string; readonly companyId: string; readonly siteId: string }[], id: string) => {
  const row = shipments.find((entry) => entry.id === id)!
  return { companyId: row.companyId, siteId: row.siteId }
}
