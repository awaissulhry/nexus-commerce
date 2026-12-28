/**
 * Replenishment rules engine, PR 1: the rule context fills the fields the
 * templates check (automation-rule-templates.service.ts), unknown facts are
 * `undefined` (never `null`), and each business keeps its own lastRunAt.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const DAY = 86_400_000
const NOW = Date.now()
const daysAgo = (n: number) => new Date(NOW - n * DAY)

const db = vi.hoisted(() => ({
  recs: [] as unknown[],
  products: [] as unknown[],
  rules: [] as unknown[],
  links: [] as unknown[],
  suppliers: [] as unknown[],
  shipments: [] as unknown[],
  firstPos: [] as unknown[],
  sales: [] as unknown[],
  movements: [] as unknown[],
  forecasts: [] as unknown[],
  recWheres: [] as Array<Record<string, unknown>>,
  calls: {} as Record<string, number>,
}))

const count = (name: string) => { db.calls[name] = (db.calls[name] ?? 0) + 1 }

vi.mock('../db.js', () => ({
  default: {
    replenishmentRecommendation: {
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => { count('rec'); db.recWheres.push(args.where); return db.recs }),
    },
    product: { findMany: vi.fn(async () => { count('product'); return db.products }) },
    replenishmentRule: { findMany: vi.fn(async () => { count('rule'); return db.rules }) },
    supplierProduct: { findMany: vi.fn(async () => { count('link'); return db.links }) },
    supplier: { findMany: vi.fn(async () => { count('supplier'); return db.suppliers }) },
    inboundShipment: { findMany: vi.fn(async () => { count('shipment'); return db.shipments }) },
    purchaseOrder: { groupBy: vi.fn(async () => { count('firstPo'); return db.firstPos }) },
    stockMovement: { groupBy: vi.fn(async () => { count('movement'); return db.movements }) },
    replenishmentForecast: { groupBy: vi.fn(async () => { count('forecast'); return db.forecasts }) },
    $queryRaw: vi.fn(async () => { count('sales'); return db.sales }),
    // No row: no level for all replenishment rules, each does what its own says.
    replenishmentAutomationState: { findFirst: async () => null },
    automationRule: { count: vi.fn(async () => 0) },
  },
}))

const evaluated = vi.hoisted(() => [] as Array<{ trigger: string; context: unknown }>)
vi.mock('../services/automation-rule.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/automation-rule.service.js')>()),
  evaluateAllRulesForTrigger: vi.fn(async (args: { trigger: string; context: unknown }) => { evaluated.push(args); return [] }),
}))

import { applyOperator, matchesAllConditions, type Condition } from '../services/automation-rule.service.js'
import { TEMPLATES } from '../services/automation-rule-templates.service.js'
import { withWorkspace } from '../lib/workspace-context.js'
import {
  buildCronTickContext,
  buildRecContext,
  replenishmentContextsFor,
  resetAutomationRuleEvaluatorStateForTests,
  runAutomationRuleEvaluatorOnce,
  type RecRow,
} from './automation-rule-evaluator.job.js'
import { backupAvailableFrom, velocityTrendFrom } from '../services/replenishment/rule-context-facts.service.js'
import { countOnTimeArrivals } from '../services/supply/supplier-on-time.js'

const template = (name: string): Condition[] => {
  const t = TEMPLATES.find((x) => x.name === name)
  if (!t) throw new Error(`no template ${name}`)
  return t.conditions as Condition[]
}
const AUTO_APPROVE = 'Auto-approve small orders'
const AUTO_PO = 'Auto-generate PO from auto-approved recommendations'
const STOCKOUT = 'Stockout emergency response'
const OVERSTOCK = 'Overstock protection'
const MARKDOWN = 'Auto-markdown slow movers'
const DISPOSAL = 'Auto-disposal dead stock'

const rec = (over: Partial<RecRow> = {}): RecRow => ({
  id: 'rec-1', productId: 'p1', sku: 'SKU-1', urgency: 'CRITICAL', needsReorder: true,
  daysOfStockLeft: 2, reorderQuantity: 10, unitCostCents: 1000, landedCostPerUnitCents: null, ...over,
})
const trusted = {
  id: 's1', name: 'Supplier 1', autoTriggerEnabled: true, backupAvailable: true, onTimeRate: 0.97, relationshipMonths: 24,
}

function seedOneProduct() {
  db.recs = [rec()]
  db.products = [{ id: 'p1', sku: 'SKU-1', abcClass: 'A' }]
  db.rules = [{ productId: 'p1', preferredSupplierId: 's1', isManufactured: false }]
  db.links = [{ productId: 'p1', supplierId: 's1' }, { productId: 'p1', supplierId: 's2' }]
  db.suppliers = [{ id: 's1', name: 'Supplier 1', autoTriggerEnabled: true }]
  // 19 of 20 on time = 0.95
  db.shipments = Array.from({ length: 20 }, (_, i) => ({
    expectedAt: daysAgo(30), arrivedAt: i === 0 ? daysAgo(20) : daysAgo(31), purchaseOrder: { supplierId: 's1' },
  }))
  db.firstPos = [{ supplierId: 's1', _min: { createdAt: daysAgo(400) } }]
  db.sales = [{ sku: 'SKU-1', short_units: 7n, long_units: 60n, first_sale: daysAgo(200) }]
  db.movements = [{ productId: 'p1', _max: { createdAt: daysAgo(400) } }]
  db.forecasts = [{ sku: 'SKU-1', _sum: { forecastUnits: 0 } }]
}

beforeEach(() => {
  for (const k of Object.keys(db) as Array<keyof typeof db>) {
    if (Array.isArray(db[k])) (db[k] as unknown[]).length = 0
  }
  db.calls = {}
  evaluated.length = 0
  resetAutomationRuleEvaluatorStateForTests()
})

describe('templates match a filled context', () => {
  it('Auto-approve, Auto-generate PO and Stockout emergency match a recommendation with every fact known', () => {
    const ctx = buildRecContext({
      rec: rec(), product: { id: 'p1', sku: 'SKU-1', abcClass: 'A' },
      facts: { velocityTrend: 0.1, daysOfHistory: 200 }, supplier: trusted,
    })
    expect(matchesAllConditions(template(AUTO_APPROVE), ctx)).toBe(true)
    expect(matchesAllConditions(template(AUTO_PO), ctx)).toBe(true)
    expect(matchesAllConditions(template(STOCKOUT), ctx)).toBe(true)
  })

  it('Overstock protection matches a slow, declining product', () => {
    const ctx = buildRecContext({
      rec: rec({ daysOfStockLeft: 200 }), product: { id: 'p1', sku: 'SKU-1', abcClass: 'C' },
      facts: { velocityTrend: -0.4, daysOfHistory: 400 }, supplier: trusted,
    })
    expect(matchesAllConditions(template(OVERSTOCK), ctx)).toBe(true)
  })

  it('Auto-markdown and Auto-disposal match a cron_tick product with the disposal facts', () => {
    const markdown = buildCronTickContext({
      product: { id: 'p1', sku: 'SKU-1', abcClass: 'B' }, rec: rec({ daysOfStockLeft: 150 }),
      facts: { velocityTrend: -0.2, daysOfHistory: 400 },
    })
    expect(matchesAllConditions(template(MARKDOWN), markdown)).toBe(true)
    const disposal = buildCronTickContext({
      product: { id: 'p1', sku: 'SKU-1', abcClass: 'D' }, rec: undefined,
      facts: { velocityTrend: undefined, daysOfHistory: 900, daysSinceLastMovement: 400, forecastedDemand90d: 0 },
    })
    expect(matchesAllConditions(template(DISPOSAL), disposal)).toBe(true)
  })

  it('the tick-shaped loaders fill the facts from one query each (preview path)', async () => {
    seedOneProduct()
    const [ctx] = (await replenishmentContextsFor('recommendation_generated')) as Array<Record<string, any>>
    expect(ctx.supplier).toEqual({
      id: 's1', name: 'Supplier 1', autoTriggerEnabled: true, backupAvailable: true, onTimeRate: 0.95, relationshipMonths: 13,
    })
    expect(ctx.product.daysOfHistory).toBe(200)
    expect(ctx.product.velocityTrend).toBe(-0.5) // 1/day against 2/day
    expect(matchesAllConditions(template(AUTO_APPROVE), ctx)).toBe(true)
    expect(matchesAllConditions(template(STOCKOUT), ctx)).toBe(true)
    for (const name of ['product', 'rule', 'link', 'supplier', 'shipment', 'firstPo', 'sales']) expect(db.calls[name]).toBe(1)

    db.products = [{ id: 'p1', sku: 'SKU-1', abcClass: 'D' }]
    db.recs = []
    const [tick] = (await replenishmentContextsFor('cron_tick')) as Array<Record<string, any>>
    expect(tick.product).toMatchObject({ daysSinceLastMovement: 400, forecastedDemand90d: 0 })
    expect(matchesAllConditions(template(DISPOSAL), tick)).toBe(true)
  })
})

describe('unknown facts never let a template match', () => {
  it('no facts and no supplier: no replenishment template with a missing field matches', () => {
    const ctx = buildRecContext({ rec: rec({ daysOfStockLeft: 200 }), product: { id: 'p1', sku: 'SKU-1', abcClass: 'A' }, supplier: null })
    for (const name of [AUTO_APPROVE, AUTO_PO, STOCKOUT, OVERSTOCK]) expect(matchesAllConditions(template(name), ctx)).toBe(false)
    const tick = buildCronTickContext({ product: { id: 'p1', sku: 'SKU-1', abcClass: 'D' }, rec: undefined })
    expect(matchesAllConditions(template(MARKDOWN), tick)).toBe(false)
    expect(matchesAllConditions(template(DISPOSAL), tick)).toBe(false)
  })

  it('the loaders leave a fact undefined when there is no data for it', async () => {
    seedOneProduct()
    db.rules = [] // no PO supplier
    db.links = [{ productId: 'p1', supplierId: 's1' }]
    db.sales = []
    db.movements = []
    db.forecasts = []
    const [ctx] = (await replenishmentContextsFor('recommendation_generated')) as Array<Record<string, any>>
    expect(ctx.supplier).toEqual({
      id: undefined, name: undefined, autoTriggerEnabled: undefined, backupAvailable: false, onTimeRate: undefined, relationshipMonths: undefined,
    })
    expect(ctx.product.velocityTrend).toBeUndefined()
    expect(ctx.product.daysOfHistory).toBeUndefined()
    expect(matchesAllConditions(template(AUTO_APPROVE), ctx)).toBe(false)
    const [tick] = (await replenishmentContextsFor('cron_tick')) as Array<Record<string, any>>
    expect(tick.product.daysSinceLastMovement).toBeUndefined()
    expect(tick.product.forecastedDemand90d).toBeUndefined() // no forecast row is unknown, not zero demand
  })

  it('null vs undefined: null passes "less than", so a rec with no cost carries undefined', () => {
    expect(applyOperator('lt', null, 50000)).toBe(true) // why null is never emitted
    expect(applyOperator('lt', undefined, 50000)).toBe(false)
    const ctx = buildRecContext({
      rec: rec({ unitCostCents: null, landedCostPerUnitCents: null, daysOfStockLeft: null }),
      product: { id: 'p1', sku: 'SKU-1', abcClass: null },
      facts: { velocityTrend: 0, daysOfHistory: 400 }, supplier: trusted,
    })
    expect(ctx.recommendation.totalCents).toBeUndefined()
    expect(ctx.recommendation.daysOfStockLeft).toBeUndefined()
    expect(ctx.product.daysOfStockLeft).toBeUndefined()
    expect(ctx.product.abcClass).toBeUndefined()
    expect(matchesAllConditions(template(AUTO_APPROVE), ctx)).toBe(false)
    expect(matchesAllConditions([{ field: 'product.daysOfStockLeft', op: 'lt', value: 3 }], ctx)).toBe(false)
  })
})

describe('fact helpers', () => {
  it('velocity trend is signed and unknown without 30-day sales', () => {
    expect(velocityTrendFrom(14, 30)).toBe(1) // 2/day against 1/day
    expect(velocityTrendFrom(0, 30)).toBe(-1)
    expect(velocityTrendFrom(5, 0)).toBeUndefined()
  })

  it('a backup supplier is another active supplier than the PO supplier', () => {
    expect(backupAvailableFrom(['s1', 's2'], 's1')).toBe(true)
    expect(backupAvailableFrom(['s1'], 's1')).toBe(false)
    expect(backupAvailableFrom(['s2'], null)).toBe(false)
    expect(backupAvailableFrom(['s2', 's3'], null)).toBe(true)
  })

  it('on-time counting matches the scorecard: no expected date is late, not arrived is not counted', () => {
    const r = countOnTimeArrivals([
      { expectedAt: daysAgo(5), arrivedAt: daysAgo(6) },
      { expectedAt: null, arrivedAt: daysAgo(6) },
      { expectedAt: daysAgo(5), arrivedAt: null },
    ])
    expect(r).toEqual({ arrivedCount: 2, onTimeCount: 1, rate: 0.5 })
    expect(countOnTimeArrivals([]).rate).toBeUndefined()
  })
})

describe('lastRunAt is kept per business', () => {
  const ws = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
  const sinceOfLastTick = () => (db.recWheres.at(-1)!.generatedAt as { gte: Date }).gte.getTime()

  it('a second business does not inherit the first business\'s last run', async () => {
    await withWorkspace(ws('ws-a'), () => runAutomationRuleEvaluatorOnce())
    const afterA = Date.now()
    await withWorkspace(ws('ws-b'), () => runAutomationRuleEvaluatorOnce())
    // B falls back to 30 minutes ago, not A's end-of-run.
    expect(sinceOfLastTick()).toBeLessThanOrEqual(afterA - 29 * 60 * 1000)
    await withWorkspace(ws('ws-a'), () => runAutomationRuleEvaluatorOnce())
    // A's second run starts at A's own last run.
    expect(sinceOfLastTick()).toBeGreaterThan(afterA - 60 * 1000)
  })
})
