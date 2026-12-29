import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PLANNING_VIEW } from '@nexus/factory-domain/planning/permissions'
import { PLANNING_MILESTONES_MANAGE, PLANNING_MILESTONES_OVERRIDE } from '@nexus/factory-domain/planning/milestones/permissions'
import {
  editRefusal,
  gateStateOf,
  GATE_LIMITS,
  HELD_WORK_ORDER_KINDS,
  isSampleGate,
  lateDays,
  leatherStateOf,
  milestoneOrder,
  milestoneStateOf,
  OPEN_ORDER_STATUSES,
  orderClosedRefusal,
  handPassRefusal,
  productionStartOf,
  removeRefusal,
  startBeforeRefusal,
  tileCounts,
  tileOf,
  workOrdersByKind,
  type GateFacts,
  type GateKind,
  type LeatherState,
  type MilestoneKind,
  type WaitingTile,
} from '@nexus/factory-domain/planning/milestones/rules'
import type { MilestoneFacts } from '@nexus/factory-domain/views/filters/lists/planning'
import type { GateView, MilestoneView, OrderView } from './contract'
import { action, GATE_COLUMNS, lacking, namesOf, ORDER_COLUMNS, SYSTEM_PASSER, type GateRow, type OrderRow, type Reader } from './store'
// B-PR-38: a gate waiting for a customer's own round says why "Mark done" is held.
import { portalOnParties } from '../../sales/sample-decisions/owner'
// B-OP-043 (order page N6, lines-derived): the orders a shipment carries.
import { orderIdsOfShipments, shipmentsOfOrdersWhere } from '../../shipping/shipments/orders-of'
import { dayToSay, groupToday, zoneToSay } from '../../../core/today'
import { companyZone } from '../../../core/zones'

/**
 * Time & action's read model (B-W2b-263; design planning.milestones sec:gates, sec:calendar): the open sales orders the caller
 * plans for (planning.view over the order's company and customer), each with its gates and its milestones, and the tiles of
 * "Waiting on a gate". What the factory already records makes the milestones (templates stay Later):
 *
 *   gate    target = the gate's date; actual = the day it passed (the site's day); started before = the override
 *   start   target = the earliest bar of the order's production work orders (SIZE_GRID, MADE_TO_MEASURE) on the site's
 *           WORKING plan; actual = the first of them that started (WorkOrder.startedAt). B-W2b-284 (F22's follow-up): each work
 *           order's facts carry its kind and its own earliest bar, so a sample or a repair work order never moves the start
 *           (productionStartOf); the order view counts its work orders per kind
 *   ship    target = the promise date; actual = the first shipment that left (Shipment.shippedAt)
 *
 * A LEATHER_APPROVED gate says where the order's leather stands: the lots reserved (ACTIVE or ISSUED) for its work orders or
 * its lines, of a LEATHER item — none (not received), some not RELEASED (not passed), all RELEASED (passed: the gate passes by
 * the `lot.released` handler). B-W2b-GB29 (G221): and the leather lots BOUGHT for it and received, reserved or not
 * (`boughtLeatherLotsOf`). Days are the business zone's (Europe/Rome).
 */

/**
 * B-W2b-GB29 (G221, B-W2b-263's gap "leather bought for an order but not reserved to it is not seen by the leather gate"): the
 * leather lots received for an order without a reservation: an order-specific buy of a LEATHER item (B-W2b-306: a requirement
 * planned for one order line alone, `orderSpecific` with `reservedForLineId`) ordered on a purchase line (decision ORDERED),
 * whose receipts made lots. Per lot, the orders it was bought for. Two reads.
 */
