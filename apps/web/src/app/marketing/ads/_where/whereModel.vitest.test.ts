import { describe, expect, it } from 'vitest'
import type { AdsChannel, AdsPlace } from './places'
import {
  WHERE_ALL, WHERE_START, channelsIn, costNote, costOf, costWords, hasPlace, hasRegions, hrefWithWhere, listWords, marketName, moneyWords, onlyThis, chosenPlace,
  parseStoredWhere, pickOf, plainWhere, queryFor, quickPicks, regionOf, resolveWhere, samePick, sameWhere, shortList, whereFoot, whereFromAddress, whereQuery,
  whereShort, whereWords, withWhere, type WhereChoice,
} from './whereModel'

const place = (id: string, cents: number | null, over: Partial<AdsPlace> = {}): AdsPlace => {
  const [channel, market] = id.split('-')
  const names: Record<string, string> = { amazon: 'Amazon', ebay: 'eBay', google: 'Google', etsy: 'Etsy' }
  const currency = market === 'UK' ? 'GBP' : market === 'JP' ? 'JPY' : 'EUR'
  return {
    id, channel: channel!.toUpperCase(), market: market ?? null, name: `${names[channel!]}${market ? ` ${marketName(market)}` : ''}`, hasAds: true,
    currency, access: 'write', whyReadOnly: null, lastReadAt: null, readThrough: null, read: { days: cents === null ? 0 : 30, of: 30 },
    numbers: { cost: cents === null ? [] : [{ currency, spendCents: cents }], clicks: null, views: null, orders: null }, sales: [], ...over,
  }
}
/** Made-up places, in the API's order: Amazon in three markets, eBay in two, Google without a market. */
const PLACES = [place('amazon-IT', 690_000), place('amazon-DE', 144_700), place('amazon-ES', 77_300), place('ebay-IT', 40_600), place('ebay-DE', 23_600), place('google', 9_900)]
const CARDS: AdsChannel[] = [{ channel: 'AMAZON', label: 'Amazon' }, { channel: 'EBAY', label: 'eBay' }, { channel: 'GOOGLE', label: 'Google' }]
const choice = (over: Partial<WhereChoice>): WhereChoice => ({ ...WHERE_ALL, ...over })
const read = (q: string) => whereFromAddress(new URLSearchParams(q))

