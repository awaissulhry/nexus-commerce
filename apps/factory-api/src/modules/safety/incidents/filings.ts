import { saidAlways, inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { theOneHurt } from '@nexus/factory-domain/safety/incidents/owed'
import { certificateRefusal, dueAtOf, fatalDueAtOf, fileRefusal, filingsToAdd, filingTypeFor, INAIL_REMINDER_HOURS, INAIL_TIMER_KIND, INCIDENT_LIMITS, refusalOf, reminderPlan, type FilingStatus, type FilingType } from '@nexus/factory-domain/safety/incidents/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { cancelTimerInCommand, cancelTimersOfRecord, setTimerInCommand } from '../../../platform/timers/service'
import { assertVersion } from '../../people/employees/access'
import { actorIdOf, assertMay, assertMayWrite, officeOf, refuse } from './access'
import { isOurs, keepFatalBell, OURS } from './owed'

/**
 * The INAIL filings (B-W2b-125; QHS-268 "the INAIL reporting deadline tracker", D.Lgs. 81/2008 art. 18 c.1 r; design
 * plant.incidents tab Authority notice, pop-up "Record INAIL filing"): INAIL filing stays a manual send on the INAIL portal
 * (no API); Nexus records it. safety.incidents.people over the incident, each one command:
 *
 *   POST /safety/incidents/:id/filings                         an injured person's absence: the filing it calls for (from one
 *                                                              day beyond the event's, the statistical communication; over
 *                                                              three days, the insurance report), with the certificate when
 *                                                              it is in hand (DUE, the 48-hour clock started) or WAITING
 *   PATCH /safety/incidents/:id/filings/:filingId              absence days, the certificate's reference and time (DUE now,
 *                                                              or the deadline moved); a statistical one growing past three
 *                                                              days gets the insurance report too, in the same command
 *   POST /safety/incidents/:id/filings/:filingId/file          filed on the INAIL portal: when, INAIL's protocol number
 *   POST /safety/incidents/:id/filings/:filingId/not-needed    decided not needed; …/needed back (WAITING or DUE again)
 *
 * The countdown: dueAt = the certificate's time + 48 hours exactly (the guard's rule); every read gives the server's now and
 * the minutes left (store.ts / protected.ts countdownOf); the screens count down from dueAt. The reminder: each DUE filing
 * keeps date timers (platform/timers, key INAIL_FILING_DUE:-24h, :-4h and at the deadline; rules.ts reminderPlan), fired by
 * the scheduler's `timers.fire` within a minute; ./notices.ts tells the people who keep the filings (bell + digest). A filing
 * filed, not needed or moved cancels or moves its timers in the same command. Answers carry ids, states and deadlines only:
 * never a type, an absence or a certificate (a command's answer is kept in its receipt).
 *
 * B-W2b-GF2 (Owner G505 A): a fatal or presumed fatal accident is its own filing, type FATAL (POST …/filings with `fatal`
 * true): DUE at once, due 24 hours after the incident happened (DPR 1124/1965 art. 53, by any means that proves it was sent),
 * with no absence and no certificate (FATAL_NO_CERTIFICATE); its reminders as any DUE filing's (the 24-hour stage has passed
 * when it is added: it fires at once). The incident's time corrected moves the deadline of a FATAL filing still open
 * (lifecycle.ts editIncident → `moveFatalDeadlines`). The severity FATAL starts it by itself (`startFatalReport`); another severity ends one
 * that nobody sent.
 */

/** A fatal accident's report runs from the accident: no absence, no certificate. */
const NO_CERTIFICATE = { expectedAbsenceDays: null, certificateReference: null, certificateReceivedAt: null } as const
const PEOPLE_WORDS = saidAlways('The INAIL filings are kept by the safety roles and HR.', 'Le denunce INAIL le tengono i ruoli della sicurezza e l’ufficio del personale.')
const TIMER_RECORD = 'InailFiling'

async function placeOf(caller: CommandCaller, incidentId: string) {
  if (!isUuid(incidentId)) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  const row = await caller.withClient((db) => db.incident.findUnique({ where: { id: incidentId }, select: { companyId: true, siteId: true } }))
  if (!row) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  return row
}

async function lockedIncident(tx: CommandTx, incidentId: string) {
  await tx.$queryRaw`SELECT id FROM "Incident" WHERE id = ${incidentId}::uuid FOR UPDATE`
  const row = await tx.incident.findUnique({ where: { id: incidentId }, select: { id: true, number: true, companyId: true, siteId: true, kind: true, status: true, occurredAt: true } })
  if (!row) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  if (row.status !== 'OPEN') refuse(refusalOf('NOT_OPEN'))
  return row
}

type Incident = Awaited<ReturnType<typeof lockedIncident>>

/** Keeps a filing's reminders in step: a DUE filing has its stages' timers, any other none. */
export async function syncReminders(tools: CommandTools, incident: Pick<Incident, 'id' | 'number' | 'companyId' | 'siteId'>, filing: { readonly id: string; readonly status: FilingStatus; readonly dueAt: Date | null }, why: string): Promise<void> {
  const record = { type: TIMER_RECORD, id: filing.id }
  if (filing.status !== 'DUE' || filing.dueAt === null) {
    await cancelTimersOfRecord(tools, record, why)
    return
  }
  const plan = reminderPlan(filing.dueAt, tools.now)
  const keys = new Set(plan.map((stage) => stage.timerKey))
  for (const hours of INAIL_REMINDER_HOURS) {
    const timerKey = hours === 0 ? INAIL_TIMER_KIND : `${INAIL_TIMER_KIND}:-${hours}h`
    if (!keys.has(timerKey)) await cancelTimerInCommand(tools, record, timerKey, 'GONE')
  }
  for (const stage of plan) {
    await setTimerInCommand(tools, { record, recordLabel: incident.number, timerKey: stage.timerKey, dueAt: filing.dueAt, fireAt: stage.fireAt, companyId: incident.companyId, siteId: incident.siteId, payload: { incidentId: incident.id, hoursBefore: stage.hoursBefore } })
  }
}

function filingEvent(tools: CommandTools, incident: Incident, filing: { readonly id: string; readonly status: FilingStatus; readonly dueAt: Date | null }, change: 'ADDED' | 'EDITED' | 'CERTIFICATE' | 'FILED' | 'NOT_NEEDED' | 'NEEDED' | 'RECEIPT'): void {
  tools.emit({ type: 'inail_filing.changed', subject: incident.id, companyId: incident.companyId, siteId: incident.siteId, payload: { incidentId: incident.id, filingId: filing.id, change, status: filing.status, dueAt: filing.dueAt?.toISOString() ?? null } })
}

const toDate = (value: string, path: string): Date => {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) throw new ValidationError('The time is not valid.', [{ path: `body/${path}`, ...inWords('Expected a time.', 'Serve un’ora.') }], 'L’ora non è valida.')
  return date
}

