/**
 * Stock breach #19 — a Sync Control Excel PIN reaches the channel.
 *
 * The apply wrote the sheet's pinned number with a bare `updateMany` after the PIN primitive had already pinned the
 * listing at the number it showed. The cascade never pushes a pinned listing, so when the listing was already pinned
 * (the primitive saw a no-op and queued nothing) the new number stayed in Nexus and never reached Amazon or eBay. Now
 * the number goes through the PIN primitive itself (`setFollowMasterQuantity` with `pinQuantity`, the Matrix's path):
 * the pinned columns and the QUANTITY_UPDATE row are written in one transaction. FBA listings are still refused.
 *
 * The real Sync Control route over a real PostgreSQL in-process (PGlite); the workbook is the route's own format.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined), enqueueOutboundRowsInstant: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../services/product-read-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) },
}))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { buildSyncControlWorkbook } from '../services/sync-control-excel.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
let app: FastifyInstance
let account = ''

beforeAll(async () => {
  await scoped(async () => {
    for (const code of ['IT', 'DE', 'FR', 'UK']) {
      await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
    }
    account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'import-guards', isActive: true } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    Object.assign(request, { authUser: { id: 'person-sc', email: 'sync-control@example.test', displayName: 'Sync Control person', status: 'active', mfaRequired: false, twoFactorEnabledAt: null, permissionsVersion: 1, roleKeys: [] } })
    withWorkspace(BUSINESS, done)
  })
  await app.register((await import('@fastify/multipart')).default)
  const { default: routes } = await import('./sync-control.routes.js')
  await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

type Row = { marketplace: string; method?: 'FBA' | 'FBM' | null; amazonChannelCode?: string }
async function seed(id: string, rows: Row[]) {
  return scoped(async () => {
    await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, totalStock: 9 } })
    const out: Record<string, string> = {}
    for (const r of rows) {
      const row = await prisma.channelListing.create({ data: {
        productId: id, channel: 'AMAZON', channelConnectionId: account, channelMarket: `AMAZON_${r.marketplace}`,
        marketplace: r.marketplace, region: 'EU', price: 10, quantity: 5, followMasterQuantity: true, stockBuffer: 0,
        fulfillmentMethod: r.method === undefined ? 'FBM' : r.method, listingStatus: 'ACTIVE', isPublished: true,
        platformAttributes: r.amazonChannelCode ? { fulfillment_availability: [{ fulfillment_channel_code: r.amazonChannelCode }] } : undefined,
      } as never })
      out[r.marketplace] = row.id
    }
    return out
  })
}
type SheetRow = { sku: string; market: string; mode: string; pinnedQty?: number | ''; buffer?: number }
async function upload(path: 'preview' | 'apply', rows: SheetRow[]) {
  const workbook = await buildSyncControlWorkbook(rows.map((r) => ({
    product: r.sku, sku: r.sku, channel: 'AMAZON', market: r.market, itemId: '', lane: 'LISTING', mode: r.mode,
    pinnedQty: r.pinnedQty ?? '', buffer: r.buffer ?? 0, pool: '', intended: '', live: '', drift: '', locked: '',
  })), [])
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(workbook)]), 'sync-control.xlsx')
  const request = new Request('http://test.invalid', { method: 'POST', body: form })
  const response = await app.inject({
    method: 'POST', url: `/api/stock/sync-control/import/${path}`,
    headers: { 'content-type': request.headers.get('content-type')! }, payload: Buffer.from(await request.arrayBuffer()),
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as { changes?: Array<{ key: string; field: string; to: string }>; skipped: Array<{ key: string; reason: string }>; applied?: number }
}

const pushRows = async (listingId: string) => scoped(() => prisma.outboundSyncQueue.findMany({
  where: { channelListingId: listingId, syncType: 'QUANTITY_UPDATE' }, orderBy: { createdAt: 'asc' }, select: { payload: true, syncStatus: true },
}))
const pinned = async (id: string) => scoped(() => prisma.channelListing.findUniqueOrThrow({ where: { id }, select: { quantity: true, quantityOverride: true, followMasterQuantity: true } }))

describe('#19 — an Excel PIN writes the pinned number AND its push row', () => {
  it('a following listing pinned at 3: pinned at 3, one QUANTITY_UPDATE row carrying 3', async () => {
    const l = await seed('pin-push-follow', [{ marketplace: 'UK' }])
    const out = await upload('apply', [{ sku: 'PIN-PUSH-FOLLOW', market: 'UK', mode: 'Pinned', pinnedQty: 3 }])
    expect(out.applied).toBe(1)
    expect(await pinned(l.UK)).toEqual({ quantity: 3, quantityOverride: 3, followMasterQuantity: false })
    const rows = await pushRows(l.UK)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ syncStatus: 'PENDING', payload: expect.objectContaining({ quantity: 3, follow: false }) })
  }, 60_000)

  it('an already pinned listing re-pinned at a new number gets a push row with that number', async () => {
    const l = await seed('pin-push-repin', [{ marketplace: 'UK' }])
    await upload('apply', [{ sku: 'PIN-PUSH-REPIN', market: 'UK', mode: 'Pinned', pinnedQty: 5 }])
    expect(await pinned(l.UK)).toEqual({ quantity: 5, quantityOverride: 5, followMasterQuantity: false })
    const before = (await pushRows(l.UK)).length
    await upload('apply', [{ sku: 'PIN-PUSH-REPIN', market: 'UK', mode: 'Pinned', pinnedQty: 2 }])
    expect(await pinned(l.UK)).toEqual({ quantity: 2, quantityOverride: 2, followMasterQuantity: false })
    const rows = await pushRows(l.UK)
    expect(rows.length).toBe(before + 1)
    expect(rows.at(-1)!.payload).toMatchObject({ quantity: 2, follow: false })
  }, 60_000)

  it('an FBA listing is refused: nothing pinned, no push row', async () => {
    const l = await seed('pin-push-fba', [{ marketplace: 'UK', method: 'FBA' }])
    const out = await upload('apply', [{ sku: 'PIN-PUSH-FBA', market: 'UK', mode: 'Pinned', pinnedQty: 3 }])
    expect(out.skipped).toEqual([{ key: 'PIN-PUSH-FBA@AMAZON:UK', reason: 'FBA (Amazon-managed)' }])
    expect(await pinned(l.UK)).toEqual({ quantity: 5, quantityOverride: null, followMasterQuantity: true })
    expect(await pushRows(l.UK)).toEqual([])
  }, 60_000)
})
