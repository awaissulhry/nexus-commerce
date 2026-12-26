/**
 * "Off" of an AI goal stops everything of the goal, at once: its plan and the two rules that were made with it (new keywords, blocked
 * searches). Before, only the look of the plan every 15 minutes switched its rules, and that look leaves out a plan that is off: the
 * rules went on asking, and one that a person had set on Auto went on blocking. On again: they come back on Ask me, never on Auto.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const db = vi.hoisted(() => {
  const state = { goal: {} as Row, plan: {} as Row, rules: new Map<string, Row>(), asks: [] as Row[], decisions: [] as Row[] }
  /** The dial is NOT NULL in the database: an empty one is refused there, so also here. */
  const put = (r: Row, data: Row) => { if ('autonomyLevel' in data && typeof data.autonomyLevel !== 'string') throw new Error('autonomyLevel is NOT NULL'); return Object.assign(r, data) }
  const fits = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'in' in v ? v.in.includes(r[k]) : r[k] === v))
  return {
    state,
    adProductGoal: { findFirst: async () => state.goal, update: async ({ data }: Row) => Object.assign(state.goal, data) },
    autopilotPlan: { findUnique: async () => state.plan, update: async ({ data }: Row) => Object.assign(state.plan, data) },
    automationRule: {
      findUnique: async ({ where }: Row) => state.rules.get(where.id) ?? null, update: async ({ where, data }: Row) => put(state.rules.get(where.id)!, data), create: async () => { throw new Error('Off makes no rule') },
      updateMany: async ({ where, data }: Row) => { const hit = [...state.rules.values()].filter((r) => fits(r, where)); hit.forEach((r) => put(r, data)); return { count: hit.length } },
    },
    adsRuleSuggestion: { updateMany: async ({ where, data }: Row) => { const hit = state.asks.filter((r) => fits(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length } }, findMany: async () => [] },
    autopilotDecision: { updateMany: async ({ where, data }: Row) => { const hit = state.decisions.filter((d) => fits(d, where)); hit.forEach((d) => Object.assign(d, data)); return { count: hit.length } }, findFirst: async () => null, create: async () => ({}), createMany: async () => ({ count: 0 }), deleteMany: async ({ where }: Row) => { const n = state.decisions.length; state.decisions = state.decisions.filter((d) => !fits(d, where)); return { count: n - state.decisions.length } } },
  }
})
vi.mock('../../db.js', () => ({ default: db }))
import { archiveProductGoal, changeProductGoal, restoreProductGoal } from './ai-product-goal.service.js'
import { resolveAutonomy } from './ads-autonomy.js'

const rule = (id: string, over: Row = {}): Row => ({ id, name: `Goal ${id}`, enabled: true, dryRun: true, autonomyLevel: 'PROPOSE', actions: [{ type: 'harvest_and_negate', control: 'manual', sources: ['g1'], destinations: ['g2'] }], ...over })
beforeEach(() => {
  db.state.goal = { id: 'goal', name: 'Lamp Italy', status: 'ACTIVE', aiTarget: 'SALES', budgetMode: 'STRICT', totalBudgetCents: null, targetAcosPct: 28, bidMinCents: 5, bidMaxCents: 90, products: [{ productId: 'lamp', budgetCents: 1000 }], seedKeywords: [], excludeKeywords: [], productTargets: [], excludeAsins: [], marketplace: 'IT', portfolioId: null, planId: 'plan' }
  db.state.plan = { id: 'plan', name: 'Lamp Italy', marketplace: 'IT', goal: 'BALANCED', autonomy: 'SUGGEST', enabled: true, campaignIds: ['c1'], modules: {}, guardrails: {}, linkedRuleIds: [{ module: 'harvest', ruleId: 'find', syncedEnabled: true }, { module: 'negate', ruleId: 'block', syncedEnabled: true }] }
  // A person had set the blocking rule on Auto.
  db.state.rules = new Map([['find', rule('find')], ['block', rule('block', { dryRun: false, actions: [{ type: 'harvest_and_negate', control: 'automate', sources: ['g1'], destinations: [] }] })], ['other', rule('other')]])
  db.state.asks = [{ id: 'q1', ruleId: 'block', status: 'pending' }, { id: 'q2', ruleId: 'other', status: 'pending' }, { id: 'q3', ruleId: 'find', status: 'applied' }]
  // 'm1' is only the copy of a question of its rule, for the feed of the plan: the question itself stands in `asks`.
  db.state.decisions = [{ id: 'd1', planId: 'plan', status: 'PROPOSED', source: 'autopilot' }, { id: 'd2', planId: 'plan', status: 'APPLIED', source: 'autopilot' }, { id: 'm1', planId: 'plan', status: 'PROPOSED', source: 'rule-setting' }]
})
const now = (id: string) => { const r = db.state.rules.get(id)!; return [r.enabled, r.dryRun, r.actions[0].control] }