describe('the address', () => {
  it('says nothing: null, so the remembered choice counts', () => {
    expect(read('')).toBeNull()
    expect(read('market=IT&tab=rules')).toBeNull()
  })
  it('channels and markets, in any letter case, each once', () => {
    expect(read('chs=Amazon,ebay,amazon&mks=it,DE')).toEqual({ channels: ['amazon', 'ebay'], markets: ['IT', 'DE'], places: null, split: 'none' })
  })
  it('"all", an empty list and none at all are every one', () => {
    expect(read('chs=all')).toEqual(WHERE_ALL)
    expect(read('chs=all&mks=all')).toEqual(WHERE_ALL)
    expect(read('chs=ebay&mks=')).toEqual(choice({ channels: ['ebay'] }))
  })
  it('only markets: the first channels, Amazon and eBay', () => {
    expect(read('mks=DE')).toEqual(choice({ channels: ['amazon', 'ebay'], markets: ['DE'] }))
  })
  it('single places win over the two lists', () => {
    expect(read('at=amazon-it,EBAY-de&chs=google')).toEqual(choice({ places: ['amazon-IT', 'ebay-DE'] }))
    expect(read('at=google')).toEqual(choice({ places: ['google'] }))
  })
  it('side: by channel, by market, anything else is together', () => {
    expect(read('side=ch')).toEqual({ ...WHERE_START, split: 'channel' })
    expect(read('chs=all&side=mk')?.split).toBe('market')
    expect(read('chs=all&side=xx')?.split).toBe('none')
  })
  it('parts that are no channel, market or place are dropped', () => {
    expect(read('chs=ama zon,<b>&mks=ITA,1')).toEqual(WHERE_START)
    expect(read('at=amazon-ITALY,../x')).toEqual(WHERE_START)
  })
  it('written and read back, every choice is itself; the other params stay', () => {
    for (const c of [WHERE_ALL, WHERE_START, choice({ channels: ['ebay'], markets: ['DE', 'IT'], split: 'market' }), choice({ places: ['amazon-IT', 'google'], split: 'channel' })]) {
      const q = withWhere('tab=rules&chs=meta&at=x', c)
      expect(q.startsWith('tab=rules&')).toBe(true)
      expect(read(q)).toEqual(c)
    }
    expect(withWhere('', choice({ places: ['amazon-IT', 'ebay-DE'] }))).toBe('at=amazon-IT,ebay-DE')
  })
  it('a link to another page takes the choice along; its own "where" and its # stay', () => {
    const it = choice({ channels: ['amazon'], markets: ['IT'] })
    expect(hrefWithWhere('/marketing/ads/products', it)).toBe('/marketing/ads/products?chs=amazon&mks=IT')
    expect(hrefWithWhere('/marketing/ads/settings?tab=trust#top', it)).toBe('/marketing/ads/settings?tab=trust&chs=amazon&mks=IT#top')
    expect(hrefWithWhere('/marketing/ads/x?at=ebay-DE', it)).toBe('/marketing/ads/x?at=ebay-DE')
  })
  it('a link that names only a channel keeps the chosen markets of it; one that says "all" does not', () => {
    const germany = choice({ channels: ['amazon', 'ebay'], markets: ['DE'] }), mixed = choice({ places: ['amazon-IT', 'ebay-DE', 'ebay-UK'] })
    expect(hrefWithWhere('/marketing/ads/campaigns?chs=ebay&level=ads#top', germany)).toBe('/marketing/ads/campaigns?chs=ebay&level=ads&mks=DE#top')
    expect(hrefWithWhere('/marketing/ads/campaigns?chs=ebay', mixed)).toBe('/marketing/ads/campaigns?chs=ebay&mks=DE,UK')
    for (const kept of ['/marketing/ads/x?chs=ebay&mks=all', '/marketing/ads/x?chs=ebay&mks=FR', '/marketing/ads/x?chs=all', '/marketing/ads/x?chs=google']) expect(hrefWithWhere(kept, germany)).toBe(kept)
    expect(hrefWithWhere('/marketing/ads/x?chs=ebay', choice({ channels: ['amazon'], markets: ['ES'] }))).toBe('/marketing/ads/x?chs=ebay')
    expect(hrefWithWhere('/marketing/ads/x?chs=ebay', WHERE_START)).toBe('/marketing/ads/x?chs=ebay')
  })
  it('only this channel: also as single places, and never while more than one is chosen', () => {
    expect([onlyThis(choice({ channels: ['ebay'] }), 'ebay'), onlyThis(choice({ places: ['ebay-DE', 'ebay-IT'] }), 'ebay'), onlyThis(choice({ places: ['ebay-DE', 'amazon-IT'] }), 'ebay'), onlyThis(WHERE_START, 'ebay'), onlyThis(WHERE_ALL, 'ebay')]).toEqual([true, true, false, false, false])
  })
  it('the list of places could not be read: the choice itself says which shops, and nobody invents Google', () => {
    const at = choice({ places: ['ebay-DE', 'ebay-UK'] }), ebay = choice({ channels: ['ebay'], markets: ['IT'] })
    expect([chosenPlace(at, 'EBAY'), chosenPlace(at, 'EBAY', 'UK'), chosenPlace(at, 'EBAY', 'IT'), chosenPlace(at, 'AMAZON')]).toEqual([true, true, false, false])
    expect([chosenPlace(ebay, 'ebay', 'IT'), chosenPlace(ebay, 'ebay', 'DE'), chosenPlace(ebay, 'AMAZON'), chosenPlace(ebay, 'GOOGLE')]).toEqual([true, false, false, false])
    expect(['AMAZON', 'EBAY', 'GOOGLE'].map((c) => chosenPlace(WHERE_START, c))).toEqual([true, true, false])
  })
  it('the API takes the same choice', () => {
    expect(whereQuery(WHERE_ALL)).toEqual({})
    expect(whereQuery(choice({ channels: ['ebay'], markets: ['IT', 'DE'], split: 'market' }))).toEqual({ channels: 'ebay', markets: 'IT,DE', split: 'market' })
    expect(whereQuery(choice({ places: ['amazon-IT'] }))).toEqual({ at: 'amazon-IT' })
  })
})

