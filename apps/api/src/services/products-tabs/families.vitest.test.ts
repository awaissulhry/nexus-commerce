/**
 * Products › Families: what Nexus finds, "Do it", and Undo.
 *
 * 🔴 WHAT THIS GUARDS. A family changes only Nexus (no row for a channel), all of it or nothing, under the studio's rules (no
 * parent under a parent, no product with a second listing); Undo puts everything back, also a family that was made new; and
 * nobody can put two equal sizes into one family. PGlite behind the real routes. Every SKU and name is invented.
 */
import Fastify from 'fastify'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import productsTabsRoutes from '../../routes/products-tabs.routes.js'
import { colourSizeOf } from './colour-size.js'
import type { FamiliesPage } from './families-read.js'

// A database inside the test process: a busy machine needs longer than the usual 10 seconds, never fewer tests.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
// As the workspace hook does for every request: the routes, and what the test itself reads and writes, run in one business.
aroundEach((run) => withWorkspace(business, run))
const app = Fastify()
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const res = await app.inject({ method, url: `/api/catalog/families${url}`, ...(payload ? { payload } : {}) }); return { status: res.statusCode, body: res.json() } }
const page = async () => (await call('GET', '')).body as FamiliesPage
const parentOf = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).parentId
const values = async (id: string) => ((await prisma.product.findUniqueOrThrow({ where: { id } })).categoryAttributes as { variations?: unknown } | null)?.variations
const make = (sku: string, name: string, data: Record<string, unknown> = {}) => prisma.product.create({ data: { id: sku, sku, name, basePrice: 100, brand: 'Testa', productType: 'JACKET', ...data } as never })
const size = (family: string, colour: string, z: string) => make(`${family}-${colour.slice(0, 2).toUpperCase()}-${z}`, `Moss Jacket ${colour} ${z}`, { parentId: family, categoryAttributes: { variations: { Colore: colour, Taglia: z } } })
const into = (productId: string, to: string, colour: string, z: string, seenParentId: string | null = null) => ({ productId, kind: 'IN', to, seenParentId, colour, size: z })

beforeAll(async () => { await app.register(productsTabsRoutes, { prefix: '/api' }); await app.ready() }, 60_000)
beforeEach(async () => {
  for (const table of ['catalogOrganizeSession', 'familySuggestionNo', 'productReadCache', 'outboundSyncQueue', 'channelListing', 'productListingAlias'] as const) await (prisma as any)[table].deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany(); await prisma.channelConnection.deleteMany()
  await prisma.channelConnection.create({ data: { id: 'account', channelType: 'EBAY', isActive: true } })
  await make('T-MOSS', 'Moss Jacket', { isParent: true, variationAxes: ['Colore', 'Taglia'] })
  for (const z of ['S', 'M', 'L']) await size('T-MOSS', 'Nero', z)
  await make('T-MOSS-RD-S', 'Moss Jacket Rosso S'); await make('T-MOSS-RD-M', 'Moss Jacket Rosso M')
  for (const z of ['48', '50', '52', '54']) await make(`T-FERN-GR-${z}`, `Fern Trousers Verde ${z}`, { productType: 'PANTS' })
  await make('T-KIT', 'Care Kit 2 x 150 ml', { productType: 'KIT' })
})
afterAll(async () => { await app.close(); await fixture.database.close() })

describe('colour and size of a product', () => {
  it.each([
    [{ name: 'Moss Jacket Rosso S', sku: 'A-1' }, 'Rosso', 'S', 'Moss Jacket'],
    [{ name: 'Moss Jacket (Black, 3XL)', sku: 'A-1' }, 'Black', '3XL', 'Moss Jacket'],
    [{ name: 'Fern Trousers – Verde, 48', sku: 'A-1' }, 'Verde', '48', 'Fern Trousers'],
    [{ name: 'Care Kit 2 x 150 ml', sku: 'T-KIT' }, null, null, 'Care Kit 2 x 150 ml'],
    [{ name: 'Moss Jacket', sku: 'T-MOSS-XL' }, null, 'XL', 'Moss Jacket'],
    // A bracket of the name stays whole; one that a size left behind goes.
    [{ name: 'Moss Jacket (copy)', sku: 'A-1' }, null, null, 'Moss Jacket (copy)'],
    [{ name: 'Moss Jacket Rosso S (copy)', sku: 'A-1', categoryAttributes: { variations: { Colore: 'Rosso', Taglia: 'S' } } }, 'Rosso', 'S', 'Moss Jacket Rosso S (copy)'],
    [{ name: 'Moss Jacket (XL)', sku: 'A-1' }, null, 'XL', 'Moss Jacket'],
    [{ name: 'Moss Jacket Nero opaco M', sku: 'A-1', categoryAttributes: { variations: { Colore: 'Nero opaco', Taglia: 'M' } } }, 'Nero opaco', 'M', 'Moss Jacket'],
  ])('%o', (product, colour, z, root) => { expect(colourSizeOf(product)).toMatchObject({ colour, size: z, root }) })
})

