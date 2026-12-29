/**
 * MX.1 — the four Matrix routes probed with `app.inject()`, prisma and the July primitives mocked so the DOOR's own
 * logic runs (CAS, refusals by name, noop, applied) against a small read.
 *
 *   read    : the response is validated at RUNTIME against the contract's vocabularies (every coordinate key/kind/cells,
 *             every cell's version/listing/sync/queue words) — the same shape check the page's parse boundary makes.
 *   write   : a stale `expectedVersion` → `conflict` carrying the CURRENT version and NOTHING delegated (positive control:
 *             the same cell with the right version → `applied` and the primitive called once); the parent → `refused` with
 *             the parent's sentence; an unchanged value → `noop` with no version spent; a price without
 *             `products.price.edit` → `refused` with the permission sentence (positive control: with it → applied).
 *   verbs   : `commit:false` answers EXACTLY `previewVerb(read, req, { can, simulated:false })` — one read fed to both;
 *             `commit:true` with a carried change the fresh preview does not reproduce → refused, nothing written.
 *   revert  : an unknown operation → 404 by name.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { previewVerb } from '@nexus/shared/matrix-preview'
import { FEATURES as F } from '@nexus/shared/permissions'
import { MATRIX_CELL_KINDS, type MatrixRead } from '@nexus/shared/matrix-contract'

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  follow: vi.fn(),
  buffer: vi.fn(),
  fulfil: vi.fn(),
  prices: vi.fn(),
  tx: vi.fn(),
  updateMany: vi.fn(),
  findMany: vi.fn(),
  findUnique: vi.fn(),
  bulkCreate: vi.fn(),
  bulkFindUnique: vi.fn(),
  refresh: vi.fn(),
  announce: vi.fn(),
  locations: vi.fn(),
  business: vi.fn(),
}))
vi.mock('../db.js', () => ({
  default: {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => mocks.tx(fn),
    channelListing: { updateMany: (...a: unknown[]) => mocks.updateMany(...a), findMany: (...a: unknown[]) => mocks.findMany(...a), findUnique: (...a: unknown[]) => mocks.findUnique(...a) },
    // The floor of a product is asked in the money of the market (floor-today.ts): no rate is needed for euro.
    fxRate: { findMany: async () => [] }, accountSettings: { findFirst: async () => null },
    // The product's own floor and ceiling, read for the price verbs' preview.
    product: { findMany: async () => [{ id: 'c1', minPrice: 40, maxPrice: 200 }] },
    bulkOperation: { create: (...a: unknown[]) => mocks.bulkCreate(...a), findUnique: (...a: unknown[]) => mocks.bulkFindUnique(...a), updateMany: vi.fn().mockResolvedValue({ count: 1 }), update: vi.fn().mockResolvedValue({}) },
    syncControlAudit: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    outboundSyncQueue: { findFirst: vi.fn().mockResolvedValue(null), update: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    // Shared stock by SKU (#230): no product here sells from another business's stock (`sharedStockLender`).
    stockPoolLink: { findFirst: vi.fn().mockResolvedValue(null) },
    // Step 2 ("Sells from"): the business's warehouses the door checks the chosen codes against.
    stockLocation: { findMany: (...a: unknown[]) => mocks.locations(...a) },
  },
}))
vi.mock('../lib/queue.js', () => ({ addJobSafely: async () => null, outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: { connection: null } }))
vi.mock('../services/pim/matrix.service.js', () => ({ getMatrixRead: (...a: unknown[]) => mocks.read(...a) }))
vi.mock('../services/follow-master.service.js', () => ({ setFollowMasterQuantity: (...a: unknown[]) => mocks.follow(...a), setStockBuffer: (...a: unknown[]) => mocks.buffer(...a), amazonManagedListingIds: async () => new Set<string>() }))
vi.mock('../services/pim/fulfillment-method.service.js', () => ({ setFulfillmentMethod: (...a: unknown[]) => mocks.fulfil(...a) }))
vi.mock('../services/pim/channel-price-write.service.js', () => ({ writeChannelPrices: (...a: unknown[]) => mocks.prices(...a) }))
vi.mock('../services/pim/business-price-write.service.js', () => ({ writeBusinessPrices: (...a: unknown[]) => mocks.business(...a) }))
vi.mock('../services/stock-movement.service.js', () => ({ recascadeAfterSyncControlChange: async () => ({ ok: 0, noLedger: 0, failed: 0 }) }))
vi.mock('../services/outbound-enqueue.js', () => ({ fireOutboundJobs: async () => undefined }))
vi.mock('../services/sync-coalesce.js', () => ({ coalescePendingQuantityRows: async () => 0 }))
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refreshMany: (...a: unknown[]) => mocks.refresh(...a) } }))
vi.mock('../services/pim/studio-sheet.service.js', () => ({ UnknownProductError: class extends Error { code = 'unknown_product' } }))
vi.mock('../services/listing-values-events.js', () => ({ announceListingValues: (...a: unknown[]) => mocks.announce(...a) }))
vi.mock('../services/pim/product-relationship.service.js', () => ({ ProductRelationshipError: class extends Error { statusCode = 409; code = 'relationship' } }))

import routes from './studio-matrix.routes.js'

const read = (): MatrixRead => ({
  version: 9, productId: 'root', source: 'live', generatedAt: '2026-09-13T00:00:00.000Z', policies: [],
  coordinates: [
    { key: 'AMAZON:EU', kind: 'region-inventory', channel: 'AMAZON', market: 'EU', label: 'Amazon EU · Inventory · IT DE', region: 'EU', alias: null, accountId: 'acc', currency: 'EUR', connected: true, listed: null, draft: null, cells: ['fulfilment', 'syncMode', 'syncQty', 'syncBuffer', 'syncState'], absent: [], sharedInventoryWith: ['IT', 'DE'], inventoryOn: null, vocabulary: { fulfilment: ['FBA', 'FBM'] } },
    { key: 'AMAZON:IT', kind: 'market', channel: 'AMAZON', market: 'IT', label: 'Amazon · IT', region: 'EU', alias: null, accountId: 'acc', currency: 'EUR', connected: true, listed: 1, draft: 0, cells: ['listing', 'price', 'salePrice'], absent: [], sharedInventoryWith: null, inventoryOn: 'AMAZON:EU', vocabulary: { fulfilment: ['FBA', 'FBM'] } },
    { key: 'AMAZON:UK', kind: 'market', channel: 'AMAZON', market: 'UK', label: 'Amazon · UK', region: 'UK', alias: null, accountId: 'acc', currency: 'GBP', connected: true, listed: null, draft: null, cells: [], absent: [], sharedInventoryWith: null, inventoryOn: null, vocabulary: { fulfilment: ['FBA', 'FBM'] } },
  ],
  rows: [
    { id: 'root', sku: 'PARENT', role: 'parent', stock: { available: 10, uncounted: false, locations: [{ code: 'IT-MAIN', available: 10 }] }, basePrice: 100, status: 'ACTIVE', cells: {
      'AMAZON:EU': { listingId: 'l-root-it', version: 1, listing: null, fulfilment: { method: 'FBM', source: 'derived', guard: 'FBM', reported: null }, sync: { kind: 'FOLLOW', via: null, mode: 'FOLLOW', intended: 10, held: 10, buffer: 0, poolAvailable: 10, routedLocations: ['IT-MAIN'], fbaAtAmazon: null, oversold: false }, queue: { state: 'never', at: null, reason: null, syncType: null, via: null }, price: null, sale: null, writable: { fulfilment: false, syncMode: false, syncQty: false, syncBuffer: false }, writeBlockedReason: { syncQty: 'Set on the variants — the parent has no listing of its own', fulfilment: 'Set on the variants — the parent has no listing of its own', syncMode: 'Set on the variants — the parent has no listing of its own', syncBuffer: 'Set on the variants — the parent has no listing of its own' } },
    } },
    { id: 'c1', sku: 'CHILD-1', role: 'variant', stock: { available: 10, uncounted: false, locations: [{ code: 'IT-MAIN', available: 10 }] }, basePrice: 100, status: 'ACTIVE', cells: {
      'AMAZON:EU': { listingId: 'l-c1-it', version: 3, listing: null, fulfilment: { method: 'FBM', source: 'set', guard: 'FBM', reported: null }, sync: { kind: 'FOLLOW', via: null, mode: 'FOLLOW', intended: 10, held: 10, buffer: 0, poolAvailable: 10, routedLocations: ['IT-MAIN'], fbaAtAmazon: null, oversold: false }, queue: { state: 'sent', at: '2026-09-13T00:00:00.000Z', reason: null, syncType: 'QUANTITY_UPDATE', via: null }, price: null, sale: null, writable: { fulfilment: true, syncMode: true, syncQty: true, syncBuffer: true }, writeBlockedReason: {} },
      'AMAZON:IT': { listingId: 'l-c1-it', version: 3, listing: { state: 'listed', externalId: 'B0X', detail: null, published: true }, fulfilment: null, sync: null, queue: null, price: { value: 100, currency: 'EUR', source: 'master', formula: null, clamped: null }, sale: { value: null, start: null, end: null }, writable: { price: true, salePrice: true }, writeBlockedReason: {} },
    } },
  ],
})

/**
 * Every request carries the permissions production resolves before a route runs (`req.__rbacResolved`: the business
 * membership's with business profiles on, lib/workspace-hook.ts; the login's otherwise, lib/auth/rbac-hook.ts), so the
 * door judges `products.price.edit` from THIS person's permissions in both modes. Without them it falls back to the
 * gate's own answer for an anonymous request, which refuses whenever RBAC is enforced (always, with profiles on).
 * By default the person may edit prices; `x-test-permissions` names a narrower set for one request.
 */
