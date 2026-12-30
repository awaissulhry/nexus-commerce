import { said, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { isOpenCall, OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { asksForReport, calledOffByAnother, hurtCallState, hurtReportDueAt, hurtReportLaw, hurtTimerPlan, NO_REPORT_REASONS, saidMistake, takenBackWithHelp, type ClosedCall, type NoReportReason } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { isForgotten, SHIFT_MS, type Comer, type HurtCall } from '@nexus/factory-domain/production/calls/ring'
import { SAFETY_INCIDENTS_MANAGE, SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_REPORT, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { refusalOf } from '@nexus/factory-domain/safety/incidents/rules'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { command, runCommand, type CommandCaller, type CommandSettings, type CommandTools, type CommandTx } from '../../../core/command'
import { cancelTimersOfRecord, setTimerInCommand } from '../../../platform/timers/service'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { withLeft } from '../../production/calls/left'
import { placeReaderOf } from '../../production/calls/place-words'
import { stepInCommand } from '../../production/calls/station'
import { placeLocalesOf } from '../../production/calls/store'
import { assertMay, assertMayWrite, may, officeOf, refuse, type Placed } from './access'

/**
 * From the call for a hurt person to the accident's report. A call that is closed is over for the floor; for safety it is not, unless who
 * called took it back themself before anybody came: it waits here until one of three presses, each with its way back:
 *
 *   POST /safety/incidents {helpCallId}                     the report is made of the call (./report.ts): its time, its place, who called
 *   POST /safety/incidents/:incidentId/from-call {callId}   it is that report: somebody made it from the tablet (null: no, it is not)
 *   POST /safety/incidents/calls/:callId/no-report {reason} no report, and why: one of four choices, never free words
 *   POST /safety/incidents/calls/:callId/no-report/take-back
 *   POST /safety/incidents/calls/:callId/close              one that nobody closed
 *   GET  /safety/incidents/calls                            what waits, the oldest first: when, where, until when; never a name, never a word
 *                                                           of the call
 *
 * A call that nobody closed is not over, and still a question: once no phone rings for it any more (a shift without a sign of life) it stands on the list
 * too, with the same bells, and one press closes it first (POST /safety/incidents/calls/:callId/close); then it asks as every other one.
 *
 * "Why not" is an audit row of the call (as other decisions here), so it stays for good and says who. The bells are timers of the call
 * (now, four hours before the time, at the time), taken away by each of the three presses.
 *
 * Who reads the health in such a call: ./call-health.ts. The safety people read it here (./protected.ts openCall): they need no right to the
 * calls themselves.
 */

type Client = FactoryClient | CommandTx
export const NO_REPORT = 'safety.noReportOfCall'
export const NO_REPORT_BACK = 'safety.noReportTakenBack'
const TIMER_RECORD = 'HelpCall'
/** The list shows this many; `more` says that there are others. */
export const HURT_CALLS_SHOWN = 50
/** A report made on the tablet lies this near the call. */
const NEAR_MS = 12 * 3_600_000

/** Over for the floor, and still a question for safety (factory-domain asksForReport). One whose health was erased after its term asks nothing any more. */
const OVER = { healthErasedAt: null, status: { in: ['SOLVED' as const, 'CANCELLED' as const] } }
/**
 * The call that is about the same person hurt: whoever called said so (production/calls/same.ts), so the two are one accident and ask for one report,
 * whatever their age. Nothing else ever links two calls.
 */
const LEADS_TO = 'HelpCall'
/** Who came to a call and did not take it back. */
const CAME: Prisma.HelpCallComerWhereInput = { OR: [{ ended: null }, { ended: 'CLOSED' }] }
/** What says whether a call goes on in another one, and when it showed the last sign of life. */
const LIFE = {
  outcomeRecordType: true, status: true, sentAt: true, createdAt: true, seenAt: true, pressedAgainAt: true, rungAt: true, onTheWayAt: true, cancelledAt: true,
  comers: { where: CAME, orderBy: { comingAt: 'asc' }, select: { personId: true, comingAt: true, hereAt: true } },
} as const satisfies Prisma.HelpCallSelect
type Life = HurtCall & { readonly outcomeRecordType: string | null; readonly onTheWayAt: Date | null; readonly cancelledAt: Date | null; readonly comers: readonly Comer[] }
const goesOn = (call: Pick<Life, 'outcomeRecordType'>): boolean => call.outcomeRecordType === LEADS_TO
type Ended = Life & { readonly id: string; readonly lapsedAt: Date | null; readonly workerId: string | null; readonly cancelledById: string | null }
/** What went before the end of these calls, by the last call of each accident: somebody stood there; the person had called before. */
interface Before {
  readonly helped: ReadonlySet<string>
  readonly calledTwice: ReadonlySet<string>
}
const closing = (call: Ended, before: Before): ClosedCall => ({ status: call.status, lapsed: call.lapsedAt !== null, callerId: call.workerId, closedById: call.cancelledById, helped: before.helped.has(call.id), calledTwice: before.calledTwice.has(call.id) })
const isOver = (call: Ended, before: Before): boolean => !goesOn(call) && asksForReport(closing(call, before))

const CALL_SELECT = {
  ...LIFE,
  id: true,
  solvedAt: true,
  cancelledById: true,
  lapsedAt: true,
  siteId: true,
  place: true,
  standsElsewhere: true,
  stationId: true,
  workerId: true,
  employeeId: true,
  type: { select: { code: true } },
  station: { select: { id: true, code: true, name: true, companyId: true } },
  incident: { select: { id: true, number: true } },
} as const

/** The reason somebody gave for no report, per call; a call where it was taken back has none. */
async function noReportsOf(db: Client, callIds: readonly string[]): Promise<Map<string, NoReportReason>> {
  if (callIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { recordType: 'HelpCall', recordId: { in: [...callIds] }, action: { in: [NO_REPORT, NO_REPORT_BACK] } }, select: { recordId: true, action: true, after: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const found = new Map<string, NoReportReason>()
  for (const row of rows) {
    if (row.recordId === null) continue
    const reason = (row.after as { reason?: string } | null)?.reason
    if (row.action === NO_REPORT && (NO_REPORT_REASONS as readonly string[]).includes(reason ?? '')) found.set(row.recordId, reason as NoReportReason)
    else found.delete(row.recordId)
  }
  return found
}

const countryOf = (site: { readonly address: unknown; readonly company: { readonly country: string } }): string => (site.address as { country?: string } | null)?.country ?? site.company.country

/** One accident, more calls: a person hurt who went on and called again. Since when (the first of them), all of them, and whether an earlier one is without a report. */
interface Accident {
  since: Date
  readonly callIds: string[]
  calledTwice: boolean
}
export async function accidentsOf(db: Client, calls: readonly { readonly id: string; readonly sentAt: Date }[]): Promise<Map<string, Accident>> {
  const found = new Map<string, Accident>(calls.map((call) => [call.id, { since: call.sentAt, callIds: [call.id], calledTwice: false }]))
  let asked = new Map(calls.map((call) => [call.id, call.id]))
  while (asked.size > 0) {
    const earlier = await db.helpCall.findMany({ where: { outcomeRecordType: LEADS_TO, outcomeRecordId: { in: [...asked.keys()] } }, select: { ...LIFE, id: true, outcomeRecordId: true, incident: { select: { id: true } } } })
    const next = new Map<string, string>()
    for (const row of earlier.filter(goesOn)) {
      const last = asked.get(row.outcomeRecordId!)!
      const accident = found.get(last)!
      if (accident.callIds.includes(row.id)) continue
      accident.callIds.push(row.id)
      if (row.sentAt.getTime() < accident.since.getTime()) accident.since = row.sentAt
      if (row.incident === null) accident.calledTwice = true
      next.set(row.id, last)
    }
    asked = next
  }
  return found
}

/** Of these calls: those where somebody came and stood there, at that call or at an earlier one of the same accident; and those whose person had called before in it. */
async function beforeEndOf(db: Client, calls: readonly { readonly id: string; readonly sentAt: Date }[]): Promise<Before> {
  if (calls.length === 0) return { helped: new Set(), calledTwice: new Set() }
  const accidents = await accidentsOf(db, calls)
  const lastOf = new Map([...accidents].flatMap(([last, accident]) => accident.callIds.map((id) => [id, last] as const)))
  const there = await db.helpCallComer.findMany({ where: { callId: { in: [...lastOf.keys()] }, hereAt: { not: null }, OR: [{ ended: null }, { ended: 'CLOSED' }] }, distinct: ['callId'], select: { callId: true } })
  return { helped: new Set(there.map((row) => lastOf.get(row.callId)!)), calledTwice: new Set([...accidents].filter(([, accident]) => accident.calledTwice).map(([last]) => last)) }
}

/** Who came to each of these accidents, with their times: a floor worker by name only where the site names who does what. */
async function cameTo(db: Client, accidents: ReadonlyMap<string, Accident>) {
  const lastOf = new Map([...accidents].flatMap(([last, accident]) => accident.callIds.map((id) => [id, last] as const)))
  const rows = lastOf.size === 0 ? [] : await db.helpCallComer.findMany({ where: { callId: { in: [...lastOf.keys()] } }, orderBy: [{ comingAt: 'asc' }, { id: 'asc' }], select: { callId: true, siteId: true, personId: true, comingAt: true, hereAt: true, ended: true } })
  if (rows.length === 0) return new Map<string, { name: string | null; office: boolean; at: string; here: string | null; withdrew: boolean }[]>()
  const ids = [...new Set(rows.map((row) => row.personId))]
  const workers = new Map((await db.worker.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
  const users = new Map((await db.user.findMany({ where: { id: { in: ids }, audience: 'OFFICE' }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
  const gates = await workerGatesFor(db as FactoryClient, rows.map((row) => row.siteId))
  const came = new Map<string, { name: string | null; office: boolean; at: string; here: string | null; withdrew: boolean }[]>()
  for (const row of rows) {
    const office = !workers.has(row.personId)
    const name = office ? (users.get(row.personId) ?? null) : gates.at(row.siteId).open ? (workers.get(row.personId) ?? null) : null
    const last = lastOf.get(row.callId)!
    came.set(last, [...(came.get(last) ?? []), { name, office, at: row.comingAt.toISOString(), here: row.hereAt?.toISOString() ?? null, withdrew: row.ended === 'WITHDREW' }])
  }
  return came
}

/** One call, for its bell (./notices.ts): was it said to be a mistake? */
export async function isSaidMistake(db: Client, callId: string): Promise<boolean> {
  const call = await db.helpCall.findUnique({ where: { id: callId }, select: CALL_SELECT })
  return call !== null && saidMistake(closing(call, await beforeEndOf(db, [call])))
}

/** What waits for a report, over the sites this person sees incidents of. */
export async function hurtCallsWaiting(caller: CommandCaller, query: { readonly companyId?: string | undefined; readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  return caller.withClient(async (db) => {
    const sites = (await db.site.findMany({ where: { ...(query.companyId ? { companyId: query.companyId } : {}), ...(query.siteId ? { id: query.siteId } : {}) }, select: { id: true, code: true, name: true, companyId: true, address: true, company: { select: { country: true } } } })).filter((site) => may(context, SAFETY_INCIDENTS_VIEW, { companyId: site.companyId, siteId: site.id }))
    if (sites.length === 0) return { calls: [], more: false }
    const now = new Date()
    const found = await db.helpCall.findMany({
      where: { siteId: { in: sites.map((site) => site.id) }, type: { code: SAFETY_CODE }, OR: [{ incident: null, ...OVER }, openSince(now)] },
      select: CALL_SELECT,
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    })
    const rows = await withLeft(db, found)
    const answered = await noReportsOf(db, rows.map((row) => row.id))
    const before = await beforeEndOf(db, rows.filter((row) => row.status === 'CANCELLED'))
    const waiting = rows.filter((row) => (isOpenCall(row.status) ? isForgotten(row, row.comers, now) : isOver(row, before) && hurtCallState({ hasReport: false, noReport: answered.get(row.id) ?? null }) === 'WAITS'))
    const page = waiting.slice(0, HURT_CALLS_SHOWN)
    const accidents = await accidentsOf(db, page)
    const since = (row: { readonly id: string }) => accidents.get(row.id)!.since
    // A report the tablet sent in the same hours may be this one already: one press says so.
    const near = page.length === 0 ? [] : await db.incident.findMany({ where: { siteId: { in: [...new Set(page.map((row) => row.siteId))] }, helpCallId: null, status: 'OPEN', occurredAt: { gte: new Date(Math.min(...page.map((row) => since(row).getTime())) - NEAR_MS) } }, select: { id: true, number: true, kind: true, siteId: true, occurredAt: true, version: true }, orderBy: { occurredAt: 'asc' } })
    const siteOf = new Map(sites.map((site) => [site.id, site]))
    const came = await cameTo(db, accidents)
    // The place as it was said, in the language of who reads (production/calls/place-words).
    const readPlace = await placeReaderOf(db, context, page.map((row) => ({ place: row.place, companyId: row.station.companyId })), await placeLocalesOf(db, page.map((row) => row.station.companyId)))
    return {
      calls: page.map((row) => {
        const site = siteOf.get(row.siteId)!
        const at = { companyId: site.companyId, siteId: site.id }
        return {
          id: row.id,
          companyId: site.companyId,
          site: { id: site.id, code: site.code, name: site.name },
          calledAt: since(row).toISOString(),
          closedAt: (row.solvedAt ?? row.cancelledAt)?.toISOString() ?? null,
          /** Nobody closed it, and no phone rings for it any more: first it is closed here. */
          stillOpen: isOpenCall(row.status),
          /** They called twice for one person, and took the last call back. */
          calledTwice: row.status === 'CANCELLED' && before.calledTwice.has(row.id) && !calledOffByAnother(closing(row, before)),
          /** Somebody else than the caller said that it was a mistake: ask before you believe it. */
          calledOff: calledOffByAnother(closing(row, before)),
          /** The caller took it back when somebody stood there already. */
          takenBack: takenBackWithHelp(closing(row, before)),
          /** Said to be a mistake: the first question is whether it was. */
          mistake: saidMistake(closing(row, before)),
          came: came.get(row.id) ?? [],
          // Where the caller stood, when the call only hangs at a station: the place they said, or nothing.
          station: row.standsElsewhere ? null : { id: row.station.id, code: row.station.code, name: row.station.name },
          place: row.standsElsewhere ? readPlace({ place: row.place, companyId: row.station.companyId }).place : null,
          dueAt: hurtReportDueAt(since(row)).toISOString(),
          law: hurtReportLaw(countryOf(site)),
          callerKnown: row.employeeId !== null || row.workerId !== null,
          reports: near.filter((one) => one.siteId === row.siteId && Math.abs(one.occurredAt.getTime() - since(row).getTime()) <= NEAR_MS).slice(0, 3).map((one) => ({ id: one.id, number: one.number, kind: one.kind, occurredAt: one.occurredAt.toISOString(), version: one.version })),
          canOpen: may(context, SAFETY_INCIDENTS_PEOPLE, at),
          canReport: may(context, SAFETY_INCIDENTS_REPORT, at),
          canAnswer: may(context, SAFETY_INCIDENTS_MANAGE, at),
        }
      }),
      more: waiting.length > page.length,
    }
  })
}

/** Nothing to do any more (seen behind the call's lock): nothing written. */
class NotNow extends Error {}

/** The open calls that may be forgotten: sent longer ago than a shift. */
const openSince = (now: Date) => ({ healthErasedAt: null, status: { in: [...OPEN_CALL_STATUSES] }, sentAt: { lt: new Date(now.getTime() - SHIFT_MS) } }) satisfies Prisma.HelpCallWhereInput

/** The call of a hurt person at this place, its row locked so that two people never make two reports of it. */
export async function lockHurtCall(tx: CommandTx, callId: string, siteId?: string) {
  const none = new NotFoundError('Call not found.', 'Chiamata non trovata.')
  if (!isUuid(callId)) throw none
  await tx.$queryRaw`SELECT id FROM "HelpCall" WHERE id = ${callId}::uuid FOR UPDATE`
  const row = await tx.helpCall.findUnique({ where: { id: callId }, select: CALL_SELECT })
  if (!row || row.type.code !== SAFETY_CODE || (siteId !== undefined && row.siteId !== siteId)) throw none
  return (await withLeft(tx, [row]))[0]!
}

/** The call takes its report: one of a call; the bells stop. (A report taken back as a mistake has let its call go.) */
export async function takeCallInCommand(tools: CommandTools, callId: string, siteId: string) {
  const call = await lockHurtCall(tools.tx, callId, siteId)
  if (call.incident) refuse({ ...refusalOf('CALL_HAS_REPORT'), message: `This call has its report already: ${call.incident.number}.` })
  await cancelTimersOfRecord(tools, { type: TIMER_RECORD, id: callId }, 'The report is made.')
  return call
}

async function setBells(tools: CommandTools, call: { readonly id: string; readonly sentAt: Date }, place: Placed): Promise<void> {
  const dueAt = hurtReportDueAt((await accidentsOf(tools.tx, [call])).get(call.id)!.since)
  for (const bell of hurtTimerPlan(dueAt, tools.now)) await setTimerInCommand(tools, { record: { type: TIMER_RECORD, id: call.id }, recordLabel: SAFETY_CODE, timerKey: bell.timerKey, dueAt, fireAt: bell.fireAt, ...place })
}

/** Its report is not of this call any more, or was taken back as a mistake: the call waits again, with its bells. */
export async function callWaitsAgainInCommand(tools: CommandTools, callId: string, place: Placed): Promise<void> {
  await setBells(tools, await lockHurtCall(tools.tx, callId), { companyId: place.companyId, siteId: place.siteId })
}

async function placeOfCall(caller: CommandCaller, callId: string): Promise<Placed> {
  const row = isUuid(callId) ? await caller.withClient((db) => db.helpCall.findUnique({ where: { id: callId }, select: { siteId: true, type: { select: { code: true } }, station: { select: { companyId: true } } } })) : null
  if (!row || row.type.code !== SAFETY_CODE) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  const place = { companyId: row.station.companyId, siteId: row.siteId }
  assertMay(officeOf(caller), SAFETY_INCIDENTS_VIEW, place, 'Call')
  assertMayWrite(officeOf(caller), SAFETY_INCIDENTS_MANAGE, place, said('The safety people say why there is no report.', 'Perché non c’è un rapporto lo dicono le persone della sicurezza.'))
  return place
}

/** No report is made of this call, and why. */
export async function noReportOfCall(caller: CommandCaller, callId: string, body: { readonly reason: NoReportReason }, idempotencyKey?: string) {
  const place = await placeOfCall(caller, callId)
  const { result, replayed } = await command(caller, { name: NO_REPORT, idempotencyKey, input: { callId, ...body } }, async (tools) => {
    const call = await lockHurtCall(tools.tx, callId)
    if (isOpenCall(call.status)) refuse(refusalOf('CALL_OPEN'))
    if (call.incident) refuse({ ...refusalOf('CALL_HAS_REPORT'), message: `This call has its report already: ${call.incident.number}.` })
    tools.audit({ action: NO_REPORT, recordType: 'HelpCall', recordId: callId, ...place, after: { reason: body.reason } })
    await cancelTimersOfRecord(tools, { type: TIMER_RECORD, id: callId }, 'No report is needed.')
    return { callId, reason: body.reason }
  })
  return { ...result, replayed }
}

/** Nobody closed this call, and no phone rings for it any more: the safety people close it, once they know how it went. Then it asks for its report. */
export async function closeForgotten(caller: CommandCaller, callId: string, idempotencyKey?: string) {
  await placeOfCall(caller, callId)
  const context = officeOf(caller)
  const { result, replayed } = await command(caller, { name: 'safety.closeForgottenCall', idempotencyKey, input: { callId } }, async (tools) => {
    const call = await lockHurtCall(tools.tx, callId)
    // One that still rings is closed by who is there, never from a desk.
    if (isOpenCall(call.status) && !isForgotten(call, call.comers, tools.now)) refuse(refusalOf('CALL_OPEN'))
    if (isOpenCall(call.status)) await stepInCommand(tools, callId, 'SOLVED', { at: tools.now, takerId: context.actorId, actor: 'RESPONDER' })
    return { callId, closed: true }
  })
  return { ...result, replayed }
}

/**
 * The bells of the calls that became forgotten a moment ago (the minute's cron of the calls: production/calls/escalation.ts): the same as when a call
 * is closed, once for each call.
 */
export async function ringForgotten(caller: CommandCaller, settings: CommandSettings, onError: (error: unknown, callId: string) => void): Promise<number> {
  const now = settings.clock.now()
  const rows = await caller.withClient(async (db) => {
    const open = await db.helpCall.findMany({ where: { ...openSince(now), type: { code: SAFETY_CODE } }, select: { id: true }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }] })
    if (open.length === 0) return []
    // Those that have their bells already never stand in the way of the next one, however many there are.
    const rung = new Set((await db.dueTimer.findMany({ where: { recordType: TIMER_RECORD, recordId: { in: open.map((row) => row.id) } }, distinct: ['recordId'], select: { recordId: true } })).map((timer) => timer.recordId))
    const waiting = open.filter((row) => !rung.has(row.id)).slice(0, 200)
    return waiting.length === 0 ? [] : withLeft(db, await db.helpCall.findMany({ where: { id: { in: waiting.map((row) => row.id) } }, select: CALL_SELECT, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }] }))
  })
  let count = 0
  for (const call of rows.filter((row) => isForgotten(row, row.comers, now))) {
    try {
      await runCommand(caller, { name: 'safety.reportWaits', idempotencyKey: `hurt-call-open:${call.id}`, input: { callId: call.id } }, async (tools) => {
        const again = await lockHurtCall(tools.tx, call.id)
        // Closed or pressed again this moment: nothing to say.
        if (!isForgotten(again, again.comers, tools.now)) throw new NotNow()
        await setBells(tools, again, { companyId: call.station.companyId, siteId: call.siteId })
        return { callId: call.id }
      }, settings)
      count++
    } catch (error) {
      if (!(error instanceof NotNow)) onError(error, call.id)
    }
  }
  return count
}

/** The way back: the call waits again. */
export async function takeBackNoReport(caller: CommandCaller, callId: string, idempotencyKey?: string) {
  const place = await placeOfCall(caller, callId)
  const { result, replayed } = await command(caller, { name: NO_REPORT_BACK, idempotencyKey, input: { callId } }, async (tools) => {
    const call = await lockHurtCall(tools.tx, callId)
    const given = (await noReportsOf(tools.tx, [callId])).get(callId) ?? null
    if (given !== null) {
      tools.audit({ action: NO_REPORT_BACK, recordType: 'HelpCall', recordId: callId, ...place, before: { reason: given } })
      if (!call.incident) await setBells(tools, call, place)
    }
    return { callId, waits: true }
  })
  return { ...result, replayed }
}

/** A call for a hurt person was closed, and not by the one who called as their own mistake: the bells of its report. Once per call; nothing for a call that has its report already. */
export async function hurtCallClosed(caller: CommandCaller, payload: { readonly callId: string }, cause: { readonly causationId?: string } = {}): Promise<boolean> {
  if (caller.factoryContext?.audience !== 'system') return false
  const found = await caller.withClient(async (db) => {
    const row = await db.helpCall.findUnique({ where: { id: payload.callId }, select: CALL_SELECT })
    if (!row || row.type.code !== SAFETY_CODE || row.incident) return null
    // One that nobody had closed in a whole shift has its bells already (ringForgotten).
    const rings = await db.dueTimer.findFirst({ where: { recordType: TIMER_RECORD, recordId: row.id }, select: { id: true } })
    return { call: row, before: await beforeEndOf(db, [row]), rings: rings !== null }
  })
  if (!found) return false
  const { call } = found
  if (!isOver(call, found.before)) {
    // It asks for no report (its caller took it back, or it is about the same person as another call): the bells it got while nobody closed it go away.
    if (found.rings && !isOpenCall(call.status)) {
      await command(caller, { name: 'safety.reportWaits', idempotencyKey: `hurt-call-quiet:${call.id}`, input: { callId: call.id }, ...(cause.causationId ? { causationId: cause.causationId } : {}) }, async (tools) => {
        await cancelTimersOfRecord(tools, { type: TIMER_RECORD, id: call.id }, said('The call asks for no report.', 'Questa chiamata non chiede nessun rapporto.'))
        return { callId: call.id }
      })
    }
    return false
  }
  if (found.rings) return true
  await command(caller, { name: 'safety.reportWaits', idempotencyKey: `hurt-call:${call.id}`, input: { callId: call.id }, ...(cause.causationId ? { causationId: cause.causationId } : {}) }, async (tools) => {
    const again = await lockHurtCall(tools.tx, call.id)
    if (!again.incident) await setBells(tools, again, { companyId: call.station.companyId, siteId: call.siteId })
    return { callId: call.id }
  })
  return true
}

export function hurtCallHandlers(): EventHandler[] {
  return [
    defineHandler({
      name: 'safety.reportAfterCall',
      events: ['help_call.answered', 'help_call.changed'],
      async handle(event, { caller }) {
        const payload = event.payload as { readonly callId: string; readonly status?: string; readonly change?: string }
        if (payload.status === 'SOLVED' || payload.status === 'CANCELLED' || payload.change === 'LAPSED') await hurtCallClosed(caller, payload, { causationId: event.eventId })
      },
    }),
  ]
}
