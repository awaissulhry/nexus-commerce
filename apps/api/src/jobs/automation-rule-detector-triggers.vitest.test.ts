/**
 * RP-5b — the detector triggers `demand_spike_detected` and `imbalance_detected` are built inside the evaluator (no
 * cron, no bus event): each hit carries its product (id, sku, abcClass) and open recommendation, the Demand spike and
 * Auto-rebalance templates match it, a hit fires once a day per business, and the preview path builds the same contexts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  products: [] as Array<{ id: string; sku: string; abcClass: string | null }>,
  recs: [] as unknown[],
  ruleCounts: {} as Record<string, number>,
  productWheres: [] as unknown[],
}))

vi.mock('../db.js', () => ({
  default: {
    product: {
      findMany: vi.fn(async (args: { where: Record<string, any> }) => {
        db.productWheres.push(args.where)
        const w = args.where
        if (w.id?.in) return db.products.filter((p) => w.id.in.includes(p.id))
        if (w.sku?.in) return db.products.filter((p) => w.sku.in.includes(p.sku))
        return db.products
      }),
    },
    replenishmentRecommendation: {
      findMany: vi.fn(async (args: { where: Record<string, any> }) =>
        args.where.productId?.in ? db.recs.filter((r: any) => args.where.productId.in.includes(r.productId)) : []),
    },
    // No row: no level for all replenishment rules, each does what its own says.
    replenishmentAutomationState: { findFirst: async () => null },
    automationRule: { count: vi.fn(async (args: { where: { trigger: string } }) => db.ruleCounts[args.where.trigger] ?? 0) },
  },
}))

const hits = vi.hoisted(() => ({ spikes: [] as unknown[], imbalances: [] as unknown[] }))
vi.mock('../services/demand-spike-detector.service.js', () => ({ detectDemandSpikes: vi.fn(async () => hits.spikes) }))
vi.mock('../services/stock-imbalance-detector.service.js', () => ({ detectStockImbalances: vi.fn(async () => hits.imbalances) }))

const evaluated = vi.hoisted(() => [] as Array<{ trigger: string; context: any }>)
vi.mock('../services/automation-rule.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/automation-rule.service.js')>()),
  evaluateAllRulesForTrigger: vi.fn(async (args: { trigger: string; context: unknown }) => {
    evaluated.push(args as { trigger: string; context: any })
    return [{ ruleId: 'r', matched: true }]
  }),
}))

import { matchesAllConditions, type Condition } from '../services/automation-rule.service.js'
import { TEMPLATES } from '../services/automation-rule-templates.service.js'
import { withWorkspace } from '../lib/workspace-context.js'
import {
  demandSpikeContexts,
  imbalanceContexts,
  replenishmentContextsFor,
  resetAutomationRuleEvaluatorStateForTests,
  runAutomationRuleEvaluatorOnce,
} from './automation-rule-evaluator.job.js'

const conditionsOf = (name: string) => TEMPLATES.find((t) => t.name === name)!.conditions as Condition[]
const triggerOf = (name: string) => TEMPLATES.find((t) => t.name === name)!.trigger

const spikeHit = {
  spike: { velocityRatio: 2.6, trailingShortVelocity: 5.2, trailingLongVelocity: 2, sellingDaysShort: 6, confidenceExcludesBaseline: true },
  product: { id: null, sku: 'GALE-JKT-BLK-M' },
  channel: 'AMAZON',
  marketplace: 'IT',
}
const imbalanceHit = {
  imbalance: {
    ratio: 0.8,
    surplusLocation: { id: 'loc-main', code: 'MAIN', available: 50 },
    shortageLocation: { id: 'loc-2', code: 'RIVA', available: 2, threshold: 5 },
  },
  product: { id: 'p2', sku: 'MOSS-BAG-GRN-12' },
}
const recRow = {
  id: 'rec-1', productId: 'p1', sku: 'GALE-JKT-BLK-M', urgency: 'HIGH', needsReorder: true, daysOfStockLeft: 9,
  reorderQuantity: 40, unitCostCents: 1500, landedCostPerUnitCents: null,
}
const ws = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })

beforeEach(() => {
  db.products = [
    { id: 'p1', sku: 'GALE-JKT-BLK-M', abcClass: 'A' },
    { id: 'p2', sku: 'MOSS-BAG-GRN-12', abcClass: 'B' },
  ]
  db.recs = [recRow]
  db.ruleCounts = {}
  db.productWheres.length = 0
  hits.spikes = [spikeHit]
  hits.imbalances = [imbalanceHit]
  evaluated.length = 0
  resetAutomationRuleEvaluatorStateForTests()
})

describe('demand_spike_detected', () => {
  it('builds the context with the product id (by SKU), class and open recommendation', async () => {
    const [ctx] = await demandSpikeContexts()
    expect(ctx.product).toEqual({ id: 'p1', sku: 'GALE-JKT-BLK-M', abcClass: 'A' })
    expect(ctx.recommendation).toMatchObject({ id: 'rec-1', urgency: 'HIGH', reorderQuantity: 40, totalCents: 60000 })
    expect(ctx).toMatchObject({ channel: 'AMAZON', marketplace: 'IT', spike: { velocityRatio: 2.6 } })
  })

  it('the Demand spike template matches the built context', async () => {
    expect(triggerOf('Demand spike detection')).toBe('demand_spike_detected')
    const [ctx] = await demandSpikeContexts()
    expect(matchesAllConditions(conditionsOf('Demand spike detection'), ctx)).toBe(true)
    const weak = await demandSpikeContexts([{ ...spikeHit, spike: { ...spikeHit.spike, confidenceExcludesBaseline: false } }])
    expect(matchesAllConditions(conditionsOf('Demand spike detection'), weak[0])).toBe(false)
  })

  it('a SKU with no product keeps product.id undefined (never null) and no recommendation', async () => {
    const [ctx] = await demandSpikeContexts([{ ...spikeHit, product: { id: null, sku: 'NOT-IN-CATALOG' } }])
    expect(ctx.product.id).toBeUndefined()
    expect(ctx.recommendation).toBeNull()
  })
})

describe('imbalance_detected', () => {
  it('builds the context and the Auto-rebalance template matches it', async () => {
    expect(triggerOf('Auto-rebalance across locations')).toBe('imbalance_detected')
    const [ctx] = await imbalanceContexts()
    expect(ctx.product).toEqual({ id: 'p2', sku: 'MOSS-BAG-GRN-12', abcClass: 'B' })
    expect(ctx.recommendation).toBeNull()
    expect(matchesAllConditions(conditionsOf('Auto-rebalance across locations'), ctx)).toBe(true)
  })
})

describe('the tick', () => {
  it('runs no detector when no rule listens for it', async () => {
    await withWorkspace(ws('ws-a'), () => runAutomationRuleEvaluatorOnce())
    expect(evaluated.filter((e) => e.trigger === 'demand_spike_detected' || e.trigger === 'imbalance_detected')).toHaveLength(0)
  })

  it('hands each detector hit to the rules once per business per day', async () => {
    db.ruleCounts = { demand_spike_detected: 1, imbalance_detected: 1 }
    const summary = await withWorkspace(ws('ws-a'), () => runAutomationRuleEvaluatorOnce())
    expect(summary).toContain('spike=1')
    expect(summary).toContain('imbalance=1')
    const spike = evaluated.find((e) => e.trigger === 'demand_spike_detected')!
    const imbalance = evaluated.find((e) => e.trigger === 'imbalance_detected')!
    expect(spike.context.product.id).toBe('p1')
    expect(matchesAllConditions(conditionsOf('Demand spike detection'), spike.context)).toBe(true)
    expect(matchesAllConditions(conditionsOf('Auto-rebalance across locations'), imbalance.context)).toBe(true)

    // The next tick of the same day: the same hits are not events again.
    evaluated.length = 0
    const again = await withWorkspace(ws('ws-a'), () => runAutomationRuleEvaluatorOnce())
    expect(again).toContain('spike=0')
    expect(again).toContain('imbalance=0')

    // Another business sees its own hits.
    await withWorkspace(ws('ws-b'), () => runAutomationRuleEvaluatorOnce())
    expect(evaluated.map((e) => e.trigger).sort()).toEqual(['demand_spike_detected', 'imbalance_detected'])
  })

  it('the preview path (Test, Claude) builds the same contexts and does not use up the day', async () => {
    const [spike] = (await replenishmentContextsFor('demand_spike_detected')) as any[]
    const [imb] = (await replenishmentContextsFor('imbalance_detected')) as any[]
    expect(spike.product.id).toBe('p1')
    expect(imb.imbalance.ratio).toBe(0.8)
    db.ruleCounts = { demand_spike_detected: 1, imbalance_detected: 1 }
    const summary = await withWorkspace(ws('ws-a'), () => runAutomationRuleEvaluatorOnce())
    expect(summary).toContain('spike=1')
    expect(summary).toContain('imbalance=1')
  })
})
