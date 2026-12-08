/**
 * SAFE-2 (Bulk Operations) — a bulk save says what it sent, names its operation, and (for the bulk page) starts no listing.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. The writer threw the master price cascade's result away, so the sheet could only say "saved": never how many
 *      channel sends were queued, how many were held (a paused listing, a draft) and how many listings were refused
 *      (another currency, the product's bounds, Amazon's own minimum or maximum). `sends` answers it per operation.
 *   2. Each unit wrote an anonymous `BulkOperation` row: no person, no operation. A 2,000-row paste was 2,000 rows a
 *      history could not group. Every row now carries the operation's id (the client's, else one made here) and the person.
 *   3. A channel save on a product with no listing there started draft listings for its whole family. The bulk page
 *      sends `startDrafts: false`: the change is refused by name and nothing is started.
 *
 * Real writer, real cascade, real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../outbound-enqueue.js')>()), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(async () => []), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn()))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { applyProductBulkSave } from './bulk-save.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const context = { formulaCascade: false, userId: 'user-bulk', logger: { warn: vi.fn(), error: vi.fn() } }
const accounts: Record<string, string> = {}
const ebayDE = { channel: 'EBAY' as const, marketplace: 'DE', aliasKey: '' }

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'Germany', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'FAKE-IT-ID' } as never })
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'UK', name: 'United Kingdom', currency: 'GBP', region: 'UK', language: 'en', languages: ['en'], marketplaceId: 'FAKE-UK-ID' } as never })
  accounts.ebay = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'safe2-sends', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })).id
  accounts.amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'safe2-sends', isActive: true, isPrimary: true, externalAccountId: 'FAKE-SELLER' } as never })).id

  // One product at master 10, four live listings that follow it.
  await prisma.product.create({ data: { id: 'sends-p', sku: 'SENDS-P', name: 'Sends', basePrice: 10 } })
  const live = { productId: 'sends-p', listingStatus: 'ACTIVE', isPublished: true, price: 10, masterPrice: 10, followMasterPrice: true, pricingRule: 'FIXED' }
  await prisma.channelListing.createMany({ data: [
    // queued: an eBay listing that follows the master.
    { ...live, id: 'sends-ebay', channel: 'EBAY', marketplace: 'DE', channelMarket: 'EBAY_DE', region: 'EU', channelConnectionId: accounts.ebay, externalListingId: 'ITEM-1' },
    // held: the same market under an alias, paused by the operator.
    { ...live, id: 'sends-paused', channel: 'EBAY', marketplace: 'DE', channelMarket: 'EBAY_DE', region: 'EU', channelConnectionId: accounts.ebay, aliasKey: 'second', externalListingId: 'ITEM-2', syncPaused: true },
    // refused (currency): Amazon UK sells in GBP, the master is EUR.
    { ...live, id: 'sends-uk', channel: 'AMAZON', marketplace: 'UK', channelMarket: 'AMAZON_UK', region: 'UK', channelConnectionId: accounts.amazon, externalListingId: 'B0SENDSUK' },
    // refused (Amazon bounds): the seller's minimum price on Amazon IT is 11.
    { ...live, id: 'sends-it', channel: 'AMAZON', marketplace: 'IT', channelMarket: 'AMAZON_IT', region: 'EU', channelConnectionId: accounts.amazon, externalListingId: 'B0SENDSIT',
      platformAttributes: { amazonOffer: { minimum_seller_allowed_price: 11 } } },
  ] as never })

  // Two families with no eBay DE listing at all (for `startDrafts`: the refusal, and the control).
  for (const root of ['nodraft', 'drafted']) {
    await prisma.product.create({ data: { id: root, sku: root.toUpperCase(), name: root, basePrice: 10, isParent: true } })
    for (const v of ['a', 'b']) await prisma.product.create({ data: { id: `${root}-${v}`, sku: `${root.toUpperCase()}-${v.toUpperCase()}`, name: `${root} ${v}`, basePrice: 10, parentId: root } })
  }
}), 120_000)
afterAll(async () => { await state.db?.close() }, 30_000)

describe('SAFE-2 — what a bulk save sent', () => {
  it('a master price change answers queued · held · refused, and its BulkOperation row names the person and the operation', async () => {
    const result = await scoped(() => applyProductBulkSave({ operationId: 'op-sends', units: [
      { key: 'MASTER::sends-p', changes: [{ id: 'sends-p', field: 'basePrice', value: 10.5, target: 'master' } as never] },
    ] }, context))

    expect(result.failed, JSON.stringify(result.units)).toBe(0)
    expect(result.sends).toEqual({ queued: 1, held: 1, refused: 2, refusedBy: { currency: 1, productBounds: 0, amazonBounds: 1 }, listings: 1, markets: 1 })
    expect(result.operationId).toBe('op-sends')

    const rows = await scoped(() => prisma.bulkOperation.findMany({ where: { operationId: 'op-sends' }, select: { userId: true, status: true } }))
    expect(rows).toEqual([{ userId: 'user-bulk', status: 'SUCCESS' }])
  })

  it('an operation sent with no id gets one, and its rows carry it', async () => {
    const result = await scoped(() => applyProductBulkSave({ units: [
      { key: 'MASTER::sends-p', changes: [{ id: 'sends-p', field: 'basePrice', value: 10.25, target: 'master' } as never] },
    ] }, context))
    expect(result.operationId).toMatch(/^[0-9a-f-]{36}$/)
    expect(await scoped(() => prisma.bulkOperation.count({ where: { operationId: result.operationId } }))).toBe(1)
  })
})

describe('SAFE-2 — startDrafts: false (the bulk page)', () => {
  const quantityUnit = (root: string) => ({ key: `EBAY:DE::${root}-a`, expectedVersion: 0, marketplaceContexts: [ebayDE],
    changes: [{ id: `${root}-a`, field: 'ebay_quantity', value: 7, target: 'channel', intent: 'set' } as never] })
  const ebayListings = (root: string) => scoped(() => prisma.channelListing.count({ where: { productId: { in: [root, `${root}-a`, `${root}-b`] }, channel: 'EBAY' } }))

  it('refuses a channel change where the product has no listing, by name, and starts nothing', async () => {
    const result = await scoped(() => applyProductBulkSave({ operationId: 'op-nodraft', startDrafts: false, units: [quantityUnit('nodraft')] }, context))
    expect(result.units[0].status).toBe(400)
    expect(result.units[0].body.errors).toEqual([{ id: 'nodraft-a', field: 'ebay_quantity',
      error: 'No eBay · DE listing yet — start it in the product\'s studio. Nothing was changed here.' }])
    expect(await ebayListings('nodraft')).toBe(0)
  })

  it('control: without the flag the same save starts the draft set, as the product sheet does', async () => {
    const result = await scoped(() => applyProductBulkSave({ operationId: 'op-drafts', units: [quantityUnit('drafted')] }, context))
    expect(result.units[0].status, JSON.stringify(result.units[0].body)).toBe(200)
    expect(await ebayListings('drafted')).toBe(3)
  })
})