export async function boughtLeatherLotsOf(db: Reader, where: { readonly orderIds?: readonly string[]; readonly lotId?: string }): Promise<{ lotId: string; qualityStatus: string; orderIds: string[] }[]> {
  if (where.orderIds !== undefined && where.orderIds.length === 0) return []
  let lineIds: string[] | undefined
  if (where.lotId !== undefined) {
    const lot = await db.lot.findUnique({ where: { id: where.lotId }, select: { receiptLine: { select: { purchaseOrderLineId: true } } } })
    const line = lot?.receiptLine?.purchaseOrderLineId
    if (!line) return []
    lineIds = [line]
  }
  const bought = await db.materialRequirement.findMany({
    where: {
      orderSpecific: true,
      decision: 'ORDERED',
      item: { kind: 'LEATHER' },
      reservedForLineId: { not: null },
      ...(lineIds ? { purchaseOrderLineId: { in: lineIds } } : { purchaseOrderLineId: { not: null } }),
      ...(where.orderIds ? { reservedForLine: { orderId: { in: [...where.orderIds] } } } : {}),
    },
    select: { purchaseOrderLineId: true, reservedForLine: { select: { orderId: true } } },
  })
  const ordersOfLine = new Map<string, Set<string>>()
  for (const row of bought) {
    if (!row.purchaseOrderLineId || !row.reservedForLine) continue
    ordersOfLine.set(row.purchaseOrderLineId, (ordersOfLine.get(row.purchaseOrderLineId) ?? new Set()).add(row.reservedForLine.orderId))
  }
  if (ordersOfLine.size === 0) return []
  const lots = await db.lot.findMany({
    where: { item: { kind: 'LEATHER' }, receiptLine: { purchaseOrderLineId: { in: [...ordersOfLine.keys()] } }, ...(where.lotId ? { id: where.lotId } : {}) },
    select: { id: true, qualityStatus: true, receiptLine: { select: { purchaseOrderLineId: true } } },
  })
  return lots.map((lot) => ({ lotId: lot.id, qualityStatus: lot.qualityStatus, orderIds: [...(ordersOfLine.get(lot.receiptLine?.purchaseOrderLineId ?? '') ?? [])] }))
}

const day = (value: Date | null): BusinessDate | null => (value ? value.toISOString().slice(0, 10) : null)
const at = (value: Date | null): string | null => (value ? toUtcIso(value) : null)
const DONE_WORK_ORDERS = ['COMPLETED', 'CLOSED', 'CANCELLED']

export interface WorldFilter {
  readonly companyId?: string | undefined
  readonly orderIds?: readonly string[] | undefined
  readonly q?: string | undefined
  /** N33: what the page's filter bar asks of the order itself. */
  readonly where?: Prisma.SalesOrderWhereInput | undefined
  /** N33: what it asks of a milestone: an order without one that passes is left out; the others stay whole. */
  readonly passes?: ((row: MilestoneFacts) => boolean) | undefined
  /** N33: a tile pressed: the orders that wait on a gate of it. */
  readonly tile?: WaitingTile | undefined
}

/** N33: the open orders worked out before the bar, the tiles and the cut at GATE_LIMITS.orders; never more than this. */
const ORDERS_READ = 3_000

