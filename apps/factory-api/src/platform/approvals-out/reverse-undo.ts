import type { FastifyRequest } from 'fastify'
import type { ApprovalKind, ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { COUNTS_AGAIN_WORDS, reverseRefusal } from '@nexus/factory-domain/approvals-out/rules'
import { ConflictError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { isOrderDesign, UNDO_REVERSE_WORDS } from '@nexus/factory-domain/production-brand/override'
import { runCommand, type CommandTools } from '../../core/command'
import { designMade } from '../../modules/sales/orders/design-made'
import { requireStepUp } from '../auth/office/account'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { fourEyesOf, orderOfDesign, undoRefusalOf } from './design-back'
import { viewAfterOverride } from './office'
import { actSettings, reach } from './override'
import { adapterFor, refuse, reverseCheckOf, tellParty } from './override-acts'
import { lockRequest, RECORD } from './store'

/**
 * The customer's yes to the design of an order, taken back by the office, and that undone:
 *
 *   GET  /approvals-out/:requestId/reverse        before the press: whether it may go and what it does, in words; and what was made with the design already
 *                                                 (printed, cut), which stays as it is; and whether a second person says yes first (then nobody undoes it alone)
 *   POST /approvals-out/:requestId/reverse/undo   {version}   it was a mistake: their answer counts again, exactly as it was. While nobody asked them anew
 *                                                 (factory-domain undoReverseRefusal). In the first seconds the message to them is deleted before anybody is
 *                                                 told; later they read that their answer counts again
 */

/** GET /approvals-out/:requestId/reverse */
export async function reverseOutlook(request: FastifyRequest, requestId: string) {
  const { row, adapter } = await reach(request, requestId)
  const kind = row.kind as ApprovalKind
  return request.withClient(async (client) => {
    const refusal = reverseRefusal({ kind, status: row.status as ApprovalStatus, reversedAt: row.reversedAt })
    const check = refusal ? null : await reverseCheckOf(client, adapter, row)
    const { orderId, lineId } = isOrderDesign(kind, row.recordType) ? await orderOfDesign(client, row) : { orderId: null, lineId: null }
    const made = orderId ? await designMade(client, orderId, lineId) : null
    return {
      possible: check?.ok ?? false,
      words: check?.words ?? null,
      twoPeople: await fourEyesOf(client, row.partyId),
      made: made ? { printedAt: made.printedAt ? toUtcIso(made.printedAt) : null, cut: made.cut.map((line) => ({ ...line })) } : null,
    }
  })
}

/** POST /approvals-out/:requestId/reverse/undo */
export async function undoReverse(request: FastifyRequest, requestId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { context, row } = await reach(request, requestId)
  requireStepUp(officeAuthOf(request.server), request)
  if (row.version !== body.version) throw new ConflictError(`This request changed since you read it (now version ${row.version}). Read it again.`)
  const { result } = await runCommand(request, { name: 'approvalsOut.undoReverse', idempotencyKey, input: { requestId, ...body } }, (tools) => undoInCommand(tools, requestId, body.version, context.actorId), actSettings(request, 'AT_ONCE'))
  return { ...(await viewAfterOverride(request, requestId)), told: result.told }
}

async function undoInCommand(tools: CommandTools, requestId: string, version: number, actorId: string): Promise<{ readonly told: boolean }> {
  const { tx, now } = tools
  const current = await lockRequest(tx, requestId, version)
  const refusal = await undoRefusalOf(tx, current)
  if (refusal) refuse({ code: refusal, message: UNDO_REVERSE_WORDS[refusal].en })
  const reversedAt = current.reversedAt!
  const { count } = await tx.approvalRequest.updateMany({
    where: { id: current.id, reversedAt, version: current.version },
    data: { reversedAt: null, reversedById: null, reverseReason: null, version: current.version + 1, updatedAt: now },
  })
  if (count !== 1) throw new InvalidStateError('This request changed meanwhile: read it again.')

  const was = await tx.auditLog.findFirst({ where: { action: 'approvalsOut.reverse', recordType: RECORD, recordId: current.id }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  const { messageId } = (was?.after ?? {}) as { readonly messageId?: unknown }
  // Whoever is told outside is told some seconds later: until then the message goes, and nobody hears of it.
  const inTime = now.getTime() - reversedAt.getTime() < UNDO_NOTICE_WAIT_MS && typeof messageId === 'string' && (await unsend(tools, messageId, actorId))
  const told = inTime ? null : await tellParty(tools, current, adapterFor(current), (locale) => [COUNTS_AGAIN_WORDS[locale]])
  tools.audit({
    action: 'approvalsOut.undoReverse',
    recordType: RECORD,
    recordId: current.id,
    companyId: current.companyId,
    before: { status: current.status, reversedAt: toUtcIso(reversedAt) },
    after: { status: current.status, reversedAt: null, ...(told ? { messageId: told.messageId, shared: told.shared } : { messageDeleted: messageId as string }) },
  })
  tools.emit({ type: 'approval_request.reversal_undone', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, kind: current.kind as ApprovalKind, recordType: current.recordType, recordId: current.recordId, partyId: current.partyId } })
  return { told: told !== null && told.shared }
}

/** Our message that they were not told of yet, deleted for everyone; false: it is not there any more. */
async function unsend(tools: CommandTools, messageId: string, byId: string): Promise<boolean> {
  const message = await tools.tx.message.findUnique({ where: { id: messageId }, select: { id: true, threadId: true, partyId: true, direction: true, thread: { select: { recordType: true, recordId: true, companyId: true, siteId: true } } } })
  if (!message || (await tools.tx.messageErasure.findFirst({ where: { messageId }, select: { id: true } }))) return false
  await tools.tx.messageErasure.create({ data: { id: newId(), threadId: message.threadId, messageId, partyId: message.partyId, byId, at: tools.now }, select: { id: true } })
  tools.audit({ action: 'threads.messageDeleted', recordType: 'Message', recordId: messageId, companyId: message.thread.companyId, siteId: message.thread.siteId, after: { for: 'EVERYONE', threadId: message.threadId } })
  tools.emit({ type: 'thread.message_deleted', subject: message.thread.recordId, companyId: message.thread.companyId, payload: { threadId: message.threadId, messageId, recordType: message.thread.recordType, recordId: message.thread.recordId, partyId: message.partyId } })
  return true
}
