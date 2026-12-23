import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { brandBoardOf, type BoardLane } from '@nexus/factory-domain/production-brand/board'
import { shares } from '@nexus/factory-domain/production-brand/levels'
import { STAGE_WORDS } from '@nexus/factory-domain/production-brand/words'
import { hasLeft, readShipments, shippedPieces } from '../../sales/portal-orders/store'
import { customerPieces } from '../../shipping/packages/pieces'
import { packagesOn } from '../../shipping/packages/rule'
import { asCustomerSees, basketFacts, departmentsOf, type BasketFact, type BoardDepartment } from '../baskets/board-store'
import { wordsOf } from './departments'
import { goodsOf, levelOf, listRows, LIVE, readProduction, type ListQuery, type ProductionRead } from './read'

/**
 * N20 (owner round 2026-12-17, session 6; the Owner: "Production pages for the brand … baskets board"): GET /portal/production/board — My
 * production as a board. The answer is the list's own (./read.ts listRows: the same chips, search, order and rows) and the lanes
 * (factory-domain production-brand/board): from + Progress on the factory's six fixed departments (Pattern … Packing, a lane each, empty
 * ones too), any other department that holds pieces of these orders now, then Ready to ship; at Status the five plain stages.
 *
 * A piece that goes back to be mended stays where it was (../baskets/board-store asCustomerSees): the picture never walks back.
 *
 * The wall: the orders come from the partner's own read; the baskets are read in the tenant's scope for exactly those ids and only of
 * work made for this customer alone (`workOrder.partyId`), checked again row by row. Of a basket the answer takes its pieces, of a
 * department its name, tone and icon: never a basket's code or id, a department's number, a worker, a team, a site, a time or a count of
 * another customer. The six fixed departments are the same for every customer; any other lane exists only with a card in it, so no other
 * department of the factory is named.
 */

/** The fixed departments every customer's board shows: numbers 1 to 6 (Pattern, Cutting, Patchwork & printing, Stitching, Quality, Packing). */
const ALWAYS = [1, 2, 3, 4, 5, 6] as const
export async function productionBoard(app: FastifyInstance, request: FastifyRequest, query: ListQuery, now: Date) {
  const read = await readProduction(app, request, now)
  const { chips, items } = await listRows(read, query, now)
  const ids = items.map((row) => row.id)
  const byBasket = shares(read.settings.level, 'progress')
  const baskets = byBasket ? await ownBaskets(read, ids, now) : { facts: [], departments: [], more: false }
  const shipped = byBasket ? await shippedOf(request, read, ids) : new Map<string, number>()

  const departments = new Map<string, BoardDepartment>(baskets.departments.map((row) => [row.id, row]))
  for (const basket of baskets.facts) if (basket.department) departments.set(basket.department.id, basket.department)
  const always = byBasket ? await fixedOf(read) : []
  for (const department of always) departments.set(department.id, department)
  const board = brandBoardOf({
    level: read.settings.level,
    always: always.map((department) => department.id),
    orders: items.map((row) => ({ id: row.id, stage: row.stage?.code ?? null, pieces: row.pieces, shipped: shipped.get(row.id) ?? 0 })),
    baskets: baskets.facts.filter((basket) => basket.garments > 0).map((basket) => ({ orderId: basket.salesOrderId!, ready: basket.ready, departmentId: basket.department?.id ?? null, route: basket.routeDepartmentIds, pieces: basket.garments })),
  })
  return { asOf: toUtcIso(now), ...levelOf(read), chip: query.chip, chips, count: items.length, items, lanes: board.lanes.map((lane) => laneOf(lane, departments)), unplaced: [...board.unplaced], sendable: await sendableOf(read, ids), more: baskets.more, live: LIVE }
}

