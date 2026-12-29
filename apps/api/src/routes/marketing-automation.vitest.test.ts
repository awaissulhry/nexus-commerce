/**
 * The text rules (`/api/marketing-automation`, domain `marketing_content`) write over product texts.
 *
 * 🔴 WHAT THIS GUARDS. One press on "Run now" wrote new titles, texts and bullets over up to 50 products: no look, no question, no way
 * back. And they run only when a person presses: no job, no event and no Claude tool may start them, so a rule that is switched on
 * changes nothing by itself.
 *
 * PGlite behind the real routes and the real content writer; the model is a mock. Every SKU and text is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, asked: [] as Array<{ sku: string; fields: string[]; marketplace: string }>, during: null as null | ((sku: string) => Promise<unknown>), fail: '' }))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../test-support/formula-database.js'); state.db = await formulaDatabase(); return { default: state.db.client, prisma: state.db.client } })
vi.mock('../services/outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
vi.mock('../services/pim/readiness-index.service.js', async () => (await import('../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn(), { reconcileFamilyReadiness: vi.fn() }))
vi.mock('../services/ai/usage-logger.service.js', () => ({ logUsage: vi.fn() }))
vi.mock('../services/content/content-ai.js', () => ({ contentAiProblem: async () => null }))
vi.mock('../services/ai/listing-content.service.js', () => ({ ListingContentService: class {
  async generate({ product, fields, marketplace }: { product: { sku: string }; fields: string[]; marketplace: string }) {
    state.asked.push({ sku: product.sku, fields: [...fields], marketplace }); await state.during?.(product.sku)
    if (state.fail === product.sku) throw new Error('The model did not answer.')
    const all: Record<string, unknown> = { title: { content: 'Machine title' }, description: { content: 'Machine text' }, bullets: { content: ['Machine bullet'] }, keywords: { content: 'machine, words' } }
    return { ...Object.fromEntries(fields.map(f => [f, all[f]])), usage: [], metadata: { model: 'mock', provider: 'mock', elapsedMs: 1 } }
  }
} }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { RULE_DOMAINS } from '../services/automation/automation-stop.service.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let app: FastifyInstance
const call = async (url: string, payload: Record<string, unknown> = {}) => { const r = await app.inject({ method: 'POST', url: `/api/marketing-automation${url}`, payload }); return { status: r.statusCode, body: r.json() } }
const product = (sku: string, data: Record<string, unknown> = {}) => scoped(async () => (await prisma.product.create({ data: { sku, name: `Our ${sku}`, basePrice: 10, brand: 'Madeup', ...data } as never })).id)
const texts = (id: string) => scoped(() => prisma.product.findUniqueOrThrow({ where: { id }, select: { name: true, description: true, bulletPoints: true } }))
const rule = (type: string, config: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => scoped(async () => (await prisma.automationRule.create({ data: { domain: 'marketing_content', name: type, trigger: 'manual', conditions: [{ type: 'config', data: { brand: 'Madeup' } }], actions: [{ type, config }], enabled: true, dryRun: false, ...more } as never })).id)
const look = async (id: string, overwrite = false) => (await call(`/rules/${id}/look`, { overwrite })).body

beforeAll(async () => {
  await scoped(async () => { for (const [code, language] of [['IT', 'it'], ['DE', 'de']]) await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: code, currency: 'EUR', region: 'EU', language, languages: [language] } as never }) })
  app = Fastify(); app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) }); await app.register((await import('./marketing-automation.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(async () => { state.asked = []; state.during = null; state.fail = ''; await scoped(async () => { await prisma.automationRule.deleteMany({}); await prisma.productTranslation.deleteMany({}); await prisma.product.deleteMany({}) }) })

it('🔴 the look says how many texts in how many products, with what stands there; nothing is written and the AI is not asked', async () => {
  const id = await product('TR-1', { description: 'Ours' }); await product('TR-OTHER', { brand: 'Another' })
  const seen = await look(await rule('generate_content'))
  expect(seen).toMatchObject({ texts: 1, more: false, testMode: false, mayOverwrite: true, products: [{ id, sku: 'TR-1', texts: [{ field: 'bullets', old: null }] }] })
  expect(state.asked).toEqual([]); expect(await texts(id)).toEqual({ name: 'Our TR-1', description: 'Ours', bulletPoints: [] })
})
it('🔴 the server refuses a real run without the yes, with an old yes, and in test mode', async () => {
  const id = await product('TR-2'), r = await rule('generate_content')
  expect(await call(`/rules/${r}/run`)).toMatchObject({ status: 409, body: { error: expect.stringContaining('Look at what changes first') } })
  const seen = await look(r); await scoped(() => prisma.product.update({ where: { id }, data: { description: 'Typed since' } }))
  expect(await call(`/rules/${r}/run`, { look: seen.look })).toMatchObject({ status: 409, body: { error: expect.stringContaining('changed since you looked') } })
  const fresh = await look(r); expect(await call(`/rules/${r}/run`, { look: fresh.look, overwrite: true })).toMatchObject({ status: 409 }) // the yes was to the empty ones only
  const test = await rule('generate_content', {}, { dryRun: true }); expect(await call(`/rules/${test}/run`, { look: (await look(test)).look })).toMatchObject({ status: 409, body: { error: expect.stringContaining('test mode') } })
  expect(state.asked).toEqual([]); expect(await texts(id)).toEqual({ name: 'Our TR-2', description: 'Typed since', bulletPoints: [] })
})
it('🔴 a run fills only the empty texts, and one press puts everything back', async () => {
  const id = await product('TR-3', { description: 'Ours' }), r = await rule('generate_content'), run = await call(`/rules/${r}/run`, { look: (await look(r)).look })
  expect(run).toMatchObject({ status: 201, body: { texts: 1, products: 1, failed: 0 } }); expect(state.asked).toEqual([{ sku: 'TR-3', fields: ['bullets'], marketplace: 'IT' }])
  expect(await texts(id)).toEqual({ name: 'Our TR-3', description: 'Ours', bulletPoints: ['Machine bullet'] })
  expect(await call(`/executions/${run.body.executionId}/undo`)).toMatchObject({ status: 200, body: { back: 1, kept: [] } }); expect(await texts(id)).toEqual({ name: 'Our TR-3', description: 'Ours', bulletPoints: [] })
  expect((await call(`/executions/${run.body.executionId}/undo`)).status).toBe(409)
})
it('🔴 with the tick it writes over texts that exist; the undo brings the old words back, but not over what a person wrote since', async () => {
  const id = await product('TR-4', { description: 'Ours', bulletPoints: ['ours'] }), r = await rule('generate_content'), seen = await look(r, true)
  expect(seen).toMatchObject({ texts: 3, overwrite: true, products: [{ texts: [{ field: 'title', old: 'Our TR-4' }, { field: 'bullets', old: 'ours' }, { field: 'description', old: 'Ours' }] }] })
  const run = await call(`/rules/${r}/run`, { look: seen.look, overwrite: true }); expect(await texts(id)).toEqual({ name: 'Machine title', description: 'Machine text', bulletPoints: ['Machine bullet'] })
  await scoped(() => prisma.product.update({ where: { id }, data: { name: 'A person since' } }))
  expect((await call(`/executions/${run.body.executionId}/undo`)).body).toEqual({ back: 2, kept: [{ sku: 'TR-4', field: 'title' }] }); expect(await texts(id)).toEqual({ name: 'A person since', description: 'Ours', bulletPoints: ['ours'] })
})
it('"Fill missing" never writes over a text, also when it is asked to', async () => {
  await product('TR-5', { description: 'Ours', bulletPoints: [] }); const r = await rule('fill_missing_content', { fields: ['bullets', 'description'] })
  expect(await look(r, true)).toMatchObject({ mayOverwrite: false, overwrite: false, texts: 1 })
})
it('a translation is written in its language only, and its undo leaves the language as it was', async () => {
  const id = await product('TR-6', { description: 'Testo' }), r = await rule('ai_translate', { targetLocale: 'DE' }), run = await call(`/rules/${r}/run`, { look: (await look(r)).look }), german = () => scoped(() => prisma.productTranslation.findFirst({ where: { productId: id, language: 'de' }, select: { name: true, description: true, bulletPoints: true } }))
  expect(run.body).toMatchObject({ texts: 3 }); expect(await german()).toEqual({ name: 'Machine title', description: 'Machine text', bulletPoints: ['Machine bullet'] }); expect(await texts(id)).toMatchObject({ name: 'Our TR-6', description: 'Testo' })
  await call(`/executions/${run.body.executionId}/undo`); const back = await german(); expect([back?.name || null, back?.description || null, back?.bulletPoints ?? []]).toEqual([null, null, []])
})
it('a text that a person types while the AI works stays; one product that fails is said, the others are written', async () => {
  const typed = await product('TR-7'), bad = await product('TR-8'), r = await rule('generate_content'); state.fail = 'TR-8'
  state.during = async sku => { if (sku === 'TR-7') await scoped(() => prisma.product.update({ where: { id: typed }, data: { description: 'Typed meanwhile' } })) }
  const run = await call(`/rules/${r}/run`, { look: (await look(r)).look }); expect(run.body).toMatchObject({ failed: 1 })
  expect(await texts(typed)).toMatchObject({ description: 'Typed meanwhile', bulletPoints: ['Machine bullet'] }); expect(await texts(bad)).toMatchObject({ description: null })
  expect(await scoped(() => prisma.automationRuleExecution.findUniqueOrThrow({ where: { id: run.body.executionId } }))).toMatchObject({ status: 'PARTIAL', errorMessage: expect.stringContaining('1 of 2 products failed') })
})

const SRC = join(import.meta.dirname, '..')
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [join(dir, e.name)] : [])
it('🔴 nothing starts these rules: only their route and their service know the domain, and only the route calls the run', () => {
  const all = files(SRC).map(file => [relative(SRC, file), readFileSync(file, 'utf8')] as const)
  expect(all.filter(([, text]) => text.includes('marketing_content')).map(([file]) => file).sort()).toEqual(['routes/marketing-automation.routes.ts', 'services/content/text-rules.service.ts'])
  expect(all.filter(([, text]) => text.includes('runTextRule')).map(([file]) => file).sort()).toEqual(['routes/marketing-automation.routes.ts', 'services/content/text-rules.service.ts'])
  expect(RULE_DOMAINS as readonly string[]).not.toContain('marketing_content')
})
