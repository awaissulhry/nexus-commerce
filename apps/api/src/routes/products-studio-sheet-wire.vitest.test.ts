/**
 * Bulk Operations API-2 — `GET /api/products/studio/sheet` on the wire (contract C2): the real route, the real read, the
 * production row policies (PGlite) with business profiles ON and two businesses that hold the same SKU.
 *
 * Pinned: 200 with the page and the families, `Server-Timing` and `Cache-Control: no-store`; `cells=compact` and
 * `patches=pooled` decode to the plain answer; the cost column leaves the answer without `financials.costs.view` (the
 * route's own drop — no response hook is registered here); another business's rows never appear; the 400s; a channel scope; and the
 * static `studio` segment is never taken for a product id (`/products/:id/studio/sheet` is registered beside it).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { randomUUID } from 'node:crypto'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`network refused in a test: ${String(url)}`) }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { decodeSheetCells } from '@nexus/shared/sheet-cell-wire'
import { FIELDS } from '@nexus/shared/permissions'
import { SSR, seedStudioFamilies } from '../test-support/studio-sheet-families.js'
import productsSheetRoutes from './products-sheet.routes.js'
import productStudioRoutes from './product-studio.routes.js'

const OTHER = 'bo_api2_other_business'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: operator, membershipId: null, roleKeys: [] }, work)
let app: FastifyInstance
let operator = ''
const OWNER = 'owner'

/** `x-perms`: `owner`, or a comma list of the caller's permissions. */
const get = (url: string, opts: { workspace?: string; perms?: string } = {}) =>
  app.inject({ method: 'GET', url, headers: { 'x-test-workspace': opts.workspace ?? LEGACY_WORKSPACE_ID, 'x-perms': opts.perms ?? OWNER } })
/** The wire without the timings (two reads never take the same milliseconds). */
const timeless = (body: any) => { delete body.meta.tookMs; delete body.meta.phases; return body }

beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  operator = (await prisma.userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active' } })).id
  await prisma.workspace.create({ data: { id: OTHER, name: 'Other business', createdByUserId: operator, creationKey: randomUUID() } })
  await prisma.workspaceMembership.createMany({ data: [LEGACY_WORKSPACE_ID, OTHER].map((workspaceId) => ({ workspaceId, userId: operator, status: 'active' })) })
  await inside(LEGACY_WORKSPACE_ID, async () => {
    await seedStudioFamilies(prisma)
    await prisma.product.update({ where: { id: SSR.a.root }, data: { costPrice: 12.5 } })
  })
  // The other business: the SAME SKU as family A, its own id, its own market.
  await inside(OTHER, async () => {
    await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'AMAZON IT', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'APJ6JRA9NG5V4' } as never })
    await prisma.product.create({ data: { id: 'other-a', sku: 'SSR-A', name: 'Other business jacket', basePrice: 99, productType: 'OUTERWEAR', costPrice: 50 } as never })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    request.authUser = { id: operator } as never
    const perms = String(request.headers['x-perms'] ?? '')
    ;(request as any).__rbacResolved = perms === OWNER ? { isOwner: true, permissions: new Set<string>() } : { isOwner: false, permissions: new Set(perms.split(',').filter(Boolean)) }
    withWorkspace({ workspaceId: String(request.headers['x-test-workspace']), actorUserId: operator, membershipId: null, roleKeys: ['OWNER'] }, done)
  })
  await app.register(multipart)
  await app.register(productsSheetRoutes, { prefix: '/api' })
  await app.register(productStudioRoutes, { prefix: '/api' })
  await app.ready()
}, 120_000)
afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); await state.db?.close() }, 60_000)

const URL = '/api/products/studio/sheet?market=IT&locale=it'

