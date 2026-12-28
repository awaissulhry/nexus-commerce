/**
 * MX.1 — the door's PURE rules: how a carried change is re-verified (`paramsForChange`) and how a captured cell is
 * restored by VALUE (`restoreWrites`). The stateful paths run in `routes/studio-matrix.routes.vitest.test.ts` (mocked
 * primitives) and in the live fixture rehearsal recorded in `docs/pes-claims.md`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatrixCells, VerbChange } from '@nexus/shared/matrix-contract'

// The door's version bump runs in a transaction: a stand-in that lets every compare-and-set through (one row each).
// No product here sells from another business's stock (shared stock by SKU: `sharedStockLender` asks the link).
const h = vi.hoisted(() => ({
  findMany: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })),
  // Step 2 ("Sells from"): the business's warehouses, the audit, and the shared-stock link the door asks again.
  locations: vi.fn(async () => [] as Array<{ code: string; name: string; isActive: boolean }>), audit: vi.fn(async () => ({ count: 0 })), link: vi.fn(async () => null as unknown),
  // A verb's stored operation (the revert reads it, claims it and writes its answer back).
  opFind: vi.fn(async () => null as unknown), opClaim: vi.fn(async () => ({ count: 1 })), opUpdate: vi.fn(async () => ({})),
  // A listing's stored own price (a clamped price shows its floor or ceiling, not it).
  listing: vi.fn(async () => null as unknown),
}))
vi.mock('../../db.js', () => ({ default: {
  $transaction: async (work: (tx: unknown) => unknown) => work({ channelListing: { updateMany: h.updateMany, findUnique: async () => ({ version: 9 }) } }),
  channelListing: { findMany: h.findMany, findUnique: h.listing }, stockPoolLink: { findFirst: h.link }, stockLocation: { findMany: h.locations }, syncControlAudit: { createMany: h.audit },
  bulkOperation: { findUnique: h.opFind, updateMany: h.opClaim, update: h.opUpdate },
} }))
vi.mock('../../lib/queue.js', () => ({ addJobSafely: async () => null, outboundSyncQueue: null }))
vi.mock('../follow-master.service.js', () => ({ setFollowMasterQuantity: vi.fn(), setStockBuffer: vi.fn(), amazonManagedListingIds: vi.fn(async () => new Set<string>()) }))
vi.mock('../stock-movement.service.js', () => ({ recascadeAfterSyncControlChange: vi.fn() }))
vi.mock('../sync-coalesce.js', () => ({ coalescePendingQuantityRows: vi.fn() }))
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn() }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refreshMany: vi.fn() } }))
vi.mock('./fulfillment-method.service.js', () => ({ setFulfillmentMethod: vi.fn() }))
vi.mock('./fulfilment-conversion.service.js', () => ({ convertAmazonFulfilment: vi.fn(), loadConversionPlan: vi.fn() }))
vi.mock('./channel-price-write.service.js', () => ({ writeChannelPrices: vi.fn() }))
vi.mock('./business-price-write.service.js', () => ({ writeBusinessPrices: vi.fn() }))
vi.mock('./matrix.service.js', () => ({ getMatrixRead: vi.fn() }))
vi.mock('../listing-values-events.js', () => ({ announceListingValues: vi.fn() }))

import { applyCell, BUSINESS_VALUE_REASON, businessSettingFromValue, holdsChange, movedSincePreview, NO_NUMBER_TO_PIN, paramsForChange, restoreFieldOf, restoreWrites, revertMatrixOperation, writeMatrixCells } from './matrix-write.service.js'
import { writeBusinessPrices } from './business-price-write.service.js'
import type { BusinessCell } from '@nexus/shared/matrix-contract'
import { writeChannelPrices, type PriceWriteTarget } from './channel-price-write.service.js'
import { amazonManagedListingIds, setFollowMasterQuantity, setStockBuffer } from '../follow-master.service.js'
import { recascadeAfterSyncControlChange } from '../stock-movement.service.js'
import { announceListingValues } from '../listing-values-events.js'
import { setFulfillmentMethod } from './fulfillment-method.service.js'
import { convertAmazonFulfilment } from './fulfilment-conversion.service.js'
import { getMatrixRead } from './matrix.service.js'
import { productReadCacheService } from '../product-read-cache.service.js'
import { MATRIX_COPY } from '@nexus/shared/matrix-contract'
import { PRICE_PERMISSION_REASON, sharedStockReason } from './matrix-cells.js'

const change = (over: Partial<VerbChange>): VerbChange => ({ rowId: 'r', sku: 'S', coordinateKey: 'AMAZON:EU', cell: 'syncQty', from: 1, to: 2, fromLabel: '', toLabel: '', ...over })

describe('paramsForChange — the server rebuilds the params that reproduce ONE carried change', () => {
  it('every price verb re-runs as set-price at the carried value; the inventory verbs carry their value or nothing', () => {
    expect(paramsForChange('adjust-prices', change({ cell: 'price', to: 99.75 }))).toEqual({ verb: 'set-price', value: 99.75 })
    expect(paramsForChange('copy-prices', change({ cell: 'price', to: 80 }))).toEqual({ verb: 'set-price', value: 80 })
    expect(paramsForChange('pin-quantity', change({ to: 4 }))).toEqual({ verb: 'pin-quantity', value: 4 })
    expect(paramsForChange('set-buffer', change({ cell: 'syncBuffer', to: 2 }))).toEqual({ verb: 'set-buffer', value: 2 })
    expect(paramsForChange('set-follow', change({ cell: 'syncMode', to: 'FOLLOW' }))).toEqual({ verb: 'set-follow' })
    expect(paramsForChange('set-fulfilment', change({ cell: 'fulfilment', to: 'FBM' }))).toEqual({ verb: 'set-fulfilment', method: 'FBM' })
    expect(paramsForChange('pause-sync', change({ cell: 'syncState', to: 'PAUSED' }))).toEqual({ verb: 'pause-sync' })
  })
  it('a carried change whose value is not what the verb takes cannot be rebuilt — so it cannot be applied', () => {
    expect(paramsForChange('set-price', change({ cell: 'price', to: 'free' }))).toBeNull()
    expect(paramsForChange('set-fulfilment', change({ cell: 'fulfilment', to: 'DROPSHIP' }))).toBeNull()
  })
  it('Sells from re-runs with the carried list ([] = the market default); anything but a list of codes cannot be rebuilt', () => {
    expect(paramsForChange('set-source', change({ cell: 'source', from: [], to: ['MI-3PL', 'IT-MAIN'] }))).toEqual({ verb: 'set-source', codes: ['MI-3PL', 'IT-MAIN'] })
    expect(paramsForChange('set-source', change({ cell: 'source', from: ['MI-3PL'], to: [] }))).toEqual({ verb: 'set-source', codes: [] })
    expect(paramsForChange('set-source', change({ cell: 'source', to: 'IT-MAIN' }))).toBeNull()
    expect(paramsForChange('set-source', change({ cell: 'source', to: [3] }))).toBeNull()
  })
})

const cells = (over: Partial<MatrixCells>): MatrixCells => ({
  listingId: 'l', version: 1, listing: null,
  fulfilment: { method: 'FBM', source: 'set', guard: 'FBM', reported: null },
  sync: { kind: 'FOLLOW', via: null, mode: 'FOLLOW', intended: 10, held: 10, buffer: 0, poolAvailable: 10, routedLocations: ['IT-MAIN'], fbaAtAmazon: null, oversold: false },
  queue: null, price: { value: 100, currency: 'EUR', source: 'master', formula: null, clamped: null }, sale: { value: null, start: null, end: null },
  writable: {}, writeBlockedReason: {}, ...over,
})

describe('restoreWrites — the writes that take a live cell back to its captured value, in door order', () => {
  it('a pin is undone with Follow; a Follow that became a pin is restored by pinning at the captured value', () => {
    const before = cells({})
    const live = cells({ sync: { ...before.sync!, kind: 'PINNED', mode: 'PINNED', intended: 7, held: 7 } })
    expect(restoreWrites('r', 'AMAZON:EU', before, live)).toEqual([{ kind: 'cell', cell: 'syncMode', value: 'FOLLOW' }])
    expect(restoreWrites('r', 'AMAZON:EU', live, before)).toEqual([{ kind: 'cell', cell: 'syncQty', value: 7 }])
  })
  it('a pause is undone before the value writes; a master price is restored by CLEARING the override; a sale is restored whole', () => {
    const before = cells({})
    const live = cells({
      sync: { ...before.sync!, kind: 'PAUSED', via: 'LISTING', intended: null, buffer: 3 },
      fulfilment: { method: 'FBA', source: 'set', guard: 'FBA', reported: null },
      price: { value: 90, currency: 'EUR', source: 'override', formula: null, clamped: null },
      sale: { value: 80, start: '2026-09-14', end: '2026-09-20' },
    })
    expect(restoreWrites('r', 'EBAY:IT', before, live)).toEqual([
      { kind: 'state', verb: 'resume-sync' },
      { kind: 'cell', cell: 'fulfilment', value: 'FBM' },
      { kind: 'cell', cell: 'syncBuffer', value: 0 },
      { kind: 'cell', cell: 'price', value: null },
      { kind: 'cell', cell: 'salePrice', value: { value: null, start: null, end: null } },
    ])
    /* Amazon (2026-10-07): never a value-only fulfilment write — the revert sends the opposite conversion instead. */
    expect(restoreWrites('r', 'AMAZON:EU', before, live)).toEqual([
      { kind: 'state', verb: 'resume-sync' },
      { kind: 'cell', cell: 'syncBuffer', value: 0 },
      { kind: 'cell', cell: 'price', value: null },
      { kind: 'cell', cell: 'salePrice', value: { value: null, start: null, end: null } },
    ])
  })
  it('Sells from is restored to the listing\'s own list as it was ([] = the market default again); the same list needs nothing', () => {
    const src = (own: string[]) => ({ own, marketDefault: ['IT-MAIN'], defaultOrigin: 'routes' as const, effective: [], writable: true, blockedReason: null })
    expect(restoreWrites('r', 'AMAZON:EU', cells({ source: src([]) }), cells({ source: src(['MI-3PL', 'IT-MAIN']) }))).toEqual([{ kind: 'cell', cell: 'source', value: [] }])
    expect(restoreWrites('r', 'AMAZON:EU', cells({ source: src(['MI-3PL']) }), cells({ source: src([]) }))).toEqual([{ kind: 'cell', cell: 'source', value: ['MI-3PL'] }])
    expect(restoreWrites('r', 'AMAZON:EU', cells({ source: src(['MI-3PL']) }), cells({ source: src(['mi-3pl']) }))).toEqual([])
  })
  it('an identical live cell needs nothing; a formula-owned price and an FBA row are left alone', () => {
    expect(restoreWrites('r', 'AMAZON:EU', cells({}), cells({}))).toEqual([])
    const formula = cells({ price: { value: 95, currency: 'EUR', source: 'formula', formula: '= $basePrice * 0.95', clamped: null } })
    expect(restoreWrites('r', 'AMAZON:EU', formula, cells({ price: { value: 90, currency: 'EUR', source: 'override', formula: null, clamped: null } }))).toEqual([])
    const fba = cells({ sync: { kind: 'FBA_EXCLUDED', via: null, mode: 'FOLLOW', intended: null, held: null, buffer: 0, poolAvailable: 10, routedLocations: [], fbaAtAmazon: 4, oversold: false } })
    expect(restoreWrites('r', 'AMAZON:EU', fba, cells({ sync: { ...fba.sync!, mode: 'PINNED' } }))).toEqual([])
  })
})

