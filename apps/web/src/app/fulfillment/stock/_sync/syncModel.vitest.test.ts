import { describe, expect, it } from 'vitest'
import {
  actionTargets, channelCards, driftCount, expandMasterIds, filterListingRows, heldBanners, lastPushWords, listingConfirmWords, listingTickWords,
  modeWords, numbersTiles, productConfirmWords, productTickWords, productTick, productTickable, publishSaid, readAnswer, readProductTicks, rowTickable, sendingWords, sortListingRows, tickedAmazonRows, syncTotal, tickedIds, tickedListings, variantTick, variantTickable, withVariantFaces,
  type ProductMaster, type Row, type SyncPolicy,
} from './syncModel'
import { parseSyncParams } from './syncParams'

const row = (over: Partial<Row>): Row => ({
  lane: 'LISTING', sku: 'GALE-L', productId: 'p1', channel: 'AMAZON', marketplace: 'IT', mode: 'FOLLOW',
  intendedQty: 5, liveQty: 5, buffer: 0, routedLocations: ['IT-MAIN'], channelConnectionId: 'acc1', aliasKey: '', ...over,
})

const ROWS: Row[] = [
  row({}),
  row({ marketplace: 'DE', mode: 'PINNED', intendedQty: 7, liveQty: 9 }),
  row({ marketplace: 'DE', mode: 'FBA', intendedQty: null, liveQty: 12, sku: 'GALE-M' }),
  row({ channel: 'EBAY', marketplace: 'EBAY_IT', lane: 'SHARED', itemId: '2563', mode: 'EXCLUDED', productId: null, sku: 'GALE-M' }),
  row({ channel: 'ETSY', marketplace: 'GLOBAL', mode: 'PAUSED_POLICY', sku: 'MOSS-B', channelConnectionId: 'etsy1' }),
  row({ channel: 'AMAZON', marketplace: 'ES', mode: 'CLOSED', sku: 'AIR-V' }),
]

describe('Listings view filter (same as GET /sync-control/listings, plus Lane)', () => {
  it('filters channel, market (EBAY_ prefix dropped), mode, lane, SKU and drift', () => {
    const f = (q: string) => filterListingRows(ROWS, parseSyncParams(q)).length
    expect(f('')).toBe(6)
    expect(f('channel=EBAY,ETSY')).toBe(2)
    expect(f('market=IT')).toBe(2)
    expect(f('mode=FBA')).toBe(1)
    expect(f('lane=SHARED')).toBe(1)
    expect(f('q=moss')).toBe(1)
    expect(f('drift=1')).toBe(1) // PINNED 7→9; FBA has no intended number, so it is never drift
  })
  it('sorts by SKU, channel, market', () => {
    expect(sortListingRows(ROWS).map((r) => `${r.sku}|${r.channel}|${r.marketplace}`)[0]).toBe('AIR-V|AMAZON|ES')
  })
  it('FBA and Inactive rows cannot be ticked', () => {
    expect(ROWS.filter(rowTickable).map((r) => r.mode)).toEqual(['FOLLOW', 'PINNED', 'EXCLUDED', 'PAUSED_POLICY'])
  })
  it('counts drift like the grid (FBA never drifts)', () => {
    expect(driftCount(ROWS)).toBe(1)
  })
})

