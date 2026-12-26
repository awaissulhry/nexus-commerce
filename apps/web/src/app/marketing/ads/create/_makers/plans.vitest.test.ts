/** The campaigns of a maker and the request that builds them. Every name is made up. */
import { describe, expect, it } from 'vitest'
import { addWords, amount, autoBid, bidWhy, dayCents, emptyPlans, fourName, fourPlans, goalStops, keptApart, launchBody, noRules, plan, planStops, renamed, startGoal, signed, typedWords, withStart, type Product } from './plans'

const product: Product = { id: 'p1', name: 'Alfa gloves', sku: 'ALF-1', asin: 'B000000001', imageUrl: null, parentId: null, stock: 4 }
const four = () => fourPlans('Alfa', '0.40', '5')
const body = (more: Partial<Parameters<typeof launchBody>[0]> = {}) => launchBody({ maker: 'quick', market: 'IT', group: ' Alfa ', portfolioId: '', products: [product], plans: four(), rules: withStart(noRules(), four()), goal: startGoal(), startAt: 'low', ...more })

describe('the request', () => {
  it('names the maker and the start the person chose, and never a bidding type', () => {
    const b = body()
    expect(b).toMatchObject({ maker: 'quick', startAt: 'low', market: 'IT', productGroupName: 'Alfa', products: [{ asin: 'B000000001', sku: 'ALF-1', productId: 'p1' }] })
    expect(b).not.toHaveProperty('portfolioId')
    expect(JSON.stringify(b)).not.toMatch(/bidding/i)
  })
  it('sends the four campaigns of Quick with their names, bids and budgets as typed', () => {
    expect(body().campaigns.map((c) => [c.id, c.name, c.adGroupName, c.kind, c.matchType, c.bidEur, c.budgetEur])).toEqual([
      ['q-auto', 'Alfa - Auto', 'Alfa - Auto Ad Group', 'auto', 'Auto', 0.4, 5], ['q-research', 'Alfa - Research', 'Alfa - Research Ad Group', 'keyword', 'Broad', 0.4, 5],
      ['q-performance', 'Alfa - Performance', 'Alfa - Performance Ad Group', 'keyword', 'Exact', 0.4, 5], ['q-product-target', 'Alfa - Product Target', 'Alfa - Product Target Ad Group', 'pat', 'PAT', 0.4, 5],
    ])
  })
  it('an automatic group follows the start bid until it has its own', () => {
    const p = four()[0]!
    expect(p.auto.map((g) => autoBid(g, p.bid))).toEqual([0.4, 0.26, 0.44, 0.24])
    expect(autoBid({ key: 'LOOSE_MATCH', on: true, bid: '0,31' }, '0.40')).toBe(0.31)
    expect(autoBid({ key: 'COMPLEMENTS', on: true, bid: '' }, '0.02')).toBe(0.02)
  })
  it('the rules look where searches are found; a rule that is off, or the Brain, sends none', () => {
    const b = body()
    expect(b.rules.harvest).toMatchObject({ ruleName: 'Alfa — Auto Harvest', automate: true, perf: { conditions: [{ metric: 'PPC Orders', op: 'gte', value: '2' }] }, rows: { 'q-auto': { st: true, tE: true, tBox: true, nE: true, nP: false }, 'q-research': { st: true, tE: true, tBox: false, nE: true } } })
    expect(Object.keys(b.rules.harvest!.rows)).toEqual(['q-auto', 'q-research'])
    const off = withStart(noRules(), four()); off.harvest.on = false
    expect(body({ rules: off }).rules).toMatchObject({ harvest: undefined, negative: { ruleName: 'Alfa — Negative Targeting' } })
    expect(body({ brain: true })).toMatchObject({ automationMode: 'ai', rules: { harvest: undefined, negative: undefined }, bidConfig: undefined })
  })
  it('the bid goal goes along only when its rule is on; an empty limit stays empty', () => {
    expect(body().bidConfig).toEqual({ strategy: 'targetAcos', targetAcos: '30', minBid: '', maxBid: '' })
    expect(body({ goal: { ...startGoal(), ask: false } }).bidConfig).toBeUndefined()
  })
  it('places are only sent when they are over zero', () => {
    expect(body({ places: { top: '50', rest: '0', page: '' } }).placementBids).toEqual({ tos: '50', pdp: undefined, ros: undefined })
  })
  it('each keyword keeps its own match and bid; without a bid it takes the one of the campaign', () => {
    const p = plan({ id: 'x', kind: 'keyword', name: 'X', match: 'Broad', job: '', bid: '0.4', budget: '5', words: [{ text: 'alfa gloves', match: 'EXACT', bid: '0,55' }, { text: 'gloves', match: 'BROAD', bid: '' }], blocks: [{ text: 'kids', match: 'PHRASE' }] })
    expect(body({ plans: [p] }).campaigns[0]).toMatchObject({ keywords: [{ text: 'alfa gloves', matchType: 'EXACT', bidEur: 0.55 }, { text: 'gloves', matchType: 'BROAD', bidEur: undefined }], negKeywords: [{ text: 'kids', matchType: 'PHRASE' }] })
  })
})

