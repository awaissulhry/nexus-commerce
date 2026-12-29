import type { Prisma } from '@nexus/factory-db'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions' // N33
import { businessDate, businessDayRange, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PRODUCTION_CALLS_ANSWER, PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { placeNamesOf, SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { CALL_LIMITS, callsByHour, median, OPEN_CALL_STATUSES, secondsOpen, stationCallState, type CallKind, type CallStatus, type CallTile, type CallView } from '@nexus/factory-domain/production/calls/rules'
// N33: the filter bar above the list.
import { CALL_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { workOrderWhere } from '../work-orders/scope'
import { assertMay, assertMayCall, callWall, contextOf, may, mayCall, officeOf, siteScopeOf, type CallContext } from './access'
import { answeredOf, CALL_COLUMNS, callRecord, callViews, devicePlaceOf, FROM_ITS_STATION, ofLines, ofStations, readCall, senderOf, siteOf, type CallRow, type Reader } from './store'
import { onItsClock, sitesToday } from '../../../core/today'

/**
 * The reads of help calls (B-W2b-35; MES-144, MES-145, MES-147; design production.calls SCR-142 "Call tiles", "Calls",
 * "Calls by hour", the call's DetailModal; floor.supervisor "Calls", "Stations"; floor.display "Stations"):
 *
 *   GET /production/calls                 the inbox (production.calls.view): the open calls, a person who is hurt (SAFETY) first
 *                                         and the newest first in each, or the closed / every call newest first; by
 *                                         site, line, station, type, kind, status, tile, days
 *   GET /production/calls/counts          the tiles: open, waiting over 5 minutes, answered today, and today's median
 *                                         response time (per site and line, never per person)
 *   GET /production/calls/by-hour         a site's day: calls per hour by kind and line, each kind's median response time
 *   GET /production/calls/:callId         one call: its timeline and who took each step, the caller where the site names
 *                                         workers, what it led to, the waiting booked
 *   GET /production/calls/board           a line's stations with their call state and the line's open calls to answer (the
 *                                         line view, the line TV; office and floor): no names, no output per station (F2)
 *
 * Calls carry their site, not their company: the lists keep to the sites the caller's grants reach.
 */

const OPEN = [...OPEN_CALL_STATUSES] as CallStatus[]

/** The ids of the sites the permission reaches (a floor device: its own). */
async function sitesInScope(db: Reader, context: CallContext, permission: typeof PRODUCTION_CALLS_VIEW): Promise<string[]> {
  return (await db.site.findMany({ where: siteScopeOf(context, permission) as Prisma.SiteWhereInput, select: { id: true } })).map((site) => site.id)
}

/** A filter that asks for a day, each call on the day and the clock of its own plant; of one plant: on that one's. */
async function onItsPlant(db: Reader, now: Date, siteId: string | undefined): Promise<(where: (today: BusinessDate, zone: string) => Prisma.HelpCallWhereInput) => Prisma.HelpCallWhereInput> {
  const plants = await sitesToday(db, now)
  return (where) => (siteId ? where(plants.of(siteId), plants.zone(siteId)) : onItsClock(plants, where))
}

export interface ListQuery {
  readonly siteId?: string | undefined
  readonly lineId?: string | undefined
  readonly stationId?: string | undefined
  readonly typeId?: string | undefined
  readonly kind?: readonly CallKind[] | undefined
  readonly status?: readonly CallStatus[] | undefined
  readonly view: CallView
  readonly tile?: CallTile | undefined
  readonly from?: BusinessDate | undefined
  readonly to?: BusinessDate | undefined
  readonly cursor?: string | undefined
  /** B-PR-04a: only the calls on this customer's work orders (inside the caller's reach). */
  readonly partyId?: string | undefined
  /** N33: the filter bar's term, and what a person types. */
  readonly f?: string | undefined
  readonly q?: string | undefined
  readonly limit: number
}

// ── N33 ──
/** The calls a person reads in this list: at their sites, of no work order or of one they reach (as callWall): the bar's choices. */
export const callsOf = (actor: Actor): Prisma.HelpCallWhereInput => ({
  AND: [{ station: { is: scopeWhere(actor, PRODUCTION_CALLS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.StationWhereInput } }, { OR: [{ workOrderId: null }, { workOrder: { is: workOrderWhere(actor, PRODUCTION_CALLS_VIEW) } }] }],
})

/** The filter bar's where, beside the sites and the brand wall. `zone`: the days a call was sent on are the site's. */
function barWhere(asks: ReadonlyMap<string, Ask>, today: BusinessDate, zone: string): Prisma.HelpCallWhereInput {
  return filterWhere<typeof CALL_FILTERS, Prisma.HelpCallWhereInput>(CALL_FILTERS, asks, {
    customer: ({ values }) => ({ workOrder: { is: { partyId: { in: [...values] } } } }),
    status: ({ values }) => ({ status: { in: [...values] as CallStatus[] } }),
    kind: ({ values }) => ({ type: { is: { kind: { in: [...values] as CallKind[] } } } }),
    type: ({ values }) => ({ type: { is: { code: { in: [...values] } } } }),
    // Where the sender stands, not the station a call only hangs on (./store.ts).
    line: ({ values }) => ofLines(values),
    station: ({ values }) => ofStations(values),
    opened: (ask) => dayWhere<Prisma.HelpCallWhereInput>(ask, { today, zone, column: (sentAt) => (sentAt ? { sentAt } : { id: { in: [] } }) }),
  })
}

/** What a person types: the type's words (any language) or its code, the station, the line, the place, the work order, the bundle, the team. */
async function searchWhere(db: Reader, q: string | undefined): Promise<Prisma.HelpCallWhereInput> {
  const typed = q?.trim()
  if (!typed) return {}
  const needle = typed.toLowerCase()
  const words = await db.reasonCode.findMany({ where: { list: 'HELP_CALL' }, select: { code: true, labelIt: true, labelEn: true, labelI18n: true } })
  const codes = words.filter((row) => [row.labelIt, row.labelEn, ...Object.values((row.labelI18n ?? {}) as Record<string, string>)].some((text) => String(text).toLowerCase().includes(needle))).map((row) => row.code)
  // A place reads in the reader's language (./place-words.ts): typed in one, it finds the call kept in another.
  const places = (await db.department.findMany({ select: { name: true, shortName: true, nameI18n: true } })).map(placeNamesOf).filter((names) => names.some((name) => name.toLowerCase().includes(needle))).flat()
  const has = { contains: typed, mode: 'insensitive' as const }
  const named = { OR: [{ code: has }, { name: has }] }
  return { OR: [{ type: { is: { OR: [{ code: has }, { code: { in: codes } }, { responderTeam: { is: named } }] } } }, { AND: [FROM_ITS_STATION, { OR: [{ station: { is: named } }, { line: { is: named } }] }] }, { place: has }, ...(places.length > 0 ? [{ place: { in: places } }] : []), { workOrder: { is: { number: has } } }, { bundle: { is: { code: has } } }] }
}
// ── end N33 ──

/** A tile's rows (the same filters the counts use). */
function tileWhere(tile: CallTile, now: Date, today: { start: Date; end: Date }): Prisma.HelpCallWhereInput {
  switch (tile) {
    case 'OPEN':
      return { status: { in: OPEN } }
    case 'WAITING':
      return { status: { in: ['SENT', 'SEEN'] }, sentAt: { lte: new Date(now.getTime() - CALL_LIMITS.waitingMinutes * 60_000) } }
    case 'ANSWERED_TODAY':
      return { seenAt: { not: null }, sentAt: { gte: today.start, lt: today.end } }
  }
}

type ReadNewest = (where: readonly Prisma.HelpCallWhereInput[], after: string | undefined, take: number) => Promise<CallRow[]>

/** A page of the open calls: a person who is hurt before everything else, then the other calls, each part read with `newest`. */
async function hurtFirst(db: Reader, filters: readonly Prisma.HelpCallWhereInput[], newest: ReadNewest, after: string | undefined, take: number): Promise<CallRow[]> {
  const last = after ? await db.helpCall.findUnique({ where: { id: after }, select: { type: { select: { code: true } } } }) : null
  const amongHurt = last === null || last.type.code === SAFETY_CODE
  const hurt = amongHurt ? await newest([...filters, { type: { is: { code: SAFETY_CODE } } }], last ? after : undefined, take) : []
  if (hurt.length === take) return hurt
  return [...hurt, ...(await newest([...filters, { type: { is: { code: { not: SAFETY_CODE } } } }], amongHurt ? undefined : after, take - hurt.length))]
}

/** GET /production/calls. */
export async function listCalls(caller: CommandCaller, query: ListQuery) {
  const context = officeOf(caller)
  const now = new Date()
  const asks = asksOf(actorOf(context), CALL_FILTERS, query.f) // N33
  return caller.withClient(async (db) => {
    const sites = await sitesInScope(db, context, PRODUCTION_CALLS_VIEW)
    const atPlant = await onItsPlant(db, now, query.siteId)
    // B-PR-04a (the brand wall): a call on a work order the caller does not reach is left out.
    const filters: Prisma.HelpCallWhereInput[] = [{ siteId: { in: query.siteId ? sites.filter((id) => id === query.siteId) : sites } }, callWall(context, PRODUCTION_CALLS_VIEW, query.partyId)]
    filters.push(atPlant((today, zone) => barWhere(asks, today, zone)), await searchWhere(db, query.q)) // N33
    if (query.lineId) filters.push(ofLines([query.lineId]))
    if (query.stationId) filters.push(ofStations([query.stationId]))
    if (query.typeId) filters.push({ typeId: query.typeId })
    if (query.kind && query.kind.length > 0) filters.push({ type: { kind: { in: [...query.kind] } } })
    if (query.status && query.status.length > 0) filters.push({ status: { in: [...query.status] } })
    if (query.view === 'open') filters.push({ status: { in: OPEN } })
    if (query.view === 'closed') filters.push({ status: { in: ['SOLVED', 'CANCELLED'] } })
    if (query.tile) filters.push(atPlant((today, zone) => tileWhere(query.tile!, now, businessDayRange(today, zone))))
    if (query.from) filters.push(atPlant((_, zone) => ({ sentAt: { gte: businessDayRange(query.from!, zone).start } })))
    if (query.to) filters.push(atPlant((_, zone) => ({ sentAt: { lt: businessDayRange(query.to!, zone).end } })))
    const newest = (where: readonly Prisma.HelpCallWhereInput[], after: string | undefined, take: number) =>
      db.helpCall.findMany({ where: { AND: [...where] }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], ...(after ? { cursor: { id: after }, skip: 1 } : {}), take, select: CALL_COLUMNS })
    const after = query.cursor && isUuid(query.cursor) ? query.cursor : undefined
    const rows = await (query.view === 'open' ? hurtFirst(db, filters, newest, after, query.limit + 1) : newest(filters, after, query.limit + 1))
    const page = rows.slice(0, query.limit)
    return { calls: await callViews(db, page, context, now, { callers: true }), nextCursor: rows.length > query.limit ? page.at(-1)!.id : null }
  })
}

/** GET /production/calls/counts. */
export async function callCounts(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly lineId?: string | undefined; readonly partyId?: string | undefined; /* N33 */ readonly f?: string | undefined; readonly q?: string | undefined }) {
  const context = officeOf(caller)
  const now = new Date()
  const asks = asksOf(actorOf(context), CALL_FILTERS, query.f) // N33
  return caller.withClient(async (db) => {
    const sites = await sitesInScope(db, context, PRODUCTION_CALLS_VIEW)
    const atPlant = await onItsPlant(db, now, query.siteId)
    const tile = (name: CallTile) => atPlant((today, zone) => tileWhere(name, now, businessDayRange(today, zone)))
    // B-PR-04a (the brand wall): the tiles count only the calls the caller reaches. N33: under the bar and the search, so a tile's number is what its press shows.
    const base: Prisma.HelpCallWhereInput = { AND: [{ siteId: { in: query.siteId ? sites.filter((id) => id === query.siteId) : sites } }, query.lineId ? ofLines([query.lineId]) : {}, callWall(context, PRODUCTION_CALLS_VIEW, query.partyId), atPlant((today, zone) => barWhere(asks, today, zone)), await searchWhere(db, query.q)] }
    const count = (name: CallTile) => db.helpCall.count({ where: { AND: [base, tile(name)] } })
    const answered = await db.helpCall.findMany({ where: { AND: [base, tile('ANSWERED_TODAY')] }, select: { sentAt: true, seenAt: true } })
    return {
      tiles: { OPEN: await count('OPEN'), WAITING: await count('WAITING'), ANSWERED_TODAY: answered.length },
      medianResponseSeconds: median(answeredOf(answered)),
      waitingMinutes: CALL_LIMITS.waitingMinutes,
    }
  })
}

/** GET /production/calls/by-hour. */
export async function callsByHourOf(caller: CommandCaller, query: { readonly siteId: string; readonly date?: BusinessDate | undefined; readonly lineId?: string | undefined }) {
  const context = officeOf(caller)
  return caller.withClient(async (db) => {
    const site = isUuid(query.siteId) ? await siteOf(db, query.siteId) : null
    if (!site) throw new NotFoundError('Site not found.', 'Stabilimento non trovato.')
    assertMay(context, PRODUCTION_CALLS_VIEW, { companyId: site.companyId, siteId: site.id }, 'Site')
    const date = query.date ?? businessDate(new Date(), site.timezone)
    const day = businessDayRange(date, site.timezone)
    // B-PR-04a (the brand wall): only the calls the caller reaches.
    const sent = await db.helpCall.findMany({ where: { AND: [{ siteId: site.id, sentAt: { gte: day.start, lt: day.end } }, query.lineId ? { lineId: query.lineId, ...FROM_ITS_STATION } : {}, callWall(context, PRODUCTION_CALLS_VIEW)] }, select: { stationId: true, standsElsewhere: true, sentAt: true, seenAt: true, lineId: true, type: { select: { kind: true } } } })
    // The line of who sent it: a call that only hangs on a line's station is counted on no line.
    const rows = sent.map((row) => ({ ...row, lineId: senderOf(row).lineId }))
    const result = callsByHour(rows.map((row) => ({ sentAt: row.sentAt, seenAt: row.seenAt, lineId: row.lineId, kind: row.type.kind as CallKind })), site.timezone)
    const lineIds = [...new Set(rows.map((row) => row.lineId).filter((id): id is string => id !== null))]
    const lines = lineIds.length === 0 ? [] : await db.line.findMany({ where: { id: { in: lineIds } }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } })
    return { date, timeZone: site.timezone, hours: result.hours.map((hour) => ({ ...hour, byKind: { ...hour.byKind }, byLine: [...hour.byLine] })), byKind: [...result.byKind], lines }
  })
}

/** GET /production/calls/:callId. */
export async function callRecordOf(caller: CommandCaller, callId: string) {
  const context = officeOf(caller)
  const now = new Date()
  return caller.withClient(async (db) => {
    const row = isUuid(callId) ? await readCall(db, callId) : null
    if (!row) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
    // B-PR-04a (the brand wall): a call on another customer's work order is not found.
    assertMayCall(context, PRODUCTION_CALLS_VIEW, row)
    const canAnswer = mayCall(context, PRODUCTION_CALLS_ANSWER, row)
    return { call: await callRecord(db, row, context, now), canAnswer, canNameOutcome: canAnswer && row.outcomeRecordType === null }
  })
}

/** GET /production/calls/board: a line's stations and open calls (the floor: its device's line unless one is named). */
export async function lineBoard(caller: CommandCaller, query: { readonly lineId?: string | undefined }) {
  const context = contextOf(caller)
  const now = new Date()
  return caller.withClient(async (db) => {
    const lineId = query.lineId ?? (context.audience === 'floor' ? (await devicePlaceOf(db, context.deviceId)).lineId : null)
    if (!lineId) throw new ValidationError(context.audience === 'floor' ? 'This tablet shows no line: name the line.' : 'Name the line.', [{ path: 'querystring/lineId', ...inWords('Name the line.', 'Indica la linea.') }], context.audience === 'floor' ? 'Questo tablet non mostra nessuna linea: di’ quale linea.' : 'Di’ quale linea.')
    const line = await db.line.findUnique({ where: { id: lineId }, select: { id: true, companyId: true, siteId: true, code: true, name: true } })
    if (!line) throw new NotFoundError('Line not found.', 'Linea non trovata.')
    const scope = { companyId: line.companyId, siteId: line.siteId }
    assertMay(context, PRODUCTION_CALLS_VIEW, scope, 'Line')
    const stations = await db.station.findMany({ where: { lineId: line.id, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, code: true, name: true } })
    // B-PR-04a (the brand wall): the line's open calls the caller reaches (a call on another customer's work order is left out).
    // Also those from no station that went to this line's team leaders: in the list with the place their words say, and on no station.
    const open = await db.helpCall.findMany({ where: { AND: [ofLines([line.id]), { status: { in: OPEN } }, callWall(context, PRODUCTION_CALLS_VIEW)] }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], select: CALL_COLUMNS })
    return {
      line: { id: line.id, code: line.code, name: line.name },
      asOf: toUtcIso(now),
      stations: stations.map((station) => {
        const calls = open.filter((call) => senderOf(call).stationId === station.id)
        return {
          id: station.id,
          code: station.code,
          name: station.name,
          state: stationCallState(calls),
          material: calls.some((call) => call.type.kind === 'MATERIAL'),
          calls: calls.map((call) => ({ id: call.id, kind: call.type.kind as CallKind, code: call.type.code, status: call.status as CallStatus, sentAt: toUtcIso(call.sentAt), openSeconds: secondsOpen(call.sentAt, now) })),
        }
      }),
      calls: await callViews(db, open, context, now),
      canAnswer: may(context, PRODUCTION_CALLS_ANSWER, scope),
    }
  })
}
