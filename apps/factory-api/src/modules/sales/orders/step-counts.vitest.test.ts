import { describe, expect, it } from 'vitest'
import { ORDER_PHASES, orderPhaseOf, type BrandStage, type OrderPhase } from '@nexus/factory-domain/production-brand/stages'
import { SALES_ORDER_STATUSES, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { shownStepOf, type HandStep } from '@nexus/factory-domain/sales/orders/step-set'
import { phaseCounts, phaseCountsByParty, phaseWhere } from './production-columns'
import { shownCountsByParty, shownCountsOf, shownStepWhere } from './step-read'

/**
 * N16 (owner round 2026-12-17, Session 3 PR 2; the lead's check on main): the board's numbers are the rows their filters open, with a
 * standing step by hand too — for the step the order left and the step it shows; its phases the same. The real wheres and the real
 * counters, over made-up orders in memory: `kept` reads the few terms they use (any other term fails the test, never passes by itself).
 * The same through the real database: ./step-counts.pg.vitest.test.ts.
 */

interface MadeUp {
  readonly id: string
  readonly partyId: string
  readonly status: SalesOrderStatus
  /** The standing hand step, and one that ended (it counts nowhere). */
  readonly hand?: HandStep
  readonly ended?: HandStep
  readonly stage?: BrandStage
}

const ORDERS: readonly MadeUp[] = [
  { id: 'facts only', partyId: 'A', status: 'READY' },
  { id: 'left Ready, shows Shipped', partyId: 'A', status: 'READY', hand: 'SHIPPED' },
  { id: 'sewing, shows Ready', partyId: 'A', status: 'IN_PRODUCTION', hand: 'READY', stage: 'SEWING' },
  { id: 'confirmed, shows In production, nothing cut', partyId: 'B', status: 'CONFIRMED', hand: 'IN_PRODUCTION' },
  { id: 'cutting', partyId: 'B', status: 'IN_PRODUCTION', stage: 'CUTTING' },
  { id: 'back to its facts', partyId: 'B', status: 'IN_PRODUCTION', ended: 'DELIVERED', stage: 'PREPARING' },
  { id: 'waits for a yes', partyId: 'B', status: 'PENDING_APPROVAL' },
  { id: 'cancelled', partyId: 'A', status: 'CANCELLED' },
]

type Where = Record<string, unknown>
const stepsOf = (order: MadeUp) => [...(order.hand ? [{ step: order.hand, endedAt: null }] : []), ...(order.ended ? [{ step: order.ended, endedAt: new Date(0) }] : [])]
const is = (value: unknown, term: unknown): boolean => {
  if (term === null || typeof term !== 'object') return value === term
  const [[op, of]] = Object.entries(term) as [[string, unknown]]
  if (op === 'in') return (of as unknown[]).includes(value)
  if (op === 'not') return value !== of
  throw new Error(`The test does not read the term ${op}.`)
}
const row = (facts: Where, where: Where): boolean => Object.entries(where).every(([key, term]) => {
  if (!(key in facts)) throw new Error(`The test does not read ${key}.`)
  return is(facts[key], term)
})
const some = (rows: readonly Where[], term: Where): boolean => {
  const [[op, where]] = Object.entries(term) as [[string, Where]]
  if (op !== 'some' && op !== 'none') throw new Error(`The test does not read ${op}.`)
  return rows.some((facts) => row(facts, where)) === (op === 'some')
}
function kept(order: MadeUp, where: Where): boolean {
  return Object.entries(where).every(([key, term]) => {
    if (key === 'AND') return (term as Where[]).every((part) => kept(order, part))
    if (key === 'OR') return (term as Where[]).some((part) => kept(order, part))
    if (key === 'stepSets') return some(stepsOf(order), term as Where)
    if (key === 'brandProductions') return some(order.stage ? [{ stage: order.stage }] : [], term as Where)
    return row({ status: order.status, partyId: order.partyId }, { [key]: term })
  })
}

let queries = 0
const grouped = (rows: readonly Where[], by: readonly string[]) => {
  const groups = new Map<string, Where & { _count: { _all: number } }>()
  for (const facts of rows) {
    const key = by.map((name) => facts[name]).join('|')
    const group = groups.get(key) ?? { ...Object.fromEntries(by.map((name) => [name, facts[name]])), _count: { _all: 0 } }
    group._count._all += 1
    groups.set(key, group)
  }
  return [...groups.values()]
}
const db = {
  salesOrder: {
    groupBy: async ({ by, where }: { by: string[]; where: Where }) => (queries++, grouped(ORDERS.filter((order) => kept(order, where)).map((order) => ({ status: order.status, partyId: order.partyId })), by)),
    count: async ({ where }: { where: Where }) => (queries++, ORDERS.filter((order) => kept(order, where)).length),
  },
  salesOrderStepSet: {
    groupBy: async ({ by, where: { order, ...own } }: { by: string[]; where: Where & { order: { is: Where } } }) =>
      (queries++, grouped(ORDERS.filter((entry) => kept(entry, order.is)).flatMap((entry) => stepsOf(entry).filter((step) => row(step, own)).map((step) => ({ step: step.step, partyId: entry.partyId }))), by)),
  },
} as unknown as Parameters<typeof shownCountsOf>[0] & Parameters<typeof phaseCounts>[0]

const rowsOf = (where: unknown): string[] => ORDERS.filter((order) => kept(order, where as Where)).map((order) => order.id)
const shown = (order: MadeUp): SalesOrderStatus => shownStepOf(order.status, order.hand ? { step: order.hand } : null)

describe('N16 the board counts the step shown', () => {
  it('each state\'s number is its filter\'s rows: the step an order left and the step it shows', async () => {
    const counts = await shownCountsOf(db, {})
    for (const status of SALES_ORDER_STATUSES) {
      const rows = rowsOf(shownStepWhere([status]))
      expect(counts[status] ?? 0, status).toBe(rows.length)
      expect(rows, status).toEqual(ORDERS.filter((order) => shown(order) === status).map((order) => order.id))
    }
    // Left: Ready no longer counts it. Shown: Shipped does. Its facts' step counts only the others.
    expect(rowsOf(shownStepWhere(['READY']))).toEqual(['facts only', 'sewing, shows Ready'])
    expect(rowsOf(shownStepWhere(['SHIPPED']))).toEqual(['left Ready, shows Shipped'])
    expect(counts).toEqual({ READY: 2, SHIPPED: 1, IN_PRODUCTION: 3, PENDING_APPROVAL: 1, CANCELLED: 1 })
    // Every order once.
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(ORDERS.length)
  })

  it('each phase\'s number is its filter\'s rows; In production is still split by the stage the floor keeps', async () => {
    const phases = await phaseCounts(db, {})
    const phaseOf = (order: MadeUp): OrderPhase => orderPhaseOf(shown(order), order.stage ?? null)
    for (const phase of ORDER_PHASES) {
      const rows = rowsOf(phaseWhere(phase))
      expect(phases[phase], phase).toBe(rows.length)
      expect(rows, phase).toEqual(ORDERS.filter((order) => phaseOf(order) === phase).map((order) => order.id))
    }
    expect(phases).toEqual({ NOT_SENT: 1, NOT_STARTED: 2, IN_PRODUCTION: 1, READY: 2, SHIPPED: 1, DONE: 0, CANCELLED: 1 })
  })

  it('by customer: the same numbers narrowed to each one (the caller\'s where stays the wall)', async () => {
    const [steps, phases] = [await shownCountsByParty(db, {}), await phaseCountsByParty(db, {})]
    expect([...steps.keys()].sort()).toEqual(['A', 'B'])
    for (const partyId of ['A', 'B']) {
      expect(steps.get(partyId), partyId).toEqual(await shownCountsOf(db, { partyId }))
      expect(phases.get(partyId), partyId).toEqual(await phaseCounts(db, { partyId }))
    }
    expect((await shownCountsByParty(db, { partyId: 'B' })).has('A')).toBe(false)
  })

  it('two queries for every state, three with the phases — however many orders', async () => {
    queries = 0
    await shownCountsOf(db, {})
    expect(queries).toBe(2)
    await phaseCounts(db, {})
    expect(queries).toBe(5)
  })
})
