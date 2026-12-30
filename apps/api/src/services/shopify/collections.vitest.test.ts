/** The collections of a Shopify store: what is read, what is sent and how often, against a made-up store that keeps its state. No database. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { collectionGid, productGid, publicationGid, shopWithCollections } from '../../test-support/shop-with-collections.js'

const world = vi.hoisted(() => ({ listings: [] as Array<{ externalListingId: string; sku: string }> }))
vi.mock('./admin-client.js', () => ({ shopifyAdmin: vi.fn(), assertShopifyResult: vi.fn() }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../../db.js', () => ({ default: {
  product: { findMany: async () => [] }, shopifyColourProduct: { findMany: async () => [] },
  channelListing: { findMany: async ({ where }: { where: { externalListingId: { in: string[] } } }) => world.listings.filter((l) => where.externalListingId.in.includes(l.externalListingId)).map((l) => ({ externalListingId: l.externalListingId, product: { id: `id-${l.sku}`, sku: l.sku, parent: null } })) },
} }))

import {
  channelsNamed, countForRules, deleteCollection, differences, findCollection, fitsRule, htmlOf, jobPace, linksOf, madeOf, makeCollection, moved, movesFor, namedProducts, plainRules, productsByHand, readCollection, salesChannels, takesByHand,
  usedIn, wantedOrder, wordsIn, wordsOf, writeParts, type Rule, type ShopCollection, type Store,
} from './collections.service.js'

const shop = shopWithCollections({ name: 'Made up', language: 'it', languages: ['it', 'de'] })
const store: Store = { accountId: 'a', graphql: shop.graphql as never, currency: 'EUR' }
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => productGid(from + i))
const one = async (id: string) => (await readCollection(store, id))!
beforeEach(() => { shop.reset(); world.listings = []; Object.assign(jobPace, { firstMs: 1, everyMs: 1, endMs: 30 }); for (const id of ids(1, 9)) shop.product(Number(id.split('/').pop())) })

describe('the order of the products', () => {
  it('🔴 moves count as Shopify makes them: its own example, and 300 orders in which every list comes out as wanted', () => {
    expect(moved(['A', 'B', 'C', 'D', 'E'], [{ id: 'E', newPosition: '1' }, { id: 'C', newPosition: '4' }])).toEqual(['A', 'E', 'B', 'D', 'C'])
    // A small made-up die, the same on every day.
    let seed = 7
    const die = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    for (let round = 0; round < 300; round += 1) {
      const now = Array.from({ length: die(14) }, (_, i) => `p${i}`), wanted = [...now]
      for (let i = wanted.length - 1; i > 0; i -= 1) { const j = die(i + 1); [wanted[i], wanted[j]] = [wanted[j], wanted[i]] }
      const moves = movesFor(now, wanted)
      expect(moved(now, moves)).toEqual(wanted)
      expect(moves.length).toBeLessThan(Math.max(now.length, 1))
    }
  })
  it('only what must move moves: one named first is one move, and one move back', () => {
    const now = ids(1, 9), wanted = wantedOrder(now, [productGid(9), productGid(77)])
    expect(movesFor(now, wanted)).toEqual([{ id: productGid(9), newPosition: '0' }])
    expect(movesFor(wanted, now)).toEqual([{ id: productGid(9), newPosition: '8' }])
    expect(movesFor(now, now)).toEqual([])
  })
})

describe('words', () => {
  it('🔴 plain words become paragraphs, simple HTML stays, and nothing that runs or looks elsewhere gets in', () => {
    expect(htmlOf('Uno & due\ntre\n\nTaglia < 40')).toEqual({ html: '<p>Uno &amp; due<br>tre</p><p>Taglia &lt; 40</p>' })
    for (const fine of ['<p>Ciao <strong>a tutti</strong><br/></p>', '<ul><li>Uno</li></ul>', '<a href="https://example.test/a?b=1&amp;c=2">qui</a>', '<a href="/collections/x">qui</a>', '<p>a < b</p>'.replace(' < b', '')]) expect(htmlOf(fine), fine).toEqual({ html: fine })
    for (const bad of ['<script>x</script>', '<img src=x onerror=y>', '<p style="position:fixed">x</p>', '<a href="javascript:x">x</a>', '<a href="//evil.test">x</a>', '<a href="http://x.test">x</a>', '<iframe>', '<p onclick="x">y</p>', 'a <b', '<!-- x -->', '<a onclick="x" href="/y">z</a>', '<a href="/&#47;evil.test">x</a>', '<a href="/\\evil.test">x</a>', '<a href="https://a.test" title="hidden words">x</a>', '<a href="https:///x">x</a>'])
      expect(htmlOf(bad), bad).toMatchObject({ error: expect.stringContaining('Use plain words') })
    expect(wordsOf('<p>Uno &amp; due<br>tre</p><p>Taglia &lt; 40</p>')).toBe('Uno & due\ntre\nTaglia < 40')
  })
})

describe('rules', () => {
  const p = { title: 'Giacca Moto Pro', vendor: 'Brand', productType: 'Jacket', tags: ['Estate', 'moto'], priceRangeV2: { minVariantPrice: { amount: '80.0' }, maxVariantPrice: { amount: '120.0' } } }
  it('a product fits as in Shopify: no matter how it is written, and by the price of any size', () => {
    const fits = (field: Rule['field'], is: string, value: string) => fitsRule({ field, is, value }, p)
    expect([fits('tag', 'is', 'estate'), fits('tag', 'is-not', 'ESTATE'), fits('tag', 'is', 'est'), fits('tag', 'is-not', 'inverno')]).toEqual([true, false, false, true])
    expect([fits('title', 'contains', 'moto'), fits('title', 'contains-not', 'moto'), fits('title', 'starts-with', 'giacca'), fits('title', 'ends-with', 'pro'), fits('type', 'is', 'jacket'), fits('vendor', 'is-not', 'brand')]).toEqual([true, false, true, true, true, false])
    expect([fits('price', 'less-than', '100'), fits('price', 'more-than', '100'), fits('price', 'more-than', '120'), fits('price', 'is', '100.00'), fits('price', 'is-not', '100')]).toEqual([true, true, false, true, true])
  })
  it('🔴 a rule with several words is read as several rules only where that means the same', async () => {
    const both = shop.add({ title: 'Any', match: 'ANY', rules: [{ kind: 'ProductTag', relation: 'TAGGED_WITH', matchType: 'ANY', values: ['a', 'b'] }, { kind: 'ProductType', values: ['c'] }] })
    expect(plainRules(await one(both.id))).toEqual({ match: 'any', list: [{ field: 'tag', is: 'is', value: 'a' }, { field: 'tag', is: 'is', value: 'b' }, { field: 'type', is: 'is', value: 'c' }] })
    const mixed = shop.add({ title: 'Mixed', match: 'ALL', rules: [{ kind: 'ProductTag', relation: 'TAGGED_WITH', matchType: 'ANY', values: ['a', 'b'] }, { kind: 'ProductType', values: ['c'] }] })
    expect(plainRules(await one(mixed.id))).toBeNull()
    const single = shop.add({ title: 'Single', match: 'ALL', rules: [{ kind: 'ProductTag', relation: 'TAGGED_WITH', matchType: 'ANY', values: ['a', 'b'] }] })
    expect(plainRules(await one(single.id))).toMatchObject({ match: 'any' })
  })
  it('🔴 what Nexus cannot write back it says: other collections, an app, products kept out, both ways, and a store that says nothing', async () => {
    const hand = shop.add({ title: 'Hand', hand: [productGid(1)] }), rules = shop.add({ title: 'Rules', rules: [{ kind: 'ProductType', values: ['Jacket'] }] }), sub = shop.add({ title: 'Sub', hand: [] }), app = shop.add({ title: 'App', hand: [productGid(1)] })
    const both = shop.add({ title: 'Both', rules: [{ kind: 'ProductType', values: ['Gloves'] }] }), out = shop.add({ title: 'Out', rules: [{ kind: 'ProductType', values: ['Jacket'] }] })
    sub.sources[0].type = 'collections'; sub.sources[0].from = ['Hand']; app.sources[0].shareable = true; both.sources[0].selections = [productGid(2)]; out.sources[0].out = [productGid(1)]
    const made = Object.fromEntries(await Promise.all([hand, rules, sub, app, both, out].map(async (c) => { const it = await one(c.id); return [c.title, [madeOf(it), takesByHand(it), plainRules(it) !== null]] })))
    expect(made).toEqual({ Hand: ['by hand', true, false], Rules: ['by rules', false, true], Sub: ['in another way', false, false], App: ['in another way', false, false], Both: ['by hand and by rules', true, false], Out: ['in another way', false, false] })
    const silent = { ...(await one(hand.id)), sources: [] } as ShopCollection
    expect([madeOf(silent), takesByHand(silent), madeOf({ ...silent, products: 0 }), takesByHand({ ...silent, products: 0 })]).toEqual(['in another way', false, 'by hand', true])
  })
  it('counts at most a thousand products and says when there are more', async () => {
    for (let n = 10; n <= 1050; n += 1) shop.product(n, { tags: n % 2 ? ['odd'] : [] })
    const { count, examples, whole } = await countForRules(store, { match: 'all', list: [{ field: 'tag', is: 'is', value: 'odd' }] })
    expect([count, examples.length, whole]).toEqual([495, 5, false])
    expect(shop.of('NexusProductsForRules')).toHaveLength(10)
  })
})

describe('what is sent', () => {
  it('🔴 more than 250 products go in several calls, each product once; a first one makes the place where they are kept', async () => {
    for (let n = 10; n <= 620; n += 1) shop.product(n)
    const c = shop.add({ title: 'Empty', sortOrder: 'MANUAL' })
    expect(c.sources).toEqual([])
    const wanted = { hand: Object.fromEntries(ids(1, 600).map((id) => [id, true])) }
    expect(await writeParts(store, c.id, wanted)).toEqual({ stopped: null, sent: wanted })
    const sent = shop.of('NexusCollectionUpdate').map((v) => v.collection)
    expect(sent[0].sourcesToCreate[0].source.inclusion.selections).toHaveLength(250)
    expect(sent.slice(1).map((s) => s.sourcesToUpdate[0].condition.inclusion.selectionsToAdd.length)).toEqual([250, 100])
    expect((await productsByHand(store, await one(c.id))).size).toBe(600)
    expect(c.sources).toHaveLength(1)
    // Said once more, there is nothing to send.
    await writeParts(store, c.id, wanted)
    expect(shop.of('NexusCollectionUpdate')).toHaveLength(3)
  })
  it('🔴 an order that needs more than 250 moves: each part is looked at when its answer is lost, and none goes twice', async () => {
    for (let n = 10; n <= 600; n += 1) shop.product(n)
    const c = shop.add({ title: 'Long', hand: ids(1, 600) }), back = [...ids(1, 600)].reverse()
    shop.fault = { op: 'NexusCollectionReorder', how: 'lost-after' }
    expect(await writeParts(store, c.id, { sequence: back })).toEqual({ stopped: null, sent: { sequence: back } })
    expect(shop.members(c)).toEqual(back)
    expect(shop.of('NexusCollectionReorder').map((v) => v.moves.length)).toEqual([250, 250, 99])
    shop.fault = { op: 'NexusCollectionReorder', how: 'lost-before' }
    expect(await writeParts(store, c.id, { sequence: ids(1, 600) })).toMatchObject({ unsure: { sequence: expect.any(Array) }, stopped: expect.stringContaining('did not send it again') })
    expect(shop.of('NexusCollectionReorder')).toHaveLength(4)
  })
  it('🔴 it stops at the first thing that does not go, so a sales channel never shows half a collection', async () => {
    const c = shop.add({ title: 'Half', hand: [productGid(1)] })
    shop.fault = { op: 'NexusCollectionUpdate', how: 'refused' }
    const channels = { [publicationGid(1)]: { name: 'Online Store', on: true } }
    expect(await writeParts(store, c.id, { title: 'New', channels })).toEqual({ stopped: 'Shopify refused it: Shopify says no to this', sent: {} })
    expect(shop.changes()).toEqual(['NexusCollectionUpdate'])
    expect(c.on.size).toBe(0)
  })
  it('🔴 other languages: words in, words out, and in words when the own language has nothing they could stand for', async () => {
    const c = shop.add({ title: 'Estate', hand: [] })
    expect(await writeParts(store, c.id, { words: { de: { title: 'Sommer' } } })).toEqual({ stopped: null, sent: { words: { de: { title: 'Sommer' } } } })
    c.title = 'Altro'
    expect(await wordsIn(store, c.id, 'de')).toMatchObject({ words: { title: 'Sommer', text: null }, old: ['title'] })
    expect(await writeParts(store, c.id, { words: { de: { title: null } } })).toMatchObject({ stopped: null })
    expect(c.words.get('de')!.size).toBe(0)
    expect(await writeParts(store, c.id, { words: { de: { seoTitle: 'x' } } })).toMatchObject({ stopped: expect.stringContaining('the store\'s own language has no title for search engines') })
  })
  it('🔴 a lost answer to a new one: found among the newest; two new ones with this title are not guessed', async () => {
    shop.add({ title: 'Estate', hand: [] })
    shop.fault = { op: 'NexusCollectionCreate', how: 'lost-after' }
    const made = await makeCollection(store, { title: 'Estate', sort: 'MANUAL', products: [productGid(1)] })
    expect(made).toMatchObject({ stopped: null, id: [...shop.collections.keys()].at(-1) })
    // Somebody else makes one with the same title at the same moment.
    const real = shop.graphql
    const both: Store = { ...store, graphql: (async (query: string, variables: Record<string, unknown>) => { if (query.includes('NexusCollectionCreate')) { shop.add({ title: 'Estate', hand: [] }); shop.fault = { op: 'NexusCollectionCreate', how: 'lost-after' } } return real(query, variables) }) as never }
    expect(await makeCollection(both, { title: 'Estate', sort: 'MANUAL', products: [productGid(1)] })).toMatchObject({ id: null, unsure: true, stopped: expect.stringContaining('2 new collections called “Estate”') })
    expect(shop.of('NexusCollectionCreate')).toHaveLength(2)
  })
  it('one that is gone meanwhile is said, for a change and for a delete', async () => {
    expect(await writeParts(store, collectionGid(1), { title: 'x' })).toEqual({ stopped: 'The store does not show this collection (any more)', sent: {} })
    expect(await deleteCollection(store, collectionGid(1))).toEqual({ stopped: 'Shopify refused it: Collection does not exist' })
  })
})

describe('what is found', () => {
  it('🔴 the address of one and the title of another are not mixed up', async () => {
    shop.add({ title: 'Estate 2025', handle: 'estate', hand: [] }); const other = shop.add({ title: 'Estate', handle: 'estate-1', hand: [] })
    expect(await findCollection(store, 'Estate')).toMatchObject({ error: expect.stringContaining('fits 2 collections') })
    expect(await findCollection(store, 'estate-1')).toMatchObject({ collection: { id: other.id } })
    expect(await findCollection(store, other.id)).toMatchObject({ collection: { title: 'Estate' } })
  })
  it('sales channels by the name in Shopify; one without a name by its number; two alike are not guessed', async () => {
    shop.channels = [{ id: publicationGid(1), name: 'Online Store', catalog: { __typename: 'AppCatalog', title: 'Channel Catalog 1' } }, { id: publicationGid(2), name: null, catalog: null }, { id: publicationGid(3), name: null, catalog: { __typename: 'CompanyLocationCatalog', title: 'Wholesale' } }, { id: publicationGid(4), name: 'Shop', catalog: null }, { id: publicationGid(5), name: 'Shop', catalog: null }]
    const all = await salesChannels(store)
    expect(all.map((c) => c.name)).toEqual(['Online Store', 'Sales channel 2', 'Shop', 'Shop'])
    expect(channelsNamed(all, ['online  store', publicationGid(5)])).toMatchObject({ channels: [{ name: 'Online Store' }, { id: publicationGid(5) }] })
    expect(channelsNamed(all, ['Shop'])).toMatchObject({ error: expect.stringContaining('2 sales channels called “Shop”') })
    expect(channelsNamed(all, ['Wholesale'])).toMatchObject({ error: expect.stringContaining('no sales channel “Wholesale”') })
  })
  it('products by their number in the store, with the SKU of Nexus when it knows them; one that is gone is said', async () => {
    world.listings = [{ externalListingId: '2', sku: 'GLOVE' }]
    expect(await namedProducts(store, [productGid(3), productGid(2), productGid(99)])).toMatchObject({ list: [{ id: productGid(3), sku: null }, { id: productGid(2), sku: 'GLOVE' }], notThere: [productGid(99)], unknown: [] })
  })
  it('🔴 where it is used: what Shopify did not say is not taken for "nowhere"', async () => {
    const c = shop.add({ title: 'Estate', hand: [] })
    shop.menus = [{ title: 'Footer', items: [{ title: 'x', resourceId: 'gid://shopify/Page/501' }] }]
    expect(await usedIn(store, c.id)).toEqual({ menus: [], discounts: [] })
    shop.fault = { op: 'NexusShopMenus', how: 'denied' }
    expect(await usedIn(store, c.id)).toEqual({ menus: null, discounts: [] })
    shop.discounts = Array.from({ length: 60 }, (_, i) => ({ title: `CODE${i}`, collections: [collectionGid(1)] }))
    expect((await usedIn(store, c.id)).discounts).toBeNull()
  })
  it('🔴 links are read as a browser opens them, whatever way they are written', () => {
    expect(linksOf(`<p><a class="x" href='https://a.test/?q=1&amp;r=2'>Uno</a> <a href=/b>D<b>ue</b></a><A HREF="&#104;ttps://c.test"><img src="x"></A></p>`)).toEqual([{ words: 'Uno', to: 'https://a.test/?q=1&r=2' }, { words: 'Due', to: '/b' }, { words: '(a picture)', to: 'https://c.test' }])
    const [a, b] = ['<p><a href="/a">x</a></p>', '<p><a href="/b">x</a></p>']
    expect([differences({ html: a }, { html: b }), differences({ html: a }, { html: a }), differences({ words: { de: { text: a } } }, { words: { de: { text: b } } })]).toEqual([['html'], [], ['words']])
    // Only the look: taken when it stands there in any new way, not taken when the old text stands there still.
    const [plain, bold] = ['<p>x</p>', '<p><b>x</b></p>']
    expect([differences({ html: plain }, { html: bold }, { html: plain }), differences({ html: '<p><strong>x</strong></p>' }, { html: bold }, { html: plain }), differences({ html: bold }, { html: bold }, { html: plain })]).toEqual([['html'], [], []])
  })
  it('two states are compared by what a buyer reads, not by how it is written', () => {
    expect(differences({ html: '<p>Uno</p>\n<p>Due</p>', seoTitle: null, rules: { match: 'all', list: [{ field: 'price', is: 'is', value: '50.0' }] } }, { html: '<p>Uno</p><p>Due</p>', seoTitle: '', rules: { match: 'any', list: [{ field: 'price', is: 'is', value: '50' }] } })).toEqual([])
    expect(differences({ title: 'A', words: { de: { title: null } } }, { title: 'B', words: { de: { title: 'x' } } })).toEqual(['title', 'words'])
  })
})
