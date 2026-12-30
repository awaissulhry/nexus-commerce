import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { said, saidAlways, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { ACCIDENT_REPORT_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_REPORT, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { REFUSED_TIMER_KIND, refusedReadBy, refusedReportWaits, refusedTimerPlan, type RefusedAwayReason, type RefusedMark } from '@nexus/factory-domain/safety/incidents/refused-reports'
import { BODY_PARTS, BODY_SIDES, INCIDENT_KINDS, INCIDENT_LIMITS, INJURY_NATURES, refusalOf, UNNAMED_COLLEAGUE, whatOf, type IncidentKind, type PersonInput } from '@nexus/factory-domain/safety/incidents/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { saysWhoWasHurt, sentWithoutName } from '../../../platform/floor-sync/hurt'
import { cancelTimersOfRecord, setTimerInCommand } from '../../../platform/timers/service'
import { actorIdOf, assertMay, assertMayWrite, may, officeOf, refuse, type Placed } from './access'
import { insertReportInCommand, oncePerPerson, personRow, REPORT_INCIDENT, workersNamed } from './report'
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

const SELECT = { id: true, companyId: true, siteId: true, deviceId: true, clientEventId: true, workerId: true, stationId: true, payload: true, message: true, deviceTime: true, serverTime: true, status: true } as const satisfies Prisma.FloorRefusedActionSelect
type Row = Prisma.FloorRefusedActionGetPayload<{ select: typeof SELECT }>

const PEOPLE_WORDS = saidAlways('A report that did not arrive is read by the safety roles and HR, each view recorded.', 'Una segnalazione che non è arrivata la leggono i ruoli della sicurezza e l’ufficio del personale, e ogni lettura è registrata.')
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
  /** Who pressed it, as the server found out when it came (platform/floor-sync/sync.ts); null: nobody knows, or it was sent without a name. */
  readonly pressedBy: string | null
}

const objectOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const textOf = (value: unknown, longest: number): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, longest) : null)
const idOf = (value: unknown): string | null => (typeof value === 'string' && isUuid(value) ? value : null)
const oneOf = <T extends string>(value: unknown, all: readonly T[]): T | null => ((all as readonly unknown[]).includes(value) ? (value as T) : null)

