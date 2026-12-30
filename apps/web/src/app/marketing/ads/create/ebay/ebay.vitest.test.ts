/** New campaigns at eBay: rates, what holds the start, what is sent, the draft of before. Made-up names. */
import { describe, expect, it } from 'vitest'
import { bests, bestOf, ebayBody, ebayMade, ebayStart, ebayStops, families, findTyped, fromOld, ladderOf, marketFrom, mayNeedWhy, nameIdea, noRate, notTaken, rateText, readyOf, sumOf, tplOf, type EbayForm, type Kind, type Listing } from './ebay'

const l = (itemId: string, o: Partial<Listing> = {}): Listing => ({ itemId, title: `Alfa ${itemId}`, priceCents: 5000, quantity: 3, imageUrl: null, productId: 'p1', productName: 'Alfa', breakEvenPct: 40, breakEvenTax: { withTax: 50, withoutTax: 40, held: null }, trailingSales30dCents: 10_000, conflict: null, ...o })
const IN = { campaignId: 'c', campaignName: 'Old', currentRatePct: 7 }, A = { today: '2026-12-25', account: '', many: false, seen: false }
const form = (kind: Kind, o: Partial<EbayForm> = {}): EbayForm => ({ ...ebayStart(kind), market: 'IT', name: 'Mine', got: ['1'], ...o }), ids = (kind: Kind, o: Partial<EbayForm>, picked: Listing[], a = {}) => ebayStops(kind, form(kind, o), picked, { ...A, ...a }).map((s) => s.id)