describe('picks', () => {
  it('all ticked and none ticked are both "all"; some keep the list\'s order', () => {
    const every = ['IT', 'DE', 'ES']
    expect(pickOf([], every)).toBeNull()
    expect(pickOf(['ES', 'IT', 'DE'], every)).toBeNull()
    expect(pickOf(['ES', 'IT'], every)).toEqual(['IT', 'ES'])
    expect(pickOf(['ZZ'], every)).toBeNull()
  })
  it('the same picks in another order are the same; the split is not part of where', () => {
    const a = choice({ channels: ['amazon', 'ebay'] }), b = choice({ channels: ['ebay', 'amazon'], split: 'channel' })
    expect(samePick(a, b)).toBe(true)
    expect(sameWhere(a, b)).toBe(false)
    expect(samePick(a, choice({ places: ['amazon-IT'] }))).toBe(false)
    expect(samePick(WHERE_ALL, a)).toBe(false)
  })
  it('a stored choice is read back; anything else is not a choice', () => {
    const c = choice({ channels: ['ebay'], markets: ['DE'], split: 'market' })
    expect(parseStoredWhere(JSON.parse(JSON.stringify(c)))).toEqual(c)
    expect(parseStoredWhere({ channels: null, markets: null })).toEqual(WHERE_ALL)
    for (const bad of [null, 'x', [], {}, { channels: 'ebay', markets: null }, { channels: [], markets: null }, { channels: null, markets: [1] }]) expect(parseStoredWhere(bad)).toBeNull()
  })
})

describe('what a choice means for the places of a business', () => {
  it('all, some, one', () => {
    expect(resolveWhere(WHERE_ALL, PLACES)).toMatchObject({ everything: true, channels: ['amazon', 'ebay', 'google'], markets: ['IT', 'DE', 'ES'] })
    const some = resolveWhere(choice({ channels: ['amazon', 'ebay'], markets: ['DE'] }), PLACES)
    expect(some.places.map((p) => p.id)).toEqual(['amazon-DE', 'ebay-DE'])
    expect(some.everything).toBe(false)
    expect(resolveWhere(choice({ places: ['ebay-DE'] }), PLACES).places.map((p) => p.id)).toEqual(['ebay-DE'])
  })
  it('a channel without ads in the chosen markets does not count, and is named', () => {
    const now = resolveWhere(choice({ channels: ['amazon', 'ebay'], markets: ['ES'] }), PLACES)
    expect(now.channels).toEqual(['amazon'])
    expect(now.noAds).toEqual(['ebay'])
  })
  it('a channel that does not say its market is left out when markets are chosen, and named', () => {
    const now = resolveWhere(choice({ markets: ['IT'] }), PLACES)
    expect(now.places.map((p) => p.id)).toEqual(['amazon-IT', 'ebay-IT'])
    expect(now.noMarket).toEqual(['google'])
    expect(now.noAds).toEqual([])
  })
  it('an old link: places, channels and markets that are not there any more are named, never drawn as something else', () => {
    expect(resolveWhere(choice({ places: ['amazon-IT', 'ebay-FR'] }), PLACES)).toMatchObject({ unknown: ['ebay-FR'], channels: ['amazon'] })
    const none = resolveWhere(choice({ places: ['ebay-FR'] }), PLACES)
    expect(none.places).toEqual([])
    expect(none.unknown).toEqual(['ebay-FR'])
    expect(resolveWhere(choice({ channels: ['tiktok'], markets: ['ZZ'] }), PLACES)).toMatchObject({ places: [], unknown: ['tiktok', 'ZZ'] })
  })
  it('a place where the business sells but has no ads is not in the choice', () => {
    const now = resolveWhere(WHERE_ALL, [...PLACES, place('ebay-ES', null, { hasAds: false })])
    expect(now.places.some((p) => p.id === 'ebay-ES')).toBe(false)
    expect(now.everything).toBe(true)
  })
  it('the first choice fits every business: no eBay is no unknown, neither of the two is all', () => {
    const amazonOnly = PLACES.filter((p) => p.channel === 'AMAZON')
    expect(plainWhere(WHERE_START, amazonOnly)).toEqual(WHERE_ALL)
    expect(resolveWhere(WHERE_START, amazonOnly)).toMatchObject({ unknown: [], everything: true })
    expect(resolveWhere(WHERE_START, [place('etsy-IT', 100)]).places).toHaveLength(1)
    expect(plainWhere(WHERE_START, PLACES)).toEqual(WHERE_START)
  })
  it('the query for the API stays what was asked, so no page reads twice', () => {
    const two = PLACES.filter((p) => p.channel !== 'GOOGLE')
    for (const all of [[], PLACES, two, [place('amazon-IT', 100)]]) expect(queryFor(WHERE_START, all)).toEqual({ channels: 'amazon,ebay' })
    for (const c of [WHERE_ALL, choice({ channels: ['ebay'], markets: ['DE'], split: 'market' }), choice({ places: ['amazon-IT', 'ebay-FR'] })]) expect(queryFor(c, PLACES)).toEqual(whereQuery(c))
  })
  it('but it asks for what the bar shows: all of a business without Amazon and eBay, and no channel the business lacks', () => {
    expect(queryFor({ ...WHERE_START, split: 'market' }, [place('google', 100)])).toEqual({ split: 'market' })
    expect(queryFor(choice({ channels: ['ebay', 'oldshop'], markets: ['IT'] }), PLACES)).toEqual({ channels: 'ebay', markets: 'IT' })
    // Nothing of it is left: the question stays, it must never turn into "everything".
    expect(queryFor(choice({ channels: ['oldshop'] }), PLACES)).toEqual({ channels: 'oldshop' })
  })
  it('no places at all (nothing connected): nothing chosen, nothing unknown', () => {
    expect(resolveWhere(WHERE_START, [])).toMatchObject({ places: [], channels: [], unknown: [] })
  })
  it('hasPlace asks a channel, or a channel in a market', () => {
    const now = resolveWhere(choice({ channels: ['amazon'], markets: ['IT'] }), PLACES)
    expect([hasPlace(now, 'AMAZON'), hasPlace(now, 'amazon', 'it'), hasPlace(now, 'amazon', 'DE'), hasPlace(now, 'ebay')]).toEqual([true, true, false, false])
  })
})

