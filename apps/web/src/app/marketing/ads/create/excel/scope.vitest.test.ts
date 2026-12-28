import { describe, expect, it } from 'vitest'
import { choiceQuery, choiceStop, fileName, keptOf, keptText, KINDS, MOST_IDS, START, type Choice } from './scope'

const c = (p: Partial<Choice>): Choice => ({ ...START, ...p }), from = { view: ['a', 'b', 'c'], picked: ['b'] }
const q = (p: Partial<Choice>, days = false) => Object.fromEntries(new URLSearchParams(choiceQuery(c(p), from, days)))

describe('the question to the server', () => {
  it('everything asks for nothing in particular; the days belong only to the file', () => { expect(q({})).toEqual({}); expect(q({ days: '60' }, true)).toEqual({ days: '60' }) })
  it('a product may be a SKU, a number of Amazon, or both', () => expect(q({ what: 'product', product: ' NRD-1, B0TESTAB12 ,b0testab13,' })).toEqual({ asin: 'B0TESTAB12,b0testab13', sku: 'NRD-1' }))
  it('what is typed for another choice is not asked', () => expect(q({ what: 'all', product: 'NRD-1', portfolio: 'p1' })).toEqual({}))
  it('portfolio, market, state, rows of the Ad Manager', () => {
    expect(q({ what: 'portfolio', portfolio: 'p1', market: 'DE', state: 'PAUSED' })).toEqual({ portfolioId: 'p1', marketplace: 'DE', state: 'PAUSED' })
    expect(q({ what: 'view' })).toEqual({ campaignIds: 'a,b,c' }); expect(q({ what: 'selected' })).toEqual({ campaignIds: 'b' })
  })
  it('a kind that is not ticked stays out, with both of its names', () => {
    const got = q({ off: ['words', 'places'] }).entities!.split(',')
    expect(got).not.toContain('Negative keyword'); expect(got).not.toContain('Campaign negative keyword'); expect(got).not.toContain('Bidding adjustment'); expect(got).toHaveLength(7)
  })
})
describe('no file, and why', () => {
  it.each([
    [{}, null], [{ what: 'portfolio' }, 'Pick a portfolio'], [{ what: 'product', product: ' , ' }, 'Type a SKU or product number'], [{ off: KINDS.map((k) => k.id) }, 'Tick at least one kind of line'],
    [{ off: KINDS.map((k) => k.id).filter((k) => k !== 'portfolios') }, 'Portfolios come along with other lines: tick one more kind'],
  ] as Array<[Partial<Choice>, string | null]>)('%j', (p, why) => expect(choiceStop(c(p), from)).toBe(why))
  it('rows of the Ad Manager: none, or too many for one address', () => {
    expect(choiceStop(c({ what: 'view' }), null)).toMatch(/Ad Manager/); expect(choiceStop(c({ what: 'selected' }), { view: ['a'], picked: [] })).toMatch(/Pick rows/)
    expect(choiceStop(c({ what: 'view' }), { view: Array.from({ length: MOST_IDS + 1 }, (_, i) => `${i}`), picked: [] })).toMatch(/501 campaigns, and 500 fit/)
  })
})
it('the name of the file says the choice and the day', () => {
  const day = '2026-12-24'
  expect(fileName(c({}), { day })).toBe('nexus-bulksheet_2026-12-24.xlsx')
  expect(fileName(c({ what: 'portfolio', portfolio: 'p1', market: 'IT', state: 'ENABLED' }), { day, portfolio: 'Nordkap IT!' })).toBe('nexus-bulksheet_nordkap-it_enabled_it_2026-12-24.xlsx')
  expect(fileName(c({ what: 'selected' }), { day, from })).toBe('nexus-bulksheet_1-selected_2026-12-24.xlsx')
})
describe('the choices kept on this computer', () => {
  it('one of before is read as it was meant, and what is kept now is read by it', () => {
    const old = [{ name: 'Bids DE', mode: 'all', portfolio: '', product: '', state: 'ENABLED', marketplace: 'DE', entities: ['Keyword', 'Product targeting'] }, { name: 'All', mode: 'portfolio', portfolio: 'p1', product: '', state: '', marketplace: '', entities: [] }]
    const read = keptOf(JSON.stringify(old))
    expect(read[0]!.choice).toMatchObject({ what: 'all', market: 'DE', state: 'ENABLED', days: '30' }); expect(KINDS.map((k) => k.id).filter((k) => !read[0]!.choice.off.includes(k))).toEqual(['keywords', 'aimed'])
    expect(read[1]!.choice.off).toEqual([]); expect(JSON.parse(keptText(read))).toEqual(old.map((o) => ({ ...o, days: '30' })))
  })
  it('what is broken is no choice', () => { expect(keptOf('{')).toEqual([]); expect(keptOf('null')).toEqual([]); expect(keptOf('[null,{"name":" "},{"name":"x","mode":"?","state":"ON"}]')).toEqual([{ name: 'x', choice: START }]) })
})