// A-17 (R-12) — the price the operator saw reaches the door, so a version moved by something else can be retried.
describe('applyCell passes the price it read as expectedPrice', () => {
  const read = (price: { value: number | null; source: 'master' | 'override' | 'formula'; clamped?: 'floor' | 'ceiling' | null }) => ({
    rows: [{ id: 'row', cells: { 'EBAY:IT': { listingId: 'listing', version: 7, price: { currency: 'EUR', formula: null, clamped: null, ...price },
      sale: null, listing: null, fulfilment: null, sync: null, queue: null, writable: { price: true }, writeBlockedReason: {} } } }],
    coordinates: [{ key: 'EBAY:IT', kind: 'market', channel: 'EBAY', market: 'IT', label: 'eBay · IT', region: null }],
  }) as never
  const ctx = { productId: 'row', actor: 'tester', can: () => true }
  const cell = { rowId: 'row', coordinateKey: 'EBAY:IT', cell: 'price', value: 30, expectedVersion: 7 } as never
  it.each([
    ['a pinned price', { value: 25, source: 'override' as const }, 25],
    ['a price following the master', { value: 10, source: 'master' as const }, null],
    ['a clamped price', { value: 25, source: 'override' as const, clamped: 'floor' as const }, undefined],
  ])('%s', async (_name, price, expected) => {
    const door = vi.mocked(writeChannelPrices)
    door.mockReset().mockResolvedValue({ results: [{ listingId: 'listing', productId: 'row', channel: 'EBAY', marketplace: 'IT', outcome: 'applied', version: 8, guarded: true, queueId: null }], applied: 1, refused: 0, noop: 0, conflict: 0 })
    await applyCell(read(price), cell, ctx)
    // The door's own target type: `expectedPrice` is on both of its shapes, so no cast is needed to read it.
    const target: PriceWriteTarget = door.mock.calls[0][0].targets[0]
    expect(target).toMatchObject({ listingId: 'listing', price: 30, expectedVersion: 7 })
    if (expected === undefined) expect(target).not.toHaveProperty('expectedPrice')
    else expect(target.expectedPrice).toBe(expected)
  })
})

// 2026-09-30 — Etsy's listing API has no sale price, so the read serves no Sale cell for an Etsy coordinate
// (`channelShape`), and a sale written at one anyway (an old tab, a hand-made request) is refused before the door.
describe('an Etsy coordinate has no Sale cell', () => {
  it('a sale written there is refused by name, and the price door is never called', async () => {
    const door = vi.mocked(writeChannelPrices); door.mockReset()
    const read = {
      rows: [{ id: 'row', cells: { 'ETSY:GLOBAL': { ...cells({ fulfilment: null, sync: null }), sale: null, listingId: 'listing', version: 3 } } }],
      coordinates: [{ key: 'ETSY:GLOBAL', kind: 'global', channel: 'ETSY', market: 'GLOBAL', label: 'Etsy', region: null }],
    } as never
    const outcome = await applyCell(read, { rowId: 'row', coordinateKey: 'ETSY:GLOBAL', cell: 'salePrice', value: { value: 19, start: '2026-10-01', end: '2026-10-08' }, expectedVersion: 3 } as never, { productId: 'row', actor: 'tester', can: () => true })
    // The fresh read the door re-reads serves no writable Sale cell there, so it is refused before any value check.
    expect(outcome).toMatchObject({ outcome: 'refused', reason: 'This cell cannot be changed here' })
    expect(door).not.toHaveBeenCalled()
  })
})

