import type { FastifyRequest } from 'fastify'
import type { ApprovalKind, ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { COUNTS_AGAIN_WORDS, reverseRefusal } from '@nexus/factory-domain/approvals-out/rules'
import { inWords, ConflictError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { isOrderDesign, UNDO_REVERSE_WORDS } from '@nexus/factory-domain/production-brand/override'
import { runCommand, type CommandTools } from '../../core/command'
import { requireStepUp } from '../auth/office/account'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { fourEyesOf, madeOf, undoRefusalOf } from './design-back'
import { viewAfterOverride } from './office'
import { actSettings, reach } from './override'
import { adapterFor, refuse, reverseCheckOf, tellParty } from './override-acts'
import { lockRequest, RECORD } from './store'
import { makersOf } from './tell-makers'
import { makersWereTold, wasTold } from './tell-reversal'

/**
 * The customer's yes to the design of an order, taken back by the office, and that undone:
 *
 *   GET  /approvals-out/:requestId/reverse        before the press: whether it may go and what it does, in words; and what was made with the design already
 *                                                 (printed, cut), which stays as it is; and whether a second person says yes first (then nobody undoes it alone)
 *   POST /approvals-out/:requestId/reverse/undo   {version}   it was a mistake: their answer counts again, exactly as it was. While nobody asked them anew
 *                                                 (factory-domain undoReverseRefusal). They hear nothing of either in the first seconds (./tell-reversal.ts);
 *                                                 later they read that their answer counts again
 */

/** GET /approvals-out/:requestId/reverse */
export async function reverseOutlook(request: FastifyRequest, requestId: string) {
  const { row, adapter } = await reach(request, requestId)
  const kind = row.kind as ApprovalKind
  return request.withClient(async (client) => {
    const refusal = reverseRefusal({ kind, status: row.status as ApprovalStatus, reversedAt: row.reversedAt })
    const check = refusal ? null : await reverseCheckOf(client, adapter, row)
    const made = isOrderDesign(kind, row.recordType) ? await madeOf(client, row) : null
    return {
      possible: check?.ok ?? false,
      words: check?.words ?? null,
      twoPeople: await fourEyesOf(client, row.partyId),
      made,
    }
  })
}

/** POST /approvals-out/:requestId/reverse/undo */
export async function undoReverse(request: FastifyRequest, requestId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { row, context } = await reach(request, requestId)
  requireStepUp(officeAuthOf(request.server), request)
  if (row.version !== body.version) throw new ConflictError(`This request changed since you read it (now version ${row.version}). Read it again.`, 'Questa richiesta è cambiata nel frattempo: va riletta.')
  const { result } = await runCommand(request, { name: 'approvalsOut.undoReverse', idempotencyKey, input: { requestId, ...body } }, (tools) => undoInCommand(tools, requestId, body.version, context.actorId), actSettings(request, 'AT_ONCE'))
  return { ...(await viewAfterOverride(request, requestId)), told: result.told }
}

async function undoInCommand(tools: CommandTools, requestId: string, version: number, byId: string): Promise<{ readonly told: boolean }> {
  const { tx, now } = tools
  const current = await lockRequest(tx, requestId, version)
  const refusal = await undoRefusalOf(tx, current)
  if (refusal) refuse({ code: refusal, ...inWords(UNDO_REVERSE_WORDS[refusal].en, UNDO_REVERSE_WORDS[refusal].it) })
  const reversedAt = current.reversedAt!
  const { count } = await tx.approvalRequest.updateMany({
    where: { id: current.id, reversedAt, version: current.version },
    data: { reversedAt: null, reversedById: null, reverseReason: null, version: current.version + 1, updatedAt: now },
  })
  if (count !== 1) throw new InvalidStateError('This request changed meanwhile: read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')

  // They are told that it was taken back when the time for this Undo is over (./tell-reversal.ts): before that there is nothing to say.
  const heard = await wasTold(tx, current.id, reversedAt)
  const makers = (await makersWereTold(tx, current.id, reversedAt)) ? await makersOf(tools, current, { kind: 'COUNTS_AGAIN', byId }) : null
  const told = heard ? await tellParty(tools, current, adapterFor(current), (locale) => [COUNTS_AGAIN_WORDS[locale]], makers?.people) : null
  await makers?.write()
  tools.audit({
    action: 'approvalsOut.undoReverse',
    recordType: RECORD,
    recordId: current.id,
    companyId: current.companyId,
    before: { status: current.status, reversedAt: toUtcIso(reversedAt) },
    after: { status: current.status, reversedAt: null, ...(told ? { messageId: told.messageId, shared: told.shared } : {}) },
  })
  tools.emit({ type: 'approval_request.reversal_undone', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, kind: current.kind as ApprovalKind, recordType: current.recordType, recordId: current.recordId, partyId: current.partyId } })
  return { told: told !== null && told.shared }
}
