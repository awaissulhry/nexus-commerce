import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { besideTransaction, type FactoryClient } from '@nexus/factory-db'
import { finalAtOf, HOLD_REFUSALS, isHeldKind, undoShownUntil, type HoldRefusal } from '@nexus/factory-domain/approvals-out/hold'
import type { ApprovalDecision, ApprovalLocale } from '@nexus/factory-domain/approvals-out/kinds'
import { answerWords } from '@nexus/factory-domain/approvals-out/rules'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { ConflictError, ForbiddenError, InvalidStateError, isDomainError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../core/command'
import { actorOf, requireContext } from '../../core/context'
import { portalSessionOf } from '../auth/portal/authenticator'
import { portalOf } from '../auth/portal/service'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { groundOf, portalWho, prepare, sees, type AnswerBody } from './answer'
import { lockRequest, readPartner, RECORD } from './store'

/**
 * An answer the customer can take back for some seconds (factory-domain approvals-out/hold):
 *
 *   POST /portal/approvals/hold {answers [{requestId, version, decision, answer?}] 1–50}   one press for one or for many. Each answer is
 *                                 checked with every rule of an answer (./answer.ts prepare) and kept WAITING, signed with the name the
 *                                 person is signed in with; one that cannot go never stops the others
 *   POST /portal/approvals/holds/undo {holdIds 1–50}    Undo: the request waits for its answer again, nobody else heard of it
 *   GET  /portal/approvals/holds                        what waits now (a page opened again still has its Undo)
 *
 * The worker makes it the answer when the time is over (./hold-give.ts). The request itself stays OPEN meanwhile, so the office sees nothing
 * of a press that is taken back. The customer's own act is written in the tenant's scope as the person (the partner role only reads the
 * kept answers), after its own party's read found the request: another party's is as unknown as a wrong id, only counted.
 */

export interface HoldAsk {
  readonly requestId: string
  readonly version: number
  readonly decision: ApprovalDecision
  readonly answer?: string | null | undefined
  /** The request's files that were on the screen (./answer.ts AnswerBody). */
  readonly files?: readonly string[] | undefined
}

interface Refused {
  readonly code: string
  readonly message: string
}

const refusedAs = (code: HoldRefusal, locale: ApprovalLocale): Refused => ({ code, message: HOLD_REFUSALS[code][locale] })

/** The person may answer for its party here, now; else in words. */
function answerer(request: FastifyRequest) {
  const who = portalWho(request)
  if (who.preview) throw new ForbiddenError('A preview reads the portal; it never answers for the partner.')
  if (!who.userId || !can(actorOf(requireContext(request)), PORTAL_APPROVE, { companyId: who.companyId, partyId: who.partyId })) throw new ForbiddenError('Your access lets you read these requests, not answer them: ask your admin for the right to approve.')
  return { who, userId: who.userId }
}

const ownKey = (key: string | undefined, what: string, userId: string, id: string): string | undefined =>
  key ? `${what}-${createHash('sha256').update(`${key}|${userId}|${id}`).digest('hex').slice(0, 48)}` : undefined

const HOLD_VIEW = { id: true, companyId: true, partyId: true, requestId: true, decision: true, heldById: true, state: true, finalAt: true } as const

/** The answer that waits on a request now, or null. */
export const waitingHoldOf = (client: FactoryClient | CommandTx, requestId: string) => client.approvalAnswerHold.findFirst({ where: { requestId, state: 'WAITING' }, select: HOLD_VIEW })

/** A person who opens a request with an answer that waits already: nobody answers it twice. */
export async function refuseWhileHeld(request: FastifyRequest, requestId: string, locale: ApprovalLocale): Promise<void> {
  if (await request.withClient((client) => waitingHoldOf(client, requestId))) throw new InvalidStateError(HOLD_REFUSALS.WAITS_ALREADY[locale])
}

/** POST /portal/approvals/hold */
export async function holdAnswers(app: FastifyInstance, request: FastifyRequest, asks: readonly HoldAsk[], idempotencyKey: string | undefined) {
  const { who, userId } = answerer(request)
  const session = portalSessionOf(request)
  const { auth } = portalOf(app)
  const signedAs = session.person.displayName.trim()
  const rows: { readonly requestId: string; readonly holdId: string | null; readonly held: boolean; readonly refusal: Refused | null }[] = []
  let notFound = 0
  let until: Date | null = null
  for (const ask of asks) {
    const row = isUuid(ask.requestId) ? await request.withClient((client) => readPartner(client, ask.requestId)) : null
    if (!row || row.partyId !== who.partyId || row.companyId !== who.companyId || !sees(request, row)) {
      notFound++
      continue
    }
    if (!isHeldKind(row.kind)) {
      rows.push({ requestId: row.id, holdId: null, held: false, refusal: refusedAs('OWN_WINDOW', who.locale) })
      continue
    }
    const body: AnswerBody = { decision: ask.decision, answer: ask.answer, typedName: signedAs, version: ask.version, files: ask.files }
    const ground = groundOf(app, request, who)
    try {
      const { result } = await auth.command(
        auth.contextFor(request, session.tenantId, userId),
        { name: 'approvalsOut.hold', idempotencyKey: ownKey(idempotencyKey, 'hold', userId, row.id), input: { requestId: row.id, version: ask.version, decision: ask.decision, answer: answerWords(body), sessionId: session.id } },
        async (tools) => {
          // Its reads stand beside this transaction (another role reads them), under the locks of this press.
          const { files } = await besideTransaction(() => prepare(ground, who, row.id, body))
          // The request's lock: an Undo, the worker and a second press on the same request go one after the other.
          const current = await lockRequest(tools.tx, row.id, ask.version)
          if (current.partyId !== who.partyId || current.status !== 'OPEN') throw new ConflictError('This request changed since you read it. Read it again.')
          if (await waitingHoldOf(tools.tx, row.id)) throw new InvalidStateError(HOLD_REFUSALS.WAITS_ALREADY[who.locale])
          const finalAt = finalAtOf(tools.now)
          const hold = await tools.tx.approvalAnswerHold.create({
            data: { id: newId(), companyId: row.companyId, partyId: row.partyId, requestId: row.id, decision: ask.decision, answer: answerWords(body), heldById: userId, signedAs, requestVersion: ask.version, seesPrices: ground.seesPrices, ipHash: ground.ipHash, userAgent: ground.userAgent, finalAt, createdAt: tools.now, updatedAt: tools.now },
            select: { id: true },
          })
          tools.audit({ action: 'approvalsOut.hold', recordType: RECORD, recordId: row.id, companyId: row.companyId, after: { holdId: hold.id, decision: ask.decision, finalAt: toUtcIso(finalAt), personId: userId, files /* what the yes was for */ } })
          tools.emit({ type: 'approval_request.answer_held', subject: row.id, companyId: row.companyId, payload: { holdId: hold.id, requestId: row.id, partyId: row.partyId, finalAt: toUtcIso(finalAt) } })
          return { holdId: hold.id, finalAt: toUtcIso(finalAt) }
        },
      )
      rows.push({ requestId: row.id, holdId: result.holdId, held: true, refusal: null })
      // One Undo for all of one press: it stands as long as the first of them can still be taken back.
      const shown = undoShownUntil({ state: 'WAITING', finalAt: new Date(result.finalAt) }, officeAuthOf(app).clock.now())
      if (shown && (until === null || shown < until)) until = shown
    } catch (error) {
      if (!isDomainError(error)) throw error
      rows.push({ requestId: row.id, holdId: null, held: false, refusal: { code: error.code, message: error.message } })
    }
  }
  return { rows, notFound, undoUntil: until ? toUtcIso(until) : null }
}

/** POST /portal/approvals/holds/undo */
export async function undoHolds(app: FastifyInstance, request: FastifyRequest, holdIds: readonly string[], idempotencyKey: string | undefined) {
  const { who, userId } = answerer(request)
  const session = portalSessionOf(request)
  const { auth } = portalOf(app)
  const rows: { readonly holdId: string; readonly requestId: string; readonly takenBack: boolean; readonly refusal: Refused | null }[] = []
  let notFound = 0
  for (const holdId of holdIds) {
    // The wall: its own party's kept answer, at the portal's company.
    const hold = isUuid(holdId) ? await request.withClient((client) => client.approvalAnswerHold.findUnique({ where: { id: holdId }, select: HOLD_VIEW })) : null
    if (!hold || hold.partyId !== who.partyId || hold.companyId !== who.companyId) {
      notFound++
      continue
    }
    try {
      await auth.command(auth.contextFor(request, session.tenantId, userId), { name: 'approvalsOut.holdUndo', idempotencyKey: ownKey(idempotencyKey, 'hold-undo', userId, holdId), input: { holdId, sessionId: session.id } }, async (tools) => {
        const current = await lockRequest(tools.tx, hold.requestId)
        const { count } = current.status === 'OPEN' ? await tools.tx.approvalAnswerHold.updateMany({ where: { id: holdId, state: 'WAITING' }, data: { state: 'TAKEN_BACK', endedAt: tools.now, updatedAt: tools.now, version: { increment: 1 } } }) : { count: 0 }
        const taken = count === 1 || (await tools.tx.approvalAnswerHold.findUnique({ where: { id: holdId }, select: { state: true } }))?.state === 'TAKEN_BACK'
        if (!taken) throw new InvalidStateError(HOLD_REFUSALS.FINAL[who.locale])
        tools.audit({ action: 'approvalsOut.holdUndo', recordType: RECORD, recordId: hold.requestId, companyId: hold.companyId, after: { holdId, personId: userId } })
        return { holdId }
      })
      rows.push({ holdId, requestId: hold.requestId, takenBack: true, refusal: null })
    } catch (error) {
      if (!isDomainError(error)) throw error
      rows.push({ holdId, requestId: hold.requestId, takenBack: false, refusal: { code: error.code, message: error.message } })
    }
  }
  return { rows, notFound }
}

/** GET /portal/approvals/holds */
export async function waitingHolds(app: FastifyInstance, request: FastifyRequest) {
  const who = portalWho(request)
  const now = officeAuthOf(app).clock.now()
  const holds = await request.withClient((client) => client.approvalAnswerHold.findMany({ where: { companyId: who.companyId, state: 'WAITING' }, orderBy: [{ finalAt: 'asc' }, { id: 'asc' }], take: 200, select: HOLD_VIEW }))
  return {
    asOf: toUtcIso(now),
    items: holds.map((hold) => {
      const until = undoShownUntil({ state: 'WAITING', finalAt: hold.finalAt }, now)
      return { holdId: hold.id, requestId: hold.requestId, decision: hold.decision as ApprovalDecision, mine: hold.heldById === who.userId, undoUntil: until ? toUtcIso(until) : null }
    }),
  }
}
