import type { FactoryClient } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { Actor } from '@nexus/factory-domain/core/permissions'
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
 */

type Reader = FactoryClient | CommandTx

export const FILE_CHANGE_SEEN_ACTION = 'orders.fileChangeSeen'

const ACT_OF: Readonly<Record<string, CustomerFileAct>> = Object.freeze({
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

export async function fileChangeAfterPrintOf(db: Reader, orderId: string, viewer: Actor | null): Promise<FileChangeAfterPrint | null> {
  if (!viewer) return null
  const change = await db.auditLog.findFirst({
    where: { action: { in: Object.keys(ACT_OF) }, audience: { in: ['PARTNER', 'LINK'] }, AND: [{ after: { path: ['orderId'], equals: orderId } }, { after: { path: ['afterPrint'], equals: true } }] },
    select: { at: true, action: true, recordId: true, actorId: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
  })
  if (!change) return null
  const seen = await db.auditLog.findFirst({ where: { action: FILE_CHANGE_SEEN_ACTION, recordType: 'SalesOrder', recordId: orderId, at: { gte: change.at } }, select: { id: true } })
  if (seen) return null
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