describe('channel cards and held banners', () => {
  const policies: SyncPolicy[] = [
    { channel: 'ETSY', marketplace: '*', pushesPaused: true, newListingDefaultMode: 'PAUSED' },
    { channel: 'EBAY', marketplace: 'DE', pushesPaused: false, newListingDefaultMode: 'PAUSED' },
  ]
  it('one card per channel in the Amazon · eBay · Shopify · Etsy order, with rows by mode and markets', () => {
    const cards = channelCards(ROWS, policies)
    expect(cards.map((c) => c.channel)).toEqual(['AMAZON', 'EBAY', 'ETSY'])
    const amazon = cards[0]!
    expect(amazon.rows).toBe(4)
    expect(modeWords(amazon.byMode)).toBe('Follow 1 · Pinned 1 · FBA 1 · Inactive 1')
    expect(amazon.markets.map((m) => m.code)).toEqual(['IT', 'DE', 'ES'])
    expect(amazon.note).toBe('EU markets share one quantity per SKU.')
    expect(amazon.held).toBeNull()
    const ebay = cards[1]!
    expect(ebay.markets.map((m) => m.code)).toEqual(['IT', 'DE'])
    expect(ebay.newListings).toBe('follow · DE: held')
    const etsy = cards[2]!
    expect(etsy.held?.channel).toBe('ETSY')
    expect(etsy.newListings).toBe('held')
    expect(etsy.markets).toEqual([{ code: 'GLOBAL', held: true, newHeld: true }])
  })
  it('says live or a dry run, the last number that arrived and what failed; on a dry run nothing is "Sending"', () => {
    const when = { now: Date.parse('2026-12-14T10:00:00Z'), timeZone: 'Europe/Rome' }
    const live = { channel: 'EBAY', mode: 'live', lastSentAt: '2026-12-14T08:20:00Z', failed24h: 2 }
    const dry = { channel: 'ETSY', mode: 'dry-run', lastSentAt: null, failed24h: 0 }
    expect([publishSaid(live).words, publishSaid(dry).words, publishSaid({ ...dry, mode: 'gated' }).words, publishSaid(undefined).words]).toEqual(['Publish: live', 'Publish: dry run', 'Publish: off', 'Publish: …'])
    expect([sendingWords(live, false), sendingWords(live, true), sendingWords(dry, false), sendingWords(undefined, false)]).toEqual(['Sending', 'Sending · part held', 'Nothing is sent', 'Sending'])
    expect(lastPushWords(live, when)).toEqual({ last: 'Today 09:20', failed: '2 failed in 24 h', bad: true })
    expect(lastPushWords(dry, when)).toEqual({ last: 'None in 30 days', failed: 'none failed in 24 h', bad: false })
  })
  it('one banner per held policy, with the rows it holds and who held it', () => {
    const audit = [{ id: 'a', createdAt: '2026-12-09T16:02:00Z', actor: 'owner@x', scopeType: 'POLICY', scopeName: 'ETSY:*', field: 'pushesPaused', after: { pushesPaused: true } }]
    const [b, ...rest] = heldBanners(policies, ROWS, audit)
    expect(rest).toHaveLength(0)
    expect(b).toMatchObject({ scope: 'Etsy (all markets)', rows: 1, heldBy: { actor: 'owner@x' } })
  })
})

describe('numbers (the 8 old tiles, words kept)', () => {
  it('Sync held = held + held by policy + excluded', () => {
    const tiles = numbersTiles({ rows: 10, listings: 9, shared: 1, products: 4, byMode: { PAUSED: 1, PAUSED_POLICY: 2, EXCLUDED: 3 }, routedLocations: 2, policies: 1 })
    expect(tiles.map((t) => t.label)).toEqual(['Listed SKUs', 'Rows', 'Follow', 'Pinned', 'Sync held', 'FBA (excluded)', 'Routed locations', 'Policies'])
    expect(tiles.find((t) => t.key === 'held')?.value).toBe(6)
    expect(numbersTiles(null).every((t) => t.value === null)).toBe(true)
  })
})

