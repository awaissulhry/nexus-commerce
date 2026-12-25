/** The AI goal: the target, what holds it, what is sent, what a goal that runs can change. Made-up names. */
import { describe, expect, it } from 'vitest'
import { AIMS, byRole, changesOf, dayOf, fillBudgets, fromGoal, goalBody, goalStart, goalStops, targetFor, type GoalForm, type Planned, type WireDetail } from './goal'

const p = (id: string) => ({ id, name: `Alfa ${id}`, sku: id, asin: `B0ALFA000${id}`, imageUrl: null, parentId: null, stock: 1 })
const form = (o: Partial<GoalForm> = {}): GoalForm => ({ ...goalStart(), market: 'IT', group: 'Alfa', products: [p('1'), p('2')], budgets: { 1: '12', 2: '15' }, ...o }), ids = (o: Partial<GoalForm>) => goalStops(form(o), 'EUR').map((s) => s.id)

it('the target follows what a sale earns, and is a plain number without it', () => { expect((['earn', 'balance', 'grow'] as const).map((a) => targetFor(a, 0.51))).toEqual([33, 41, 48]); expect(targetFor('balance', null)).toBe(30); expect(targetFor('earn', 0.01)).toBe(5); expect(AIMS.seen.up).toBe(1.6) })
it('what holds it', () => {
  expect(ids({})).toEqual([]); expect(ids({ products: [], group: '', market: '' })).toEqual(['products', 'market', 'group']); expect(ids({ budgets: { 1: '12', 2: '0.5' } })).toEqual(['budgets']); expect(ids({ shared: true, total: '0' })).toEqual(['total']); expect(ids({ shared: true, total: '20', budgets: {} })).toEqual([])
  expect(ids({ acos: '4' })).toEqual(['acos']); expect(ids({ least: '0.04' })).toEqual(['least']); expect(ids({ least: '1', most: '0.9' })).toEqual(['most']); expect(ids({ most: '0.10' })).toEqual([]); expect(ids({ targets: ['jacket'] })).toEqual(['asins'])
})
it('is sent with its money, the target it shows, and no bidding type', () => {
  const b = goalBody(form({ words: ['alfa'], targets: ['b0rival001'], least: '0,10' }), 0.51, 'EUR')
  expect(b).toMatchObject({ aiTarget: 'SALES', budgetMode: 'STRICT', totalBudgetCents: null, products: [{ productId: '1', budgetCents: 1200 }, { budgetCents: 1500 }], targetAcosPct: 41, bidMinCents: 10, bidMaxCents: null, productTargets: ['B0RIVAL001'], marketplace: 'IT' }); expect(JSON.stringify(b)).not.toMatch(/bidding/i)
  expect(goalBody(form({ shared: true, total: '27' }), null, 'EUR')).toMatchObject({ budgetMode: 'SHARED', totalBudgetCents: 2700, targetAcosPct: 30 }); expect([dayOf(form(), 'EUR'), dayOf(form({ shared: true, total: '27' }), 'EUR')]).toEqual([2700, 2700])
})
it('the idea fills only a budget that nobody wrote', () => { const i = [{ asin: 'B0ALFA0001', hasHistory: true, daysWithSpend: 3, windowDays: 30, lowCents: 400, highCents: 900 }, { asin: 'B0ALFA0002', hasHistory: false, daysWithSpend: 0, windowDays: 30, lowCents: 100, highCents: 100 }]; expect(fillBudgets(form({ budgets: { 1: '' } }), i, 'EUR')).toEqual({ 1: '', 2: '1.00' }); expect(fillBudgets(form(), i, 'EUR')).toBeNull() })
it('the campaigns by role', () => { const c = (role: Planned['role'], cents: number): Planned => ({ setLabel: 'x', role, name: role, budgetCents: cents, seeds: [{ text: 'a', bidCents: 1 }], autoGroups: [], productTargets: [], negativeKeywords: [], negativeAsins: [] }); expect(byRole({ campaigns: [c('AUTO', 100), c('PERF', 200), c('AUTO', 300)], rules: [], guardrails: { targetAcosPct: 1, bidMinCents: 1, bidMaxCents: 1 }, totalDailyBudgetCents: 600, warnings: [] })).toEqual([{ role: 'AUTO', sets: 2, cents: 400, n: 1 }, { role: 'PERF', sets: 1, cents: 200, n: 1 }]); expect(byRole(null)).toEqual([]) })
describe('a goal that runs', () => {
  const d: WireDetail = { goal: { id: 'g', name: 'Alfa', aiTarget: 'ROAS', budgetMode: 'STRICT', totalBudgetCents: null, products: [{ productId: '1', asin: 'B0A', budgetCents: 1200 }], seedKeywords: ['a'], excludeKeywords: [], productTargets: [], excludeAsins: [], marketplace: 'IT', portfolioId: null, targetAcosPct: 26, bidMinCents: null, bidMaxCents: 150, status: 'ACTIVE' }, campaigns: [], plan: { id: 'pl', autonomy: 'SUGGEST', enabled: true } }
  it('opens with its numbers; without a change nothing is sent', () => { const f = fromGoal(d, 'EUR'); expect(f).toMatchObject({ aim: 'earn', acos: '26', least: '', most: '1.50', budgets: { 1: '12.00' }, ask: true }); expect(changesOf(f, f, 'EUR')).toEqual({}) })
  it('only what is different goes', () => { const f = fromGoal(d, 'EUR'); expect(changesOf(f, { ...f, group: 'Beta', aim: 'grow', acos: '40', most: '', ask: false }, 'EUR')).toEqual({ name: 'Beta', aiTarget: 'SALES', targetAcosPct: 40, bidMaxCents: null, mode: 'OFF' }) })
})
