import { STANDING_PRINT } from '../print-start/store'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { BASKET_WORK_ORDER_STATUSES, isSmallPartsType } from '@nexus/factory-domain/production/baskets/at-print'
import { PRODUCTION_TEAMS_ASSIGN } from '@nexus/factory-domain/production/order-teams/permissions'
import { isOverLimit, orderTeamMode, teamMarks, type TeamMark } from '@nexus/factory-domain/production/order-teams/rules'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { sitesToday } from '../../../core/today'
import { dateOf, dayOf } from '../../people/employees/access'
import { faceOnly, teamFaces, type TeamFace } from '../../people/teams/faces'
import { loansOfDay } from '../../people/teams/teams'
import { missingTodayOf } from '../baskets/team-day-read'
import { mayOn, officeContextOf, type OrderScope } from '../../sales/orders/access'
import { teamsBoardFilter } from './board-filter' // N33
import { orderLatesOf } from './late'
import { noTeamYetAt } from './no-team'
import { departmentBarsOf } from './progress'

/**
 * Teams own the work (owb-ss5 step 5.1; build/briefs/owb-ss5.md § Shape; design § 5za; _owb-ss-common L3, walls). Reads only.
 *
 *   GET /production/orders/:orderId/teams     the order's open team rows with each team's face and facts, the mode, the baskets
 *                                             the order makes (planned), whether it was printed, and what the caller may do
 *   GET /production/teams/board?siteId=       one column per open team of the site that takes orders, its load and marks and
 *                                             its open orders; first "No team yet": the confirmed and in-production orders
 *                                             made at the site that no team has (./no-team.ts: a line that names no site too);
 *                                             and per team the customers it was ever
 *                                             given an order of (`workedFor`, codes, the most recent first: "Give to a team…"
 *                                             marks "worked for this customer" and suggests from it — fix list item 3)
 *
 * Who reads: the order's teams, whoever sees the order (orders.view) or gives its work (production.teams.assign) over its company
 * and customer — the designer (orders.view.own only) and the floor do not; the board, workorders.view over the site (the Teams
 * page), and on it only the orders the caller's grants reach (company, site and customer). A team's figure (baskets in work,
 * missing today, late, an order's baskets in its column) is null for a team smaller than its company's smallest group. The customer
 * is its CODE; owb-ss-lm3f: an office reader with orders.view over the customer also reads its name and the order's subject (the
 * Teams page is an office page; the floor never reads the board), and each order's departments DONE / NOW / NEXT (progress.ts).
 */

type Client = FactoryClient | CommandTx

/** An order no team works on any more (it left, or it ended). */
export const ORDER_DONE_STATUSES = ['SHIPPED', 'CLOSED', 'CANCELLED', 'DELIVERED'] as const
/** The most customers a team's `workedFor` names on the board (the most recent first). */
export const WORKED_FOR_MAX = 50

const isDone = (status: string): boolean => (ORDER_DONE_STATUSES as readonly string[]).includes(status)

export interface OrderRow {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
  readonly number: string
  readonly status: string
  readonly promiseDate: Date | null
  /** owb-ss-lm3f: the customer's reference, the subject when the order came without a request's. */
  readonly customerRef?: string | null
}

const ORDER_SELECT = { id: true, companyId: true, partyId: true, number: true, status: true, promiseDate: true, customerRef: true } as const

export const readOrder = async (client: Client, orderId: string): Promise<OrderRow | null> =>
  isUuid(orderId) ? ((await client.salesOrder.findUnique({ where: { id: orderId }, select: ORDER_SELECT })) as OrderRow | null) : null

/** The caller sees the order's teams: orders.view or production.teams.assign over its company and customer. */
export const seesOrderTeams = (context: OfficeContext, scope: OrderScope): boolean => mayOn(context, ORDERS_VIEW, scope) || mayOn(context, PRODUCTION_TEAMS_ASSIGN, scope)

