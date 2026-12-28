/** Quick sends what the page of before sent, plus the start the person chose. Made-up names. */
import { describe, expect, it } from 'vitest'
import { named, quickBody, quickRules, quickStart, quickStops, withNumbers, type QuickForm } from './quick'

const form = (o: Partial<QuickForm> = {}): QuickForm => { const f = { ...quickStart(), market: 'IT', group: 'Alfa', products: [{ id: 'p', name: 'Alfa', sku: 'A-1', asin: 'B0A', imageUrl: null, parentId: null, stock: 1 }] }; return { ...f, ...withNumbers(f, { bid: '0.40', day: '20' }), plans: named('Alfa', withNumbers(f, { bid: '0.40', day: '20' }).plans!), ...o } }
describe('Quick', () => {
  it('begins at the lowest bids, with all four rules, and cannot start empty', () => {
    expect(quickStart()).toMatchObject({ startAt: 'low', rules: { up: true, apart: true, bids: true, block: true } }); expect(quickStops(quickStart(), 'EUR').map((s) => s.id)).toEqual(['group', 'market', 'products', 'bid', 'budget', 'twice'].filter((x) => x !== 'twice'))
    expect(quickStops(form(), 'EUR')).toEqual([])
  })
  it('the four switches make the lines of the two rules', () => {
    const r = quickRules({ up: true, apart: false, bids: true, block: true })
    expect(r.harvest).toMatchObject({ on: true, rows: { 'q-auto': { st: true, tE: true, tBox: true, nE: false }, 'q-research': { st: true, tE: true, tBox: false, nE: false } } })
    expect(quickBody(form({ rules: { up: false, apart: false, bids: false, block: false } })).rules).toEqual({ harvest: undefined, negative: undefined })
  })
  it('the body: maker, start, four campaigns with their numbers; without the bid rule there is no target', () => {
    const b = quickBody(form())
    expect(b).toMatchObject({ maker: 'quick', startAt: 'low', productGroupName: 'Alfa', bidConfig: { strategy: 'targetAcos', targetAcos: '30' } }); expect(b.campaigns.map((c) => [c.name, c.bidEur, c.budgetEur])).toEqual([['Alfa - Auto', 0.4, 20], ['Alfa - Research', 0.4, 20], ['Alfa - Performance', 0.4, 20], ['Alfa - Product Target', 0.4, 20]])
    expect(quickBody(form({ rules: { up: true, apart: true, bids: false, block: true } })).bidConfig).toBeUndefined()
  })
})
