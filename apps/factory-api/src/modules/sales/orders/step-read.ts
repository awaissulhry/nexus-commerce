import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { z } from 'zod'
import { id, instant, output } from '@nexus/factory-domain/core/contracts'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { HAND_STEPS, handStepsKept, isHandStep, stepStands, type HandStep } from '@nexus/factory-domain/sales/orders/step-set'
import type { SheetLifeKeeps } from '@nexus/factory-domain/sales/orders-sheet/rules'
import type { CommandTx } from '../../../core/command'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; D1, D4): THE read of the step shown on an order, for every door — no
 * import of the order's contract or commands (views.ts, the sheets and the portal read it; ./step-set holds the commands). The pure
 * rule is factory-domain sales/orders/step-set (shownStepOf); this reads the standing SalesOrderStepSet rows and writes the lists'
 * filter as ONE Prisma where.
 *
 *   standingStepsOf  the standing hand step of each order; `customer`: a door the customer reads — only the rows the office showed
 *                    it (D1; the partner role reads only those anyway, and never the reason, who or the group). For it an order that was
 *                    Ready stays Ready while one of its pieces goes back to be mended: its picture never walks back (the office reads the facts)
 *   shownStepWhere   the tabs and counts: an order with no standing hand step by its facts, one with it by its hand step
 *   shownCountsOf    how many orders show each step (the board's states, tiles and phases): the same rule, counted in two queries
 *   officeStepOf     the office page's detail: who, when, why, shown or not, the group (its Undo undoes the group together)
 */

type Reader = FactoryClient | CommandTx

// ---- the ONE read --------------------------------------------------------------------------------------------------------

/** A standing hand step as every door reads it: the partner role may read exactly these columns. */
export interface StandingStepRow {
  readonly id: string
  readonly orderId: string
  readonly step: HandStep
  readonly setAt: Date
}

/**
 * The standing hand step of each order (at most one each; none: the facts show). `customer`: a door the customer reads — only the
 * rows the office showed it (D1). The office reads every row.
 */
export async function standingStepsOf(db: Reader, orderIds: readonly string[], options: { readonly customer?: boolean } = {}): Promise<Map<string, StandingStepRow>> {
  const ids = [...new Set(orderIds)]
  if (ids.length === 0) return new Map()
  const rows = await db.salesOrderStepSet.findMany({
    where: { orderId: { in: ids }, endedAt: null, ...(options.customer ? { showCustomer: true } : {}) },
    select: { id: true, orderId: true, step: true, setAt: true },
  })
  const standing = new Map<string, StandingStepRow>(rows.flatMap((row) => (isHandStep(row.step) ? [[row.orderId, { id: row.id, orderId: row.orderId, step: row.step, setAt: row.setAt }] as const] : [])))
  if (!options.customer) return standing
  const mended = await db.brandOrderProduction.findMany({ where: { salesOrderId: { in: ids }, farthestStage: 'READY', salesOrder: { is: { status: 'IN_PRODUCTION' } } }, select: { id: true, salesOrderId: true, farthestAt: true, updatedAt: true } })
  for (const row of mended) if (!standing.has(row.salesOrderId)) standing.set(row.salesOrderId, { id: row.id, orderId: row.salesOrderId, step: 'READY', setAt: row.farthestAt ?? row.updatedAt })
  return standing
}

/** The hand step that stands over these facts (the domain's rule), or null. */
export function handStepOf(facts: SalesOrderStatus, row: StandingStepRow | null | undefined): HandStep | null {
  return row && stepStands(facts, { step: row.step }) ? row.step : null
}

/** The step shown: the standing hand step, else the facts. */
export const shownOf = (facts: SalesOrderStatus, row: StandingStepRow | null | undefined): SalesOrderStatus => handStepOf(facts, row) ?? facts

/** A standing row: not ended yet. */
export const STANDING = { endedAt: null } as const satisfies Prisma.SalesOrderStepSetWhereInput

/**
 * THE list filter by the shown step, as ONE Prisma where: an order with no standing hand step by its facts (`statuses`, and the
 * filter's own extra where, e.g. a shipment split), an order with one by its hand step (factory-domain handStepsKept). `customer`: a
 * customer's door (only the rows shown to it count; an unshown one is filtered by its facts).
 */
export function shownStepWhere(statuses: readonly SalesOrderStatus[], options: { readonly split?: SheetLifeKeeps['split']; readonly factsExtra?: Prisma.SalesOrderWhereInput; readonly customer?: boolean } = {}): Prisma.SalesOrderWhereInput {
  const standing: Prisma.SalesOrderStepSetWhereInput = options.customer ? { ...STANDING, showCustomer: true } : STANDING
  const hands = handStepsKept({ orders: statuses, split: options.split ?? null })
  const byFacts: Prisma.SalesOrderWhereInput = { AND: [{ status: { in: [...statuses] } }, { stepSets: { none: standing } }, options.factsExtra ?? {}] }
  if (hands.length === 0) return byFacts
  return { OR: [byFacts, { stepSets: { some: { ...standing, step: { in: hands } } } }] }
}

/** How many orders show each step (a step no order shows is absent). */
export type ShownCounts = Partial<Record<SalesOrderStatus, number>>

const addTo = (counts: ShownCounts, step: SalesOrderStatus, count: number): void => {
  counts[step] = (counts[step] ?? 0) + count
}

/**
 * How many of these orders show each step: exactly the rows `shownStepWhere([step])` keeps, for every step at once, in TWO queries — the
 * orders with no standing hand step by their facts, the standing hand steps by their step (at most one per order: the unique
 * SalesOrderStepSet_one_standing). So every order counts once, and a number is always the number of rows its filter opens.
 */
export async function shownCountsOf(db: Reader, where: Prisma.SalesOrderWhereInput): Promise<ShownCounts> {
  const out: ShownCounts = {}
  for (const row of await db.salesOrder.groupBy({ by: ['status'], where: { AND: [where, { stepSets: { none: STANDING } }] }, _count: { _all: true } })) addTo(out, row.status, row._count._all)
  for (const row of await db.salesOrderStepSet.groupBy({ by: ['step'], where: { ...STANDING, order: { is: where } }, _count: { _all: true } })) addTo(out, row.step, row._count._all)
  return out
}

/** The same counts for each customer, by party id (one with no order the where keeps is absent): two queries for all of them. */
export async function shownCountsByParty(db: Reader, where: Prisma.SalesOrderWhereInput): Promise<Map<string, ShownCounts>> {
  const out = new Map<string, ShownCounts>()
  const add = (partyId: string, step: SalesOrderStatus, count: number): void => {
    const counts = out.get(partyId) ?? {}
    addTo(counts, step, count)
    out.set(partyId, counts)
  }
  for (const row of await db.salesOrder.groupBy({ by: ['partyId', 'status'], where: { AND: [where, { stepSets: { none: STANDING } }] }, _count: { _all: true } })) add(row.partyId, row.status, row._count._all)
  for (const row of await db.salesOrderStepSet.groupBy({ by: ['partyId', 'step'], where: { ...STANDING, order: { is: where } }, _count: { _all: true } })) add(row.partyId, row.step, row._count._all)
  return out
}

/** The office's own detail of the standing hand step of one order (the page's header chip, its Undo and "The facts say"). */
export async function officeStepOf(db: Reader, order: { readonly id: string; readonly status: SalesOrderStatus }) {
  const row = await db.salesOrderStepSet.findFirst({
    where: { orderId: order.id, endedAt: null },
    select: { id: true, step: true, factStatusAtSet: true, reason: true, showCustomer: true, groupId: true, setById: true, setAt: true },
  })
  if (!row || !isHandStep(row.step) || !stepStands(order.status, { step: row.step, factStatusAtSet: row.factStatusAtSet as SalesOrderStatus })) return null
  const setBy = await db.user.findUnique({ where: { id: row.setById }, select: { id: true, displayName: true } })
  const group = row.groupId ? await db.salesOrderStepSet.count({ where: { groupId: row.groupId, endedAt: null } }) : 0
  return {
    id: row.id,
    step: row.step,
    factStatus: order.status,
    setAt: toUtcIso(row.setAt),
    setBy: setBy ? { id: setBy.id, name: setBy.displayName } : null,
    reason: row.reason,
    showCustomer: row.showCustomer,
    group: row.groupId ? { id: row.groupId, standing: group } : null,
  }
}

// ---- the office order view's part (contract.ts orderView `stepByHand`) ---------------------------------------------------

/** The office order view's part (contract.ts orderView `stepByHand`). */
export const stepByHandView = output({
  id: id(),
  /** The step shown, set by hand. */
  step: z.enum(HAND_STEPS),
  /** What the facts say (the order's real status). */
  factStatus: z.string(),
  setAt: instant(),
  setBy: output({ id: id(), name: z.string() }).nullable(),
  /** Why, in the office's words (office only: never in a customer's read). */
  reason: z.string(),
  /** D1: the customer reads the step as a plain word. */
  showCustomer: z.boolean(),
  /** One move of many: its group and how many of its rows still stand (Undo undoes them together). */
  group: output({ id: id(), standing: z.number().int() }).nullable(),
})

