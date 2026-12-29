import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { CALL_REFUSALS, sentAtOf, stepRefusal, type CallMove, type CallStatus, type CallStep, type OutcomeType } from '@nexus/factory-domain/production/calls/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { assertMayCall, assertVersion, bodyIssue, contextOf, officeOf, refuse, type CallContext } from './access'
import { comeToHurt, isComerMove } from './comers'
import { answersAsFirstAider } from './heard'
import { stepInCommand } from './station'
import { callForReceipt, callAfter, callRecord, lockCall, readCall, scopeOfCall, type CallRow, type Reader } from './store'
// owr-s5-15: Answered on the locked basket's ask gives the basket to the one who asked — Give to…'s own preparation and command body.
import { ACCESS_REFUSALS, isAccessAskCode } from '@nexus/factory-domain/production/baskets/signals'
import { assignInCommand, prepareAssign, type PreparedAssign } from '../dispatch/assignments'
import { dayColumn } from '../dispatch/store'

/**
 * Answering help calls (B-W2b-35; MES-145 "Responder taps 'on my way' then 'resolved'; time to acknowledge and time to
 * resolve are stored"; design floor.supervisor "Calls: On my way · Solved", production.calls "A acknowledge, D done with a
 * resolution code", "a machine call → Open a maintenance job"), from the team leader's line view (the floor, its own site)
 * or the office, with production.calls.answer:
 *
 *   POST /production/calls/:callId/seen          seen (SENT only)
 *   POST /production/calls/:callId/on-the-way    someone is coming (marks an unseen call seen at the same moment)
 *   POST /production/calls/:callId/here          a person hurt: they are there
 *   POST /production/calls/:callId/not-coming    a person hurt: they cannot come after all
 *   POST /production/calls/:callId/solve         solved, with how (a code) and words
 *   POST /production/calls/:callId/cancel        cancelled, with the reason (kept on the audit row)
 *   POST /production/calls/:callId/outcome       what it led to (a maintenance job, a machine request, a nonconformance,
 *                                                a task of the same site), named once (office)
 *
 * Who answered is the actor (an office user or the floor worker signed in): a call's step, never a figure about them.
 * Anyone with the permission at the site answers; the type's team is who is told (notices.ts), not who may answer.
 *
 * owr-s5-15 (design P/core.js:659 faskDone: `if (a.kind === 'access') gb.worker = a.by`; P/fsteps.js:138 Answered only): SOLVED on the
 * locked basket's ask (ASK_ACCESS) GIVES the basket to the one who asked, in the answer's ONE command — the call solved and the
 * assignment written together, or neither (a refused give leaves the ask open, in words). The give is Give to…'s own: prepareAssign
 * before the command (the basket's step; the ANSWERER's production.dispatch.manage at the site and every customer: knownSite) and
 * assignInCommand in it (a person decides, the site names workers, THE person check, the assignment, its audit row
 * production.assignOperator and dispatch.assignment_changed: logged exactly as Give to… is). The asker is the call's worker (the ask is
 * raised only where the site names workers); nobody answers their own ask; a basket given to the asker already is not given twice.
 * The ask alone gives nothing: only this answer opens a restricted basket.
 */

async function knownCall(caller: CommandCaller, context: CallContext, callId: string, step?: CallMove): Promise<CallRow> {
  const call = isUuid(callId) ? await caller.withClient((db) => readCall(db, callId)) : null
  if (!call) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  // B-PR-04a (the brand wall): a call on another customer's work order is not found.
  // A first aider answers a call for a person hurt at their site, whatever their role (./heard.ts).
  if (step === undefined || !(await answersAsFirstAider(caller, call, step))) assertMayCall(context, PRODUCTION_CALLS_ANSWER, call)
  return call
}

const NAMES: Record<CallStep, `production.${string}`> = { SEEN: 'production.seeCall', ON_THE_WAY: 'production.comeToCall', SOLVED: 'production.solveCall', CANCELLED: 'production.cancelCall' }

