/**
 * "AI fill" writes only the texts that are empty.
 *
 * 🔴 WHAT THIS GUARDS. One missing text was enough: title, text, bullets and keywords were all written new, over the words of a
 * person, with no look before and no undo.
 *
 * PGlite behind the real route and the real content writer; the model is a mock. Every SKU and text is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, asked: [] as string[][], during: null as null | (() => Promise<unknown>) }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
vi.mock('../services/pim/readiness-index.service.js', async () => (await import('../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn(), { reconcileFamilyReadiness: vi.fn() }))
vi.mock('../services/ai/usage-logger.service.js', () => ({ logUsage: vi.fn() }))
vi.mock('../services/ai/listing-content.service.js', () => ({ ListingContentService: class {
  isConfigured() { return true }
  async generate({ fields }: { fields: string[] }) {
    state.asked.push([...fields])
    await state.during?.()
    const all: Record<string, unknown> = { title: { content: 'Machine title' }, description: { content: 'Machine text' }, bullets: { content: ['Machine bullet'] }, keywords: { content: 'machine, words' } }
    return { ...Object.fromEntries(fields.map((f) => [f, all[f]])), usage: [], metadata: { model: 'mock', provider: 'mock', elapsedMs: 1 } }
  }
} }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const FIELDS = ['title', 'description', 'bullets', 'keywords']
let app: FastifyInstance
const fill = async (productIds: string[], more: Record<string, unknown> = {}) => {
  const res = await app.inject({ method: 'POST', url: '/api/products/ai/bulk-generate', payload: { productIds, fields: FIELDS, marketplace: 'IT', ...more } })
  expect(res.statusCode, res.body).toBe(200)
  return res.json().results[0]
}
const product = (sku: string, data: Record<string, unknown> = {}) => scoped(async () => (await prisma.product.create({ data: { sku, name: `Our ${sku}`, basePrice: 10, ...data } as never })).id)
const texts = (id: string) => scoped(() => prisma.product.findUniqueOrThrow({ where: { id }, select: { name: true, description: true, bulletPoints: true, keywords: true } }))

beforeAll(async () => {
  await scoped(async () => {
    for (const [code, language] of [['IT', 'it'], ['DE', 'de']]) await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: code, currency: 'EUR', region: 'EU', language, languages: [language] } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register((await import('./products-ai.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(() => { state.asked = []; state.during = null })

it("🔴 fills the empty texts, keeps a person's title and short text, and asks the model only for what is empty", async () => {
  const id = await product('AI-1', { description: 'Short.' })
  expect(await fill([id])).toMatchObject({ ok: true, written: ['bullets', 'keywords'], kept: ['title', 'description'] })
  expect(state.asked).toEqual([['bullets', 'keywords']])
  expect(await texts(id)).toEqual({ name: 'Our AI-1', description: 'Short.', bulletPoints: ['Machine bullet'], keywords: ['machine', 'words'] })
})

it('🔴 a text that a person types while the model works stays', async () => {
  const id = await product('AI-2')
  state.during = () => scoped(() => prisma.product.update({ where: { id }, data: { description: 'Typed meanwhile' } }))
  expect(await fill([id])).toMatchObject({ written: ['bullets', 'keywords'], kept: ['title', 'description'] })
  expect((await texts(id)).description).toBe('Typed meanwhile')
})

it('nothing empty: the model is not asked and nothing is written', async () => {
  const id = await product('AI-3', { description: 'Ours', bulletPoints: ['ours'], keywords: ['ours'] })
  expect(await fill([id])).toMatchObject({ ok: true, written: [], kept: FIELDS })
  expect(state.asked).toEqual([])
})

it('a size that shows the text of its main product has a text; a placeholder name has none', async () => {
  const main = await product('AI-MAIN', { isParent: true, description: 'Family text', bulletPoints: ['family'] })
  const size = await product('AI-MAIN-S', { parentId: main, name: 'AI-MAIN-S' })
  expect(await fill([size])).toMatchObject({ written: ['title', 'keywords'], kept: ['description', 'bullets'] })
  expect(await texts(size)).toMatchObject({ name: 'Machine title', description: null })
})

it('another language is judged by itself: the German texts are written, the Italian ones stay', async () => {
  const id = await product('AI-DE', { description: 'Testo' })
  expect(await fill([id], { marketplace: 'DE' })).toMatchObject({ written: FIELDS })
  expect(await texts(id)).toMatchObject({ name: 'Our AI-DE', description: 'Testo' })
  expect(await fill([id], { marketplace: 'DE' })).toMatchObject({ written: [], kept: FIELDS })
})

it('control — writing over needs the word `replace`', async () => {
  const id = await product('AI-R', { description: 'Ours' })
  expect(await fill([id], { fields: ['description'], replace: true })).toMatchObject({ written: ['description'] })
  expect((await texts(id)).description).toBe('Machine text')
})