// 2026-10-01 — Etsy stock joins the cascade. The door hands an Etsy inventory cell to the same primitives as every other
// channel, which now queue the Etsy row (`follow-master.bulk.vitest.test.ts`, `etsy-stock-cascade.vitest.test.ts`).
describe('an Etsy coordinate\'s Mode, Qty and Buffer cells go through the follow / pin / buffer primitives', () => {
  const read = () => ({
    rows: [{ id: 'row', cells: { 'ETSY:GLOBAL': { ...cells({ fulfilment: null }), listingId: 'listing', version: 3, writable: { syncMode: true, syncQty: true, syncBuffer: true } } } }],
    coordinates: [{ key: 'ETSY:GLOBAL', kind: 'global', channel: 'ETSY', market: 'GLOBAL', label: 'Etsy', region: null }],
  }) as never
  const ctx = { productId: 'row', actor: 'tester', can: () => true }
  const done = { updated: 1, skippedFba: 0, unchanged: 0, matched: 1, results: [] }

  it.each([
    /* The door bumped the version under its own CAS: the primitive is told not to bump it again. */
    ['syncMode', 'PINNED', () => expect(setFollowMasterQuantity).toHaveBeenCalledWith({ productIds: ['row'], channel: 'ETSY', markets: ['GLOBAL'], follow: false, actor: 'tester', bumpVersion: false })],
    ['syncQty', 4, () => expect(setFollowMasterQuantity).toHaveBeenCalledWith({ productIds: ['row'], channel: 'ETSY', markets: ['GLOBAL'], follow: false, pinQuantity: 4, actor: 'tester', bumpVersion: false })],
    ['syncBuffer', 2, () => expect(setStockBuffer).toHaveBeenCalledWith({ productIds: ['row'], channel: 'ETSY', markets: ['GLOBAL'], buffer: 2, actor: 'tester', bumpVersion: false })],
  ] as const)('%s', async (cell, value, called) => {
    vi.mocked(setFollowMasterQuantity).mockReset().mockResolvedValue(done)
    vi.mocked(setStockBuffer).mockReset().mockResolvedValue({ ...done, results: [] })
    const outcome = await applyCell(read(), { rowId: 'row', coordinateKey: 'ETSY:GLOBAL', cell, value, expectedVersion: 3 } as never, ctx)
    expect(outcome).toMatchObject({ outcome: 'applied', version: 4 })
    called()
  })

  it('Pinned on stock nobody counted is refused with what to do, never answered as saved while the cell stays Follow', async () => {
    vi.mocked(setFollowMasterQuantity).mockReset().mockResolvedValue({ ...done, updated: 0, unchanged: 1, notCounted: 1 })
    const pin = await applyCell(read(), { rowId: 'row', coordinateKey: 'ETSY:GLOBAL', cell: 'syncMode', value: 'PINNED', expectedVersion: 3 } as never, ctx)
    expect(pin).toMatchObject({ outcome: 'refused', reason: NO_NUMBER_TO_PIN, version: 4 })
    // Back to Follow needs no number: the listing follows, and waits for the count.
    const pinned = JSON.parse(JSON.stringify(read())); pinned.rows[0].cells['ETSY:GLOBAL'].sync.mode = 'PINNED'
    expect(await applyCell(pinned as never, { rowId: 'row', coordinateKey: 'ETSY:GLOBAL', cell: 'syncMode', value: 'FOLLOW', expectedVersion: 3 } as never, ctx)).toMatchObject({ outcome: 'applied' })
  })
})