const PRICE_EDITOR = [F.productsView, F.productsEdit, F.productsPriceEdit]
const NO_PRICE_EDIT = [F.productsView, F.productsEdit].join(',')
let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    const narrowed = request.headers['x-test-permissions']
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof narrowed === 'string' ? narrowed.split(',') : PRICE_EDITOR) }
  })
  await app.register(routes)
  await app.ready()
})
afterAll(() => app.close())
beforeEach(() => {
  vi.clearAllMocks()
  mocks.read.mockImplementation(async () => read())
  mocks.tx.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn({ channelListing: { updateMany: (...a: unknown[]) => mocks.updateMany(...a), findUnique: (...a: unknown[]) => mocks.findUnique(...a) } }))
  mocks.updateMany.mockResolvedValue({ count: 1 })
  mocks.findMany.mockResolvedValue([{ id: 'l-c1-it', marketplace: 'IT', version: 3, offerClosedAt: null }, { id: 'l-c1-de', marketplace: 'DE', version: 5, offerClosedAt: null }])
  mocks.follow.mockResolvedValue({ updated: 2, skippedFba: 0, unchanged: 0, matched: 2, results: [] })
  mocks.prices.mockImplementation(async ({ targets }: { targets: Array<{ listingId: string; expectedVersion: number }> }) => ({ results: targets.map((t) => ({ listingId: t.listingId, outcome: 'applied', version: t.expectedVersion + 1, queueId: 'q1' })), applied: targets.length, refused: 0, noop: 0, conflict: 0 }))
  mocks.refresh.mockResolvedValue(undefined)
  mocks.bulkCreate.mockResolvedValue({ id: 'op-1', createdAt: new Date('2026-09-13T10:00:00.000Z') })
  mocks.bulkFindUnique.mockResolvedValue(null)
  mocks.locations.mockResolvedValue([{ code: 'IT-MAIN', name: 'Italy main', isActive: true }, { code: 'MI-3PL', name: 'Milan 3PL', isActive: true }])
})

const LISTING = new Set(['listed', 'draft', 'excluded', 'not-set-up', 'needs-value', 'suppressed', 'closed', 'error', 'ended'])
const SYNC = new Set(['FOLLOW', 'PINNED', 'PAUSED', 'FBA_EXCLUDED', 'UNCOUNTED', 'CLOSED'])
const QUEUE = new Set(['sent', 'queued', 'sending', 'failed', 'dead', 'paused', 'never'])