async function guard(caller: CommandCaller, incidentId: string) {
  const context = officeOf(caller)
  const place = await placeOf(caller, incidentId)
  assertMay(context, SAFETY_INCIDENTS_VIEW, place)
  assertMayWrite(context, SAFETY_INCIDENTS_PEOPLE, place, PEOPLE_WORDS)
}

/** Inserts the filings an absence calls for; answers their ids, states and deadlines. */
async function insertFilings(tools: CommandTools, incident: Incident, personId: string, types: readonly FilingType[], fields: { expectedAbsenceDays: number | null; certificateReference: string | null; certificateReceivedAt: Date | null }) {
  const made = []
  for (const type of types) {
    const id = newId()
    // B-W2b-GF2: a fatal accident's report is due 24 hours after the accident, at once (no certificate).
    const fatal = type === 'FATAL'
    const dueAt = fatal ? fatalDueAtOf(incident.occurredAt) : fields.certificateReceivedAt ? dueAtOf(fields.certificateReceivedAt) : null
    const status: FilingStatus = fatal || fields.certificateReceivedAt ? 'DUE' : 'WAITING_CERTIFICATE'
    await tools.tx.inailFiling.create({
      data: {
        id,
        siteId: incident.siteId,
        incidentId: incident.id,
        incidentPersonId: personId,
        type,
        key: `inail:${personId}:${type}`,
        expectedAbsenceDays: fatal ? null : fields.expectedAbsenceDays,
        certificateReference: fatal ? null : fields.certificateReference,
        certificateReceivedAt: fatal ? null : fields.certificateReceivedAt,
        dueAt,
        status,
        createdAt: tools.now,
        updatedAt: tools.now,
        createdById: actorIdOf(tools.context),
      },
      select: { id: true },
    })
    // The audit row names neither the type nor the absence nor the certificate (protected): the state and the deadline.
    tools.audit({ action: 'safety.addInailFiling', recordType: 'InailFiling', recordId: id, companyId: incident.companyId, siteId: incident.siteId, after: { incidentId: incident.id, status, dueAt: dueAt?.toISOString() ?? null } })
    const filing = { id, status, dueAt }
    await syncReminders(tools, incident, filing, 'The filing changed.')
    filingEvent(tools, incident, filing, 'ADDED')
    made.push({ id, version: 1, status, dueAt: dueAt?.toISOString() ?? null })
  }
  return made
}

