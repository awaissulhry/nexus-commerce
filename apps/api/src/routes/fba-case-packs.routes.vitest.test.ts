/**
 * FBA v3 FB-9 — `/api/fba/case-packs`: case-pack templates (read, save, weighed) and the carton plan.
 *
 *   save        a template marks one case size (made when missing), unmarks the others, keeps sealed counts; the same save
 *               is a noop; a new weight clears the weighed mark; refusals by code (400 / 404) before anything is written.
 *   weighed     the weighed kg becomes the template's weight with who and when; no template → 400 NO_TEMPLATE.
 *   matrix      a Matrix case-pack save that changes the weight clears the weighed mark too.
 *   read        the marked template, else the biggest complete case size (source CASE_SIZE), else null.
 *   plan        whole cases from the template, loose units mixed, problems by code; writes nothing.
 *   permission  the real RBAC gate (enforce): inventory.view reads and plans, inventory.adjust saves.
 *
 * Real SQL (PGlite with the production schema, row-level security), the real route plugin and the real case keeper.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
vi.mock('../lib/auth/audit.js', () => ({ writeAuthAudit: vi.fn(async () => undefined) }))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

type Json = any
const ids = { main: '', gry: '', hlm: '', loose: '' }
const VIEWER = F.inventoryView
const ADJUSTER = [F.inventoryView, F.inventoryAdjust].join(',')
let app: FastifyInstance

async function call(method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown, permissions = ADJUSTER): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, headers: { 'x-test-permissions': permissions }, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: response.statusCode, body: response.json() }
}
const TEMPLATE = { unitsPerCase: 24, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8 }
const sizeRows = (productId: string) => inside(() => database.client.productCaseSize.findMany({ where: { productId }, orderBy: { unitsPerCase: 'desc' } }))
const events = () => inside(() => database.client.eventOutbox.count({ where: { type: 'inventory.cases_changed' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.main = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse' } })).id
    ids.gry = (await db.product.create({ data: { sku: 'TEST-GALE-GRY-M', name: 'Gale grey M', basePrice: '9.00', totalStock: 48, weightValue: '0.6', weightUnit: 'kg', dimLength: '30', dimWidth: '25', dimHeight: '8', dimUnit: 'cm' } })).id
    ids.hlm = (await db.product.create({ data: { sku: 'TEST-HLM-WHT-L', name: 'Helmet L', basePrice: '9.00' } })).id
    ids.loose = (await db.product.create({ data: { sku: 'TEST-LOOSE', name: 'No case', basePrice: '9.00' } })).id
    await db.stockLevel.create({ data: { productId: ids.gry, locationId: ids.main, quantity: 48, reserved: 0, available: 48 } })
  })
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: 'u-case', email: 'case@example.test' } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  app.addHook('preHandler', rbacHook)
  await app.register((await import('./fba-case-packs.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce') })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

describe('permissions', () => {
  it('reads and plans with inventory.view; saves need inventory.adjust (the Matrix Case pop-up\'s permission)', async () => {
    expect(permissionForRoute('GET', '/api/fba/case-packs')).toBe(F.inventoryView)
    expect(permissionForRoute('POST', '/api/fba/case-packs/plan')).toBe(F.inventoryView)
    expect(permissionForRoute('PUT', '/api/fba/case-packs/p1')).toBe(F.inventoryAdjust)
    expect(permissionForRoute('POST', '/api/fba/case-packs/p1/weighed')).toBe(F.inventoryAdjust)
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, TEMPLATE, VIEWER)).status).toBe(403)
    expect((await call('GET', `/api/fba/case-packs?productIds=${ids.gry}`, undefined, VIEWER)).status).toBe(200)
    expect(await sizeRows(ids.gry)).toEqual([])
  })
})

describe('PUT /api/fba/case-packs/:productId', () => {
  it('refuses by code before anything is written', async () => {
    const { weightKg: _w, ...noWeight } = TEMPLATE
    expect(await call('PUT', `/api/fba/case-packs/${ids.gry}`, noWeight)).toEqual({ status: 400, body: { ok: false, code: 'MISSING_FIELDS', error: 'A template needs weightKg' } })
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, lengthCm: 301 })).body).toEqual({ ok: false, code: 'INVALID_TEMPLATE', error: 'Case length must be more than 0 and at most 300 cm' })
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, unitsPerCase: 2.5 })).body.code).toBe('INVALID_TEMPLATE')
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, copiedFromProductId: 7 })).body.code).toBe('INVALID_TEMPLATE')
    expect(await call('PUT', '/api/fba/case-packs/nope', TEMPLATE)).toEqual({ status: 404, body: { ok: false, code: 'NOT_FOUND', error: 'Product not found' } })
    expect((await call('PUT', `/api/fba/case-packs/${ids.hlm}`, { ...TEMPLATE, copiedFromProductId: 'nope' })).status).toBe(404)
    expect(await sizeRows(ids.gry)).toEqual([])
    expect(await sizeRows(ids.hlm)).toEqual([])
  })

  it('saves the template; the same save is a noop; another size becomes the template alone; sealed counts stay', async () => {
    const before = await events()
    const saved = await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, unitsPerCase: '24', weightKg: '14.8' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({
      ok: true, noop: false,
      casePack: { productId: ids.gry, sku: 'TEST-GALE-GRY-M', caseSizes: [24], template: { unitsPerCase: 24, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, source: 'TEMPLATE', copiedFrom: null, weightVerifiedAt: null, complete: true } },
    })
    expect(saved.body.casePack.template.savedAt).toEqual(expect.any(String))
    expect(await events()).toBe(before + 1)
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, TEMPLATE)).body).toMatchObject({ ok: true, noop: true })
    expect(await events()).toBe(before + 1)

    // Two sealed cases of 24 at TEST-MAIN, then a 12-case template: the 24 size stays with its count, unmarked.
    const { adjustOneLocation } = await import('../services/stock/location-adjust.service.js')
    await inside(() => adjustOneLocation({ productId: ids.gry, locationId: ids.main, cases: [{ unitsPerCase: 24, cases: 2 }], reason: 'INVENTORY_COUNT', actor: 'test' }))
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, unitsPerCase: 12, weightKg: 7.6 })).body).toMatchObject({ ok: true, casePack: { caseSizes: [24, 12], template: { unitsPerCase: 12 } } })
    const rows = await sizeRows(ids.gry)
    expect(rows.map((r: Json) => [r.unitsPerCase, r.fbaTemplate])).toEqual([[24, false], [12, true]])
    expect(await inside(() => database.client.stockCaseCount.findMany({ where: { caseSizeId: rows[0].id }, select: { cases: true } }))).toEqual([{ cases: 2 }])
    // Back to 24.
    expect((await call('PUT', `/api/fba/case-packs/${ids.gry}`, TEMPLATE)).body.casePack.template.unitsPerCase).toBe(24)
    expect((await sizeRows(ids.gry)).filter((r: Json) => r.fbaTemplate).map((r: Json) => r.unitsPerCase)).toEqual([24])
  })

  it('copied from another SKU: names it; a hand save clears it', async () => {
    const copied = await call('PUT', `/api/fba/case-packs/${ids.hlm}`, { ...TEMPLATE, unitsPerCase: 6, lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.9, copiedFromProductId: ids.gry })
    expect(copied.body.casePack.template).toMatchObject({ unitsPerCase: 6, copiedFrom: 'TEST-GALE-GRY-M' })
    const own = await call('PUT', `/api/fba/case-packs/${ids.hlm}`, { unitsPerCase: 6, lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.9 })
    expect(own.body).toMatchObject({ noop: false, casePack: { template: { copiedFrom: null } } })
  })
})

describe('POST /api/fba/case-packs/:productId/weighed', () => {
  it('stamps the weighed kg on the template; a new weight (here or from the Matrix) clears the stamp', async () => {
    expect(await call('POST', `/api/fba/case-packs/${ids.loose}/weighed`, { weightKg: 5 })).toEqual({ status: 400, body: { ok: false, code: 'NO_TEMPLATE', error: 'This SKU has no case-pack template: save one first' } })
    expect((await call('POST', `/api/fba/case-packs/${ids.gry}/weighed`, {})).body.code).toBe('MISSING_FIELDS')
    expect((await call('POST', `/api/fba/case-packs/${ids.gry}/weighed`, { weightKg: 0 })).body.code).toBe('INVALID_TEMPLATE')
    const weighed = await call('POST', `/api/fba/case-packs/${ids.gry}/weighed`, { weightKg: 14.9 })
    expect(weighed).toMatchObject({ status: 200, body: { ok: true, weightKg: 14.9, weightVerifiedAt: expect.any(String) } })
    let read = (await call('GET', `/api/fba/case-packs?productIds=${ids.gry}`)).body.casePacks[0].template
    expect(read).toMatchObject({ weightKg: 14.9, weightVerifiedBy: 'u-case', weightVerifiedAt: weighed.body.weightVerifiedAt })
    // The same weight saved again keeps the stamp; a new one clears it.
    await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, weightKg: 14.9 })
    expect((await call('GET', `/api/fba/case-packs?productIds=${ids.gry}`)).body.casePacks[0].template.weightVerifiedAt).not.toBeNull()
    await call('PUT', `/api/fba/case-packs/${ids.gry}`, { ...TEMPLATE, weightKg: 15.2 })
    expect((await call('GET', `/api/fba/case-packs?productIds=${ids.gry}`)).body.casePacks[0].template.weightVerifiedAt).toBeNull()
    // The Matrix pop-up changing the weight clears it too.
    await call('POST', `/api/fba/case-packs/${ids.gry}/weighed`, { weightKg: 15.2 })
    const { setCasePacks } = await import('../services/stock/stock-cases.service.js')
    const sizes = (await sizeRows(ids.gry)).map((r: Json) => ({ unitsPerCase: r.unitsPerCase, caseLengthCm: Number(r.caseLengthCm), caseWidthCm: Number(r.caseWidthCm), caseHeightCm: Number(r.caseHeightCm), caseWeightKg: Number(r.caseWeightKg) }))
    await inside(() => setCasePacks({ productIds: [ids.gry], sizes: sizes.map((s) => (s.unitsPerCase === 24 ? { ...s, caseWeightKg: 15.5 } : s)), actor: 'matrix' }))
    read = (await call('GET', `/api/fba/case-packs?productIds=${ids.gry}`)).body.casePacks[0].template
    expect(read).toMatchObject({ weightKg: 15.5, weightVerifiedAt: null, source: 'TEMPLATE' })
  })
})

describe('GET /api/fba/case-packs', () => {
  it('the marked template, else the biggest complete case size, else null; unknown ids left out', async () => {
    await inside(() => database.client.productCaseSize.createMany({ data: [
      { productId: ids.loose, unitsPerCase: 12, caseLengthCm: '50', caseWidthCm: '35', caseHeightCm: '30', caseWeightKg: '7.4' },
      { productId: ids.loose, unitsPerCase: 20, caseLengthCm: '50' },
    ] }))
    const out = await call('GET', `/api/fba/case-packs?productIds=${ids.loose},nope`)
    expect(out.body.casePacks).toEqual([{ productId: ids.loose, sku: 'TEST-LOOSE', caseSizes: [20, 12], template: expect.objectContaining({ unitsPerCase: 12, source: 'CASE_SIZE', complete: true }) }])
    expect((await call('GET', '/api/fba/case-packs')).body.code).toBe('MISSING_FIELDS')
    await inside(() => database.client.productCaseSize.deleteMany({ where: { productId: ids.loose } }))
    expect((await call('GET', `/api/fba/case-packs?productIds=${ids.loose}`)).body.casePacks[0].template).toBeNull()
  })
})

describe('POST /api/fba/case-packs/plan', () => {
  it('whole cases from the template, loose units mixed, problems by code; writes nothing', async () => {
    const before = await sizeRows(ids.gry)
    const out = await call('POST', '/api/fba/case-packs/plan', { lines: [{ productId: ids.gry, units: 52 }, { productId: ids.loose, units: 4 }, { productId: 'nope', units: 3 }] }, VIEWER)
    expect(out.status).toBe(200)
    expect(out.body.skus.map((s: Json) => [s.sku, s.wholeCases, s.loose, s.unboxed])).toEqual([['TEST-GALE-GRY-M', 2, 4, 0], ['TEST-LOOSE', 0, 4, 4]])
    expect(out.body.totals).toMatchObject({ boxes: 3, caseBoxes: 2, mixedBoxes: 1, unboxedUnits: 4 })
    expect(out.body.boxes[2].lines).toEqual([{ productId: ids.gry, sku: 'TEST-GALE-GRY-M', units: 4 }])
    expect(out.body.problems.map((p: Json) => [p.code, p.sku, p.blocking])).toEqual([['WEIGHT_UNVERIFIED', 'TEST-GALE-GRY-M', false], ['NO_TEMPLATE', 'TEST-LOOSE', true]])
    expect(out.body.pallets.count).toBe(1)
    expect(await sizeRows(ids.gry)).toEqual(before)
  })

  it('refuses bad lines and a mixed box over Amazon\'s limits', async () => {
    expect((await call('POST', '/api/fba/case-packs/plan', { lines: [] })).body.code).toBe('MISSING_FIELDS')
    expect((await call('POST', '/api/fba/case-packs/plan', { lines: [{ productId: ids.gry, units: -1 }] })).body.code).toBe('INVALID_LINES')
    expect((await call('POST', '/api/fba/case-packs/plan', { lines: Array.from({ length: 201 }, (_, k) => ({ productId: `p${k}`, units: 1 })) })).body.code).toBe('TOO_MANY')
    expect((await call('POST', '/api/fba/case-packs/plan', { lines: [{ productId: ids.gry, units: 1 }], mixedBox: { lengthCm: 70, widthCm: 40, heightCm: 40, emptyKg: 1, maxKg: 23 } })).body.code).toBe('INVALID_BOX')
  })
})
