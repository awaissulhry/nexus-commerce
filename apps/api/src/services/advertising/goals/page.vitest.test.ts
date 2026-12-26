/** The page AI Advertising: what one goal shows, what stands with the plans, and that two currencies are never one sum. Pure; made-up names. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../db.js', () => ({ default: {} }))
import { daysBefore, earnedOf, earnsOf, pageOf, type GoalFacts, type GoalRow, type PlanRow } from './page.js'

/** What a product sold in 30 days, the tax inside, and what it cost. */
const sold = (id: string, grossCents: number, costsCents: number, taxCents: number | null, on = false) => [id, { sold: { id, grossCents, leftCents: grossCents - costsCents, taxCents, on, counts: 'without_tax' as const } }] as const

const AT = new Date('2026-06-20T10:00:00Z'), Q = { from: '2026-06-01', to: '2026-06-10', markets: null }
const goal = (over: Partial<GoalRow> = {}): GoalRow => ({ id: 'g1', name: 'Lamp Italy', aiTarget: 'IMPRESSION', budgetMode: 'STRICT', totalBudgetCents: null, products: [{ productId: 'lamp', name: 'Lamp', budgetCents: 700 }, { productId: 'cup', budgetCents: 300 }], status: 'ACTIVE', marketplace: 'IT', campaignIds: [{ id: 'c1', role: 'AUTO' }, { id: 'c2', role: 'PERF' }], planId: 'p1', materializedAt: new Date('2026-06-01T08:00:00Z'), targetAcosPct: 30, bidMinCents: 5, bidMaxCents: 90, createdAt: new Date('2026-05-31T08:00:00Z'), updatedAt: AT, ...over })
const plan = (over: Partial<PlanRow> = {}): PlanRow => ({ id: 'p1', name: 'Lamp Italy', marketplace: 'IT', autonomy: 'SUGGEST', enabled: true, campaignIds: ['c1', 'c2'], linkedRuleIds: [{ module: 'harvest', ruleId: 'r1' }, { module: 'negate', ruleId: 'r2' }], guardrails: {}, lastEvaluatedAt: AT, createdAt: new Date('2026-06-01T08:00:00Z'), ...over })
const campaign = (id: string, over = {}) => [id, { id, name: `Lamp ${id}`, status: 'ENABLED', budgetCents: 500, currency: 'EUR', there: true, ...over }] as const
const day = (id: string, d: string, spend: number, sales: number) => ({ id, day: d, spend, sales, orders: 1, clicks: 10, views: 100 })
const facts = (over: Partial<GoalFacts> = {}): GoalFacts => ({
  goals: [goal()], plans: [plan()], campaigns: new Map([campaign('c1'), campaign('c2')]), rules: new Map([['r1', { id: 'r1', name: 'Find', enabled: true, dryRun: true, autonomyLevel: 'PROPOSE' }], ['r2', { id: 'r2', name: 'Block', enabled: true, dryRun: true, autonomyLevel: 'AUTO' }]]),
  now: [day('c1', '2026-06-01', 100, 400), day('c2', '2026-06-02', 300, 600), day('c1', '2026-06-02', 100, 0)], before: [day('c1', '2026-05-25', 50, 100)], answers: new Map([['p1', { looks: 12, done: 0, week: 0 }]]), byRule: new Map([['r2', 3]]), earns: new Map([sold('lamp', 90_000, 45_000, 15_000), sold('cup', 10_000, 9_000, 1_000)]), currencies: new Map([['IT', 'EUR'], ['UK', 'GBP']]), ...over,
})

