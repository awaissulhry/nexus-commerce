import type { FactoryClient } from '@nexus/factory-db'
import { acceptedAndNow, waitingChanges, type SavedChange } from '@nexus/factory-domain/sales/amendments/waiting'
import type { OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import { isCustomersPrice } from '@nexus/factory-domain/sales/brand-prices/match'
import { priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import type { OrderRow } from './store'

/**
 * The changes of an order the customer has not accepted yet, with what it was asked about them (factory-domain sales/amendments/waiting
 * says which, and whether anything is left of them), and which lines stand at the customer's own price. Read only, a LEAF: the
 * re-acceptance page (./reacceptance.ts) and the step that asks again (./ask-again.ts) read the same, so the customer reads what it is
 * asked about. The amendment rows are the truth; the order's audit rows add when it stopped waiting without an answer.
 */

type Reader = FactoryClient | CommandTx

/** The audit action of an order that stopped waiting because nothing was left to accept (./ask-again.ts). */
export const NOTHING_LEFT_ACTION = 'orders.nothingLeftToAccept'

const CHANGE_COLUMNS = {
  id: true,
  revision: true,
  reason: true,
  before: true,
  after: true,
  reacceptanceNeeded: true,
  // B-W2b-309 (SAL-219, SAL-221): a priced change's parts, its fee and its extra deposit, shown to the customer.
  priceDeltaLines: true,
  feeAmount: true,
  depositRequestId: true,
} as const

export type ChangeRow = SavedChange & { readonly id: string; readonly reason: string; readonly priceDeltaLines: unknown; readonly depositRequestId: string | null }

interface Saved {
  readonly changes: readonly ChangeRow[]
  readonly settled: readonly number[]
  readonly putBacks: readonly { readonly revision: number; readonly by: number }[]
}

/** Every saved change of an order, the versions at which it stopped waiting (accepted, or nothing left), and what was put back by which. */
async function savedOf(db: Reader, orderId: string): Promise<Saved> {
  const rows = await db.salesOrderAmendment.findMany({ where: { orderId }, orderBy: { revision: 'asc' }, select: CHANGE_COLUMNS })
  const asks = await db.approvalRequest.findMany({ where: { recordType: 'SalesOrderAmendment', recordId: { in: rows.map((row) => row.id) }, kind: 'REVISED_ORDER' }, select: { recordId: true, status: true } })
  const acts = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: orderId, action: { in: ['orders.putBackChange', NOTHING_LEFT_ACTION] } }, select: { action: true, after: true } })
  const asked = new Set(asks.map((ask) => ask.recordId))
  const saidYes = new Set(asks.filter((ask) => ask.status === 'APPROVED' || ask.status === 'APPROVED_WITH_CHANGES').map((ask) => ask.recordId))
  const settled = rows.filter((row) => saidYes.has(row.id)).map((row) => row.revision)
  const putBacks: { revision: number; by: number }[] = []
  for (const act of acts) {
    const after = (act.after ?? {}) as Record<string, unknown>
    if (act.action === 'orders.putBackChange') {
      if (typeof after.revision !== 'number' || typeof after.putBackRevision !== 'number') continue
      putBacks.push({ revision: after.revision, by: after.putBackRevision })
      if (after.reacceptanceCleared === true) settled.push(after.putBackRevision)
    } else if (typeof after.revision === 'number') settled.push(after.revision)
  }
  const changes = rows.map((row): ChangeRow => ({ ...row, before: row.before as unknown as OrderSnapshot, after: row.after as unknown as OrderSnapshot, asked: asked.has(row.id) }))
  return { changes, settled, putBacks }
}

/** The waiting changes of an order (as of its version `upTo`), and those of them put back by then. */
export async function waitingChangesOf(db: Reader, orderId: string, upTo?: number): Promise<{ readonly waiting: ChangeRow[]; readonly putBack: ReadonlySet<number> }> {
  const { changes, settled, putBacks } = await savedOf(db, orderId)
  return { waiting: waitingChanges(changes, settled, upTo), putBack: new Set(putBacks.filter((row) => upTo === undefined || row.by <= upTo).map((row) => row.revision)) }
}