describe('words', () => {
  const words = (c: WhereChoice) => whereWords(plainWhere(c, PLACES), resolveWhere(c, PLACES), CARDS)
  it('lists', () => {
    expect([listWords([]), listWords(['A']), listWords(['A', 'B']), listWords(['A', 'B', 'C'])]).toEqual(['', 'A', 'A and B', 'A, B and C'])
    expect([shortList(['A']), shortList(['A', 'B', 'C']), shortList(['A', 'B'], 2)]).toEqual(['A', 'A +2', 'A, B'])
  })
  it('the choice as a sentence', () => {
    expect(words(WHERE_ALL)).toBe('All channels, all markets')
    expect(words(WHERE_START)).toBe('Amazon and eBay, all markets')
    expect(words(choice({ channels: ['ebay'], markets: ['DE'] }))).toBe('eBay, Germany')
    expect(words(choice({ channels: ['amazon', 'ebay'], markets: ['ES'] }))).toBe('Amazon, Spain')
    expect(words(choice({ places: ['amazon-IT', 'ebay-DE'] }))).toBe('Amazon Italy and eBay Germany')
    expect(words(choice({ places: ['ebay-FR'] }))).toBe('No place')
  })
  it('the closed bar on a phone', () => {
    const short = (c: WhereChoice) => whereShort(plainWhere(c, PLACES), resolveWhere(c, PLACES), CARDS)
    expect(short(WHERE_ALL)).toBe('Everything')
    expect(short(WHERE_START)).toBe('Amazon +1')
    expect(short(choice({ markets: ['DE'] }))).toBe('Germany')
    expect(short(choice({ channels: ['amazon'], markets: ['IT', 'DE'] }))).toBe('Amazon, Italy +1')
    expect(short(choice({ places: ['amazon-IT'] }))).toBe('Amazon Italy')
    expect(short(choice({ places: ['amazon-IT', 'ebay-IT'] }))).toBe('2 places')
  })
  it('market names: UK by our name, an unknown code as it is', () => {
    expect([marketName('IT'), marketName('UK'), marketName('??')]).toEqual(['Italy', 'United Kingdom', '??'])
  })
})

