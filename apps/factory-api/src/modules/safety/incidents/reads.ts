import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { DEFAULT_SCAN_SUBJECT } from '@nexus/factory-domain/production/settings/monitoring'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDayRange } from '@nexus/factory-domain/core/time'
import { holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { SAFETY_INCIDENTS_MANAGE, SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_REPORT, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { ANONYMOUS_KINDS, INAIL_REMINDER_HOURS, INAIL_RULE, INAIL_RULE_WORDS, INCIDENT_LAW, INCIDENT_LIMITS, PROTECTED_LAW, countdownOf, severityDoubtful, type IncidentKind, type IncidentSeverity, type IncidentStatus } from '@nexus/factory-domain/safety/incidents/rules'
import { INCIDENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { type GroupToday, onItsClock, onItsDay, sitesToday } from '../../../core/today'
import { placeDay } from '../clock'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { emergencyOf, siteEmergencyNumber } from '../../../platform/auth/floor/emergency'
import { asTenantSystem } from '../../production/serials/facts'
import { workerGateFor } from '../../people/privacy/worker-gate'
import { assertMay, floorOf, may, officeOf, scopeOf } from './access'
import { actionCounts, deadlinesOf, inailSummaryOf, INCIDENT_SELECT, isOwnPhone, isoOrNull, peopleCounts, type PeopleCounts, photoCounts, reporterOf, userNames, whereOf, type IncidentRow } from './store'
import { actionsOf } from './actions'
import { photosOf } from './files'
import { questionOf } from './owed'

/**
 * The incidents' reads (B-W2b-125; design plant.incidents: band countdown chip, deadline banner, tiles, the anonymised list,
 * the record's Report, Actions and Authority notice tabs; floor.incident: the emergency banner, Where?, "Seen by safety"):
 *
 *   GET /safety/incidents              the list (safety.incidents.view): no person, no injury, no filing's type
 *   GET /safety/incidents/counts       the tiles, the critical banner (an INAIL deadline under 24 hours or late) and the chip
 *   GET /safety/incidents/:id          the record (people as counts; the values through ./protected.ts)
 *   GET /safety/incidents/rules        the INAIL rule in plain words with its law, the reminders, the tablet's limits (the
 *                                      Authority notice's "What the law asks", Plant settings' incident rules: read only)
 *   GET /safety/floor/incidents/start  the tablet's screen: the site's emergency number, its first aiders in force, "Here: this station", areas
 *   GET /safety/floor/incidents/:id    a report this tablet sent (or one without a name, by its id): "Seen by safety at …"
 */

export interface ListQuery {
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly rows?: 'INJURY' | 'NEAR_MISS' | 'HAZARD' | 'INAIL_DUE' | undefined
  readonly status?: IncidentStatus | 'ALL' | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly q?: string | undefined
  /** N33: the filter bar. */
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit?: number | undefined
}

const placeAsked = (query: { readonly companyId?: string | undefined; readonly siteId?: string | undefined }): Prisma.IncidentWhereInput => ({
  ...(query.companyId ? { companyId: query.companyId } : {}),
  ...(query.siteId ? { siteId: query.siteId } : {}),
})

const numberHas = (q: string | undefined): Prisma.IncidentWhereInput => (q?.trim() ? { number: { contains: q.trim(), mode: 'insensitive' } } : {})

type BarField = 'kind' | 'status' | 'date'
/** N33 — the filter bar of the incidents. `without`: a tile speaks about these fields itself, so its count does not ask them. No person, no injury, no filing. */
export const incidentBar = (context: OfficeContext, term: string | undefined, sites: GroupToday, ...without: readonly BarField[]): Prisma.IncidentWhereInput =>
  filterWhere<typeof INCIDENT_FILTERS, Prisma.IncidentWhereInput>(INCIDENT_FILTERS, new Map([...asksOf(actorOf(context), INCIDENT_FILTERS, term)].filter(([key]) => !(without as readonly string[]).includes(key))), {
    kind: (ask) => ({ kind: { in: ask.values as IncidentKind[] } }),
    severity: ({ values }) => ({ OR: values.map((value) => ({ severity: value === 'UNKNOWN' ? null : (value as IncidentSeverity) })) }),
    status: (ask) => ({ status: { in: ask.values as IncidentStatus[] } }),
    machine: (ask) => ({ machineId: { in: [...ask.values] } }),
    date: (ask) => onItsClock<Prisma.IncidentWhereInput>(sites, (today, zone) => dayWhere<Prisma.IncidentWhereInput>(ask, { today, zone, column: (value) => (value ? { occurredAt: value } : { id: { in: [] } }) })),
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
  })

function cursorWhere(cursor: string | undefined): Prisma.IncidentWhereInput {
  if (!cursor) return {}
  const [at, id] = cursor.split('|')
  const date = at ? new Date(at) : null
  if (!date || !Number.isFinite(date.getTime()) || !id || !isUuid(id)) throw new ValidationError('The cursor is not valid.', [{ path: 'query/cursor', ...inWords('Expected the cursor a page gave.', 'Serve il cursore dato da una pagina.') }], 'Il cursore non è valido.')
  return { OR: [{ occurredAt: { lt: date } }, { occurredAt: date, id: { lt: id } }] }
}

/** The list row everyone with the view sees. */
/** The list says how many, never whether somebody is not named yet: that is asked in the record. */
const listedPeople = (counts: PeopleCounts | undefined) => ({ count: counts?.count ?? 0, injured: counts?.injured ?? 0 })

function rowOf(row: IncidentRow, extra: { people: { count: number; injured: number }; actions: { open: number; overdue: number }; inail: ReturnType<typeof inailSummaryOf>; photos: number }) {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind as IncidentKind,
    companyId: row.companyId,
    siteId: row.siteId,
    site: { code: row.site.code, name: row.site.name },
    occurredAt: row.occurredAt.toISOString(),
    reportedAt: row.reportedAt.toISOString(),
    reportedVia: row.reportedVia,
    anonymous: row.reporterAnonymous,
    ...whereOf(row),
    severity: row.severity,
    status: row.status as IncidentStatus,
    seen: row.seenAt !== null,
    actionsOpen: extra.actions.open,
    actionsOverdue: extra.actions.overdue,
    people: extra.people,
    inail: extra.inail,
    photos: extra.photos,
    version: row.version,
  }
}

/** GET /safety/incidents. */
export async function listIncidents(caller: CommandCaller, query: ListQuery) {
  const context = officeOf(caller)
  const limit = Math.min(query.limit ?? 50, INCIDENT_LIMITS.page)
  const now = new Date()
  // A status picked in the bar says itself which incidents; without one, the cancelled ones stay out.
  const usual: Prisma.IncidentWhereInput = asksOf(actorOf(context), INCIDENT_FILTERS, query.f).has('status') ? {} : { status: { in: ['OPEN', 'CLOSED'] } }
  const where = (sites: GroupToday): Prisma.IncidentWhereInput => ({
    AND: [
      scopeOf(context, SAFETY_INCIDENTS_VIEW) as Prisma.IncidentWhereInput,
      placeAsked(query),
      query.status === 'ALL' ? {} : query.status ? { status: query.status } : usual,
      query.rows === 'INJURY' || query.rows === 'NEAR_MISS' || query.rows === 'HAZARD' ? { kind: query.rows } : {},
      query.rows === 'INAIL_DUE' ? { inailFilings: { some: { status: { in: ['WAITING_CERTIFICATE', 'DUE'] } } } } : {},
      query.from ? onItsClock<Prisma.IncidentWhereInput>(sites, (_day, zone) => ({ occurredAt: { gte: businessDayRange(query.from!, zone).start } })) : {},
      query.to ? onItsClock<Prisma.IncidentWhereInput>(sites, (_day, zone) => ({ occurredAt: { lt: businessDayRange(query.to!, zone).end } })) : {},
      numberHas(query.q),
      incidentBar(context, query.f, sites),
      cursorWhere(query.cursor),
    ],
  })
  return caller.withClient(async (db) => {
    const sites = await sitesToday(db, now)
    const rows = await db.incident.findMany({ where: where(sites), select: INCIDENT_SELECT, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: limit + 1 })
    const page = rows.slice(0, limit)
    const ids = page.map((row) => row.id)
    const [people, deadlines, actions, photos] = await Promise.all([peopleCounts(db, ids), deadlinesOf(db, ids, now), actionCounts(db, ids, sites), photoCounts(db, ids)])
    const last = page[page.length - 1]
    return {
      now: now.toISOString(),
      incidents: page.map((row) => rowOf(row, { people: listedPeople(people.get(row.id)), actions: actions.get(row.id) ?? { open: 0, overdue: 0 }, inail: inailSummaryOf(deadlines.get(row.id) ?? []), photos: photos.get(row.id) ?? 0 })),
      nextCursor: rows.length > limit && last ? `${last.occurredAt.toISOString()}|${last.id}` : null,
      canReport: holds(actorOf(context), SAFETY_INCIDENTS_REPORT),
    }
  })
}

/** GET /safety/incidents/counts: the tiles (under the bar and the search, N33), the critical banner and the band's chip (never under them: a deadline is not missed for a filter). */
export async function incidentCounts(caller: CommandCaller, query: Pick<ListQuery, 'companyId' | 'siteId' | 'q' | 'f'>) {
  const context = officeOf(caller)
  const now = new Date()
  const scope: Prisma.IncidentWhereInput = { AND: [scopeOf(context, SAFETY_INCIDENTS_VIEW) as Prisma.IncidentWhereInput, placeAsked(query)] }
  return caller.withClient(async (db) => {
    const sites = await sitesToday(db, now)
    const under = (...without: BarField[]): Prisma.IncidentWhereInput => ({ AND: [scope, numberHas(query.q), incidentBar(context, query.f, sites, ...without)] })
    const [openIncidents, nearMissesThisMonth, hazardsOpen, inailOpen, actionsOverdue, due] = await Promise.all([
      db.incident.count({ where: { AND: [under('status'), { status: 'OPEN' }] } }),
      db.incident.count({ where: { AND: [under('kind', 'status', 'date'), { kind: 'NEAR_MISS', status: { not: 'CANCELLED' } }, onItsClock<Prisma.IncidentWhereInput>(sites, (day, zone) => ({ occurredAt: { gte: businessDayRange(`${day.slice(0, 8)}01`, zone).start } }))] } }),
      db.incident.count({ where: { AND: [under('kind', 'status'), { kind: 'HAZARD', status: 'OPEN' }] } }),
      db.inailFiling.count({ where: { status: { in: ['WAITING_CERTIFICATE', 'DUE'] }, incident: under('status') } }),
      db.incidentAction.count({ where: { AND: [{ status: 'OPEN', incident: under() }, onItsDay<Prisma.IncidentActionWhereInput>(sites, (day) => ({ dueOn: { lt: new Date(`${day}T00:00:00.000Z`) } }))] } }),
      // The DUE filings, nearest first: the banner (under 24 hours or late) and the chip (the nearest of all).
      db.inailFiling.findMany({ where: { status: 'DUE', incident: scope }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: 50, select: { dueAt: true, incident: { select: { id: true, number: true } } } }),
    ])
    const deadlines = due.filter((row) => row.dueAt !== null).map((row) => ({ incidentId: row.incident.id, number: row.incident.number, countdown: countdownOf(row.dueAt!, now) }))
    const urgent = deadlines.filter((deadline) => deadline.countdown.late || deadline.countdown.under24h)
    return {
      now: now.toISOString(),
      tiles: { openIncidents, inailOpen, nearMissesThisMonth, hazardsOpen, actionsOverdue },
      /** The critical banner (design plant.incidents "Deadline": hidden when none): the most urgent one, and how many more. */
      deadline: urgent[0] ? { ...urgent[0], more: urgent.length - 1 } : null,
      /** The band's chip: the nearest INAIL deadline of all. */
      next: deadlines[0] ?? null,
      law: INCIDENT_LAW,
    }
  })
}

/** The record (office). */
async function recordOf(caller: CommandCaller, incidentId: string) {
  const context = officeOf(caller)
  if (!isUuid(incidentId)) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
  const now = new Date()
  return caller.withClient(async (db) => {
    const row = await db.incident.findUnique({ where: { id: incidentId }, select: INCIDENT_SELECT })
    if (!row) throw new NotFoundError('Incident not found.', 'Segnalazione non trovata.')
    assertMay(context, SAFETY_INCIDENTS_VIEW, row)
    const [people, deadlines, actions, photos, gate] = await Promise.all([peopleCounts(db, [row.id]), deadlinesOf(db, [row.id], now), actionsOf(db, row.id, await placeDay(db, row, now)), photosOf(db, row.id), workerGateFor(db, row.siteId)])
    const users = await userNames(db, [row.reportedById, row.seenById, row.closedById, row.cancelledById, ...actions.map((action) => action.ownerId), ...actions.map((action) => action.doneById)])
    const workers = new Map<string, string>()
    if (gate.open && row.reportedByWorkerId) {
      const worker = await db.worker.findUnique({ where: { id: row.reportedByWorkerId }, select: { displayName: true } })
      if (worker) workers.set(row.reportedByWorkerId, worker.displayName)
    }
    const devices = new Map<string, { name: string; ownPhone: boolean }>()
    if (row.deviceId) {
      const device = await db.device.findUnique({ where: { id: row.deviceId }, select: { name: true, mode: true, personalWorkerId: true } })
      if (device) devices.set(row.deviceId, { name: device.name, ownPhone: isOwnPhone(device) })
    }
    const request = row.maintenanceRequestId ? await db.maintenanceRequest.findUnique({ where: { id: row.maintenanceRequestId }, select: { id: true, status: true, unsafe: true } }) : null
    const count = people.get(row.id) ?? { count: 0, injured: 0, unnamed: 0 }
    const { question } = await questionOf(db, row.id)
    const canManage = may(context, SAFETY_INCIDENTS_MANAGE, row)
    const canPeople = may(context, SAFETY_INCIDENTS_PEOPLE, row)
    const doubt = canPeople && row.status === 'OPEN' && severityDoubtful(row.severity as IncidentSeverity | null) && (await db.incidentPerson.count({ where: { incidentId: row.id, involvement: 'INJURED', sentToHospital: true } })) > 0
    return {
      now: now.toISOString(),
      incident: {
        id: row.id,
        number: row.number,
        kind: row.kind as IncidentKind,
        companyId: row.companyId,
        siteId: row.siteId,
        site: { code: row.site.code, name: row.site.name },
        occurredAt: row.occurredAt.toISOString(),
        reportedAt: row.reportedAt.toISOString(),
        what: row.what,
        ...whereOf(row),
        immediateAction: row.immediateAction,
        maintenanceRequest: request ? { id: request.id, status: request.status, unsafe: request.unsafe } : null,
        fromCall: row.helpCall ? { id: row.helpCall.id, calledAt: row.helpCall.sentAt.toISOString() } : null,
        severity: row.severity,
        status: row.status as IncidentStatus,
        reportedVia: row.reportedVia,
        reporter: reporterOf(row, { users, workers, devices }, gate.open),
        seen: row.seenAt ? { at: row.seenAt.toISOString(), by: row.seenById ? (users.get(row.seenById) ?? null) : null } : null,
        closed: row.closedAt ? { at: row.closedAt.toISOString(), by: row.closedById ? (users.get(row.closedById) ?? null) : null } : null,
        cancelled: row.cancelledAt ? { at: row.cancelledAt.toISOString(), by: row.cancelledById ? (users.get(row.cancelledById) ?? null) : null, reason: row.cancelReason } : null,
        /** "One person involved": everyone with the view sees the count; the names and injuries through POST …/people/open. */
        people: { ...count, canOpen: canPeople && count.count > 0, doubt },
        actions: actions.map(({ ownerId, doneById, ...action }) => ({ ...action, owner: ownerId ? { id: ownerId, name: users.get(ownerId) ?? '' } : null, doneBy: doneById ? (users.get(doneById) ?? null) : null })),
        inail: { question, deadlines: deadlines.get(row.id) ?? [], canOpen: canPeople && (deadlines.get(row.id) ?? []).length > 0, law: INCIDENT_LAW, rule: ruleOf() },
        photos,
        version: row.version,
        canManage,
        canPeople,
        canClose: canManage && row.status === 'OPEN',
        law: { incident: INCIDENT_LAW, people: PROTECTED_LAW },
      },
    }
  })
}

/** The INAIL rule as the plan gives it (not a setting: the law's numbers), with the module's own reminders. */
const ruleOf = () => ({ law: INCIDENT_LAW, ...INAIL_RULE, words: INAIL_RULE_WORDS })

/** GET /safety/incidents/rules: what the law asks and how Nexus keeps the deadline, read only (nothing here is a setting). */
export async function incidentRules(caller: CommandCaller) {
  const actor = actorOf(officeOf(caller))
  // The emergency number belongs to each site (platform/auth/floor/emergency.ts).
  const numbers = await caller.withClient(async (db) => {
    const sites = await db.site.findMany({ where: { AND: [scopeWhere(actor, SAFETY_INCIDENTS_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput, { status: 'ACTIVE' }] }, orderBy: [{ code: 'asc' }], select: { id: true, name: true } })
    const own = await emergencyOf(db, sites.map((site) => site.id))
    return sites.map((site) => ({ site: site.name, number: own.get(site.id)!.number }))
  })
  return {
    rule: ruleOf(),
    reminders: { hoursBefore: [...INAIL_REMINDER_HOURS] },
    floor: { anonymousKinds: [...ANONYMOUS_KINDS], photos: INCIDENT_LIMITS.floorPhotos, photoMinutes: INCIDENT_LIMITS.floorPhotoMinutes, emergencyNumbers: numbers },
    law: { incident: INCIDENT_LAW, people: PROTECTED_LAW },
  }
}

/** GET /safety/incidents/:id. */
export const incidentRecord = (caller: CommandCaller, incidentId: string) => recordOf(caller, incidentId)

/** GET /safety/floor/incidents/start: what the tablet's screen needs before the first tap. */
export async function floorStart(request: FastifyRequest) {
  const context = floorOf(request)
  const local = await request.withClient(async (db) => {
    const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { stationId: true } })
    const station = device?.stationId ? await db.station.findUnique({ where: { id: device.stationId }, select: { id: true, code: true, name: true } }) : null
    const machines = station ? await db.machine.findMany({ where: { stationId: station.id, siteId: context.siteId }, select: { id: true, assetNumber: true }, orderBy: { assetNumber: 'asc' }, take: 20 }) : []
    const areas = await db.orgArea.findMany({ where: { siteId: context.siteId, status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 100 })
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { companyId: true } })
    return { station, machines, areas, companyId: site?.companyId ?? null, number: await siteEmergencyNumber(db, context.siteId), today: await placeDay(db, { siteId: context.siteId }, new Date()) }
  })
  // The site's first aiders in force (the organisation register: names for the notice board; the floor reads no appointment).
  const day = new Date(`${local.today}T00:00:00.000Z`)
  const firstAiders = local.companyId
    ? await asTenantSystem(request).withClient((db) =>
        db.safetyAppointment.findMany({
          where: { companyId: local.companyId!, role: 'FIRST_AID', OR: [{ siteId: context.siteId }, { siteId: null }], fromDate: { lte: day }, AND: [{ OR: [{ untilDate: null }, { untilDate: { gte: day } }] }] },
          select: { outsideName: true, employee: { select: { displayName: true } }, shiftPattern: { select: { name: true } } },
          orderBy: [{ fromDate: 'asc' }, { id: 'asc' }],
          take: 20,
        }),
      )
    : []
  // Who else was hurt or there: the people of the site by name, as its tablets name them. A site that keeps no names gives none: "a colleague".
  const colleagues = await asTenantSystem(request).withClient(async (db) => {
    const settings = await db.productionSettings.findFirst({ where: { siteId: context.siteId }, select: { scanSubject: true } })
    if ((settings?.scanSubject ?? DEFAULT_SCAN_SUBJECT) !== 'WORKER') return []
    return db.worker.findMany({ where: { siteId: context.siteId, status: 'ACTIVE' }, select: { id: true, displayName: true }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: 500 })
  })
  return {
    emergency: { number: local.number, firstAiders: firstAiders.map((row) => ({ name: row.employee?.displayName ?? row.outsideName ?? '', shift: row.shiftPattern?.name ?? null })) },
    here: local.station ? { station: local.station, machines: local.machines } : null,
    areas: local.areas,
    colleagues: colleagues.map((row) => ({ id: row.id, name: row.displayName })),
    anonymousKinds: [...ANONYMOUS_KINDS],
  }
}

/** GET /safety/floor/incidents/:id: "Seen by safety at …" for a report this tablet sent in the last days (or one without a name, by its id). */
export async function floorIncident(request: FastifyRequest, incidentId: string) {
  const context = floorOf(request)
  if (!isUuid(incidentId)) throw new NotFoundError('Report not found.', 'Segnalazione non trovata.')
  const since = new Date(Date.now() - INCIDENT_LIMITS.floorReadDays * 86_400_000)
  const row = await asTenantSystem(request).withClient((db) =>
    db.incident.findFirst({
      where: { id: incidentId, siteId: context.siteId, reportedVia: 'FLOOR', reportedAt: { gte: since }, OR: [{ deviceId: context.deviceId }, { reporterAnonymous: true }] },
      select: { id: true, number: true, kind: true, seenAt: true, status: true },
    }),
  )
  if (!row) throw new NotFoundError('Report not found.', 'Segnalazione non trovata.')
  return { incident: { id: row.id, number: row.number, kind: row.kind as IncidentKind, seenAt: isoOrNull(row.seenAt), closed: row.status === 'CLOSED' } }
}