describe('what Nexus finds', () => {
  it('joins loose sizes of one colour, says what fits and why, and offers a new family', async () => {
    const { loose, families, found } = await page()
    expect(loose.map((l) => [l.name, l.colour, l.sizes.map((s) => s.size).join(), l.fits?.sku ?? null])).toEqual(expect.arrayContaining([
      ['Moss Jacket', 'Rosso', 'S,M', 'T-MOSS'], ['Fern Trousers', 'Verde', '48,50,52,54', null], ['Care Kit 2 x 150 ml', null, 'one size', null]]))
    expect(families).toMatchObject([{ sku: 'T-MOSS', sizeCount: 3, colours: [{ name: 'Nero', sizes: [{ size: 'S' }, { size: 'M' }, { size: 'L' }] }] }])
    expect(found.map((g) => [g.name, g.familyId, g.make?.sku ?? null])).toEqual(expect.arrayContaining([['Moss Jacket', 'T-MOSS', null], ['Fern Trousers', null, 'T-FERN']]))
    const moss = found.find((g) => g.familyId)!
    expect(moss.sure).toBeGreaterThanOrEqual(90)
    expect(moss.why).toEqual(['The name is the same as the family', 'The SKU starts the same: T-MOSS', 'Rosso is a new colour, S and M are sizes you use there'])
  })
  it('🔴 a product with a second listing stays out, with its reason; "No" is remembered and can be taken back', async () => {
    await prisma.productListingAlias.create({ data: { productId: 'T-MOSS-RD-S', status: 'ACTIVE', label: 'Second', channel: 'EBAY', marketplace: 'IT', channelConnectionId: 'account' } as never })
    const found = (await page()).found.find((g) => g.familyId === 'T-MOSS')!
    expect([found.looseIds, found.look.at(-1)]).toEqual([['T-MOSS-RD-M'], 'Size S stays out: it has a second listing.'])
    await call('POST', '/not', { key: found.key, productIds: found.looseIds, parentId: found.familyId })
    expect((await page()).found.some((g) => g.key === found.key)).toBe(false)
    await call('POST', '/not', { key: found.key, undo: true })
    expect((await page()).found.some((g) => g.key === found.key)).toBe(true)
  })
})

