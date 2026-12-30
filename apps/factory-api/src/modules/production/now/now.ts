import { sameThing } from '@nexus/factory-domain/production/one-first/rules'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { askTo } from '@nexus/factory-domain/production/baskets/signals'
import { toldPlaceOf } from '@nexus/factory-domain/production/calls/place'
import { PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { mostFloorDays, type Late } from '@nexus/factory-domain/production/late'
import { workLeftOf } from '@nexus/factory-domain/production/now/pace'
import { compareNow, nowDepartments, nowRowOf, type NowBasket, type NowPlace, type NowRead } from '@nexus/factory-domain/production/now/rows'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { openSizes } from '@nexus/factory-domain/production/work-orders/cells'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { teamFaces } from '../../people/teams/faces'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import type { BasketFact, BoardDepartment } from '../baskets/board-store'
import { basketNameOfCode } from '../baskets/name'
import { orderLooksOf, pictureViews } from '../baskets/pictures'
import { callWall, officeOf } from '../calls/access'
import { CALL_COLUMNS, callViews, placeLocalesOf } from '../calls/store'
import { orderLatesOf } from '../order-teams/late'
import { firstStepsOf, linesWithoutWork } from '../one-first/store'
import { teamFactsOf } from '../order-teams/read'
import { systemView } from '../scans/access'
import { workerNames, type Reader } from '../scans/store'
import { readOrderLines } from '../work-orders/store'
import { basketsNow, holdsNow, ordersNow, ordersOfBaskets, sitesOf, workNow, type HoldNow, type OrderNow, type WorkNow } from './facts'
import { handsNow } from './hands'
import { departmentPaces } from './pace'
import { peopleNow } from './people'

/**
 * GET /production/now — the page of the person who runs production, in ONE read: one row for every open order (work with no order, and a call
 * that names no work, have rows of their own), why it waits and the one next act (factory-domain production/now/rows: the rule), the work that
 * waits at each department in days from real scans (./pace.ts), and everything the panel beside the list draws: the baskets with their own
 * route, the calls, the floor's "will be late", what holds it, the teams, the people a basket is given to.
 *
 * Office, workorders.view; `siteId`: one site, else every site the reader reaches. The brand wall: a basket, an order or a call of a customer
 * the reader does not reach is not there at all. The order's subject needs orders.view over the customer; calls need production.calls.view; a
 * worker is named only where the site names workers and its gate lets the office see them. No money, for anybody.
 */

/** How long an answered "will be late" is still offered to be answered again. */
const ANSWER_AGAIN_MS = 14 * 24 * 60 * 60_000
const CALLS_MAX = 200

const dayOf = (date: Date | null): BusinessDate | null => (date ? date.toISOString().slice(0, 10) : null)
const lookOf = (department: BoardDepartment) => ({ id: department.id, number: department.number, name: department.name, shortName: department.shortName, tone: department.tone, icon: department.icon, nameI18n: { ...department.nameI18n } })

/** The pieces of an order that is not started that wait for no first piece: of another product or colour (one-first/rules sameThing). */
const notWaiting = (lines: OrderNow['lines'], firsts: readonly { readonly salesOrderLineId: string }[]): number => (firsts.length === 0 ? 0 : notSpokenFor(lines, firsts).reduce((sum, line) => sum + line.quantity, 0))
function notSpokenFor(lines: OrderNow['lines'], firsts: readonly { readonly salesOrderLineId: string }[]): OrderNow['lines'] {
  const spoken = new Set(lines.filter((line) => firsts.some((first) => first.salesOrderLineId === line.id)).map(sameThing))
  return lines.filter((line) => !spoken.has(sameThing(line)))
}

/** The order whose piece a basket is; a repair is work of its own (its row says "Repair"), never a piece of the order the garment was sold on. */
const orderOf = (fact: Pick<BasketFact, 'salesOrderId' | 'repair'>): string | null => (fact.repair ? null : fact.salesOrderId)

/**
 * Of printed orders: the pieces no work was started for (../one-first/store linesWithoutWork) that can start now, and the ones that still have
 * no size. Only the orders that make less than they were ordered are looked at closer.
 */
async function leftWithoutWork(db: Reader, orders: readonly Pick<OrderNow, 'id' | 'lines'>[]): Promise<Map<string, { readonly open: number; readonly noSize: number }>> {
  const lines = orders.flatMap((order) => order.lines.map((line) => ({ ...line, orderId: order.id })))
  if (lines.length === 0) return new Map()
  const made = new Map((await db.workOrderSize.groupBy({ by: ['salesOrderLineId'], where: { salesOrderLineId: { in: lines.map((line) => line.id) }, workOrder: { status: { notIn: ['DRAFT', 'CANCELLED'] }, kind: { not: 'REPAIR' } } }, _sum: { quantity: true } })).map((row) => [row.salesOrderLineId, row._sum.quantity ?? 0]))
  const short = lines.filter((line) => line.quantity - (line.closedShortQuantity ?? 0) > (made.get(line.id) ?? 0))
  if (short.length === 0) return new Map()
  const facts = await readOrderLines(db, short.map((line) => line.id))
  const prepared = new Map((await db.workOrderSize.groupBy({ by: ['salesOrderLineId'], where: { salesOrderLineId: { in: short.map((line) => line.id) }, workOrder: { status: 'DRAFT' } }, _sum: { quantity: true } })).map((row) => [row.salesOrderLineId, row._sum.quantity ?? 0]))
  const never = await linesWithoutWork(db, short.map((line) => line.id))
  const out = new Map<string, { open: number; noSize: number }>()
  for (const line of short) {
    const fact = facts.get(line.id)
    if (!fact) continue
    const row = out.get(line.orderId) ?? { open: 0, noSize: 0 }
    // A line that is in work already gets its other pieces by the change of its work order, never by a new start.
    if (never.has(line.id)) row.open += openSizes(fact).reduce((sum, size) => sum + size.open, 0) + (prepared.get(line.id) ?? 0)
    row.noSize += piecesToFollow(fact)
    out.set(line.orderId, row)
  }
  return out
}

/** One piece can be made before the rest where a product in a colour has two or more (one-first/rules sameThing). */
function mayMakeOneFirst(lines: readonly { readonly quantity: number; readonly styleId: string; readonly colourwayId: string }[]): boolean {
  const of = new Map<string, number>()
  for (const line of lines) of.set(sameThing(line), (of.get(sameThing(line)) ?? 0) + line.quantity)
  return [...of.values()].some((pieces) => pieces > 1)
}

/** The later of two "late"s of a piece of work with no order: a day that is over goes first, then the most days. */
function worstLate(lates: readonly (Late | null)[]): Late | null {
  const real = lates.filter((late): late is Late => late !== null)
  const over = real.filter((late) => late.why === 'DAY_OVER')
  return [...(over.length > 0 ? over : real)].sort((a, b) => b.days - a.days)[0] ?? null
}

export async function productionNow(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, WORKORDERS_VIEW)) throw new ForbiddenError('The page Production needs the right to see the work orders.', 'Per la pagina Produzione serve il diritto di vedere gli ordini di lavoro.')
  const now = serverClock.now()
  return systemView(caller).withClient(async (db: Reader) => {
    const sites = await sitesOf(db, actor, query.siteId)
    if (query.siteId && sites.length === 0) throw new NotFoundError('Site not found.')
    const siteIds = sites.map((site) => site.id)
    const today = businessDate(now, sites[0]?.timezone ?? undefined)
    const { orders: listed, more: moreOrders } = await ordersNow(db, actor, sites)
    const { facts, departments, more: moreBaskets } = await basketsNow(db, actor, sites, now)
    const inList = new Set(listed.map((order) => order.id))
    const orders = [...listed, ...(await ordersOfBaskets(db, [...new Set(facts.flatMap((fact) => { const orderId = orderOf(fact); return orderId && !inList.has(orderId) ? [orderId] : [] }))]))]
    const work = await workNow(db, actor, sites, orders.map((order) => order.id), [...new Set(facts.filter((fact) => orderOf(fact) === null).map((fact) => fact.workOrderId))])
    const hands = await handsNow(db, siteIds, facts, now)
    const gates = await workerGatesFor(db, siteIds)
    const { holds: standing, reasons } = await holdsNow(db, work.map((row) => row.id), facts.map((fact) => fact.bundleId))
    // One the floor took back is neither open nor answered: it is never here.
    const warnings = (await db.floorLateWarning.findMany({
      where: { workOrderId: { in: work.map((row) => row.id) }, OR: [{ state: 'OPEN' }, { answeredAt: { gte: new Date(now.getTime() - ANSWER_AGAIN_MS) } }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true, siteId: true, workOrderId: true, bundleId: true, days: true, reason: true, state: true, version: true, createdAt: true, workerId: true },
    })).flatMap((warning) => (warning.state === 'TAKEN_BACK' ? [] : [{ ...warning, state: warning.state }]))
    const callSites = sites.filter((site) => can(actor, PRODUCTION_CALLS_VIEW, { companyId: site.companyId, siteId: site.id })).map((site) => site.id)
    const calls = callSites.length === 0 ? [] : await db.helpCall.findMany({ where: { AND: [{ siteId: { in: callSites }, status: { in: [...OPEN_CALL_STATUSES] } }, callWall(context, PRODUCTION_CALLS_VIEW)] }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take: CALLS_MAX, select: CALL_COLUMNS })
    const localeOf = await placeLocalesOf(db, calls.filter((call) => call.standsElsewhere).map((call) => call.station.companyId))
    const callView = new Map((await callViews(db, calls, context, now)).map((view) => [view.id, view]))
    // Each row on the clock of the plant that works on it; work at two plants: late as soon as it is late at one, so the later day of the two.
    const zoneOf = new Map(sites.map((site) => [site.id, site.timezone]))
    const plantsOf = new Map<string, Set<string>>()
    const plant = (orderId: string | null, siteId: string) => { if (orderId) plantsOf.set(orderId, (plantsOf.get(orderId) ?? new Set()).add(siteId)) }
    for (const fact of facts) plant(orderOf(fact), fact.siteId)
    for (const row of work) for (const orderId of row.orderIds) plant(orderId, row.siteId)
    const lates = await orderLatesOf(db, orders, (orderId) => [...(plantsOf.get(orderId) ?? [])].map((siteId) => businessDate(now, zoneOf.get(siteId) ?? undefined)).sort().at(-1) ?? today)
    const firsts = await firstStepsOf(db, orders.map((order) => order.id))
    const names = await workerNames(db, [...facts.map((fact) => fact.workerId), ...[...hands.givenOf.values()].map((give) => give.workerId), ...calls.map((call) => call.workerId), ...warnings.map((warning) => warning.workerId)])
    const nameAt = (siteId: string, workerId: string | null) => gates.at(siteId).name(workerId, names)
    const parties = await partiesOf(db, [...orders.map((order) => order.partyId), ...facts.flatMap((fact) => (fact.partyId ? [fact.partyId] : []))])
    // No file right is asked: `orders` holds only what this reader's right to the work orders reaches (./facts.ts: site, company and customer).
    const pictures = await pictureViews(systemView(caller), await orderLooksOf(db, orders.map((order) => ({ id: order.id, lineId: order.lines[0]?.id ?? null }))))
    const teams = await db.team.findMany({ where: { siteId: { in: siteIds }, status: 'ACTIVE', takesOrders: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, siteId: true } })
    const faces = await teamFaces(db, teams.map((team) => team.id))
    const teamFacts = await teamFactsOf(db, faces, now)
    const seq = new Map(departments.map((department, index) => [department.id, index]))

    const heldOf = (fact: BasketFact): boolean => (fact.onHold || standing.some((hold) => hold.bundleIds.includes(fact.bundleId))) && fact.state === 'WAITING'
    const nowBasket = (fact: BasketFact): NowBasket => ({ bundleId: fact.bundleId, departmentId: fact.department?.id ?? null, ready: fact.ready, state: fact.state, given: hands.givenOf.has(fact.bundleId), held: heldOf(fact), since: fact.since ? toUtcIso(fact.since) : null })
    const basketView = (fact: BasketFact) => {
      const give = hands.givenOf.get(fact.bundleId)
      const at = fact.state === 'WAITING' ? null : fact.workerId
      return {
        bundleId: fact.bundleId,
        code: fact.code,
        workOrderId: fact.workOrderId,
        size: fact.size,
        label: fact.label,
        pieces: fact.pieces,
        departmentId: fact.department?.id ?? null,
        ready: fact.ready,
        state: fact.state,
        since: fact.since ? toUtcIso(fact.since) : null,
        worker: nameAt(fact.siteId, at),
        someone: gates.at(fact.siteId).hidden(at),
        given: give ? { name: nameAt(fact.siteId, give.workerId) } : null,
        first: fact.first,
        held: heldOf(fact),
        route: fact.route.map((step) => ({ ...step })),
      }
    }

    // ---- the rows: the open orders, then the work of no order, then the calls that name no work ----
    const keyOfWork = new Map<string, string>()
    for (const row of work) keyOfWork.set(row.id, row.orderIds.length > 0 ? `order:${row.orderIds[0]!}` : `work:${row.id}`)
    const keyOfBasket = new Map(facts.map((fact) => [fact.bundleId, orderOf(fact) ? `order:${orderOf(fact)}` : `work:${fact.workOrderId}`]))
    const known = new Set([...orders.map((order) => `order:${order.id}`), ...facts.filter((fact) => orderOf(fact) === null).map((fact) => `work:${fact.workOrderId}`)])
    const keyOfCall = (call: (typeof calls)[number]): string => {
      const key = (call.bundleId ? keyOfBasket.get(call.bundleId) : undefined) ?? (call.workOrderId ? keyOfWork.get(call.workOrderId) : undefined)
      return key !== undefined && known.has(key) ? key : `call:${call.id}`
    }
    const callRow = (call: (typeof calls)[number]) => {
      const view = callView.get(call.id)!
      return {
        id: call.id,
        version: call.version,
        bundleId: call.bundleId,
        code: view.type.code,
        words: { it: view.type.labelIt, en: view.type.labelEn, i18n: { ...view.type.labelI18n } },
        icon: view.type.icon,
        note: view.note,
        // Where the person is: the station they stand at, or the place they told; never the station a call from elsewhere only hangs on.
        place: call.standsElsewhere ? toldPlaceOf({ standsElsewhere: true, place: call.place, stationCode: call.station.code, basket: call.bundle ? basketNameOfCode(call.bundle.code) : null, team: null }, localeOf(call.station.companyId)).label : view.station.name,
        status: call.status as (typeof OPEN_CALL_STATUSES)[number],
        sentAt: toUtcIso(call.sentAt),
        by: nameAt(call.siteId, call.workerId),
        designer: askTo(call.type.code, call.askTo) === 'DESIGNER',
      }
    }

    interface Piece {
      readonly key: string
      readonly order: OrderNow | null
      readonly facts: readonly BasketFact[]
      readonly work: readonly WorkNow[]
    }
    const pieceOf = (key: string, order: OrderNow | null, own: readonly BasketFact[], works: readonly WorkNow[]): { readonly place: NowPlace; readonly row: ReturnType<typeof rowOf> } => {
      const piece: Piece = { key, order, facts: [...own].sort((a, b) => placeOf(a) - placeOf(b)), work: works }
      const row = rowOf(piece)
      return { place: { key: row.number ?? key, read: row, late: row.late, calledAt: row.calls[0]?.sentAt ?? null, due: row.due }, row }
    }
    const placeOf = (fact: BasketFact): number => (fact.ready ? Number.MAX_SAFE_INTEGER : (seq.get(fact.department?.id ?? '') ?? Number.MAX_SAFE_INTEGER - 1))

    /** The sites where this reader may see who has a basket, and so give one to a person. */
    const namesHere = new Set(sites.filter((site) => hands.naming.has(site.id) && gates.at(site.id).open && can(actor, PRODUCTION_DISPATCH_VIEW, { companyId: site.companyId, siteId: site.id })).map((site) => site.id))
    // What waits for the yes to its own first piece is said by that piece.
    const left = await leftWithoutWork(db, orders.filter((order) => order.prints.length > 0 && PRINT_START_ORDER_STATUSES.includes(order.status)).map((order) => ({ id: order.id, lines: notSpokenFor(order.lines, firsts.get(order.id) ?? []) })))

    const rowOf = ({ key, order, facts: own, work: works }: Piece) => {
      const workIds = new Set(works.map((row) => row.id))
      const about = calls.filter((call) => keyOfCall(call) === key)
      const open = own.filter((fact) => !fact.ready)
      const told = warnings.filter((warning) => workIds.has(warning.workOrderId))
      // The floor's word counts while its basket (or something of its work order) is not finished.
      const says = told.filter((warning) => warning.state === 'OPEN' && (own.length === 0 || open.some((fact) => fact.workOrderId === warning.workOrderId && (warning.bundleId === null || warning.bundleId === fact.bundleId))))
      const answered = told.find((warning) => warning.state !== 'OPEN') ?? null
      const late = order ? lates(order.id) : worstLate(own.map((fact) => fact.lateBy))
      const siteId = own[0]?.siteId ?? works[0]?.siteId ?? order?.lines.find((line) => line.siteId)?.siteId ?? null
      const read: NowRead = nowRowOf({
        calls: about.map((call) => toUtcIso(call.sentAt)),
        floorDays: mostFloorDays(says.map((warning) => warning.days)),
        late,
        first: order ? (firsts.get(order.id)?.[0]?.step ?? null) : null,
        // Work that somebody released by hand, with no print and no basket yet: the order waits for its print, as its own page says.
        started: order === null || order.prints.length > 0 || own.length > 0 || order.status !== 'CONFIRMED',
        leftToStart: left.get(order?.id ?? '')?.open ?? 0,
        noTeam: order !== null && order.orderTeams.length === 0 && teams.some((team) => siteId === null || team.siteId === siteId),
        givesToPeople: siteId !== null && hands.naming.has(siteId),
        officeGives: siteId !== null && namesHere.has(siteId),
        baskets: own.map(nowBasket),
      })
      const holdRows = standing.filter((hold) => (hold.workOrderId ? workIds.has(hold.workOrderId) : hold.bundleIds.some((bundleId) => own.some((fact) => fact.bundleId === bundleId))))
      const partyId = order?.partyId ?? own[0]?.partyId ?? null
      const party = partyId ? (parties.get(partyId) ?? null) : null
      const picture = order ? pictures.get(order.id) : undefined
      const readsOrder = order !== null && can(actor, ORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId })
      const subject = readsOrder ? order.portalOrderRequests[0]?.subject?.trim() || order.customerRef?.trim() || null : null
      const places = new Map<string | null, number>()
      for (const fact of own) places.set(fact.ready ? null : (fact.department?.id ?? null), (places.get(fact.ready ? null : (fact.department?.id ?? null)) ?? 0) + 1)
      const due = order?.promiseDate ? dayOf(order.promiseDate) : (own.flatMap((fact) => (fact.promised ? [fact.promised] : [])).sort()[0] ?? null)
      return {
        key,
        kind: order ? ('ORDER' as const) : ('WORK' as const),
        repair: order === null && own.some((fact) => fact.repair),
        orderId: order?.id ?? null,
        number: order?.number ?? own[0]?.workOrderNumber ?? null,
        title: subject ?? own[0]?.label ?? order?.lines[0]?.style.name ?? null,
        customer: party ? { code: party.code, name: party.name } : null,
        picture: picture ? { fileId: picture.fileId, src: picture.src } : null,
        due,
        late,
        ...read,
        filters: [...read.filters],
        // A repair that is done goes to no warehouse: its work order is completed first, so it is work for who reads this page.
        ...(order === null && read.reason === 'READY' && own.some((fact) => fact.repair) ? { act: 'LOOK' as const, group: 'DO' as const, filters: [] } : {}),
        about: [...read.about],
        places: [...places].map(([departmentId, baskets]) => ({ departmentId, baskets })),
        pieces: read.reason === 'TO_START' && order ? order.lines.reduce((sum, line) => sum + line.quantity, 0) : null,
        baskets: own.map(basketView),
        calls: about.map(callRow),
        lates: [...says, ...(says.length === 0 && answered && open.length > 0 ? [answered] : [])].map((warning) => ({ id: warning.id, version: warning.version, days: warning.days, reason: warning.reason, state: warning.state, at: toUtcIso(warning.createdAt), by: nameAt(warning.siteId, warning.workerId) })),
        holds: holdRows.map((hold: HoldNow) => ({ workOrderId: hold.workOrderId, holdId: hold.holdId, version: hold.version, kind: hold.kind, words: hold.words, since: toUtcIso(hold.since) })),
        firsts: order ? (firsts.get(order.id) ?? []).map(({ id, version, step, note, other, ask, lost, label, size }) => ({ id, version, step, note, other, ask, lost, label, size })) : [],
        others: order && order.prints.length === 0 ? notWaiting(order.lines, firsts.get(order.id) ?? []) : 0,
        leftOut: left.get(order?.id ?? '')?.noSize ?? 0,
        toStart: left.get(order?.id ?? '')?.open ?? 0,
        oneFirst: order !== null && order.prints.length === 0 && mayMakeOneFirst(order.lines),
        teams: (order?.orderTeams ?? []).map((row) => ({ id: row.team.id, name: row.team.name })),
        workOrders: works.map((row) => ({ id: row.id, number: row.number, version: row.version, held: row.status === 'ON_HOLD', shared: row.orderIds.length > 1 })),
      }
    }

    /** A call that names no work: a row as every other one, so what a row says next is said here too. */
    const callAlone = (call: (typeof calls)[number]): { readonly place: NowPlace; readonly row: Omit<ReturnType<typeof rowOf>, 'kind'> & { readonly kind: 'CALL' } } => {
      const view = callRow(call)
      const read = { reason: 'CALL' as const, act: 'ANSWER' as const, group: 'DO' as const, filters: ['ASKS' as const], about: [] }
      const row = { key: `call:${call.id}`, kind: 'CALL' as const, repair: false, orderId: null, number: null, title: null, customer: null, picture: null, due: null, late: null, ...read, places: [], pieces: null, baskets: [], calls: [view], lates: [], holds: [], firsts: [], others: 0, leftOut: 0, toStart: 0, oneFirst: false, teams: [], workOrders: [] }
      return { place: { key: row.key, read, late: null, calledAt: view.sentAt, due: null }, row }
    }

    const rows = [
      ...orders.map((order) => pieceOf(`order:${order.id}`, order, facts.filter((fact) => orderOf(fact) === order.id), work.filter((row) => row.orderIds.includes(order.id)))),
      ...work.filter((row) => row.orderIds.length === 0 && known.has(`work:${row.id}`)).map((row) => pieceOf(`work:${row.id}`, null, facts.filter((fact) => orderOf(fact) === null && fact.workOrderId === row.id), [row])),
      ...calls.filter((call) => keyOfCall(call) === `call:${call.id}`).map(callAlone),
    ]
      .sort((a, b) => compareNow(a.place, b.place))
      .map((entry) => entry.row)

    // ---- the departments over the list, and who is there ----
    const counts = nowDepartments(facts.map((fact) => ({ ...nowBasket(fact), givesToPeople: hands.naming.has(fact.siteId) })))
    const paces = await departmentPaces(db, sites, departments, now)
    const inUse = new Set(facts.flatMap((fact) => fact.routeDepartmentIds))
    // The people stand here for who gives work out: another reader of the page is told who has a basket, never what each person has.
    const naming = sites.filter((site) => namesHere.has(site.id))
    const people = naming.length === 0 ? null : await peopleNow(db, naming, facts, hands, now)
    const ready = facts.filter((fact) => fact.ready && !fact.repair)
    return {
      today,
      asOf: toUtcIso(now),
      departments: departments
        .filter((department) => (department.status === 'ACTIVE' && department.floorReady) || inUse.has(department.id))
        .map((department) => {
          const count = counts.get(department.id) ?? { baskets: 0, nobody: 0 }
          return { department: lookOf(department), baskets: count.baskets, nobody: count.nobody, work: workLeftOf(count.baskets, paces.get(department.id)) }
        }),
      ready: { baskets: ready.length, orders: rows.filter((row) => row.reason === 'READY' && !row.repair).length },
      rows,
      people: people?.map((person) => ({ ...person, works: person.works.map((basket) => basket.name), given: person.given.map((basket) => basket.name) })) ?? null,
      teams: teams.flatMap((team) => {
        const face = faces.get(team.id)
        const fact = teamFacts.get(team.id)
        return face && fact ? [{ id: team.id, siteId: team.siteId, name: face.name, leader: face.leader?.name ?? null, baskets: fact.inWork, most: fact.maxBaskets, takesNewOrders: fact.takesNewOrders }] : []
      }),
      holdReasons: { order: [...reasons.order], basket: [...reasons.basket] },
      more: moreOrders || moreBaskets,
    }
  })
}

/** The customers' codes and names (only customers whose work the reader reaches are asked for). */
async function partiesOf(db: Reader, partyIds: readonly string[]): Promise<Map<string, { readonly code: string; readonly name: string }>> {
  const ids = [...new Set(partyIds)]
  if (ids.length === 0) return new Map()
  return new Map((await db.party.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => [party.id, { code: party.code, name: party.tradeName ?? party.legalName }]))
}