/** How many pieces of each order can go into a new package now: the number the page "Send a package" offers (shipping/packages/pieces.ts). */
async function sendableOf(read: ProductionRead, orderIds: readonly string[]): Promise<{ orderId: string; pieces: number }[]> {
  if (orderIds.length === 0) return []
  const companyId = read.reader.session.company.id
  return read.reader.inTenant(async (client) => {
    if (!(await packagesOn(client, companyId))) return []
    const free = new Map<string, number>()
    for (const row of (await customerPieces(client, { companyId, partyId: read.partyId })).rows) if (row.ready > 0 && orderIds.includes(row.orderId)) free.set(row.orderId, (free.get(row.orderId) ?? 0) + row.ready)
    return [...free].map(([orderId, pieces]) => ({ orderId, pieces }))
  })
}

/** A lane as the customer reads it: the department's words, tone and icon (never its number or id), or the plain stage's words. */
function laneOf(lane: BoardLane, departments: ReadonlyMap<string, BoardDepartment>) {
  const department = lane.departmentId === null ? undefined : departments.get(lane.departmentId)
  const look = department ? wordsOf(department) : null
  return {
    key: lane.key,
    stage: lane.stage === null ? null : { code: lane.stage, words: STAGE_WORDS[lane.stage] },
    department: look ? { name: look.name, shortName: look.shortName, tone: look.tone, icon: look.icon } : null,
    cards: lane.cards.map((card) => ({ orderId: card.orderId, pieces: card.pieces })),
  }
}

/** The six fixed departments of the portal's company (or of the whole factory), open ones only, in their numbers' order. */
async function fixedOf(read: ProductionRead): Promise<BoardDepartment[]> {
  const rows = await read.reader.inTenant((client) => departmentsOf(client, [read.reader.session.company.id]))
  return ALWAYS.flatMap((number) => rows.find((row) => row.number === number && row.status === 'ACTIVE') ?? [])
}

type OwnBaskets = { readonly facts: readonly BasketFact[]; readonly departments: readonly BoardDepartment[]; readonly more: boolean }

/** The baskets of these own orders: live work, and finished work at Ready to ship. Too many for one read: the orders in two halves. */
async function ownBaskets(read: ProductionRead, orderIds: readonly string[], now: Date): Promise<OwnBaskets> {
  const of = async (client: FactoryClient, ids: readonly string[]): Promise<OwnBaskets> => {
    if (ids.length === 0) return { facts: [], departments: [], more: false }
    const found = await basketFacts(client, { workOrder: { partyId: read.partyId, kind: { not: 'REPAIR' } }, workOrderSize: { salesOrderLine: { orderId: { in: [...ids] }, takenOut: false } } }, now, {}, true)
    if (!found.more || ids.length === 1) return { ...found, facts: found.facts.filter((basket) => basket.partyId === read.partyId && basket.salesOrderId !== null && ids.includes(basket.salesOrderId)).map((basket) => asCustomerSees(basket, found.departments)) }
    const half = Math.ceil(ids.length / 2)
    const first = await of(client, ids.slice(0, half))
    const rest = await of(client, ids.slice(half))
    return { facts: [...first.facts, ...rest.facts], departments: [...first.departments, ...rest.departments], more: first.more || rest.more }
  }
  return read.reader.inTenant((client) => of(client, orderIds))
}

/** The pieces of each order that left already (partly shipped orders only), in the partner's own scope. */
async function shippedOf(request: FastifyRequest, read: ProductionRead, orderIds: readonly string[]): Promise<Map<string, number>> {
  const partly = read.orders.filter((order) => order.status === 'PARTLY_SHIPPED' && orderIds.includes(order.id)).map((order) => order.id)
  const out = new Map<string, number>()
  if (partly.length === 0) return out
  const orderOf = new Map(goodsOf(read.lines).map((line) => [line.id, line.orderId]))
  const rows = await request.withClient(async (client) => {
    const left = (await readShipments(client, partly)).filter((row) => hasLeft(row.status)).map((row) => row.id)
    return shippedPieces(client, left, partly)
  })
  for (const row of rows) {
    const orderId = orderOf.get(row.lineId)
    if (orderId) out.set(orderId, (out.get(orderId) ?? 0) + row.quantity)
  }
  return out
}
