/**
 * ISR v2 SK-3 — the Sync Control Excel import applies exactly what the person saw (boards S18b, S13s).
 *
 *   ID     The preview answers previewId + madeAt; Apply sends them with the previewed changes (not the file). Another
 *          list (PREVIEW_MISMATCH) or an old preview (PREVIEW_EXPIRED) writes nothing.
 *   LIVE   Each previewed change is re-read at write time: one whose "from" moved since the preview is not written
 *          and comes back in `changedSincePreview`; a hand-made change that is not a sheet change is skipped.
 *   EBAY   A sheet Pin 0 on eBay whose account's out-of-stock option is not ON is skipped with the reason (eBay would
 *          end the listing), in the preview, the file apply and the preview apply.
 *
 * The real Sync Control route over PGlite (copy of the import-guards setup).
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
import { SELLING_PAUSED_SENTENCE } from '@nexus/shared/push-lock'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
let app: FastifyInstance
let account = ''

beforeAll(async () => {
  await scoped(async () => {
    for (const code of ['IT', 'DE', 'FR', 'UK']) {
      await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
    }
    account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'import-preview-id', isActive: true } })).id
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
const listingState = async (ids: Record<string, string>) => {
  const rows = await scoped(() => prisma.channelListing.findMany({
    where: { id: { in: Object.values(ids) } },
    select: { id: true, quantity: true, quantityOverride: true, followMasterQuantity: true, syncPaused: true, stockBuffer: true },
  }))
  return Object.fromEntries(Object.entries(ids).map(([k, id]) => {
    const { id: _id, ...rest } = rows.find((r) => r.id === id)!
    return [k, rest]
  }))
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
const FOLLOWING = { quantity: 5, quantityOverride: null, followMasterQuantity: true, syncPaused: false, stockBuffer: 0 }


type SheetRowX = { sku: string; market: string; mode: string; pinnedQty?: number | ''; buffer?: number; channel?: string }
async function uploadX(path: 'preview' | 'apply', rows: SheetRowX[]) {
  const workbook = await buildSyncControlWorkbook(rows.map((r) => ({
    product: r.sku, sku: r.sku, channel: r.channel ?? 'AMAZON', market: r.market, itemId: '', lane: 'LISTING', mode: r.mode,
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
  return response.json() as any
}
async function applyPreview(body: unknown) {
  const response = await app.inject({ method: 'POST', url: '/api/stock/sync-control/import/apply', payload: body as never })
  return { status: response.statusCode, body: response.json() as any }
}
let ebayAccount = ''
async function ebayListing(id: string, marketplace = 'IT') {
  return scoped(async () => {
    ebayAccount ||= (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'ebay-sk3', isActive: true } })).id
    const ebay = ebayAccount
    await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, totalStock: 9 } })
    const row = await prisma.channelListing.create({ data: {
      productId: id, channel: 'EBAY', channelConnectionId: ebay, channelMarket: `EBAY_${marketplace}`, marketplace, region: 'EU',
      price: 10, quantity: 5, followMasterQuantity: true, stockBuffer: 0, fulfillmentMethod: 'FBM', listingStatus: 'ACTIVE', isPublished: true,
    } as never })
    return { [marketplace]: row.id }
  })
}

describe('SK-3 — Apply = exactly the previewed rows', () => {
  it('the preview names an id and a time; Apply with them writes the previewed change', async () => {
    const l = await seed('sk3-id-ok', [{ marketplace: 'UK' }])
    const preview = await uploadX('preview', [{ sku: 'SK3-ID-OK', market: 'UK', mode: 'Pinned', pinnedQty: 3 }])
    expect(preview.previewId).toMatch(/^P-[0-9a-f]{12}$/)
    expect(Date.parse(preview.validUntil) - Date.parse(preview.madeAt)).toBe(15 * 60_000)
    const out = await applyPreview({ previewId: preview.previewId, madeAt: preview.madeAt, changes: preview.changes })
    expect(out.status, JSON.stringify(out.body)).toBe(200)
    expect(out.body).toMatchObject({ applied: 1, changedSincePreview: [], skipped: [], failed: [], previewId: preview.previewId })
    expect(await listingState(l)).toEqual({ UK: { ...FOLLOWING, quantity: 3, quantityOverride: 3, followMasterQuantity: false } })
  }, 60_000)

  it('another list than the previewed one, an old preview, or no preview: nothing is written', async () => {
    const l = await seed('sk3-id-bad', [{ marketplace: 'UK' }])
    const preview = await uploadX('preview', [{ sku: 'SK3-ID-BAD', market: 'UK', mode: 'Pinned', pinnedQty: 3 }])
    const tampered = preview.changes.map((c: any) => ({ ...c, pinnedQty: 30, to: 'PINNED' }))
    expect(await applyPreview({ previewId: preview.previewId, madeAt: preview.madeAt, changes: tampered })).toMatchObject({ status: 409, body: { code: 'PREVIEW_MISMATCH' } })
    const { excelPreviewIdOf } = await import('../services/stock/sync-excel-guards.service.js')
    const old = new Date(Date.now() - 16 * 60_000).toISOString()
    expect(await applyPreview({ previewId: excelPreviewIdOf(old, preview.changes), madeAt: old, changes: preview.changes })).toMatchObject({ status: 410, body: { code: 'PREVIEW_EXPIRED' } })
    expect(await applyPreview({})).toMatchObject({ status: 400, body: { code: 'PREVIEW_MISSING' } })
    expect(await listingState(l)).toEqual({ UK: FOLLOWING })
  }, 60_000)

  it('a listing changed since the preview is not written and comes back as changed since the preview', async () => {
    const l = await seed('sk3-moved', [{ marketplace: 'UK' }])
    const preview = await uploadX('preview', [{ sku: 'SK3-MOVED', market: 'UK', mode: 'Pinned', pinnedQty: 3 }])
    await scoped(() => prisma.channelListing.update({ where: { id: l.UK }, data: { syncPaused: true } }))
    const out = await applyPreview({ previewId: preview.previewId, madeAt: preview.madeAt, changes: preview.changes })
    expect(out.status).toBe(200)
    expect(out.body.applied).toBe(0)
    expect(out.body.changedSincePreview).toEqual([{ key: 'SK3-MOVED@AMAZON:UK', field: 'mode', from: 'FOLLOW', now: 'PAUSED' }])
    expect(await listingState(l)).toEqual({ UK: { ...FOLLOWING, syncPaused: true } })
  }, 60_000)

  it('a hand-made change that is not a sheet change is skipped, even with a matching id', async () => {
    const l = await seed('sk3-hand', [{ marketplace: 'UK' }])
    const { excelPreviewIdOf } = await import('../services/stock/sync-excel-guards.service.js')
    const madeAt = new Date().toISOString()
    const changes = [{ lane: 'LISTING', key: 'SK3-HAND@AMAZON:UK', field: 'mode', from: 'FOLLOW', to: 'PINNED', productId: 'sk3-hand', channel: 'AMAZON', marketplace: 'UK', sku: 'SK3-HAND', target: 'PINNED', pinnedQty: -4 }]
    const out = await applyPreview({ previewId: excelPreviewIdOf(madeAt, changes), madeAt, changes })
    expect(out.body).toMatchObject({ applied: 0, skipped: [{ key: 'SK3-HAND@AMAZON:UK', reason: 'the pinned number must be a whole number of 0 or more' }] })
    expect(await listingState(l)).toEqual({ UK: FOLLOWING })
  }, 60_000)
})

describe('SK-3 — eBay Pin 0 in a sheet is refused like the page action', () => {
  it('Pin 0 on eBay with the out-of-stock option not ON is skipped with the reason, in preview and in both applies', async () => {
    const l = await ebayListing('sk3-ebay-zero')
    const rows = [{ sku: 'SK3-EBAY-ZERO', market: 'IT', mode: 'Pinned', pinnedQty: 0 as const, channel: 'EBAY' }]
    const preview = await uploadX('preview', rows)
    expect(preview.changes).toEqual([])
    expect(preview.skipped).toEqual([{ key: 'SK3-EBAY-ZERO@EBAY:IT', reason: expect.stringMatching(/^Pin 0 on eBay IT: /) }])
    const fileApply = await uploadX('apply', rows)
    expect(fileApply.applied).toBe(0)
    const { excelPreviewIdOf } = await import('../services/stock/sync-excel-guards.service.js')
    const madeAt = new Date().toISOString()
    const changes = [{ lane: 'LISTING', key: 'SK3-EBAY-ZERO@EBAY:IT', field: 'mode', from: 'FOLLOW', to: 'PINNED', productId: 'sk3-ebay-zero', channel: 'EBAY', marketplace: 'IT', sku: 'SK3-EBAY-ZERO', target: 'PINNED', pinnedQty: 0 }]
    const byId = await applyPreview({ previewId: excelPreviewIdOf(madeAt, changes), madeAt, changes })
    expect(byId.body.applied).toBe(0)
    expect(byId.body.skipped).toEqual([{ key: 'SK3-EBAY-ZERO@EBAY:IT', reason: expect.stringMatching(/^Pin 0 on eBay IT: /) }])
    const now = await scoped(() => prisma.channelListing.findUnique({ where: { id: l.IT }, select: { followMasterQuantity: true, quantityOverride: true } }))
    expect(now).toEqual({ followMasterQuantity: true, quantityOverride: null })
  }, 60_000)

  it('control: Pin 3 on the same kind of eBay listing goes through', async () => {
    const l = await ebayListing('sk3-ebay-three')
    const preview = await uploadX('preview', [{ sku: 'SK3-EBAY-THREE', market: 'IT', mode: 'Pinned', pinnedQty: 3, channel: 'EBAY' }])
    expect(preview.skipped).toEqual([])
    expect(preview.changes).toHaveLength(1)
    void l
  }, 60_000)
})
