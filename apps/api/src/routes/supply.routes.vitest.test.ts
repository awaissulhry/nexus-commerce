/**
 * FBA v3 FB-3 — the supply routes: they pass the query to the services, map the services' refusals (400 / 404), answer
 * 503 under the kill switch without reading anything, sit under replenishment.view, and strip the story's money for a
 * reader without the cost right. The services are mocked (their own tests cover the maths on PostgreSQL).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../services/supply/supply-status.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/supply/supply-status.service.js')>()
  return { ...real, listSupplyStatuses: vi.fn(), getSupplyStatus: vi.fn(), supplyBadgeCounts: vi.fn() }
})
vi.mock('../services/supply/supply-story.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/supply/supply-story.service.js')>()
  return { ...real, getSupplyStory: vi.fn() }
})

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { SupplyStatusError, getSupplyStatus, listSupplyStatuses, supplyBadgeCounts } from '../services/supply/supply-status.service.js'
import { getSupplyStory } from '../services/supply/supply-story.service.js'

let app: FastifyInstance
let perms: Set<string> | null = null
const envBefore = { kill: process.env.NEXUS_DISABLE_SUPPLY_STATUS, rbac: process.env.NEXUS_RBAC_MODE }

beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    if (perms) (request as unknown as { __rbacResolved: unknown }).__rbacResolved = { isOwner: false, permissions: perms }
    done()
  })
  // The one filter of all answers, as index.ts adds it.
  app.addHook('preSerialization', (await import('../lib/auth/field-filter.js')).financialFilterHook)
  await app.register((await import('./supply.routes.js')).default, { prefix: '/api' })
  await app.ready()
})
afterAll(async () => { await app.close() })
beforeEach(() => { vi.clearAllMocks(); perms = null })
afterEach(() => {
  for (const [key, env] of [['kill', 'NEXUS_DISABLE_SUPPLY_STATUS'], ['rbac', 'NEXUS_RBAC_MODE']] as const) {
    if (envBefore[key] === undefined) delete process.env[env]
    else process.env[env] = envBefore[key]
  }
})

const row = { productId: 'p1', sku: 'GALE-M', name: 'Jacket', level: 'CRITICAL', rule: 'cover 4 d ≤ ½ lead time 9 d' }

describe('GET /api/fulfillment/supply', () => {
  it('passes the filters and answers rows + counts', async () => {
    const answer = { rows: [row], total: 1, page: 1, pageSize: 50, sort: 'level', counts: { OUT: 0, CRITICAL: 1, LOW: 0, OK: 3, OVER: 0 }, countsByPage: { replenishment: 0, inbound: 0, stock: 0, outbound: 1 }, fbaRead: null, warnings: [], generatedAt: 'x' }
    vi.mocked(listSupplyStatuses).mockResolvedValueOnce(answer as never)
    const r = await app.inject({ method: 'GET', url: '/api/fulfillment/supply?level=OUT,CRITICAL&where=FBA&q=gale&page=2&pageSize=10&sort=cover' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual(answer)
    expect(vi.mocked(listSupplyStatuses)).toHaveBeenCalledWith({ level: 'OUT,CRITICAL', where: 'FBA', q: 'gale', page: '2', pageSize: '10', sort: 'cover' })
  })

  it('FB-3b: parentIds and idsOnly pass through; the ids answer and the families come back as the service gives them', async () => {
    const ids = { ids: ['p1', 'p2'], total: 2, capped: false, counts: { OUT: 1, CRITICAL: 1, LOW: 0, OK: 0, OVER: 0 }, warnings: [], generatedAt: 'x' }
    vi.mocked(listSupplyStatuses).mockResolvedValueOnce(ids as never)
    const r = await app.inject({ method: 'GET', url: '/api/fulfillment/supply?idsOnly=1&level=OUT,CRITICAL&where=OWN&q=gale' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual(ids)
    expect(vi.mocked(listSupplyStatuses)).toHaveBeenCalledWith({ idsOnly: '1', level: 'OUT,CRITICAL', where: 'OWN', q: 'gale' })

    const family = { parentId: 'par1', level: 'OUT', worst: { productId: 'p1', sku: 'GALE-M', level: 'OUT', coverDays: { own: 0, fba: null }, next: { words: 'Draft PO', page: 'replenishment', href: '/x', waits: false, late: false } }, counts: { OUT: 1, CRITICAL: 0, LOW: 0, OK: 4, OVER: 0 }, sizes: 5 }
    vi.mocked(listSupplyStatuses).mockResolvedValueOnce({ rows: [row], total: 1, page: 1, pageSize: 50, sort: 'level', counts: {}, countsByPage: {}, fbaRead: null, warnings: [], generatedAt: 'x', families: [family] } as never)
    const f = await app.inject({ method: 'GET', url: '/api/fulfillment/supply?parentIds=par1,par2' })
    expect(f.json().families).toEqual([family])
    expect(vi.mocked(listSupplyStatuses)).toHaveBeenLastCalledWith({ parentIds: 'par1,par2' })
  })

  it('FB-3b: too many parentIds or a bad idsOnly → 400 BAD_QUERY (the real parser)', async () => {
    const real = (await vi.importActual<typeof import('../services/supply/supply-status.service.js')>('../services/supply/supply-status.service.js'))
    vi.mocked(listSupplyStatuses).mockImplementation(async (q) => { real.parseSupplyListQuery(q); throw new Error('not reached in this test') })
    const many = Array.from({ length: 201 }, (_, i) => `p${i}`).join(',')
    const r = await app.inject({ method: 'GET', url: `/api/fulfillment/supply?parentIds=${many}` })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'BAD_QUERY', error: 'parentIds holds at most 200 products' })
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/supply?idsOnly=yes' })).json()).toMatchObject({ code: 'BAD_QUERY' })
    vi.mocked(listSupplyStatuses).mockReset()
  })

  it('a bad filter → 400 BAD_QUERY', async () => {
    vi.mocked(listSupplyStatuses).mockRejectedValueOnce(new SupplyStatusError('BAD_QUERY', 'level must be …', 400))
    const r = await app.inject({ method: 'GET', url: '/api/fulfillment/supply?level=HIGH' })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'BAD_QUERY' })
  })
})

describe('GET /api/fulfillment/supply/:productId', () => {
  it('one SKU; unknown → 404 NOT_FOUND, pooled → 404 NOT_JUDGED; a crash → 500', async () => {
    vi.mocked(getSupplyStatus).mockResolvedValueOnce({ status: row, fbaRead: null, warnings: [], generatedAt: 'x' } as never)
    const ok = await app.inject({ method: 'GET', url: '/api/fulfillment/supply/p1' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().status).toEqual(row)
    expect(vi.mocked(getSupplyStatus)).toHaveBeenCalledWith('p1')

    vi.mocked(getSupplyStatus).mockRejectedValueOnce(new SupplyStatusError('NOT_FOUND', 'No product with this id in this business', 404))
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/supply/nope' })).json()).toEqual({ error: 'No product with this id in this business', code: 'NOT_FOUND' })
    vi.mocked(getSupplyStatus).mockRejectedValueOnce(new SupplyStatusError('NOT_JUDGED', 'shared stock', 404))
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/supply/pooled' })).statusCode).toBe(404)
    vi.mocked(getSupplyStatus).mockRejectedValueOnce(new Error('boom'))
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/supply/p1' })).statusCode).toBe(500)
  })
})

describe('GET /api/fulfillment/supply/:productId/story', () => {
  const story = (amountCents?: number) => ({
    productId: 'p1', sku: 'GALE-M', rangeDays: 90, total: 1, nextCursor: null, forecast: 'off', ahead: [], generatedAt: 'x',
    countsByPage: { replenishment: 1, inbound: 0, stock: 0, outbound: 0, alerts: 0 },
    events: [{ id: 'buying:1', at: '2026-12-14T10:44:00.000Z', kind: 'po.created', page: 'replenishment', who: 'marta', sentence: 'Draft PO-2662 made · 168 units', numbers: { units: 168 }, ...(amountCents != null ? { amountCents } : {}), href: '/fulfillment/purchase-orders/po1' }],
    warnings: [{ source: 'alerts', message: 'alerts answered 503' }],
  })

  it('a partial story: the failing source is named, the rest is answered (200)', async () => {
    perms = new Set(['replenishment.view', 'financials.costs.view'])
    vi.mocked(getSupplyStory).mockResolvedValueOnce(story(579_600) as never)
    const r = await app.inject({ method: 'GET', url: '/api/fulfillment/supply/p1/story?range=30&cursor=abc' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ warnings: [{ source: 'alerts' }], events: [{ kind: 'po.created', amountCents: 579_600 }] })
    expect(vi.mocked(getSupplyStory)).toHaveBeenCalledWith('p1', { range: '30', cursor: 'abc' })
  })

  it('without financials.costs.view the amount is stripped, units and dates stay', async () => {
    process.env.NEXUS_RBAC_MODE = 'enforce'
    perms = new Set(['replenishment.view'])
    vi.mocked(getSupplyStory).mockResolvedValueOnce(story(579_600) as never)
    const hidden = (await app.inject({ method: 'GET', url: '/api/fulfillment/supply/p1/story' })).json()
    expect(hidden.events[0]).not.toHaveProperty('amountCents')
    expect(hidden.events[0]).toMatchObject({ numbers: { units: 168 }, at: '2026-12-14T10:44:00.000Z' })

    perms = new Set(['replenishment.view', 'financials.costs.view'])
    vi.mocked(getSupplyStory).mockResolvedValueOnce(story(579_600) as never)
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/supply/p1/story' })).json().events[0].amountCents).toBe(579_600)
  })

  it('bad range → 400', async () => {
    vi.mocked(getSupplyStory).mockRejectedValueOnce(new SupplyStatusError('BAD_QUERY', 'range must be 30, 90, 365 days', 400))
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/supply/p1/story?range=7' })).statusCode).toBe(400)
  })
})

describe('GET /api/fulfillment/supply/badges', () => {
  it('answers the menu numbers without the list, and is not taken for a product called "badges"', async () => {
    const counts = { countsByPage: { replenishment: 4, inbound: 0, stock: 1, outbound: 2 }, outByPage: { replenishment: 1, inbound: 0, stock: 0, outbound: 0 } }
    vi.mocked(supplyBadgeCounts).mockResolvedValueOnce(counts)
    const r = await app.inject({ method: 'GET', url: '/api/fulfillment/supply/badges' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual(counts)
    expect(vi.mocked(listSupplyStatuses)).not.toHaveBeenCalled()
    expect(vi.mocked(getSupplyStatus)).not.toHaveBeenCalled()
  })
})

describe('kill switch and permissions', () => {
  it('NEXUS_DISABLE_SUPPLY_STATUS=1 → 503 SUPPLY_STATUS_OFF on every route, nothing read', async () => {
    process.env.NEXUS_DISABLE_SUPPLY_STATUS = '1'
    for (const url of ['/api/fulfillment/supply', '/api/fulfillment/supply?idsOnly=1', '/api/fulfillment/supply?parentIds=a', '/api/fulfillment/supply/badges', '/api/fulfillment/supply/p1', '/api/fulfillment/supply/p1/story']) {
      const r = await app.inject({ method: 'GET', url })
      expect(r.statusCode, url).toBe(503)
      expect(r.json()).toMatchObject({ code: 'SUPPLY_STATUS_OFF', error: expect.stringContaining('switched off') })
    }
    expect(vi.mocked(listSupplyStatuses)).not.toHaveBeenCalled()
    expect(vi.mocked(getSupplyStatus)).not.toHaveBeenCalled()
    expect(vi.mocked(getSupplyStory)).not.toHaveBeenCalled()
  })

  it('the four paths need replenishment.view (the replenishment read), not the /api/fulfillment fallback', () => {
    for (const p of ['/api/fulfillment/supply', '/api/fulfillment/supply/badges', '/api/fulfillment/supply/:productId', '/api/fulfillment/supply/:productId/story']) {
      expect(permissionForRoute('GET', p), p).toBe('replenishment.view')
    }
  })
})
