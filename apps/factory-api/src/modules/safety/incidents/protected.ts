import type { FastifyRequest } from 'fastify'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { said, saidAlways, inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { countdownOf, filingStateOf, INCIDENT_LAW, INCIDENT_LIMITS, INAIL_RULE, INAIL_RULE_WORDS, PROTECTED_LAW, type BodyPart, type BodySide, type FilingStatus, type FilingType, type InjuryNature, type Involvement } from '@nexus/factory-domain/safety/incidents/rules'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { command, type CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { downloadFile, systemCallerOf } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { assertMay, assertMayWrite, may, officeOf, placeCaller, type Placed } from './access'
import { accidentsOf } from './hurt-calls'
import { userNames } from './store'

/**
 * Protected data (B-W2b-125; QHS-270 "injury details as protected data", GDPR art. 9; design plant.incidents "People involved:
 * visible to safety and HR roles; every view recorded", "Person and injury columns only for safety and HR roles, behind a
 * 'Show people' toggle that is recorded"; B-W2b-91's view log): the ONLY reads of IncidentPerson and InailFiling values.
 * safety.incidents.people over the incident; each read is a command that writes the view first (ProtectedView: who looked, at
 * whose data, when), and the values are read AFTER that command commits and returned as they stand: a command's answer is
 * kept in its receipt, so no value ever enters one (B-W2b-77's rule for figures behind a gate).
 *
 *   POST /safety/incidents/:id/people/open                       the people and their injuries (INCIDENT_PERSON, OPEN, per person)
 *   POST /safety/incidents/:id/filings/open                      the INAIL filings (INAIL_FILING, OPEN, per filing)
 *   POST /safety/incidents/people                                "Show people" on the list (INCIDENT_PEOPLE_LIST, LIST, per company)
 *   POST /safety/incidents/:id/filings/:filingId/receipt/:fileId/open   INAIL's receipt (INAIL_FILING, COPY), a presigned GET
 *   POST /safety/incidents/calls/:callId/open                    a call for a hurt person: who called, the words, the answer, the files (HURT_CALL, OPEN,
 *                                                                per call of the same accident); with or without a report of it
 *   POST /safety/incidents/calls/:callId/files/:fileId/open      one of its photos or voice notes (HURT_CALL, COPY), a presigned GET
 *
 * A view is recorded for an office user only (ProtectedView.viewerId); nothing here is open to the floor or a partner.
 */

const PEOPLE_WORDS = saidAlways('The people involved and the INAIL filings are seen by the safety roles and HR, each view recorded.', 'Le persone coinvolte e le denunce INAIL le vedono i ruoli della sicurezza e l’ufficio del personale, e ogni lettura è registrata.')

async function incidentFor(caller: CommandCaller, context: OfficeContext, incidentId: string) {
  if (!isUuid(incidentId)) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  const row = await caller.withClient((db) => db.incident.findUnique({ where: { id: incidentId }, select: { id: true, number: true, companyId: true, siteId: true, occurredAt: true } }))
  if (!row) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  assertMay(context, SAFETY_INCIDENTS_VIEW, row)
  assertMayWrite(context, SAFETY_INCIDENTS_PEOPLE, row, PEOPLE_WORDS)
  return row
}

interface ViewRow {
  readonly recordType: 'INCIDENT_PERSON' | 'INAIL_FILING' | 'INCIDENT_PEOPLE_LIST'
  readonly recordId: string | null
  readonly employeeId: string | null
  readonly companyId: string
  readonly what: 'OPEN' | 'LIST' | 'COPY'
}

/** Writes the views (one command: the view log and its audit row on the incident). */
async function recordViews(caller: CommandCaller, context: OfficeContext, name: 'safety.openIncidentPeople' | 'safety.openInailFilings' | 'safety.showIncidentPeople' | 'safety.openInailReceipt', audited: { readonly id: string; readonly companyId: string; readonly siteId: string }[], views: readonly ViewRow[]): Promise<void> {
  await command(caller, { name, input: { incidents: audited.map((incident) => incident.id), views: views.length } }, async (tools) => {
    await tools.tx.protectedView.createMany({ data: views.map((view) => ({ id: newId(), companyId: view.companyId, recordType: view.recordType, recordId: view.recordId, employeeId: view.employeeId, what: view.what, viewerId: context.actorId, viewedAt: tools.now })) })
    // The audit row names the incident and how many views, never a person (the view log keeps whose data it was).
    for (const incident of audited) tools.audit({ action: name, recordType: 'Incident', recordId: incident.id, companyId: incident.companyId, siteId: incident.siteId, after: { what: views[0]?.what ?? 'OPEN', views: views.length } })
    return { recorded: views.length }
  })
}

const PERSON_VALUES = {
  id: true,
  incidentId: true,
  involvement: true,
  employeeId: true,
  outsideName: true,
  colleague: true,
  bodyParts: true,
  bodySide: true,
  nature: true,
  firstAidGiven: true,
  sentToHospital: true,
  noDaysReportAt: true,
  version: true,
  employee: { select: { displayName: true } },
  _count: { select: { inailFilings: true } },
} as const

function personOut(row: { id: string; involvement: string; employeeId: string | null; outsideName: string | null; colleague: boolean; bodyParts: string[]; bodySide: string | null; nature: string | null; firstAidGiven: boolean; noDaysReportAt: Date | null; sentToHospital: boolean; version: number; employee: { displayName: string } | null; _count: { inailFilings: number } }) {
  return {
    id: row.id,
    involvement: row.involvement as Involvement,
    employee: row.employeeId ? { id: row.employeeId, name: row.employee?.displayName ?? '' } : null,
    outsideName: row.outsideName,
    colleague: row.colleague,
    bodyParts: row.bodyParts as BodyPart[],
    bodySide: row.bodySide as BodySide | null,
    nature: row.nature as InjuryNature | null,
    firstAidGiven: row.firstAidGiven,
    sentToHospital: row.sentToHospital,
    /** Somebody answered that INAIL needs no report by days for them. */
    noDaysReport: row.noDaysReportAt !== null,
    filings: row._count.inailFilings,
    version: row.version,
  }
}

/** POST /safety/incidents/:id/people/open. */
export async function openPeople(caller: CommandCaller, incidentId: string) {
  const context = officeOf(caller)
  const incident = await incidentFor(caller, context, incidentId)
  const ids = await caller.withClient((db) => db.incidentPerson.findMany({ where: { incidentId }, select: { id: true, employeeId: true } }))
  if (ids.length > 0) await recordViews(caller, context, 'safety.openIncidentPeople', [incident], ids.map((person) => ({ recordType: 'INCIDENT_PERSON', recordId: person.id, employeeId: person.employeeId, companyId: incident.companyId, what: 'OPEN' })))
  // Read after the views are recorded; a person added meanwhile is left out (it was not recorded as seen).
  const seen = new Set(ids.map((person) => person.id))
  const rows = await caller.withClient((db) => db.incidentPerson.findMany({ where: { incidentId, id: { in: [...seen] } }, select: PERSON_VALUES, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  return { incident: { id: incident.id, number: incident.number }, people: rows.map(personOut), recorded: ids.length > 0, law: PROTECTED_LAW }
}

const FILING_VALUES = {
  id: true,
  incidentPersonId: true,
  type: true,
  status: true,
  expectedAbsenceDays: true,
  actualAbsenceDays: true,
  certificateReference: true,
  certificateReceivedAt: true,
  dueAt: true,
  filedAt: true,
  filedById: true,
  protocolNumber: true,
  notNeededAt: true,
  notNeededById: true,
  version: true,
  person: { select: { employeeId: true, outsideName: true, employee: { select: { displayName: true } } } },
} as const

/** POST /safety/incidents/:id/filings/open. */
export async function openFilings(caller: CommandCaller, incidentId: string) {
  const context = officeOf(caller)
  const incident = await incidentFor(caller, context, incidentId)
  const ids = await caller.withClient((db) => db.inailFiling.findMany({ where: { incidentId }, select: { id: true, person: { select: { employeeId: true } } } }))
  if (ids.length > 0) await recordViews(caller, context, 'safety.openInailFilings', [incident], ids.map((filing) => ({ recordType: 'INAIL_FILING', recordId: filing.id, employeeId: filing.person.employeeId, companyId: incident.companyId, what: 'OPEN' })))
  const now = new Date()
  const rows = await caller.withClient((db) => db.inailFiling.findMany({ where: { incidentId, id: { in: ids.map((filing) => filing.id) } }, select: FILING_VALUES, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  const receipts = await caller.withClient((db) => db.storedFile.findMany({ where: { recordType: 'InailFiling', recordId: { in: rows.map((row) => row.id) }, status: 'AVAILABLE' }, select: { id: true, recordId: true, originalName: true }, orderBy: [{ availableAt: 'desc' }, { id: 'desc' }] }))
  const users = await caller.withClient((db) => userNames(db, rows.flatMap((row) => [row.filedById, row.notNeededById])))
  return {
    incident: { id: incident.id, number: incident.number, occurredAt: incident.occurredAt.toISOString() },
    now: now.toISOString(),
    filings: rows.map((row) => ({
      id: row.id,
      personId: row.incidentPersonId,
      person: { employeeId: row.person.employeeId, name: row.person.employee?.displayName ?? row.person.outsideName ?? '' },
      type: row.type as FilingType,
      status: row.status as FilingStatus,
      state: filingStateOf({ status: row.status as FilingStatus, dueAt: row.dueAt }, now),
      expectedAbsenceDays: row.expectedAbsenceDays,
      actualAbsenceDays: row.actualAbsenceDays,
      certificateReference: row.certificateReference,
      certificateReceivedAt: row.certificateReceivedAt?.toISOString() ?? null,
      dueAt: row.dueAt?.toISOString() ?? null,
      countdown: row.status === 'DUE' && row.dueAt ? countdownOf(row.dueAt, now) : null,
      filedAt: row.filedAt?.toISOString() ?? null,
      filedBy: row.filedById ? (users.get(row.filedById) ?? null) : null,
      protocolNumber: row.protocolNumber,
      notNeededAt: row.notNeededAt?.toISOString() ?? null,
      notNeededBy: row.notNeededById ? (users.get(row.notNeededById) ?? null) : null,
      receipt: (() => {
        const file = receipts.find((receipt) => receipt.recordId === row.id)
        return file ? { fileId: file.id, name: file.originalName } : null
      })(),
      version: row.version,
    })),
    recorded: ids.length > 0,
    rule: { law: INCIDENT_LAW, ...INAIL_RULE, words: INAIL_RULE_WORDS },
  }
}

/** POST /safety/incidents/people: "Show people" on the list's page (the incidents the caller may see the people of). */
export async function showPeople(caller: CommandCaller, body: { readonly incidentIds: readonly string[] }) {
  const context = officeOf(caller)
  if (body.incidentIds.length > INCIDENT_LIMITS.peopleList) throw new ValidationError(`At most ${INCIDENT_LIMITS.peopleList} incidents at once.`, [{ path: 'body/incidentIds', ...inWords(`At most ${INCIDENT_LIMITS.peopleList}.`, `Al massimo ${INCIDENT_LIMITS.peopleList}.`) }], `Al massimo ${INCIDENT_LIMITS.peopleList} segnalazioni alla volta.`)
  const asked = [...new Set(body.incidentIds.filter(isUuid))]
  const incidents = (await caller.withClient((db) => db.incident.findMany({ where: { id: { in: asked } }, select: { id: true, companyId: true, siteId: true } }))).filter((row) => may(context, SAFETY_INCIDENTS_PEOPLE, row))
  if (incidents.length === 0) return { incidents: [], recorded: false }
  const companies = [...new Set(incidents.map((row) => row.companyId))]
  await recordViews(caller, context, 'safety.showIncidentPeople', incidents, companies.map((companyId) => ({ recordType: 'INCIDENT_PEOPLE_LIST', recordId: null, employeeId: null, companyId, what: 'LIST' })))
  const rows = await caller.withClient((db) => db.incidentPerson.findMany({ where: { incidentId: { in: incidents.map((row) => row.id) } }, select: PERSON_VALUES, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  return { incidents: incidents.map((incident) => ({ id: incident.id, people: rows.filter((row) => row.incidentId === incident.id).map(personOut) })), recorded: true }
}

/** POST /safety/incidents/:id/filings/:filingId/receipt/:fileId/open: INAIL's receipt, a COPY recorded, then a presigned GET. */
export async function openReceipt(request: FastifyRequest, incidentId: string, filingId: string, fileId: string) {
  const context = officeOf(request)
  const incident = await incidentFor(request, context, incidentId)
  const filing = isUuid(filingId) ? await request.withClient((db) => db.inailFiling.findFirst({ where: { id: filingId, incidentId }, select: { id: true, person: { select: { employeeId: true } } } })) : null
  if (!filing) throw new NotFoundError('Filing not found.', 'Denuncia non trovata.')
  const file = isUuid(fileId) ? await request.withClient((db) => db.storedFile.findFirst({ where: { id: fileId, recordType: 'InailFiling', recordId: filingId, status: 'AVAILABLE' }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.')
  await recordViews(request, context, 'safety.openInailReceipt', [incident], [{ recordType: 'INAIL_FILING', recordId: filing.id, employeeId: filing.person.employeeId, companyId: incident.companyId, what: 'COPY' }])
  const reader = placeCaller(request, context.tenantId, incident, [FILES_READ])
  return { download: await downloadFile(processFiles(), { caller: reader, system: systemCallerOf(request) }, file.id, { viaModule: true }) }
}

/** The call of a hurt person, for who reads the people of an accident at its site. */
async function callFor(caller: CommandCaller, context: OfficeContext, callId: string) {
  const row = isUuid(callId) ? await caller.withClient((db) => db.helpCall.findUnique({ where: { id: callId }, select: { id: true, sentAt: true, siteId: true, type: { select: { code: true } }, station: { select: { companyId: true } } } })) : null
  if (!row || row.type.code !== SAFETY_CODE) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  const place = { companyId: row.station.companyId, siteId: row.siteId }
  assertMay(context, SAFETY_INCIDENTS_VIEW, place, 'Call')
  assertMayWrite(context, SAFETY_INCIDENTS_PEOPLE, place, said('Who called for a hurt person, and what was said, is seen by the safety roles and HR, each view recorded.', 'Chi ha chiamato per una persona ferita, e che cosa si è detto, lo vedono i ruoli della sicurezza e l’ufficio del personale, e ogni lettura è registrata.'))
  return { id: row.id, sentAt: row.sentAt, place }
}

/** Writes who opened these calls, as recordViews does for an incident. */
async function recordCallViews(caller: CommandCaller, context: OfficeContext, name: 'safety.openHurtCall' | 'safety.openHurtCallFile', place: Placed, callIds: readonly string[], what: 'OPEN' | 'COPY') {
  await command(caller, { name, input: { calls: [...callIds] } }, async (tools) => {
    await tools.tx.protectedView.createMany({ data: callIds.map((recordId) => ({ id: newId(), companyId: place.companyId, recordType: 'HURT_CALL' as const, recordId, employeeId: null, what, viewerId: context.actorId })) })
    for (const recordId of callIds) tools.audit({ action: name, recordType: 'HelpCall', recordId, ...place, after: { what } })
    return { recorded: callIds.length }
  })
}

const CALL_FILES = { recordType: 'HelpCall', status: 'AVAILABLE' } as const

/** POST /safety/incidents/calls/:callId/open: every call of the accident, the first one first; one whose health went after its term says so. */
export async function openCall(caller: CommandCaller, callId: string) {
  const context = officeOf(caller)
  const call = await callFor(caller, context, callId)
  const all = await caller.withClient(async (db) => {
    const ids = (await accidentsOf(db, [call])).get(call.id)!.callIds
    return db.helpCall.findMany({ where: { id: { in: ids } }, select: { id: true, healthErasedAt: true } })
  })
  const kept = all.filter((row) => row.healthErasedAt === null).map((row) => row.id)
  if (kept.length > 0) await recordCallViews(caller, context, 'safety.openHurtCall', call.place, kept, 'OPEN')
  return caller.withClient(async (db) => {
    const rows = await db.helpCall.findMany({
      where: { id: { in: all.map((row) => row.id) } },
      select: { id: true, sentAt: true, note: true, resolutionNote: true, healthErasedAt: true, worker: { select: { displayName: true } }, employee: { select: { displayName: true } } },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    })
    const files = await db.storedFile.findMany({ where: { ...CALL_FILES, recordId: { in: kept } }, select: { id: true, recordId: true, originalName: true, kind: true, contentType: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    return {
      calls: rows.map((row) => ({
        id: row.id,
        calledAt: row.sentAt.toISOString(),
        caller: row.employee?.displayName ?? row.worker?.displayName ?? null,
        words: row.note,
        answer: row.resolutionNote,
        files: files.filter((file) => file.recordId === row.id).map((file) => ({ id: file.id, name: file.originalName, kind: file.kind, contentType: file.contentType })),
        erased: row.healthErasedAt !== null,
      })),
      recorded: kept.length > 0,
      law: PROTECTED_LAW,
    }
  })
}

/** POST /safety/incidents/calls/:callId/files/:fileId/open: a COPY recorded, then a presigned GET. */
export async function openCallFile(request: FastifyRequest, callId: string, fileId: string) {
  const context = officeOf(request)
  const call = await callFor(request, context, callId)
  const file = isUuid(fileId) ? await request.withClient((db) => db.storedFile.findFirst({ where: { ...CALL_FILES, id: fileId, recordId: call.id }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.')
  await recordCallViews(request, context, 'safety.openHurtCallFile', call.place, [call.id], 'COPY')
  const reader = placeCaller(request, context.tenantId, call.place, [FILES_READ])
  return { download: await downloadFile(processFiles(), { caller: reader, system: systemCallerOf(request) }, file.id, { viaModule: true }) }
}
