import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_REPORT, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { refusedReportWaits, type RefusedAwayReason, type RefusedMark } from '@nexus/factory-domain/safety/incidents/refused-reports'
import { BODY_PARTS, BODY_SIDES, INCIDENT_KINDS, INCIDENT_LIMITS, INJURY_NATURES, refusalOf, UNNAMED_COLLEAGUE, whatOf, type IncidentKind, type PersonInput } from '@nexus/factory-domain/safety/incidents/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { ACCIDENT_REPORT_KIND, saysWhoWasHurt } from '../../../platform/floor-sync/hurt'
import { actorIdOf, assertMay, assertMayWrite, may, officeOf, refuse, type Placed } from './access'
import { insertReportInCommand, personRow } from './report'
import { isOwnPhone } from './store'

/**
 * A report from a tablet or a phone that was refused on its way (its place is gone, the numbers of the incidents are missing). On the floor it is
 * a red line on one device; here it reaches the safety people (safety.incidents.people: who was hurt may stand in it), who need no right to the
 * floor's own list for it. ./notices.ts rings for it.
 *
 *   GET  /safety/incidents/refused                       what waits, the oldest first: when, where, which kind; never a name, never a word of it
 *   POST /safety/incidents/refused/:refusedId/open       the report itself, each opening recorded first (ProtectedView REFUSED_REPORT)
 *   POST /safety/incidents/refused/:refusedId/report     one press makes the incident of it (an office report: who pressed reports it); its way
 *                                                        back is the cancelling of that incident, then this one waits again
 *   POST /safety/incidents/refused/:refusedId/put-away   {reason}: it is here already, or it was sent by mistake
 *   POST /safety/incidents/refused/:refusedId/bring-back its way back
 *
 * What was said about one are audit rows of the refused action, so it stays for good and says who. The floor's own status stays the floor's: one
 * that its sender or the office threw off a device still waits here, since nobody of the safety people has read it.
 */

type Client = FactoryClient | CommandTx
export const REPORT_FROM_REFUSED = 'safety.reportFromRefused'
export const REFUSED_AWAY = 'safety.putRefusedReportAway'
export const REFUSED_BACK = 'safety.bringRefusedReportBack'
/** The list shows this many; `more` says that there are others. */
export const REFUSED_SHOWN = 50

const SELECT = { id: true, companyId: true, siteId: true, deviceId: true, workerId: true, stationId: true, payload: true, message: true, deviceTime: true, serverTime: true, status: true } as const satisfies Prisma.FloorRefusedActionSelect
type Row = Prisma.FloorRefusedActionGetPayload<{ select: typeof SELECT }>

const PEOPLE_WORDS = 'A report that did not arrive is read by the safety roles and HR, each view recorded.'
const GONE = { en: 'The place named in the report is not there any more', it: 'Il luogo indicato nella segnalazione non esiste più' } as const

// ---- what the device sent ------------------------------------------------------------------------------------------------------
// It was refused, so nothing of it is certain: each field is taken only as what it should be.

interface SentPerson {
  readonly who: string
  readonly workerId: string | null
  readonly outsideName: string | null
  readonly input: PersonInput
}
interface Sent {
  readonly kind: IncidentKind
  readonly what: string | null
  readonly immediateAction: string | null
  readonly language: 'en' | 'it'
  readonly occurredAt: Date
  readonly here: boolean
  readonly areaId: string | null
  readonly stationId: string | null
  readonly machineId: string | null
  readonly place: string | null
  readonly people: readonly SentPerson[]
}

const objectOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const textOf = (value: unknown, longest: number): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, longest) : null)
const idOf = (value: unknown): string | null => (typeof value === 'string' && isUuid(value) ? value : null)
const oneOf = <T extends string>(value: unknown, all: readonly T[]): T | null => ((all as readonly unknown[]).includes(value) ? (value as T) : null)