/** The runtime shape check the page's parse boundary makes, plus the vocabularies it trusts blindly. */
export function assertMatrixShape(body: unknown): string[] {
  const problems: string[] = []
  const b = body as MatrixRead
  if (b.source !== 'live') problems.push('source is not live')
  if (typeof b.version !== 'number') problems.push('no version')
  const keys = new Set<string>()
  for (const c of b.coordinates) {
    if (typeof c.key !== 'string') problems.push('coordinate without key')
    keys.add(c.key)
    if (!['market', 'region-inventory', 'global'].includes(c.kind)) problems.push(`${c.key}: kind ${c.kind}`)
    for (const k of c.cells) if (!MATRIX_CELL_KINDS.includes(k)) problems.push(`${c.key}: cell kind ${k}`)
    if (c.kind === 'region-inventory' && !c.sharedInventoryWith?.length) problems.push(`${c.key}: region without sharedInventoryWith`)
    if (c.inventoryOn && !b.coordinates.some((x) => x.key === c.inventoryOn)) problems.push(`${c.key}: inventoryOn points nowhere`)
    if (c.inventoryOn && c.cells.some((k) => ['fulfilment', 'syncMode', 'syncQty', 'syncBuffer', 'syncState'].includes(k))) problems.push(`${c.key}: carries inventory kinds despite inventoryOn`)
  }
  for (const r of b.rows) {
    if (!['parent', 'variant'].includes(r.role)) problems.push(`${r.sku}: role`)
    for (const [k, c] of Object.entries(r.cells)) {
      if (!keys.has(k)) problems.push(`${r.sku}: cell on unknown coordinate ${k}`)
      if (typeof c.version !== 'number') problems.push(`${r.sku}/${k}: version`)
      if (c.listing && !LISTING.has(c.listing.state)) problems.push(`${r.sku}/${k}: listing ${c.listing.state}`)
      if (c.sync && !SYNC.has(c.sync.kind)) problems.push(`${r.sku}/${k}: sync ${c.sync.kind}`)
      if (c.queue && !QUEUE.has(c.queue.state)) problems.push(`${r.sku}/${k}: queue ${c.queue.state}`)
      for (const w of Object.keys(c.writable)) if (!MATRIX_CELL_KINDS.includes(w as never)) problems.push(`${r.sku}/${k}: writable ${w}`)
      for (const [w, v] of Object.entries(c.writable)) if (v === false && !c.writeBlockedReason[w as never]) problems.push(`${r.sku}/${k}: ${w} held without a sentence`)
    }
  }
  return problems
}

describe('GET /products/:id/studio/matrix', () => {
  it('answers the read, validated at runtime against the contract vocabularies, and asks the price permission', async () => {
    const res = await app.inject({ method: 'GET', url: '/products/root/studio/matrix?accountId=acc&locale=it' })
    expect(res.statusCode).toBe(200)
    expect(assertMatrixShape(res.json())).toEqual([])
    expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ productId: 'root', accountId: 'acc', locale: 'it', canEditPrice: true }))
    /* control: a person without products.price.edit is read without it */
    await app.inject({ method: 'GET', url: '/products/root/studio/matrix?accountId=acc&locale=it', headers: { 'x-test-permissions': NO_PRICE_EDIT } })
    expect(mocks.read).toHaveBeenLastCalledWith(expect.objectContaining({ canEditPrice: false }))
    /* Step 2: the "Sells from" cell is gated by inventory.adjust — read with it only for a person who has it */
    expect(mocks.read).toHaveBeenLastCalledWith(expect.objectContaining({ canAdjustStock: false }))
    await app.inject({ method: 'GET', url: '/products/root/studio/matrix', headers: { 'x-test-permissions': [F.productsView, F.inventoryAdjust].join(',') } })
    expect(mocks.read).toHaveBeenLastCalledWith(expect.objectContaining({ canAdjustStock: true, canEditPrice: false }))
    /* the validator has teeth: a read with a held cell and no sentence is a problem */
    const broken = read(); broken.rows[1]!.cells['AMAZON:IT']!.writable.price = false
    expect(assertMatrixShape(broken)).toEqual(['CHILD-1/AMAZON:IT: price held without a sentence'])
  })
})

