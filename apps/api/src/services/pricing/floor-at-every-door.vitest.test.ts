/**
 * The floor at every door where a price can be typed (24 December 2026).
 *
 * The floor a person TYPED on the product is a wall at each of them, as before; in a market with other money it is one question. The floor Pricing WORKS OUT from the costs
 * asks once on the Prices page and nowhere else: the product sheet, the Matrix, the listings, the files and Claude's tools
 * take such a price without a new no. Each product here costs 40, so 45 leaves almost nothing or less.
 *
 * Real PostgreSQL in-process (PGlite) and the real doors. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import type { VerbPreview } from '@nexus/shared/matrix-contract'
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { masterPriceService } from '../master-price.service.js'
import { patchListing } from '../listings/listing-pricing-edit.service.js'
import { setPricePart } from '../listings/listing-bulk-price.service.js'
import { applyProductBulkEdits } from '../products/bulk-edit.service.js'
import { getMatrixRead } from '../pim/matrix.service.js'
import { revertMatrixOperation, runMatrixVerb, writeMatrixCells } from '../pim/matrix-write.service.js'
import { flatFilePriceProblems } from './flat-file-prices.js'
import { savePrices } from './prices/price-change.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const WALL = /below its pricing floor of 50\.00/
const listing: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', vatRate: 22, region: 'EU', language: 'it', languages: ['it'], isActive: true } })
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'UK', name: 'United Kingdom', currency: 'GBP', vatRate: 20, region: 'UK', language: 'en', languages: ['en'], isActive: true } })
  await prisma.fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: 0.8, asOf: new Date('2026-12-01') } })
  const account = await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'a', isActive: true, isPrimary: true } })
  for (const door of ['sheet', 'matrix', 'edit', 'bulk', 'master', 'file']) for (const [kind, minPrice] of [['open', null], ['wall', 50]] as const) {
    const id = `${door}-${kind}`
    await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 40, minPrice, status: 'ACTIVE' } as never })
    listing[id] = (await prisma.channelListing.create({ data: { productId: id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: account.id, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${id}`, price: 100, followMasterPrice: true } as never })).id
  }
  // In pounds: the floor of 50 euro is £40.00 with the rate of the day (0.8).
  for (const door of ['uk-matrix', 'uk-edit']) {
    await prisma.product.create({ data: { id: door, sku: door.toUpperCase(), name: door, basePrice: 100, costPrice: 5, minPrice: 50, status: 'ACTIVE' } as never })
    listing[door] = (await prisma.channelListing.create({ data: { productId: door, channel: 'AMAZON', marketplace: 'UK', region: 'UK', channelMarket: 'AMAZON_UK', channelConnectionId: account.id, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${door}`, price: 90, priceOverride: 90, followMasterPrice: false } as never })).id
  }
}), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)
const price = async (id: string) => Number((await prisma.channelListing.findUniqueOrThrow({ where: { id: listing[id] } })).price)
const ctx = (productId: string) => ({ productId, actor: 'user-1', can: () => true })

describe('45 on a product that costs 40', () => {
  it('Pricing asks once; it is the only door that does', () => scoped(async () => {
    expect(await savePrices([{ listingId: listing['edit-open'], priceCents: 4500 }], { by: 'user-1' })).toMatchObject({ saved: 0, question: { kind: 'LOW' } })
  }))
  it('the Matrix: saved; a typed floor of 50 says no', () => scoped(async () => {
    const write = async (id: string) => {
      const read = await getMatrixRead({ productId: id } as never)
      const row = read.rows.find((r) => r.id === id)
      if (!row) throw new Error(JSON.stringify({ rows: read.rows.map((r) => [r.id, Object.keys(r.cells)]), coordinates: read.coordinates.map((c) => c.key) }))
      const cell = row.cells['AMAZON:IT']!
      return (await writeMatrixCells(ctx(id), [{ rowId: id, coordinateKey: 'AMAZON:IT', cell: 'price', value: 45, expectedVersion: cell.version }])).results[0]
    }
    expect((await write('matrix-open')).outcome).toBe('applied')
    expect(await price('matrix-open')).toBe(45)
    expect(await write('matrix-wall')).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(WALL) })
    expect(await price('matrix-wall')).toBe(100)
  }))
  it('the listing editor and "Set price…" for many', () => scoped(async () => {
    await patchListing({ id: listing['edit-open'], pricing: { priceOverride: 45 }, actor: 'user-1', columns: {} })
    await expect(patchListing({ id: listing['edit-wall'], pricing: { priceOverride: 45 }, actor: 'user-1', columns: {} })).rejects.toThrow(WALL)
    const many = await setPricePart({ jobId: 'job-floor', listingIds: [listing['bulk-open'], listing['bulk-wall']], price: 45, actor: 'user-1' })
    // The log of a job is read by many people: it names the floor, never what the price leaves.
    expect([...many.values()]).toEqual([{ changed: true }, { failed: { words: '€45.00 is under the floor of this product, €50.00.' } }])
    expect([await price('edit-open'), await price('edit-wall'), await price('bulk-open'), await price('bulk-wall')]).toEqual([45, 100, 45, 100])
  }))
  it('the product sheet and Bulk operations: the master price', () => scoped(async () => {
    const save = (id: string) => applyProductBulkEdits({ changes: [{ id, field: 'basePrice', value: 45 }] } as never, { userId: 'user-1', can: () => true } as never).then((r) => JSON.stringify(r), (e) => String(e.message))
    await save('sheet-open')
    expect(await price('sheet-open')).toBe(45)
    expect(await save('sheet-wall')).toMatch(WALL)
    expect(await price('sheet-wall')).toBe(100)
  }))
  it('Claude\'s set-price and every other master price write', () => scoped(async () => {
    await masterPriceService.update('master-open', 45, { actor: 'user-1', reason: 'agent:set-price' })
    expect(await price('master-open')).toBe(45)
    await expect(masterPriceService.update('master-wall', 45, { actor: 'user-1', reason: 'agent:set-price' })).rejects.toThrow(WALL)
  }))
  it('the files', () => scoped(async () => {
    expect(await flatFilePriceProblems('AMAZON', 'IT', [{ sku: 'FILE-OPEN', price: '45' }, { sku: 'FILE-WALL', price: '45' }])).toEqual([{ sku: 'FILE-WALL', error: expect.stringMatching(WALL) }])
  }))
})

describe('🔴 39 in pounds under a floor of 50 euro (£40.00 today): each door asks once, writes nothing before the yes, and does not ask at an Undo (the product sheet: pim/studio-sheet-amazon-offer-draft)', () => {
  const words = '£39.00 is under your floor of €50.00, that is £40.00 today.', ask = `${words} Write it all the same?`
  it('the Matrix: the cell, the window over many, and both ways back', () => scoped(async () => {
    const id = 'uk-matrix', at = async () => { const cell = (await getMatrixRead({ productId: id } as never)).rows.find((r) => r.id === id)!.cells['AMAZON:UK']!; return cell.version }
    const write = async (value: number, yes?: true) => (await writeMatrixCells(ctx(id), [{ rowId: id, coordinateKey: 'AMAZON:UK', cell: 'price', value, expectedVersion: await at(), ...(yes ? { yes } : {}) }])).results[0]
    expect(await write(39)).toMatchObject({ outcome: 'refused', ask, reason: `UK-MATRIX on AMAZON UK: ${words} Nothing was changed.` })
    expect(await price(id)).toBe(90)
    expect((await write(39, true)).outcome).toBe('applied')
    expect(await price(id)).toBe(39)
    // "Set price" for many: the preview says it, Apply is the yes. A run without a preview has asked nobody.
    const target = { targets: [{ rowId: id, coordinateKey: 'AMAZON:UK' }], params: { verb: 'set-price', value: 38 } } as never as { targets: never; params: never }
    const preview = await runMatrixVerb(ctx(id), { ...target, commit: false }) as VerbPreview
    expect([preview.changes[0].note, preview.notices]).toEqual(['£38.00 is under your floor of €50.00, that is £40.00 today.', ['1 price is under your floor or over your ceiling, worked out with the rate of today. Apply writes it all the same.']])
    expect((await runMatrixVerb(ctx(id), { ...target, commit: true }) as any).operation).toMatchObject({ applied: 0, refused: 1 })
    const run = await runMatrixVerb(ctx(id), { params: { verb: 'set-price' } as never, targets: target.targets, commit: true, preview }) as any
    expect([run.operation.applied, await price(id)]).toEqual([1, 38])
    // Back to 39: also under the floor, and nobody is asked.
    await revertMatrixOperation(ctx(id), run.operation.id)
    expect(await price(id)).toBe(39)
  }))
  it('the listing window', () => scoped(async () => {
    const edit = (yes?: ['LOW']) => patchListing({ id: listing['uk-edit'], pricing: { priceOverride: 39 }, actor: 'user-1', columns: {}, ...(yes ? { yes } : {}) })
    await expect(edit()).rejects.toMatchObject({ statusCode: 400, details: { ask } })
    expect(await price('uk-edit')).toBe(90)
    await edit(['LOW'])
    expect(await price('uk-edit')).toBe(39)
  }))
})