/** A work order on a chain: live (as chains/chains.ts LIVE_WORK) and placed on a line by the allocation board. */
const ON_A_CHAIN: readonly string[] = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD']

/**
 * The baskets of these orders: per order its ACTIVE baskets in work (work order released or in progress) and how many it makes.
 * owr-s3-fin2 (finish audit row 15; prototype teams.js:61 "on a chain"): `onChain` — a live work order of the order runs on a line.
 */
export async function basketsOfOrders(client: Client, orderIds: readonly string[]): Promise<Map<string, { readonly inWork: readonly { readonly id: string; readonly siteId: string }[]; readonly planned: number; readonly onChain: boolean }>> {
  const result = new Map<string, { inWork: { id: string; siteId: string }[]; planned: number; onChain: boolean }>()
  if (orderIds.length === 0) return result
  // A fee line (tooling, set-up, freight) makes nothing: only the lines that make garments count.
  const lines = await client.salesOrderLine.findMany({ where: { takenOut: false, orderId: { in: [...orderIds] }, kind: { not: 'FEE' } }, select: { id: true, orderId: true, quantity: true } })
  const sizes = lines.length === 0 ? [] : await client.workOrderSize.findMany({ where: { salesOrderLineId: { in: lines.map((line) => line.id) }, workOrder: { is: { kind: { not: 'REPAIR' } } } }, select: { workOrderId: true, salesOrderLineId: true, quantity: true } })
  const workOrderIds = [...new Set(sizes.map((size) => size.workOrderId))]
  const workOrders = workOrderIds.length === 0 ? [] : await client.workOrder.findMany({ where: { id: { in: workOrderIds } }, select: { id: true, status: true, styleId: true, lineId: true } })
  const styleIds = [...new Set(workOrders.map((order) => order.styleId))]
  const smallPartsOf = new Map(styleIds.length === 0 ? [] : (await client.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, productType: true, productTypeProfile: { select: { smallParts: true } } } })).map((style) => [style.id, isSmallPartsType(style.productType as string, style.productTypeProfile?.smallParts)]))
  const live = workOrders.filter((order) => order.status !== 'CANCELLED')
  const bundles = live.length === 0 ? [] : await client.bundle.findMany({ where: { workOrderId: { in: live.map((order) => order.id) }, status: 'ACTIVE' }, select: { id: true, workOrderId: true, siteId: true } })
  const workOrderOf = new Map(workOrders.map((order) => [order.id, order]))
  const lineOrder = new Map(lines.map((line) => [line.id, line.orderId]))
  for (const orderId of orderIds) {
    const ownSizes = sizes.filter((size) => size.salesOrderLineId !== null && lineOrder.get(size.salesOrderLineId) === orderId)
    const ownWorkOrders = new Set(ownSizes.map((size) => size.workOrderId))
    const ownBundles = bundles.filter((bundle) => ownWorkOrders.has(bundle.workOrderId))
    const inWork = ownBundles.filter((bundle) => (BASKET_WORK_ORDER_STATUSES as readonly string[]).includes(workOrderOf.get(bundle.workOrderId)?.status ?? ''))
    // Made already: its baskets; else one basket a garment (a small-parts cell: one basket); else, before any work order, its pieces.
    const fromCells = ownSizes
      .filter((size) => workOrderOf.get(size.workOrderId)?.status !== 'CANCELLED')
      .reduce((sum, size) => sum + (smallPartsOf.get(workOrderOf.get(size.workOrderId)?.styleId ?? '') === true ? 1 : size.quantity), 0)
    const fromLines = lines.filter((line) => line.orderId === orderId).reduce((sum, line) => sum + Number(line.quantity), 0)
    const onChain = [...ownWorkOrders].some((id) => { const order = workOrderOf.get(id); return order !== undefined && order.lineId !== null && ON_A_CHAIN.includes(order.status) })
    result.set(orderId, { inWork: inWork.map((bundle) => ({ id: bundle.id, siteId: bundle.siteId })), planned: ownBundles.length > 0 ? ownBundles.length : fromCells > 0 ? fromCells : fromLines, onChain })
  }
  return result
}