describe('PATCH /products/:id/studio/matrix — the door', () => {
  const write = (cells: unknown[], headers: Record<string, string> = {}) => app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', headers, payload: { cells } })
  it('a stale expectedVersion is a conflict carrying the CURRENT version and delegates nothing; the right version applies once', async () => {
    const stale = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 2 }])
    expect(stale.json().results[0]).toMatchObject({ outcome: 'conflict', version: 3 })
    expect(mocks.follow).not.toHaveBeenCalled()
    expect(mocks.updateMany).not.toHaveBeenCalled()
    /* positive control */
    const ok = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 }])
    expect(ok.json().results[0]).toMatchObject({ outcome: 'applied', version: 4, expandedTo: ['AMAZON:IT', 'AMAZON:DE'] })
    expect(mocks.follow).toHaveBeenCalledTimes(1)
    expect(mocks.follow).toHaveBeenCalledWith(expect.objectContaining({ productIds: ['c1'], channel: 'AMAZON', markets: ['IT', 'DE'], follow: false }))
    /* the typed value is staged into `quantity` under CAS on EVERY EU row, with each row's own version */
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-it', version: 3 }, data: { quantity: 7, version: { increment: 1 } } })
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-de', version: 5 }, data: { quantity: 7, version: { increment: 1 } } })
    expect(mocks.refresh).toHaveBeenCalledWith(['c1'])
  })
  it('the parent is refused with its own sentence; an unchanged Follow is a noop that spends no version', async () => {
    const parent = await write([{ rowId: 'root', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 1, expectedVersion: 1 }])
    expect(parent.json().results[0]).toMatchObject({ outcome: 'refused', reason: 'Set on the variants — the parent has no listing of its own', version: 1 })
    const same = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncMode', value: 'FOLLOW', expectedVersion: 3 }])
    expect(same.json().results[0]).toMatchObject({ outcome: 'noop', version: 3 })
    expect(mocks.follow).not.toHaveBeenCalled(); expect(mocks.updateMany).not.toHaveBeenCalled()
  })
  it('a sibling EU row that moved makes the region write a conflict and rolls back — never a partial EU write', async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    mocks.findUnique.mockResolvedValue({ version: 3 })
    const res = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 }])
    expect(res.json().results[0]).toMatchObject({ outcome: 'conflict' })
    expect(mocks.follow).not.toHaveBeenCalled()
  })
  it('products.price.edit is enforced on the price cells inside the door, with a positive control', async () => {
    const held = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3 }], { 'x-test-permissions': NO_PRICE_EDIT })
    expect(held.json().results[0]).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('products.price.edit') })
    expect(mocks.prices).not.toHaveBeenCalled()
    const ok = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3 }])
    expect(ok.json().results[0]).toMatchObject({ outcome: 'applied', version: 4 })
    // A-17: the cell follows the master in the read, so the door is told the operator saw "following" (null).
    expect(mocks.prices).toHaveBeenCalledWith(expect.objectContaining({ targets: [{ listingId: 'l-c1-it', price: 90, expectedVersion: 3, expectedPrice: null }], source: 'MANUAL_OVERRIDE' }))
  })
  it('refuses a malformed body at the boundary', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', payload: { cells: [{ rowId: 'c1' }] } })).statusCode).toBe(400)
  })
  it('🔴 the FBA qty column has no door: a write naming it (or any kind outside the door kinds: the writable six + Sells from) is refused whole', async () => {
    for (const cell of ['fba', 'shared.fba', 'fbaQty']) {
      const res = await write([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell, value: 5, expectedVersion: 3 }])
      expect(res.statusCode).toBe(400)
    }
    expect(mocks.follow).not.toHaveBeenCalled()
    expect(mocks.updateMany).not.toHaveBeenCalled()
  })
})

// Amazon sheet gaps (design-sync §1.B) — the write carries the account its read used and the listing each cell saw.
describe('PATCH — accountId and expectedListingId', () => {
  const patch = (payload: unknown) => app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', payload })
  const cell = { rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 }
  it('parses both: the account reaches the read, the expected listing reaches the door, the outcome names every EU row it moved', async () => {
    const ok = await patch({ accountId: 'acc', cells: [{ ...cell, expectedListingId: 'l-c1-it' }] })
    expect(ok.statusCode).toBe(200)
    expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ productId: 'root', accountId: 'acc' }))
    expect(ok.json().results[0]).toMatchObject({ outcome: 'applied', version: 4, listings: [{ listingId: 'l-c1-it', productId: 'c1', version: 4 }, { listingId: 'l-c1-de', productId: 'c1', version: 6 }] })
    /* another listing than the caller saw → conflict, nothing written */
    mocks.follow.mockClear(); mocks.updateMany.mockClear()
    const other = await patch({ accountId: null, cells: [{ ...cell, expectedListingId: 'l-c1-it-other-account' }] })
    expect(other.json().results[0]).toMatchObject({ outcome: 'conflict', reason: 'Changed elsewhere — reloaded', version: 3 })
    expect(mocks.read).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: null }))
    expect(mocks.follow).not.toHaveBeenCalled(); expect(mocks.updateMany).not.toHaveBeenCalled()
  })
  it.each([
    ['an accountId that is not an id', { accountId: 5, cells: [cell] }],
    ['an empty accountId', { accountId: '', cells: [cell] }],
    ['an expectedListingId that is not an id', { cells: [{ ...cell, expectedListingId: 7 }] }],
    ['a null expectedListingId', { cells: [{ ...cell, expectedListingId: null }] }],
    ['an empty expectedListingId', { cells: [{ ...cell, expectedListingId: '' }] }],
  ])('refuses %s with 400 and writes nothing', async (_name, payload) => {
    const res = await patch(payload)
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('invalid_write')
    expect(mocks.read).not.toHaveBeenCalled()
  })
})

/*
 * Field stamps (2026-10-13): one version per listing moves on every sale, cascade and other cell, and refused ~1 edit in 5
 * with "Changed elsewhere" although the edited field had not moved. A write now carries what its cell showed
 * (`expected`); the door compares the FIELD when the version moved. Each case below fails on the version-only door.
 */
