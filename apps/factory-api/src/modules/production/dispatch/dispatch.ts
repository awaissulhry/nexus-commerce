import { inWords, ForbiddenError, NotFoundError, UnauthenticatedError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { stepBefore } from '@nexus/factory-domain/product/routing/parallel'
import { dispatchOrder, dispatchState } from '@nexus/factory-domain/planning/schedule/dispatch'
import { laneFirst, sequenceOf } from '@nexus/factory-domain/production/dispatch/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorVersionsOf, slotsOf, type PlanRow } from '../../planning/schedule/store'
import { dayOf, SITE_COLUMNS, type Reader, type SiteRow } from '../../planning/store'
import { systemView } from '../scans/access'
import { wipForWorkOrders } from '../scans/progress'
import { floorChecksFor } from '../settings/floor-rules'
import { materialView } from './board'
import type { OfficeDispatchQuery } from './contract'
import { entryOfCard, nextOf } from './mine'
import { assignmentsOf } from './store'
import { assertEveryCustomer } from './access' // B-PR-07
import { cardAt, customerCodesOf, dispatchWorld, floorMaterialFlags, materialFlags, NO_MATERIAL_FLAGS, plannedOperations, WORK_ORDER_SELECT, type CustomerCodes, type DispatchWorld, type MaterialFlags, type WorkOrderRow } from './world'

/**
 * The dispatch list per line or station (B-W2a-34; MES-021; design floor.mywork "Next" and "Then"; Owner answer P3): what
 * the site's CURRENT published version (the highest number whose start has come) puts on a line, a work centre or a
 * station, with where each piece of work stands from the floor's own scans, rush first, then due date, then the planned
 * start and sequence (factory-domain planning/schedule/dispatch). The working plan is never read: on the floor the
 * policies hide it anyway (the floor role reads PUBLISHED versions and slots only), in the office this module reads
 * only published ones.
 *
 *   a line        its bars, and the operations it does of the work orders (or parts of them) placed on it whole
 *   a work centre the bars placed on the work centre itself
 *   a station     its line's bars of the station's work centre, and the bars of its work centre
 *
 * Office: GET /production/dispatch?lineId|workCentreId|stationId (workorders.view over the lane's site). Floor: GET
 * /production/dispatch/station (floor.work): the device's own station (a device not placed at a station gets the reason
 * in words). No person, no money.
 *
 * B-W2b-49: a day the board changed, the lists follow it: an operation with assignments of today shows where they put it
 * (./world.ts), in the lane's order after rush; the other operations stay as the plan has them. Each entry also carries the
 * site's sequence rule on it (MES-025) and its work order's material flag (MES-026; the floor reads it through the tenant's
 * system view: it reads no planning table).
 */

type SiteFacts = SiteRow

interface Target {
  readonly kind: 'LINE' | 'WORK_CENTRE' | 'STATION'
  readonly id: string
  readonly code: string
  readonly name: string
  readonly lineId: string | null
  readonly workCentreId: string | null
  readonly site: SiteFacts
}

const SITE = SITE_COLUMNS

async function lineName(db: Reader, id: string | null) {
  return id ? db.line.findUnique({ where: { id }, select: { id: true, code: true, name: true } }) : null
}
async function centreName(db: Reader, id: string | null) {
  return id ? db.workCentre.findUnique({ where: { id }, select: { id: true, code: true, name: true } }) : null
}

type FlagsOf = (workOrderIds: readonly string[]) => Promise<MaterialFlags>
/** B-PR-11: the customers' codes of the listed work orders, read where the Party table is readable. */
type CodesOf = (workOrderIds: readonly string[]) => Promise<CustomerCodes>

/**
 * The list of one target. gh-s4-speed-mywork: `built` is the target site's world of today at `now`, already read by the caller
 * (My work's messages): its plan, its day's rows, its sequence rule and its cards stand in for the same reads here (the same answer).
 */
async function listFor(db: Reader, target: Target, now: Date, flagsOf: FlagsOf, codesOf: CodesOf, built: DispatchWorld | null = null) {
  const site = target.site
  const { current, upcoming } = built ? { current: built.plan, upcoming: built.upcoming } : await floorVersionsOf(db, site.id, now)
  const base = {
    site: { id: site.id, code: site.code, name: site.name, timeZone: site.timezone },
    target: { kind: target.kind, id: target.id, code: target.code, name: target.name, line: await lineName(db, target.lineId), workCentre: await centreName(db, target.workCentreId) },
    asOf: toUtcIso(now),
    version: current ? versionOf(current) : null,
    upcoming: upcoming ? { id: upcoming.id, number: upcoming.number!, effectiveFrom: toUtcIso(upcoming.effectiveFrom!) } : null,
  }
  if (!current) {
    return { ...base, next: null, entries: [], words: upcoming ? `The first schedule, v${upcoming.number}, starts at ${toUtcIso(upcoming.effectiveFrom!)}.` : 'Nothing is published for this site yet: work from the bundles until the office publishes the plan.' }
  }
  const slots = await slotsOf(db, current.id)
  const workOrderIds = [...new Set(slots.map((slot) => slot.workOrderId))]
  const workOrders: WorkOrderRow[] = workOrderIds.length ? await db.workOrder.findMany({ where: { id: { in: workOrderIds } }, select: WORK_ORDER_SELECT }) : []
  const byId = new Map(workOrders.map((workOrder) => [workOrder.id, workOrder]))
  const stations = await db.station.findMany({ where: { siteId: site.id, status: 'ACTIVE' }, select: { id: true, lineId: true, workCentreId: true } })
  const lineMatches = (lineId: string | null, workCentreId: string) => {
    if (lineId === null) return false
    if (target.kind === 'LINE') return lineId === target.id
    if (target.kind === 'STATION') return target.lineId === lineId && target.workCentreId === workCentreId
    return false
  }
  const centreMatches = (workCentreId: string | null) => workCentreId !== null && (target.kind === 'WORK_CENTRE' ? workCentreId === target.id : target.kind === 'STATION' && workCentreId === target.workCentreId)
  const picked = plannedOperations(slots, workOrders, stations)
    .filter((entry) => lineMatches(entry.lineId, entry.operation.workCentreId) || centreMatches(entry.workCentreId))
    .map((entry) => ({ slot: entry.slot, operationId: entry.operation.id, garments: entry.garments }))
  // gh-s4 (speed sweep S1b): the picked work orders' work in progress read once for all of them, not about 10 reads per work order.
  const wips = await wipForWorkOrders(db, [...new Set(picked.map((entry) => entry.slot.workOrderId))].map((workOrderId) => ({ id: workOrderId, siteId: site.id })))
  const sequenceRule = built ? built.sequenceRule : (await floorChecksFor(db, site.id)).skippedOperationRule
  const entries = picked.map(({ slot, operationId, garments }) => {
    const workOrder = byId.get(slot.workOrderId)!
    const operation = workOrder.operations.find((candidate) => candidate.id === operationId)!
    // B-W2b-88: the step before (of a parallel group before it, the last); a sibling is never before it.
    // B-W2b-GB29 (G215): an unplanned operation (planned garments) stands outside the routing's flow: no step before it.
    const previous = operation.routingSeq === null ? null : (stepBefore(workOrder.operations, operation).at(-1) ?? null)
    const flow = wips.get(workOrder.id)!.operations.find((row) => row.operationId === operation.id)
    const done = Math.min(garments, (flow?.good ?? 0) + (flow?.scrap ?? 0))
    const sequenceFacts = { operation: { seq: operation.seq, name: operation.name }, previous: previous ? { seq: previous.seq, name: previous.name } : null }
    const state = dispatchState({
      workOrderNumber: workOrder.number,
      workOrderStatus: workOrder.status,
      holdReason: workOrder.holdReason,
      operation: { seq: operation.seq, name: operation.name },
      previous: previous ? { seq: previous.seq, name: previous.name } : null,
      garments,
      arrived: flow?.arrived ?? 0,
      waiting: flow?.waiting ?? 0,
      done,
    })
    const dueDate: BusinessDate | null = workOrder.dueDate ? dayOf(workOrder.dueDate) : null
    return {
      key: { rush: workOrder.rush, priority: workOrder.priority, dueDate, startAt: slot.startAt.getTime(), seq: operation.seq, workOrderNumber: workOrder.number },
      view: {
        slotId: slot.id,
        workOrder: { id: workOrder.id, number: workOrder.number, status: workOrder.status, priority: workOrder.priority, rush: workOrder.rush, dueDate, style: workOrder.style, holdReason: workOrder.holdReason },
        operation: { id: operation.id, seq: operation.seq, code: operation.code, name: operation.name },
        previous: previous ? { seq: previous.seq, code: previous.code, name: previous.name } : null,
        startAt: toUtcIso(slot.startAt),
        endAt: toUtcIso(slot.endAt),
        garments,
        minutes: new Dec(operation.standardMinutes.toString()).times(Math.max(0, garments - done)).toFixed(1),
        state: state.state,
        words: state.words,
        arrived: flow?.arrived ?? 0,
        waiting: flow?.waiting ?? 0,
        done,
        sequence: sequenceOf(sequenceRule, { ...sequenceFacts, waiting: state.state === 'WAITING_FOR_PREVIOUS' }),
      },
    }
  })
  // B-W2b-49: an operation with assignments of today shows where the board put it.
  const today = businessDate(now, site.timezone)
  const touched = new Set((built ? built.rows : await assignmentsOf(db, site.id, today)).flatMap((row) => (row.workOrderOperationId ? [row.workOrderOperationId] : [])))
  const world = touched.size > 0 ? (built ?? (await dispatchWorld(db, site, today, now))) : null
  const placed = world ? world.cards.filter((card) => touched.has(card.operation.id) && cardAt(card, target, stations)) : []
  const listed = [...new Set([...entries.map((entry) => entry.view.workOrder.id), ...placed.map((card) => card.workOrder.id)])]
  const flags = await flagsOf(listed)
  const codes = await codesOf(listed) // B-PR-11: each work order's customer code (L13)
  const rows = [
    ...entries.filter((entry) => !touched.has(entry.view.operation.id)).map((entry) => ({ key: entry.key, order: null as number | null, view: { ...entry.view, workOrder: { ...entry.view.workOrder, customerCode: codes.get(entry.view.workOrder.id) ?? null }, material: materialView(flags.of(entry.view.workOrder.id, entry.view.operation.id)) } })),
    ...placed.map((card) => ({
      key: { rush: card.workOrder.rush, priority: card.workOrder.priority, dueDate: card.workOrder.dueDate ? dayOf(card.workOrder.dueDate) : null, startAt: card.slot?.startAt.getTime() ?? 0, seq: card.operation.seq, workOrderNumber: card.workOrder.number },
      order: card.order,
      view: entryOfCard(card, world!, flags, codes),
    })),
  ]
  rows.sort((a, b) => laneFirst({ rush: a.key.rush ?? false, order: a.order }, { rush: b.key.rush ?? false, order: b.order }) || dispatchOrder(a.key, b.key))
  const list = rows.map((entry) => entry.view)
  const next = nextOf(list)
  return { ...base, next, entries: list, words: list.length ? null : `Nothing queued for ${target.name} in v${current.number}. Scan a bundle to work on it.` }
}

const versionOf = (version: PlanRow) => ({
  id: version.id,
  number: version.number!,
  coversFrom: dayOf(version.coversFrom!),
  coversTo: dayOf(version.coversTo!),
  effectiveFrom: toUtcIso(version.effectiveFrom!),
  publishedAt: toUtcIso(version.publishedAt!),
})

/** GET /production/dispatch (office, workorders.view): one line's, work centre's or station's list. */
export async function officeDispatch(caller: CommandCaller, query: OfficeDispatchQuery) {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  const asked = [query.lineId ? 'lineId' : null, query.workCentreId ? 'workCentreId' : null, query.stationId ? 'stationId' : null].filter(Boolean)
  if (asked.length !== 1) throw new ValidationError('Name one line, work centre or station.', [{ path: 'querystring', ...inWords('Give exactly one of lineId, workCentreId and stationId.', 'Uno solo dei tre: linea, centro di lavoro o postazione.') }], 'Indica una linea, un centro di lavoro o una postazione.')
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    let target: Target | null = null
    if (query.lineId) {
      const row = await db.line.findUnique({ where: { id: query.lineId }, select: { id: true, code: true, name: true, site: { select: SITE } } })
      if (row) target = { kind: 'LINE', id: row.id, code: row.code, name: row.name, lineId: row.id, workCentreId: null, site: row.site }
    } else if (query.workCentreId) {
      const row = await db.workCentre.findUnique({ where: { id: query.workCentreId }, select: { id: true, code: true, name: true, site: { select: SITE } } })
      if (row) target = { kind: 'WORK_CENTRE', id: row.id, code: row.code, name: row.name, lineId: null, workCentreId: row.id, site: row.site }
    } else {
      const row = await db.station.findUnique({ where: { id: query.stationId! }, select: { id: true, code: true, name: true, lineId: true, workCentreId: true, site: { select: SITE } } })
      if (row) target = { kind: 'STATION', id: row.id, code: row.code, name: row.name, lineId: row.lineId, workCentreId: row.workCentreId, site: row.site }
    }
    if (!target || !can(actorOf(context), WORKORDERS_VIEW, { companyId: target.site.companyId, siteId: target.site.id })) throw new NotFoundError(`${asked[0] === 'lineId' ? 'Line' : asked[0] === 'workCentreId' ? 'Work centre' : 'Station'} not found.`, asked[0] === 'lineId' ? 'Linea non trovata.' : asked[0] === 'workCentreId' ? 'Centro di lavoro non trovato.' : 'Postazione non trovata.')
    assertEveryCustomer(context, WORKORDERS_VIEW, { companyId: target.site.companyId, siteId: target.site.id }) // B-PR-07: a lane's list holds every customer's work
    const site = target.site
    return listFor(db, target, now, (ids) => materialFlags(db, site, ids), (ids) => customerCodesOf(db, ids))
  })
}