describe('Off of a goal', () => {
  it('🔴 stops its two rules at once, also the one that a person had set on Auto; no other rule', async () => {
    await changeProductGoal('goal', { mode: 'OFF' })
    expect([db.state.plan.autonomy, now('find'), now('block'), now('other')]).toEqual(['OFF', [false, true, 'manual'], [false, true, 'manual'], [true, true, 'manual']])
    // Where found keywords go was written by the start of the goal, and stays.
    expect(db.state.rules.get('find')!.actions[0]).toMatchObject({ sources: ['g1'], destinations: ['g2'] })
  })
  it('🔴 ends its open questions, and they can still be read; what was answered stays', async () => {
    await changeProductGoal('goal', { mode: 'OFF' })
    expect([db.state.asks.map((a) => a.status), db.state.decisions.map((d) => [d.id, d.status])]).toEqual([['expired', 'pending', 'applied'], [['d1', 'EXPIRED'], ['d2', 'APPLIED']]])
  })
  it('🔴 On again: both come back on Ask me, never on Auto', async () => {
    await changeProductGoal('goal', { mode: 'OFF' })
    await changeProductGoal('goal', { mode: 'SUGGEST' })
    expect([now('find'), now('block')]).toEqual([[true, true, 'manual'], [true, true, 'manual']])
  })
  it('🔴 also when a person had set Auto on the dial of the rule, which stands above its dry run', async () => {
    Object.assign(db.state.rules.get('block')!, { autonomyLevel: 'AUTO' })
    await changeProductGoal('goal', { mode: 'OFF' })
    await changeProductGoal('goal', { mode: 'SUGGEST' })
    expect(resolveAutonomy(db.state.rules.get('block') as never)).toBe('PROPOSE')
  })
  it('🔴 "Ask me" on a goal that worked alone makes its rules ask too', async () => {
    db.state.plan.autonomy = 'AUTO'; Object.assign(db.state.rules.get('block')!, { autonomyLevel: 'AUTO' })
    await changeProductGoal('goal', { mode: 'SUGGEST' })
    expect(resolveAutonomy(db.state.rules.get('block') as never)).toBe('PROPOSE')
  })
  it('back from the archive: off, and "Ask me" then switches its rules on with it', async () => {
    await archiveProductGoal('goal')
    await restoreProductGoal('goal')
    expect([db.state.goal.status, db.state.plan.autonomy, now('find')[0], now('block')[0]]).toEqual(['ACTIVE', 'OFF', false, false])
    await changeProductGoal('goal', { mode: 'SUGGEST' })
    expect([now('find'), now('block')]).toEqual([[true, true, 'manual'], [true, true, 'manual']])
  })
  it('a rule that a person had switched off stays off', async () => {
    db.state.rules.get('find')!.enabled = false
    await changeProductGoal('goal', { mode: 'OFF' })
    await changeProductGoal('goal', { mode: 'SUGGEST' })
    expect([now('find')[0], now('block')[0]]).toEqual([false, true])
  })
  it('a change of the name alone switches nothing', async () => { await changeProductGoal('goal', { name: 'Lamp Italy 2' }); expect(now('block')).toEqual([true, false, 'automate']) })
  it('🔴 an archived goal leaves no open question', async () => { await archiveProductGoal('goal'); expect([db.state.asks.map((a) => a.status), db.state.decisions.map((d) => d.status), now('block')[0]]).toEqual([['expired', 'pending', 'applied'], ['EXPIRED', 'APPLIED'], false]) })
})
