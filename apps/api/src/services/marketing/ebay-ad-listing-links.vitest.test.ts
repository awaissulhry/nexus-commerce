/**
 * An eBay ad knows its product and which of the product's listings it promotes: the main one or an alias by name.
 * Several live listings of one product are normal. Where no single listing carries the item number: "Not linked".
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))

import { ebayListingLinks } from './ebay-ad-listing-links.service.js'
import { ebayCampaignDetail } from './ebay-ads-read.service.js'

const OTHER = 'ws_listing_links_other'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
let connection = ''

const product = (id: string, extra: Record<string, unknown> = {}) => db().product.create({ data: { id, sku: `SKU-${id}`, name: `Product ${id}`, basePrice: '50.00', ...extra } as never })
const listing = (productId: string, marketplace: string, itemId: string, aliasId: string | null = null) =>
  db().channelListing.create({ data: { productId, channel: 'EBAY', channelMarket: `EBAY_${marketplace}`, region: marketplace, marketplace, externalListingId: itemId, channelConnectionId: connection, aliasId, aliasKey: aliasId ?? '' } as never })
const alias = (id: string, productId: string, label: string, position: number, marketplace = 'IT') =>
  db().productListingAlias.create({ data: { id, productId, channel: 'EBAY', marketplace, channelConnectionId: connection, label, position } })

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`, [OTHER])
  await inside(async () => {
    connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER-LINKS' } as never })).id
    await product('glove')
    await product('glove-m', { parentId: 'glove' })
    await product('glove-l', { parentId: 'glove' })
    await product('scarf')
    await product('shell', { productType: 'EBAY_LISTING_SHELL' })
    await alias('al-1', 'glove', 'Winter title', 1)
    await alias('al-2', 'glove', 'Gift title', 2)
    // The main listing and two aliases: one item number each, on the rows of the whole family.
    for (const p of ['glove', 'glove-m', 'glove-l']) {
      await listing(p, 'IT', '1001')
      await listing(p, 'IT', '1002', 'al-1')
      await listing(p, 'IT', '1003', 'al-2')
    }
    await listing('glove', 'UK', '1004')
    await listing('scarf', 'DE', '2001')
    await listing('shell', 'IT', '3001')
    // One number on two products: nobody can say which.
    await listing('scarf', 'IT', '4001')
    await listing('glove', 'FR', '4001')
    await listing('scarf', 'FR', '4001')
  })
}, 180_000)
afterAll(async () => { await database?.close() })

const linksOf = (market: string, ...ids: Array<string | null>) => inside(async () => {
  const linkOf = await ebayListingLinks(ids.map((listingId) => ({ marketplace: market, listingId })))
  return ids.map((id) => linkOf(market, id))
})

describe('ebayListingLinks', () => {
  it('three live listings of one product: each ad names the product and its own listing', async () => {
    const links = await linksOf('EBAY_IT', '1001', '1002', '1003')
    expect(links).toEqual([
      { linked: true, productId: 'glove', sku: 'SKU-glove', name: 'Product glove', aliasId: null, label: 'Main listing', position: 0, status: 'ACTIVE' },
      { linked: true, productId: 'glove', sku: 'SKU-glove', name: 'Product glove', aliasId: 'al-1', label: 'Winter title', position: 1, status: 'ACTIVE' },
      { linked: true, productId: 'glove', sku: 'SKU-glove', name: 'Product glove', aliasId: 'al-2', label: 'Gift title', position: 2, status: 'ACTIVE' },
    ])
  })

  it('eBay says GB, listings say UK: the same market', async () => {
    expect((await linksOf('EBAY_GB', '1004'))[0]).toMatchObject({ linked: true, productId: 'glove' })
  })

  it('no match is "Not linked" with the reason, never a guess', async () => {
    expect(await linksOf('EBAY_IT', '9999', null, '2001', '3001')).toEqual([
      { linked: false, label: 'Not linked', why: 'no_listing' },
      { linked: false, label: 'Not linked', why: 'no_listing' },
      { linked: false, label: 'Not linked', why: 'no_listing' }, // this number is a listing in Germany
      { linked: false, label: 'Not linked', why: 'placeholder' },
    ])
    expect(await linksOf('EBAY_FR', '4001')).toEqual([{ linked: false, label: 'Not linked', why: 'several' }])
  })

  it("another business's listing never links", async () => {
    await inside(async () => {
      const linkOf = await ebayListingLinks([{ marketplace: 'EBAY_IT', listingId: '1002' }])
      expect(linkOf('EBAY_IT', '1002')).toEqual({ linked: false, label: 'Not linked', why: 'no_listing' })
    }, OTHER)
  })

  it('the campaign page carries it on every ad', () => inside(async () => {
    await db().ebayCampaign.create({ data: { id: 'c-links', channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: 'EXT-LINKS', name: 'General', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: new Date('2026-01-01') } as never })
    for (const listingId of ['1002', '9999']) await db().ebayAd.create({ data: { campaignId: 'c-links', marketplace: 'EBAY_IT', listingId, status: 'ACTIVE' } as never })
    const detail = await ebayCampaignDetail('c-links', { windowDays: '7' } as never)
    expect(new Map(detail!.ads.map((a) => [a.listingId, a.listing.label]))).toEqual(new Map([['1002', 'Winter title'], ['9999', 'Not linked']]))
  }))
})