// Amazon sheet gaps (design-sync §1.B) — the outcome names every listing row it moved, so the sheet and the Matrix adopt
// the new versions; another listing on the coordinate is a conflict; the door reads with the caller's account.
describe('the door answers the listings it moved, refuses a listing it did not expect, and reads with the caller’s account', () => {
  const EU_ROWS = [{ id: 'l-it', marketplace: 'IT', version: 3, offerClosedAt: null }, { id: 'l-de', marketplace: 'DE', version: 5, offerClosedAt: null }]
  const euRead = (version = 3) => ({
    version: 1, productId: 'root',
    rows: [{ id: 'row', sku: 'S', cells: {
      'AMAZON:EU': { ...cells({}), listingId: 'l-it', version, writable: { fulfilment: true, syncMode: true, syncQty: true, syncBuffer: true } },
      'AMAZON:IT': { ...cells({ fulfilment: null, sync: null }), listingId: 'l-it', version, writable: { price: true, salePrice: true } },
    } }],
    coordinates: [
      { key: 'AMAZON:EU', kind: 'region-inventory', channel: 'AMAZON', market: 'EU', label: 'Amazon EU', region: 'EU', accountId: 'acc', sharedInventoryWith: ['IT', 'DE'], vocabulary: { fulfilment: ['FBA', 'FBM'] } },
      { key: 'AMAZON:IT', kind: 'market', channel: 'AMAZON', market: 'IT', label: 'Amazon · IT', region: 'EU', accountId: 'acc', sharedInventoryWith: null, vocabulary: { fulfilment: ['FBA', 'FBM'] } },
    ],
  }) as never
  const ctx = { productId: 'root', actor: 'tester', can: () => true }
  const done = { updated: 2, skippedFba: 0, unchanged: 0, matched: 2, results: [] }
  const EU_AFTER = [{ listingId: 'l-it', productId: 'row', version: 4 }, { listingId: 'l-de', productId: 'row', version: 6 }]

  beforeEach(() => {
    h.findMany.mockReset().mockResolvedValue(EU_ROWS)
    h.updateMany.mockClear()
    vi.mocked(setFollowMasterQuantity).mockReset().mockResolvedValue(done)
    vi.mocked(setStockBuffer).mockReset().mockResolvedValue({ ...done, results: [] })
    vi.mocked(getMatrixRead).mockReset().mockImplementation(async () => euRead())
    vi.mocked(productReadCacheService.refreshMany).mockReset().mockResolvedValue(undefined as never)
  })

  it.each([['syncMode', 'PINNED'], ['syncQty', 7], ['syncBuffer', 2]] as const)('an EU %s write returns every EU row at its version + 1', async (cell, value) => {
    const outcome = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell, value, expectedVersion: 3 } as never, ctx)
    expect(outcome).toMatchObject({ outcome: 'applied', version: 4, expandedTo: ['AMAZON:IT', 'AMAZON:DE'] })
    expect(outcome.listings).toEqual(EU_AFTER)
  })

  it('fulfilment and price answer the versions their own doors report', async () => {
    /* Amazon (2026-10-07): the conversion answers the listings it wrote, Amazon's partial refusal by name. */
    vi.mocked(setFulfillmentMethod).mockReset()
    vi.mocked(convertAmazonFulfilment).mockReset().mockResolvedValue({ outcome: 'applied', reason: 'Sent to Amazon IT — Amazon DE refused: Amazon refused it: 8541', listings: [{ listingId: 'l-it', productId: 'row', version: 4 }], runId: 'run', accepted: ['IT'], refused: [{ market: 'DE', reason: 'Amazon refused it: 8541' }] })
    const f = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'fulfilment', value: 'FBA', expectedVersion: 3 } as never, { ...ctx, conversion: 'matrix-verb' })
    expect(f).toMatchObject({ outcome: 'applied', version: 4, reason: expect.stringContaining('Amazon DE refused'), listings: [{ listingId: 'l-it', productId: 'row', version: 4 }] })
    expect(vi.mocked(convertAmazonFulfilment).mock.calls[0]![0]).toMatchObject({ primaryListingId: 'l-it', to: 'FBA', origin: 'matrix-verb', targets: [{ id: 'l-it', marketplace: 'IT', version: 3 }, { id: 'l-de', marketplace: 'DE', version: 5 }] })
    expect(setFulfillmentMethod).not.toHaveBeenCalled()

    vi.mocked(writeChannelPrices).mockReset().mockResolvedValue({ results: [{ listingId: 'l-it', productId: 'row', channel: 'AMAZON', marketplace: 'IT', outcome: 'applied', version: 4, guarded: true, queueId: null }], applied: 1, refused: 0, noop: 0, conflict: 0 })
    const p = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3 } as never, ctx)
    expect(p).toMatchObject({ outcome: 'applied', version: 4, listings: [{ listingId: 'l-it', productId: 'row', version: 4 }] })
  })

  it('an Amazon Fulfilment cell written directly (not the confirmed verb) is refused by name; nothing is converted', async () => {
    vi.mocked(convertAmazonFulfilment).mockReset()
    vi.mocked(setFulfillmentMethod).mockReset()
    const f = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'fulfilment', value: 'FBM', expectedVersion: 3 } as never, ctx)
    expect(f).toMatchObject({ outcome: 'refused', reason: MATRIX_COPY.fulfilmentViaVerb, version: 3 })
    expect(convertAmazonFulfilment).not.toHaveBeenCalled()
    expect(setFulfillmentMethod).not.toHaveBeenCalled()
    /* A clear is not a conversion on Amazon, even from the confirmed verb. */
    const cleared = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'fulfilment', value: null, expectedVersion: 3 } as never, { ...ctx, conversion: 'matrix-verb' })
    expect(cleared).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('FBA or FBM') })
  })

  it('a refusal after the rows were staged still reports them (their versions moved)', async () => {
    vi.mocked(setStockBuffer).mockResolvedValue({ ...done, results: [{ listingId: 'l-de', sku: 'S', channel: 'AMAZON', marketplace: 'DE', action: 'SKIPPED_FBA', buffer: 0, quantity: null }] })
    const outcome = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncBuffer', value: 2, expectedVersion: 3 } as never, ctx)
    expect(outcome).toMatchObject({ outcome: 'refused', reason: MATRIX_COPY.amazonManaged, version: 4, listings: EU_AFTER })
  })

  /* GALE 2026-10-08: sizes converted FBA → FBM on Amazon IT, their DE offer closed, an SE row still a never-published
     draft that reads FBA. The preview showed Follow; the commit refused "Amazon-managed" because the draft voted. */
  describe('a never-published draft does not vote in the FBA verdict; a live FBA offer still refuses the whole write', () => {
    const GROUP = [
      { id: 'l-it', marketplace: 'IT', version: 3, offerClosedAt: null },
      { id: 'l-de', marketplace: 'DE', version: 5, offerClosedAt: new Date('2026-10-07T00:00:00Z') },
      { id: 'l-se', marketplace: 'SE', version: 1, offerClosedAt: null },
    ]
    const live = (ids: string[]) => (args: { where?: { isPublished?: boolean; id?: { in?: string[] } } }) =>
      args?.where?.isPublished ? (args.where.id?.in ?? []).filter((id) => ids.includes(id)).map((id) => ({ id })) : GROUP
    const fbaAmong = (fba: string[]) => async (ids: readonly string[]) => new Set(ids.filter((id) => fba.includes(id)))

    it('closed FBA DE + FBM IT + draft FBA SE → Follow applied; the verdict asks about the live IT offer only', async () => {
      h.findMany.mockReset().mockImplementation(async (args: never) => live(['l-it'])(args))
      vi.mocked(amazonManagedListingIds).mockReset().mockImplementation(fbaAmong(['l-de', 'l-se']))
      vi.mocked(setFollowMasterQuantity).mockReset().mockResolvedValue({ ...done, results: [
        { listingId: 'l-it', sku: 'S', channel: 'AMAZON', marketplace: 'IT', action: 'FOLLOW', quantity: 41 },
        { listingId: 'l-se', sku: 'S', channel: 'AMAZON', marketplace: 'SE', action: 'SKIPPED_FBA', quantity: null },
      ] })
      const read = euRead()
      ;(read as { rows: Array<{ cells: Record<string, { sync: unknown }> }> }).rows[0]!.cells['AMAZON:EU']!.sync = { ...cells({}).sync!, kind: 'PINNED', mode: 'PINNED' }
      const outcome = await applyCell(read, { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncMode', value: 'FOLLOW', expectedVersion: 3 } as never, ctx)
      expect(outcome).toMatchObject({ outcome: 'applied', version: 4, expandedTo: ['AMAZON:IT', 'AMAZON:SE'] })
      expect(vi.mocked(amazonManagedListingIds).mock.calls[0]![0]).toEqual(['l-it'])
      expect(vi.mocked(setFollowMasterQuantity).mock.calls[0]![0]).toMatchObject({ follow: true, markets: ['IT', 'SE'] })
    })

    it('the same holds for a buffer: a draft the primitive skips as FBA does not refuse it', async () => {
      h.findMany.mockReset().mockImplementation(async (args: never) => live(['l-it'])(args))
      vi.mocked(amazonManagedListingIds).mockReset().mockImplementation(fbaAmong(['l-se']))
      vi.mocked(setStockBuffer).mockReset().mockResolvedValue({ ...done, results: [{ listingId: 'l-se', sku: 'S', channel: 'AMAZON', marketplace: 'SE', action: 'SKIPPED_FBA', buffer: 0, quantity: null }] })
      const outcome = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncBuffer', value: 2, expectedVersion: 3 } as never, ctx)
      expect(outcome).toMatchObject({ outcome: 'applied', version: 4 })
    })

    it('an OPEN, published FBA DE offer beside FBM IT still refuses the whole write before anything is staged', async () => {
      const open = GROUP.map((r) => (r.id === 'l-de' ? { ...r, offerClosedAt: null } : r))
      h.findMany.mockReset().mockImplementation(async (args: { where?: { isPublished?: boolean; id?: { in?: string[] } } }) =>
        args?.where?.isPublished ? (args.where.id?.in ?? []).filter((id) => id !== 'l-se').map((id) => ({ id })) : open)
      h.updateMany.mockClear()
      vi.mocked(amazonManagedListingIds).mockReset().mockImplementation(fbaAmong(['l-de']))
      vi.mocked(setFollowMasterQuantity).mockReset().mockResolvedValue(done)
      const outcome = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 } as never, ctx)
      expect(outcome).toMatchObject({ outcome: 'refused', reason: MATRIX_COPY.amazonManaged, version: 3 })
      expect(h.updateMany).not.toHaveBeenCalled()
      expect(setFollowMasterQuantity).not.toHaveBeenCalled()
    })

    it('a LIVE offer the primitive skips as FBA still refuses (staged), as before', async () => {
      h.findMany.mockReset().mockImplementation(async (args: never) => live(['l-it', 'l-se'])(args))
      vi.mocked(amazonManagedListingIds).mockReset().mockResolvedValue(new Set())
      vi.mocked(setFollowMasterQuantity).mockReset().mockResolvedValue({ ...done, results: [{ listingId: 'l-se', sku: 'S', channel: 'AMAZON', marketplace: 'SE', action: 'SKIPPED_FBA', quantity: null }] })
      const outcome = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 } as never, ctx)
      expect(outcome).toMatchObject({ outcome: 'refused', reason: MATRIX_COPY.amazonManaged, version: 4 })
    })
  })

  it('another listing on the coordinate than the caller saw is a conflict carrying the current version; nothing is written', async () => {
    const outcome = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3, expectedListingId: 'l-other-account' } as never, ctx)
    expect(outcome).toEqual({ rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', outcome: 'conflict', reason: MATRIX_COPY.changedElsewhere, version: 3 })
    expect(h.updateMany).not.toHaveBeenCalled()
    expect(setFollowMasterQuantity).not.toHaveBeenCalled()
    /* positive control: the listing the caller saw → applied */
    const ok = await applyCell(euRead(), { rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3, expectedListingId: 'l-it' } as never, ctx)
    expect(ok).toMatchObject({ outcome: 'applied', version: 4 })
  })

  it('a second request carrying the version the first one spent is a conflict with the current version and the one sentence', async () => {
    const one = await writeMatrixCells(ctx, [{ rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 }])
    expect(one.results.map((r) => [r.outcome, r.version])).toEqual([['applied', 4]])
    // A second request carrying the version the first one spent: the fresh read holds 4.
    vi.mocked(getMatrixRead).mockImplementation(async () => euRead(4))
    const two = await writeMatrixCells(ctx, [{ rowId: 'row', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 8, expectedVersion: 3 }])
    expect(two.results[0]).toMatchObject({ outcome: 'conflict', version: 4, reason: MATRIX_COPY.changedElsewhere })
  })

  it('the caller’s accountId reaches the read (the GET’s account), and none means none', async () => {
    await writeMatrixCells({ ...ctx, accountId: 'acc-2' }, [])
    expect(getMatrixRead).toHaveBeenLastCalledWith(expect.objectContaining({ productId: 'root', accountId: 'acc-2' }))
    await writeMatrixCells(ctx, [])
    expect(getMatrixRead).toHaveBeenLastCalledWith(expect.objectContaining({ productId: 'root', accountId: null }))
  })
})

/**
 * Step 2 (Owner 2026-10-07) — "Sells from" through the one door: `inventory.adjust`, the read's own gate, the codes checked
 * against this business's warehouses NOW, a list equal to the market default stored as [], the same list a noop, and on
 * Amazon EU the SAME list on every EU row of the SKU — closed offers included — each version-checked, then audited,
 * announced (`stockSource`, `quantity`) and re-pushed.
 */
