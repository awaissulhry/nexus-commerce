/** The pure parts of the page of one product. Every name is made up. */
import { describe, expect, it } from 'vitest'
import { knownFrom } from '../../../test-support/known-tax.js'
import { taxView } from '../../ads-core/market-tax.js'
import { backsOf, checkOf, doesOf, ebayPiece, groupsOf, partLight, stagesOf, together, wordsOf } from './one-pure.js'

describe('the plan', () => {
  it('without a playbook: the numbers a playbook starts with, and no target', () => {
    const does = doesOf(null, null), of = (s: string) => does.find((d) => d.stage === s)!
    expect(does.map((d) => d.stage)).toEqual(['LAUNCH', 'GROW', 'PROFIT', 'DEFEND', 'CLEAR_STOCK']); expect(of('LAUNCH')).toEqual({ stage: 'LAUNCH', targetAcosPct: null, keywordAfterOrders: 1, blockAfterClicks: 25, topOfSearch: 'on', looks: 'daily', research: 'normal' })
    expect(of('DEFEND').research).toBe('low'); expect(of('CLEAR_STOCK')).toMatchObject({ keywordAfterOrders: null, looks: 'off', research: 'more', topOfSearch: 'off' })
  })
  it('with a playbook: its own numbers win', () => expect(doesOf({ GROW: { recipe: { harvest: { minOrders: 4, minClicks: 0, windowDays: 30 } }, slots: { a: 'floor' }, rank: { performance: 'light' }, harvestCadence: 'weekly', claude: {}, exit: [] } } as never, { GROW: { targetAcosPct: 22, negateMinClicks: 9 } })[1]).toEqual({ stage: 'GROW', targetAcosPct: 22, keywordAfterOrders: 4, blockAfterClicks: 9, topOfSearch: 'light', looks: 'weekly', research: 'low' }))
  it('the rules that lead on, each with its number of now; what nobody knows is null', () => {
    const c = checkOf({ since: '2026-05-01T00:00:00Z', daysInPhase: 12, hold: { held: true, daysLeft: 2 }, proposal: null, exits: [{ to: 'GROW', met: false, conditions: [{ metric: 'adOrders', op: 'gte', value: 10, windowDays: 14, adOrders: 8, met: false }, { metric: 'acosToTargetPct', op: 'lte', value: 100, windowDays: 14, acosToTargetPct: null, met: null }] }, { to: 'ASK_OWNER', met: true, conditions: [] }] } as never)
    expect(c).toMatchObject({ days: 12, heldDays: 2, ready: null, next: [{ to: 'GROW', met: false, lines: [{ now: 8, met: false, windowDays: 14 }, { now: null, met: null }] }, { to: 'ask', met: true }] }); expect(checkOf(null)).toEqual({ since: null, days: null, heldDays: 0, next: [], ready: null })
  })
  it('a light: some is a look, none stops you, nothing to count is not known', () => expect([partLight('stock', 3, 3), partLight('stock', 1, 3), partLight('stock', 0, 3), partLight('buybox', 0, 0)].map((l) => l.state)).toEqual(['ok', 'look', 'no', 'unknown']))
})
it('one listing of eBay: the tax goes off, and the way of today still leaves it in', () => {
  const tax = taxView('EBAY', false, knownFrom([{ channel: 'EBAY', code: 'IT', region: 'EU', vatRate: '22', taxInclusive: true }], 'EBAY'))
  const p = ebayPiece({ marketplace: 'EBAY_IT', priceCents: 12200, currency: 'EUR', cogsCents: 4000, ebayFeesCents: 1400, shippingCostCents: 600 }, tax, 8); expect(p).toMatchObject({ channel: 'EBAY', market: 'IT', pieces: 8, piece: { taxCents: 2200, leftCents: 4000, ofPricePct: 32.8, missing: ['returns'] }, todayPct: 50.8, withoutTaxPct: 32.8, inForce: 'today', held: 'off' })
  expect(ebayPiece({ marketplace: 'EBAY_IT', priceCents: 12200, currency: 'EUR', cogsCents: null, ebayFeesCents: 1400, shippingCostCents: 600 }, tax, 8).piece).toMatchObject({ leftCents: null, missing: expect.arrayContaining(['cost']) })
})
describe('the sizes', () => {
  const kids = [{ id: 'm', size: 'M', colour: 'Red' }, { id: 'l', size: 'L', colour: 'Red' }, { id: 'b', size: 'M', colour: 'Black' }]
  it('what came back, with its way; a size nobody bought is left out', () => expect(backsOf(kids, new Map([['m', 40], ['l', 10]]), [{ id: 'm', units: 2, reason: 'apparel too small', notes: null }, { id: 'm', units: 1, reason: 'changed my mind', notes: null }])).toEqual([{ colour: 'Red', size: 'M', sold: 40, back: 3, pct: 7.5, small: 2, large: 0 }, { colour: 'Red', size: 'L', sold: 10, back: 0, pct: 0, small: 0, large: 0 }]))
  it('an ad group of one colour is its own, one with another colour or another product is shared', () => expect(groupsOf([{ group: '1', product: 'm' }, { group: '1', product: 'l' }, { group: '2', product: 'm' }, { group: '2', product: 'b' }, { group: '3', product: 'b' }], kids, new Set(['3']))).toEqual([{ colour: 'Black', own: 0, shared: 2 }, { colour: 'Red', own: 1, shared: 1 }]))
})
it('the words of both reports meet, whatever their capitals; no market count is not 0', () => {
  const w = wordsOf([{ word: 'Red Lamp', week: '2026-05-03', volume: 900, seen: 90, seenAll: 1000, clicked: 5, clickedAll: 100, bought: 1, boughtAll: 0 }, { word: 'lamp', week: '2026-05-03', volume: 5000, seen: 0, seenAll: 9000, clicked: 0, clickedAll: 300, bought: 0, boughtAll: 40 }], [{ word: 'red  lamp', orders: 3, clicks: 20, spend: 900, sales: 9000 }, { word: 'desk light', orders: 0, clicks: 4, spend: 200, sales: 0 }], new Set(['red lamp']))
  expect(w.map((x) => x.word)).toEqual(['Red Lamp', 'lamp', 'desk light']); expect(w[0]).toMatchObject({ seenPct: 9, clickedPct: 5, boughtPct: null, orders: 3, spendCents: 900, hasKeyword: true }); expect(w[1]).toMatchObject({ seenPct: 0, orders: 0, hasKeyword: false }); expect(w[2]!.seenPct).toBeNull()
})
describe('the history', () => {
  it('ten sizes at one minute are one line; another price is another line', () => { const at = '2026-05-10T08:00:10Z', p = (id: string, name: string, after: string) => ({ id, at, kind: 'price' as const, what: 'price', name, market: 'IT', before: '50', after, currency: 'EUR', unit: 'money' as const, by: null, maker: null, n: 1, campaignId: null, help: null }); expect(together([p('1', 'S', '45'), p('2', 'M', '45'), p('3', 'L', '48')]).map((x) => [x.name, x.after, x.n])).toEqual([[null, '45', 2], ['L', '48', 1]]) })
  it('a stage is one line where it changed, and not at each saved version', () => { const v = (version: number, goal: string | null, day: number) => ({ id: `v${version}`, strategyId: 's', market: 'IT', version, values: goal ? { goal } : null, actor: 'user:x', createdAt: new Date(Date.UTC(2026, 4, day)) }); expect(stagesOf([v(3, 'GROW', 9), v(1, 'LAUNCH', 1), v(2, 'LAUNCH', 5), v(4, 'PROFIT', 12)], new Date(Date.UTC(2026, 4, 4))).map((x) => [x.before, x.after, x.maker])).toEqual([['LAUNCH', 'GROW', 'you'], ['GROW', 'PROFIT', 'you']]) })
})