function sentOf(row: Row): Sent {
  const sent = objectOf(row.payload)
  const kind = oneOf(sent.kind, INCIDENT_KINDS) ?? 'HAZARD'
  const tapped = typeof sent.occurredAt === 'string' ? new Date(sent.occurredAt) : null
  const at = tapped && Number.isFinite(tapped.getTime()) ? tapped : (row.deviceTime ?? row.serverTime)
  return {
    kind,
    what: textOf(sent.what, INCIDENT_LIMITS.what),
    immediateAction: textOf(sent.immediateAction, INCIDENT_LIMITS.immediateAction),
    language: sent.language === 'en' ? 'en' : 'it',
    occurredAt: at.getTime() > row.serverTime.getTime() ? row.serverTime : at,
    here: sent.here === true,
    areaId: idOf(sent.areaId),
    stationId: idOf(sent.stationId),
    machineId: idOf(sent.machineId),
    place: textOf(sent.place, INCIDENT_LIMITS.place),
    people: (Array.isArray(sent.people) ? sent.people : []).slice(0, INCIDENT_LIMITS.people).map((entry) => {
      const person = objectOf(entry)
      const injured = person.involvement === 'INJURED' && kind === 'INJURY'
      const parts = injured && Array.isArray(person.bodyParts) ? [...new Set(person.bodyParts.flatMap((part) => oneOf(part, BODY_PARTS) ?? []))] : []
      return {
        who: String(person.who ?? ''),
        workerId: person.who === 'ME' ? row.workerId : person.who === 'WORKER' ? idOf(person.workerId) : null,
        outsideName: textOf(person.outsideName, INCIDENT_LIMITS.outsideName),
        input: {
          involvement: injured ? 'INJURED' : 'INVOLVED',
          ...(injured ? { bodyParts: parts, bodySide: parts.length > 0 ? oneOf(person.bodySide, BODY_SIDES) : null, nature: oneOf(person.nature, INJURY_NATURES), firstAidGiven: person.firstAidGiven === true, sentToHospital: person.sentToHospital === true } : {}),
        },
      }
    }),
  }
}

/** Each person as the incident will name them: the staff record, else the name, else a colleague who is not named yet; nobody twice. */
async function peopleOf(db: Client, row: Row, sent: Sent): Promise<(PersonInput & { readonly name: string })[]> {
  const ids = [...new Set(sent.people.flatMap((person) => person.workerId ?? []))]
  const workers = new Map((ids.length === 0 ? [] : await db.worker.findMany({ where: { id: { in: ids }, siteId: row.siteId }, select: { id: true, displayName: true, employee: { select: { id: true, companyId: true } } } })).map((worker) => [worker.id, worker]))
  const staff = new Set<string>()
  return sent.people.flatMap((person): (PersonInput & { readonly name: string })[] => {
    const worker = person.workerId ? workers.get(person.workerId) : undefined
    const employeeId = worker?.employee?.companyId === row.companyId ? worker.employee.id : null
    if (employeeId) {
      if (staff.has(employeeId)) return []
      staff.add(employeeId)
      return [{ ...person.input, employeeId, name: worker!.displayName }]
    }
    const name = worker?.displayName ?? person.outsideName ?? UNNAMED_COLLEAGUE
    return [{ ...person.input, outsideName: name, colleague: person.who !== 'OUTSIDE', name }]
  })
}

/** Where it was, of what is still there; `words`: for the reader. */
async function whereOf(db: Client, row: Row, sent: Sent) {
  const hereId = sent.here ? (row.stationId ?? (await db.device.findUnique({ where: { id: row.deviceId }, select: { stationId: true } }))?.stationId ?? null) : null
  const at = (id: string | null) => (id ? { id, siteId: row.siteId } : null)
  const [area, station, machine] = [at(sent.areaId), at(sent.stationId ?? hereId), at(sent.machineId)]
  const found = {
    area: area ? await db.orgArea.findFirst({ where: area, select: { id: true, name: true } }) : null,
    station: station ? await db.station.findFirst({ where: station, select: { id: true, name: true } }) : null,
    machine: machine ? await db.machine.findFirst({ where: machine, select: { id: true, assetNumber: true } }) : null,
  }
  const place = sent.place ?? (found.area || found.station || found.machine ? null : GONE[sent.language])
  return {
    where: { areaId: found.area?.id, stationId: found.station?.id, machineId: found.machine?.id, place: place ?? undefined },
    words: [found.machine?.assetNumber, found.station?.name, found.area?.name, place].filter(Boolean).join(' · '),
  }
}

// ---- which wait ------------------------------------------------------------------------------------------------------------------

async function marksOf(db: Client, ids: readonly string[]): Promise<Map<string, RefusedMark[]>> {
  const rows = ids.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'FloorRefusedAction', recordId: { in: [...ids] }, action: { in: [REPORT_FROM_REFUSED, REFUSED_AWAY, REFUSED_BACK] } }, select: { recordId: true, action: true, after: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const madeOf = (after: unknown) => idOf(objectOf(after).incidentId)
  const made = rows.flatMap((row) => madeOf(row.after) ?? [])
  const cancelled = new Set((made.length === 0 ? [] : await db.incident.findMany({ where: { id: { in: made }, status: 'CANCELLED' }, select: { id: true } })).map((row) => row.id))
  const found = new Map<string, RefusedMark[]>()
  for (const row of rows) {
    if (row.recordId === null) continue
    const mark: RefusedMark = row.action === REPORT_FROM_REFUSED ? { act: 'REPORT', cancelled: cancelled.has(madeOf(row.after) ?? '') } : row.action === REFUSED_AWAY ? { act: 'AWAY' } : { act: 'BACK' }
    found.set(row.recordId, [...(found.get(row.recordId) ?? []), mark])
  }
  return found
}

