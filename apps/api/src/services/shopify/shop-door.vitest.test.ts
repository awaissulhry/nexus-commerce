/** The shared door of Claude's Shopify tools: which store, which products, and one change that is sent once. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const world = vi.hoisted(() => ({
  connections: [] as Array<Record<string, unknown>>, own: new Set<string>(), scopes: null as string[] | null, mode: 'live',
  products: [] as Array<{ id: string; sku: string; parentId: string | null }>,
  listings: [] as Array<{ externalListingId: string; productId: string; parentId: string | null }>,
  colours: [] as Array<{ familyId: string; shopifyProductId: string }>,
}))
vi.mock('../connection-resolver.service.js', () => ({
  listActiveConnections: async () => world.connections, isOwnConnection: (c: { id: string }) => world.own.has(c.id), resolveConnection: async () => ({ grantedScopes: world.scopes }),
}))
vi.mock('../shopify-publish-gate.service.js', async (original) => ({ ...(await original<object>()), getShopifyPublishMode: () => world.mode }))
vi.mock('./admin-client.js', () => ({ shopifyAdmin: vi.fn() }))
vi.mock('../../db.js', () => ({ default: {
  product: { findMany: async ({ where }: any) => world.products.filter((p) => (where.OR ? where.OR[0].id.in.includes(p.id) || where.OR[1].sku.in.includes(p.sku) : where.id.in.includes(p.id))) },
  channelListing: { findMany: async ({ where }: any) => { const ids = where.product.OR[0].id.in; return world.listings.filter((l) => ids.includes(l.productId) || ids.includes(l.parentId)).map((l) => ({ ...l, product: { parentId: l.parentId } })) } },
  shopifyColourProduct: { findMany: async ({ where }: any) => world.colours.filter((c) => where.familyId.in.includes(c.familyId)) },
} }))

import { GatewayNoAnswer, GatewayRefusal } from '../gateway/gateway.js'
import { sendToShop, shopHeld, shopLacks, shopProductsOf, theShop } from './shop-door.js'

beforeEach(() => { Object.assign(world, { connections: [], own: new Set(), scopes: null, mode: 'live', products: [], listings: [], colours: [] }) })

describe('which store', () => {
  it('takes the only one, asks when there are two, and never one that another business shares', async () => {
    expect(await theShop()).toEqual({ error: expect.stringContaining('no connected Shopify store') })
    world.connections = [{ id: 'a', accountLabel: 'Store A' }, { id: 'shared', accountLabel: 'Theirs' }]
    world.own = new Set(['a'])
    expect(await theShop()).toEqual({ accountId: 'a', name: 'Store A' })
    expect(await theShop('shared')).toEqual({ error: expect.stringContaining('no such Shopify store') })
    world.connections.push({ id: 'b', displayName: 'Store B' }); world.own.add('b')
    expect(await theShop()).toEqual({ error: expect.stringMatching(/2 Shopify stores \(Store A: a; Store B: b\)/) })
    expect(await theShop('b')).toEqual({ accountId: 'b', name: 'Store B' })
  })
  it('says in words when nothing would be sent, and which right is missing', async () => {
    expect(shopHeld()).toBeNull()
    world.mode = 'dry-run'; expect(shopHeld()).toMatch(/dry run/)
    world.mode = 'gated'; expect(shopHeld()).toMatch(/switched off/)
    expect(await shopLacks('a', 'write_discounts')).toBeNull()
    world.scopes = ['write_discounts']
    expect(await shopLacks('a', 'write_discounts')).toBeNull()
    expect(await shopLacks('a', 'read_discounts')).toBeNull()
    expect(await shopLacks('a', 'write_products')).toMatch(/write_products.*Settings, Channels/)
  })
})

describe('the Shopify products of Nexus products', () => {
  it('a size names its family, colours are products of their own, and what is unknown or not in the store is said', async () => {
    world.products = [{ id: 'f1', sku: 'JACKET', parentId: null }, { id: 'c1', sku: 'JACKET-M', parentId: 'f1' }, { id: 'f2', sku: 'GLOVE', parentId: null }, { id: 'f3', sku: 'BOOT', parentId: null }]
    world.listings = [{ externalListingId: '11', productId: 'f1', parentId: null }, { externalListingId: '11', productId: 'c1', parentId: 'f1' }, { externalListingId: 'not-a-number', productId: 'f3', parentId: null }]
    world.colours = [{ familyId: 'f2', shopifyProductId: 'gid://shopify/Product/21' }, { familyId: 'f2', shopifyProductId: 'gid://shopify/Product/22' }]
    expect(await shopProductsOf('a', ['JACKET-M', 'f1', 'GLOVE', 'BOOT', 'NOBODY', ' '])).toEqual({
      found: [{ productId: 'f1', sku: 'JACKET', gids: ['gid://shopify/Product/11'] }, { productId: 'f2', sku: 'GLOVE', gids: ['gid://shopify/Product/21', 'gid://shopify/Product/22'] }],
      unknown: ['NOBODY'], notThere: ['BOOT'],
    })
  })
})

describe('one change, sent once', () => {
  const send = (answer: () => Promise<unknown>) => { const graphql = vi.fn(answer); return { graphql, run: () => sendToShop(graphql as never, 'thing', 'mutation X { thing { id } }', {}) } }
  it('done, refused in the words of Shopify, or not sure; it never tries again', async () => {
    const ok = send(async () => ({ thing: { id: 1, userErrors: [] } }))
    expect(await ok.run()).toEqual({ state: 'DONE', payload: { id: 1, userErrors: [] } })
    const no = send(async () => ({ thing: { userErrors: [{ message: 'Code must be unique.' }] } }))
    expect(await no.run()).toMatchObject({ state: 'REFUSED', words: 'Shopify refused it: Code must be unique' })
    for (const fault of [new GatewayNoAnswer('SHOPIFY', 'graphql.thing', 'network', 'socket closed'), new Error('Shopify request failed (HTTP 502). Retry after checking the account and request status.'), new Error('The operation was aborted due to timeout')]) {
      const lost = send(async () => { throw fault })
      expect((await lost.run()).state, fault.message).toBe('NOT_SURE')
      expect(lost.graphql).toHaveBeenCalledTimes(1)
    }
    expect((await send(async () => ({ thing: null })).run()).state).toBe('NOT_SURE')
  })
  it('what never left the house, or was not allowed, is surely not done', async () => {
    const rights = await send(async () => { throw new Error('Access denied for thing field. Required access: `write_things` access scope.') }).run()
    expect(rights).toMatchObject({ state: 'REFUSED', words: expect.stringContaining('has not given Nexus this right') })
    expect((await send(async () => { throw new Error('Shopify writes are disabled by the server publish settings. The local preview is available.') }).run()).state).toBe('REFUSED')
    expect(GatewayRefusal).toBeTypeOf('function')
  })
})
