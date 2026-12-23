import { ConflictError, type Issue } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { orderTeamsOf } from '../../production/baskets/store'
import { leaderTeam } from '../../production/baskets/team'
import { giveDays, givesToday } from '../../production/dispatch/gives'
import { systemView } from '../../production/scans/access'
import { scanSubjectFor } from '../../production/settings/subject'
import type { Reader } from './store'

/**
 * Need to know at Quality's checks, on the floor: a work order of a restricted order (SalesOrder.floorRestricted) is checked by the leader of its team and
 * by who was given one of that ORDER's baskets, or the quality step of one of its work orders, by name today. One question for the final check (its list, page, inspection and signature:
 * ./access.ts finalWorkOrder) and for the checks on the line (quality/inprocess, quality/queue): one name covers both for the day. Another team's leader is
 * asked as everybody is, as at their Start (production/terminal/take-over.ts). The office is asked by its rights and the brand wall, as before.
 * A site whose floor records name the station gives nothing to a person, so nobody can be named there: its orders are checked by whoever holds the right.
 */

const WORDS = 'This order is restricted: only who the team leader names today checks it.'
const FIX = 'Ask the team leader: they name you from their own page.'

/** The same in both languages of the office's catalogue, where an answer carries its words. */
export const NAMED_ONLY_WORDS = Object.freeze({ it: 'Ordine riservato: lo controlla solo chi il capo squadra ha scelto oggi. Chiedi al capo squadra.', en: `${WORDS} Ask the team leader.` })

export class NamedOnlyError extends ConflictError {
  override name = 'NamedOnlyError'
  override readonly issues: readonly Issue[] = [
    { path: 'refusal/NAMED_ONLY', message: WORDS },
    { path: 'fix', message: FIX },
  ]
  constructor() {
    super(WORDS)
  }
}

/** The restricted orders each of these work orders makes for; one that makes for none is left out. */
async function restrictedOrdersOf(db: Reader, workOrderIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const out = new Map<string, Set<string>>()
  if (workOrderIds.length === 0) return out
  const cells = await db.workOrderSize.findMany({ where: { workOrderId: { in: [...workOrderIds] }, salesOrderLine: { is: { order: { is: { floorRestricted: true } } } } }, select: { workOrderId: true, salesOrderLine: { select: { orderId: true } } } })
  for (const cell of cells) if (cell.salesOrderLine) out.set(cell.workOrderId, (out.get(cell.workOrderId) ?? new Set()).add(cell.salesOrderLine.orderId))
  return out
}

/** Those of these orders that the team this person leads today has, or has a share of: also before the first basket is cut. */
async function ledOrders(db: Reader, floor: FloorContext, orderIds: readonly string[]): Promise<ReadonlySet<string>> {
  const team = await leaderTeam(db, floor, serverClock.now())
  if (team === null) return new Set()
  return new Set([...(await orderTeamsOf(db, orderIds))].filter(([, teams]) => teams.some((one) => one.teamId === team.id)).map(([orderId]) => orderId))
}

/** The restricted orders these gives name their person for: a basket names its own order, a whole step every order its work order makes for. */
async function namedOrdersOf(db: Reader, gives: readonly { readonly workOrderId: string | null; readonly bundleIds: readonly string[] }[]): Promise<ReadonlySet<string>> {
  const whole = gives.filter((row) => row.bundleIds.length === 0).flatMap((row) => row.workOrderId ?? [])
  const named = new Set([...(await restrictedOrdersOf(db, [...new Set(whole)])).values()].flatMap((orders) => [...orders]))
  const bundleIds = [...new Set(gives.flatMap((row) => row.bundleIds))]
  const cellIds = bundleIds.length === 0 ? [] : (await db.bundle.findMany({ where: { id: { in: bundleIds } }, select: { workOrderSizeId: true } })).map((bundle) => bundle.workOrderSizeId)
  const cells = cellIds.length === 0 ? [] : await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] }, salesOrderLine: { is: { order: { is: { floorRestricted: true } } } } }, select: { salesOrderLine: { select: { orderId: true } } } })
  for (const cell of cells) if (cell.salesOrderLine) named.add(cell.salesOrderLine.orderId)
  return named
}

/** Refuses a check on a work order that is closed to this person; a check of a line names none. */
export async function assertNamedFor(caller: CommandCaller, context: FloorContext | OfficeContext, workOrderId: string | null | undefined): Promise<void> {
  if (context.audience === 'floor' && workOrderId && (await closedWorkOrders(caller, context, [workOrderId])).size > 0) throw new NamedOnlyError()
}

/** Which of these work orders are closed to this person. The restriction is read with the tenant's system view: the floor's role reads no order. */
export async function closedWorkOrders(caller: CommandCaller, floor: FloorContext, workOrderIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (workOrderIds.length === 0) return new Set()
  const restricted = await systemView(caller).withClient((db: Reader) => restrictedOrdersOf(db, workOrderIds))
  const closed = await closedAmong(caller, floor, [...restricted.values()].flatMap((orders) => [...orders]))
  // One that makes for several orders is open to who may see one of them.
  return new Set([...restricted].filter(([, orders]) => [...orders].every((order) => closed.has(order))).map(([workOrderId]) => workOrderId))
}

/** Which of these ORDERS are closed to this person: the same question, where the work is known by its order and not by a work order (a box to pack). */
export async function closedOrders(caller: CommandCaller, floor: FloorContext, salesOrderIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (salesOrderIds.length === 0) return new Set()
  const restricted = await systemView(caller).withClient((db: Reader) => db.salesOrder.findMany({ where: { id: { in: [...new Set(salesOrderIds)] }, floorRestricted: true }, select: { id: true } }))
  return closedAmong(caller, floor, restricted.map((order) => order.id))
}

/** Of these restricted orders, those this person neither leads nor is named for today. */
async function closedAmong(caller: CommandCaller, floor: FloorContext, restrictedIds: readonly string[]): Promise<ReadonlySet<string>> {
  const asked = [...new Set(restrictedIds)]
  if (asked.length === 0) return new Set()
  const led = holds(actorOf(floor), 'floor.lead') ? await systemView(caller).withClient((db: Reader) => ledOrders(db, floor, asked)) : new Set<string>()
  const left = asked.filter((order) => !led.has(order))
  if (left.length === 0 || (await caller.withClient((db: Reader) => scanSubjectFor(db, floor.siteId))) !== 'WORKER') return new Set()
  const days = await giveDays(caller, floor.siteId, serverClock.now())
  const given = await caller.withClient((db: Reader) => givesToday(db, floor.siteId, days, floor.actorId))
  const named = await systemView(caller).withClient((db: Reader) => namedOrdersOf(db, given))
  return new Set(left.filter((order) => !named.has(order)))
}