export interface AddFilingBody {
  readonly incidentPersonId: string
  /** Required unless `fatal` (the absence decides the filing). */
  readonly expectedAbsenceDays?: number | undefined
  /** B-W2b-GF2: a fatal or presumed fatal accident (type FATAL). */
  readonly fatal?: boolean | undefined
  readonly certificateReference?: string | undefined
  readonly certificateReceivedAt?: string | undefined
}

/** POST /safety/incidents/:id/filings. */
export async function addFiling(caller: CommandCaller, incidentId: string, body: AddFilingBody, idempotencyKey?: string) {
  await guard(caller, incidentId)
  const receivedAt = body.certificateReceivedAt ? toDate(body.certificateReceivedAt, 'certificateReceivedAt') : null
  const { result, replayed } = await command(caller, { name: 'safety.addInailFiling', idempotencyKey, input: { incidentId, ...body } }, async (tools) => {
    const incident = await lockedIncident(tools.tx, incidentId)
    const person = isUuid(body.incidentPersonId) ? await tools.tx.incidentPerson.findFirst({ where: { id: body.incidentPersonId, incidentId }, select: { id: true, involvement: true, employeeId: true, noDaysReportAt: true } }) : null
    if (!person) throw new NotFoundError('Person not found.')
    if (incident.kind !== 'INJURY' || person.involvement !== 'INJURED' || person.employeeId === null) refuse(refusalOf('FILING_NOT_EMPLOYEE', 'incidentPersonId'))
    const existing = (await tools.tx.inailFiling.findMany({ where: { incidentPersonId: person!.id }, select: { type: true } })).map((row) => row.type as FilingType)
    // B-W2b-GF2: a fatal accident's report takes neither an absence nor a certificate; one per person.
    if (body.fatal === true) {
      if (body.expectedAbsenceDays !== undefined || body.certificateReference !== undefined || receivedAt) refuse(refusalOf('FATAL_NO_CERTIFICATE', body.expectedAbsenceDays !== undefined ? 'expectedAbsenceDays' : 'certificateReceivedAt'))
      if (existing.includes('FATAL')) refuse(refusalOf('FILING_EXISTS', 'fatal'))
      const filings = await insertFilings(tools, incident, person!.id, ['FATAL'], NO_CERTIFICATE)
      await keepFatalBell(tools, incident)
      return { filings }
    }
    if (body.expectedAbsenceDays === undefined) throw new ValidationError('Say how many days of absence the certificate gives, or that the accident was fatal.', [{ path: 'body/expectedAbsenceDays', ...inWords('Expected the days of absence.', 'Servono i giorni di assenza.') }], 'Indica quanti giorni di assenza dà il certificato, o che l’infortunio è stato mortale.')
    const absenceDays = body.expectedAbsenceDays
    if (receivedAt) refuse(certificateRefusal(receivedAt, { occurredAt: incident.occurredAt, now: tools.now }))
    if (filingTypeFor(absenceDays) === null) refuse(refusalOf('NO_FILING_NEEDED', 'expectedAbsenceDays'))
    const types = filingsToAdd(absenceDays, existing)
    if (types.length === 0) refuse(refusalOf('FILING_EXISTS', 'expectedAbsenceDays'))
    const filings = await insertFilings(tools, incident, person!.id, types, { expectedAbsenceDays: absenceDays, certificateReference: body.certificateReference?.trim().slice(0, INCIDENT_LIMITS.certificate) || null, certificateReceivedAt: receivedAt })
    // The days are written: the answer "no report by days is needed" no longer stands.
    if (person!.noDaysReportAt !== null) await tools.tx.incidentPerson.update({ where: { id: person!.id }, data: { noDaysReportAt: null, noDaysReportById: null, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    await keepFatalBell(tools, incident)
    return { filings }
  })
  return { ...result, replayed }
}

/**
 * POST …/people/:personId/no-days-report | …/days-report-open: one truthful answer for one hurt person of ours. No day was lost, so INAIL needs
 * no report by days (a filing of 0 days is no filing); after a fatal accident: no normal report either. It is the person's own row, not a word on
 * the whole accident: one may stay at home and another have a scratch. Taken back, the question is asked again.
 */
export async function answerDays(caller: CommandCaller, incidentId: string, personId: string, none: boolean, body: { readonly version: number }, idempotencyKey?: string) {
  await guard(caller, incidentId)
  if (!isUuid(personId)) throw new NotFoundError('Person not found.')
  const { result, replayed } = await command(caller, { name: none ? 'safety.noDaysReport' : 'safety.daysReportOpen', idempotencyKey, input: { incidentId, personId, ...body } }, async (tools) => {
    const incident = await lockedIncident(tools.tx, incidentId)
    const person = await tools.tx.incidentPerson.findFirst({ where: { id: personId, incidentId }, select: { version: true, involvement: true, ...OURS, noDaysReportAt: true, inailFilings: { where: { type: { not: 'FATAL' } }, select: { id: true } } } })
    if (!person) throw new NotFoundError('Person not found.')
    assertVersion('person', person.version, body.version)
    if (none && (incident.kind !== 'INJURY' || person.involvement !== 'INJURED' || !isOurs(person))) refuse(refusalOf('FILING_NOT_EMPLOYEE'))
    // A report by days stands: it is marked "not needed" itself.
    if (none && person.inailFilings.length > 0) refuse(refusalOf('FILING_EXISTS'))
    const same = (person.noDaysReportAt !== null) === none
    if (!same) await tools.tx.incidentPerson.update({ where: { id: personId }, data: { noDaysReportAt: none ? tools.now : null, noDaysReportById: none ? actorIdOf(tools.context) : null, version: person.version + 1, updatedAt: tools.now }, select: { id: true } })
    // Whose answer, never what it says of their health: that stands on the person and goes with it.
    tools.audit({ action: none ? 'safety.noDaysReport' : 'safety.daysReportOpen', recordType: 'IncidentPerson', recordId: personId, companyId: incident.companyId, siteId: incident.siteId, after: { incidentId, answered: none, ...(same ? { already: true } : {}) } })
    await keepFatalBell(tools, incident)
    tools.emit({ type: 'incident.changed', subject: incident.id, companyId: incident.companyId, siteId: incident.siteId, payload: { incidentId: incident.id, number: incident.number, change: 'PEOPLE_CHANGED', status: 'OPEN' } })
    return { person: { id: personId, version: person.version + (same ? 0 : 1) } }
  })
  return { ...result, replayed }
}

const FILING_ROW = { id: true, incidentPersonId: true, type: true, status: true, expectedAbsenceDays: true, actualAbsenceDays: true, certificateReference: true, certificateReceivedAt: true, dueAt: true, version: true } as const

async function lockedFiling(tx: CommandTx, incidentId: string, filingId: string, version: number) {
  if (!isUuid(filingId)) throw new NotFoundError('Filing not found.', 'Denuncia non trovata.')
  await tx.$queryRaw`SELECT id FROM "InailFiling" WHERE id = ${filingId}::uuid FOR UPDATE`
  const row = await tx.inailFiling.findFirst({ where: { id: filingId, incidentId }, select: FILING_ROW })
  if (!row) throw new NotFoundError('Filing not found.', 'Denuncia non trovata.')
  assertVersion('filing', row.version, version)
  if (row.status === 'FILED') refuse(refusalOf('FILING_FILED'))
  return row
}

export interface EditFilingBody {
  readonly version: number
  readonly expectedAbsenceDays?: number | null | undefined
  readonly actualAbsenceDays?: number | null | undefined
  readonly certificateReference?: string | null | undefined
  readonly certificateReceivedAt?: string | undefined
}

/** PATCH /safety/incidents/:id/filings/:filingId. */
export async function editFiling(caller: CommandCaller, incidentId: string, filingId: string, body: EditFilingBody, idempotencyKey?: string) {
  await guard(caller, incidentId)
  const receivedAt = body.certificateReceivedAt ? toDate(body.certificateReceivedAt, 'certificateReceivedAt') : null
  const { result, replayed } = await command(caller, { name: 'safety.editInailFiling', idempotencyKey, input: { incidentId, filingId, ...body } }, async (tools) => {
    const incident = await lockedIncident(tools.tx, incidentId)
    const row = await lockedFiling(tools.tx, incidentId, filingId, body.version)
    // B-W2b-GF2: a fatal accident's report runs from the accident: no absence, no certificate.
    if (row.type === 'FATAL') refuse(refusalOf('FATAL_NO_CERTIFICATE'))
    if (receivedAt) refuse(certificateRefusal(receivedAt, { occurredAt: incident.occurredAt, now: tools.now }))
    const certificateMoved = receivedAt !== null && receivedAt.getTime() !== row.certificateReceivedAt?.getTime()
    const status: FilingStatus = certificateMoved && row.status === 'WAITING_CERTIFICATE' ? 'DUE' : (row.status as FilingStatus)
    const dueAt = certificateMoved ? dueAtOf(receivedAt!) : row.dueAt
    const data = {
      ...(body.expectedAbsenceDays !== undefined ? { expectedAbsenceDays: body.expectedAbsenceDays } : {}),
      ...(body.actualAbsenceDays !== undefined ? { actualAbsenceDays: body.actualAbsenceDays } : {}),
      ...(body.certificateReference !== undefined ? { certificateReference: body.certificateReference?.trim().slice(0, INCIDENT_LIMITS.certificate) || null } : {}),
      ...(certificateMoved ? { certificateReceivedAt: receivedAt, dueAt, status } : {}),
    }
    if (Object.keys(data).length === 0) throw new ValidationError('Change at least one thing.', [{ path: 'body', ...inWords('Nothing to change.', 'Niente da cambiare.') }], 'Cambia almeno una cosa.')
    await tools.tx.inailFiling.update({ where: { id: row.id }, data: { ...data, version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.editInailFiling', recordType: 'InailFiling', recordId: row.id, companyId: incident.companyId, siteId: incident.siteId, before: { status: row.status, dueAt: row.dueAt?.toISOString() ?? null }, after: { status, dueAt: dueAt?.toISOString() ?? null, changed: Object.keys(data) } })
    const filing = { id: row.id, status, dueAt }
    // Reminders move only with the deadline or the state (an edit of the days never fires a stage twice).
    if (certificateMoved) await syncReminders(tools, incident, filing, 'The filing changed.')
    filingEvent(tools, incident, filing, certificateMoved ? 'CERTIFICATE' : 'EDITED')
    // A statistical communication whose absence grows past three days: the insurance report too (B-W2b-91), the new
    // certificate's time when this change brought one.
    const days = body.actualAbsenceDays ?? body.expectedAbsenceDays ?? null
    let added: { id: string; version: number; status: FilingStatus; dueAt: string | null }[] = []
    if (days !== null && row.type === 'STATISTICAL') {
      const existing = (await tools.tx.inailFiling.findMany({ where: { incidentPersonId: row.incidentPersonId }, select: { type: true } })).map((other) => other.type as FilingType)
      const types = filingsToAdd(days, existing).filter((type) => type === 'INSURANCE')
      if (types.length > 0) added = await insertFilings(tools, incident, row.incidentPersonId, types, { expectedAbsenceDays: days, certificateReference: receivedAt ? (body.certificateReference?.trim() || null) : null, certificateReceivedAt: receivedAt })
    }
    return { filing: { id: row.id, version: row.version + 1, status, dueAt: dueAt?.toISOString() ?? null }, added }
  })
  return { ...result, replayed }
}

/** POST /safety/incidents/:id/filings/:filingId/file: filed on the INAIL portal (a manual send), recorded here. */
export async function fileFiling(caller: CommandCaller, incidentId: string, filingId: string, body: { readonly version: number; readonly filedAt: string; readonly protocolNumber: string }, idempotencyKey?: string) {
  await guard(caller, incidentId)
  const filedAt = toDate(body.filedAt, 'filedAt')
  const { result, replayed } = await command(caller, { name: 'safety.fileInailFiling', idempotencyKey, input: { incidentId, filingId, ...body } }, async (tools) => {
    const incident = await lockedIncident(tools.tx, incidentId)
    const row = await lockedFiling(tools.tx, incidentId, filingId, body.version)
    if (row.status === 'NOT_NEEDED') refuse(refusalOf('FILING_NOT_NEEDED_NOW'))
    refuse(fileRefusal({ status: row.status as FilingStatus, certificateReceivedAt: row.certificateReceivedAt, type: row.type as FilingType, occurredAt: incident.occurredAt }, filedAt, tools.now))
    await tools.tx.inailFiling.update({ where: { id: row.id }, data: { status: 'FILED', filedAt, filedById: actorIdOf(tools.context), protocolNumber: body.protocolNumber.trim().slice(0, INCIDENT_LIMITS.protocol), version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.fileInailFiling', recordType: 'InailFiling', recordId: row.id, companyId: incident.companyId, siteId: incident.siteId, before: { status: row.status }, after: { status: 'FILED', filedAt: filedAt.toISOString(), late: row.dueAt !== null && filedAt.getTime() > row.dueAt.getTime() } })
    const filing = { id: row.id, status: 'FILED' as const, dueAt: row.dueAt }
    await syncReminders(tools, incident, filing, 'The filing was recorded as filed on the INAIL portal.')
    filingEvent(tools, incident, filing, 'FILED')
    return { filing: { id: row.id, version: row.version + 1, status: 'FILED' as const, dueAt: row.dueAt?.toISOString() ?? null } }
  })
  return { ...result, replayed }
}

/** POST …/not-needed | …/needed. */
export async function setNeeded(caller: CommandCaller, incidentId: string, filingId: string, needed: boolean, body: { readonly version: number }, idempotencyKey?: string) {
  await guard(caller, incidentId)
  const { result, replayed } = await command(caller, { name: needed ? 'safety.needInailFiling' : 'safety.skipInailFiling', idempotencyKey, input: { incidentId, filingId, ...body } }, async (tools) => {
    const incident = await lockedIncident(tools.tx, incidentId)
    const row = await lockedFiling(tools.tx, incidentId, filingId, body.version)
    if (needed && row.status !== 'NOT_NEEDED') refuse(refusalOf('FILING_NOT_NEEDED_NOW'))
    // B-W2b-GF2: a fatal accident's report is DUE again at once (its deadline runs from the accident).
    const status: FilingStatus = needed ? (row.certificateReceivedAt || row.type === 'FATAL' ? 'DUE' : 'WAITING_CERTIFICATE') : 'NOT_NEEDED'
    const data = needed ? { status, notNeededAt: null, notNeededById: null } : { status, notNeededAt: tools.now, notNeededById: actorIdOf(tools.context) }
    if (!needed && row.status === 'NOT_NEEDED') {
      // Marked not needed already: nothing changes (the audit row says it was asked again).
      tools.audit({ action: 'safety.skipInailFiling', recordType: 'InailFiling', recordId: row.id, companyId: incident.companyId, siteId: incident.siteId, after: { status: 'NOT_NEEDED', already: true } })
      return { filing: { id: row.id, version: row.version, status: 'NOT_NEEDED' as FilingStatus, dueAt: row.dueAt?.toISOString() ?? null } }
    }
    await tools.tx.inailFiling.update({ where: { id: row.id }, data: { ...data, version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: needed ? 'safety.needInailFiling' : 'safety.skipInailFiling', recordType: 'InailFiling', recordId: row.id, companyId: incident.companyId, siteId: incident.siteId, before: { status: row.status }, after: { status } })
    const filing = { id: row.id, status, dueAt: row.dueAt }
    await syncReminders(tools, incident, filing, 'The filing was marked not needed.')
    filingEvent(tools, incident, filing, needed ? 'NEEDED' : 'NOT_NEEDED')
    await keepFatalBell(tools, incident)
    return { filing: { id: row.id, version: row.version + 1, status, dueAt: row.dueAt?.toISOString() ?? null } }
  })
  return { ...result, replayed }
}

// ---- the worst severity: the report of a fatal accident starts with it --------------------------------------------------

/** A fatal accident's report runs again, or is not needed: the severity said so (the same row, event and reminders as the person's own press). */
async function turnFatal(tools: CommandTools, incident: Incident, row: { readonly id: string; readonly status: string; readonly version: number }, needed: boolean): Promise<void> {
  const status: FilingStatus = needed ? 'DUE' : 'NOT_NEEDED'
  const dueAt = fatalDueAtOf(incident.occurredAt)
  const data = needed ? { notNeededAt: null, notNeededById: null } : { notNeededAt: tools.now, notNeededById: actorIdOf(tools.context) }
  await tools.tx.inailFiling.update({ where: { id: row.id }, data: { ...data, status, dueAt, version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ action: needed ? 'safety.needInailFiling' : 'safety.skipInailFiling', recordType: 'InailFiling', recordId: row.id, companyId: incident.companyId, siteId: incident.siteId, before: { status: row.status }, after: { status, bySeverity: true } })
  await syncReminders(tools, incident, { id: row.id, status, dueAt }, 'The severity of the accident changed.')
  filingEvent(tools, incident, { id: row.id, status, dueAt }, needed ? 'NEEDED' : 'NOT_NEEDED')
}

/**
 * The accident is fatal, or a life is in danger: the 24 hours run from the accident, so they start here and not when somebody thinks of the
 * report. The ONE hurt person has it at once, when they are of the company. Of several, also with one from outside, nobody but a person can say
 * whose life it is: Today asks (./owed.ts). `said`: the severity was said now; else a person was written down.
 */
export async function startFatalReport(tools: CommandTools, incident: Incident, said: boolean): Promise<void> {
  const people = await tools.tx.incidentPerson.findMany({ where: { incidentId: incident.id, involvement: 'INJURED' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, ...OURS, inailFilings: { where: { type: 'FATAL' }, select: { id: true, status: true, version: true } } } })
  if (said) {
    // Said again: what the severity itself ended runs again, for each of them; what a person marked "not needed" stays theirs.
    const ended = people.flatMap((person) => person.inailFilings).filter((filing) => filing.status === 'NOT_NEEDED')
    const words = ended.length === 0 ? [] : await tools.tx.auditLog.findMany({ where: { recordType: 'InailFiling', recordId: { in: ended.map((filing) => filing.id) }, action: { in: ['safety.skipInailFiling', 'safety.needInailFiling'] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { recordId: true, after: true } })
    const again = ended.filter((filing) => (words.find((word) => word.recordId === filing.id)?.after as { bySeverity?: boolean } | null)?.bySeverity === true)
    for (const filing of again) await turnFatal(tools, incident, filing, true)
    if (again.length > 0) return
  }
  const person = theOneHurt(people.map((row) => ({ ...row, ours: isOurs(row) })))
  // A report names a staff record: a colleague who has none yet is named first, and then it starts (./people.ts).
  if (!person?.employeeId) return
  const [own] = person.inailFilings
  if (!own) await insertFilings(tools, incident, person.id, ['FATAL'], NO_CERTIFICATE)
  else if (said && own.status === 'NOT_NEEDED') await turnFatal(tools, incident, own, true)
}

/** The severity was corrected: a report of a fatal accident that nobody sent is not needed (it stands there, and runs again with the severity). */
export async function endFatalReport(tools: CommandTools, incident: Incident): Promise<void> {
  for (const row of await tools.tx.inailFiling.findMany({ where: { incidentId: incident.id, type: 'FATAL', status: 'DUE' }, select: { id: true, status: true, version: true } })) await turnFatal(tools, incident, row, false)
}

// ---- B-W2b-GF2: the incident's time corrected moves a fatal accident's deadline -------------------------------------

/**
 * Inside the incident's edit (lifecycle.ts), after its time moved: each FATAL filing of it still open (DUE, or marked not
 * needed) takes the new deadline, 24 hours after the corrected time (the guard's rule), and its reminders follow. A FILED
 * one keeps the deadline it was filed against.
 */
export async function moveFatalDeadlines(tools: CommandTools, incident: Pick<Incident, 'id' | 'number' | 'companyId' | 'siteId'>, occurredAt: Date): Promise<void> {
  const rows = await tools.tx.inailFiling.findMany({ where: { incidentId: incident.id, type: 'FATAL', status: { in: ['DUE', 'NOT_NEEDED'] } }, select: { id: true, status: true, dueAt: true, version: true } })
  const dueAt = fatalDueAtOf(occurredAt)
  for (const row of rows) {
    if (row.dueAt?.getTime() === dueAt.getTime()) continue
    await tools.tx.inailFiling.update({ where: { id: row.id }, data: { dueAt, version: row.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'safety.editInailFiling', recordType: 'InailFiling', recordId: row.id, companyId: incident.companyId, siteId: incident.siteId, before: { status: row.status, dueAt: row.dueAt?.toISOString() ?? null }, after: { status: row.status, dueAt: dueAt.toISOString(), changed: ['dueAt'] } })
    const filing = { id: row.id, status: row.status as FilingStatus, dueAt }
    await syncReminders(tools, incident, filing, 'The incident\'s time was corrected.')
    tools.emit({ type: 'inail_filing.changed', subject: incident.id, companyId: incident.companyId, siteId: incident.siteId, payload: { incidentId: incident.id, filingId: row.id, change: 'EDITED', status: filing.status, dueAt: dueAt.toISOString() } })
  }
}
