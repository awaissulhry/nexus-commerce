import { reasonForCustomer } from '@nexus/factory-domain/sales/orders/turned-down'
import type { CommandTools } from '../../../core/command'
import { withdrawOpenInCancel } from '../../../platform/approvals-out/office'
import { reverseInCommand } from '../../../platform/approvals-out/override-acts' // owr-s3-asks
import { endLineAsksInCommand } from '../line-asks/refuse' // s2-lines-tabs
import { counterStateIn } from './counter' // owr-s3-asks
import { lockRequest, type Reader } from './store'

/**
 * gh-s1-cancel-requests (glitch hunt 12-07, F8; lead 43's word): a cancelled order's change requests that still wait — OPEN, or
 * COUNTERED — are answered by the cancel itself, in its own command: REFUSED with the cancel's words (the order's language), the
 * counter-offer that still waits for the customer withdrawn. Before, they stayed open on a cancelled order: Approvals kept asking for
 * them, the portal said "waiting", and one the customer had said yes to could be closed by no door at all (Refuse is not offered for
 * it; Accept would carry a change out on a cancelled order). `keep`: the request whose accept cancels the order (it is answered by
 * its own accept).
 *
 * owr-s3-asks (Owner round 2026-12-17, N14 item 6): a counter-offer the customer said YES to is put back first (the database refuses a
 * request whose yes stands: the whole cancel failed on it). And a cancel with no office person (a system cancel) ends them too: the
 * database lets only an office person refuse, so they end as WITHDRAWN (their waiting counter-offers too), and the history says why
 * (`endedWithOrder`) — it was the cancel, not the customer. A yes that stands cannot end there (only an office person puts a yes
 * back): that one request stays, named in the history; Refuse ends it in one step (./refuse-agreed.ts).
 *
 * s2-lines-tabs: the new lines the customer asked for that still wait end the same way (line-asks/refuse endLineAsksInCommand): REFUSED by
 * a person's cancel with its words, WITHDRAWN with the order by a system cancel. None stays asked on a cancelled order.
 *
 * s2-lines-tabs: an order that is CLOSED ends its change requests too, by the system's part of this one rule (endRequestsWithOrder below,
 * called by the worker: orders/asks-follow.ts endAsksOf). Before, a request still open on a closed order waited for ever.
 */
export async function closeRequestsInCancel(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly language: string | null }, input: { readonly reason: string | null; readonly keep?: string | null }): Promise<string[]> {
  const byId = tools.context.audience === 'office' ? tools.context.actorId : null
  // The reason as typed, without its own closing stop (the sentence ends once).
  const typed = reasonForCustomer(input.reason)?.trim()
  const why = typed ? typed.replace(/[.!?…]+$/u, '') || null : null
  const answer = (order.language === 'en' ? `The order was cancelled${why ? `: ${why}` : ''}.` : `L’ordine è stato annullato${why ? `: ${why}` : ''}.`).slice(0, 2000)
  const { ids } = await endRequests(tools, order, answer, byId, input.keep ?? null)
  await endLineAsksInCommand(tools, order, answer, byId) // s2-lines-tabs
  return ids
}

// ---- s2-lines-tabs: the order ended, and nobody answers --------------------------------------------------------------------------------

/** The system's part: the end of a request in its own history (a counter-offer agreed stays, and is named there once). */
const ENDED_ACTION = 'orders.endChangeRequest'
const WAITING: { in: ('OPEN' | 'COUNTERED')[] } = { in: ['OPEN', 'COUNTERED'] }

/** A request whose counter-offer the customer agreed stays; was that said in its history already (an event comes again)? */
const namedAlready = async (db: Reader, requestId: string): Promise<boolean> => (await db.auditLog.count({ where: { recordType: 'OrderChangeRequest', recordId: requestId, action: ENDED_ACTION } })) > 0

/** How many change requests of an ended order the system still has to end, or to name once (a counter-offer agreed and not finished). */
export async function requestsToEnd(db: Reader, orderId: string): Promise<number> {
  const rows = await db.orderChangeRequest.findMany({ where: { orderId, status: WAITING }, select: { id: true, status: true, counterApprovalId: true } })
  let count = 0
  for (const row of rows) if (!(row.status === 'COUNTERED' && (await counterStateIn(db, row)) === 'AGREED' && (await namedAlready(db, row.id)))) count += 1
  return count
}

/** The change requests that still wait on an order that ended, ended by the system with its words (`why`): as a system cancel ends them. */
export async function endRequestsWithOrder(tools: CommandTools, order: { readonly id: string; readonly companyId: string }, why: string): Promise<{ readonly ended: string[]; readonly agreed: string[] }> {
  const { ids, agreed } = await endRequests(tools, order, why, null, null)
  return { ended: ids.filter((id) => !agreed.includes(id)), agreed }
}

/** The one rule of the head above: every request that still waits, refused by the person (`byId`) or ended by the system (null). */
async function endRequests(tools: CommandTools, order: { readonly id: string; readonly companyId: string }, answer: string, byId: string | null, keep: string | null): Promise<{ readonly ids: string[]; readonly agreed: string[] }> {
  const { tx, now } = tools
  const rows = await tx.orderChangeRequest.findMany({
    where: { orderId: order.id, status: WAITING, ...(keep ? { id: { not: keep } } : {}) },
    select: { id: true, kind: true, status: true, partyId: true, companyId: true, counterApprovalId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const stays: string[] = []
  for (const row of rows) {
    await lockRequest(tx, row.id)
    if (row.status === 'COUNTERED' && row.counterApprovalId) await withdrawOpenInCancel(tools, row.counterApprovalId, byId, answer)
    // ---- owr-s3-asks (N14 item 6)
    const agreed = row.status === 'COUNTERED' && row.counterApprovalId && (await counterStateIn(tx, row)) === 'AGREED' ? row.counterApprovalId : null
    if (!byId) {
      if (agreed) {
        stays.push(row.id)
        if (await namedAlready(tx, row.id)) continue
      }
      if (!agreed) await tx.orderChangeRequest.update({ where: { id: row.id }, data: { status: 'WITHDRAWN', withdrawnAt: now, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      const after = { requestId: row.id, kind: row.kind, endedWithOrder: !agreed, why: answer, ...(agreed ? { counterAgreed: true } : {}) }
      tools.audit({ action: ENDED_ACTION, recordType: 'OrderChangeRequest', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: agreed ? row.status : 'WITHDRAWN', ...after }, reason: answer })
      tools.audit({ action: 'orders.changeRequestWithdrawn', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after, reason: answer })
      continue
    }
    if (agreed) await reverseInCommand(tools, { requestId: agreed, reverserId: byId, reason: answer, grantedById: null, ask: null })
    // ---- end owr-s3-asks
    await tx.orderChangeRequest.update({ where: { id: row.id }, data: { status: 'REFUSED', answer, answeredAt: now, answeredById: byId, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.refuseChangeRequest', recordType: 'OrderChangeRequest', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'REFUSED', answer, byCancel: true } })
    tools.audit({ action: 'orders.changeRequestRefused', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { requestId: row.id, kind: row.kind, byCancel: true } })
    tools.emit({ type: 'order_change_request.answered', subject: row.id, companyId: row.companyId, payload: { requestId: row.id, orderId: order.id, partyId: row.partyId, kind: row.kind, answer: 'REFUSED', amendmentId: null, orderCancelled: true } })
  }
  return { ids: rows.map((row) => row.id), agreed: stays }
}