/** What each ask named when it was asked (the re-acceptance adapter's onAsked): the versions its page shows, by request id. */
export const ASKED_FOR_ACTION = 'orders.yesAskedFor'
export async function namedByAsk(db: Reader, orderId: string): Promise<ReadonlyMap<string, readonly number[]>> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: orderId, action: ASKED_FOR_ACTION }, select: { after: true } })
  return new Map(rows.flatMap(({ after }) => {
    const { approvalRequestId, names } = (after ?? {}) as Record<string, unknown>
    return typeof approvalRequestId === 'string' && Array.isArray(names) ? [[approvalRequestId, names.filter((name): name is number => typeof name === 'number')] as const] : []
  }))
}

/**
 * The changes (amendment ids) the customer accepted: with each yes the ones its ask named (kept at the ask, so a page shown before this
 * rule, which named its own version only, never counts for more), and without that row its own version alone. Money hangs on it: a
 * change's fee is owed once it is here.
 */
export async function acceptedChangesOf(db: Reader, orderId: string): Promise<ReadonlySet<string>> {
  const rows = await db.salesOrderAmendment.findMany({ where: { orderId }, select: { id: true, revision: true } })
  const yeses = await db.approvalRequest.findMany({ where: { recordType: 'SalesOrderAmendment', recordId: { in: rows.map((row) => row.id) }, kind: 'REVISED_ORDER', status: { in: ['APPROVED', 'APPROVED_WITH_CHANGES'] } }, select: { id: true, recordId: true } })
  const named = await namedByAsk(db, orderId)
  return new Set(yeses.flatMap((yes) => [yes.recordId, ...rows.filter((row) => named.get(yes.id)?.includes(row.revision)).map((row) => row.id)]))
}

/** The waiting changes of an order, what was put back of them, and which of its lines stand at the customer's own price. */
export async function waitingWithPrices(db: Reader, order: Pick<OrderRow, 'id' | 'currency' | 'taxMode'>) {
  const changes = await waitingChangesOf(db, order.id)
  return { ...changes, theirs: await theirOwnPrices(db, order, acceptedAndNow(changes.waiting)?.now.lines ?? []) }
}

/** The asks still open on any version of the order. */
export async function openRevisedAsks(db: Reader, orderId: string): Promise<{ readonly id: string; readonly recordId: string }[]> {
  const amendments = await db.salesOrderAmendment.findMany({ where: { orderId }, select: { id: true } })
  return db.approvalRequest.findMany({ where: { recordType: 'SalesOrderAmendment', recordId: { in: amendments.map((row) => row.id) }, kind: 'REVISED_ORDER', status: 'OPEN' }, select: { id: true, recordId: true } })
}

/**
 * The lines whose price is the one the customer typed for them in its portal (never one we typed for it: `CUSTOMER_PO`, `OFFICE`). Its
 * price is net, so on an order priced with VAT included nothing counts; nor on a line whose sizes have prices of their own.
 */
export async function theirOwnPrices(
  db: Reader,
  order: Pick<OrderRow, 'currency' | 'taxMode'>,
  lines: readonly { readonly id: string; readonly quantity: number; readonly unitPrice: string; readonly sizes: readonly { readonly unitPrice: unknown }[] }[],
): Promise<ReadonlySet<string>> {
  const plain = priceBasisOf(order.taxMode) === 'NET' ? lines.filter((line) => line.sizes.every((size) => size.unitPrice === null)) : []
  if (plain.length === 0) return new Set()
  const rows = await db.orderBrandPrice.findMany({ where: { salesOrderLineId: { in: plain.map((line) => line.id) }, source: 'PORTAL' }, select: { salesOrderLineId: true, unitPrice: true, netAmount: true, currency: true } })
  const theirs = new Map(rows.map((row) => [row.salesOrderLineId, { ...row, unitPrice: row.unitPrice?.toString() ?? null }]))
  return new Set(plain.flatMap((line) => {
    const row = theirs.get(line.id)
    return row && isCustomersPrice(row, { unitPrice: line.unitPrice, pieces: line.quantity, currency: order.currency }) ? [line.id] : []
  }))
}