describe('applyCell — Sells from (cell: source)', () => {
  const EU_ROWS = [
    { id: 'l-it', marketplace: 'IT', version: 3, offerClosedAt: null },
    { id: 'l-de', marketplace: 'DE', version: 5, offerClosedAt: new Date('2026-10-01T00:00:00Z') },
    { id: 'l-fr', marketplace: 'FR', version: 2, offerClosedAt: null },
  ]
  const WAREHOUSES = [
    { code: 'IT-MAIN', name: 'Italy main', isActive: true },
    { code: 'MI-3PL', name: 'Milan 3PL', isActive: true },
    { code: 'OLD', name: 'Old store', isActive: false },
  ]
  const source = (over: Partial<NonNullable<MatrixCells['source']>> = {}): NonNullable<MatrixCells['source']> => ({
    own: [], marketDefault: ['IT-MAIN'], defaultOrigin: 'routes', effective: [{ code: 'IT-MAIN', available: 12 }], writable: true, blockedReason: null, ...over,
  })
  const read = (src: MatrixCells['source'] = source(), role: 'parent' | 'variant' = 'variant') => ({
    version: 1, productId: 'root',
    rows: [{ id: 'row', sku: 'GALE-M', role, cells: {
      'AMAZON:EU': { ...cells({}), listingId: 'l-it', version: 3, writable: { syncMode: true, syncQty: true, syncBuffer: true }, source: src },
      'AMAZON:IT': { ...cells({ fulfilment: null, sync: null }), listingId: 'l-it', version: 3, writable: { price: true } },
      'EBAY:IT': { ...cells({ fulfilment: null }), listingId: 'l-eb', version: 7, writable: { syncMode: true, syncQty: true }, source: src },
    } }],
    coordinates: [
      { key: 'AMAZON:EU', kind: 'region-inventory', channel: 'AMAZON', market: 'EU', label: 'Amazon EU', region: 'EU', accountId: 'acc', sharedInventoryWith: ['IT', 'DE', 'FR'], vocabulary: { fulfilment: ['FBA', 'FBM'] } },
      { key: 'AMAZON:IT', kind: 'market', channel: 'AMAZON', market: 'IT', label: 'Amazon · IT', region: 'EU', accountId: 'acc', sharedInventoryWith: null, inventoryOn: 'AMAZON:EU', vocabulary: { fulfilment: ['FBA', 'FBM'] } },
      { key: 'EBAY:IT', kind: 'market', channel: 'EBAY', market: 'IT', label: 'eBay · IT', region: null, accountId: 'e1', sharedInventoryWith: null, vocabulary: { fulfilment: ['FBM', 'MCF'] } },
    ],
  }) as never
  const STOCK = 'inventory.adjust'
  const ctx = { productId: 'root', actor: 'tester', can: (p: string) => p === STOCK }
  const write = (value: unknown, over: { key?: string; version?: number; read?: unknown; ctx?: typeof ctx } = {}) =>
    applyCell((over.read ?? read()) as never, { rowId: 'row', coordinateKey: over.key ?? 'AMAZON:EU', cell: 'source', value, expectedVersion: over.version ?? (over.key === 'EBAY:IT' ? 7 : 3) }, over.ctx ?? ctx)

  beforeEach(() => {
    h.findMany.mockReset().mockImplementation(async (args: { select?: Record<string, unknown> }) =>
      args?.select?.sourceLocationCodes ? EU_ROWS.map((r) => ({ id: r.id, sourceLocationCodes: r.id === 'l-de' ? ['OLD'] : [] })) : EU_ROWS)
    h.updateMany.mockReset().mockResolvedValue({ count: 1 })
    h.locations.mockReset().mockResolvedValue(WAREHOUSES)
    h.audit.mockReset().mockResolvedValue({ count: 3 })
    h.link.mockReset().mockResolvedValue(null)
    vi.mocked(amazonManagedListingIds).mockReset().mockResolvedValue(new Set())
    vi.mocked(announceListingValues).mockReset()
    vi.mocked(recascadeAfterSyncControlChange).mockReset().mockResolvedValue({ ok: 1, noLedger: 0, failed: 0, heldPricesSent: 0 })
  })

  it('Amazon EU: the same list lands on EVERY EU row — the closed DE offer too — each version-checked; audited, announced, re-pushed', async () => {
    const out = await write(['mi-3pl', 'IT-MAIN'])
    expect(out).toMatchObject({ cell: 'source', outcome: 'applied', version: 4, expandedTo: ['AMAZON:IT', 'AMAZON:DE', 'AMAZON:FR'] })
    expect(out.listings).toEqual([{ listingId: 'l-it', productId: 'row', version: 4 }, { listingId: 'l-de', productId: 'row', version: 6 }, { listingId: 'l-fr', productId: 'row', version: 3 }])
    /* stored in the warehouse's own spelling, in the chosen order */
    for (const [id, version] of [['l-it', 3], ['l-de', 5], ['l-fr', 2]] as const) {
      expect(h.updateMany).toHaveBeenCalledWith({ where: { id, version }, data: { sourceLocationCodes: ['MI-3PL', 'IT-MAIN'], version: { increment: 1 } } })
    }
    const audit = (h.audit.mock.calls[0] as unknown as [{ data: Array<Record<string, unknown>> }])[0].data
    expect(audit).toHaveLength(3)
    expect(audit.find((a) => a.scopeId === 'l-de')).toMatchObject({ scopeType: 'LISTING', field: 'sourceLocationCodes', scopeName: 'GALE-M@AMAZON:DE', before: { sourceLocationCodes: ['OLD'] }, after: { sourceLocationCodes: ['MI-3PL', 'IT-MAIN'] }, reason: 'matrix', actor: 'tester' })
    expect(announceListingValues).toHaveBeenCalledWith(['l-it', 'l-de', 'l-fr'], ['stockSource', 'quantity'], 'matrix')
    expect(recascadeAfterSyncControlChange).toHaveBeenCalledWith(['row'], 'tester')
  })

  it('a list equal to the market default is stored as []; the list the listing already has is a noop that spends nothing', async () => {
    expect(await write(['IT-MAIN'], { read: read(source({ own: ['MI-3PL'] })) })).toMatchObject({ outcome: 'applied' })
    expect(h.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { sourceLocationCodes: [], version: { increment: 1 } } }))
    h.updateMany.mockClear()
    expect(await write([])).toMatchObject({ outcome: 'noop', version: 3 }) // [] already follows the default
    expect(await write(['IT-MAIN'])).toMatchObject({ outcome: 'noop', version: 3 })
    expect(await write(['MI-3PL'], { read: read(source({ own: ['MI-3PL'] })) })).toMatchObject({ outcome: 'noop' })
    expect(h.updateMany).not.toHaveBeenCalled(); expect(announceListingValues).toHaveBeenCalledTimes(1)
  })

  it('one market (eBay IT) writes its own listing only', async () => {
    const out = await write(['MI-3PL'], { key: 'EBAY:IT' })
    expect(out).toMatchObject({ outcome: 'applied', version: 8, listings: [{ listingId: 'l-eb', productId: 'row', version: 8 }] })
    expect(h.updateMany).toHaveBeenCalledTimes(1)
    expect(h.updateMany).toHaveBeenCalledWith({ where: { id: 'l-eb', version: 7 }, data: { sourceLocationCodes: ['MI-3PL'], version: { increment: 1 } } })
  })

  it.each([
    ['no inventory.adjust', () => write(['MI-3PL'], { ctx: { ...ctx, can: () => false } }), MATRIX_COPY.sourcePermission],
    ['the parent (the read holds it)', () => write(['MI-3PL'], { read: read(source({ writable: false, blockedReason: MATRIX_COPY.sourceParent }), 'parent') }), MATRIX_COPY.sourceParent],
    ['FBA (the read holds it)', () => write(['MI-3PL'], { read: read(source({ writable: false, blockedReason: MATRIX_COPY.sourceFba })) }), MATRIX_COPY.sourceFba],
    ['a pooled SKU (the read holds it)', () => write(['MI-3PL'], { read: read(source({ writable: false, blockedReason: sharedStockReason('Lender A') })) }), sharedStockReason('Lender A')],
    ['no source cell on the coordinate', () => write(['MI-3PL'], { read: read(null) }), MATRIX_COPY.sourceNone],
    ['an unknown code', () => write(['NOPE']), MATRIX_COPY.sourceUnknown('NOPE')],
    ['a switched-off warehouse', () => write(['OLD']), MATRIX_COPY.sourceInactive('OLD')],
    ['a code twice', () => write(['IT-MAIN', 'it-main']), MATRIX_COPY.sourceTwice('it-main')],
    ['more than 20', () => write(Array.from({ length: 21 }, (_, i) => `L${i}`)), MATRIX_COPY.sourceTooMany],
    ['not a list', () => write('IT-MAIN'), 'Sells from is a list of location codes'],
  ])('refuses %s by name and writes nothing', async (_name, run, reason) => {
    expect(await run()).toMatchObject({ cell: 'source', outcome: 'refused', reason })
    expect(h.updateMany).not.toHaveBeenCalled()
    expect(announceListingValues).not.toHaveBeenCalled()
  })

  it('asks FBA and shared stock AGAIN at write time: an Amazon-managed EU row or an active pool link refuses the whole write', async () => {
    vi.mocked(amazonManagedListingIds).mockResolvedValueOnce(new Set(['l-de']))
    expect(await write(['MI-3PL'])).toMatchObject({ outcome: 'refused', reason: MATRIX_COPY.sourceFba })
    h.link.mockResolvedValueOnce({ grant: { ownerWorkspace: { name: 'Lender A' } } })
    expect(await write(['MI-3PL'])).toMatchObject({ outcome: 'refused', reason: sharedStockReason('Lender A') })
    expect(h.updateMany).not.toHaveBeenCalled()
  })

  it('a stale version, or an EU row that moved, is a conflict — nothing announced, nothing re-pushed', async () => {
    expect(await write(['MI-3PL'], { version: 2 })).toMatchObject({ outcome: 'conflict', version: 3 })
    h.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    expect(await write(['MI-3PL'])).toMatchObject({ outcome: 'conflict', reason: MATRIX_COPY.changedElsewhere })
    expect(announceListingValues).not.toHaveBeenCalled(); expect(recascadeAfterSyncControlChange).not.toHaveBeenCalled()
  })
})