describe('PATCH — field stamps: a moved version refuses only when the edited field moved', () => {
  const patch = (cells: unknown[]) => app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', payload: { cells } })
  /** The read after a sale: both of the child's coordinates at version 5 (it was 3), the follow number 10 → 8. */
  const afterSale = (over: { price?: { value: number; source: 'master' | 'override' }; mode?: 'FOLLOW' | 'PINNED' } = {}): MatrixRead => {
    const r = read()
    const eu = r.rows[1]!.cells['AMAZON:EU']!, it = r.rows[1]!.cells['AMAZON:IT']!
    eu.version = 5; it.version = 5
    eu.sync = { ...eu.sync!, intended: 8, held: 8, poolAvailable: 8, ...(over.mode === 'PINNED' ? { kind: 'PINNED', mode: 'PINNED', intended: 6, held: 6 } : {}) }
    if (over.price) it.price = { ...it.price!, ...over.price }
    return r
  }
  beforeEach(() => {
    mocks.findMany.mockResolvedValue([{ id: 'l-c1-it', marketplace: 'IT', version: 5, offerClosedAt: null }, { id: 'l-c1-de', marketplace: 'DE', version: 5, offerClosedAt: null }])
  })

  it('a sale moved the version, the price did not: the price write goes ahead at the fresh version', async () => {
    mocks.read.mockImplementation(async () => afterSale())
    const res = await patch([{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3, expectedListingId: 'l-c1-it', expected: { own: null } }])
    /* `writtenAt`: the version it was checked at — the page's own-move bookkeeping hops from 5, never from 3 */
    expect(res.json().results[0]).toMatchObject({ outcome: 'applied', version: 6, writtenAt: 5 })
    expect(mocks.prices).toHaveBeenCalledWith(expect.objectContaining({ targets: [{ listingId: 'l-c1-it', price: 90, expectedVersion: 5, expectedPrice: null }] }))
  })

  it('the price itself moved: refused as changed elsewhere, with the price as it is now; nothing written', async () => {
    mocks.read.mockImplementation(async () => afterSale({ price: { value: 95, source: 'override' } }))
    const res = await patch([{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3, expectedListingId: 'l-c1-it', expected: { own: null } }])
    expect(res.json().results[0]).toEqual({ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', outcome: 'conflict', reason: 'Changed elsewhere — reloaded', version: 5, current: { own: 95 } })
    expect(mocks.prices).not.toHaveBeenCalled()
  })

  it('Owner 4A: a number typed into a Follow Qty cell after a sale moved the follow number is PINNED at that number', async () => {
    mocks.read.mockImplementation(async () => afterSale())
    const res = await patch([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3, expectedListingId: 'l-c1-it', expected: { mode: 'FOLLOW' } }])
    expect(res.json().results[0]).toMatchObject({ outcome: 'applied', version: 6, writtenAt: 5, listings: [{ listingId: 'l-c1-it', productId: 'c1', version: 6 }, { listingId: 'l-c1-de', productId: 'c1', version: 6 }] })
    /* staged at the typed number under CAS on the FRESH versions, then pinned; the primitive does not bump again */
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-it', version: 5 }, data: { quantity: 7, version: { increment: 1 } } })
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-de', version: 5 }, data: { quantity: 7, version: { increment: 1 } } })
    expect(mocks.follow).toHaveBeenCalledWith(expect.objectContaining({ productIds: ['c1'], follow: false, bumpVersion: false }))
  })

  it('the mode moved (someone pinned it): the typed Follow number is refused, with the cell as it is now', async () => {
    mocks.read.mockImplementation(async () => afterSale({ mode: 'PINNED' }))
    const res = await patch([{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3, expected: { mode: 'FOLLOW' } }])
    expect(res.json().results[0]).toMatchObject({ outcome: 'conflict', version: 5, current: { mode: 'PINNED', qty: 6 } })
    expect(mocks.follow).not.toHaveBeenCalled(); expect(mocks.updateMany).not.toHaveBeenCalled()
  })

  it('a write without a stamp (an older client) behaves as before: a moved version is a conflict', async () => {
    mocks.read.mockImplementation(async () => afterSale())
    const res = await patch([
      { rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3 },
      { rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'syncQty', value: 7, expectedVersion: 3 },
    ])
    expect(res.json().results.map((r: { outcome: string; version: number; current?: unknown }) => [r.outcome, r.version, r.current])).toEqual([['conflict', 5, undefined], ['conflict', 5, undefined]])
    expect(mocks.prices).not.toHaveBeenCalled(); expect(mocks.follow).not.toHaveBeenCalled()
  })

  it('a stamp that is not an object is refused at the boundary', async () => {
    const res = await patch([{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'price', value: 90, expectedVersion: 3, expected: 'own' }])
    expect(res.statusCode).toBe(400)
    expect(mocks.read).not.toHaveBeenCalled()
  })
})

describe('POST …/verbs and …/verbs/:id/revert', () => {
  it('a state verb (pause) announces syncState for every EU row it moved, after the write, and answers their versions', async () => {
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'pause-sync' }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:EU' }], commit: true } })
    expect(res.statusCode).toBe(200)
    expect(res.json().results[0]).toMatchObject({ outcome: 'applied', listings: [{ listingId: 'l-c1-it', productId: 'c1', version: 4 }, { listingId: 'l-c1-de', productId: 'c1', version: 6 }] })
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-de', version: 5 }, data: { syncPaused: true, version: { increment: 1 } } })
    expect(mocks.announce).toHaveBeenCalledTimes(1)
    expect(mocks.announce).toHaveBeenCalledWith(['l-c1-it', 'l-c1-de'], ['syncState'], 'matrix')
    expect(mocks.updateMany.mock.invocationCallOrder.at(-1)!).toBeLessThan(mocks.announce.mock.invocationCallOrder[0]!)
  })
  it('a state verb that changes nothing announces nothing', async () => {
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'resume-sync' }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:EU' }], commit: true } })
    expect(res.statusCode).toBe(200)
    expect(mocks.announce).not.toHaveBeenCalled()
  })

  it('commit:false answers exactly the shared preview run on the same read', async () => {
    const req = { params: { verb: 'adjust-prices', percent: -5 }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }, { rowId: 'root', coordinateKey: 'AMAZON:IT' }], commit: false }
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: req })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(JSON.parse(JSON.stringify(previewVerb(read(), req as never, { can: () => true, simulated: false }))))
    expect(res.json().changes[0]).toMatchObject({ sku: 'CHILD-1', to: 95, toLabel: '€95.00' })
    expect(res.json().simulated).toBe(false)
  })
  it('a price under the product\'s floor is skipped in the preview with the reason — not promised and then refused by Apply', async () => {
    const targets = [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }]
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'set-price', value: 10, currency: 'EUR' }, targets, commit: false } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ changes: [], refusals: [{ rowId: 'c1', reason: '10.00 is below its pricing floor of 40.00' }] })
  })
  it('commit:true re-verifies a carried change and refuses one the fresh preview does not reproduce; the honest one applies as ONE operation', async () => {
    const carried = { verb: 'set-price', changes: [
      { rowId: 'c1', sku: 'CHILD-1', coordinateKey: 'AMAZON:IT', cell: 'price', from: 100, to: 80, fromLabel: '€100.00', toLabel: '€80.00' },
      { rowId: 'root', sku: 'PARENT', coordinateKey: 'AMAZON:IT', cell: 'price', from: null, to: 80, fromLabel: '—', toLabel: '€80.00' },
    ], refusals: [], notices: [], confirm: 'none', confirmWord: null, simulated: false }
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'set-price' }, targets: carried.changes.map((c) => ({ rowId: c.rowId, coordinateKey: c.coordinateKey })), commit: true, preview: carried } })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.results.map((r: { outcome: string }) => r.outcome)).toEqual(['applied', 'refused'])
    // The applied cell names the version it was checked at: the page records the run as its own move (one save line).
    expect(body.results[0]).toMatchObject({ writtenAt: 3 })
    expect(body.results[1]).not.toHaveProperty('writtenAt')
    expect(body.results[1].reason).toBe('Not on this market') // the parent has no AMAZON:IT cell in this read → the fresh preview refuses it
    expect(body.operation).toMatchObject({ id: 'op-1', verb: 'set-price', applied: 1, refused: 1 })
    expect(body.operation.before).toEqual([{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cells: read().rows[1]!.cells['AMAZON:IT'] }])
    expect(mocks.bulkCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PARTIAL', changeCount: 2 }) }))
  })
  /* Matrix bulk Edit v2 (2026-10-12): Raise / Lower by an amount — `{ amount, currency }` beside `{ percent }`. */
  it('adjust-prices by an amount previews as the shared preview does, and commits as set-price at the previewed value', async () => {
    const req = { params: { verb: 'adjust-prices', amount: -2.5, currency: 'EUR' }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }], commit: false }
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: req })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(JSON.parse(JSON.stringify(previewVerb(read(), req as never, { can: () => true, simulated: false }))))
    expect(res.json().changes[0]).toMatchObject({ sku: 'CHILD-1', from: 100, to: 97.5, toLabel: '€97.50', note: 'Own price (was the base price)' })
    const gbp = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { ...req, params: { verb: 'adjust-prices', amount: -2.5, currency: 'GBP' } } })
    expect(gbp.json().refusals[0]).toMatchObject({ kind: 'currency', reason: 'This market sells in EUR' })
    // The page commits with `{ verb }` and the preview it showed: the door writes the previewed price.
    const commit = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'adjust-prices' }, targets: req.targets, commit: true, preview: res.json() } })
    expect(commit.statusCode).toBe(200)
    expect(commit.json().results.map((r: { outcome: string }) => r.outcome)).toEqual(['applied'])
    expect(mocks.prices).toHaveBeenCalledWith(expect.objectContaining({ targets: [expect.objectContaining({ listingId: 'l-c1-it', price: 97.5 })] }))
  })
  /* 2026-10-13 review: the run checks the value each change was previewed FROM — never a price worked out from an old one. */
  it('an adjust-prices run after someone changed the price is refused "Changed since the preview"; nothing is written', async () => {
    const req = { params: { verb: 'adjust-prices', percent: -5 }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }], commit: false }
    const preview = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: req })
    expect(preview.json().changes[0]).toMatchObject({ from: 100, to: 95 })
    // Someone sets the price to 110 before the run: 95 was worked out from 100.
    mocks.read.mockImplementation(async () => {
      const r = read()
      r.rows[1]!.cells['AMAZON:IT']!.price = { value: 110, currency: 'EUR', source: 'override', formula: null, clamped: null }
      r.rows[1]!.cells['AMAZON:IT']!.version = 4
      return r
    })
    const commit = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'adjust-prices' }, targets: req.targets, commit: true, preview: preview.json() } })
    expect(commit.statusCode).toBe(200)
    expect(commit.json().results).toEqual([expect.objectContaining({ outcome: 'refused', reason: 'Changed since the preview — reload and run the verb again' })])
    expect(mocks.prices).not.toHaveBeenCalled()
  })
  it('refuses malformed adjust-prices params with a sentence (400), before any read', async () => {
    const send = (params: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params: { verb: 'adjust-prices', ...params }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }], commit: false, ...extra } })
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ percent: -5, amount: -2, currency: 'EUR' }, 'Adjust prices by a percent or by an amount, not both'],
      [{ amount: 0, currency: 'EUR' }, 'The amount must be a number other than 0'],
      [{ amount: '2', currency: 'EUR' }, 'The amount must be a number other than 0'],
      [{ amount: 2 }, 'An amount needs its currency as a 3-letter code (EUR, GBP …)'],
      [{ amount: 2, currency: 'euro' }, 'An amount needs its currency as a 3-letter code (EUR, GBP …)'],
      [{ percent: 5, currency: 'EUR' }, 'A currency goes with an amount, not with a percent'],
      [{ percent: 'ten' }, 'The percent must be a number'],
      [{}, 'Adjust prices needs a percent or an amount'],
    ]
    for (const [params, message] of cases) {
      const res = await send(params)
      expect(res.statusCode, JSON.stringify(params)).toBe(400)
      expect(res.json()).toEqual({ error: 'invalid_verb', message })
    }
    // Bare params pass only on a commit that carries the preview it applies.
    expect((await send({}, { commit: true })).statusCode).toBe(400)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it('refuses malformed Amazon Business params with a sentence (400), before any read; bare params pass only on a commit with its preview', async () => {
    const send = (params: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', payload: { params, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }], commit: false, ...extra } })
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ verb: 'set-business-price' }, 'Set B2B price is percent, exact, change or remove'],
      [{ verb: 'set-business-price', mode: 'percent', percent: 100 }, 'The percent below the price is from 0 to 99, at most two decimals'],
      [{ verb: 'set-business-price', mode: 'percent', percent: 5.555 }, 'The percent below the price is from 0 to 99, at most two decimals'],
      [{ verb: 'set-business-price', mode: 'change', percent: 0 }, 'Change by a percent other than 0, above −100, at most two decimals'],
      [{ verb: 'set-business-price', mode: 'change', percent: -100 }, 'Change by a percent other than 0, above −100, at most two decimals'],
      [{ verb: 'set-business-price', mode: 'exact', price: 0, currency: 'EUR' }, 'An exact business price is more than 0'],
      [{ verb: 'set-business-price', mode: 'exact', price: 30 }, 'An exact business price needs its currency as a 3-letter code (EUR, GBP …)'],
      [{ verb: 'set-business-price', mode: 'exact', price: 30, currency: 'euro' }, 'An exact business price needs its currency as a 3-letter code (EUR, GBP …)'],
      [{ verb: 'set-business-tiers', mode: 'set', tiers: { type: 'fixed', levels: [{ minQty: 2, value: 30 }] } }, 'A price per unit needs its currency as a 3-letter code (EUR, GBP …)'],
      [{ verb: 'set-business-tiers', mode: 'set' }, 'Quantity discounts are a type (percent or fixed) and a list of levels, each a quantity and a value'],
      [{ verb: 'set-business-tiers', mode: 'set', tiers: { type: 'percent', levels: [{ minQty: 1, value: 3 }] } }, 'Discount 1: the quantity must be a whole number of at least 2.'],
      [{ verb: 'set-business-tiers', mode: 'set', tiers: { type: 'percent', levels: [] } }, 'Amazon takes 1 to 5 quantity discounts; this has 0.'],
      [{ verb: 'set-business-tiers', mode: 'add' }, 'Set B2B tiers is set or remove'],
    ]
    for (const [params, message] of cases) {
      const res = await send(params)
      expect(res.statusCode, JSON.stringify(params)).toBe(400)
      expect(res.json()).toEqual({ error: 'invalid_verb', message })
    }
    expect((await send({ verb: 'set-business-price' }, { commit: true })).statusCode).toBe(400)
    expect(mocks.read).not.toHaveBeenCalled()
    // The page's commit: `{ verb }` and the preview it showed.
    expect((await send({ verb: 'set-business-price' }, { commit: true, preview: { verb: 'set-business-price', changes: [], refusals: [], notices: [], confirm: 'none', confirmWord: null, simulated: false } })).statusCode).toBe(200)
  })
  it('an unknown operation cannot be reverted, by name', async () => {
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs/nope/revert' })
    expect(res.statusCode).toBe(404); expect(res.json().error).toBe('operation_not_revertible')
  })
})

