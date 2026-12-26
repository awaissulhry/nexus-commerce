/**
 * The two rules of a goal are made once. Two people press "Ask me", or one does while the look of every 15 minutes runs: each read a plan
 * without rules, each made two, and the two that no plan named stayed on and asked for ever. On PGlite with the production schema.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, gateMock, inside, OPEN, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))

const { changeProductGoal } = await import('./ai-product-goal.service.js'), { syncLinkedRules } = await import('./autopilot/coordination.js'), { readGoals } = await import('./goals/page.js')
type Row = Record<string, any>
const goal = () => inside(async () => {
  const d = db(); for (const t of [d.adsRuleSuggestion, d.autopilotDecision, d.adProductGoal, d.autopilotPlan, d.automationRule] as Row[]) await t.deleteMany({})
  await d.autopilotPlan.create({ data: { id: 'pl', name: 'Lamp', marketplace: 'IT', autonomy: 'OFF', campaignIds: ['c'], guardrails: {}, modules: {}, linkedRuleIds: [] } as never })
  await d.adProductGoal.create({ data: { id: 'go', name: 'Lamp', aiTarget: 'SALES', budgetMode: 'STRICT', marketplace: 'IT', products: [{ productId: 'lamp', budgetCents: 1000 }], campaignIds: [{ id: 'c', role: 'AUTO' }], planId: 'pl', status: 'ACTIVE' } as never })
})
const state = () => inside(async () => { const rules = await db().automationRule.findMany({ orderBy: { name: 'asc' } }), links = ((await db().autopilotPlan.findUniqueOrThrow({ where: { id: 'pl' } })).linkedRuleIds as Row[]).map((l) => l.ruleId); return { rules: rules.length, on: rules.filter((r: Row) => r.enabled).length, linked: rules.filter((r: Row) => links.includes(r.id)).length } })
const wait = (ms: number) => new Promise((d) => setTimeout(d, ms))

beforeAll(openWorld, 240_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); world.gate = () => OPEN; await goal() })

describe('the rules of a goal', () => {
  it('🔴 two people press "Ask me" at once, 12 rounds: two rules, both named by the plan; "Off" ends both', async () => {
    for (let k = 0; k < 12; k++) {
      await goal(); const ask = () => inside(() => changeProductGoal('go', { mode: 'SUGGEST' })); await Promise.all([ask(), wait(k * 3).then(ask)])
      expect(await state(), `round ${k}`).toEqual({ rules: 2, on: 2, linked: 2 })
      await inside(() => changeProductGoal('go', { mode: 'OFF' })); expect((await state()).on, `round ${k}`).toBe(0)
    }
  }, 120_000)
  it('🔴 one person, and the look that read the plan before them', async () => {
    const before = await inside(() => db().autopilotPlan.findUniqueOrThrow({ where: { id: 'pl' } }))
    await inside(() => changeProductGoal('go', { mode: 'SUGGEST' })); await inside(() => syncLinkedRules({ ...before, autonomy: 'SUGGEST' }))
    expect(await state()).toEqual({ rules: 2, on: 2, linked: 2 })
  })
  it('🔴 a rule that no plan names stands on the page, and goes away when it is off', async () => {
    await inside(() => changeProductGoal('go', { mode: 'SUGGEST' })); await inside(() => db().automationRule.create({ data: { id: 'alone', name: 'Autopilot · Negate — Old', domain: 'advertising', trigger: 'SEARCH_TERM_WASTING', enabled: true, dryRun: true, scopeMarketplace: 'IT', createdBy: 'autopilot', conditions: [], actions: [] } as never }))
    const q = { from: '2026-06-01', to: '2026-06-10', markets: null }
    expect((await inside(() => readGoals(q))).lost).toMatchObject([{ id: 'alone', does: 'negate', alone: false }])
    await inside(() => db().automationRule.update({ where: { id: 'alone' }, data: { enabled: false } })); expect((await inside(() => readGoals(q))).lost).toBeUndefined()
  })
})