/* ── Amazon Business (step 5, Part 2): the business cell through the door ───────────────────── */

const businessCell = (over: Partial<BusinessCell> = {}): BusinessCell => ({
  rule: null, percent: null, exact: null, tiers: null, price: null, normalPrice: 105, minPrice: null, maxPrice: null, currency: 'EUR',
  warnings: [], held: null, send: null, live: null, reported: null, ...over,
})
const pct5 = { rule: 'PERCENT_OFF', percent: 5, price: null, tiers: { type: 'percent', levels: [{ minQty: 2, value: 3 }] } } as const

describe('businessSettingFromValue — the door reads the whole setting, or refuses it whole', () => {
  it('a percent with tiers, an exact price, none (null)', () => {
    expect(businessSettingFromValue(pct5)).toEqual(pct5)
    expect(businessSettingFromValue({ rule: 'FIXED', price: 32.95 })).toEqual({ rule: 'FIXED', percent: null, price: 32.95, tiers: null })
    expect(businessSettingFromValue(null)).toBeNull()
  })
  it('anything else is not read at all: no rule, a number as text, a tier with a missing value, tiers of an unknown type, a bare number', () => {
    for (const v of [{}, { rule: 'B2B', percent: 5 }, { rule: 'PERCENT_OFF', percent: '5' }, { rule: 'PERCENT_OFF', percent: 5, tiers: { type: 'percent', levels: [{ minQty: 2 }] } },
      { rule: 'FIXED', price: 30, tiers: { type: 'amount', levels: [] } }, 99, 'none', undefined, []]) expect(businessSettingFromValue(v), JSON.stringify(v)).toBeUndefined()
  })
})

describe('applyCell — the business cell (cell: businessPrice) goes through the business price door', () => {
  const read = (business: BusinessCell | null, writable = true) => ({
    rows: [{ id: 'row', cells: { 'AMAZON:IT': { ...cells({ listingId: 'listing', version: 7, sync: null, fulfilment: null }), business,
      writable: { businessPrice: writable, businessTiers: writable }, writeBlockedReason: writable ? {} : { businessPrice: 'held for a reason' } } } }],
    coordinates: [{ key: 'AMAZON:IT', kind: 'market', channel: 'AMAZON', market: 'IT', label: 'Amazon · IT', region: 'EU', sharedInventoryWith: null }],
  }) as never
  const ctx = { productId: 'row', actor: 'tester', can: () => true }
  const cell = (value: unknown) => ({ rowId: 'row', coordinateKey: 'AMAZON:IT', cell: 'businessPrice', value, expectedVersion: 7 }) as never
  const door = vi.mocked(writeBusinessPrices)
  const answer = (over: Record<string, unknown>) => door.mockReset().mockResolvedValue({ results: [{ listingId: 'listing', productId: 'row', marketplace: 'IT', outcome: 'applied', version: 8, guarded: true, before: null, after: null, businessPrice: 99.75, warnings: [], ...over }], applied: 1, refused: 0, noop: 0, conflict: 0 } as never)

  it('applied: the whole setting at the cell\'s version; the outcome names the listing it moved', async () => {
    answer({})
    expect(await applyCell(read(businessCell()), cell(pct5), ctx)).toEqual({ rowId: 'row', coordinateKey: 'AMAZON:IT', cell: 'businessPrice', outcome: 'applied', version: 8, listings: [{ listingId: 'listing', productId: 'row', version: 8 }] })
    expect(door).toHaveBeenCalledWith({ targets: [{ listingId: 'listing', setting: pct5, expectedVersion: 7 }], actor: 'tester', reason: 'matrix' })
  })
  it('applied with a word: kept but not sent yet, and the warnings — said on the outcome', async () => {
    answer({ notSent: 'Paused — sent when the listing resumes.', warnings: ['Hidden by Amazon: …'] })
    expect(await applyCell(read(businessCell()), cell(null), ctx)).toMatchObject({ outcome: 'applied', reason: 'Paused — sent when the listing resumes. Hidden by Amazon: …' })
    expect(door.mock.calls[0]![0].targets[0]).toMatchObject({ setting: null })
  })
  it.each([
    ['refused', { outcome: 'refused', reason: 'The business price EUR 120.00 is above the normal price EUR 105.00: Amazon would not show it to business buyers.', version: 7 }],
    ['conflict', { outcome: 'conflict', reason: MATRIX_COPY.changedElsewhere, version: 9 }],
    ['noop', { outcome: 'noop', version: 7 }],
  ])('%s: the business door\'s answer, as it gave it', async (_name, r) => {
    answer(r)
    expect(await applyCell(read(businessCell()), cell(pct5), ctx)).toEqual({ rowId: 'row', coordinateKey: 'AMAZON:IT', cell: 'businessPrice', ...r })
  })
  it('one request is ONE view: the B2B price and Tiers of one listing, read at the same version — the second goes at the version the first left (never "changed elsewhere" against itself); a cell read at another version is still a conflict', async () => {
    vi.mocked(getMatrixRead).mockReset().mockImplementation(async () => read(businessCell()))
    door.mockReset()
      .mockResolvedValueOnce({ results: [{ listingId: 'listing', productId: 'row', marketplace: 'IT', outcome: 'applied', version: 8, guarded: true, before: null, after: pct5, businessPrice: 99.75, warnings: [] }], applied: 1, refused: 0, noop: 0, conflict: 0 } as never)
      .mockResolvedValueOnce({ results: [{ listingId: 'listing', productId: 'row', marketplace: 'IT', outcome: 'applied', version: 9, guarded: true, before: pct5, after: pct5, businessPrice: 99.75, warnings: [] }], applied: 1, refused: 0, noop: 0, conflict: 0 } as never)
    const r = await writeMatrixCells(ctx, [cell(pct5), { ...cell(pct5), cell: 'businessTiers' } as never])
    expect(r.results.map((o) => [o.cell, o.outcome, o.version])).toEqual([['businessPrice', 'applied', 8], ['businessTiers', 'applied', 9]])
    expect(door.mock.calls.map((c) => c[0].targets[0]!.expectedVersion)).toEqual([7, 8])
    // A cell read at another version than the one this request began from: a conflict, the door never asked.
    door.mockReset().mockResolvedValueOnce({ results: [{ listingId: 'listing', productId: 'row', marketplace: 'IT', outcome: 'applied', version: 8, guarded: true, before: null, after: pct5, businessPrice: 99.75, warnings: [] }], applied: 1, refused: 0, noop: 0, conflict: 0 } as never)
    const stale = await writeMatrixCells(ctx, [cell(pct5), { ...cell(pct5), cell: 'businessTiers', expectedVersion: 6 } as never])
    expect(stale.results.map((o) => o.outcome)).toEqual(['applied', 'conflict'])
    expect(door).toHaveBeenCalledTimes(1)
  })
  it('refused before the door: a held cell (its sentence), a value it cannot read, no products.price.edit', async () => {
    door.mockReset()
    expect(await applyCell(read(businessCell(), false), cell(pct5), ctx)).toMatchObject({ outcome: 'refused', reason: 'held for a reason' })
    expect(await applyCell(read(businessCell()), cell({ rule: 'PERCENT_OFF', percent: 'five' }), ctx)).toMatchObject({ outcome: 'refused', reason: BUSINESS_VALUE_REASON })
    expect(await applyCell(read(businessCell()), cell(pct5), { ...ctx, can: () => false })).toMatchObject({ outcome: 'refused', reason: PRICE_PERMISSION_REASON })
    expect(door).not.toHaveBeenCalled()
  })
})