/** One that arrived later after all (RESOLVED) asks nothing any more. */
const WAITING = { kind: ACCIDENT_REPORT_KIND, status: { in: ['OPEN' as const, 'DISCARDED' as const] } }

/** GET /safety/incidents/refused. */
export async function refusedReportsWaiting(caller: CommandCaller, query: { readonly companyId?: string | undefined; readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  return caller.withClient(async (db) => {
    const sites = (await db.site.findMany({ where: { ...(query.companyId ? { companyId: query.companyId } : {}), ...(query.siteId ? { id: query.siteId } : {}) }, select: { id: true, code: true, name: true, companyId: true } })).filter((site) => {
      const at = { companyId: site.companyId, siteId: site.id }
      return may(context, SAFETY_INCIDENTS_VIEW, at) && may(context, SAFETY_INCIDENTS_PEOPLE, at)
    })
    const rows = sites.length === 0 ? [] : await db.floorRefusedAction.findMany({ where: { ...WAITING, siteId: { in: sites.map((site) => site.id) } }, select: SELECT, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })
    const marks = await marksOf(db, rows.map((row) => row.id))
    const waiting = rows.filter((row) => refusedReportWaits(marks.get(row.id) ?? []))
    const page = waiting.slice(0, REFUSED_SHOWN)
    const devices = new Map((page.length === 0 ? [] : await db.device.findMany({ where: { id: { in: [...new Set(page.map((row) => row.deviceId))] } }, select: { id: true, mode: true, personalWorkerId: true } })).map((device) => [device.id, device]))
    const siteOf = new Map(sites.map((site) => [site.id, site]))
    return {
      reports: page.map((row) => {
        const site = siteOf.get(row.siteId)!
        const sent = sentOf(row)
        return {
          id: row.id,
          companyId: row.companyId,
          site: { id: site.id, code: site.code, name: site.name },
          kind: sent.kind,
          sentAt: sent.occurredAt.toISOString(),
          /** Somebody is named in it, or somebody was hurt. */
          hurt: saysWhoWasHurt(row.payload),
          fromOwnPhone: isOwnPhone(devices.get(row.deviceId)),
          /** Its sender or the office threw it off the device: nobody of the safety people read it all the same. */
          thrownAway: row.status === 'DISCARDED',
          canReport: may(context, SAFETY_INCIDENTS_REPORT, { companyId: row.companyId, siteId: row.siteId }),
        }
      }),
      more: waiting.length > page.length,
    }
  })
}

// ---- one of them -----------------------------------------------------------------------------------------------------------------

async function refusedFor(caller: CommandCaller, refusedId: string): Promise<Row & Placed> {
  const context = officeOf(caller)
  const row = isUuid(refusedId) ? await caller.withClient((db) => db.floorRefusedAction.findFirst({ where: { id: refusedId, kind: ACCIDENT_REPORT_KIND }, select: SELECT })) : null
  if (!row) throw new NotFoundError('Report not found.')
  const place = { companyId: row.companyId, siteId: row.siteId }
  assertMay(context, SAFETY_INCIDENTS_VIEW, place, 'Report')
  assertMayWrite(context, SAFETY_INCIDENTS_PEOPLE, place, PEOPLE_WORDS)
  return row
}

/** Inside a command: the row locked, so that two people never make two reports of it. */
async function lockWaiting(tx: CommandTx, refusedId: string): Promise<Row> {
  await tx.$queryRaw`SELECT id FROM "FloorRefusedAction" WHERE id = ${refusedId}::uuid FOR UPDATE`
  const row = await tx.floorRefusedAction.findFirst({ where: { id: refusedId, ...WAITING }, select: SELECT })
  if (!row || !refusedReportWaits((await marksOf(tx, [refusedId])).get(refusedId) ?? [])) refuse(refusalOf('REFUSED_REPORT_DONE'))
  return row!
}

/** POST …/refused/:refusedId/open: who read it is written down first, then the values; they are never in a command's answer. */
export async function openRefusedReport(caller: CommandCaller, refusedId: string) {
  const row = await refusedFor(caller, refusedId)
  const context = officeOf(caller)
  await command(caller, { name: 'safety.openRefusedReport', input: { refusedId } }, async (tools) => {
    await tools.tx.protectedView.create({ data: { id: newId(), companyId: row.companyId, recordType: 'REFUSED_REPORT', recordId: row.id, employeeId: null, what: 'OPEN', viewerId: context.actorId }, select: { id: true } })
    tools.audit({ action: 'safety.openRefusedReport', recordType: 'FloorRefusedAction', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { what: 'OPEN' } })
    return { recorded: 1 }
  })
  return caller.withClient(async (db) => {
    const sent = sentOf(row)
    const [people, { words }] = [await peopleOf(db, row, sent), await whereOf(db, row, sent)]
    const sender = row.workerId ? await db.worker.findUnique({ where: { id: row.workerId }, select: { displayName: true } }) : null
    return {
      report: {
        id: row.id,
        kind: sent.kind,
        sentAt: sent.occurredAt.toISOString(),
        sender: sender?.displayName ?? null,
        where: words,
        what: sent.what,
        people: people.map((person) => ({ name: person.name, unnamed: person.name === UNNAMED_COLLEAGUE, fromOutside: !person.employeeId && !person.colleague, involvement: person.involvement })),
        /** Why the server did not take it, in its words. */
        why: row.message,
      },
      recorded: true,
    }
  })
}

/** POST …/refused/:refusedId/report: the incident, with everything the device sent that still holds. */
export async function reportFromRefused(caller: CommandCaller, refusedId: string, idempotencyKey?: string) {
  const place = await refusedFor(caller, refusedId)
  assertMayWrite(officeOf(caller), SAFETY_INCIDENTS_REPORT, place, 'Incidents are reported from the office by a role that reports them.')
  const { result, replayed } = await command(caller, { name: REPORT_FROM_REFUSED, idempotencyKey, input: { refusedId } }, async (tools) => {
    const row = await lockWaiting(tools.tx, refusedId)
    const sent = sentOf(row)
    const [people, { where }] = [await peopleOf(tools.tx, row, sent), await whereOf(tools.tx, row, sent)]
    const actorId = actorIdOf(tools.context)
    const made = await insertReportInCommand(tools, {
      id: newId(),
      companyId: row.companyId,
      siteId: row.siteId,
      kind: sent.kind,
      occurredAt: sent.occurredAt,
      what: whatOf(sent.kind, sent.what, sent.language).slice(0, INCIDENT_LIMITS.what),
      where,
      immediateAction: sent.immediateAction,
      maintenanceRequestId: null,
      // Who pressed reports it: a floor report comes from a floor session only (the database's rule). The history says which refused one it was.
      via: 'OFFICE',
      anonymous: false,
      reportedByWorkerId: null,
      reportedById: actorId,
      deviceId: null,
      createdById: actorId,
      people: people.map(({ name: _name, ...person }) => personRow(person)),
    })
    tools.audit({ action: REPORT_FROM_REFUSED, recordType: 'FloorRefusedAction', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { incidentId: made.id } })
    return { incident: { id: made.id, number: made.number, version: 1 } }
  })
  return { ...result, replayed }
}

/** POST …/refused/:refusedId/put-away. */
export async function putRefusedAway(caller: CommandCaller, refusedId: string, body: { readonly reason: RefusedAwayReason }, idempotencyKey?: string) {
  await refusedFor(caller, refusedId)
  const { result, replayed } = await command(caller, { name: REFUSED_AWAY, idempotencyKey, input: { refusedId, ...body } }, async (tools) => {
    const row = await lockWaiting(tools.tx, refusedId)
    tools.audit({ action: REFUSED_AWAY, recordType: 'FloorRefusedAction', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { reason: body.reason } })
    return { refusedId, waits: false }
  })
  return { ...result, replayed }
}

/** POST …/refused/:refusedId/bring-back: put away by mistake, it waits again. */
export async function bringRefusedBack(caller: CommandCaller, refusedId: string, idempotencyKey?: string) {
  const row = await refusedFor(caller, refusedId)
  const { result, replayed } = await command(caller, { name: REFUSED_BACK, idempotencyKey, input: { refusedId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "FloorRefusedAction" WHERE id = ${refusedId}::uuid FOR UPDATE`
    const last = ((await marksOf(tools.tx, [refusedId])).get(refusedId) ?? []).at(-1)
    if (last?.act === 'REPORT' && !last.cancelled) refuse(refusalOf('REFUSED_REPORT_DONE'))
    tools.audit({ action: REFUSED_BACK, recordType: 'FloorRefusedAction', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { waits: true } })
    return { refusedId, waits: true }
  })
  return { ...result, replayed }
}
