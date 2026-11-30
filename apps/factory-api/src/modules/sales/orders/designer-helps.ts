import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTx } from '../../../core/command'
import { ORDER_RECORD, REQUEST_RECORD } from './on-the-order'

/**
 * owr-s2-1 (owr- "orders, both doors"; R5 P15 "Designer helps", P4 the portal order's `design: 'HELP'`; the office sheet's "With the
 * designer", owb-of1): the ONE rule of "a factory designer helps with this order" —
 *
 *   followed   the customer's Factory designer or backup (PortalSettings.factoryDesignerId / factoryDesignerBackupId of the record's
 *              party) follows it: a RecordFollower row (any reason, muted too) on the order or on the request it came from; a Draft
 *              or Sent order (a request) on itself. "Give to the designer" (of1) writes such a row.
 *   approved   an order whose NEWEST design approval (PROOF or ARTWORK on the order or one of its lines, withdrawn ones aside) is
 *              APPROVED or APPROVED_WITH_CHANGES: the design is done, so nobody "helps" any more (the office sheet's
 *              `design !== 'APPROVED'`).
 *
 * Read with the caller's client in the TENANT's scope, for records the caller already walled (the portal: its party's own rows,
 * found by the partner read; the office: the rows its scope lists). Answers ids only — never who the designer is.
 */

type Client = FactoryClient | CommandTx

const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => isUuid(value)))]

/** A record the answer is about: its own id, its customer, and the follow rows that count for it. */
export interface DesignerRecord {
  /** The id the answer names (an order's, or a request's). */
  readonly id: string
  readonly partyId: string
  /** The SalesOrder whose follow counts (an order: itself; a request: null). */
  readonly orderId: string | null
  /** The PortalOrderRequests whose follow counts (an order: the requests it came from; a request: itself). */
  readonly requestIds: readonly string[]
}

/** The ids of the records the customer's Factory designer (or backup) follows (see the file's head). */
export async function designerFollowed(client: Client, records: readonly DesignerRecord[]): Promise<Set<string>> {
  const out = new Set<string>()
  const parties = unique(records.map((record) => record.partyId))
  if (parties.length === 0) return out
  const slots = await client.portalSettings.findMany({ where: { partyId: { in: parties } }, select: { partyId: true, factoryDesignerId: true, factoryDesignerBackupId: true } })
  const designersOf = new Map(slots.map((slot) => [slot.partyId, unique([slot.factoryDesignerId, slot.factoryDesignerBackupId])]))
  const designers = unique([...designersOf.values()].flat())
  if (designers.length === 0) return out
  const orderIds = unique(records.map((record) => record.orderId))
  const requestIds = unique(records.flatMap((record) => record.requestIds))
  const which = [...(orderIds.length > 0 ? [{ recordType: ORDER_RECORD, recordId: { in: orderIds } }] : []), ...(requestIds.length > 0 ? [{ recordType: REQUEST_RECORD, recordId: { in: requestIds } }] : [])]
  if (which.length === 0) return out
  const follows = await client.recordFollower.findMany({ where: { userId: { in: designers }, OR: which }, select: { recordType: true, recordId: true, userId: true } })
  for (const record of records) {
    const mine = designersOf.get(record.partyId) ?? []
    const followed = follows.some(
      (follow) => mine.includes(follow.userId) && ((follow.recordType === ORDER_RECORD && follow.recordId === record.orderId) || (follow.recordType === REQUEST_RECORD && record.requestIds.includes(follow.recordId))),
    )
    if (followed) out.add(record.id)
  }
  return out
}

/** The orders whose newest design approval (PROOF or ARTWORK on the order or a line of it, not withdrawn) is approved. */
export async function designApprovedOf(client: Client, orderIds: readonly string[]): Promise<Set<string>> {
  const ids = unique(orderIds)
  const out = new Set<string>()
  if (ids.length === 0) return out
  const lines = await client.salesOrderLine.findMany({ where: { orderId: { in: ids } }, select: { id: true, orderId: true } })
  const orderOfLine = new Map(lines.map((line) => [line.id, line.orderId]))
  const approvals = await client.approvalRequest.findMany({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: [{ recordType: 'SalesOrder', recordId: { in: ids } }, ...(lines.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }] : [])] },
    select: { recordType: true, recordId: true, status: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const seen = new Set<string>()
  for (const approval of approvals) {
    const orderId = approval.recordType === 'SalesOrder' ? approval.recordId : orderOfLine.get(approval.recordId)
    if (!orderId || seen.has(orderId)) continue
    seen.add(orderId)
    if (approval.status === 'APPROVED' || approval.status === 'APPROVED_WITH_CHANGES') out.add(orderId)
  }
  return out
}

/** "A factory designer helps": followed by the customer's designer, and (an order) its design not approved yet. */
export async function designerHelpsOf(client: Client, records: readonly DesignerRecord[]): Promise<Set<string>> {
  const followed = await designerFollowed(client, records)
  if (followed.size === 0) return followed
  const orders = records.filter((record) => followed.has(record.id) && record.orderId !== null && record.orderId === record.id).map((record) => record.id)
  const approved = await designApprovedOf(client, orders)
  return new Set([...followed].filter((id) => !approved.has(id)))
}