describe('restoreWrites — the business setting is restored whole, by value', () => {
  it('a business price that was added goes back to none; one that was removed comes back with its tiers; the same needs nothing', () => {
    const none = cells({ business: businessCell() })
    const kept = cells({ business: businessCell({ rule: 'PERCENT_OFF', percent: 5, price: 99.75, tiers: { type: 'percent', levels: [{ minQty: 2, value: 3, unitPrice: 96.76 }] } }) })
    expect(restoreWrites('r', 'AMAZON:IT', none, kept)).toEqual([{ kind: 'cell', cell: 'businessPrice', value: null }])
    expect(restoreWrites('r', 'AMAZON:IT', kept, none)).toEqual([{ kind: 'cell', cell: 'businessPrice', value: pct5 }])
    expect(restoreWrites('r', 'AMAZON:IT', kept, cells({ business: { ...kept.business!, price: 104.5, normalPrice: 110 } }))).toEqual([])
    // A cell captured before the business cells existed (no `business`) is left alone.
    expect(restoreWrites('r', 'AMAZON:IT', cells({}), kept)).toEqual([])
  })
})

/**
 * 2026-10-13 (one save line) — a revert puts a cell back only while it still holds what the run wrote there: a newer value
 * (the person's own later edit, or anyone else's) stays, and that cell answers `changedSince` while the others are still
 * put back. Only the fields the run changed are put back. Every applied cell names the version it was checked at.
 */
describe('revertMatrixOperation — only what the run wrote, and only while the cell still holds it', () => {
  const priced = (value: number | null, source: 'master' | 'override', version: number, buffer = 0): MatrixCells => ({
    ...cells({ price: { value, currency: 'EUR', source, formula: null, clamped: null } }),
    sync: { ...cells({}).sync!, buffer },
    version, writable: { price: true, syncBuffer: true },
  })
  const read = (a: MatrixCells, b: MatrixCells) => ({
    version: 1, productId: 'root',
    rows: [
      { id: 'a', sku: 'A', cells: { 'EBAY:IT': { ...a, listingId: 'l-a' } } },
      { id: 'b', sku: 'B', cells: { 'EBAY:IT': { ...b, listingId: 'l-b' } } },
    ],
    coordinates: [{ key: 'EBAY:IT', kind: 'market', channel: 'EBAY', market: 'IT', label: 'eBay · IT', region: null, accountId: 'acc', sharedInventoryWith: null, vocabulary: { fulfilment: ['FBM', 'MCF'] } }],
  }) as never
  const ctx = { productId: 'root', actor: 'tester', can: () => true }
  // The run: both prices from the base price (100) to an own 90.
  const stored = {
    kind: 'studio-matrix-verb', verb: 'set-price', productId: 'root', phase: 'apply',
    before: [{ rowId: 'a', coordinateKey: 'EBAY:IT', cells: priced(100, 'master', 3) }, { rowId: 'b', coordinateKey: 'EBAY:IT', cells: priced(100, 'master', 5) }],
    changes: [change({ rowId: 'a', coordinateKey: 'EBAY:IT', cell: 'price', from: 100, to: 90 }), change({ rowId: 'b', sku: 'B', coordinateKey: 'EBAY:IT', cell: 'price', from: 100, to: 90 })],
    outcomes: [{ rowId: 'a', coordinateKey: 'EBAY:IT', cell: 'price', outcome: 'applied', version: 4 }, { rowId: 'b', coordinateKey: 'EBAY:IT', cell: 'price', outcome: 'applied', version: 6 }],
  }
  const op = (changes: unknown = stored) => ({ id: 'op-1', status: 'COMPLETED', createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), changes })
  beforeEach(() => {
    h.opFind.mockReset().mockResolvedValue(op())
    h.opClaim.mockClear(); h.opUpdate.mockClear()
    vi.mocked(setStockBuffer).mockClear()
    vi.mocked(productReadCacheService.refreshMany).mockReset().mockResolvedValue(undefined as never)
    vi.mocked(writeChannelPrices).mockReset().mockResolvedValue({ results: [{ listingId: 'l-a', productId: 'a', channel: 'EBAY', marketplace: 'IT', outcome: 'applied', version: 5, guarded: true, queueId: null }], applied: 1, refused: 0, noop: 0, conflict: 0 })
  })

  it('a price changed since keeps its newer value (changedSince) while the other is put back; a buffer moved since is left alone', async () => {
    // a still shows the run's 90 (its buffer moved since — not the run's field); b shows a newer 95.
    vi.mocked(getMatrixRead).mockReset().mockResolvedValue(read(priced(90, 'override', 4, 3), priced(95, 'override', 7)))
    const answer = await revertMatrixOperation(ctx, 'op-1')
    expect(answer.results).toEqual([
      { rowId: 'a', coordinateKey: 'EBAY:IT', cell: 'price', outcome: 'applied', version: 5, listings: [{ listingId: 'l-a', productId: 'a', version: 5 }], writtenAt: 4 },
      { rowId: 'b', coordinateKey: 'EBAY:IT', cell: 'price', outcome: 'conflict', reason: MATRIX_COPY.changedSince, version: 7 },
    ])
    // Only a's price went back to the base price: nothing was written to b, and no buffer anywhere.
    expect(vi.mocked(writeChannelPrices)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(writeChannelPrices).mock.calls[0]![0].targets).toEqual([expect.objectContaining({ listingId: 'l-a', price: null, expectedVersion: 4 })])
    expect(setStockBuffer).not.toHaveBeenCalled()
    expect(answer.operation).toMatchObject({ applied: 1, refused: 1 })
    expect(h.opUpdate.mock.calls.at(-1)![0]).toMatchObject({ data: { status: 'PARTIAL' } })
  })
  it('a clamped price: someone set 13 since (still clamped to the floor 15) — it stays; the run\'s own 12 still stored is put back', async () => {
    const clamped = (version: number): MatrixCells => ({ ...priced(15, 'override', version), price: { value: 15, currency: 'EUR', source: 'override', formula: null, clamped: 'floor' } })
    h.opFind.mockResolvedValue(op({ ...stored, changes: [stored.changes[0]!], outcomes: [stored.outcomes[0]], before: [stored.before[0]] }))
    vi.mocked(getMatrixRead).mockReset().mockResolvedValue(read(clamped(6), priced(100, 'master', 5)))
    h.listing.mockReset().mockResolvedValue({ priceOverride: 13 })
    const later = await revertMatrixOperation(ctx, 'op-1')
    expect(later.results).toEqual([{ rowId: 'a', coordinateKey: 'EBAY:IT', cell: 'price', outcome: 'conflict', reason: MATRIX_COPY.changedSince, version: 6 }])
    expect(vi.mocked(writeChannelPrices)).not.toHaveBeenCalled()
    expect(h.listing).toHaveBeenCalledWith({ where: { id: 'l-a' }, select: { priceOverride: true } })

    h.listing.mockResolvedValue({ priceOverride: 12 })
    const own = { ...stored, changes: [{ ...stored.changes[0]!, to: 12 }], outcomes: [stored.outcomes[0]], before: [stored.before[0]] }
    h.opFind.mockResolvedValue(op(own))
    const back = await revertMatrixOperation(ctx, 'op-1')
    expect(back.results.map((r) => r.outcome)).toEqual(['applied'])
  })
  it('a cell the run did not change (refused at the run) is not touched, whatever moved there since', async () => {
    h.opFind.mockResolvedValue({ ...op({ ...stored, outcomes: [stored.outcomes[0], { ...stored.outcomes[1], outcome: 'refused', reason: 'A formula sets this price', version: 5 }] }), status: 'PARTIAL' })
    vi.mocked(getMatrixRead).mockReset().mockResolvedValue(read(priced(90, 'override', 4), priced(80, 'override', 6)))
    const answer = await revertMatrixOperation(ctx, 'op-1')
    expect(answer.results.map((r) => [r.rowId, r.outcome])).toEqual([['a', 'applied']])
    expect(vi.mocked(writeChannelPrices)).toHaveBeenCalledTimes(1)
  })
})