describe('actions', () => {
  it('a Listings selection: listing actions skip FBA, Inactive and shared rows; Exclude takes only shared rows', () => {
    const follow = actionTargets(ROWS, 'FOLLOW')
    expect(follow).toMatchObject({ listingCount: 3, sharedCount: 1, fbaSkipped: 1 })
    expect(follow.listings[0]).toEqual({ productId: 'p1', channel: 'AMAZON', marketplace: 'IT', channelConnectionId: 'acc1', aliasKey: '' })
    expect(actionTargets(ROWS, 'EXCLUDE')).toMatchObject({ listingCount: 0, sharedCount: 1 })
    expect(actionTargets(ROWS, 'PAUSE')).toMatchObject({ listingCount: 3, sharedCount: 0 })
    expect(listingConfirmWords('ZERO_PIN', actionTargets(ROWS, 'ZERO_PIN')).description).toContain('pushes quantity 0 NOW')
  })
  it('a product action says it covers only the rows the filters show', () => {
    const w = productConfirmWords('PIN', 2, parseSyncParams('market=IT&mode=FOLLOW'))
    expect(w.title).toBe('Pin — 2 products')
    expect(w.description).toContain('matching your filters (market IT, mode FOLLOW) — other markets/listings stay untouched.')
    expect(productConfirmWords('FOLLOW', 1, parseSyncParams('')).description).toContain('(all channels + markets)')
  })
  it('a group acts on its folded duplicate copies too', () => {
    const p = { masterId: 'm1', memberMasterIds: ['m2', 'm3'] } as unknown as ProductMaster
    expect(expandMasterIds(['m1', 'm9'], [p])).toEqual(['m1', 'm2', 'm3', 'm9'])
  })
  describe('ticks of products and variants', () => {
    const roll = (listings: number, fba = 0) => ({ listings, modeCounts: { FBA: fba } })
    const v = (id: string, listingCount: number, over: object = {}) => ({ id, sku: id, name: 'GALE', variant: null, own: false, actionable: true, listingCount, intendedTotal: 4, liveTotal: 3, rollup: roll(listingCount), ...over })
    const products = [
      { masterId: 'm1', memberMasterIds: ['m2'], listingCount: 9, rollup: roll(9), variants: [v('a', 4), v('b', 3, { rollup: roll(3, 3) }), v('m1', 2, { own: true, actionable: false })] },
      { masterId: 'm9', listingCount: 1, rollup: roll(1), variants: [] },
    ] as unknown as ProductMaster[]
    const read = (...keys: string[]) => { const t = readProductTicks(keys); return { ids: tickedIds(t, products), listings: tickedListings(t, products), n: [t.products.length, t.variants.length] } }
    it('the product only: the product with its folded copies', () => expect(read(productTick('m1'))).toEqual({ ids: ['m1', 'm2'], listings: 9, n: [1, 0] }))
    it('a variant only: that variant, nothing else', () => expect(read(variantTick('m1', 'a'))).toEqual({ ids: ['a'], listings: 4, n: [0, 1] }))
    it('both: the variant is inside the product, so it counts once', () => expect(read(productTick('m1'), variantTick('m1', 'a'), productTick('m9'))).toEqual({ ids: ['m1', 'm2', 'm9'], listings: 10, n: [2, 0] }))
    it('with a filter on: the confirm names the variants and the filter', () => {
      expect(productConfirmWords('PIN', 1, parseSyncParams('market=IT'), 2)).toMatchObject({ title: 'Pin — 1 product and 2 variants' })
      expect(productConfirmWords('PIN', 0, parseSyncParams('market=IT'), 2).description).toContain('across 2 variants matching your filters (market IT)')
      expect(productTickWords(0, 4, 6, 1)).toBe('1 variant ticked · 4 of their 6 listings shown by the filters')
    })
    it('no box on an FBA-only variant, nor on the line whose id means the whole product', () => {
      expect(products[0]!.variants.map(variantTickable)).toEqual([true, false, false])
    })
    it('sums come from the server; an FBA-only line has none', () => {
      expect(products[0]!.variants.map((x) => syncTotal(x, 'intendedTotal'))).toEqual([4, null, 4])
    })
  })
  it('a product with only FBA listings cannot be ticked', () => {
    const p = (fba: number, listings: number) => ({ rollup: { listings, modeCounts: { FBA: fba } } }) as unknown as ProductMaster
    expect(productTickable(p(3, 3))).toBe(false)
    expect(productTickable(p(2, 3))).toBe(true)
  })
})

describe('rows Amazon manages although they are not FBA rows', () => {
  const rows = [row({}), row({ marketplace: 'DE', amazonManaged: true })]
  it('the confirm of a number action says how many are left alone; Hold still covers them', () => {
    expect(rows.filter(rowTickable)).toHaveLength(2)
    for (const action of ['FOLLOW', 'PIN', 'ZERO_PIN', 'BUFFER']) {
      expect(listingConfirmWords(action, actionTargets(rows, action)).description).toContain('1 listing · 1 FBA row skipped (Amazon-managed)')
    }
    const hold = listingConfirmWords('PAUSE', actionTargets(rows, 'PAUSE')).description
    expect(hold).toContain('2 listings')
    expect(hold).not.toContain('Amazon-managed')
  })
  it('an Inactive row is never in the action, so it is not counted as Amazon-managed', () => {
    const t = actionTargets([...rows, row({ marketplace: 'ES', mode: 'CLOSED', amazonManaged: true })], 'ZERO_PIN')
    expect(t).toMatchObject({ listingCount: 2, amazonManaged: 1, fbaSkipped: 1 })
  })
  it('the products view counts them too', () => {
    const p = { masterId: 'm', amazonRows: 3, variants: [{ id: 'v', amazonRows: 2 }] } as unknown as ProductMaster
    expect(tickedAmazonRows({ products: ['m'], variants: [] }, [p])).toBe(3)
    expect(tickedAmazonRows({ products: [], variants: [{ id: 'v', masterId: 'm' }] }, [p])).toBe(2)
    expect(productConfirmWords('ZERO_PIN', 1, parseSyncParams(''), 0, 3).description).toContain('FBA stays Amazon-managed (3 rows skipped)')
    expect(productConfirmWords('PAUSE', 1, parseSyncParams(''), 0, 3).description).not.toContain('skipped')
  })
})