/** What the board and an order's rows say of a team; every figure null for a team smaller than its company's smallest group. */
export interface TeamFacts {
  readonly inWork: number | null
  readonly maxBaskets: number | null
  readonly takesNewOrders: boolean
  readonly missingToday: number | null
  readonly late: number | null
  readonly overLimit: boolean
  readonly marks: TeamMark[]
}

/** The day now at each of these sites, on the site's own clock: a team works where it stands. */
async function todayAtSites(client: Client, siteIds: readonly string[], now: Date): Promise<(siteId: string) => BusinessDate> {
  const zoneOf = new Map((await client.site.findMany({ where: { id: { in: [...new Set(siteIds)] } }, select: { id: true, timezone: true } })).map((site) => [site.id, site.timezone]))
  return (siteId) => businessDate(now, zoneOf.get(siteId))
}

/** The facts of these teams (their open order rows, their people today), each on the day of its own site. */
export async function teamFactsOf(client: Client, faces: ReadonlyMap<string, TeamFace & { readonly siteId: string }>, now: Date): Promise<Map<string, TeamFacts>> {
  const todayAt = await todayAtSites(client, [...faces.values()].map((face) => face.siteId), now)
  const byDay = new Map<BusinessDate, Map<string, TeamFace & { readonly siteId: string }>>()
  for (const [id, face] of faces) {
    const day = todayAt(face.siteId)
    byDay.set(day, (byDay.get(day) ?? new Map()).set(id, face))
  }
  const result = new Map<string, TeamFacts>()
  for (const [day, ofDay] of byDay) for (const [id, facts] of await teamFactsOn(client, ofDay, day, now)) result.set(id, facts)
  return result
}

async function teamFactsOn(client: Client, faces: ReadonlyMap<string, TeamFace & { readonly siteId: string }>, today: BusinessDate, now: Date): Promise<Map<string, TeamFacts>> {
  const ids = [...faces.keys()]
  const result = new Map<string, TeamFacts>()
  if (ids.length === 0) return result
  const teams = await client.team.findMany({ where: { id: { in: ids } }, select: { id: true, maxBaskets: true, takesNewOrders: true } })
  const rows = await client.orderTeam.findMany({ where: { teamId: { in: ids }, endedAt: null }, select: { teamId: true, salesOrderId: true, bundleIds: true } })
  const orders = new Map(rows.length === 0 ? [] : (await client.salesOrder.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.salesOrderId))] } }, select: { id: true, status: true, promiseDate: true } })).map((order) => [order.id, order]))
  const openRows = rows.filter((row) => { const order = orders.get(row.salesOrderId); return order !== undefined && !isDone(order.status) })
  const baskets = await basketsOfOrders(client, [...new Set(openRows.map((row) => row.salesOrderId))])
  const lateBy = await orderLatesOf(client, [...orders.values()], today)
  const members = await client.teamMember.findMany({ where: { teamId: { in: ids }, until: null }, select: { teamId: true, employeeId: true } })
  const memberIds = [...new Set(members.map((member) => member.employeeId))]
  const absent = new Set(memberIds.length === 0 ? [] : (await client.absenceEntry.findMany({ where: { employeeId: { in: memberIds }, date: dateOf(today) }, select: { employeeId: true } })).map((row) => row.employeeId))
  const loans = memberIds.length === 0 ? [] : await loansOfDay(client, await sitesToday(client, now), today, { employeeId: { in: memberIds } })
  // owb-ss-lm3g (S5 ask, owb-fl-lm4): the number the team leader set for today (the Team card's People missing today − / +) wins over the
  // count from absences and loans; a team below the minimum group still shows no figure.
  const setByLeader = await missingTodayOf(client, ids, today)
  for (const team of teams) {
    const face = faces.get(team.id)!
    const shown = face.people !== null
    const own = openRows.filter((row) => row.teamId === team.id)
    const inWork = own.reduce((sum, row) => {
      const active = baskets.get(row.salesOrderId)?.inWork ?? []
      if (row.bundleIds.length > 0) return sum + active.filter((bundle) => row.bundleIds.includes(bundle.id)).length
      return sum + active.filter((bundle) => bundle.siteId === face.siteId).length
    }, 0)
    const people = members.filter((member) => member.teamId === team.id).map((member) => member.employeeId)
    const missing = people.filter((employeeId) => absent.has(employeeId) || loans.some((loan) => loan.employeeId === employeeId && loan.toTeamId !== team.id)).length
    const late = own.filter((row) => lateBy(row.salesOrderId, row.bundleIds) !== null).length
    const facts = { inWork: shown ? inWork : null, maxBaskets: team.maxBaskets, takesNewOrders: team.takesNewOrders, missingToday: shown ? (setByLeader.get(team.id) ?? missing) : null, late: shown ? late : null }
    result.set(team.id, { ...facts, overLimit: isOverLimit(facts), marks: teamMarks(facts) })
  }
  return result
}

