import type { FactoryClient } from '@nexus/factory-db'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { undoReverseRefusal, type UndoReverseRefusal } from '@nexus/factory-domain/production-brand/override'
import type { CommandTx } from '../../core/command'
import { orderDesignRecords } from '../../modules/sales/orders/design-records'
import type { PartnerRow } from './store'

/** Whether a customer's answer about the design of an order, taken back by the office, can count again. Read by its own act (./reverse-undo.ts) and by every page that shows the answer. */

type Client = FactoryClient | CommandTx
type About = Pick<PartnerRow, 'id' | 'kind' | 'recordType' | 'recordId' | 'partyId' | 'reversedAt'>

/** The order a design was asked about, and the one line of it; null: it is no order yet. */
export async function orderOfDesign(db: Client, row: Pick<PartnerRow, 'recordType' | 'recordId'>): Promise<{ readonly orderId: string | null; readonly lineId: string | null }> {
  if (row.recordType === 'SalesOrder') return { orderId: row.recordId, lineId: null }
  if (row.recordType === 'SalesOrderLine') return { orderId: (await db.salesOrderLine.findUnique({ where: { id: row.recordId }, select: { orderId: true } }))?.orderId ?? null, lineId: row.recordId }
  return { orderId: (await db.portalOrderRequest.findUnique({ where: { id: row.recordId }, select: { salesOrderId: true } }))?.salesOrderId ?? null, lineId: null }
}

/** Whether the customer was asked about a design of the same order after their answer was taken back. */
async function askedSince(db: Client, row: About): Promise<boolean> {
  if (row.reversedAt === null) return false
  const { orderId } = await orderOfDesign(db, row)
  const where = orderId ? (await orderDesignRecords(db, [orderId])).where : [{ recordType: row.recordType, recordId: row.recordId }]
  return (await db.approvalRequest.findFirst({ where: { id: { not: row.id }, kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, createdAt: { gt: row.reversedAt }, OR: where }, select: { id: true } })) !== null
}

/** Why it stays taken back; null: it can count again. */
export async function undoRefusalOf(db: Client, row: About): Promise<UndoReverseRefusal | null> {
  const known = { kind: row.kind as ApprovalKind, recordType: row.recordType, reversedAt: row.reversedAt }
  // Only the design of an order that was taken back needs a look at the others.
  return undoReverseRefusal({ ...known, twoPeople: false, askedSince: false }) ?? undoReverseRefusal({ ...known, twoPeople: await fourEyesOf(db, row.partyId), askedSince: await askedSince(db, row) })
}

/** The customer's second-person switch (its limits card; PortalSettings is the office's, its row id is the party's). */
export async function fourEyesOf(client: Client, partyId: string): Promise<boolean> {
  const row = await client.portalSettings.findUnique({ where: { id: partyId }, select: { partyId: true, overrideFourEyes: true } })
  return row !== null && row.partyId === partyId && row.overrideFourEyes
}