function floorOf(caller: CommandCaller): FloorContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'floor') throw new ForbiddenError()
  return context
}

/**
 * GET /production/dispatch/station (floor, floor.work): the device's own station's list, in the floor's scope. Whoever needs
 * only its work orders (B-W2b-71, the tablet's messages) leaves the material flag out: it nets the site's plan.
 * gh-s4-speed-mywork: that reader also passes the site's world of today it built anyway (`world`, read in the same scope): the
 * list reads its plan and cards from it at its instant, never a second build of the same world. Another site's or day's is not used.
 * gh-s4-speed-material-memo: the flags read the site's live plan from the per-site memo (./world.ts floorMaterialFlags).
 */
export async function stationDispatch(caller: CommandCaller, options: { readonly material?: boolean; readonly world?: DispatchWorld } = {}) {
  const context = floorOf(caller)
  const now = options.world?.now ?? serverClock.now()
  return caller.withClient(async (db) => {
    const device = isUuid(context.deviceId) ? await db.device.findUnique({ where: { id: context.deviceId }, select: { stationId: true, site: { select: SITE } } }) : null
    if (!device) throw new NotFoundError('Device not found.')
    const built = options.world && options.world.site.id === device.site.id && options.world.day === options.world.today ? options.world : null
    const station = device.stationId ? await db.station.findUnique({ where: { id: device.stationId }, select: { id: true, code: true, name: true, lineId: true, workCentreId: true, status: true } }) : null
    if (!station) {
      const { current, upcoming } = built ? { current: built.plan, upcoming: built.upcoming } : await floorVersionsOf(db, device.site.id, now)
      return {
        site: { id: device.site.id, code: device.site.code, name: device.site.name, timeZone: device.site.timezone },
        target: null,
        asOf: toUtcIso(now),
        version: current ? versionOf(current) : null,
        upcoming: upcoming ? { id: upcoming.id, number: upcoming.number!, effectiveFrom: toUtcIso(upcoming.effectiveFrom!) } : null,
        next: null,
        entries: [],
        words: 'This tablet is not placed at a station: ask the office to place it at one. Scan a bundle to work on it.',
      }
    }
    return listFor(db, { kind: 'STATION', id: station.id, code: station.code, name: station.name, lineId: station.lineId, workCentreId: station.workCentreId, site: device.site }, now, (ids) => (options.material === false ? Promise.resolve(NO_MATERIAL_FLAGS) : systemView(caller).withClient((system: Reader) => floorMaterialFlags(system, context.tenantId, device.site, ids))), (ids) => systemView(caller).withClient((system: Reader) => customerCodesOf(system, ids)), built)
  })
}
