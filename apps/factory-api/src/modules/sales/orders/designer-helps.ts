import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTx } from '../../../core/command'
import { ORDER_RECORD, REQUEST_RECORD } from './on-the-order'
import { yesesForBefore } from '../../../platform/approvals-out/picture-before'
import { orderDesignRecords } from './design-records' // owr-s1-r5-2

/** The office gave the graphics of an order to a person (./designer.ts, its audit row). */
export const GRAPHICS_HELP_GIVEN = 'orders.designer.give'

/**
 * owr-s2-1 (owr- "orders, both doors"; R5 P15 "Designer helps", P4 the portal order's `design: 'HELP'`; the office sheet's "With the
 * designer", owb-of1): the ONE rule of "a factory designer helps with this order" —
 *
 *   followed   the customer's Factory designer or backup (PortalSettings.factoryDesignerId / factoryDesignerBackupId of the record's
 *              party) follows it: a RecordFollower row (any reason, muted too) on the order or on the request it came from; a Draft
 *              or Sent order (a request) on itself. "Give to the designer" (of1) writes such a row.
 *   given      or another person the office gave the graphics to (its audit row `orders.designer.give`), while they follow it.
 *   approved   an order whose NEWEST design approval (PROOF or ARTWORK on the order or one of its lines, withdrawn ones aside) is
 *              APPROVED or APPROVED_WITH_CHANGES: the design is done, so nobody "helps" any more (the office sheet's
 *              `design !== 'APPROVED'`).
 *   settled    an order whose garments are all printed and in work, all made, or that left: nobody draws for it any more, so nobody "helps", until
 *              the office gives its graphics to somebody again after that (designSettledOf).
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

/** The designers ON one Draft or Sent order (its customer's own, or one it was given to; still following it), the newest give first, each with since when. */
export async function designersOn(client: Client, record: { readonly partyId: string; readonly requestIds: readonly string[] }): Promise<{ readonly userId: string; readonly since: Date }[]> {
  const which = { recordType: REQUEST_RECORD, recordId: { in: [...record.requestIds] } }
  const slot = await client.portalSettings.findFirst({ where: { partyId: record.partyId }, select: { factoryDesignerId: true, factoryDesignerBackupId: true } })
  const gives = await client.auditLog.findMany({ where: { action: GRAPHICS_HELP_GIVEN, ...which }, orderBy: { at: 'desc' }, select: { after: true, at: true } })
  const givenAt = new Map<string, Date>()
  for (const give of gives) {
    const userId = ((give.after ?? {}) as { userId?: string }).userId
    if (userId && !givenAt.has(userId)) givenAt.set(userId, give.at)
  }
  const designers = unique([...givenAt.keys(), slot?.factoryDesignerId ?? null, slot?.factoryDesignerBackupId ?? null])
  if (designers.length === 0) return []
  const follows = await client.recordFollower.findMany({ where: { userId: { in: designers }, ...which }, select: { userId: true, createdAt: true } })
  return designers.flatMap((userId) => {
    const follow = follows.find((row) => row.userId === userId)
    return follow ? [{ userId, since: givenAt.get(userId) ?? follow.createdAt }] : []
  })
}

/** The states of an order whose garments are all made, or that left: there is nothing left to draw. */
const MADE_OR_LEFT = ['READY', 'SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const

/**
 * Of these orders, the ones whose design is settled, and since when: every garment line of it stands on a printed work order (set at the
 * release, "Print and start"; a repair makes no design), or all of it is made or left (null: whatever was given before says nothing any
 * more). The newest print of a line counts. A first piece is made to ask the customer: it settles its line from their yes on, never before.
 * One line that is not printed keeps the order open: its design may still be drawn.
 */
export async function designSettledOf(client: Client, orderIds: readonly string[]): Promise<Map<string, Date | null>> {
  const out = new Map<string, Date | null>()
  const ids = unique(orderIds)
  if (ids.length === 0) return out
  const orders = await client.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, lines: { where: { kind: { not: 'FEE' }, closedShortAt: null }, select: { id: true } } } })
  const printed = await client.workOrderSize.findMany({
    where: {
      salesOrderLine: { is: { orderId: { in: ids } } },
      workOrder: { is: { kind: { not: 'REPAIR' }, status: { not: 'CANCELLED' }, releasedAt: { not: null }, OR: [{ firstPieces: { none: {} } }, { firstPieces: { some: { state: 'SAID_YES' } } }] } },
    },
    select: { salesOrderLineId: true, workOrder: { select: { releasedAt: true, firstPieces: { where: { state: 'SAID_YES' }, select: { answeredAt: true } } } } },
  })
  const since = new Map<string, number>()
  for (const { salesOrderLineId: lineId, workOrder } of printed) {
    if (!lineId || !workOrder.releasedAt) continue
    const at = Math.max(workOrder.releasedAt.getTime(), ...workOrder.firstPieces.map((piece) => piece.answeredAt?.getTime() ?? 0))
    since.set(lineId, Math.max(at, since.get(lineId) ?? 0))
  }
  for (const order of orders) {
    if ((MADE_OR_LEFT as readonly string[]).includes(order.status)) out.set(order.id, null)
    else if (order.lines.length > 0 && order.lines.every((line) => since.has(line.id))) out.set(order.id, new Date(Math.max(...order.lines.map((line) => since.get(line.id)!))))
  }
  return out
}