describe('rates', () => {
  it('a part of what a sale earns, between 2 and 100; a listing without a cost gets the plain one; an own one stays', () => {
    const f = form('general', { rates: { 3: '9,5' } })
    expect([l('1'), l('2', { breakEvenPct: null }), l('3'), l('4', { breakEvenPct: 1, breakEvenTax: { withTax: 1, withoutTax: 1, held: 'off' } })].map((x) => rateText(f, x))).toEqual(['28.0', '5', '9,5', '2.0']); expect(rateText({ ...f, tpl: 'clear', part: '100' }, l('2', { breakEvenPct: null }))).toBe('12')
    // 70% of 40, the lower number, whichever is in force; while the tax of the market is not known no part of the higher one is taken.
    expect(rateText(f, l('1', { breakEvenPct: 50, breakEvenTax: { withTax: 50, withoutTax: 40, held: 'off' } }))).toBe('28.0'); expect(rateText(f, l('1', { breakEvenTax: undefined }))).toBe('5')
    // The tax is not known: the plain 5, or less when the limit of today gives less. 70% of 4 is 2.8; for "Clear the stock" 100% of 10 is under its 12.
    expect(rateText(f, l('1', { breakEvenPct: 4, breakEvenTax: undefined }))).toBe('2.8'); expect(rateText({ ...f, tpl: 'clear', part: '100' }, l('1', { breakEvenPct: 10, breakEvenTax: undefined }))).toBe('10.0')
  })
  it('a listing of another campaign stays there and counts nowhere until it is moved', () => {
    const all = [l('1'), l('2', { conflict: IN }), l('3', { breakEvenPct: null })], f = form('general', { rates: { 1: '50' } })
    expect(sumOf(f, all)).toMatchObject({ stays: [{ itemId: '2' }], over: [{ itemId: '1' }], blind: [{ itemId: '3' }], soldCents: 20_000, monthCents: 5_500 }); expect(sumOf({ ...f, moves: ['2'] }, all).mine).toHaveLength(3)
    expect(sumOf({ ...f, way: 'dyn', cap: '41', rates: {} }, all).over.map((x) => x.itemId)).toEqual(['1'])
  })
  it('one rate for all picked listings, also the ones that are picked later; a rate of its own is stronger', () => {
    const f = form('general', { same: '6', rates: { 3: '9,5' } })
    expect([l('1'), l('2', { breakEvenPct: null }), l('3')].map((x) => rateText(f, x))).toEqual(['6', '6', '9,5'])
    expect((ebayBody('general', f, [l('1')]) as { items: Array<{ ratePct: number }> }).items[0]!.ratePct).toBe(6)
    expect(ebayStops('general', { ...f, name: 'Lamps', market: 'IT', same: '1' }, [l('1')], { today: '2026-03-10', account: '', many: false, seen: false }).map((x) => x.id)).toEqual(['rates'])
    // The draft of the page before kept one rate for all of them.
    expect(fromOld('general', JSON.stringify({ v: 1, selected: ['1'], globalRate: '7' }))).toMatchObject({ same: '7' })
  })
  it('the steps of the rate finder', () => { expect(ladderOf({ from: '2', to: '8', step: '1', days: '7' })).toEqual({ steps: 7, days: 49 }); expect(ladderOf({ from: '2', to: '8', step: '4', days: '1' })).toEqual({ steps: 3, days: 3 }); expect(ladderOf({ from: '8', to: '8', step: '1', days: '7' })).toBeNull() })
})
describe('what holds the start', () => {
  it('General by hand', () => {
    expect(ids('general', {}, [l('1')])).toEqual([]); expect(ids('general', {}, [l('1', { conflict: IN })])).toEqual(['listings']); expect(ids('general', { rates: { 1: '1' }, find: true, ladder: { from: '1', to: '8', step: '1', days: '7' } }, [l('1')])).toEqual(['rates', 'ladder'])
    expect(ids('general', {}, [l('1', { breakEvenPct: null })])).toEqual(['blind']); expect(ids('general', { ack: true }, [l('1', { breakEvenPct: null })])).toEqual([]); expect(ids('general', { rates: { 1: '90' } }, [l('1')])).toEqual([])
  })
  it('by a rule, my keywords, eBay picks', () => {
    expect(ids('general', { by: 'rule' }, [])).toEqual(['rule', 'one']); expect(ids('general', { by: 'rule', one: '7', rules: [{ brands: '', kind: '', from: '', to: '' }] }, [])).toEqual(['rule']); expect(ids('general', { by: 'rule', one: '7', rules: [{ brands: 'Alfa', kind: '', from: '', to: '' }] }, [])).toEqual([])
    expect(ids('priority', {}, [l('1')])).toEqual(['words']); const g = ebayStart('priority').groups[0]!, w = { ...g, words: [{ text: 'a', match: 'EXACT' as const, bid: '0.04' }] }
    expect(ids('priority', { groups: [w, { ...g, id: 'g2' }] }, [l('1')])).toEqual(['words', 'groups', 'bids']); expect(ids('smart', { click: '0', day: '0.5' }, [])).toEqual(['listings', 'day', 'click']); expect(ids('smart', { market: 'ES' }, [l('1')])).toEqual(['spain'])
  })
  it('the account, the days, too many campaigns', () => {
    expect(ids('general', { from: '2026-12-24' }, [l('1')], { account: 'no', many: true })).toEqual(['account', 'days', 'many']); expect(ids('general', { from: '2026-12-30', to: '2026-12-30' }, [l('1')])).toEqual(['days']); expect(ids('general', {}, [l('1')], { many: true, seen: true })).toEqual([])
  })
  it('a listing with a cost but without an exchange rate is not told to add a cost', () => {
    const none = l('1', { breakEvenPct: null, economicsStatus: 'MISSING_RATE' }), costless = l('2', { breakEvenPct: null, economicsStatus: 'MISSING_COGS' }), todo = (picked: Listing[]) => readyOf('general', form('general'), picked, 0).todo
    expect([noRate(none), noRate(costless), noRate(l('3', { economicsStatus: 'MISSING_RATE' }))]).toEqual([true, false, false])
    // The server may ask for a reason: there is a box for it, and what stands in it is sent.
    const may = (picked: Listing[]) => mayNeedWhy(sumOf(form('general'), picked)); expect([may([none]), may([costless]), may([l('3')])]).toEqual([true, false, false])
    expect(ebayBody('general', form('general', { why: 'A push' }), [none])).toMatchObject({ override: { reason: 'A push' } }); expect(ebayBody('general', form('general', { why: ' ' }), [none])).not.toHaveProperty('override'); expect(ebayBody('general', form('general', { why: 'A push' }), [costless])).not.toHaveProperty('override')
    expect(todo([none])).toEqual(['An exchange rate is missing']); expect(todo([none, costless])).toEqual(['Add the missing cost'])
  })
  it('how ready it is counts as before', () => { expect(readyOf('general', form('general'), [l('1')], 0)).toEqual({ score: 100, todo: [] }); expect(readyOf('general', form('general', { packs: [], rates: { 1: '90' } }), [l('1'), l('2', { breakEvenPct: null })], 1).score).toBe(100 - 40 - 15 - 15 - 15); expect(readyOf('smart', form('smart', { packs: [] }), [l('1')], 0).score).toBe(100) })
})
describe('what is sent', () => {
  it('each listing with its rate; one of another campaign is left there unless it moves; a reason only when it is needed', () => {
    const b = ebayBody('general', form('general', { why: 'Clear it' }), [l('1'), l('2', { conflict: IN })])
    expect(b).toMatchObject({ goal: 'catch_all', marketplace: 'EBAY_IT', startDate: null, endDate: null, items: [{ listingId: '1', resolution: 'include', ratePct: 28 }, { listingId: '2', resolution: 'skip' }] }); expect(b).not.toHaveProperty('override'); expect(b).not.toHaveProperty('rateDiscovery')
    expect(ebayBody('general', form('general', { why: 'Clear it', rates: { 1: '50' }, moves: ['2'], find: true }), [l('1'), l('2', { conflict: IN })])).toMatchObject({ override: { reason: 'Clear it' }, items: [{}, { resolution: 'move' }], rateDiscovery: { floorPct: 2, capPct: 8, stepPct: 1, dwellDays: 7 } })
    expect(JSON.stringify(ebayBody('general', form('general', { way: 'dyn', find: true }), [l('1')]))).not.toMatch(/ratePct|rateDiscovery/)
  })
  it('a rule sends its conditions and one rate', () => expect(ebayBody('general', form('general', { by: 'rule', join: true, one: '7,5', rules: [{ brands: 'Alfa, Beta ,', kind: '99', from: '50', to: '' }] }), [l('1')])).toMatchObject({ adRateStrategy: 'FIXED', ratePct: 7.5, items: [], criterion: { autoSelectFutureInventory: true, selectionRules: [{ brands: ['Alfa', 'Beta'], categoryIds: ['99'], categoryScope: 'ITEM', minPrice: 50 }] } }))
  it('words with their bid, or the one of the group; the numbers are of the market, also in pounds', () => {
    const g = { id: 'g1', name: 'Main', bid: '0.40', words: [{ text: 'a', match: 'PHRASE' as const, bid: '' }, { text: 'b', match: 'EXACT' as const, bid: '0.55' }], blocks: [{ text: 'c', match: 'EXACT' as const }] }
    expect(ebayBody('priority', form('priority', { market: 'GB', groups: [g], day: '6' }), [l('1')])).toMatchObject({ goal: 'hero', marketplace: 'EBAY_GB', targetingType: 'MANUAL', dailyBudgetCents: 600, attachAdGroupName: 'Main', items: [{ listingId: '1', resolution: 'include' }], adGroups: [{ name: 'Main', defaultBidCents: 40, keywords: [{ text: 'a', bidCents: 40 }, { text: 'b', bidCents: 55 }], negatives: [{ text: 'c', matchType: 'EXACT' }] }] })
    expect(ebayBody('smart', form('smart'), [l('1')])).toMatchObject({ targetingType: 'SMART', maxCpcCents: 40, rulePacks: [] })
  })
})
describe('what came back', () => {
  it('every part that eBay did not take, with its reason', () => {
    const a = { ok: true, mode: 'live', campaignId: 'c1', startId: 's1', endDateError: 'busy', moveResults: [{ listingId: '2', ok: false, error: 'no' }], promoteResults: [{ key: '1', ok: true }, { key: '2', ok: false, blocked: 'over what it earns' }], keywordResults: [{ key: 'w', ok: false }], groupResults: [{ name: 'Main', error: 'x' }] }
    const bad = notTaken(a, (id) => (id === '2' ? 'Alfa 2' : null)); expect(bad.map((b) => `${b.what} ${b.name}: ${b.why}`)).toEqual(['Last day The last day: busy', 'Move Alfa 2: no', 'Ad group Main: x', 'Listing Alfa 2: over what it earns', 'Keyword w: eBay did not take it'])
    expect(ebayMade(a, { name: 'M', dayCents: null, currency: 'EUR' }, bad.length)).toMatchObject({ startId: 's1', ids: ['c1'], lines: [{ state: 'part' }] }); expect(ebayMade({ ...a, mode: 'sandbox' }, { name: 'M', dayCents: null, currency: 'EUR' }, 0)).toMatchObject({ ids: [], lines: [{ state: 'kept' }] })
    expect(ebayMade({ ...a, moveResults: [{ listingId: '2', ok: false, now: 'none', error: 'It has no ad now' }] }, { name: 'M', dayCents: null, currency: 'EUR' }, 1).lines[0]!.says).toContain('1 listing has no ad now'); expect(ebayMade({ ...a, keeps: 'It keeps its €50 a day at eBay, not the €5 you typed' }, { name: 'M', dayCents: 500, currency: 'EUR' }, 0).lines[0]).toMatchObject({ state: 'arrived', says: 'It keeps its €50 a day at eBay, not the €5 you typed' })
  })
})
describe('names, families, addresses', () => {
  it('an idea for the name, never over 80 letters', () => { expect(nameIdea('general', form('general'), ['Alfa', 'Alfa'], 'general-cps-all-IT-012')).toBe('Alfa | IT | eBay General 012'); expect(nameIdea('general', form('general', { tpl: 'clear' }), ['A', 'B'], null)).toBe('2 products | IT | eBay clear stock'); expect(nameIdea('smart', form('smart'), ['x'.repeat(200)], null)).toHaveLength(80) })
  it('two listings of one product stand together, also when each one names another size; the product gives the name', () => {
    const family = { id: 'coat', name: 'Coat' }, f = families([l('1', { productId: 'coat-s', productName: 'Coat S', family }), l('2', { productId: 'coat-m', productName: 'Coat M', family }), l('3', { productId: 'p2', productName: 'Beta', family: null })])
    expect(f.map((x) => [x.key, x.name, x.list.length]).sort()).toEqual([['coat', 'Coat', 2], ['p2', 'Beta', 1]])
  })
  it('the best of each family; one that sold nothing has no best', () => {
    const f = families([l('1'), l('2', { trailingSales30dCents: 50 }), l('3', { productId: 'p2', productName: 'Beta', trailingSales30dCents: 0 }), l('4', { productId: 'p2', trailingSales30dCents: 0 }), l('5', { productId: null, title: 'Alone' })])
    expect(f.map((x) => bestOf(x)?.itemId ?? null)).toEqual(['1', null, null]); expect(bests(f).map((x) => x.itemId).sort()).toEqual(['1', '5'])
  })
  it('numbers and parts of a title', () => expect(findTyped('1\nalfa 2, nothing', [l('1'), l('2')])).toMatchObject({ hit: [{ itemId: '1' }, { itemId: '2' }], miss: ['nothing'] }))
  it('the words of old addresses', () => { expect([marketFrom('EBAY_DE'), marketFrom('uk'), marketFrom('US'), marketFrom(null)]).toEqual(['DE', 'GB', '', '']); expect([tplOf('catch_all', 'general'), tplOf('hero', 'priority'), tplOf('hero', 'general'), tplOf('x', 'general'), tplOf('margin', 'smart')]).toEqual(['margin', 'hero', null, null, null]) })
})
it('a draft of the old page is taken over; broken or older ones are not', () => {
  const old = { v: 1, type: 'priority-manual', marketplace: 'EBAY_DE', template: null, name: 'Was', startDate: '', endDate: '2027-01-01', targetingMode: 'key', criterion: { autoSelectFutureInventory: true, rules: [{ brands: ['Alfa'], categoryIds: ['1', '2'], minPrice: '5', maxPrice: '' }] }, adRateStrategy: 'FIXED', campaignRatePct: '', dynamicCapPct: '12', adGroups: [{ name: 'Default', defaultBidEur: '0.30', seeds: [{ text: 'a', matchType: 'EXACT', bidEur: '0.4', on: true }, { text: 'b', matchType: 'PHRASE', bidEur: '0.3', on: false }], negativesText: 'x\n y ', negMatch: 'PHRASE' }], maxCpcEur: '0.5', selected: ['1', '2'], resolutions: { 2: 'move' }, attachGroup: 'Default', perRate: { 1: '9' }, globalRate: '7', rateDiscovery: { on: true, floorPct: '3', capPct: '8', stepPct: '1', dwellDays: '7' }, budgetEur: '6', rulePacks: [], acks: ['missing-cost'] }
  expect(fromOld('priority', JSON.stringify(old))).toMatchObject({ market: 'DE', name: 'Was', ownName: true, to: '2027-01-01', rules: [{ brands: 'Alfa', kind: '1', from: '5' }, { kind: '2' }], got: ['1', '2'], moves: ['2'], rates: { 1: '9', 2: '7' }, ack: true, find: true, ladder: { from: '3' }, groups: [{ id: 'g1', words: [{ text: 'a', match: 'EXACT', bid: '0.4' }], blocks: [{ text: 'x', match: 'PHRASE' }, { text: 'y' }] }], into: 'g1', day: '6', packs: [] })
  expect([fromOld('general', '{'), fromOld('general', null), fromOld('general', '{"v":2}')]).toEqual([null, null, null]); expect(Object.keys(fromOld('general', '{"v":1}')!).sort()).toEqual(Object.keys(ebayStart('general')).sort())
})
