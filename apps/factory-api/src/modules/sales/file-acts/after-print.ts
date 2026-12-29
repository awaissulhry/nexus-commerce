import type { FactoryClient } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { PORTAL_FILE_PUT_BACK_ACTION, PORTAL_FILE_REMOVED_ACTION, PORTAL_FILE_REPLACED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { CUSTOMER_FILE_ACTS, type CustomerFileAct } from '@nexus/factory-domain/sales/orders/change-notes'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { officeOrder } from '../orders/moves'
import { ordersReader } from '../orders/access'

/**
 * s3-files (owner round 2026-12-17, N31; contract § 5): the order read's `customerFileChangedAfterPrint` — the newest change the customer
 * made from its portal to a file of a PRINTED, open order (replace, remove, put back: the person's own audit row with `afterPrint`),
 * when it is newer than the office's last "Seen" (`POST /sales/orders/:orderId/file-change-seen`, an `orders.fileChangeSeen` audit row
 * on the order). Null: none, or seen. A priced file is named only to a reader who sees prices (else "a file": no name).
 *
 * s3-after-print (plan § 2, N11 "after Print"): the notice on Files and Overview and the orders list's chip "File changed after print" read
 * the SAME rule (unseenChangesIn), only for a reader who may read the order's files (files.read there). The chip names no file.
 */

type Reader = FactoryClient | CommandTx

export const FILE_CHANGE_SEEN_ACTION = 'orders.fileChangeSeen'

/** The order's own row of a file the customer added (../portal-orders/order-files-write.ts): with `afterPrint` when it is a new design on a line of a printed order. */
export const ORDER_FILE_ADDED_ACTION = 'portalOrders.addFile'

const ACT_OF: Readonly<Record<string, CustomerFileAct>> = Object.freeze({
  [ORDER_FILE_ADDED_ACTION]: 'ADDED',
  [PORTAL_FILE_REPLACED_ACTION]: 'REPLACED',
  [PORTAL_FILE_REMOVED_ACTION]: 'REMOVED',
  [PORTAL_FILE_PUT_BACK_ACTION]: 'PUT_BACK',
})

export interface FileChangeAfterPrint {
  readonly at: string
  readonly act: CustomerFileAct
  readonly fileId: string
  readonly fileName: string | null
  readonly by: string | null
}

interface OrderScope {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
}

/** The newest change of each of these orders that is newer than its last "Seen" (three reads for them all, never one per order). */
async function unseenChangesIn(db: Reader, orderIds: readonly string[]): Promise<Map<string, { readonly at: Date; readonly action: string; readonly recordId: string; readonly actorId: string }>> {
  const newest = new Map<string, { readonly at: Date; readonly action: string; readonly recordId: string; readonly actorId: string }>()
  if (orderIds.length === 0) return newest
  const changes = await db.auditLog.findMany({
    // The customer's act is written on the file (acts.ts portalPersonRow): its record type keeps this read on the audit log's index.
    where: { recordType: 'StoredFile', action: { in: Object.keys(ACT_OF) }, audience: { in: ['PARTNER', 'LINK'] }, AND: [{ after: { path: ['afterPrint'], equals: true } }, { OR: orderIds.map((id) => ({ after: { path: ['orderId'], equals: id } })) }] },
    select: { at: true, action: true, recordId: true, actorId: true, after: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
  })
  for (const { after, ...change } of changes) {
    const orderId = (after as { readonly orderId?: unknown } | null)?.orderId
    if (typeof orderId === 'string' && !newest.has(orderId)) newest.set(orderId, change)
  }
  // A new design is written on the order (the file is new: there was nothing to replace).
  const added = await db.auditLog.findMany({
    where: { recordType: 'SalesOrder', recordId: { in: [...orderIds] }, action: ORDER_FILE_ADDED_ACTION, audience: { in: ['PARTNER', 'LINK'] }, after: { path: ['afterPrint'], equals: true } },
    select: { at: true, action: true, recordId: true, actorId: true, after: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
  })
  for (const { after, recordId: orderId, ...change } of added) {
    const fileId = (after as { readonly fileId?: unknown } | null)?.fileId
    const known = newest.get(orderId)
    if (typeof fileId === 'string' && (!known || change.at > known.at)) newest.set(orderId, { ...change, recordId: fileId })
  }
  if (newest.size === 0) return newest
  const seen = await db.auditLog.groupBy({ by: ['recordId'], where: { action: FILE_CHANGE_SEEN_ACTION, recordType: 'SalesOrder', recordId: { in: [...newest.keys()] } }, _max: { at: true } })
  for (const row of seen) if (row._max.at && row._max.at >= newest.get(row.recordId)!.at) newest.delete(row.recordId)
  return newest
}

/** The orders list: which of these orders have a change nobody of the office has seen yet (the chip; no name, no number). */
export async function filesChangedAfterPrintIn(db: Reader, orders: readonly OrderScope[], viewer: Actor): Promise<ReadonlySet<string>> {
  return new Set((await unseenChangesIn(db, orders.filter((order) => can(viewer, FILES_READ, { companyId: order.companyId, partyId: order.partyId })).map((order) => order.id))).keys())
}

/** The order read: the change itself, for the notice on Overview and Files. */
export async function fileChangeAfterPrintOf(db: Reader, order: OrderScope, viewer: Actor | null): Promise<FileChangeAfterPrint | null> {
  if (!viewer || !can(viewer, FILES_READ, { companyId: order.companyId, partyId: order.partyId })) return null
  const change = (await unseenChangesIn(db, [order.id])).get(order.id)
  if (!change) return null
  const act = ACT_OF[change.action]
  if (!act || !(CUSTOMER_FILE_ACTS as readonly string[]).includes(act)) return null
  const file = await db.storedFile.findUnique({ where: { id: change.recordId }, select: { originalName: true, priced: true } })
  const person = await db.user.findUnique({ where: { id: change.actorId }, select: { displayName: true } })
  return { at: toUtcIso(change.at), act, fileId: change.recordId, fileName: file && (!file.priced || seesPrices(viewer)) ? file.originalName : null, by: person?.displayName ?? null }
}

/** POST /sales/orders/:orderId/file-change-seen — the office saw the customer's change (the notice goes, for everyone of the office). */
export async function seeFileChange(caller: CommandCaller, orderId: string, idempotencyKey?: string): Promise<{ ok: true }> {
  const order = await officeOrder(ordersReader(caller), orderId)
  await command(caller, { name: FILE_CHANGE_SEEN_ACTION, idempotencyKey, input: { orderId } }, async (tools) => {
    tools.audit({ action: FILE_CHANGE_SEEN_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId })
    return null
  })
  return { ok: true }
}