describe('holdsChange / restoreFieldOf — what a run wrote, and whether the cell still holds it', () => {
  const sync = cells({}).sync!
  it('price: the run\'s own price (rounded); a newer price, the base price again or a formula do not hold', () => {
    const p = (value: number, source: 'override' | 'master' | 'formula') => cells({ price: { value, currency: 'EUR', source, formula: null, clamped: null } })
    expect(holdsChange({ cell: 'price', to: 89.999 }, p(90, 'override'))).toBe(true)
    expect(holdsChange({ cell: 'price', to: 90 }, p(95, 'override'))).toBe(false)
    expect(holdsChange({ cell: 'price', to: 90 }, p(90, 'master'))).toBe(false)
    expect(holdsChange({ cell: 'price', to: 90 }, p(90, 'formula'))).toBe(false)
  })
  it('a clamped price (it shows its floor) holds only while the STORED own price is the run\'s; unread, it never does', () => {
    const clamped = cells({ price: { value: 15, currency: 'EUR', source: 'override', formula: null, clamped: 'floor' } })
    expect(holdsChange({ cell: 'price', to: 12 }, clamped, { priceOverride: 12 })).toBe(true)
    expect(holdsChange({ cell: 'price', to: 12 }, clamped, { priceOverride: 13 })).toBe(false)
    expect(holdsChange({ cell: 'price', to: 12 }, clamped)).toBe(false)
  })
  it('quantity, buffer, pause, fulfilment and Sells from', () => {
    const pinned = cells({ sync: { ...sync, kind: 'PINNED', mode: 'PINNED', intended: 7 } })
    expect(holdsChange({ cell: 'syncQty', to: 7 }, pinned)).toBe(true)
    expect(holdsChange({ cell: 'syncQty', to: 8 }, pinned)).toBe(false)
    expect(holdsChange({ cell: 'syncMode', to: 'FOLLOW' }, pinned)).toBe(false)
    expect(holdsChange({ cell: 'syncMode', to: 'FOLLOW' }, cells({}))).toBe(true)
    expect(holdsChange({ cell: 'syncBuffer', to: 2 }, cells({ sync: { ...sync, buffer: 2 } }))).toBe(true)
    expect(holdsChange({ cell: 'syncBuffer', to: 2 }, cells({ sync: { ...sync, buffer: 3 } }))).toBe(false)
    const paused = cells({ sync: { ...sync, kind: 'PAUSED', via: 'LISTING' } })
    expect(holdsChange({ cell: 'syncState', to: 'PAUSED' }, paused)).toBe(true)
    expect(holdsChange({ cell: 'syncState', to: 'PAUSED' }, cells({}))).toBe(false)
    expect(holdsChange({ cell: 'syncState', to: 'FOLLOW' }, paused)).toBe(false)
    expect(holdsChange({ cell: 'fulfilment', to: 'MCF' }, cells({ fulfilment: { method: 'MCF', source: 'set', guard: 'FBA', reported: null } }))).toBe(true)
    expect(holdsChange({ cell: 'fulfilment', to: 'MCF' }, cells({}))).toBe(false)
    // Amazon: the conversion Nexus sent last is still the run's, before Amazon's report confirms the method.
    const sent = { status: 'SENT' as const, to: 'FBA' as const, at: '2026-10-13T08:00:00Z', markets: ['IT'], message: null }
    expect(holdsChange({ cell: 'fulfilment', to: 'FBA' }, cells({ fulfilment: { method: 'FBM', source: 'set', guard: 'FBM', reported: null, conversion: sent } }))).toBe(true)
    const src = (own: string[]) => cells({ source: { own, marketDefault: ['IT-MAIN'], defaultOrigin: 'routes', effective: [], writable: true, blockedReason: null } })
    expect(holdsChange({ cell: 'source', to: ['MI-3PL'] }, src(['mi-3pl']))).toBe(true)
    expect(holdsChange({ cell: 'source', to: ['MI-3PL'] }, src([]))).toBe(false)
  })
  it('the field each change writes; a push or a retry writes none to put back', () => {
    expect(restoreFieldOf({ cell: 'syncState', to: 'PAUSED' })).toBe('state')
    expect(restoreFieldOf({ cell: 'syncState', to: 'queued' })).toBeNull()
    expect(restoreFieldOf({ cell: 'syncQty', to: 4 })).toBe('quantity')
    expect(restoreFieldOf({ cell: 'source', to: [] })).toBe('source')
  })
  it('restoreWrites with `only`: the fields named, never another one moved since', () => {
    const before = cells({})
    const live = cells({ sync: { ...sync, buffer: 3 }, price: { value: 90, currency: 'EUR', source: 'override', formula: null, clamped: null } })
    expect(restoreWrites('r', 'EBAY:IT', before, live, new Set(['price']))).toEqual([{ kind: 'cell', cell: 'price', value: null }])
    expect(restoreWrites('r', 'EBAY:IT', before, live, new Set(['buffer']))).toEqual([{ kind: 'cell', cell: 'syncBuffer', value: 0 }])
  })
})

/**
 * 2026-10-13 review — a run checks the value each change was previewed FROM: an "adjust by %" applied after someone changed
 * the price would write a value worked out from the old one. A Follow quantity's number moves with every sale (Owner 4A),
 * so a pin compares its mode only.
 */
describe('movedSincePreview — the value a change was previewed from', () => {
  const ch = (over: Partial<VerbChange>): VerbChange => change(over)
  it('a price, a buffer, a method or a list that moved since the preview has moved', () => {
    expect(movedSincePreview(ch({ cell: 'price', from: 100 }), ch({ cell: 'price', from: 110 }))).toBe(true)
    expect(movedSincePreview(ch({ cell: 'price', from: 100 }), ch({ cell: 'price', from: 100 }))).toBe(false)
    expect(movedSincePreview(ch({ cell: 'syncBuffer', from: 0 }), ch({ cell: 'syncBuffer', from: 2 }))).toBe(true)
    expect(movedSincePreview(ch({ cell: 'source', from: [] }), ch({ cell: 'source', from: ['MI-3PL'] }))).toBe(true)
  })
  it('a pin of a Follow quantity: a sale moving the follow number is not a change; a pin set since is', () => {
    const follow = cells({})
    expect(movedSincePreview(ch({ cell: 'syncQty', from: 29, fromLabel: 'Follow · 29' }), ch({ cell: 'syncQty', from: 27, fromLabel: 'Follow · 27' }), follow)).toBe(false)
    const pinned = cells({ sync: { ...follow.sync!, kind: 'PINNED', mode: 'PINNED', intended: 40 } })
    expect(movedSincePreview(ch({ cell: 'syncQty', from: 29, fromLabel: 'Follow · 29' }), ch({ cell: 'syncQty', from: 40, fromLabel: 'Pinned · 40' }), pinned)).toBe(true)
  })
  it('a Follow cell someone pinned at the SAME number since the preview has moved (its mode did)', () => {
    const pinned29 = cells({ sync: { ...cells({}).sync!, kind: 'PINNED', mode: 'PINNED', intended: 29 } })
    expect(movedSincePreview(ch({ cell: 'syncQty', from: 29, fromLabel: 'Follow · 29' }), ch({ cell: 'syncQty', from: 29, fromLabel: 'Pinned · 29' }), pinned29)).toBe(true)
    expect(movedSincePreview(ch({ cell: 'syncQty', from: 40, fromLabel: 'Pinned · 40' }), ch({ cell: 'syncQty', from: 40, fromLabel: 'Pinned · 40' }), cells({ sync: { ...cells({}).sync!, kind: 'PINNED', mode: 'PINNED', intended: 40 } }))).toBe(false)
  })
})