/**
 * Step 2 (Owner 2026-10-07) — "Sells from" through the routes: the door takes `cell: 'source'`, Amazon EU lands on every EU
 * row (a closed offer too), and the `set-source` verb previews, commits as ONE operation, and its Undo restores the list
 * by value through the same door.
 */
describe('Sells from — the door, the verb and its Undo', () => {
  const STOCK = [F.productsView, F.productsEdit, F.inventoryAdjust].join(',')
  const withSource = (own: string[], version = 3): MatrixRead => {
    const r = read()
    r.locations = [{ code: 'IT-MAIN', name: 'Italy main', active: true, isDefault: true }, { code: 'MI-3PL', name: 'Milan 3PL', active: true }]
    r.rows[1]!.stock.locations = [{ code: 'IT-MAIN', available: 10 }, { code: 'MI-3PL', available: 4 }]
    for (const k of ['AMAZON:EU', 'AMAZON:IT'] as const) r.rows[1]!.cells[k]!.version = version
    r.rows[1]!.cells['AMAZON:EU']!.source = { own, marketDefault: ['IT-MAIN'], defaultOrigin: 'routes', effective: (own.length ? own : ['IT-MAIN']).map((code) => ({ code, available: code === 'IT-MAIN' ? 10 : 4 })), writable: true, blockedReason: null }
    return r
  }
  const EU = (it: number, de: number) => [{ id: 'l-c1-it', marketplace: 'IT', version: it, offerClosedAt: null }, { id: 'l-c1-de', marketplace: 'DE', version: de, offerClosedAt: new Date('2026-10-01T00:00:00Z') }]
  beforeEach(() => {
    mocks.read.mockImplementation(async () => withSource([]))
    mocks.findMany.mockResolvedValue(EU(3, 5))
  })

  it('PATCH cell source: the closed DE offer gets the list too; without inventory.adjust it is refused by name', async () => {
    const held = await app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', payload: { cells: [{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'source', value: ['MI-3PL'], expectedVersion: 3 }] } })
    expect(held.statusCode).toBe(200)
    expect(held.json().results[0]).toMatchObject({ cell: 'source', outcome: 'refused', reason: expect.stringContaining('inventory.adjust') })
    expect(mocks.updateMany).not.toHaveBeenCalled()
    const ok = await app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', headers: { 'x-test-permissions': STOCK }, payload: { cells: [{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'source', value: ['MI-3PL', 'IT-MAIN'], expectedVersion: 3 }] } })
    expect(ok.json().results[0]).toMatchObject({ cell: 'source', outcome: 'applied', version: 4, expandedTo: ['AMAZON:IT', 'AMAZON:DE'] })
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-de', version: 5 }, data: { sourceLocationCodes: ['MI-3PL', 'IT-MAIN'], version: { increment: 1 } } })
    expect(mocks.announce).toHaveBeenCalledWith(['l-c1-it', 'l-c1-de'], ['stockSource', 'quantity'], 'matrix')
  })

  it('set-source: preview → commit as one operation → Undo puts the market default back ([]) through the same door', async () => {
    const req = { params: { verb: 'set-source', codes: ['MI-3PL', 'IT-MAIN'] }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT' }] }
    const preview = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', headers: { 'x-test-permissions': STOCK }, payload: { ...req, commit: false } })
    expect(preview.json()).toMatchObject({ verb: 'set-source', confirm: 'none', changes: [{ rowId: 'c1', coordinateKey: 'AMAZON:EU', cell: 'source', from: [], to: ['MI-3PL', 'IT-MAIN'], fromLabel: 'IT-MAIN', toLabel: 'MI-3PL + IT-MAIN', note: 'Follow shows 14' }] })
    expect(preview.json().notices).toContain('Amazon EU: this covers IT DE')

    const commit = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', headers: { 'x-test-permissions': STOCK }, payload: { params: { verb: 'set-source' }, targets: req.targets, commit: true, preview: preview.json() } })
    expect(commit.json().results).toEqual([expect.objectContaining({ cell: 'source', outcome: 'applied', version: 4 })])
    expect(commit.json().operation).toMatchObject({ id: 'op-1', verb: 'set-source', applied: 1, refused: 0 })
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-it', version: 3 }, data: { sourceLocationCodes: ['MI-3PL', 'IT-MAIN'], version: { increment: 1 } } })

    /* Undo: the stored operation, a fresh read that holds the new list, and the EU rows at their new versions. */
    const stored = (mocks.bulkCreate.mock.calls[0]![0] as { data: { changes: unknown } }).data.changes
    mocks.bulkFindUnique.mockResolvedValue({ id: 'op-1', status: 'COMPLETED', createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), changes: stored })
    mocks.read.mockImplementation(async () => withSource(['MI-3PL', 'IT-MAIN'], 4))
    mocks.findMany.mockResolvedValue(EU(4, 6))
    mocks.updateMany.mockClear(); mocks.announce.mockClear()
    const undo = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs/op-1/revert', headers: { 'x-test-permissions': STOCK } })
    expect(undo.statusCode).toBe(200)
    expect(undo.json().results).toEqual([expect.objectContaining({ cell: 'source', outcome: 'applied', version: 5 })])
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-it', version: 4 }, data: { sourceLocationCodes: [], version: { increment: 1 } } })
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 'l-c1-de', version: 6 }, data: { sourceLocationCodes: [], version: { increment: 1 } } })
    expect(mocks.announce).toHaveBeenCalledWith(['l-c1-it', 'l-c1-de'], ['stockSource', 'quantity'], 'matrix')
  })

  it('a carried set-source change the fresh read does not reproduce is refused — nothing written', async () => {
    const carried = { verb: 'set-source', changes: [{ rowId: 'c1', sku: 'CHILD-1', coordinateKey: 'AMAZON:EU', cell: 'source', from: [], to: ['NOPE'], fromLabel: '', toLabel: '' }], refusals: [], notices: [], confirm: 'none', confirmWord: null, simulated: false }
    const res = await app.inject({ method: 'POST', url: '/products/root/studio/matrix/verbs', headers: { 'x-test-permissions': STOCK }, payload: { params: { verb: 'set-source' }, targets: [{ rowId: 'c1', coordinateKey: 'AMAZON:EU' }], commit: true, preview: carried } })
    expect(res.json().results[0]).toMatchObject({ cell: 'source', outcome: 'refused', reason: 'NOPE is not a warehouse of this business' })
    expect(mocks.updateMany).not.toHaveBeenCalled()
  })
})

