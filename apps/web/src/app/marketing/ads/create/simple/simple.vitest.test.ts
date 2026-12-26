/** Simple: the goal, the four, eBay beside them, one press for both. Made-up names. */
import { describe, expect, it } from 'vitest'
import type { Listing } from '../ebay/ebay'
import type { Made } from '../_makers/launch'
import { acosFor, ebayForm, ebayPart, listingsOf, nameOf, restOf, sentForm, simpleBody, simpleEbay, simpleNumbers, simplePlans, simpleStart, simpleStops, targetOf, toGuided, together, type EbayNow, type SimpleForm } from './simple'

const p = (id: string, name: string, parentId: string | null = null) => ({ id, name, sku: id, asin: `B0${id}`, imageUrl: null, parentId, stock: 1 })
const l = (itemId: string, productId: string | null, o: Partial<Listing> = {}): Listing => ({ itemId, title: itemId, priceCents: 5000, quantity: 1, imageUrl: null, productId, productName: null, breakEvenPct: 40, breakEvenTax: { withTax: 50, withoutTax: 40, held: null }, trailingSales30dCents: 0, conflict: null, ...o })
const IDEAS = ['a b', 'c d', 'e f', 'g h', 'i j', 'k l'].map((text) => ({ text, from: '', bidCents: null })), form = (o: Partial<SimpleForm> = {}): SimpleForm => ({ ...simpleStart(), market: 'IT', group: 'Alfa Glove', bid: '0.40', products: [p('1', 'Alfa Glove black')], ...o }), NOW: EbayNow = { state: 'ready', account: '', mine: [l('e1', '1')] }

