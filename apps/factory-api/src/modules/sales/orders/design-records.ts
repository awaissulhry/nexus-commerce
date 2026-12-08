import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * owr-s1-r5-2 (no-stops wave 3, S1 row 5 r5-2; plan-S1 § "Row 5"; prototype rec.js:90 "The work goes on. Your approval makes it
 * sure."): the records whose design approvals (ARTWORK, PROOF) are an order's OWN — the order, its lines and, carried at Confirm, the
 * Draft / Sent order it was confirmed from (its PortalOrderRequest: an ARTWORK the customer was asked before Confirm, r5-1).
 *
 * Read through, never rewritten: an approval stays on the record it was asked on (approvals are append-only; the request names no
 * order and none is moved); the order reads it as its own — its design state, what waits on the customer, the desk, the print — so it
 * never asks twice. ONE rule for every reader of an order's design approvals. It reads only Prisma types and the two tables (no import
 * loop: the approvals engine and production read it).
 */

type Client = FactoryClient | CommandTx

/** The Draft / Sent orders each of these orders was confirmed from: request id → order id (none: the order was made otherwise). */
export async function carriedRequestsOf(db: Client, orderIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(orderIds)]
  if (ids.length === 0) return new Map()
  const rows = await db.portalOrderRequest.findMany({ where: { salesOrderId: { in: ids } }, select: { id: true, salesOrderId: true } })
  return new Map(rows.flatMap((row) => (row.salesOrderId ? [[row.id, row.salesOrderId] as const] : [])))
}

/** The ApprovalRequest clause of the requests carried into an order (an ARTWORK only: r5-1 asks no other kind there); null: none. */
export const carriedWhere = (carried: ReadonlyMap<string, string>): Prisma.ApprovalRequestWhereInput | null =>
  carried.size === 0 ? null : { recordType: 'PortalOrderRequest', recordId: { in: [...carried.keys()] }, kind: 'ARTWORK' }

export interface OrderDesignRecords {
  /** The OR clauses of an ApprovalRequest read: the orders, their lines, the requests they were confirmed from. */
  readonly where: Prisma.ApprovalRequestWhereInput[]
  /** The order an approval of these records belongs to (null: not one of them). */
  readonly orderOf: (approval: { readonly recordType: string; readonly recordId: string }) => string | null
}

/**
 * The design records of these orders. `lines`: the orders' lines when the caller read them already (else read here); `onLines`
 * false: the orders and their requests only (a reader that never looked at a line's PROOF keeps not looking).
 */
export async function orderDesignRecords(db: Client, orderIds: readonly string[], options: { readonly lines?: readonly { readonly id: string; readonly orderId: string }[]; readonly onLines?: boolean } = {}): Promise<OrderDesignRecords> {
  const ids = [...new Set(orderIds)]
  if (ids.length === 0) return { where: [], orderOf: () => null }
  const onLines = options.onLines ?? true
  const lines = !onLines ? [] : (options.lines ?? (await db.salesOrderLine.findMany({ where: { orderId: { in: ids } }, select: { id: true, orderId: true } })))
  const orderOfLine = new Map(lines.map((line) => [line.id, line.orderId]))
  const carried = await carriedRequestsOf(db, ids)
  const fromRequests = carriedWhere(carried)
  const orders = new Set(ids)
  return {
    where: [{ recordType: 'SalesOrder', recordId: { in: ids } }, ...(lines.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }] : []), ...(fromRequests ? [fromRequests] : [])],
    orderOf: (approval) => {
      if (approval.recordType === 'SalesOrder') return orders.has(approval.recordId) ? approval.recordId : null
      if (approval.recordType === 'SalesOrderLine') return orderOfLine.get(approval.recordId) ?? null
      if (approval.recordType === 'PortalOrderRequest') return carried.get(approval.recordId) ?? null
      return null
    },
  }
}