describe('Do it', () => {
  it('🔴 puts in, takes out and makes a new family in one go, only in Nexus; Undo puts all of it back', async () => {
    await prisma.channelListing.create({ data: { productId: 'T-MOSS-RD-S', channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', channelConnectionId: 'account', externalListingId: '1' } as never })
    const done = await call('POST', '/do', { moves: [
      into('T-MOSS-RD-S', 'T-MOSS', 'Rosso', 'S'), into('T-MOSS-RD-M', 'T-MOSS', 'Rosso', 'M'), { productId: 'T-MOSS-NE-L', kind: 'OUT', seenParentId: 'T-MOSS' },
      ...['48', '50', '52', '54'].map((z) => into(`T-FERN-GR-${z}`, 'new:fern', 'Verde', z))], makes: [{ key: 'fern', sku: 'T-FERN', name: 'Fern Trousers' }] })
    expect(done).toMatchObject({ status: 200, body: { done: 7, made: [{ sku: 'T-FERN' }] } })
    const fern = done.body.made[0].id
    expect([await parentOf('T-MOSS-RD-S'), await parentOf('T-MOSS-NE-L'), await parentOf('T-FERN-GR-52')]).toEqual(['T-MOSS', null, fern])
    expect([await values('T-MOSS-RD-S'), await values('T-FERN-GR-48')]).toEqual([{ Colore: 'Rosso', Taglia: 'S' }, { Colore: 'Verde', Taglia: '48' }])
    expect(await prisma.product.findUniqueOrThrow({ where: { id: fern } })).toMatchObject({ isParent: true, variationAxes: ['Colore', 'Taglia'], brand: 'Testa' })
    expect(await prisma.outboundSyncQueue.count()).toBe(0)

    const { sessions } = (await call('GET', '/done')).body
    expect(sessions[0]).toMatchObject({ open: true, words: 'New family T-FERN from 4 sizes · 2 sizes put under T-MOSS · T-MOSS-NE-L taken out of T-MOSS' })
    expect((await call('POST', `/done/${done.body.sessionId}/undo`)).body).toEqual({ undone: 7, stays: [] })
    expect([await parentOf('T-MOSS-RD-S'), await parentOf('T-MOSS-NE-L'), await parentOf('T-FERN-GR-52')]).toEqual([null, 'T-MOSS', null])
    expect(await values('T-MOSS-NE-L')).toEqual({ Colore: 'Nero', Taglia: 'L' })
    expect((await prisma.product.findUniqueOrThrow({ where: { id: fern } })).deletedAt).not.toBeNull()
    expect((await call('POST', `/done/${done.body.sessionId}/undo`)).status).toBe(409)
  })
  it('🔴 one "no" stops all of it: nothing has changed, and every reason is there', async () => {
    await prisma.productListingAlias.create({ data: { productId: 'T-KIT', status: 'ACTIVE', label: 'Second', channel: 'EBAY', marketplace: 'IT', channelConnectionId: 'account' } as never })
    const { status, body } = await call('POST', '/do', { moves: [into('T-MOSS-RD-M', 'T-MOSS', 'Rosso', 'M'), into('T-KIT', 'T-MOSS', 'Rosso', 'XL'), into('T-MOSS-RD-S', 'T-MOSS', 'Nero', 'S'), into('T-FERN-GR-48', 'T-MOSS', 'Verde', '48', 'T-MOSS')] })
    expect(status).toBe(409)
    expect(body.problems.map((p: { productId: string; words: string }) => [p.productId, p.words])).toEqual([
      ['T-KIT', expect.stringContaining('listed two times')], ['T-MOSS-RD-S', expect.stringContaining('Nero, S is in this family already (T-MOSS-NE-S)')], ['T-FERN-GR-48', expect.stringContaining('moved by somebody else')]])
    expect([await parentOf('T-MOSS-RD-M'), await prisma.catalogOrganizeSession.count()]).toEqual([null, 0])
  })
  it('🔴 never a family under a family, and a SKU that exists is refused', async () => {
    await make('T-OTHER', 'Other', { isParent: true })
    expect((await call('POST', '/do', { moves: [into('T-OTHER', 'T-MOSS', 'Rosso', 'S')] })).body.error).toContain('is a parent')
    expect((await call('POST', '/do', { moves: [into('T-KIT', 'new:x', '', 'S')], makes: [{ key: 'x', sku: 'T-MOSS', name: 'X' }] })).body.error).toContain('exists already')
  })
  it('🔴 a size whose main product lies under Deleted stands without a family: it can be moved, and Undo takes it out again', async () => {
    await prisma.product.update({ where: { id: 'T-MOSS' }, data: { deletedAt: new Date() } })
    await make('T-OTHER', 'Other', { isParent: true, variationAxes: ['Colore', 'Taglia'] })
    expect((await page()).loose.flatMap((l) => l.sizes.map((z) => z.id))).toContain('T-MOSS-NE-S')
    const done = await call('POST', '/do', { moves: [into('T-MOSS-NE-S', 'T-OTHER', 'Nero', 'S'), into('T-MOSS-NE-M', 'new:x', 'Nero', 'M')], makes: [{ key: 'x', sku: 'T-NEW', name: 'New' }] })
    expect(done).toMatchObject({ status: 200, body: { done: 2 } })
    expect([await parentOf('T-MOSS-NE-S'), await parentOf('T-MOSS-NE-M')]).toEqual(['T-OTHER', done.body.made[0].id])
    expect((await call('POST', `/done/${done.body.sessionId}/undo`)).body).toEqual({ undone: 2, stays: [] })
    expect([await parentOf('T-MOSS-NE-S'), await parentOf('T-MOSS-NE-M')]).toEqual([null, null])
  })
  it('one change alone goes back; what a person moved again stays', async () => {
    await make('T-OTHER', 'Other', { isParent: true })
    const { sessionId } = (await call('POST', '/do', { moves: [into('T-MOSS-RD-S', 'T-MOSS', 'Rosso', 'S'), into('T-MOSS-RD-M', 'T-MOSS', 'Rosso', 'M')] })).body
    const changes = (await call('GET', '/done')).body.sessions[0].changes as Array<{ id: string; sku: string }>
    expect((await call('POST', `/done/${sessionId}/undo`, { changeId: changes.find((c) => c.sku === 'T-MOSS-RD-S')!.id })).body.undone).toBe(1)
    await call('POST', '/do', { moves: [into('T-MOSS-RD-M', 'T-OTHER', 'Rosso', 'M', 'T-MOSS')] })
    const rest = await call('POST', `/done/${sessionId}/undo`)
    expect([rest.status, rest.body.problems[0].words]).toEqual([409, expect.stringContaining('It stays there')])
    expect([await parentOf('T-MOSS-RD-S'), await parentOf('T-MOSS-RD-M')]).toEqual([null, 'T-OTHER'])
  })
})