describe('one goal', () => {
  const line = pageOf(facts(), Q, AT).goals[0]!
  it('its numbers are the sum of its campaigns, and its last day is measured against the budgets that run', () => {
    expect([line.numbers.spendCents, line.numbers.salesCents, line.numbers.acosPct, line.budget]).toEqual([500, 1000, 50, { nowCents: 1000, goalCents: 1000, shared: false, usedPct: 40 }])
  })
  it('a paused campaign gives no budget', () => expect(pageOf(facts({ campaigns: new Map([campaign('c1'), campaign('c2', { status: 'PAUSED' })]) }), Q, AT).goals[0]!.budget.nowCents).toBe(500))
  it('🔴 a rule that a person set on Auto works alone, also while the goal asks', () => expect([line.mode, line.rules.map((r) => [r.does, r.alone]), line.changes7d]).toEqual(['ASK', [['harvest', false], ['negate', true]], 3]))
  it('says how far the test before Auto is, what its aim really works at, and the biggest step of a bid', () => expect([line.test, line.factor, line.stepPct, pageOf(facts({ plans: [plan({ guardrails: { rampPct: 12 } })] }), Q, AT).goals[0]!.stepPct]).toEqual([{ days: 19, ofDays: 14, looks: 12, ofLooks: 10, done: 0, ofDone: 1 }, 1.6, 40, 12]))
  it('what the ads left: the product that sells more counts more, minus what the ads cost', () => { expect(line.earns).toBeCloseTo(0.46); expect(line.earnedCents).toBe(-40) })
  it('a campaign that Amazon has not taken: a part is missing; without a start: a draft', () => {
    expect(pageOf(facts({ campaigns: new Map([campaign('c1'), campaign('c2', { there: false })]) }), Q, AT).goals[0]!.state).toBe('part')
    expect(pageOf(facts({ goals: [goal({ planId: null, campaignIds: [], materializedAt: null })] }), Q, AT).goals[0]).toMatchObject({ state: 'draft', mode: 'OFF', test: null })
  })
  it('🔴 the limits are the ones it works with: the plan can have others than the goal', () => {
    const of = (guardrails: object, over: Partial<GoalRow> = {}) => { const l = pageOf(facts({ goals: [goal({ targetAcosPct: 30, bidMinCents: 10, bidMaxCents: 120, ...over })], plans: [plan({ guardrails })] }), Q, AT).goals[0]!; return [l.targetPct, l.minBidCents, l.maxBidCents] }
    expect([of({ targetAcosPct: 18, bidMinCents: 5, bidMaxCents: 40 }), of({}), of({ targetAcosPct: 30, bidMinCents: 5, bidMaxCents: 300 }, { targetAcosPct: null, bidMinCents: null, bidMaxCents: null }), of({ bidMaxCents: 40 }, { bidMaxCents: null })]).toEqual([[18, 5, 40], [30, 10, 120], [null, null, null], [30, 10, 40]])
  })
  it('off by the plan is off', () => expect(pageOf(facts({ plans: [plan({ enabled: false, autonomy: 'AUTO' })] }), Q, AT).goals[0]!.mode).toBe('OFF'))
})
describe('the plans without a goal', () => {
  it('🔴 a plan that no goal names stands there, and the plan of an archived goal only while it is on', () => {
    const two = [plan({ id: 'wizard', name: 'Cup set', autonomy: 'AUTO', guardrails: { maxDailySpendCents: 5000 } }), plan()]
    expect(pageOf(facts({ plans: two }), Q, AT).plans).toMatchObject([{ planId: 'wizard', mode: 'AUTO', dayLimitCents: 5000 }])
    const gone = facts({ goals: [goal({ status: 'ARCHIVED' })] })
    expect([pageOf(gone, Q, AT).plans.length, pageOf(gone, Q, AT).archived, pageOf({ ...gone, plans: [plan({ enabled: false })] }, Q, AT).plans.length]).toEqual([1, 1, 0])
  })
})
describe('a rule of a goal that is gone', () => {
  const made = (id: string, over = {}) => ({ id, name: id, enabled: true, dryRun: true, autonomyLevel: 'PROPOSE', trigger: 'SEARCH_TERM_CONVERTING', actions: [], scopeMarketplace: 'IT', ...over })
  it('🔴 on, and named by no plan: it stands on the page; the two of a plan do not, nor one of another market', () => {
    const rows = [made('r1'), made('r2'), made('x1'), made('x2', { trigger: 'SEARCH_TERM_WASTING' }), made('x3', { trigger: 'SCHEDULE', actions: [{ mode: 'negative' }], scopeMarketplace: null, dryRun: false, autonomyLevel: 'AUTO' }), made('x4', { scopeMarketplace: 'DE' })]
    expect(pageOf(facts({ made: rows }), { ...Q, markets: ['IT'] }, AT).lost).toMatchObject([{ id: 'x1', does: 'harvest', alone: false }, { id: 'x2', does: 'negate' }, { id: 'x3', does: 'negate', alone: true }])
    expect(pageOf(facts({ made: rows.slice(0, 2) }), Q, AT)).not.toHaveProperty('lost')
  })
})
describe('all together', () => {
  it('🔴 two currencies are two sums; a draft counts nowhere', () => {
    const p = pageOf(facts({ goals: [goal(), goal({ id: 'g2', marketplace: 'UK', campaignIds: [{ id: 'c3', role: 'AUTO' }], planId: 'p2' }), goal({ id: 'g3', planId: null, campaignIds: [] })], plans: [plan(), plan({ id: 'p2', marketplace: 'UK' })], campaigns: new Map([campaign('c1'), campaign('c2'), campaign('c3')]), now: [...facts().now, day('c3', '2026-06-02', 900, 1000)] }), Q, AT)
    expect(p.totals.map((t) => [t.currency, t.now.spendCents, t.before.spendCents])).toEqual([['GBP', 900, 0], ['EUR', 500, 50]])
    expect(p.through).toBe('2026-06-02')
  })
  it('only the markets asked for', () => expect(pageOf(facts(), { ...Q, markets: ['DE'] }, AT).goals).toEqual([]))
})
it('the days before are as many, and end the day before', () => expect(daysBefore(Q)).toEqual({ from: '2026-05-22', to: '2026-05-31', days: 10 }))
it('without a known cost nobody says what the ads left', () => { expect(earnsOf(['x'], new Map())).toBeNull(); expect(earnedOf({ spendCents: 1, salesCents: 2 }, null)).toBeNull() })
it('what a sale leaves, of all its products by what each sold: the number in force, and both beside it', () => {
  // 900.00 with 100.00 of tax inside and costs of 480.00, and 100.00 with 10.00 of tax and costs of 105.00: the cup loses 15.00.
  const of = (on: boolean, tax: number | null = 10_000) => earnsOf(['lamp', 'cup'], new Map([sold('lamp', 90_000, 48_000, tax, on), sold('cup', 10_000, 10_500, 1_000, on)]))!
  expect(of(false)).toEqual({ today: 0.42, withoutTax: expect.closeTo(0.3427, 4), inForce: 0.42, held: 'off', loses: 1 }); expect(of(true)).toMatchObject({ inForce: expect.closeTo(0.3427, 4), held: null }); expect(of(true, null)).toMatchObject({ withoutTax: null, held: 'no_rate' })
})