export interface AnswerBody {
  readonly version?: number | undefined
  readonly occurredAt?: string | undefined
  /** A person hurt: the last press that the screen knew when its person said that the call is over. */
  readonly sawPressAt?: string | undefined
  readonly resolutionCode?: string | undefined
  readonly resolutionNote?: string | undefined
  readonly reason?: string | undefined
}

/** owr-s5-15: the give an answer of the locked basket's ask makes — to whom, which basket, Give to…'s checks done. */
interface AccessGive {
  readonly askerId: string
  readonly bundleId: string
  readonly prepared: PreparedAssign
}

/** owr-s5-15: the locked basket's ask, answered — its asker named, not the answerer, its basket; then Give to…'s checks (the answerer's). */
export async function accessGiveOf(caller: CommandCaller, context: CallContext, call: Pick<CallRow, 'workerId' | 'bundleId'>): Promise<AccessGive> {
  if (!call.workerId) refuse(ACCESS_REFUSALS.NO_NAME)
  if (call.workerId === context.actorId) refuse(ACCESS_REFUSALS.OWN_ASK)
  if (!call.bundleId) refuse(ACCESS_REFUSALS.NO_BASKET)
  const askerId = call.workerId!
  const bundleId = call.bundleId!
  // S5 N25 (G8): another team's restricted basket is refused here too (prepareAssign's own-team check); its warnings are left out: the
  // person asked for this basket themself, the answer is the leader's yes.
  const prepared = await prepareAssign(caller, { workerId: askerId, bundleIds: [bundleId] })
  return {
    askerId,
    bundleId,
    prepared: {
      ...prepared,
      teamChecks: () => {
        prepared.teamChecks?.() // the refusal stays (said inside the command, ../dispatch/held-back.ts)
        return []
      },
    },
  }
}

/**
 * owr-s5-15: the basket is given to the asker already (by the team leader's Give to…, or an earlier answer): nothing to give again.
 * S5 N25: TODAY (dispatch/gives.ts; a night shift is one day) — a give of another day opens nothing now, so an ask answered today gives it anew.
 */
const givenAlready = async (tx: CommandTx, give: AccessGive): Promise<boolean> =>
  (await tx.dispatchAssignment.findFirst({ where: { workerId: give.askerId, workDate: { in: give.prepared.days.map((day) => dayColumn(day)) }, bundleIds: { has: give.bundleId } }, select: { id: true } })) !== null

/**
 * A responder's step (seen, on the way, solved, cancelled) in ONE command. `saidAt`: when an answer kept on the device was said, by the server's
 * clock (its body has the device's).
 */
export async function answerCall(caller: CommandCaller, callId: string, step: CallMove, body: AnswerBody, idempotencyKey?: string, saidAt: Date | null = null) {
  const context = contextOf(caller)
  const known = await knownCall(caller, context, callId, step)
  // A person hurt: several may come, each says that they are there, and each may take it back (./comers.ts).
  if (known.perPerson && isComerMove(step)) return comeToHurt(caller, callId, step, body, idempotencyKey, saidAt)
  if (step === 'HERE' || step === 'NOT_COMING') return refuse(CALL_REFUSALS.NOT_HURT)
  // Said twice by the same person (a double tap, a press sent again): they are coming, and that is the answer.
  const saidAlready = async () => {
    const call = step === 'ON_THE_WAY' ? await caller.withClient((db) => readCall(db, callId)) : null
    return call?.status === 'ON_THE_WAY' && call.onTheWayById === context.actorId ? { call: await caller.withClient((db) => callRecord(db, call, context, new Date())), replayed: true } : null
  }
  const early = stepRefusal({ status: known.status as CallStatus, sentAt: known.sentAt, seenAt: known.seenAt, onTheWayAt: known.onTheWayAt }, step)
  if (early) return (await saidAlready()) ?? refuse(early)
  // owr-s5-15: Answered on the locked basket's ask gives it to the one who asked (see the file's head); checked before the command.
  const give = step === 'SOLVED' && isAccessAskCode(known.type.code) ? await accessGiveOf(caller, context, known) : null
  // A queued answer from a tablet keeps the tablet's time when believable; the office answers now.
  const occurredAt = context.audience === 'floor' && body.occurredAt ? parseInstant(body.occurredAt) : null
  const { result, replayed } = await command(caller, { name: NAMES[step], idempotencyKey, input: { callId, step, ...body }, ...(occurredAt ? { deviceTime: occurredAt } : {}) }, async (tools) => {
    const after = await stepInCommand(tools, callId, step, {
      expectedVersion: body.version,
      said: { at: saidAt, sawPressAt: body.sawPressAt ? parseInstant(body.sawPressAt) : null },
      at: sentAtOf(saidAt ?? occurredAt, tools.now),
      takerId: context.actorId,
      actor: 'RESPONDER',
      resolutionCode: body.resolutionCode,
      resolutionNote: body.resolutionNote,
      reason: body.reason,
    })
    // owr-s5-15: the give in the same command (a refusal rolls the answer back: the ask stays open).
    if (give && !(await givenAlready(tools.tx, give))) await assignInCommand(tools, give.prepared)
    return { call: await callForReceipt(tools.tx, after, context, tools.now) }
  }).catch(async (error: unknown) => {
    // The two taps came in one moment: the first one was written while this one waited for the call.
    const said = await saidAlready()
    if (said) return { result: { call: said.call }, replayed: true }
    throw error
  })
  return { ...(await callAfter(caller, context, result)), replayed }
}

