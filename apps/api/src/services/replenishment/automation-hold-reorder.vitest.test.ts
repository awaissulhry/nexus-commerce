/**
 * RP-5c / RP-5d — the Overstock protection template really holds (ReplenishmentRule.autoTriggerEnabled = false for the
 * SKU, audited; nothing in a dry run), and the Auto-disposal template checks ABC class D + 365 days without movement.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Rule = { id: string; productId: string; autoTriggerEnabled: boolean }

const s = vi.hoisted(() => ({
  rules: [] as Rule[],
  upserts: [] as Array<{ where: unknown; create: Record<string, unknown>; update: Record<string, unknown> }>,
  audits: [] as Array<Record<string, any>>,
}))

vi.mock('../../db.js', () => ({
  default: {
    replenishmentRule: {
      findUnique: vi.fn(async ({ where }: { where: { workspace_productId: { productId: string } } }) => {
        const r = s.rules.find((x) => x.productId === where.workspace_productId.productId)
        return r ? { id: r.id, autoTriggerEnabled: r.autoTriggerEnabled } : null
      }),
      upsert: vi.fn(async (args: { where: { workspace_productId: { productId: string } }; create: any; update: any }) => {
        s.upserts.push(args)
        let r = s.rules.find((x) => x.productId === args.where.workspace_productId.productId)
        if (r) Object.assign(r, args.update)
        else s.rules.push((r = { id: `rule-${s.rules.length + 1}`, autoTriggerEnabled: true, ...args.create }))
        return { id: r!.id }
      }),
    },
  },
}))
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async (row: Record<string, unknown>) => { s.audits.push(row) }) } }))

import { ACTION_HANDLERS, matchesAllConditions, type Condition } from '../automation-rule.service.js'
import { TEMPLATES } from '../automation-rule-templates.service.js'
import { OPS_DOMAIN_SPECS } from '../automation/ops-rule-save.service.js'
import { buildCronTickContext, buildRecContext } from '../../jobs/automation-rule-evaluator.job.js'
import { HOLD_AUTO_REORDER_AUDIT_ACTION } from './automation-hold-reorder.service.js'

const template = (name: string) => TEMPLATES.find((t) => t.name === name)!
const overstockCtx = {
  product: { id: 'p1', sku: 'SKU-1', daysOfStockLeft: 220, velocityTrend: -0.3 },
  recommendation: { id: 'rec-9' },
}
const hold = (dryRun: boolean, ctx: unknown = overstockCtx) =>
  ACTION_HANDLERS.hold_auto_reorder({ type: 'hold_auto_reorder', tag: 'OVERSTOCK_PAUSE' }, ctx, { dryRun, ruleId: 'rule-over' })

beforeEach(() => {
  s.rules = []
  s.upserts = []
  s.audits = []
})

describe('Overstock protection holds auto-reorder (RP-5c)', () => {
  it('the template acts with hold_auto_reorder, no longer log_only, and a replenishment rule may carry it', () => {
    const t = template('Overstock protection')
    expect((t.actions as Array<{ type: string }>).map((a) => a.type)).toEqual(['hold_auto_reorder', 'notify'])
    expect(OPS_DOMAIN_SPECS.replenishment.actions).toContain('hold_auto_reorder')
    const ctx = buildRecContext({
      rec: { id: 'rec-9', productId: 'p1', sku: 'SKU-1', urgency: 'LOW', needsReorder: false, daysOfStockLeft: 220, reorderQuantity: 0, unitCostCents: 100, landedCostPerUnitCents: null },
      product: { id: 'p1', sku: 'SKU-1', abcClass: 'C' },
      facts: { velocityTrend: -0.3, daysOfHistory: 400 },
      supplier: null,
    })
    expect(matchesAllConditions(t.conditions as Condition[], ctx)).toBe(true)
  })

  it('live: an existing rule gets autoTriggerEnabled=false and one audit row', async () => {
    s.rules = [{ id: 'rule-1', productId: 'p1', autoTriggerEnabled: true }]
    const r = await hold(false)
    expect(r).toMatchObject({ ok: true, output: { held: true, replenishmentRuleId: 'rule-1', createsRule: false } })
    expect(s.rules[0].autoTriggerEnabled).toBe(false)
    expect(s.audits).toHaveLength(1)
    expect(s.audits[0]).toMatchObject({
      entityType: 'ReplenishmentRule',
      entityId: 'rule-1',
      action: HOLD_AUTO_REORDER_AUDIT_ACTION,
      before: { autoTriggerEnabled: true },
      after: { autoTriggerEnabled: false },
      metadata: { actor: 'automation:rule-over', automationRuleId: 'rule-over', productId: 'p1', recommendationId: 'rec-9', tag: 'OVERSTOCK_PAUSE' },
    })
  })

  it('live: no rule row yet → one is created held, keyed on the business + product', async () => {
    const r = await hold(false)
    expect(r.ok).toBe(true)
    expect(s.upserts[0].create).toEqual({ productId: 'p1', autoTriggerEnabled: false })
    expect(s.upserts[0].update).toEqual({ autoTriggerEnabled: false })
    expect(s.upserts[0].where).toHaveProperty('workspace_productId')
    expect(s.audits[0].metadata.createdRule).toBe(true)
  })

  it('dry run: reports the hold and writes nothing (no rule, no audit)', async () => {
    s.rules = [{ id: 'rule-1', productId: 'p1', autoTriggerEnabled: true }]
    const r = await hold(true)
    expect(r).toMatchObject({ ok: true, output: { dryRun: true, wouldHold: { productId: 'p1', autoTriggerEnabled: { from: true, to: false } } } })
    expect(s.upserts).toHaveLength(0)
    expect(s.audits).toHaveLength(0)
    expect(s.rules[0].autoTriggerEnabled).toBe(true)
  })

  it('already held: skipped, nothing written again', async () => {
    s.rules = [{ id: 'rule-1', productId: 'p1', autoTriggerEnabled: false }]
    const r = await hold(false)
    expect(r).toMatchObject({ ok: true, output: { skipped: true, reason: 'ALREADY_HELD' } })
    expect(s.upserts).toHaveLength(0)
    expect(s.audits).toHaveLength(0)
  })

  it('no product in the context: refused', async () => {
    const r = await hold(false, { recommendation: { id: 'rec-9' } })
    expect(r).toMatchObject({ ok: false, error: 'No product.id in context' })
    expect(s.upserts).toHaveLength(0)
  })
})

describe('Auto-disposal checks class D + 365 days without movement (RP-5d)', () => {
  const disposal = template('Auto-disposal dead stock')
  const tick = (abcClass: string | null, daysSinceLastMovement: number | undefined) =>
    buildCronTickContext({ product: { id: 'p1', sku: 'SKU-1', abcClass }, rec: undefined, facts: { velocityTrend: undefined, daysOfHistory: undefined, daysSinceLastMovement, forecastedDemand90d: undefined } })

  it('the conditions are exactly abcClass = D and daysSinceLastMovement ≥ 365', () => {
    expect(disposal.trigger).toBe('cron_tick')
    expect(disposal.conditions).toEqual([
      { field: 'product.abcClass', op: 'eq', value: 'D' },
      { field: 'product.daysSinceLastMovement', op: 'gte', value: 365 },
    ])
  })

  it('matches a class D SKU still 400 days without movement, even with no forecast row', () => {
    expect(matchesAllConditions(disposal.conditions as Condition[], tick('D', 400))).toBe(true)
  })

  it('does not match class C, 300 days, or an unknown last movement', () => {
    expect(matchesAllConditions(disposal.conditions as Condition[], tick('C', 400))).toBe(false)
    expect(matchesAllConditions(disposal.conditions as Condition[], tick('D', 300))).toBe(false)
    expect(matchesAllConditions(disposal.conditions as Condition[], tick('D', undefined))).toBe(false)
    expect(matchesAllConditions(disposal.conditions as Condition[], tick(null, 400))).toBe(false)
  })
})