/** The open orders whose gates and milestones a person plans for (N33: the filter bar's choices come from these). */
export const openOrderWall = (actor: Actor): Prisma.SalesOrderWhereInput => ({
  AND: [scopeWhere(actor, PLANNING_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput, { status: { in: [...OPEN_ORDER_STATUSES] } }],
})

interface OrderFacts {
  /** B-W2b-284: each with its kind and its own earliest bar on the working plan (the START milestone reads production ones only). */
  readonly workOrders: { id: string; kind: string; status: string; startedAt: Date | null; firstBar: Date | null }[]
  readonly shippedAt: Date | null
  readonly leather: LeatherState
}

/** Per order: its work orders, the earliest bar on the working plan, the first shipment, the leather reserved for it. */
async function orderFactsOf(db: Reader, orderIds: readonly string[]): Promise<Map<string, OrderFacts>> {
  const empty = (): OrderFacts => ({ workOrders: [], shippedAt: null, leather: 'NOT_RECEIVED' })
  const facts = new Map<string, { workOrders: OrderFacts['workOrders']; shippedAt: Date | null; lots: Map<string, string> }>(
    orderIds.map((id) => [id, { workOrders: [], shippedAt: null, lots: new Map() }]),
  )
  if (orderIds.length === 0) return new Map()
  const ids = [...orderIds]
  const workOrders = await db.workOrder.findMany({
    where: { sizes: { some: { salesOrderLine: { orderId: { in: ids } } } } },
    select: { id: true, kind: true, status: true, startedAt: true, sizes: { select: { salesOrderLine: { select: { orderId: true } } } } },
  })
  const ordersOfWorkOrder = new Map<string, Set<string>>()
  for (const workOrder of workOrders) {
    // B-W2b-275: a SAMPLE cell may name no order line.
    const of = new Set(workOrder.sizes.flatMap((size) => (size.salesOrderLine ? [size.salesOrderLine.orderId] : [])).filter((id) => facts.has(id)))
    ordersOfWorkOrder.set(workOrder.id, of)
  }
  const workOrderIds = workOrders.map((row) => row.id)
  const [slots, shipments, reservations] = await Promise.all([
    workOrderIds.length ? db.scheduleSlot.findMany({ where: { planKind: 'WORKING', workOrderId: { in: workOrderIds } }, select: { workOrderId: true, startAt: true } }) : Promise.resolve([]),
    // B-OP-043 (order page N6): the shipments that left made for these orders or carrying their garments.
    db.shipment.findMany({ where: { ...shipmentsOfOrdersWhere(ids), shippedAt: { not: null } }, select: { id: true, salesOrderId: true, shippedAt: true } }),
    db.reservation.findMany({
      where: {
        status: { in: ['ACTIVE', 'ISSUED'] },
        lotId: { not: null },
        item: { kind: 'LEATHER' },
        OR: [...(workOrderIds.length ? [{ workOrderId: { in: workOrderIds } }] : []), { salesOrderLine: { orderId: { in: ids } } }],
      },
      select: { workOrderId: true, salesOrderLine: { select: { orderId: true } }, lot: { select: { id: true, qualityStatus: true } } },
    }),
  ])
  // B-W2b-284: each work order's own earliest bar, kept with its kind.
  const firstBarOf = new Map<string, Date>()
  for (const slot of slots) {
    const first = firstBarOf.get(slot.workOrderId)
    if (first === undefined || slot.startAt < first) firstBarOf.set(slot.workOrderId, slot.startAt)
  }
  for (const workOrder of workOrders) {
    for (const orderId of ordersOfWorkOrder.get(workOrder.id) ?? []) {
      facts.get(orderId)!.workOrders.push({ id: workOrder.id, kind: workOrder.kind, status: workOrder.status, startedAt: workOrder.startedAt, firstBar: firstBarOf.get(workOrder.id) ?? null })
    }
  }
  // B-OP-043: each order the shipment carries (its lines' orders, the first first) gets its first shipped day.
  const carried = await orderIdsOfShipments(db, shipments)
  for (const shipment of shipments) {
    for (const orderId of carried.get(shipment.id) ?? [shipment.salesOrderId]) {
      const entry = facts.get(orderId)
      if (entry && shipment.shippedAt && (entry.shippedAt === null || shipment.shippedAt < entry.shippedAt)) entry.shippedAt = shipment.shippedAt
    }
  }
  for (const reservation of reservations) {
    if (!reservation.lot) continue
    const orders = new Set<string>([...(reservation.workOrderId ? (ordersOfWorkOrder.get(reservation.workOrderId) ?? []) : []), ...(reservation.salesOrderLine ? [reservation.salesOrderLine.orderId] : [])])
    for (const orderId of orders) facts.get(orderId)?.lots.set(reservation.lot.id, reservation.lot.qualityStatus)
  }
  // B-W2b-GB29 (G221): the leather bought for the order and received counts too, reserved or not.
  for (const lot of await boughtLeatherLotsOf(db, { orderIds: ids })) {
    for (const orderId of lot.orderIds) facts.get(orderId)?.lots.set(lot.lotId, lot.qualityStatus)
  }
  return new Map(
    [...facts].map(([id, entry]) => [
      id,
      { ...empty(), workOrders: entry.workOrders, shippedAt: entry.shippedAt, leather: leatherStateOf([...entry.lots.values()].map((qualityStatus) => ({ qualityStatus }))) },
    ]),
  )
}

const notStarted = (workOrders: OrderFacts['workOrders']) => workOrders.filter((row) => row.startedAt === null && !DONE_WORK_ORDERS.includes(row.status)).length
/** B-W2b-F22: what a waiting gate holds on the board (schedule/gates.ts): production work orders not started, never a sample or a repair. */
const held = (workOrders: OrderFacts['workOrders']) => notStarted(workOrders.filter((row) => (HELD_WORK_ORDER_KINDS as readonly string[]).includes(row.kind)))

export interface WorldContext {
  readonly actor: Actor
  readonly actorId: string
  readonly now: Date
}

/** An order's milestones are said, and late, on the clock of its company. */
export interface OrderClock {
  readonly today: BusinessDate
  readonly zone: string
}

/** One gate as the screens draw it, with what may happen now. */
export function gateViewOf(
  gate: GateRow,
  order: OrderRow,
  // B-PR-38: `customerDecides` — the round is a customer's whose portal is on. B-PR-30a: `cancelled` — it waits for nothing.
  round: { id: string; number: string; kind: string; decision: string | null; customerDecides?: boolean; cancelled?: boolean } | null,
  names: ReadonlyMap<string, string>,
  facts: OrderFacts,
  world: WorldContext,
  /** Its order's company: its day and its clock. */
  { today, zone }: OrderClock,
): GateView {
  const kind = gate.kind as GateKind
  const gateFacts: GateFacts = {
    number: order.number,
    kind,
    orderStatus: order.status,
    passedAt: gate.passedAt,
    overriddenAt: gate.overriddenAt,
    ownerId: gate.ownerId,
    createdById: gate.createdById,
    round: round ? { number: round.number, decision: round.decision, kind: round.kind, customerDecides: round.customerDecides ?? false, cancelled: round.cancelled ?? false } : null,
  }
  const ownerId = gate.ownerId ?? gate.createdById
  const person = (id: string | null) => (id && names.has(id) ? { id, name: names.get(id)! } : null)
  const byEvent = gate.passedById === SYSTEM_PASSER
  return {
    id: gate.id,
    salesOrderId: gate.salesOrderId,
    kind,
    label: gate.label,
    targetDate: day(gate.targetDate),
    sampleRound: round ? { id: round.id, number: round.number, kind: round.kind, decision: round.decision } : null,
    owner: person(ownerId),
    ownerId: gate.ownerId,
    makerId: gate.createdById,
    state: gateStateOf(gate),
    passedOn: gate.passedAt ? businessDate(gate.passedAt, zone) : null,
    passedAt: at(gate.passedAt),
    passedBy: byEvent ? null : person(gate.passedById),
    via: gate.passedAt === null ? null : byEvent ? (isSampleGate(kind) ? 'SAMPLE' : 'LOT') : 'OFFICE',
    startedBefore: gate.overriddenAt && gate.overrideReason ? { at: toUtcIso(gate.overriddenAt), by: person(gate.overriddenById), reason: gate.overrideReason } : null,
    leather: kind === 'LEATHER_APPROVED' ? facts.leather : null,
    holds: held(facts.workOrders), // B-W2b-F22
    version: gate.version,
    actions: {
      pass: action(lacking(world.actor, PLANNING_MILESTONES_MANAGE, order), handPassRefusal(gateFacts, today, today)), // B-PR-38
      startBefore: action(lacking(world.actor, PLANNING_MILESTONES_OVERRIDE, order), startBeforeRefusal(gateFacts, world.actorId)),
      edit: action(lacking(world.actor, PLANNING_MILESTONES_MANAGE, order), editRefusal(gateFacts)),
      remove: action(lacking(world.actor, PLANNING_MILESTONES_MANAGE, order), removeRefusal(gateFacts)),
    },
  }
}

function milestonesOf(order: OrderRow, gates: readonly GateView[], facts: OrderFacts, { today, zone }: OrderClock): MilestoneView[] {
  const row = (id: string, kind: MilestoneKind, gate: GateView | null, target: BusinessDate | null, actual: BusinessDate | null): MilestoneView => ({
    id,
    kind,
    gateId: gate?.id ?? null,
    gateKind: gate?.kind ?? null,
    label: gate?.label ?? null,
    salesOrderId: order.id,
    target,
    actual,
    state: milestoneStateOf(kind, gate?.state ?? null, actual),
    late: kind === 'GATE' && gate?.state === 'STARTED_BEFORE' ? null : lateDays(target, actual, today),
    owner: gate?.owner ?? null,
  })
  // B-W2b-284: production start follows the order's production work orders only (a sample or a repair never moves it).
  const start = productionStartOf(facts.workOrders)
  const rows = [
    ...gates.map((gate) => row(`gate:${gate.id}`, 'GATE', gate, gate.targetDate, gate.passedOn)),
    ...(start ? [row(`start:${order.id}`, 'START', null, start.firstBar ? businessDate(start.firstBar, zone) : null, start.firstStart ? businessDate(start.firstStart, zone) : null)] : []),
    row(`ship:${order.id}`, 'SHIP', null, day(order.promiseDate), facts.shippedAt ? businessDate(facts.shippedAt, zone) : null),
  ]
  return rows.sort(milestoneOrder)
}

// ── B-SA-030 (Sales page plan P16): the order page reads its own order's gates under orders.view (the Sales template holds no
// planning.view); Time & action keeps planning.view, the default. Only the orders the permission reaches are read (company and
// customer), so a person limited to some customers reads none of another's.
export interface WorldOptions {
  /** The permission the orders are read with (default planning.view). */
  readonly permission?: Permission
}
// ── end B-SA-030 ──

/** The orders' gates, milestones and the tiles, as the page reads them (see above). */
export async function readWorld(db: Reader, world: WorldContext, filter: WorldFilter, options: WorldOptions = {}): Promise<{ today: BusinessDate; timeZone: string; tiles: ReturnType<typeof tileCounts>; orders: OrderView[]; truncated: boolean }> {
  const days = await groupToday(db, world.now)
  const q = filter.q?.trim()
  const where: Prisma.SalesOrderWhereInput = {
    AND: [
      scopeWhere(world.actor, options.permission ?? PLANNING_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput, // B-SA-030
      filter.orderIds ? { id: { in: [...filter.orderIds] } } : { status: { in: [...OPEN_ORDER_STATUSES] } },
      filter.companyId ? { companyId: filter.companyId } : {},
      // N33: the customer's name and code too, as the rows say them (the page searched them in the browser before).
      q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { customerRef: { contains: q, mode: 'insensitive' } }, { party: { OR: [{ code: { contains: q, mode: 'insensitive' } }, { tradeName: { contains: q, mode: 'insensitive' } }, { legalName: { contains: q, mode: 'insensitive' } }] } }] } : {},
      filter.where ?? {},
    ],
  }
  const found = await db.salesOrder.findMany({ where, orderBy: [{ promiseDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }], take: ORDERS_READ + 1, select: ORDER_COLUMNS })
  const orders = found.slice(0, ORDERS_READ)
  const ids = orders.map((row) => row.id)
  const [gates, parties, facts] = await Promise.all([
    ids.length ? db.orderGate.findMany({ where: { salesOrderId: { in: ids } }, select: GATE_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : Promise.resolve([] as GateRow[]),
    ids.length ? db.party.findMany({ where: { id: { in: [...new Set(orders.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } }) : Promise.resolve([]),
    orderFactsOf(db, ids),
  ])
  const roundIds = [...new Set(gates.flatMap((gate) => (gate.sampleRoundId ? [gate.sampleRoundId] : [])))]
  const [rounds, names] = await Promise.all([
    roundIds.length ? db.sampleRound.findMany({ where: { id: { in: roundIds } }, select: { id: true, number: true, kind: true, decision: true, partyId: true, stage: true } }) : Promise.resolve([]), // B-PR-30a: + stage
    namesOf(db, gates.flatMap((gate) => [gate.ownerId, gate.createdById, gate.passedById, gate.overriddenById])),
  ])
  const theirs = await portalOnParties(db, rounds.map((row) => row.partyId)) // B-PR-38
  const roundOf = new Map(rounds.map((row) => [row.id, { id: row.id, number: row.number, kind: row.kind, decision: row.decision, customerDecides: row.partyId !== null && theirs.has(row.partyId), cancelled: row.stage === 'CANCELLED' }]))
  const partyOf = new Map(parties.map((row) => [row.id, row]))
  const views: OrderView[] = orders.map((order) => {
    const clock: OrderClock = { today: days.of(order.companyId), zone: days.zone(order.companyId) }
    const own = facts.get(order.id) ?? { workOrders: [], shippedAt: null, leather: 'NOT_RECEIVED' as const }
    const gateViews = gates.filter((gate) => gate.salesOrderId === order.id).map((gate) => gateViewOf(gate, order, gate.sampleRoundId ? (roundOf.get(gate.sampleRoundId) ?? null) : null, names, own, world, clock))
    const milestones = milestonesOf(order, gateViews, own, clock)
    const party = partyOf.get(order.partyId)
    const next = milestones.find((row) => row.state === 'WAITING' || row.state === 'TO_COME') ?? null
    return {
      id: order.id,
      number: order.number,
      companyId: order.companyId,
      today: clock.today,
      customer: { id: order.partyId, code: party?.code ?? '', name: party ? (party.tradeName ?? party.legalName) : '' },
      status: order.status,
      promiseDate: day(order.promiseDate),
      customerRef: order.customerRef,
      workOrders: { count: own.workOrders.length, notStarted: notStarted(own.workOrders), byKind: workOrdersByKind(own.workOrders) },
      gates: gateViews,
      milestones,
      waiting: gateViews.filter((gate) => gate.state === 'WAITING').map((gate) => gate.kind),
      late: milestones.filter((row) => row.late !== null && row.state !== 'DONE').length,
      next: next?.id ?? null,
      mayAddGate: (() => {
        const needs = lacking(world.actor, PLANNING_MILESTONES_MANAGE, order)
        const refusal = orderClosedRefusal({ number: order.number, orderStatus: order.status })
        return { allowed: needs === null && refusal === null, needs, refusal }
      })(),
    }
  })
  // N33: the gates the bar asks for (a gate and its milestone are one); a tile counts what it opens.
  const { passes, tile } = filter
  const asked = (order: OrderView) => {
    const passed = new Set(order.milestones.filter((row) => !passes || passes({ ...row, order })).map((row) => row.id))
    return { order, shown: passed.size > 0, gates: order.gates.filter((gate) => passed.has(`gate:${gate.id}`)) }
  }
  const under = views.map(asked).filter((entry) => entry.shown)
  const tiles = tileCounts(under.flatMap(({ order, gates: own }) => own.map((gate) => ({ salesOrderId: order.id, kind: gate.kind, state: gate.state, leather: gate.leather }))))
  const shown = under.filter((entry) => !tile || entry.gates.some((gate) => gate.state === 'WAITING' && tileOf(gate.kind, gate.leather) === tile)).map((entry) => entry.order)
  return { today: dayToSay(days, filter.companyId), timeZone: zoneToSay(days, filter.companyId), tiles, orders: shown.slice(0, GATE_LIMITS.orders), truncated: shown.length > GATE_LIMITS.orders || found.length > ORDERS_READ }
}

/** One gate's view after a write (its order's facts read again). */
export async function readGateView(db: Reader, world: WorldContext, gateId: string): Promise<GateView> {
  const gate = await db.orderGate.findUniqueOrThrow({ where: { id: gateId }, select: GATE_COLUMNS })
  const order = await db.salesOrder.findUniqueOrThrow({ where: { id: gate.salesOrderId }, select: ORDER_COLUMNS })
  const [facts, round, names] = await Promise.all([
    orderFactsOf(db, [order.id]),
    gate.sampleRoundId ? db.sampleRound.findUnique({ where: { id: gate.sampleRoundId }, select: { id: true, number: true, kind: true, decision: true, partyId: true, stage: true } }) : Promise.resolve(null), // B-PR-30a: + stage
    namesOf(db, [gate.ownerId, gate.createdById, gate.passedById, gate.overriddenById]),
  ])
  const theirs = round?.partyId ? await portalOnParties(db, [round.partyId]) : new Set<string>() // B-PR-38
  const zone = await companyZone(db, order.companyId)
  return gateViewOf(gate, order, round ? { id: round.id, number: round.number, kind: round.kind, decision: round.decision, customerDecides: round.partyId !== null && theirs.has(round.partyId), cancelled: round.stage === 'CANCELLED' } : null, names, facts.get(order.id) ?? { workOrders: [], shippedAt: null, leather: 'NOT_RECEIVED' }, world, { today: businessDate(world.now, zone), zone })
}

export { orderFactsOf }