/** The order's teams version: 1 + its rows ever written + its rows ended (every PUT that changes something moves it). */
export async function orderTeamsVersion(client: Client, orderId: string): Promise<number> {
  const [rows, ended] = await Promise.all([client.orderTeam.count({ where: { salesOrderId: orderId } }), client.orderTeam.count({ where: { salesOrderId: orderId, endedAt: { not: null } } })])
  return 1 + rows + ended
}

/** The answer of GET (and of PUT) for one order the caller sees. */
export async function orderTeamsAnswer(client: Client, context: OfficeContext, order: OrderRow, now: Date) {
  const rows = await client.orderTeam.findMany({ where: { salesOrderId: order.id, endedAt: null }, orderBy: [{ inCharge: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { teamId: true, inCharge: true, basketShare: true, givenBy: true } })
  const faces = await teamFaces(client, rows.map((row) => row.teamId))
  const facts = await teamFactsOf(client, faces, now)
  const history = rows.length === 0 ? [] : await client.orderTeam.findMany({ where: { teamId: { in: rows.map((row) => row.teamId) }, partyId: order.partyId, salesOrderId: { not: order.id } }, select: { teamId: true } })
  const printed = (await client.orderPrint.findFirst({ where: { salesOrderId: order.id, ...STANDING_PRINT }, select: { id: true } })) !== null
  const planned = (await basketsOfOrders(client, [order.id])).get(order.id)?.planned ?? 0
  const scope = { companyId: order.companyId, partyId: order.partyId }
  return {
    orderId: order.id,
    version: await orderTeamsVersion(client, order.id),
    printed,
    restricted: (await client.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { floorRestricted: true } })).floorRestricted,
    mode: orderTeamMode(rows),
    plannedBaskets: planned,
    rows: rows.flatMap((row) => {
      const face = faces.get(row.teamId)
      const fact = facts.get(row.teamId)
      if (!face || !fact) return []
      return [
        {
          team: faceOnly(face),
          inCharge: row.inCharge,
          basketShare: row.basketShare,
          givenBy: row.givenBy as 'USER' | 'RULE',
          facts: { inWork: fact.inWork, maxBaskets: fact.maxBaskets, workedForCustomer: history.some((past) => past.teamId === row.teamId), takesNewOrders: fact.takesNewOrders, overLimit: fact.overLimit, missingToday: fact.missingToday, late: fact.late },
        },
      ]
    }),
    may: { give: mayOn(context, PRODUCTION_TEAMS_ASSIGN, scope), ask: mayOn(context, ORDERS_VIEW, scope) },
  }
}

/** GET /production/orders/:orderId/teams. */
export async function orderTeams(caller: CommandCaller, orderId: string, now: Date = new Date()) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const order = await readOrder(client, orderId)
    if (!order || !seesOrderTeams(context, order)) throw new NotFoundError('Sales order not found.')
    return orderTeamsAnswer(client, context, order, now)
  })
}

