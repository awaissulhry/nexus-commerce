/** The AI goal: the target, what holds it, what is sent, what a goal that runs can change. Made-up names. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AIMS, byRole, changesOf, copyOf, dayOf, fillBudgets, fromGoal, goalBody, goalStart, goalStops, overMost, ownStops, sentForm, overSays, PLAIN_BID, targetFor, type GoalForm, type Planned, type WireDetail } from './goal'

const p = (id: string) => ({ id, name: `Alfa ${id}`, sku: id, asin: `B0ALFA000${id}`, imageUrl: null, parentId: null, stock: 1 })
const form = (o: Partial<GoalForm> = {}): GoalForm => ({ ...goalStart(), market: 'IT', group: 'Alfa', products: [p('1'), p('2')], budgets: { 1: '12', 2: '15' }, ...o }), ids = (o: Partial<GoalForm>) => goalStops(form(o), 'EUR').map((s) => s.id)

it('the target follows what a sale earns, and is a plain number without it', () => { expect((['earn', 'balance', 'grow'] as const).map((a) => targetFor(a, 0.51))).toEqual([25, 35, 51]); expect(targetFor('balance', null)).toBe(30); expect(targetFor('earn', 0.01)).toBe(5); expect(AIMS.seen.up).toBe(1.6) })
it('what holds it', () => {
  expect(ids({})).toEqual([]); expect(ids({ products: [], group: '', market: '' })).toEqual(['products', 'market', 'group']); expect(ids({ budgets: { 1: '12', 2: '0.5' } })).toEqual(['budgets']); expect(ids({ shared: true, total: '0' })).toEqual(['total']); expect(ids({ shared: true, total: '20', budgets: {} })).toEqual([])
  expect(ids({ acos: '4' })).toEqual(['acos']); expect(ids({ least: '0.04' })).toEqual(['least']); expect(ids({ least: '1', most: '0.9' })).toEqual(['most']); expect(ids({ most: '0.10' })).toEqual([]); expect(ids({ targets: ['jacket'] })).toEqual(['asins'])
})
it('is sent with its money, the target it shows, and no bidding type', () => {
  const b = goalBody(form({ words: ['alfa'], targets: ['b0rival001'], least: '0,10' }), 0.51, 'EUR')
  expect(b).toMatchObject({ aiTarget: 'SALES', budgetMode: 'STRICT', totalBudgetCents: null, products: [{ productId: '1', budgetCents: 1200 }, { budgetCents: 1500 }], targetAcosPct: 35, bidMinCents: 10, bidMaxCents: null, productTargets: ['B0RIVAL001'], marketplace: 'IT' }); expect(JSON.stringify(b)).not.toMatch(/bidding/i)
  expect(goalBody(form({ shared: true, total: '27' }), null, 'EUR')).toMatchObject({ budgetMode: 'SHARED', totalBudgetCents: 2700, targetAcosPct: 30 }); expect([dayOf(form(), 'EUR'), dayOf(form({ shared: true, total: '27' }), 'EUR')]).toEqual([2700, 2700])
})
it('the idea fills only a budget that nobody wrote', () => { const i = [{ asin: 'B0ALFA0001', hasHistory: true, daysWithSpend: 3, windowDays: 30, lowCents: 400, highCents: 900 }, { asin: 'B0ALFA0002', hasHistory: false, daysWithSpend: 0, windowDays: 30, lowCents: 100, highCents: 100 }]; expect(fillBudgets(form({ budgets: { 1: '' } }), i, 'EUR')).toEqual({ 1: '', 2: '1.00' }); expect(fillBudgets(form(), i, 'EUR')).toBeNull() })
it('the campaigns by role', () => { const c = (role: Planned['role'], cents: number): Planned => ({ setLabel: 'x', role, name: role, budgetCents: cents, seeds: [{ text: 'a', bidCents: 1 }], autoGroups: [], productTargets: [], negativeKeywords: [], negativeAsins: [] }); expect(byRole({ campaigns: [c('AUTO', 100), c('PERF', 200), c('AUTO', 300)], rules: [], guardrails: { targetAcosPct: 1, bidMinCents: 1, bidMaxCents: 1 }, totalDailyBudgetCents: 600, warnings: [] })).toEqual([{ role: 'AUTO', sets: 2, cents: 400, n: 1 }, { role: 'PERF', sets: 1, cents: 200, n: 1 }]); expect(byRole(null)).toEqual([]) })
describe('a goal that runs', () => {
  const d: WireDetail = { goal: { id: 'g', name: 'Alfa', aiTarget: 'ROAS', budgetMode: 'STRICT', totalBudgetCents: null, products: [{ productId: '1', asin: 'B0A', budgetCents: 1200 }], seedKeywords: ['a'], excludeKeywords: [], productTargets: [], excludeAsins: [], marketplace: 'IT', portfolioId: null, targetAcosPct: 26, bidMinCents: null, bidMaxCents: 150, status: 'ACTIVE' }, campaigns: [], plan: { id: 'pl', autonomy: 'SUGGEST', enabled: true } }
  it('opens with its numbers; without a change nothing is sent', () => { const f = fromGoal(d, 'EUR'); expect(f).toMatchObject({ aim: 'earn', acos: '26', least: '', most: '1.50', budgets: { 1: '12.00' }, ask: true }); expect(changesOf(f, f, 'EUR')).toEqual({}) })
  it('🔴 a copy is a new goal: another name, it asks, it begins low, and it is not the goal that is kept', () => { expect(copyOf(d, 'EUR')).toMatchObject({ aim: 'earn', acos: '26', ask: true, startAt: 'low', kept: null, group: `${d.goal.name}, copy` }); expect(copyOf({ ...d, goal: { ...d.goal, name: 'Alfa, copy' } }, 'EUR').group).toBe('Alfa, copy') })
  it('🔴 the tax is not known: a new goal needs a number of the person\'s own and the tick; one that runs keeps its number without it', () => {
    const ids = (o: Partial<GoalForm>, was?: string) => ownStops({ market: 'IT', acos: '', sure: '', ...o }, true, was).map((x) => x.id); expect([ids({}), ids({ acos: '33' }), ids({ acos: '33', sure: 'IT 33' }), ids({ acos: '33', sure: 'DE 33' }), ids({ acos: '33' }, '33'), ids({ acos: '40' }, '33')]).toEqual([['acos'], ['sure'], [], ['sure'], [], ['sure']]); expect(ownStops({ market: 'IT', acos: '', sure: '' }, false)).toEqual([])
  })
  it('🔴 an aim that is closed is not sent: "Sell out" would work at 2.5 times the own number', () => {
    const f = form({ aim: 'sellout', acos: '30' }); expect(goalBody(sentForm(f, true), null, 'EUR')).toMatchObject({ aiTarget: 'SALES', targetAcosPct: 30 }); expect(goalBody(sentForm(f, false), 0.4, 'EUR')).toMatchObject({ aiTarget: 'LIQUIDATE' }); expect(f.aim).toBe('sellout')
  })
  it('🔴 a goal that is saved keeps its number: the numbers of a new goal do not reach it, whatever its products earn', () => {
    const old = { ...d, goal: { ...d.goal, targetAcosPct: 33 } }, f = fromGoal(old, 'EUR'); expect(f.acos).toBe('33'); expect(targetFor('earn', 0.51)).toBe(25); expect(goalBody(f, 0.51, 'EUR')).toMatchObject({ targetAcosPct: 33 }); expect(changesOf(f, f, 'EUR')).toEqual({}); expect(changesOf(f, { ...f, group: 'Beta' }, 'EUR')).toEqual({ name: 'Beta' })
  })
  it('only what is different goes', () => { const f = fromGoal(d, 'EUR'); expect(changesOf(f, { ...f, group: 'Beta', aim: 'grow', acos: '40', most: '', ask: false }, 'EUR')).toEqual({ name: 'Beta', aiTarget: 'SALES', targetAcosPct: 40, bidMaxCents: null, mode: 'OFF' }) })
})
describe('start bids above the highest bid', () => {
  const c = (o: Partial<Planned>): Planned => ({ setLabel: 'x', role: 'PERF', name: 'x', budgetCents: 1, seeds: [], autoGroups: [], productTargets: [], negativeKeywords: [], negativeAsins: [], ...o })
  const plan = (bidMaxCents: number) => ({ campaigns: [c({ seeds: [{ text: 'a', bidCents: 90 }, { text: 'b', bidCents: 40 }] }), c({ role: 'RESEARCH', seeds: [{ text: 'a', bidCents: 90 }, { text: 'b', bidCents: 40 }] }), c({ role: 'AUTO', name: 'y', autoGroups: [{ key: 'CLOSE_MATCH', bidEur: 0.75 }, { key: 'LOOSE_MATCH', bidEur: 0.49 }] }), c({ role: 'PAT', productTargets: ['B0RIVAL001'] })], rules: [], guardrails: { targetAcosPct: 30, bidMinCents: 5, bidMaxCents }, totalDailyBudgetCents: 1, warnings: [] })
  it('each one is counted once; at the limit is not above it', () => { expect(overMost(plan(60), 'EUR')).toEqual({ n: 3, top: 90, most: 60 }); expect(overMost(plan(75), 'EUR')).toEqual({ n: 1, top: 90, most: 75 }); expect(overMost(plan(90), 'EUR')).toBeNull(); expect(overMost(null, 'EUR')).toBeNull() })
  it('says what really happens: on "Ask me" nothing comes down before the yes, on "Off" nobody looks', () => {
    expect(overSays({ ask: true, startAt: 'full' })).toMatch(/after 15 clicks without one\. Nothing comes down before your yes/); expect(overSays({ ask: true, startAt: 'low' })).toMatch(/^They wait at the very low bid now/); expect(overSays({ ask: false, startAt: 'full' })).toMatch(/^On “Off” they stay/)
  })
  it('the numbers are the ones of the server', () => {
    const api = (f: string) => readFileSync(join(__dirname, '../../../../../../../api/src/services/advertising', f), 'utf8')
    expect(api('ai-goal-materialize.service.ts')).toContain(`const BASE_BID_EUR = ${PLAIN_BID / 100}`); expect(api('autopilot/modules.ts')).toMatch(/const PROVEN_LOSER_CLICKS = 15\b/)
  })
})