describe('reading the action answer', () => {
  it('rows no warehouse feeds are named, with what happened to them', () => {
    expect(readAnswer('FOLLOW', 200, { updated: 2, notCounted: 1 })).toEqual({ kind: 'ok', notice: 'Set Follow: updated 2, unchanged 0, FBA skipped 0, 1 with no warehouse that feeds them (number kept, nothing sent)' })
  })
  it('ok → the old notice words', () => {
    expect(readAnswer('PIN', 200, { updated: 12, unchanged: 3, skippedFba: 2, skippedInactive: 1, euExpanded: 4, scopedOut: 9, recascadeQueued: 5 })).toEqual({
      kind: 'ok',
      notice: "Pin: updated 12, unchanged 3, FBA skipped 2, 1 Inactive left alone (change those in the product sheet's Status column), with 4 rows of the other EU markets, 9 outside filters untouched, the numbers of 5 products are sent again",
    })
  })
  it('Amazon EU 409 euExpandRequired → the true scope, nothing written', () => {
    const a = readAnswer('PIN', 409, { euExpandRequired: true, error: 'Amazon keeps ONE quantity…', preview: [{ sku: 'GALE-L', addedMarkets: ['DE', 'FR'] }], addedRowCount: 2 })
    expect(a).toEqual({ kind: 'euExpand', sentence: 'Amazon keeps ONE quantity…', preview: [{ sku: 'GALE-L', addedMarkets: ['DE', 'FR'] }], addedRows: 2 })
  })
  it('eBay zero refused, partial, all inactive, too many, a plain 409 and a failure', () => {
    expect(readAnswer('ZERO_PIN', 409, { code: 'EBAY_ZERO_REFUSED', error: 'X on eBay IT: … Nothing was changed.' }).kind).toBe('ebayZero')
    expect(readAnswer('PIN', 200, { updated: 3, error: 'stopped after 1840' })).toEqual({ kind: 'partial', sentence: 'Pin PARTIAL — stopped after 1840' })
    expect(readAnswer('FOLLOW', 400, { error: 'Every listing chosen is Inactive (selling is paused), so …' }).kind).toBe('allInactive')
    expect(readAnswer('FOLLOW', 400, { error: 'max 2000 targets per call' }).kind).toBe('tooMany')
    expect(readAnswer('FOLLOW', 400, { error: 'Close offer and Reopen offer are no longer in Sync Control.' }).kind).toBe('offerMoved')
    expect(readAnswer('FOLLOW', 409, { error: 'The same request is still running.' })).toEqual({ kind: 'conflict', sentence: 'The same request is still running.' })
    expect(readAnswer('BUFFER', 500, null)).toEqual({ kind: 'failed', sentence: 'Buffer failed: HTTP 500' })
  })
})

describe('the product page rows', () => {
  it('take the name, variant and photo of their own variant; a row of no known variant keeps its SKU', () => {
    const variants = [{ id: 'p1', name: 'GALE Jacket', imageUrl: 'l.jpg', variant: 'Black · L' }] as ProductMaster['variants']
    const [known, unknown] = withVariantFaces({ variants, children: [row({}), row({ productId: 'other', sku: 'X' })] })
    expect(known).toMatchObject({ sku: 'GALE-L', name: 'GALE Jacket', imageUrl: 'l.jpg', variant: 'Black · L', intendedQty: 5 })
    expect(unknown).toEqual(row({ productId: 'other', sku: 'X' }))
    expect(withVariantFaces(null)).toEqual([])
  })
})

describe('the bulk bar line', () => {
  it('products: "n products ticked · m of their k listings shown by the filters"', () => {
    expect(productTickWords(2, 14, 40)).toBe('2 products ticked · 14 of their 40 listings shown by the filters')
    expect(productTickWords(1, 5, 5)).toBe('1 product ticked · 5 listings')
    expect(productTickWords(2, 14, null)).toBe('2 products ticked · 14 listings shown by the filters')
  })
  it('listings: kept across pages', () => {
    expect(listingTickWords(3)).toBe('3 listings ticked · kept across pages')
  })
})
