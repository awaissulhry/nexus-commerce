import { saidAlways, inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SAFETY_INCIDENTS_MANAGE, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { cancelRefusal, closeRefusal, hasWhere, INCIDENT_LIMITS, refusalOf, severityOfKind, type IncidentKind, type IncidentSeverity, type IncidentStatus } from '@nexus/factory-domain/safety/incidents/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { assertVersion } from '../../people/employees/access'
import { actorIdOf, assertMay, assertMayWrite, officeOf, refuse } from './access'
// B-W2b-GF2: a fatal accident's deadline follows the incident's time.
import { endFatalReport, moveFatalDeadlines, startFatalReport } from './filings'
import { keepFatalBell, questionOf } from './owed'
import { callWaitsAgainInCommand, takeCallInCommand } from './hurt-calls'
import { refusedWaitsAgainInCommand } from './refused-reports'
import { UNNAMED_HURT } from './store'

/**
 * An incident's own writes (B-W2b-125; design plant.incidents record "EditModeBar for safety roles", pop-up "Close incident"
 * held while actions are open or a filing is due; floor.incident "The safety officer opens it → 'Seen by safety'"), office,
 * safety.incidents.manage over the incident, each one command at the version the screen read:
 *
 *   PATCH /safety/incidents/:id          kind, when, what, where, immediate action, the machine request, severity (OPEN only)
 *   POST  /safety/incidents/:id/seen     "seen by safety" (once; a second call answers the first)
 *   POST  /safety/incidents/:id/close    held while an action is open or an INAIL filing waits
 *   POST  /safety/incidents/:id/reopen   CLOSED → OPEN, nothing else changes
 *   POST  /safety/incidents/:id/cancel   a duplicate or a mistake, with the reason (held as close is); final
 *
 * The incident's row is locked and its version checked inside the command, before any write: every refusal is in words (the
 * guard's own refusal would be a 500).
 */

const MANAGE_WORDS = saidAlways('Incidents are kept by the safety roles.', 'Gli infortuni li tengono i ruoli della sicurezza.')

const LOCK_SELECT = { id: true, number: true, companyId: true, siteId: true, kind: true, status: true, version: true, seenAt: true, seenById: true, occurredAt: true, reportedAt: true, areaId: true, stationId: true, machineId: true, place: true, severity: true, what: true, immediateAction: true, maintenanceRequestId: true } as const

async function placeOf(caller: CommandCaller, incidentId: string) {
  if (!isUuid(incidentId)) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  const row = await caller.withClient((db) => db.incident.findUnique({ where: { id: incidentId }, select: { companyId: true, siteId: true, seenAt: true, seenById: true, number: true, version: true } }))
  if (!row) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  return row
}

async function locked(tx: CommandTx, incidentId: string, version: number | null) {
  await tx.$queryRaw`SELECT id FROM "Incident" WHERE id = ${incidentId}::uuid FOR UPDATE`
  const row = await tx.incident.findUnique({ where: { id: incidentId }, select: LOCK_SELECT })
  if (!row) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  if (version !== null) assertVersion('incident', row.version, version)
  return row
}

type Locked = Awaited<ReturnType<typeof locked>>

function changed(tools: CommandTools, row: Locked, change: 'EDITED' | 'CLOSED' | 'REOPENED' | 'CANCELLED' | 'PEOPLE_CHANGED', status: IncidentStatus): void {
  tools.emit({ type: 'incident.changed', subject: row.id, companyId: row.companyId, siteId: row.siteId, payload: { incidentId: row.id, number: row.number, change, status } })
}

async function onIncident<T>(caller: CommandCaller, incidentId: string, name: 'safety.editIncident' | 'safety.closeIncident' | 'safety.reopenIncident' | 'safety.cancelIncident' | 'safety.incidentFromCall', input: { readonly version: number }, idempotencyKey: string | undefined, work: (tools: CommandTools, row: Locked) => Promise<T>) {
  const context = officeOf(caller)
  const place = await placeOf(caller, incidentId)
  assertMay(context, SAFETY_INCIDENTS_VIEW, place)
  assertMayWrite(context, SAFETY_INCIDENTS_MANAGE, place, MANAGE_WORDS)
  const { result, replayed } = await command(caller, { name, idempotencyKey, input: { incidentId, ...input } }, async (tools) => work(tools, await locked(tools.tx, incidentId, input.version)))
  return { ...result, replayed }
}

export interface EditBody {
  readonly version: number
  readonly kind?: IncidentKind | undefined
  readonly occurredAt?: string | undefined
  readonly what?: string | undefined
  readonly areaId?: string | null | undefined
  readonly stationId?: string | null | undefined
  readonly machineId?: string | null | undefined
  readonly place?: string | null | undefined
  readonly immediateAction?: string | null | undefined
  readonly maintenanceRequestId?: string | null | undefined
  readonly severity?: IncidentSeverity | null | undefined
}

/** What a person typed freely about an accident: it may name who was hurt, and how. */
const FREE_WORDS: ReadonlySet<string> = new Set(['what', 'immediateAction', 'place'])

/**
 * A change of a report for the history, from what to what: its kind, how serious it is, its time, and which place, machine or repair it names. Of the
 * words typed freely only THAT they changed. The history is never cleaned and more people read it than the report: neither the words taken
 * out nor the new ones may stand there.
 */
function saidOf(row: Locked, data: Readonly<Record<string, unknown>>) {
  const plain = (value: unknown) => (value instanceof Date ? value.toISOString() : (value ?? null))
  const was = row as Readonly<Record<string, unknown>>
  const changed = Object.keys(data).filter((field) => plain(data[field]) !== plain(was[field]))
  const told = changed.filter((field) => !FREE_WORDS.has(field))
  const words = changed.filter((field) => FREE_WORDS.has(field))
  const of = (from: Readonly<Record<string, unknown>>) => Object.fromEntries(told.map((field) => [field, plain(from[field])]))
  return { before: of(was), after: { ...of(data), ...(words.length > 0 ? { changed: words } : {}) } }
}

/** PATCH /safety/incidents/:id. */
export function editIncident(caller: CommandCaller, incidentId: string, body: EditBody, idempotencyKey?: string) {
  return onIncident(caller, incidentId, 'safety.editIncident', body, idempotencyKey, async (tools, row) => {
    const { tx, now } = tools
    if (row.status !== 'OPEN') refuse(refusalOf('NOT_OPEN'))
    const where = {
      areaId: body.areaId !== undefined ? body.areaId : row.areaId,
      stationId: body.stationId !== undefined ? body.stationId : row.stationId,
      machineId: body.machineId !== undefined ? body.machineId : row.machineId,
      place: body.place !== undefined ? body.place?.trim() || null : row.place,
    }
    if (!hasWhere(where)) refuse(refusalOf('WHERE_MISSING', 'where'))
    const wrong =
      (body.areaId && !(await tx.orgArea.findFirst({ where: { id: body.areaId, siteId: row.siteId }, select: { id: true } }))) ||
      (body.stationId && !(await tx.station.findFirst({ where: { id: body.stationId, siteId: row.siteId }, select: { id: true } }))) ||
      (body.machineId && !(await tx.machine.findFirst({ where: { id: body.machineId, siteId: row.siteId }, select: { id: true } })))
    if (wrong) refuse(refusalOf('WHERE_OTHER_SITE', 'where'))
    if (body.maintenanceRequestId && !(await tx.maintenanceRequest.findFirst({ where: { id: body.maintenanceRequestId, siteId: row.siteId }, select: { id: true } }))) refuse(refusalOf('REQUEST_OTHER_SITE', 'maintenanceRequestId'))
    let occurredAt: Date | undefined
    if (body.occurredAt !== undefined) {
      occurredAt = new Date(body.occurredAt)
      if (!Number.isFinite(occurredAt.getTime())) throw new ValidationError('The time is not valid.', [{ path: 'body/occurredAt', ...inWords('Expected a time.', 'Serve un’ora.') }], 'L’ora non è valida.')
      if (occurredAt.getTime() > row.reportedAt.getTime()) refuse(refusalOf('OCCURRED_IN_FUTURE', 'occurredAt'))
    }
    if (body.kind !== undefined && body.kind !== 'INJURY' && row.kind === 'INJURY') {
      const injured = await tx.incidentPerson.count({ where: { incidentId: row.id, involvement: 'INJURED' } })
      if (injured > 0) refuse(refusalOf('STAYS_INJURY', 'kind'))
    }
    const severity = body.severity !== undefined ? body.severity : row.severity
    // Asked where the kind or the severity changes: the other words of an old report stay free.
    const wrongKind = body.kind === undefined && body.severity === undefined ? null : severityOfKind(body.kind ?? (row.kind as IncidentKind), severity as IncidentSeverity | null)
    if (wrongKind) refuse(refusalOf(wrongKind, body.severity !== undefined ? 'severity' : 'kind'))
    const data = {
      ...(body.kind !== undefined ? { kind: body.kind } : {}),
      ...(occurredAt ? { occurredAt } : {}),
      ...(body.what !== undefined ? { what: body.what.trim().slice(0, INCIDENT_LIMITS.what) } : {}),
      ...(body.areaId !== undefined ? { areaId: body.areaId } : {}),
      ...(body.stationId !== undefined ? { stationId: body.stationId } : {}),
      ...(body.machineId !== undefined ? { machineId: body.machineId } : {}),
      ...(body.place !== undefined ? { place: where.place?.slice(0, INCIDENT_LIMITS.place) ?? null } : {}),
      ...(body.immediateAction !== undefined ? { immediateAction: body.immediateAction?.trim().slice(0, INCIDENT_LIMITS.immediateAction) || null } : {}),
      ...(body.maintenanceRequestId !== undefined ? { maintenanceRequestId: body.maintenanceRequestId } : {}),
      ...(body.severity !== undefined ? { severity: body.severity } : {}),
    }
    if (Object.keys(data).length === 0) throw new ValidationError('Change at least one thing.', [{ path: 'body', ...inWords('Nothing to change.', 'Niente da cambiare.') }], 'Cambia almeno una cosa.')
    await tx.incident.update({ where: { id: row.id }, data: { ...data, version: row.version + 1, updatedAt: now }, select: { id: true } })
    // B-W2b-GF2: a fatal accident's report is due 24 hours after the corrected time.
    if (occurredAt && occurredAt.getTime() !== row.occurredAt.getTime()) await moveFatalDeadlines(tools, row, occurredAt)
    // The 24 hours of a fatal accident start with the word, not with the first thought of the report.
    const accident = { ...row, occurredAt: occurredAt ?? row.occurredAt }
    if (severity === 'FATAL' && row.severity !== 'FATAL') await startFatalReport(tools, accident, true)
    if (severity !== 'FATAL' && row.severity === 'FATAL') await endFatalReport(tools, accident)
    if (severity === 'FATAL' || row.severity === 'FATAL') await keepFatalBell(tools, accident)
    tools.audit({ action: 'safety.editIncident', recordType: 'Incident', recordId: row.id, companyId: row.companyId, siteId: row.siteId, ...saidOf(row, data) })
    changed(tools, row, 'EDITED', 'OPEN')
    return { incident: { id: row.id, version: row.version + 1 } }
  })
}

/** POST /safety/incidents/:id/seen: once; a second call answers the first (no write). */
export async function markSeen(caller: CommandCaller, incidentId: string, idempotencyKey?: string) {
  const context = officeOf(caller)
  const place = await placeOf(caller, incidentId)
  assertMay(context, SAFETY_INCIDENTS_VIEW, place)
  assertMayWrite(context, SAFETY_INCIDENTS_MANAGE, place, MANAGE_WORDS)
  if (place.seenAt) return { incident: { id: incidentId, version: place.version, seenAt: place.seenAt.toISOString(), first: false }, replayed: false }
  const { result, replayed } = await command(caller, { name: 'safety.seeIncident', idempotencyKey, input: { incidentId } }, async (tools) => {
    const row = await locked(tools.tx, incidentId, null)
    if (row.seenAt) {
      tools.audit({ action: 'safety.seeIncident', recordType: 'Incident', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { seenBefore: row.seenAt.toISOString() } })
      return { incident: { id: row.id, version: row.version, seenAt: row.seenAt.toISOString(), first: false } }
    }
    // A closed or cancelled incident changes nothing (the guard): one never seen stays so.
    if (row.status !== 'OPEN') refuse(refusalOf('NOT_OPEN'))
    await tools.tx.incident.update({ where: { id: row.id }, data: { seenAt: tools.now, seenById: actorIdOf(tools.context), version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.seeIncident', recordType: 'Incident', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { seenAt: tools.now.toISOString() } })
    tools.emit({ type: 'incident.seen', subject: row.id, companyId: row.companyId, siteId: row.siteId, payload: { incidentId: row.id, number: row.number, seenAt: tools.now.toISOString() } })
    return { incident: { id: row.id, version: row.version + 1, seenAt: tools.now.toISOString(), first: true } }
  })
  return { ...result, replayed }
}

/** Who was hurt and is "a colleague, not named yet": the report to INAIL cannot name them, so the accident is not over. */
const unnamedOf = (tx: CommandTx, incidentId: string) => tx.incidentPerson.count({ where: { incidentId, ...UNNAMED_HURT } })

async function holds(tx: CommandTx, incidentId: string) {
  const [actionsOpen, filingsWaiting, filed] = await Promise.all([
    tx.incidentAction.count({ where: { incidentId, status: 'OPEN' } }),
    tx.inailFiling.count({ where: { incidentId, status: { in: ['WAITING_CERTIFICATE', 'DUE'] } } }),
    tx.inailFiling.count({ where: { incidentId, status: 'FILED' } }),
  ])
  return { actionsOpen, filingsWaiting, filed }
}

/** POST /safety/incidents/:id/close: it asks what Today's row asks (./owed.ts), else one press would end what the law still wants. */
export function closeIncident(caller: CommandCaller, incidentId: string, body: { readonly version: number }, idempotencyKey?: string) {
  return onIncident(caller, incidentId, 'safety.closeIncident', body, idempotencyKey, async (tools, row) => {
    refuse(closeRefusal({ status: row.status as IncidentStatus, kind: row.kind as IncidentKind, severity: row.severity as IncidentSeverity | null, ...(await holds(tools.tx, row.id)), unnamed: await unnamedOf(tools.tx, row.id), question: (await questionOf(tools.tx, row.id)).question }))
    await tools.tx.incident.update({ where: { id: row.id }, data: { status: 'CLOSED', closedAt: tools.now, closedById: actorIdOf(tools.context), version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.closeIncident', recordType: 'Incident', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: { status: 'OPEN' }, after: { status: 'CLOSED' } })
    changed(tools, row, 'CLOSED', 'CLOSED')
    return { incident: { id: row.id, version: row.version + 1, status: 'CLOSED' as const } }
  })
}

/** POST /safety/incidents/:id/reopen: CLOSED → OPEN; nothing else of it changes in the same update (the guard's rule). */
export function reopenIncident(caller: CommandCaller, incidentId: string, body: { readonly version: number }, idempotencyKey?: string) {
  return onIncident(caller, incidentId, 'safety.reopenIncident', body, idempotencyKey, async (tools, row) => {
    if (row.status !== 'CLOSED') refuse(refusalOf('NOT_CLOSED'))
    await tools.tx.incident.update({ where: { id: row.id }, data: { status: 'OPEN', closedAt: null, closedById: null, version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.reopenIncident', recordType: 'Incident', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: { status: 'CLOSED' }, after: { status: 'OPEN' } })
    await keepFatalBell(tools, row)
    changed(tools, row, 'REOPENED', 'OPEN')
    return { incident: { id: row.id, version: row.version + 1, status: 'OPEN' as const } }
  })
}

/** POST /safety/incidents/:id/cancel: a duplicate or a mistake; final, so it is no way round the close (cancelRefusal). */
export function cancelIncident(caller: CommandCaller, incidentId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  return onIncident(caller, incidentId, 'safety.cancelIncident', body, idempotencyKey, async (tools, row) => {
    refuse(cancelRefusal({ status: row.status as IncidentStatus, severity: row.severity as IncidentSeverity | null, ...(await holds(tools.tx, row.id)) }))
    const reason = body.reason.trim().slice(0, INCIDENT_LIMITS.reason)
    // Made of a call for help and taken back as a mistake: the call has no report any more and waits again.
    const { helpCallId } = await tools.tx.incident.findUniqueOrThrow({ where: { id: row.id }, select: { helpCallId: true } })
    if (helpCallId) await callWaitsAgainInCommand(tools, helpCallId, row)
    // Made of a report that had not arrived: that one waits again.
    await refusedWaitsAgainInCommand(tools, row.id)
    await tools.tx.incident.update({ where: { id: row.id }, data: { status: 'CANCELLED', helpCallId: null, cancelledAt: tools.now, cancelledById: actorIdOf(tools.context), cancelReason: reason, version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.cancelIncident', recordType: 'Incident', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: { status: 'OPEN' }, after: { status: 'CANCELLED', reasonGiven: true } })
    await keepFatalBell(tools, row)
    changed(tools, row, 'CANCELLED', 'CANCELLED')
    return { incident: { id: row.id, version: row.version + 1, status: 'CANCELLED' as const } }
  })
}

/** POST /safety/incidents/:id/from-call: this report is the one of that call (somebody made it from a tablet); null: it is not, the call waits again. */
export function setIncidentCall(caller: CommandCaller, incidentId: string, body: { readonly version: number; readonly callId: string | null }, idempotencyKey?: string) {
  return onIncident(caller, incidentId, 'safety.incidentFromCall', body, idempotencyKey, async (tools, row) => {
    const { tx, now } = tools
    const before = (await tx.incident.findUniqueOrThrow({ where: { id: incidentId }, select: { helpCallId: true } })).helpCallId
    if (row.status !== 'OPEN') refuse(refusalOf('NOT_OPEN'))
    if (body.callId !== null && before !== null && before !== body.callId) refuse(refusalOf('HAS_OTHER_CALL'))
    if (body.callId !== null && before === null) await takeCallInCommand(tools, body.callId, row.siteId)
    await tx.incident.update({ where: { id: incidentId }, data: { helpCallId: body.callId, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    if (body.callId === null && before !== null) await callWaitsAgainInCommand(tools, before, row)
    tools.audit({ recordType: 'Incident', recordId: incidentId, companyId: row.companyId, siteId: row.siteId, before: { helpCallId: before }, after: { helpCallId: body.callId } })
    changed(tools, row, 'EDITED', row.status as IncidentStatus)
    return { incident: { id: incidentId, version: row.version + 1, status: row.status as IncidentStatus } }
  })
}