/** The outcome record must exist at the call's site (a task: of the site, or of its company with no site). */
async function outcomeAt(db: Reader, recordType: OutcomeType, recordId: string, call: CallRow): Promise<boolean> {
  const site = call.siteId
  switch (recordType) {
    case 'MaintenanceJob':
      return (await db.maintenanceJob.findUnique({ where: { id: recordId }, select: { siteId: true } }))?.siteId === site
    case 'MaintenanceRequest':
      return (await db.maintenanceRequest.findUnique({ where: { id: recordId }, select: { siteId: true } }))?.siteId === site
    case 'Nonconformance':
      return (await db.nonconformance.findUnique({ where: { id: recordId }, select: { siteId: true } }))?.siteId === site
    case 'Task': {
      const task = await db.task.findUnique({ where: { id: recordId }, select: { siteId: true, companyId: true } })
      return task !== null && (task.siteId === site || (task.siteId === null && task.companyId === call.station.companyId))
    }
  }
}

/** POST /production/calls/:callId/outcome: what the call led to, named once (open or closed). */
export async function nameOutcome(caller: CommandCaller, callId: string, body: { readonly version?: number | undefined; readonly recordType: OutcomeType; readonly recordId: string }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await knownCall(caller, context, callId)
  if (known.outcomeRecordType) refuse(CALL_REFUSALS.OUTCOME_NAMED)
  if (!(await caller.withClient((db) => outcomeAt(db, body.recordType, body.recordId, known)))) throw bodyIssue('recordId', `Not a ${body.recordType} of the call's site.`)
  const { result, replayed } = await command(caller, { name: 'production.nameCallOutcome', idempotencyKey, input: { callId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const call = (await lockCall(tx, callId))!
    assertVersion('call', call.version, body.version)
    if (call.outcomeRecordType) refuse(CALL_REFUSALS.OUTCOME_NAMED)
    await tx.helpCall.update({ where: { id: callId }, data: { outcomeRecordType: body.recordType, outcomeRecordId: body.recordId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const scope = scopeOfCall(call)
    tools.audit({ recordType: 'HelpCall', recordId: callId, ...scope, before: { outcomeRecordType: null, outcomeRecordId: null }, after: { outcomeRecordType: body.recordType, outcomeRecordId: body.recordId } })
    tools.emit({ type: 'help_call.changed', subject: callId, ...scope, payload: { callId, stationId: call.stationId, lineId: call.lineId, change: 'OUTCOME', outcomeRecordType: body.recordType } })
    return { call: await callForReceipt(tx, (await readCall(tx, callId))!, context, now) }
  })
  return { ...(await callAfter(caller, context, result)), replayed }
}
