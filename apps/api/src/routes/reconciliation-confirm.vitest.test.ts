/**
 * F4 — the three Confirm buttons of Reconciliation work with what the page sends.
 *
 * 🔴 WHAT THIS GUARDS. The page names no listing (`coordinate`), and the server demanded one: every Confirm, of one row, of
 * the ticked rows and of all sure rows, ended in LISTING_COORDINATE_MISSING_LEVEL. The bodies below are the page's own.
 * The server now finds the listing itself: the account the run read (the primary one), or the listing that already
 * holds the id the channel reported.
 *
 * A disposable PostgreSQL (PGlite). No channel is called. Every id is invented.
 */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ db: null as any, held: vi.fn(async () => ({})) }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  h.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: h.db.client, prisma: h.db.client }
})
vi.mock('../services/pim/channel-price-write.service.js', () => ({ sendHeldPrices: h.held }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => null), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null } }
})

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const app = Fastify()
const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api/reconciliation/${url}`, payload })
const recon = (id: string, data: Record<string, unknown> = {}) => scoped(() => prisma.listingReconciliation.create({ data: { id, channel: 'AMAZON', marketplace: 'IT', externalSku: `sku-${id}`,
  externalListingId: `ASIN-${id}`, matchedProductId: 'size-m', matchMethod: 'PARENT_SKU', matchConfidence: 0.95, runId: 'run', ...data } as never }))
const listing = (data: Record<string, unknown>) => scoped(() => prisma.channelListing.create({ data: { channel: 'AMAZON', marketplace: 'IT', channelMarket: 'AMAZON_IT', region: 'IT', channelConnectionId: 'main', ...data } as never }))
const listings = () => scoped(() => prisma.channelListing.findMany({ orderBy: [{ productId: 'asc' }, { aliasKey: 'asc' }], select: { productId: true, channelConnectionId: true, aliasKey: true, listingStatus: true, isPublished: true, externalListingId: true, externalParentId: true } }))
const status = async (id: string) => (await scoped(() => prisma.listingReconciliation.findUniqueOrThrow({ where: { id } }))).reconciliationStatus

beforeAll(async () => {
  await scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
    for (const [id, isPrimary] of [['main', true], ['second', false]] as const) await prisma.channelConnection.create({ data: { id, channelType: 'AMAZON', accountLabel: id, isActive: true, isPrimary, externalAccountId: `S-${id}`, authStatus: 'connected', managedBy: 'oauth' } as never })
    for (const id of ['jacket', 'size-m', 'size-l']) await prisma.product.create({ data: { id, sku: id, name: id, basePrice: 10, ...(id === 'jacket' ? {} : { parentId: 'jacket' }) } as never })
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register((await import('./reconciliation.routes.js')).default, { prefix: '/api' })
}, 120_000)
afterAll(async () => { await app.close(); await h.db?.close() }, 60_000)
beforeEach(async () => { h.held.mockClear(); await scoped(async () => { await prisma.channelListing.deleteMany({}); await prisma.listingReconciliation.deleteMany({}) }) })

describe('🔴 Confirm, as the page sends it', () => {
  it('one row: the listing is recorded live on the account the run read, with its ASIN and its parent', async () => {
    await recon('r1', { parentAsin: 'ASIN-PARENT' })
    const answer = await post('items/r1/confirm', { reviewedBy: 'operator' })
    expect(answer.statusCode, answer.body).toBe(200)
    expect(await listings()).toEqual([{ productId: 'size-m', channelConnectionId: 'main', aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'ASIN-r1', externalParentId: 'ASIN-PARENT' }])
    expect(await status('r1')).toBe('CONFIRMED')
  })

  it('the ticked rows: two sizes of one product and one that cannot; each refusal says why', async () => {
    await recon('r1'); await recon('r2', { matchedProductId: 'size-l' }); await recon('r3', { matchedProductId: null, matchMethod: 'UNMATCHED', matchConfidence: 0 })
    const answer = (await post('bulk/confirm', { ids: ['r1', 'r2', 'r3'], reviewedBy: 'operator' })).json()
    expect(answer).toMatchObject({ succeeded: 2, failed: 1, errors: [{ id: 'r3', error: expect.stringContaining('this row has no product') }] })
    expect([await status('r1'), await status('r2'), await status('r3')]).toEqual(['CONFIRMED', 'CONFIRMED', 'PENDING'])
  })

  it('all sure rows, of every page: the number the page shows is the number confirmed', async () => {
    await recon('r1'); await recon('r2', { matchedProductId: 'size-l' }); await recon('low', { matchedProductId: 'jacket', matchConfidence: 0.85, matchMethod: 'ASIN' })
    const page = (await app.inject('/api/reconciliation/items?channel=AMAZON&marketplace=IT&status=PENDING&page=1&pageSize=1')).json()
    expect(page.rows).toHaveLength(1)
    expect(page.highConfidence).toBe(2)
    expect((await post('bulk/confirm-all-high', { channel: 'AMAZON', marketplace: 'IT', reviewedBy: 'operator' })).json()).toMatchObject({ eligible: 2, succeeded: 2, failed: 0 })
    expect(await status('low')).toBe('PENDING')
  })
})

describe('which listing a row is about', () => {
  it('a size that already holds this ASIN is confirmed, whatever parent the channel names', async () => {
    await listing({ productId: 'size-m', listingStatus: 'INACTIVE', externalListingId: 'ASIN-r1' })
    await recon('r1', { parentAsin: 'ASIN-PARENT' })
    expect((await post('items/r1/confirm', {})).statusCode).toBe(200)
    expect(await listings()).toMatchObject([{ listingStatus: 'ACTIVE', externalListingId: 'ASIN-r1', externalParentId: 'ASIN-PARENT' }])
  })

  it('a listing with this ASIN on the other account is that listing: none is made on the main one', async () => {
    await listing({ productId: 'size-m', listingStatus: 'INACTIVE', externalListingId: 'ASIN-r1', channelConnectionId: 'second' })
    await recon('r1')
    expect((await post('items/r1/confirm', {})).statusCode).toBe(200)
    expect(await listings()).toMatchObject([{ channelConnectionId: 'second', listingStatus: 'ACTIVE' }])
  })

  it('a listing with ANOTHER ASIN is never replaced: refused, with both ids', async () => {
    await listing({ productId: 'size-m', listingStatus: 'ACTIVE', externalListingId: 'ASIN-old' })
    await recon('r1')
    const answer = await post('items/r1/confirm', {})
    expect(answer.statusCode).toBe(400)
    expect(answer.json().error).toContain('linked to ASIN-old, not ASIN-r1')
    expect(await listings()).toMatchObject([{ externalListingId: 'ASIN-old' }])
    expect(await status('r1')).toBe('PENDING')
  })

  it('a caller that names the listing keeps the strict rule: half a name is refused', async () => {
    await recon('r1')
    const answer = await post('items/r1/confirm', { coordinate: { productId: 'size-m', channel: 'AMAZON', marketplace: 'IT' } })
    expect(answer.statusCode).toBe(400)
    expect(answer.json().error).toContain('LISTING_COORDINATE_MISSING_LEVEL')
    expect(await listings()).toEqual([])
  })
})