describe('GET /api/products/studio/sheet — the wire', () => {
  it('200: the page, the families and their rows, timed and never cached', async () => {
    const res = await get(URL)
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200)
    expect(String(res.headers['server-timing'])).toMatch(/^studio;dur=\d+/)
    expect(String(res.headers['server-timing'])).toContain('roots;dur=')
    expect(res.headers['cache-control']).toBe('no-store')
    const body = res.json()
    expect(body.families.map((f: any) => f.id)).toEqual([SSR.a.root, SSR.b.root])
    expect(body.page).toEqual({ page: 1, limit: 25, families: 2, rows: 5 })
    expect(body.totals).toMatchObject({ families: 2, variants: 3 })
    expect(body.scope.kind).toBe('master')
  })

  it('cells=compact and patches=pooled decode to the plain answer', async () => {
    const plain = timeless((await get(URL)).json())
    const compact = (await get(`${URL}&cells=compact`)).json()
    const pooled = (await get(`${URL}&cells=compact&patches=pooled`)).json()
    expect(compact.cellBase).toBeDefined()
    expect(timeless(decodeSheetCells(compact))).toEqual(plain)
    expect(timeless(decodeSheetCells(pooled))).toEqual(plain)
  })

  it('cost leaves the answer without financials.costs.view — column and cells, plain and compact', async () => {
    const blind = (await get(URL, { perms: 'products.view' })).json()
    expect(blind.columns.map((c: any) => c.key)).not.toContain('costPrice')
    expect(JSON.stringify(blind.rows)).not.toContain('"costPrice"')
    expect(blind.meta.withheldColumns.map((w: any) => w.key)).toContain('costPrice')
    const compact = (await get(`${URL}&cells=compact&patches=pooled`, { perms: 'products.view' })).json()
    expect(JSON.stringify(compact)).not.toContain('12.5')
    const seeing = (await get(URL, { perms: `products.view,${FIELDS.financialsCostsView}` })).json()
    expect(seeing.rows.find((r: any) => r.id === SSR.a.root).values.costPrice.value).toBe(12.5)
  })

  it('the price right comes from the caller: without it the price cells are held, with it they are not', async () => {
    const row = (body: any) => body.rows.find((r: any) => r.id === SSR.a.m)
    expect(row((await get(URL, { perms: 'products.view' })).json()).values.basePrice.writable).toBe(false)
    expect(row((await get(URL, { perms: 'products.view,products.price.edit' })).json()).values.basePrice.writable).toBe(true)
  })

  it('another business\'s rows never appear, even with the same SKU', async () => {
    const mine = (await get(`${URL}&search=SSR-A`)).json()
    expect(mine.families.map((f: any) => f.id)).toEqual([SSR.a.root])
    expect(mine.rows.every((r: any) => r.id.startsWith('ssr-'))).toBe(true)
    const theirs = (await get(`${URL}&search=SSR-A`, { workspace: OTHER })).json()
    expect(theirs.families.map((f: any) => f.id)).toEqual(['other-a'])
    expect(theirs.rows.map((r: any) => r.id)).toEqual(['other-a'])
    expect((await get(`${URL}&rootIds=${SSR.a.root}`, { workspace: OTHER })).json()).toMatchObject({ families: [], missingRootIds: [SSR.a.root] })
  })

  it('the 400s: market, page, limit, rootIds, a channel (not served yet), a bad tile filter', async () => {
    expect((await get('/api/products/studio/sheet')).statusCode).toBe(400)
    expect((await get('/api/products/studio/sheet?marketplace=IT')).json().hint).toContain('?market=IT')
    expect((await get(`${URL}&page=0`)).json()).toMatchObject({ error: 'invalid_page' })
    expect((await get(`${URL}&limit=101`)).json()).toMatchObject({ error: 'invalid_limit' })
    expect((await get(`${URL}&limit=abc`)).statusCode).toBe(400)
    expect((await get(`${URL}&rootIds=${Array.from({ length: 201 }, (_, i) => `x${i}`).join(',')}`)).json()).toMatchObject({ error: 'too_many_root_ids' })
    expect((await get(`${URL}&listed=maybe&channel=EBAY`)).json()).toMatchObject({ error: 'invalid_filter' })
    expect((await get(`${URL}&listed=yes`)).json()).toMatchObject({ error: 'channel_required' })
    expect((await get(`${URL}&status=foo`)).json()).toMatchObject({ error: 'invalid_filter' })
    expect((await get(`${URL}&basePrice=some`)).json()).toMatchObject({ error: 'invalid_filter' })
    expect((await get('/api/products/studio/sheet?market=ZZ')).json()).toMatchObject({ error: 'unknown_market' })
  })

  it('PAGE-2b filters: a wrong value is a 400 invalid_filter, a right one is read', async () => {
    for (const bad of ['listedOn=EBAY', 'listedOn=EBAY:IT:maybe', 'listedOn=E:IT', 'priceMin=abc', 'priceMax=-1', 'priceMin=50&priceMax=10', 'stock=some', 'listedOn=EBAY:IT&channel=EBAY']) {
      const res = await get(`${URL}&${bad}`)
      expect([res.statusCode, res.json().error], bad).toEqual([400, 'invalid_filter'])
    }
    for (const good of ['listedOn=EBAY:IT', 'listedOn=amazon:it:no,EBAY:IT', 'priceMin=10&priceMax=50', 'stock=in,low']) {
      expect((await get(`${URL}&${good}`)).statusCode, good).toBe(200)
    }
  })

  it('one channel × market on the wire (eBay · IT): the channel scope, compact and plain the same', async () => {
    const url = `${URL}&channel=EBAY&accountId=${SSR.account.EBAY}`
    const plain = (await get(url)).json()
    expect(plain.scope).toMatchObject({ kind: 'channel', channel: 'EBAY', marketplace: 'IT' })
    expect(plain.totals).toMatchObject({ scope: 'channel', listedHere: 2 })
    expect(timeless(decodeSheetCells((await get(`${url}&cells=compact&patches=pooled`)).json()))).toEqual(timeless(plain))
  })

  it('the static `studio` segment is never a product id; the one-family studio route still answers beside it', async () => {
    const many = (await get(URL)).json()
    expect(many.families).toBeDefined()
    expect(many.family).toBeUndefined()
    const one = await get(`/api/products/${SSR.a.root}/studio/sheet?market=IT&locale=it&scope=master`)
    expect(one.statusCode, one.body.slice(0, 300)).toBe(200)
    expect(one.json().family.id).toBe(SSR.a.root)
  })
})