function sentOf(row: Row): Sent {
  const sent = objectOf(row.payload)
  const kind = oneOf(sent.kind, INCIDENT_KINDS) ?? 'HAZARD'
  const tapped = typeof sent.occurredAt === 'string' ? new Date(sent.occurredAt) : null
  // One kept before that was found out is of who was signed in: at that time a report of anybody else was not taken at all.
  const pressedBy = sentWithoutName(sent) ? null : 'pressedBy' in sent ? idOf(sent.pressedBy) : row.workerId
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
    pressedBy,
    people: (Array.isArray(sent.people) ? sent.people : []).slice(0, INCIDENT_LIMITS.people).map((entry) => {
      const person = objectOf(entry)
      const injured = person.involvement === 'INJURED' && kind === 'INJURY'
      const parts = injured && Array.isArray(person.bodyParts) ? [...new Set(person.bodyParts.flatMap((part) => oneOf(part, BODY_PARTS) ?? []))] : []
      return {
        who: String(person.who ?? ''),
        workerId: person.who === 'ME' ? pressedBy : person.who === 'WORKER' ? idOf(person.workerId) : null,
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
  const workers = await workersNamed(db, row.companyId, sent.people.flatMap((person) => person.workerId ?? []))
  return oncePerPerson(
    sent.people.map((person): PersonInput & { readonly name: string } => {
      const worker = person.workerId ? workers.get(person.workerId) : undefined
      if (worker?.employeeId) return { ...person.input, employeeId: worker.employeeId, name: worker.name }
      const name = worker?.name ?? person.outsideName ?? UNNAMED_COLLEAGUE
      return { ...person.input, outsideName: name, colleague: person.who !== 'OUTSIDE', name }
    }),
  )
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

/** One press on one device. Refused for a second reason when it was sent again, it is still that press: one line, one bell, one incident. */
type Press = Pick<Row, 'deviceId' | 'clientEventId'>
const pressOf = (press: Press): string => `${press.deviceId} ${press.clientEventId}`
/** The key the queue sends a press under (platform/floor-sync/sync.ts). */
export const sentKeyOf = (press: Press): string => `${press.deviceId}.${press.clientEventId}`

interface Said {
  readonly marks: readonly RefusedMark[]
  /** The report that was made of it and still stands. */
  readonly incidentId: string | null
}

/** What was said about these presses, on whichever of their lines, and which of them arrived after all. */
async function saidOf(db: Client, presses: readonly Press[]): Promise<{ readonly said: ReadonlyMap<string, Said>; readonly arrived: ReadonlySet<string> }> {
  if (presses.length === 0) return { said: new Map(), arrived: new Set() }
  const asked = { deviceId: { in: [...new Set(presses.map((press) => press.deviceId))] }, clientEventId: { in: [...new Set(presses.map((press) => press.clientEventId))] } }
  const lines = await db.floorRefusedAction.findMany({ where: { ...asked, kind: ACCIDENT_REPORT_KIND }, select: { id: true, deviceId: true, clientEventId: true } })
  const arrived = await db.floorSyncEvent.findMany({ where: { ...asked, kind: ACCIDENT_REPORT_KIND }, select: { deviceId: true, clientEventId: true } })
  // An incident is written before the ledger says so: between the two only its kept answer knows.
  const kept = await db.idempotencyReceipt.findMany({ where: { scope: REPORT_INCIDENT, key: { in: presses.map(sentKeyOf) } }, select: { key: true } })
  const made = new Set(kept.map((receipt) => receipt.key))
  const lineOf = new Map(lines.map((line) => [line.id, pressOf(line)]))
  const rows = lines.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'FloorRefusedAction', recordId: { in: lines.map((line) => line.id) }, action: { in: [REPORT_FROM_REFUSED, REFUSED_AWAY, REFUSED_BACK] } }, select: { recordId: true, action: true, after: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const madeOf = (after: unknown) => idOf(objectOf(after).incidentId)
  const reports = rows.flatMap((row) => madeOf(row.after) ?? [])
  const cancelled = new Set((reports.length === 0 ? [] : await db.incident.findMany({ where: { id: { in: reports }, status: 'CANCELLED' }, select: { id: true } })).map((row) => row.id))
  const said = new Map<string, Said>()
  for (const row of rows) {
    const press = lineOf.get(row.recordId ?? '')
    if (press === undefined) continue
    const incidentId = row.action === REPORT_FROM_REFUSED ? madeOf(row.after) : null
    const mark: RefusedMark = row.action === REPORT_FROM_REFUSED ? { act: 'REPORT', cancelled: cancelled.has(incidentId ?? '') } : row.action === REFUSED_AWAY ? { act: 'AWAY' } : { act: 'BACK' }
    said.set(press, { marks: [...(said.get(press)?.marks ?? []), mark], incidentId: incidentId !== null && !cancelled.has(incidentId) ? incidentId : null })
  }
  return { said, arrived: new Set([...arrived, ...presses.filter((press) => made.has(sentKeyOf(press)))].map(pressOf)) }
}

/** Whether these presses still wait for the safety people. */
async function waitingOf(db: Client, presses: readonly Press[]): Promise<(press: Press) => boolean> {
  const { said, arrived } = await saidOf(db, presses)
  return (press) => !arrived.has(pressOf(press)) && refusedReportWaits(said.get(pressOf(press))?.marks ?? [])
}

/** What became of a press: the incident of it, or none for the reason the safety people gave (`incidentId` null). */
export interface PressEnd {
  readonly incidentId: string | null
}

/**
 * What became of this press already (`end`; null: nothing yet): the safety people made a report of a refused one or settled it, or an earlier send
 * made it and its answer got lost. `stand`: how its refused lines stood just before that was read (linesOf).
 */
export async function pressSoFar(system: CommandCaller, press: Press): Promise<{ readonly stand: string; readonly end: PressEnd | null }> {
  return system.withClient(async (db) => {
    const stand = await linesOf(db, press)
    const sent = await db.idempotencyReceipt.findFirst({ where: { scope: REPORT_INCIDENT, key: sentKeyOf(press) }, select: { response: true } })
    const incidentId = idOf(objectOf(objectOf(objectOf(sent?.response).result).incident).id)
    if (incidentId !== null) return { stand, end: { incidentId } }
    const said = (await saidOf(db, [press])).said.get(pressOf(press))
    return { stand, end: said === undefined || refusedReportWaits(said.marks) ? null : { incidentId: said.incidentId } }
  })
}

/**
 * The refused lines of a press and their last write (xmin). Whatever is said of one writes its lines again (lockPress), so a floor session, which
 * reads no history, sees behind their lock that something was said since.
 */
async function linesOf(db: Client, press: Press, lock = false): Promise<string> {
  const rows = lock
    ? await db.$queryRaw<{ at: string }[]>`SELECT "id" || ':' || xmin::text AS at FROM "FloorRefusedAction" WHERE "deviceId" = ${press.deviceId}::uuid AND "clientEventId" = ${press.clientEventId} ORDER BY "id" FOR UPDATE`
    : await db.$queryRaw<{ at: string }[]>`SELECT "id" || ':' || xmin::text AS at FROM "FloorRefusedAction" WHERE "deviceId" = ${press.deviceId}::uuid AND "clientEventId" = ${press.clientEventId} ORDER BY "id"`
  return rows.map((row) => row.at).join()
}
/** Behind the lock of its lines: they stand as they did (pressSoFar). */
export const standsStill = async (tx: CommandTx, press: Press, stand: string): Promise<boolean> => (await linesOf(tx, press, true)) === stand

/** Whether the bell of this line may ring: it waits, and it is the first line of its press. */
export async function firstOfItsPress(db: Client, refusedId: string): Promise<boolean> {
  const row = await db.floorRefusedAction.findUnique({ where: { id: refusedId }, select: { ...SELECT, id: true } })
  if (!row || row.status === 'RESOLVED') return false
  const before = await db.floorRefusedAction.count({ where: { deviceId: row.deviceId, clientEventId: row.clientEventId, kind: ACCIDENT_REPORT_KIND, id: { not: row.id }, OR: [{ serverTime: { lt: row.serverTime } }, { serverTime: row.serverTime, id: { lt: row.id } }] } })
  return before === 0
}
export async function stillWaits(db: Client, refusedId: string): Promise<boolean> {
  const row = await db.floorRefusedAction.findFirst({ where: { id: refusedId, ...WAITING }, select: SELECT })
  return row !== null && (await waitingOf(db, [row]))(row)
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
    const waits = await waitingOf(db, rows)
    // The oldest line of each press stands for it.
    const seen = new Set<string>()
    const waiting = rows.filter((row) => waits(row) && !seen.has(pressOf(row)) && seen.add(pressOf(row)))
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
          fromOwnPhone: !sentWithoutName(row.payload) && isOwnPhone(devices.get(row.deviceId)),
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
  if (!row) throw new NotFoundError('Accident report not found.')
  const place = { companyId: row.companyId, siteId: row.siteId }
  assertMay(context, SAFETY_INCIDENTS_VIEW, place, 'Report')
  assertMayWrite(context, SAFETY_INCIDENTS_PEOPLE, place, PEOPLE_WORDS)
  return row
}

/** Inside a command: the row locked, so that two people never make two reports of it. */
const TIMER_RECORD = 'FloorRefusedAction'

/** The bells of one that waits, from now (or from when it came): beside the first, which rings when it comes (./notices.ts). */
async function setBells(tools: CommandTools, row: Row, since: Date): Promise<void> {
  const dueAt = refusedReadBy(since)
  for (const bell of refusedTimerPlan(dueAt, tools.now)) await setTimerInCommand(tools, { record: { type: TIMER_RECORD, id: row.id }, recordLabel: REFUSED_TIMER_KIND, timerKey: bell.timerKey, dueAt, fireAt: bell.fireAt, companyId: row.companyId, siteId: row.siteId })
}

/** Nothing more to say about this press: the bells of all its lines go. */
async function noMoreBells(tools: CommandTools, press: Press, why: string): Promise<void> {
  const lines = await tools.tx.floorRefusedAction.findMany({ where: { deviceId: press.deviceId, clientEventId: press.clientEventId, kind: ACCIDENT_REPORT_KIND }, select: { id: true } })
  for (const line of lines) await cancelTimersOfRecord(tools, { type: TIMER_RECORD, id: line.id }, why)
}

/** The incident made of a refused report was taken back as a mistake: that one waits again, with its bells. */
export async function refusedWaitsAgainInCommand(tools: CommandTools, incidentId: string): Promise<void> {
  const made = await tools.tx.auditLog.findFirst({ where: { recordType: TIMER_RECORD, action: REPORT_FROM_REFUSED, after: { path: ['incidentId'], equals: incidentId } }, select: { recordId: true } })
  const row = made?.recordId ? await lockPress(tools.tx, made.recordId) : null
  if (row) await setBells(tools, row, tools.now)
}

/** One came: the reminders of the safety people, once per press. */
export function refusedReportHandlers(): EventHandler[] {
  return [
    defineHandler({
      name: 'safety.refusedReportCame',
      events: ['floor.action_refused'],
      async handle(event, { caller }) {
        const { refusedId, kind } = event.payload as { readonly refusedId: string; readonly kind: string }
        if (kind !== ACCIDENT_REPORT_KIND) return
        await command(caller, { name: 'safety.refusedReportWaits', idempotencyKey: `refused-report:${refusedId}`, input: { refusedId }, causationId: event.eventId }, async (tools) => {
          const row = await lockPress(tools.tx, refusedId)
          if (row && (await firstOfItsPress(tools.tx, refusedId)) && (await stillWaits(tools.tx, refusedId))) await setBells(tools, row, row.serverTime)
          return { refusedId }
        })
      },
    }),
  ]
}

async function lockWaiting(tx: CommandTx, refusedId: string): Promise<Row> {
  const row = await lockPress(tx, refusedId)
  if (!row || !(await waitingOf(tx, [row]))(row)) refuse(refusalOf('REFUSED_REPORT_DONE'))
  return row!
}

/** Every line of the press locked, in one order, and written again unchanged: the queue sees that something is said of it (linesOf). */
async function lockPress(tx: CommandTx, refusedId: string): Promise<Row | null> {
  await tx.$queryRaw`
    SELECT r."id" FROM "FloorRefusedAction" r JOIN "FloorRefusedAction" one ON one."id" = ${refusedId}::uuid AND r."tenantId" = one."tenantId" AND r."deviceId" = one."deviceId" AND r."clientEventId" = one."clientEventId"
     ORDER BY r."id" FOR UPDATE OF r`
  await tx.$executeRaw`
    UPDATE "FloorRefusedAction" r SET "version" = r."version" FROM "FloorRefusedAction" one
     WHERE one."id" = ${refusedId}::uuid AND r."tenantId" = one."tenantId" AND r."deviceId" = one."deviceId" AND r."clientEventId" = one."clientEventId"`
  return tx.floorRefusedAction.findFirst({ where: { id: refusedId, ...WAITING }, select: SELECT })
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
    const sender = sent.pressedBy ? (await workersNamed(db, row.companyId, [sent.pressedBy])).get(sent.pressedBy) : undefined
    return {
      report: {
        id: row.id,
        kind: sent.kind,
        sentAt: sent.occurredAt.toISOString(),
        sender: sender?.name ?? null,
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
  assertMayWrite(officeOf(caller), SAFETY_INCIDENTS_REPORT, place, said('Incidents are reported from the office by a role that reports them.', 'Dall’ufficio un evento lo segnala chi ha quel ruolo.'))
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
    await noMoreBells(tools, row, 'The report is made.')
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
    await noMoreBells(tools, row, 'No report is needed.')
    return { refusedId, waits: false }
  })
  return { ...result, replayed }
}

/** POST …/refused/:refusedId/bring-back: put away by mistake, it waits again. */
export async function bringRefusedBack(caller: CommandCaller, refusedId: string, idempotencyKey?: string) {
  const row = await refusedFor(caller, refusedId)
  const { result, replayed } = await command(caller, { name: REFUSED_BACK, idempotencyKey, input: { refusedId } }, async (tools) => {
    await lockPress(tools.tx, refusedId)
    const last = (await saidOf(tools.tx, [row])).said.get(pressOf(row))?.marks.at(-1)
    if (last?.act === 'REPORT' && !last.cancelled) refuse(refusalOf('REFUSED_REPORT_DONE'))
    tools.audit({ action: REFUSED_BACK, recordType: 'FloorRefusedAction', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { waits: true } })
    await setBells(tools, row, tools.now)
    return { refusedId, waits: true }
  })
  return { ...result, replayed }
}
