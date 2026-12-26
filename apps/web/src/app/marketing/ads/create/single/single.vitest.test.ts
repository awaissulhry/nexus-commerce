import { describe, expect, it } from 'vitest'
import { joinable, singleBody, singleStart, singleStops, topClick, type SingleForm } from './single'

const p = { id: 'p', name: 'Alfa', sku: 'A-1', asin: 'B0A', imageUrl: null, parentId: null, stock: 1 }
const form = (o: Partial<SingleForm> = {}): SingleForm => ({ ...singleStart(), market: 'IT', group: ' Alfa winter ', products: [p], bid: '0.44', day: '8', words: [{ text: 'alfa', match: 'EXACT', bid: '0,5' }], ...o })
describe('Single campaign', () => {
  it('sends what the fields say, and no bidding type', () => {
    const b = singleBody(form({ places: { top: '50', rest: '', page: '0' }, blocks: [{ text: 'kids', match: 'PHRASE' }], rules: [{ id: 'r1', name: 'x', kind: 'Bids', mode: 'Off' }], blockRule: true }))
    expect(b).toMatchObject({ maker: 'single', startAt: 'low', name: 'Alfa winter', adGroupName: undefined, budgetEur: 8, defaultBidEur: 0.44, placementBids: { tos: '50', pdp: undefined, ros: undefined }, targetMode: 'keyword', keywords: [{ text: 'alfa', matchType: 'EXACT', bidEur: 0.5 }], productTargets: undefined, negKeywords: [{ text: 'kids', matchType: 'PHRASE' }], attachRuleIds: ['r1'], addNegativeRule: true, autoBidAdjust: true })
    expect(JSON.stringify(b)).not.toMatch(/bidding/i)
  })
  it('aims at products: they go, the words stay in the form', () => { expect(singleBody(form({ aim: 'products', targets: [p] }))).toMatchObject({ targetMode: 'product', keywords: undefined, productTargets: [{ asin: 'B0A' }] }) })
  it('an empty form says everything that is missing; a full one nothing', () => {
    expect(singleStops(singleStart(), 'EUR').map((s) => s.id)).toEqual(['group', 'market', 'products', 'bid', 'day', 'aim']); expect(singleStops(form(), 'EUR')).toEqual([])
    expect(singleStops(form({ places: { top: '901', rest: '', page: '' } }), 'EUR').map((s) => s.id)).toEqual(['places']); expect(singleStops(form({ aim: 'products' }), 'EUR').map((s) => s.id)).toEqual(['aim'])
  })
  it('the dearest click', () => { expect(topClick(form())).toBeNull(); expect(topClick({ bid: '0.40', places: { top: '50', rest: '10', page: '' } })).toEqual({ pct: 50, bid: expect.closeTo(0.6) }) })
  it('only rules that list campaigns or ad groups can be joined', () => {
    expect(joinable([{ id: '1', name: 'A', actions: [{ type: 'bid_to_target_acos', campaignIds: [] }] }, { id: '2', name: 'B', actions: [{ type: 'harvest_and_negate', sources: [] }] }, { id: '3', name: 'C', actions: [{ type: 'x' }] }, { id: '4', name: 'D', archivedAt: 'x', actions: [{ campaignIds: [] }] }], () => 'Off').map((r) => [r.id, r.kind])).toEqual([['1', 'Bids'], ['2', 'Searches']])
  })
})