/** Amazon Business (step 5): the door takes `cell: 'businessPrice'` or `'businessTiers'` — the whole setting — on an Amazon market. */
describe('PATCH — the Amazon Business cell', () => {
  const business = { rule: null, percent: null, exact: null, tiers: null, price: null, normalPrice: 100, minPrice: null, maxPrice: null, currency: 'EUR', warnings: [], held: null, send: null, live: null, reported: null }
  const withBusiness = (): MatrixRead => {
    const r = read()
    const it = r.rows.find((x) => x.id === 'c1')!.cells['AMAZON:IT']!
    it.business = business
    it.writable = { ...it.writable, businessPrice: true, businessTiers: true }
    return r
  }
  const setting = { rule: 'PERCENT_OFF', percent: 5, price: null, tiers: { type: 'percent', levels: [{ minQty: 2, value: 3 }] } }
  it('accepted at the boundary and sent to the business price door at the cell\'s version', async () => {
    mocks.read.mockImplementation(async () => withBusiness())
    mocks.business.mockResolvedValue({ results: [{ listingId: 'l-c1-it', productId: 'c1', marketplace: 'IT', outcome: 'applied', version: 4, guarded: true, before: null, after: setting, businessPrice: 95, warnings: [] }], applied: 1, refused: 0, noop: 0, conflict: 0 })
    const res = await app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', payload: { cells: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'businessPrice', value: setting, expectedVersion: 3, expectedListingId: 'l-c1-it' }] } })
    expect(res.statusCode).toBe(200)
    expect(res.json().results[0]).toEqual({ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'businessPrice', outcome: 'applied', version: 4, listings: [{ listingId: 'l-c1-it', productId: 'c1', version: 4 }] })
    expect(mocks.business).toHaveBeenCalledWith(expect.objectContaining({ targets: [{ listingId: 'l-c1-it', setting, expectedVersion: 3 }], reason: 'matrix' }))
  })
  it('the Tiers column writes the same whole setting under its own kind (its own round-trip mark)', async () => {
    mocks.read.mockImplementation(async () => withBusiness())
    mocks.business.mockResolvedValue({ results: [{ listingId: 'l-c1-it', productId: 'c1', marketplace: 'IT', outcome: 'applied', version: 4, guarded: true, before: null, after: setting, businessPrice: 95, warnings: [] }], applied: 1, refused: 0, noop: 0, conflict: 0 })
    const res = await app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', payload: { cells: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'businessTiers', value: setting, expectedVersion: 3, expectedListingId: 'l-c1-it' }] } })
    expect(res.statusCode).toBe(200)
    expect(res.json().results[0]).toMatchObject({ cell: 'businessTiers', outcome: 'applied', version: 4 })
    expect(mocks.business).toHaveBeenCalledWith(expect.objectContaining({ targets: [{ listingId: 'l-c1-it', setting, expectedVersion: 3 }], reason: 'matrix' }))
  })
  it('without products.price.edit: refused with the permission sentence, the door never called', async () => {
    mocks.read.mockImplementation(async () => withBusiness())
    const res = await app.inject({ method: 'PATCH', url: '/products/root/studio/matrix', headers: { 'x-test-permissions': NO_PRICE_EDIT }, payload: { cells: [{ rowId: 'c1', coordinateKey: 'AMAZON:IT', cell: 'businessPrice', value: null, expectedVersion: 3 }] } })
    expect(res.json().results[0]).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('products.price.edit') })
    expect(mocks.business).not.toHaveBeenCalled()
  })
})