/** GET /production/teams/board?siteId=&f=. N33: `f` narrows the orders of the columns (./board-filter.ts); the teams, their load and the counts stay whole. */
export async function teamsBoard(caller: CommandCaller, siteId: string, now: Date = new Date(), f?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  // The day at the plant: what was promised for yesterday there is late there.
  const zone = (await caller.withClient((client) => client.site.findUnique({ where: { id: siteId }, select: { timezone: true } })))?.timezone
  const today = businessDate(now, zone)
  const bar = teamsBoardFilter(actor, f, today) // N33
  return caller.withClient(async (client) => {
    const site = await client.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true, kind: true, status: true } })
    if (!site || !can(actor, WORKORDERS_VIEW, { companyId: site.companyId, siteId: site.id })) throw new NotFoundError('Site not found.')
    const teams = await client.team.findMany({ where: { siteId, status: 'ACTIVE', takesOrders: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, takesNewOrders: true } })
    const faces = await teamFaces(client, teams.map((team) => team.id))
    const facts = await teamFactsOf(client, faces, now)
    const rows = teams.length === 0 ? [] : await client.orderTeam.findMany({ where: { teamId: { in: teams.map((team) => team.id) }, endedAt: null }, select: { teamId: true, salesOrderId: true, inCharge: true, basketShare: true, bundleIds: true } })
    const noTeamYet = noTeamYetAt(site)
    const readWaiting = (where: Prisma.SalesOrderWhereInput) => client.salesOrder.findMany({ where, orderBy: [{ promiseDate: 'asc' }, { number: 'asc' }], take: 500, select: ORDER_SELECT })
    const waitingAll = await readWaiting(noTeamYet)
    // N33: the bar narrows the read itself, so the list's limit counts the orders that match.
    const waiting = bar ? await readWaiting({ AND: [noTeamYet, bar.where] }) : waitingAll
    const ordersOfTeams = rows.length === 0 ? [] : await client.salesOrder.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.salesOrderId))] } }, select: ORDER_SELECT })
    // Only the orders the caller's grants reach (its company, the site, its customers): a customer-limited role sees its own.
    const reach = (order: OrderRow): boolean => can(actor, WORKORDERS_VIEW, { companyId: order.companyId, siteId, partyId: order.partyId })
    const shown = new Map([...waitingAll, ...waiting, ...ordersOfTeams].filter((order) => !isDone(order.status) && reach(order as OrderRow)).map((order) => [order.id, order as OrderRow]))
    // Worked for: every order a team was ever given (open or ended rows), one line a customer with its last time; only the customers
    // the caller's grants reach at this site, by code.
    const worked = teams.length === 0 ? [] : (await client.orderTeam.groupBy({ by: ['teamId', 'partyId'], where: { teamId: { in: teams.map((team) => team.id) } }, _max: { createdAt: true } })).filter((row) => can(actor, WORKORDERS_VIEW, { companyId: site.companyId, siteId, partyId: row.partyId }))
    const parties = await client.party.findMany({ where: { id: { in: [...new Set([...[...shown.values()].map((order) => order.partyId), ...worked.map((row) => row.partyId)])] } }, select: { id: true, code: true, legalName: true } })
    const codes = new Map(parties.map((party) => [party.id, party.code]))
    // owb-ss-lm3f (S3 lead's decision: the Teams page is an OFFICE page): an office reader who holds orders.view over the customer reads
    // the order's subject and the customer's name, as the prototype's card; every other reader keeps the CODE alone. The floor never reads
    // this board (manifest: office only).
    const legalNames = new Map(parties.map((party) => [party.id, party.legalName]))
    const readsOrders = (order: OrderRow): boolean => can(actor, ORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId })
    const named = [...shown.values()].filter(readsOrders).map((order) => order.id)
    const subjects = new Map<string, string>()
    if (named.length > 0)
      for (const request of await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: named }, subject: { not: null } }, orderBy: [{ createdAt: 'asc' }], select: { salesOrderId: true, subject: true } }))
        if (request.salesOrderId && request.subject && !subjects.has(request.salesOrderId)) subjects.set(request.salesOrderId, request.subject)
    const bars = await departmentBarsOf(client, [...shown.values()].map((order) => ({ id: order.id, companyId: order.companyId })), now)
    // N33: the orders the bar keeps (all without one).
    const kept = bar ? await bar.keptOf(client, [...shown.keys()], bars) : null
    const isKept = (orderId: string): boolean => shown.has(orderId) && (kept === null || kept.has(orderId))
    const workedFor = (teamId: string) =>
      worked
        .filter((row) => row.teamId === teamId && (codes.get(row.partyId) ?? '') !== '' && row._max.createdAt !== null)
        .sort((a, b) => b._max.createdAt!.getTime() - a._max.createdAt!.getTime())
        .slice(0, WORKED_FOR_MAX)
        .map((row) => ({ customerCode: codes.get(row.partyId)!, last: row._max.createdAt!.toISOString() }))
    const baskets = await basketsOfOrders(client, [...shown.keys()])
    const lateOf = await orderLatesOf(client, [...shown.values()], today)
    // owb-ss-lm3c (look match; prototype teamsPage card: "not started" and "split · 3 baskets"): past Confirmed or not, and the share
    // of the column's team when the teams split the order's baskets.
    const orderLine = (order: OrderRow, inCharge: boolean, teamShown: boolean, share: number | null = null, bundleIds: readonly string[] = []) => ({
      orderId: order.id,
      number: order.number,
      customerCode: codes.get(order.partyId) ?? '',
      customer: { code: codes.get(order.partyId) ?? '', name: readsOrders(order) ? (legalNames.get(order.partyId) ?? null) : null },
      subject: readsOrders(order) ? (subjects.get(order.id) ?? order.customerRef ?? null) : null,
      departments: bars.get(order.id) ?? [],
      baskets: teamShown ? (baskets.get(order.id)?.planned ?? 0) : null,
      inCharge,
      due: order.promiseDate ? dayOf(order.promiseDate) : null,
      late: lateOf(order.id, bundleIds) !== null,
      lateBy: lateOf(order.id, bundleIds),
      started: order.status !== 'CONFIRMED',
      share: teamShown ? share : null,
      onChain: baskets.get(order.id)?.onChain ?? false,
    })
    const noTeam = {
      team: null,
      load: { inWork: null, maxBaskets: null },
      marks: [] as TeamMark[],
      orders: waiting.filter((order) => isKept(order.id)).map((order) => orderLine(order as OrderRow, false, true)),
    }
    const columns = teams.flatMap((team) => {
      const face = faces.get(team.id)
      const fact = facts.get(team.id)
      if (!face || !fact) return []
      const teamShown = face.people !== null
      return [
        {
          team: faceOnly(face),
          load: { inWork: fact.inWork, maxBaskets: fact.maxBaskets },
          marks: fact.marks,
          orders: rows.filter((row) => row.teamId === team.id && isKept(row.salesOrderId)).map((row) => orderLine(shown.get(row.salesOrderId)!, row.inCharge, teamShown, row.basketShare, row.bundleIds)),
        },
      ]
    })
    return {
      counts: { withTeam: new Set(rows.flatMap((row) => (shown.has(row.salesOrderId) ? [row.salesOrderId] : []))).size, noTeam: waitingAll.filter((order) => shown.has(order.id)).length },
      columns: [noTeam, ...columns],
      teams: teams.flatMap((team) => { const face = faces.get(team.id); return face ? [{ ...faceOnly(face), takesNewOrders: team.takesNewOrders, workedFor: workedFor(team.id) }] : [] }),
    }
  })
}