describe('money', () => {
  it('one total for each currency, the euro first, never one sum', () => {
    const sum = costOf([place('amazon-UK', 131_200), place('amazon-IT', 690_000), place('amazon-JP', 88_400), place('amazon-DE', 144_700)])
    expect(sum.sums).toEqual([{ currency: 'EUR', spendCents: 834_700 }, { currency: 'GBP', spendCents: 131_200 }, { currency: 'JPY', spendCents: 88_400 }])
    expect(costWords(sum)).toBe('€8,347 + £1,312 + JP¥88,400')
    expect(moneyWords('EUR', 0)).toBe('€0')
  })
  it('a cost nobody read is not zero', () => {
    expect(costNote([place('amazon-IT', null)])).toBe('Not read')
    expect(costNote([place('amazon-IT', 0)])).toBe('€0')
    expect(costNote([place('ebay-ES', null, { hasAds: false })])).toBe('No ads')
    expect(costNote([])).toBe('No ads')
    const foot = whereFoot(resolveWhere(WHERE_ALL, [place('amazon-IT', 1_000), place('ebay-IT', null)]), 30, CARDS)
    expect(foot).toEqual({ count: '2 places', text: 'ads cost €10 in 30 days. Not read: eBay Italy.' })
    expect(whereFoot(resolveWhere(WHERE_ALL, [place('ebay-IT', null)]), 30, CARDS).text).toBe('the ads cost of the last 30 days is not read yet.')
  })
  it('a person who may not see ads money sees no money, and no "not read"', () => {
    const p = place('amazon-IT', 1, { numbers: { cost: [{ currency: 'EUR' } as never], clicks: 1, views: 1, orders: 1 } })
    expect(costOf([p])).toMatchObject({ sums: [], notRead: [], hidden: true })
    expect(costNote([p])).toBe('')
    expect(whereFoot(resolveWhere(WHERE_ALL, [p]), 30, CARDS)).toEqual({ count: '1 place', text: '' })
  })
  it('the foot says what is left out', () => {
    expect(whereFoot(resolveWhere(choice({ markets: ['ES'], channels: ['amazon', 'ebay', 'google'] }), [...PLACES, place('etsy-FR', 1)]), 30, CARDS).text)
      .toBe('ads cost €773 in 30 days. eBay has no ads there. Google does not say a market, so it is left out.')
    expect(whereFoot(resolveWhere(choice({ places: ['ebay-FR'] }), PLACES), 30, CARDS)).toEqual({ count: '0 places', text: 'This link also names ebay-FR: this business has no ads there.' })
  })
})

describe('regions and quick picks', () => {
  it('headings only for a long list in more than one region', () => {
    const europe = ['IT', 'DE', 'FR', 'ES', 'NL', 'BE', 'PL', 'SE']
    expect(hasRegions(europe)).toBe(false)
    expect(hasRegions(['IT', 'US'])).toBe(false)
    expect(hasRegions([...europe, 'US'])).toBe(true)
    expect([regionOf('IT'), regionOf('US'), regionOf('JP'), regionOf('AU'), regionOf('AE')]).toEqual(['Europe', 'America', 'Asia', 'Pacific', 'Middle East and Africa'])
  })
  it('only what the business has', () => {
    expect(quickPicks(PLACES, CARDS).map((p) => p.label)).toEqual(['All', 'Amazon and eBay', 'Only Amazon', 'Only eBay'])
    expect(quickPicks(PLACES.filter((p) => p.channel !== 'GOOGLE'), CARDS).map((p) => p.label)).toEqual(['All', 'Only Amazon', 'Only eBay'])
    expect(quickPicks(PLACES.filter((p) => p.channel === 'AMAZON'), CARDS).map((p) => p.label)).toEqual(['All'])
    const many = [...PLACES, ...['FR', 'NL', 'BE', 'PL', 'US', 'CA'].map((m) => place(`amazon-${m}`, 1))]
    const last = quickPicks(many, CARDS).at(-1)!
    expect(last.label).toBe('Europe')
    expect(last.choice.markets).toEqual(['IT', 'DE', 'ES', 'FR', 'NL', 'BE', 'PL'])
    expect(channelsIn(many)).toEqual(['amazon', 'ebay', 'google'])
  })
})
