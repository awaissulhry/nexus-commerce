/** The AI goal: the target, what holds it, what is sent, what a goal that runs can change. Made-up names. */
import { describe, expect, it } from 'vitest'
import { AIMS, bidsSay, byRole, changesOf, copyOf, dayOf, fillBudgets, fromGoal, goalBody, goalStart, goalStops, movedSays, ownStops, planTags, sentForm, startSays, targetFor, type GoalForm, type Planned, type Scaffold, type WireDetail } from './goal'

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
describe('the first bids stand inside of the limits', () => {
  const camp = (setLabel: string, o: Partial<Planned> = {}): Planned => ({ setLabel, role: 'AUTO', name: setLabel, budgetCents: 100, seeds: [], autoGroups: [], productTargets: [], negativeKeywords: [], negativeAsins: [], ...o })
  const line = (o: object = {}) => ({ side: 'max' as const, fromCents: 75, toCents: 70, place: 'market' as const, label: 'Italy', ...o })
  const held = (o: object = {}) => ({ campaigns: [camp('A')], startHeld: [line(o)] }), NAMES: Record<string, string> = { A: 'Red lamp', B: 'Blue lamp', C: 'Green lamp', D: 'Old lamp', E: 'New lamp' }, named = (x: string) => NAMES[x] ?? x
  it('says which limit it was and what it moved', () => {
    expect(startSays(held(), 'Italy', 'EUR')).toEqual(['The first bids are €0.70 at most, not €0.75: that is your highest bid for Italy.'])
    expect(startSays(held({ place: 'portfolio', label: 'Lamps' }), 'Italy', 'EUR')[0]).toMatch(/that is your highest bid for the portfolio “Lamps”\.$/); expect(startSays(held({ place: 'goal' }), 'Italy', 'EUR')[0]).toMatch(/that is the highest bid of this goal\.$/)
    expect(startSays(held({ side: 'min', fromCents: 10, toCents: 25 }), 'Italy', 'EUR')).toEqual(['The first bids are lifted to your lowest bid for Italy: €0.25, not €0.10.'])
  })
  it('🔴 a budget for each product: which limit held which product, the same limit once', () => {
    const two = { campaigns: [camp('A'), camp('A'), camp('B')], startHeld: [line({ side: 'min', fromCents: 40, toCents: 60, place: 'product', label: 'Red lamp', of: 'A' }), line({ fromCents: 83, toCents: 30, place: 'line', label: 'Blue lamps', of: 'B' })] }
    expect(startSays(two, 'Italy', 'EUR', named)).toEqual(['Red lamp: the first bids are lifted to your lowest bid for the product “Red lamp”: €0.60, not €0.40.', 'Blue lamp: the first bids are €0.30 at most, not €0.83: that is your highest bid for the product “Blue lamps”.'])
    const sets = ['A', 'B', 'C', 'D', 'E'], all = (of: string[]) => startSays({ campaigns: sets.map((x) => camp(x)), startHeld: of.map((x, i) => line({ of: x, fromCents: 75 + i })) }, 'Italy', 'EUR', named)
    expect(all(sets)).toEqual(['The first bids are €0.70 at most, not €0.79: that is your highest bid for Italy.'])
    expect([all(['A', 'B'])[0], all(['A', 'B', 'C', 'D'])[0]].map((x) => x!.split(':')[0])).toEqual(['Red lamp and Blue lamp', 'Red lamp, Blue lamp and 2 more'])
  })
  it('one budget for all: the limit of one product holds all, and that is said', () => {
    const shared = (o: object) => startSays({ campaigns: [camp('Shared', { products: [{}, {}] })], startHeld: [line({ of: null, ...o })] }, 'Italy', 'EUR')[0]
    expect(shared({ toCents: 30, place: 'product', label: 'Blue lamp' })).toBe('The first bids are €0.30 at most, not €0.75: that is your highest bid for the product “Blue lamp”. All products share these campaigns, so it holds all of them.')
    expect(shared({})).toBe('The first bids are €0.70 at most, not €0.75: that is your highest bid for Italy.')
  })
  const cross = (of: string | null, o: object = {}) => ({ of, max: { toCents: 30, place: 'product' as const, label: 'Blue lamp', ...o }, min: { toCents: 60, place: 'market' as const, label: 'Italy', ...o } })
  it('🔴 a lowest bid over a highest one: the highest counts, and the page says that they do not fit', () => {
    expect(startSays({ campaigns: [camp('A')], crossed: [cross(null)] }, 'Italy', 'EUR')).toEqual(['Your lowest bid for Italy, €0.60, does not fit with your highest bid for the product “Blue lamp”, €0.30: the highest one counts.'])
    expect(startSays({ campaigns: [camp('A'), camp('B')], crossed: [cross('B')] }, 'Italy', 'EUR', named)[0]).toMatch(/^Blue lamp: your lowest bid for Italy, €0\.60, does not fit/)
    expect(startSays({ campaigns: [camp('A')], crossed: [cross(null, { toCents: undefined })] }, 'Italy', 'EUR')).toEqual(['Your lowest bid for Italy does not fit with your highest bid for the product “Blue lamp”: the highest one counts.'])
  })
  it('🔴 beside the number of a campaign: lifted, or held, and when two limits do not fit', () => {
    const top = camp('A', { held: [line()] }), say = (c: Planned, x: ReturnType<typeof cross>[] = []) => movedSays(c, x, 'EUR')
    expect([say(camp('A')), say(camp('A', { held: [line({ side: 'min' })] })), say(top)]).toEqual([null, 'Lifted to your lowest bid', 'Held at your highest bid'])
    expect(say(camp('A', { held: [line(), line({ side: 'min' })] }))).toBe('Held at your highest bid, lifted to your lowest bid')
    expect([say(top, [cross(null)]), say(top, [cross('A')]), say(top, [cross('B')])]).toEqual(['Held at your highest bid €0.30. Your lowest bid €0.60 does not fit with it.', 'Held at your highest bid €0.30. Your lowest bid €0.60 does not fit with it.', 'Held at your highest bid'])
    expect(say(camp('A'), [cross('A')])).toBe('Your lowest bid €0.60 does not fit with your highest bid €0.30.')
    expect(say(top, [cross('A', { toCents: undefined })])).toBe('Held at your highest bid. Your lowest bid does not fit with it.')
  })
  const plan = (o: object = {}): Scaffold => ({ campaigns: [camp('A', { seeds: [{ text: 'lamp', bidCents: 45 }, { text: 'light', bidCents: 70 }] }), camp('B')], rules: [], guardrails: { targetAcosPct: 30, bidMinCents: 5, bidMaxCents: 300 }, totalDailyBudgetCents: 900, warnings: [], ...o })
  it('over the campaigns: the later bids are not promised past a limit of the person', () => {
    expect(planTags(plan(), 'EUR')).toEqual(['Target ACoS 30%', 'At most €9.00 a day', 'Later bids €0.05 to €3.00'])
    expect([planTags(plan({ startHeld: [line()] }), 'EUR')[2], planTags(plan({ crossed: [cross(null)] }), 'EUR')[2], planTags(plan({ startHeld: [line({ place: 'goal' })] }), 'EUR')[2]]).toEqual(['Later bids €0.05 to €3.00, inside of your limits', 'Later bids €0.05 to €3.00, inside of your limits', 'Later bids €0.05 to €3.00'])
  })
  it('🔴 without the right to see money there is no number at all, and never "NaN"', () => {
    const blind = plan({ campaigns: [camp('A', { budgetCents: undefined, seeds: [{ text: 'lamp' }], autoGroups: [{ key: 'CLOSE_MATCH' }], productTargets: ['B0TESTONE1'] }), camp('B', { budgetCents: undefined })], guardrails: {}, totalDailyBudgetCents: undefined })
    expect([byRole(blind), planTags(blind, 'EUR'), bidsSay(blind.campaigns[0]!, 'EUR')]).toEqual([[{ role: 'AUTO', sets: 2, cents: null, n: 1 }], [], ''])
    expect([byRole(plan())[0]!.cents, bidsSay(plan().campaigns[0]!, 'EUR'), bidsSay(camp('A', { productTargets: ['B0TESTONE1'], startBidCents: 30, autoGroups: [{ key: 'x', bidEur: 0.3 }] }), 'EUR')]).toEqual([200, ', €0.45 to €0.70', ', €0.30'])
  })
  it('without the right to see money it says it without an amount; nothing moved, nothing said', () => {
    expect(startSays(held({ fromCents: undefined, toCents: undefined }), 'Italy', 'EUR')).toEqual(['The first bids are held at your highest bid for Italy.']); expect(startSays(held({ side: 'min', fromCents: undefined, toCents: undefined }), 'Italy', 'EUR')).toEqual(['The first bids are lifted to your lowest bid for Italy.']); expect([startSays({ campaigns: [], startHeld: [] }, 'Italy', 'EUR'), startSays(null, 'Italy', 'EUR')]).toEqual([[], []])
  })
})