/** The ids of the records the customer's Factory designer (or backup), or a person the office gave the graphics to, follows (see the head). */
export async function designerFollowed(client: Client, records: readonly DesignerRecord[]): Promise<Set<string>> {
  const out = new Set<string>()
  const parties = unique(records.map((record) => record.partyId))
  if (parties.length === 0) return out
  const slots = await client.portalSettings.findMany({ where: { partyId: { in: parties } }, select: { partyId: true, factoryDesignerId: true, factoryDesignerBackupId: true } })
  const designersOf = new Map(slots.map((slot) => [slot.partyId, unique([slot.factoryDesignerId, slot.factoryDesignerBackupId])]))
  const orderIds = unique(records.map((record) => record.orderId))
  const requestIds = unique(records.flatMap((record) => record.requestIds))
  const which = [...(orderIds.length > 0 ? [{ recordType: ORDER_RECORD, recordId: { in: orderIds } }] : []), ...(requestIds.length > 0 ? [{ recordType: REQUEST_RECORD, recordId: { in: requestIds } }] : [])]
  if (which.length === 0) return out
  const gives = await client.auditLog.findMany({ where: { action: GRAPHICS_HELP_GIVEN, OR: which }, select: { recordType: true, recordId: true, after: true, at: true } })
  const givenTo = (row: { readonly after: unknown }): string | null => ((row.after ?? {}) as { userId?: string }).userId ?? null
  const designers = unique([...[...designersOf.values()].flat(), ...gives.map(givenTo)])
  if (designers.length === 0) return out
  const follows = await client.recordFollower.findMany({ where: { userId: { in: designers }, OR: which }, select: { recordType: true, recordId: true, userId: true } })
  const settled = await designSettledOf(client, records.flatMap((record) => (record.orderId !== null && record.orderId === record.id ? [record.id] : [])))
  for (const record of records) {
    const ofIt = (row: { readonly recordType: string | null; readonly recordId: string | null }) => (row.recordType === ORDER_RECORD && row.recordId === record.orderId) || (row.recordType === REQUEST_RECORD && row.recordId !== null && record.requestIds.includes(row.recordId))
    // Printed and in work, or gone: only a give after that counts.
    const until = record.orderId === record.id ? settled.get(record.id) : undefined
    const mine = until === undefined ? [...(designersOf.get(record.partyId) ?? []), ...gives.filter(ofIt).map(givenTo)] : gives.filter((give) => until !== null && give.at > until && ofIt(give)).map(givenTo)
    const followed = follows.some((follow) => mine.includes(follow.userId) && ofIt(follow))
    if (followed) out.add(record.id)
  }
  return out
}

/**
 * The orders whose newest design approval (PROOF or ARTWORK on the order or a line of it, not withdrawn) is approved — owr-s1-r5-2: or
 * on the Draft / Sent order it was confirmed from (./design-records.ts, read through).
 */
export async function designApprovedOf(client: Client, orderIds: readonly string[]): Promise<Set<string>> {
  const ids = unique(orderIds)
  const out = new Set<string>()
  if (ids.length === 0) return out
  const designRecords = await orderDesignRecords(client, ids)
  const approvals = await client.approvalRequest.findMany({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: designRecords.where },
    select: { id: true, kind: true, recordType: true, recordId: true, status: true, createdAt: true, reversedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const seen = new Set<string>()
  const yeses = new Map<string, (typeof approvals)[number]>()
  for (const approval of approvals) {
    const orderId = designRecords.orderOf(approval)
    if (!orderId || seen.has(orderId)) continue
    seen.add(orderId)
    // An answer that the office took back is none.
    if (approval.reversedAt === null && (approval.status === 'APPROVED' || approval.status === 'APPROVED_WITH_CHANGES')) yeses.set(orderId, approval)
  }
  // A yes for the picture before approves nothing of now.
  const before = await yesesForBefore(client, [...yeses.values()])
  for (const [orderId, approval] of yeses) if (!before.has(approval.id)) out.add(orderId)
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
