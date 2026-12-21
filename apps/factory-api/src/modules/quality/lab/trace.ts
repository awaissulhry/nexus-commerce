import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { workOrderUses } from '@nexus/factory-domain/quality/lab/trace'
import { walled } from '../../inventory/trace/wall'
import { seesEveryCustomer, workOrderReachOf } from '../wall'
import type { Reader } from './store'

/**
 * Where a lot went (B-W1-34; design ts-later-fail, lt-trace-w1): the work orders that took its stock, from the issue
 * ledger (StockMove ISSUE / RETURN and their reversals; factory-domain quality/lab/trace). Read inside the blocking
 * command after the lot's stock locks (store.ts lockLotStock), so no issue lands between the trace and the block.
 * Garments, shipments and customers follow from the work orders: B-W1-43's PPE register traces them (its
 * `openRegisterEntryFor` hook is not on main yet: a later FAIL names the work orders here and in `lot.blocked`).
 */
export async function workOrdersOf(client: Reader, lotId: string) {
  const moves = await client.stockMove.findMany({
    // B-W2b-100: a REMNANT (a part of a hide back from the work order, with its tag) is a return.
    where: { lotId, reason: { in: ['ISSUE', 'RETURN', 'REMNANT'] } },
    select: { id: true, reason: true, workOrderId: true, baseQuantity: true, reversalOfId: true, hideId: true },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
  })
  const uses = workOrderUses(moves.map((move) => ({ ...move, baseQuantity: move.baseQuantity.toString() })))
  if (uses.length === 0) return []
  const orders = await client.workOrder.findMany({ where: { id: { in: uses.map((use) => use.workOrderId) } }, select: { id: true, number: true, batchNumber: true, status: true } })
  const byId = new Map(orders.map((order) => [order.id, order]))
  return uses.map((use) => {
    const order = byId.get(use.workOrderId)
    return { ...use, number: order?.number ?? null, batchNumber: order?.batchNumber ?? null, status: order?.status ?? null }
  })
}

// ── FR-1f ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * FR-1f (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything related to
 * any other brand. But we, as the production unit, should be able to see it all."): the trace as the person who blocked the lot
 * (or recorded its later FAIL) gets it in the answer. A person limited to some customers (RoleAssignment.partyIds) gets only the
 * work orders of the customers they reach with the act's permission (FR-1c's customer wall, inventory/trace/wall.ts `walled`;
 * a work order of no customer: every-customer people only) and ONE neutral flag, `otherCustomers`, that says the lot also went
 * to work of other customers: no id, no number, no count. The lot is blocked for every work order all the same, and the audit
 * row and the `lot.blocked` event keep every one (they are not an answer to a person). A person who reaches every customer reads
 * nothing more and gets the trace as before (`otherCustomers` false).
 */
export async function traceShownTo<T extends { readonly workOrderId: string }>(client: Reader, actor: Actor, permission: Permission, uses: readonly T[]): Promise<{ readonly shown: T[]; readonly otherCustomers: boolean }> {
  if (uses.length === 0 || seesEveryCustomer(actor, permission)) return { shown: [...uses], otherCustomers: false }
  const reach = await workOrderReachOf(client, uses.map((use) => use.workOrderId))
  // A work order not read back (gone meanwhile): another customer's, as customer work of no customer.
  const shown = uses.filter((use) => {
    const row = reach.get(use.workOrderId)
    return row !== undefined && !walled(actor, permission, row, { work: true, partyId: row.partyId })
  })
  return { shown, otherCustomers: shown.length < uses.length }
}
// ── end FR-1f ────────────────────────────────────────────────────────────────────────────────────────────────────────────
