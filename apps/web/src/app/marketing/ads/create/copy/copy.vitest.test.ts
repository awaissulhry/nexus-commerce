/** "Copy what works": what is picked, the names, the request, and the server's sentences in small words. Made-up names. */
import { describe, expect, it } from 'vitest'
import type { SourceTree } from '../_start/sets'
import { copyBody, copyStart, copyStops, findIn, groupsOf, howWhy, leftOutWords, lowBids, nameStates, newNames, otherKind, pickedOf, productWord, stopWords, warnWords, type CopyForm } from './copy'

const c = (id: string, name: string, groups: string[], o: object = {}) => ({ id, name, marketplace: 'IT', targetingType: 'MANUAL', dailyBudget: 5, adProduct: null, positives: 10, negatives: 1, productAds: 2, adGroups: groups.map((g) => ({ id: g, name: g, positives: 5, negatives: 1, productAds: 1 })), ...o })
const T: SourceTree = { portfolios: [{ portfolioId: 'p1', name: 'Alfa IT', dailyBudgetTotal: 10, campaigns: [c('1', 'Alfa | IT | Exact', ['1a', '1b']), c('2', 'ALFA | IT | Auto', ['2a'])] }, { portfolioId: null, name: '', dailyBudgetTotal: 5, campaigns: [c('3', 'Gamma | IT', ['3a']), c('4', 'Empty', [])] }] }
const form = (o: Partial<CopyForm> = {}): CopyForm => ({ ...copyStart(), market: 'FR', fromMarket: 'IT', group: 'Beta', from: 'Alfa', picked: ['1a', '2a'], products: [{ id: 'p', name: 'Beta', sku: 'B-1', asin: 'B0B', imageUrl: null, parentId: null, stock: 1 }], ...o })
describe('what is picked', () => {
  it('counts only the ad groups that are ticked, and says when a campaign is not whole', () => {
    expect(pickedOf(T, ['1a', '2a', 'gone'])).toMatchObject({ groups: ['1a', '2a'], words: 10, blocked: 2, ads: 2, day: 10, part: true }); expect(pickedOf(T, ['2a']).part).toBe(false); expect(pickedOf(null, ['1a']).campaigns).toEqual([])
    expect(groupsOf(T, ['1', '4', 'gone'])).toEqual(['1a', '1b'])
  })
  // The server builds Sponsored Products only: a copy of a Display campaign would be another kind of campaign under its name.
  it('a Brands or Display campaign is not copied, by a tick, a set, a link or an old draft', () => {
    const D: SourceTree = { portfolios: [{ portfolioId: 'p1', name: 'Alfa IT', dailyBudgetTotal: 10, campaigns: [c('1', 'Alfa | IT | Exact', ['1a'], { adProduct: 'SPONSORED_PRODUCTS' }), c('5', 'Alfa | SD', ['5a'], { adProduct: 'SPONSORED_DISPLAY' }), c('6', 'Alfa | SB', ['6a'], { adProduct: 'SPONSORED_BRANDS' })] }] }
    expect(pickedOf(D, ['1a', '5a', '6a'])).toMatchObject({ groups: ['1a'], day: 5, part: false }); expect(groupsOf(D, ['1', '5', '6'])).toEqual(['1a'])
    expect(D.portfolios[0]!.campaigns.map(otherKind)).toEqual([null, 'Display', 'Brands']); expect(leftOutWords(D, ['1', '5'])).toBe('“Alfa | SD” is a Display campaign. Only Sponsored Products can be copied: make that one with its own maker.')
    expect(leftOutWords(D, ['5', '6'])).toMatch(/^“Alfa \| SD” and “Alfa \| SB” are Brands or Display campaigns/); expect(leftOutWords(D, ['1'])).toBeNull()
  })
  it('finds by portfolio, by campaign, or by both', () => { expect(findIn(T, 'alfa auto').flatMap((p) => p.campaigns.map((x) => x.id))).toEqual(['2']); expect(findIn(T, '')).toBe(T.portfolios) })
})
describe('the names', () => {
  it('guesses the word of the product, never a word that says what the campaign does', () => {
    expect(productWord(['Alfa | IT | Exact', 'ALFA | IT | Auto', 'Alfa - Performance'])).toEqual({ word: 'Alfa', in: 3 }); expect(productWord(['Exact | IT', 'Broad | IT']).word).toBe(''); expect(productWord(['Uno 1', 'Due 2', 'Tre 3']).word).toBe('')
  })
  it('the word, then the other pairs, then front and behind', () => { expect(newNames(['alfa | IT'], form({ more: [{ from: 'IT', to: 'FR' }, { from: '', to: 'x' }], front: 'Q1-', behind: '-v2' }))).toEqual(['Q1-Beta | FR-v2']); expect(newNames(['Alfa (1)'], form({ from: '(1)', group: '$&' }))).toEqual(['Alfa $&']) })
  it('free, used, twice, not changed', () => expect(nameStates([{ from: 'a', to: 'New' }, { from: 'b', to: 'Used' }, { from: 'c', to: 'Two' }, { from: 'd', to: 'two' }, { from: 'E', to: 'e' }], new Set(['used']))).toEqual(['free', 'used', 'twice', 'twice', 'same']))
})
describe('the request', () => {
  it('says how, and never a bidding type', () => {
    const b = copyBody(form({ bids: { mode: 'fixed', value: '0,45' }, days: { mode: 'scale', value: '-20' }, most: '60', setId: 's1', decided: { x: 'accept', y: 'skip' }, more: [{ from: '', to: '' }] }), pickedOf(T, ['1a']))
    expect(b).toMatchObject({ source: { campaignIds: ['1'], adGroupIds: ['1a'], marketplace: 'IT' }, sourceProductToken: 'Alfa', productToken: 'Beta', asins: ['B0B'], marketplace: 'FR', dailyBudgetCapEur: 60, bidPolicy: { mode: 'fixed', value: 45 }, budgetPolicy: { mode: 'scale', value: 80 }, acceptSharedTargets: ['x'], setId: 's1', naming: { replacements: [] } })
    expect(JSON.stringify(b)).not.toMatch(/biddingStrategy|campaignBidding|autoForSales/); expect(copyBody(form(), pickedOf(T, ['1a']))).toMatchObject({ bidPolicy: undefined, budgetPolicy: undefined, dailyBudgetCapEur: undefined })
  })
  it('what the page itself holds', () => {
    expect(copyStops(form(), pickedOf(T, ['1a']), 'EUR')).toEqual([])
    expect(copyStops(form({ group: '', market: '', products: [], bids: { mode: 'fixed', value: '0.01' }, days: { mode: 'scale', value: '' }, most: '0', keepSet: true }), pickedOf(T, []), 'EUR').map((s) => s.id)).toEqual(['source', 'words', 'market', 'products', 'bids', 'days', 'most', 'set'])
    expect([howWhy({ mode: 'scale', value: '-100' }, 'bid', 'EUR'), howWhy({ mode: 'scale', value: '10' }, 'day', 'EUR'), howWhy({ mode: 'copy', value: '' }, 'bid', 'EUR')]).toEqual(['It has to be over -100', null, null])
  })
})
describe('the sentences of the server', () => {
  const stop = (b: string) => stopWords(b, form({ most: '50' }), 54.4, 'EUR')
  it('what holds the start', () => {
    expect(stop('3 keyword(s) would make Beta bid against campaigns you already run for it ("a"). Skip them or accept them explicitly.')).toMatchObject({ id: 'fights', words: '3 words are in your own campaigns already: keep or leave out' })
    expect(stop('1 campaign name(s) already exist in this marketplace and would be duplicated ("a"). Rename them')).toMatchObject({ id: 'names', words: '1 name is used in this market already' }); expect(stop('this plan would create 1 duplicate campaign name(s) of its own: "a"').id).toBe('names')
    expect(stop('this replication commits €54.40/day, over the €50.00 cap').words).toBe('It would cost €54.40 a day, over your limit of €50.00'); expect(stop('no ASINs supplied — the campaigns would have nothing to advertise').id).toBe('products')
    expect(stop('2 of your edits point at campaigns, ad groups or keywords that are no longer in this plan').id).toBe('stale'); expect(stop('FR has no writable production Amazon Ads connection, so all 2').id).toBe('closed'); expect(stop('something new').words).toBe('something new')
  })
  it('what is good to know; what the page says itself is not said twice', () => {
    const w = (s: string) => warnWords(s, 'France')
    expect(w('Beta was already replicated in this marketplace on 3 Dec 2026 (applied, 7 campaign(s)). Running again')).toMatchObject({ to: 'before', words: '“Beta” was copied to France already on 3 Dec 2026. A second set bids against the first.' })
    expect(w('5 keyword(s) are also bought by your other products\' campaigns ("a")')!.words).toBe('5 words are bought by your other products too. That is allowed.'); expect(w('4 bids in the source will NOT be copied — you excluded them')).toBeNull()
    expect(w("2 negative keyword(s) are over Amazon's word limit (4 for phrase, 10 for exact)")!.id).toBe('long'); expect(w('1 ad group(s) have no products and would be created')!.words).toBe('1 ad group has no product: made, but shows nothing.'); expect(w('1 campaign(s) would be created with no positive targeting')!.id).toBe('inert'); expect(w('new')).toEqual({ id: 'w-new', words: 'new' })
  })
  it('bids that are at the lowest at this moment are counted', () => expect(lowBids([{ blocks: false, bidCents: 2, out: false }, { blocks: false, bidCents: 2, out: true }, { blocks: true, bidCents: 2, out: false }, { blocks: false, bidCents: null, out: false }, { blocks: false, bidCents: 40, out: false }], 'EUR')).toBe(1))
})
describe('a market with other money', () => {
  const p = pickedOf(T, ['1a']), stop = (o: Partial<CopyForm>, from = 'SEK', to = 'EUR') => copyStops(form(o), p, to, from).some((s) => s.id === 'money'), yes = { from: 'SEK', to: 'EUR', rate: 0.0874 }
  it('holds the start until the person says yes to a rate, or types every amount', () => {
    expect(stop({})).toBe(true); expect(stop({ bids: { mode: 'scale', value: '-20' }, days: { mode: 'fixed', value: '5' } })).toBe(true); expect(stop({ rate: '0.09' })).toBe(true)
    expect(stop({ rateYes: yes })).toBe(false); expect(stop({ bids: { mode: 'fixed', value: '0.40' }, days: { mode: 'fixed', value: '5' } })).toBe(false); expect(stop({}, 'EUR')).toBe(false)
  })
  it('the yes is for these two moneys only, and it is what is sent', () => {
    expect(stop({ rateYes: yes }, 'GBP')).toBe(true); expect(copyBody(form({ rateYes: yes }), p, 'SEK', 'EUR')).toMatchObject({ exchangeRate: 0.0874 })
    expect(copyBody(form({ rate: '0.09' }), p, 'SEK', 'EUR')).not.toHaveProperty('exchangeRate'); expect(copyBody(form({ rateYes: yes }), p, 'EUR', 'EUR')).not.toHaveProperty('exchangeRate')
  })
  it('the server says it too', () => expect(stopWords('other money: the source is in SEK and this market in EUR, so its bids do not go over as they are.', form(), 0, 'EUR')).toMatchObject({ id: 'money', step: 'to' }))
})