describe('what has to be repaired first', () => {
  it('an empty, a zero and a wrong number are said with the names, at most three of them', () => {
    const bad = four().map((p, i) => ({ ...p, bid: ['', '0', 'x', '0.01'][i]! }))
    expect(planStops(bad, 'EUR', 'build')).toEqual([{ id: 'bid', step: 'build', words: 'The lowest bid is €0.02: Alfa - Auto, Alfa - Research, Alfa - Performance and 1 more' }])
    expect(planStops(four(), 'EUR', 'build')).toEqual([])
    expect(planStops([], 'EUR', 'build')).toHaveLength(1)
  })
  it('two campaigns with one name', () => {
    const p = four(); p[1] = { ...p[1]!, name: ' alfa - auto ' }
    expect(planStops(p, 'EUR', 'build')[0]!.words).toMatch(/^Two campaigns have the same name/)
  })
  it('a comma is a point; nothing is no number', () => {
    expect([amount('0,4'), amount(''), amount('0'), amount('abc')]).toEqual([0.4, null, null, null])
    expect([bidWhy('0,02', 'EUR'), bidWhy('', 'GBP')]).toEqual([null, 'At least £0.02'])
  })
  it('a bid rule without a target, and limits the wrong way round', () => {
    expect(goalStops({ ...startGoal(), acos: '' }, 'EUR', 's').map((s) => s.id)).toEqual(['acos'])
    expect(goalStops({ ...startGoal(), acos: '', ask: false }, 'EUR', 's')).toEqual([])
    expect(goalStops({ ...startGoal(), least: '2', most: '1' }, 'EUR', 's').map((s) => s.id)).toEqual(['order'])
  })
  it('the cost of a day is the sum; what cannot be read counts as nothing', () => {
    expect(dayCents([{ budget: '5' }, { budget: '2,50' }, { budget: '' }], 'EUR')).toBe(750); expect(dayCents([{ budget: '500' }], 'JPY')).toBe(500)
  })
  it('three of the four show nothing yet', () => { expect(emptyPlans(four()).map((p) => p.id)).toEqual(['q-research', 'q-performance', 'q-product-target']) })
})

describe('names and words', () => {
  it('a new name of the group goes to every campaign but the one with a name of its own', () => {
    const p = four(); p[2] = { ...p[2]!, name: 'My best words', ownName: true }
    expect(renamed(p, (x) => fourName('Beta', x.id === 'q-auto' ? 'Auto' : 'x')).map((x) => x.name)).toEqual(['Beta - Auto', 'Beta - x', 'My best words', 'Beta - x'])
  })
  it('lines and commas; the same word twice counts once; the same word with another match is another one', () => {
    expect(typedWords(' alfa  gloves\nAlfa gloves, winter;  \n')).toEqual(['Alfa gloves', 'winter'])
    const a = [{ text: 'gloves', match: 'EXACT' as const, bid: '' }]
    expect(addWords(a, [{ text: 'Gloves', match: 'EXACT', bid: '1' }, { text: 'gloves', match: 'BROAD', bid: '' }]).map((w) => w.match)).toEqual(['EXACT', 'BROAD'])
  })
  it('kept apart: the words are blocked where they would cost twice, and go away again; a block by hand stays', () => {
    const p = [plan({ id: 'a', kind: 'auto', name: 'A', match: 'Auto', job: '' }), plan({ id: 'b', kind: 'keyword', theme: 'Brand', name: 'B', match: 'Broad', job: '', words: [{ text: 'alfa', match: 'BROAD', bid: '' }], blocks: [{ text: 'kids', match: 'EXACT' }] })]
    const on = keptApart(p, true)
    expect(on.map((x) => x.blocks.length)).toEqual([1, 3]); expect(keptApart(on, false).map((x) => x.blocks)).toEqual([[], [{ text: 'kids', match: 'EXACT' }]])
  })
})

it('up or down by so much', () => expect(['-20', '+10', '−5,5', '7', 'x', ''].map(signed)).toEqual([-20, 10, -5.5, 7, null, null]))