it('the goal is a part of what a sale earns; without a cost it is a plain number', () => { expect(['earn', 'balance', 'grow'].map((g) => acosFor(g as 'earn', 0.5))).toEqual([25, 35, 50]); expect(acosFor('balance', null)).toBe(30); expect(acosFor('earn', 0.01)).toBe(5) })
it('the name is what all products begin with, cut at a word', () => {
  expect(nameOf([p('1', 'Alfa Glove, black'), p('2', 'Alfa Glove, red')])).toBe('Alfa Glove'); expect(nameOf([p('1', 'Uno'), p('2', 'Due')])).toBe('Uno'); expect(nameOf([])).toBe(''); expect(nameOf([p('1', 'Alfa very long name of a glove that never ends at all')])).toBe('Alfa very long name of a glove that')
})
describe('the four at Amazon', () => {
  it('share the one budget to the cent, each with its own bid; five words to try, the name as the first exact word', () => {
    const plans = simplePlans(form({ day: '10.01' }), IDEAS, 'EUR'); expect(plans.map((x) => x.name)).toEqual(['Auto', 'Broad', 'Exact', 'Products'].map((r) => `Alfa Glove | IT | ${r}`))
    expect(plans.map((x) => x.budget)).toEqual(['3.40', '2.50', '2.50', '1.61']); expect(plans.map((x) => x.bid)).toEqual(['0.32', '0.30', '0.40', '0.28']); expect(plans[1]!.words).toHaveLength(5); expect(plans[2]!.words).toEqual([{ text: 'alfa glove', match: 'EXACT', bid: '' }])
  })
  it('a line of its own stays; a new start bid is for all again', () => { const f = form({ own: { 'q-auto': { bid: '0.99' } } }); expect(simplePlans(f, [], 'EUR')[0]!.bid).toBe('0.99'); expect(simplePlans({ ...f, ...simpleNumbers(f, { bid: '0.50' }) }, [], 'EUR')[0]!.bid).toBe('0.40') })
  it('rules that ask come along, or none', () => {
    const f = form(), b = simpleBody(f, simplePlans(f, IDEAS, 'EUR'), 36); expect(b).toMatchObject({ maker: 'simple', startAt: 'low', bidConfig: { targetAcos: '36' }, rules: { harvest: { automate: true } } }); expect(JSON.stringify(b)).not.toMatch(/biddingStrategy/)
    const off = simpleBody({ ...f, ask: false }, simplePlans(f, IDEAS, 'EUR'), 36); expect(off).toMatchObject({ bidConfig: undefined, rules: { harvest: undefined, negative: undefined } })
  })
})
describe('eBay beside them', () => {
  it('takes the listings of the products, also those of the family, and of nothing else', () => expect(listingsOf({ products: [p('1', 'x', 'fam')] }, [l('a', '1'), l('b', 'fam'), l('c', '2'), l('d', null)]).map((x) => x.itemId)).toEqual(['a', 'b']))
  it('the page says which part the rate on eBay is: the same name is another number there', () => {
    expect(ebayPart(form({ goal: 'earn' }), 0.5)).toBe('On Amazon the ads may take 50% of what a sale earns. On eBay the rate is 40% of what each listing earns.'); expect(ebayPart(form({ goal: 'grow' }), null)).toBe('On eBay the rate is 90% of what each listing earns.'); expect(ebayPart(form({ amazon: false }), 0.5)).toBe('On eBay the rate is 70% of what each listing earns.'); expect(ebayPart(form({ rate: '11' }), 0.5)).toBeNull()
    expect(simpleEbay(form({ goal: 'earn' }), [l('a', '1')]).items[0]).toMatchObject({ ratePct: 16 })
  })
  it('each has its own rate by the goal, or one for all; what runs elsewhere stays there', () => {
    const mine = [l('a', '1'), l('b', '1', { conflict: { campaignId: 'c', campaignName: 'Old', currentRatePct: 5 } })]
    expect(simpleEbay(form(), mine)).toMatchObject({ name: 'Alfa Glove | IT | eBay general', items: [{ listingId: 'a', ratePct: 28, resolution: 'include' }, { listingId: 'b', resolution: 'skip' }] }); expect(simpleEbay(form({ rate: '11' }), mine).items[0]).toMatchObject({ ratePct: 11 }); expect(ebayForm(form({ ask: false }), mine).packs).toEqual([])
  })
})
it('🔴 the tax is not known: no goal is offered, so the four need a number of the person\'s own and the tick; without rules nothing aims at one', () => {
  const ids = (o: Partial<SimpleForm>) => { const f = form(o); return simpleStops(f, simplePlans(f, IDEAS, 'EUR'), 'EUR', NOW, true).map((s) => s.id) }
  expect([ids({}), ids({ acos: '33' }), ids({ acos: '33', sure: 'IT 33' }), ids({ acos: '400', sure: 'IT 400' }), ids({ ask: false }), ids({ amazon: false })]).toEqual([['acos'], ['sure'], [], ['acos'], [], []]); expect([targetOf(form({}), null, true), targetOf(form({ acos: '33' }), null, true), targetOf(form({ acos: '33' }), 0.418, false)]).toEqual([null, 33, 29])
})
it('🔴 a goal that is closed is not sent: the rate on eBay is that of Balance, not of the goal picked before', () => { const f = form({ goal: 'grow' }), rate = (x: SimpleForm) => simpleEbay(x, [l('a', '1')]).items[0]; expect(rate(f)).toMatchObject({ ratePct: 36 }); expect(rate(sentForm(f, true))).toMatchObject({ ratePct: 28 }); expect(sentForm(f, false)).toBe(f)
  // The four are made and eBay is not: the rest is tried with Amazon off, so the goals are open again. The rate stays the one that was sent.
  const rest = { ...f, ...restOf(sentForm(f, true), { amazon: true, ebay: false }) }; expect(rest).toMatchObject({ amazon: false, ebay: true }); expect(rate(sentForm(rest, false))).toMatchObject({ ratePct: 28 })
})
it('what holds it', () => {
  const ids = (o: Partial<SimpleForm>, e: Partial<EbayNow> = {}) => { const f = form(o); return simpleStops(f, simplePlans(f, IDEAS, 'EUR'), 'EUR', { ...NOW, ...e }).map((s) => s.id) }
  expect(ids({})).toEqual([]); expect(ids({ amazon: false, ebay: false, products: [] })).toEqual(['shop', 'products']); expect(ids({ day: '3' })).toEqual(['day']); expect(ids({ amazon: false, day: '' })).toEqual([]); expect(ids({}, { mine: [] })).toEqual(['listings']); expect(ids({ ebay: false }, { mine: [], account: 'no' })).toEqual([])
  expect(ids({}, { account: 'no' })).toEqual(['account']); expect(ids({ rate: '101' })).toEqual(['rate']); expect(ids({}, { mine: [l('a', '1', { conflict: { campaignId: 'c', campaignName: 'Old', currentRatePct: null } })] })).toEqual(['listings'])
})
it('two answers, one window: what Amazon made can be raised there, a shop that refused is said', () => {
  const m = (channel: 'amazon' | 'ebay', state: 'arrived' | 'refused', startId: string | null): Made => ({ name: channel, startId, startAt: 'low', dayCents: 1200, currency: 'EUR', readBack: null, ids: startId ? [channel] : [], lines: [{ key: channel, name: channel, channel, state, says: '' }] })
  expect(together(m('amazon', 'arrived', 's1'), m('ebay', 'refused', null), 'Alfa')).toMatchObject({ name: 'Alfa', startId: 's1', ids: ['amazon'], lines: [{ state: 'arrived' }, { state: 'refused' }] }); expect(together(null, m('ebay', 'arrived', 's2'), 'Alfa')).toMatchObject({ startId: 's2', ids: [] }); expect(together(null, null, 'x')).toBeNull()
})
it('goes on in Guided with the same numbers and words', () => { const f = form(), g = toGuided(f, simplePlans(f, IDEAS, 'EUR'), 36); expect(g).toMatchObject({ group: 'Alfa Glove', goal: { acos: '36' }, words: [{ text: 'a b' }, {}, {}, {}, {}] }); expect(g.plans.map((x) => [x.name, x.budget])[0]).toEqual(['Alfa Glove - Auto', '4.08']) })
