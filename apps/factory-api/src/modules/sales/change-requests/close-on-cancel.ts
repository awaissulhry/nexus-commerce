import type { CommandTools } from '../../../core/command'
import { withdrawOpenInCancel } from '../../../platform/approvals-out/office'
import { refuseAsksInCancel } from '../line-asks/refuse' // s2-lines-tabs
import { lockRequest } from './store'

/**
 * gh-s1-cancel-requests (glitch hunt 12-07, F8; lead 43's word): a cancelled order's change requests that still wait — OPEN, or
 * COUNTERED — are answered by the cancel itself, in its own command: REFUSED with the cancel's words (the order's language), the
 * counter-offer that still waits for the customer withdrawn. Before, they stayed open on a cancelled order: Approvals kept asking for
 * them, the portal said "waiting", and one the customer had said yes to could be closed by no door at all (Refuse is not offered for
 * it; Accept would carry a change out on a cancelled order). `keep`: the request whose accept cancels the order (it is answered by
 * its own accept). s2-lines-tabs: the new lines the customer asked for that still wait are refused the same way (line-asks/refuse
 * refuseAsksInCancel). No office person (a system cancel): nothing is answered here — the cancel check names them, as before.
 */
export async function closeRequestsInCancel(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly language: string | null }, input: { readonly reason: string | null; readonly keep?: string | null }): Promise<string[]> {
  const { tx, now } = tools
  const byId = tools.context.audience === 'office' ? tools.context.actorId : null
  if (!byId) return []
  const rows = await tx.orderChangeRequest.findMany({
    where: { orderId: order.id, status: { in: ['OPEN', 'COUNTERED'] }, ...(input.keep ? { id: { not: input.keep } } : {}) },
    select: { id: true, kind: true, status: true, partyId: true, companyId: true, counterApprovalId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // The reason as typed, without its own closing stop (the sentence ends once).
  const why = input.reason?.trim() ? input.reason.trim().replace(/[.!?…]+$/u, '') || null : null
  const answer = (order.language === 'en' ? `The order was cancelled${why ? `: ${why}` : ''}.` : `L’ordine è stato annullato${why ? `: ${why}` : ''}.`).slice(0, 2000)
  for (const row of rows) {
    await lockRequest(tx, row.id)
    if (row.status === 'COUNTERED' && row.counterApprovalId) await withdrawOpenInCancel(tools, row.counterApprovalId, byId, answer)
    await tx.orderChangeRequest.update({ where: { id: row.id }, data: { status: 'REFUSED', answer, answeredAt: now, answeredById: byId, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.refuseChangeRequest', recordType: 'OrderChangeRequest', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'REFUSED', answer, byCancel: true } })
    tools.audit({ action: 'orders.changeRequestRefused', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { requestId: row.id, kind: row.kind, byCancel: true } })
    tools.emit({ type: 'order_change_request.answered', subject: row.id, companyId: row.companyId, payload: { requestId: row.id, orderId: order.id, partyId: row.partyId, kind: row.kind, answer: 'REFUSED', amendmentId: null, orderCancelled: true } })
  }
  await refuseAsksInCancel(tools, order, answer, byId) // s2-lines-tabs
  return rows.map((row) => row.id)
}
