import type { CommandTools } from '../../../core/command'
import { ConflictError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors' // owr-s4-ov6c
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { SALES_MTM_REVIEW } from '@nexus/factory-domain/sales/mtm/permissions'
import { command, StaleVersionError, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { officeOf } from './store'
import { orderShapeOf, planOrderApproval } from '../orders-depth/approval'
import { creditHoldOf } from '../credit/check' // B-OO-003: it lives beside the credit check now
import { waitsForMeasures } from './order-gate'

/**
 * The review's CONFIRM lets the orders go on that waited only for it (B-W2b-358; SAL-292; see ./order-gate.ts for how an order
 * with a made-to-measure unit comes to wait): in the review's command, every PENDING_APPROVAL order with a unit on that revision
 * that now waits for nothing else goes on (CONFIRMED and W1's sales_order.status_changed, which B-W2b-294's handler follows to
 * carry the delivery schedule): no other unit unconfirmed, no SALES_ORDER request pending, no credit HOLD standing, and no
 * SALES_ORDER rule holding on it without an APPROVED request.
 */

type WaitingOrder = { readonly id: string; readonly companyId: string; readonly partyId: string; readonly currency: string; readonly netAmount: unknown; readonly priorityLevel: unknown; readonly quoteVersionId: string | null }
/** What else the order waits for than its measures (null: nothing): a SALES_ORDER request pending, a credit HOLD, a rule holding on it. */
async function otherWaitOf(tools: CommandTools, order: WaitingOrder): Promise<'APPROVAL' | 'CREDIT' | 'RULE' | null> {
  const { tx } = tools
  const tasks = await tx.approvalTask.findMany({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: order.id }, select: { status: true } })
  if (tasks.some((task) => task.status === 'PENDING')) return 'APPROVAL'
  if (await creditHoldOf(tx, order.id)) return 'CREDIT'
  if (!tasks.some((task) => task.status === 'APPROVED')) {
    const plan = await planOrderApproval(tools, { companyId: order.companyId, shape: await orderShapeOf(tx, order as Parameters<typeof orderShapeOf>[1]), requesterId: null })
    if (plan.waits) return 'RULE'
  }
  return null
}

const OTHER_WAIT_WORDS = {
  APPROVAL: 'It waits for its approval too: that is decided first.',
  CREDIT: "It waits for the customer's credit too: that is released first.",
  RULE: 'A rule asks an approval for it too: ask for it first.',
} as const

/**
 * owr-s4-ov6c (design/finish-audit-2026-12-03 BLOCKS A30; lead d3: ONE act on the waiting order) — POST /sales/mtm/orders/:orderId/
 * measures-later { version, reason }, sales.mtm.review: "Go on, review later…" — an order that waits ONLY for the review of its
 * made-to-measure measures goes on now, as the review's CONFIRM would let it (CONFIRMED, sales_order.status_changed); the profiles stay
 * WAITING and Print and start still shows the open review (a passable cell problem there). The kit records why (MEASURES_NOT_REVIEWED,
 * the audit's `overridden`). Another wait still standing refuses in its words; the database does not require the review.
 */
export async function measuresLater(caller: CommandCaller, orderId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string): Promise<{ order: { id: string; number: string | null; status: string } }> {
  const context = officeOf(caller)
  const seen = isUuid(orderId) ? await caller.withClient((client) => client.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true } })) : null
  if (!seen) throw new NotFoundError('Order not found.')
  if (!can(actorOf(context), SALES_MTM_REVIEW, { companyId: seen.companyId, partyId: seen.partyId })) throw new ForbiddenError('Letting an order go on before its measures are reviewed needs the right to review measures.')
  const { result } = await command(caller, { name: 'mtm.measuresLater', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT 1 FROM "SalesOrder" WHERE id = ${orderId}::uuid FOR UPDATE`
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, number: true, status: true, version: true, companyId: true, partyId: true, currency: true, netAmount: true, priorityLevel: true, quoteVersionId: true } })
    if (order.version !== body.version) throw new StaleVersionError('SalesOrder', order.id, order.version, body.version)
    if (order.status !== 'PENDING_APPROVAL' || !(await waitsForMeasures(tx, order.id))) throw new ConflictError('This order does not wait for the review of its measures.')
    const other = await otherWaitOf(tools, order)
    if (other) throw new ConflictError(OTHER_WAIT_WORDS[other])
    await passChecks(tools, [{ code: 'MEASURES_NOT_REVIEWED', words: 'Its made-to-measure measures are not reviewed yet: it goes on, the review follows.', overridable: true }], { reason: body.reason, codes: ['MEASURES_NOT_REVIEWED'] })
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CONFIRMED', version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'mtm.orderGoesOn', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { status: 'PENDING_APPROVAL' }, after: { status: 'CONFIRMED', measuresLater: true }, reason: body.reason })
    tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: 'person', partyId: order.partyId } })
    return { id: order.id, number: order.number, status: 'CONFIRMED' }
  })
  return { order: result }
}

/** See the file's head. Returns the orders that went on. */
export async function ordersAfterReview(tools: CommandTools, profileId: string): Promise<{ id: string; number: string }[]> {
  const { tx, now } = tools
  const waiting = await tx.salesOrder.findMany({ where: { status: 'PENDING_APPROVAL', lines: { some: { kind: 'MADE_TO_MEASURE', measurementProfileId: profileId } } }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const gone: { id: string; number: string }[] = []
  for (const { id } of waiting) {
    await tx.$queryRaw`SELECT 1 FROM "SalesOrder" WHERE id = ${id}::uuid FOR UPDATE`
    const order = await tx.salesOrder.findUnique({ where: { id }, select: { id: true, number: true, status: true, companyId: true, partyId: true, currency: true, netAmount: true, priorityLevel: true, quoteVersionId: true } })
    if (!order || order.status !== 'PENDING_APPROVAL') continue
    if (await waitsForMeasures(tx, order.id)) continue
    if ((await otherWaitOf(tools, order)) !== null) continue
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CONFIRMED', version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'mtm.orderGoesOn', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { status: 'PENDING_APPROVAL' }, after: { status: 'CONFIRMED' }, reason: 'The factory confirmed the measures of its made-to-measure units.' })
    tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: 'person', partyId: order.partyId /* B-SA-001: the order row's own */ } })
    gone.push({ id: order.id, number: order.number })
  }
  return gone
}
