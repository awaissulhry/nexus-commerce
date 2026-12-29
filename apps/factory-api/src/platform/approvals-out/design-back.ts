import type { FactoryClient } from '@nexus/factory-db'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { isAboutTheSame, lastWordFor } from '@nexus/factory-domain/production/print-start/about'
import { undoReverseRefusal, type UndoReverseRefusal } from '@nexus/factory-domain/production-brand/override'
import type { CommandTx } from '../../core/command'
import { readDesigns } from '../../modules/production/print-start/design-facts'
import { designMade, productsOf } from '../../modules/sales/orders/design-made'
import { orderDesignRecords } from '../../modules/sales/orders/design-records'
import { RECORD, type PartnerRow } from './store'

/** Whether a customer's answer about the design of an order, taken back by the office, can count again. Read by its own act (./reverse-undo.ts) and by every page that shows the answer. */

type Client = FactoryClient | CommandTx
type About = Pick<PartnerRow, 'id' | 'kind' | 'recordType' | 'recordId' | 'partyId' | 'reversedAt'>

/** The order a design was asked about, and the one line of it; null: it is no order yet. */
export async function orderOfDesign(db: Client, row: Pick<PartnerRow, 'recordType' | 'recordId'>): Promise<{ readonly orderId: string | null; readonly lineId: string | null }> {
  if (row.recordType === 'SalesOrder') return { orderId: row.recordId, lineId: null }
  if (row.recordType === 'SalesOrderLine') return { orderId: (await db.salesOrderLine.findUnique({ where: { id: row.recordId }, select: { orderId: true } }))?.orderId ?? null, lineId: row.recordId }
  return { orderId: (await db.portalOrderRequest.findUnique({ where: { id: row.recordId }, select: { salesOrderId: true } }))?.salesOrderId ?? null, lineId: null }
}

/** Whether the customer was asked about the same product after their answer was taken back: about another product of the order says nothing about this one. */
async function askedSince(db: Client, row: About): Promise<boolean> {
  if (row.reversedAt === null) return false
  const { orderId } = await orderOfDesign(db, row)
  const where = orderId ? (await orderDesignRecords(db, [orderId])).where : [{ recordType: row.recordType, recordId: row.recordId }]
  const newer = await db.approvalRequest.findMany({ where: { id: { not: row.id }, kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, createdAt: { gt: row.reversedAt }, OR: where }, select: { id: true } })
  if (newer.length === 0) return false
  return orderId === null || isAboutTheSame((await readDesigns(db, orderId)).facts, row.id, newer.map(({ id }) => id))
}

/** Whether a second person granted the taking back: then one alone never undoes it, also when the customer's switch is off since. */
async function wasGranted(db: Client, requestId: string): Promise<boolean> {
  const act = await db.auditLog.findFirst({ where: { action: 'approvalsOut.reverse', recordType: RECORD, recordId: requestId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  return typeof ((act?.after ?? {}) as { readonly grantedById?: unknown }).grantedById === 'string'
}

/** Why it stays taken back; null: it can count again. */
export async function undoRefusalOf(db: Client, row: About): Promise<UndoReverseRefusal | null> {
  const known = { kind: row.kind as ApprovalKind, recordType: row.recordType, reversedAt: row.reversedAt }
  // Only the design of an order that was taken back needs a look at the others.
  return undoReverseRefusal({ ...known, twoPeople: false, askedSince: false }) ?? undoReverseRefusal({ ...known, twoPeople: (await fourEyesOf(db, row.partyId)) || (await wasGranted(db, row.id)), askedSince: await askedSince(db, row) })
}

export interface AboutProducts {
  /** The products of which each question is the last word, by the question; null: all of them. None: a newer question took its place. */
  readonly productsOf: (requestId: string) => readonly { readonly line: number; readonly name: string }[] | null
}
/** Of which products each question about a design of an order is the last word. Null: there is one question only, or no order yet: it is about all. */
export async function lastWordsOf(db: Client, orderId: string, rows: readonly Pick<PartnerRow, 'id' | 'kind' | 'status'>[]): Promise<AboutProducts | null> {
  if (rows.filter((row) => (row.kind === 'ARTWORK' || row.kind === 'PROOF') && row.status !== 'WITHDRAWN').length < 2) return null
  const read = await readDesigns(db, orderId)
  if (read.lines.length === 0) return null
  const products = await productsOf(db, read, read.lines.map((line) => line.id))
  return {
    productsOf: (requestId) => {
      const ids = lastWordFor(read.facts, requestId)
      return ids.length === read.lines.length ? null : products.filter((product) => ids.includes(product.id)).map(({ line, name }) => ({ line, name }))
    },
  }
}

/** What was made with the design this question was about (sales/orders/design-made); null: it is no order yet. */
export async function madeOf(db: Client, row: Pick<PartnerRow, 'id' | 'recordType' | 'recordId'>) {
  const { orderId } = await orderOfDesign(db, row)
  if (orderId === null) return null
  const { printedAt, papers, cut } = await designMade(db, orderId, row.id)
  return { printedAt: printedAt ? toUtcIso(printedAt) : null, papers: [...papers], cut: cut.map((line) => ({ ...line })) }
}

/** The customer's second-person switch (its limits card; PortalSettings is the office's, its row id is the party's). */
export async function fourEyesOf(client: Client, partyId: string): Promise<boolean> {
  const row = await client.portalSettings.findUnique({ where: { id: partyId }, select: { partyId: true, overrideFourEyes: true } })
  return row !== null && row.partyId === partyId && row.overrideFourEyes
}
