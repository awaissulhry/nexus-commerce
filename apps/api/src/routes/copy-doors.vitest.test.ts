/** The doors of "Copy to other markets" and of a preset in the studio: which right each asks for, and what is let in. The services are stand-ins. */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const copy = vi.hoisted(() => ({ copyDo: vi.fn(async (..._a: unknown[]) => ({ saved: 1, undo: ['l'], problems: [] })), copyPlan: vi.fn(async (..._a: unknown[]) => ({})), copyUndo: vi.fn(async (..._a: unknown[]) => ({ back: 1, kept: 0 })), copyManyStart: vi.fn(async (..._a: unknown[]) => ({})), copyManyPlan: vi.fn(async (..._a: unknown[]) => ({})) }))
const preset = vi.hoisted(() => ({ presetPlan: vi.fn(async (..._a: unknown[]) => ({})), presetDo: vi.fn(async (..._a: unknown[]) => ({ saved: 1, undo: 'l' })), presetUndo: vi.fn(async (..._a: unknown[]) => ({ back: 1, kept: 0 })) }))
const kept = vi.hoisted(() => ({ savePresetPlan: vi.fn(async (..._a: unknown[]) => ({})), savePreset: vi.fn(async (..._a: unknown[]) => ({ id: 'n', undo: 'l' })), savePresetUndo: vi.fn(async (..._a: unknown[]) => ({ back: 'gone' })), presetsNamed: vi.fn(async (..._a: unknown[]) => []) }))
const ai = vi.hoisted(() => ({ aiFactsLook: vi.fn(async (..._a: unknown[]) => ({})), aiFactsAsk: vi.fn(async (..._a: unknown[]) => ({})), aiKindSave: vi.fn(async (..._a: unknown[]) => ({ undo: 'l' })), aiFactsSave: vi.fn(async (..._a: unknown[]) => ({ saved: 1, undo: 'l' })), aiFactsUndo: vi.fn(async (..._a: unknown[]) => ({ back: 1, kept: 0 })) }))
const rights = vi.hoisted(() => ({ asked: [] as string[], refuse: false }))
vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../services/products-tabs/copy-markets.js', async (original) => ({ ...(await original<object>()), copyDo: copy.copyDo, copyPlan: copy.copyPlan, copyUndo: copy.copyUndo }))
vi.mock('../services/products-tabs/copy-many.js', () => ({ copyManyStart: copy.copyManyStart, copyManyPlan: copy.copyManyPlan }))
vi.mock('../services/products-tabs/ai-facts.js', () => ai)
vi.mock('../services/products-tabs/copy-preset.js', () => preset)
vi.mock('../services/products-tabs/save-preset.js', () => kept)
vi.mock('../lib/auth/request-permission.js', async (original) => ({ ...(await original<object>()), assertRequestPermission: async (_r: unknown, right: string) => { rights.asked.push(right); if (rights.refuse) throw Object.assign(new Error('no'), { statusCode: 403 }) } }))
import { COMMAND_SCOPE_ROUTES } from '../lib/command-idempotency.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import productsTabsRoutes from './products-tabs.routes.js'
import wizardTemplateRoutes from './wizard-templates.routes.js'

const app = Fastify()
beforeAll(async () => { await app.register(productsTabsRoutes, { prefix: '/api' }); await app.register(wizardTemplateRoutes, { prefix: '/api' }) })
afterAll(() => app.close())
beforeEach(() => { rights.asked.length = 0; rights.refuse = false; for (const f of [...Object.values(copy), ...Object.values(preset), ...Object.values(kept), ...Object.values(ai)]) f.mockClear() })
const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api${url}`, payload })

it('🔴 looking asks the right to see products, copying the one to change them, the AI its own, a preset the one of listings', () => {
  const right = (path: string) => permissionForRoute('POST', `/api${path}`)
  expect(['/products-tabs/copy/many/plan', '/products-tabs/copy/p1/plan', '/products-tabs/copy/p1/do', '/products-tabs/copy/undo', '/products-tabs/copy/p1/words'].map(right)).toEqual(['products.view', 'products.view', 'products.edit', 'products.edit', 'ai.run'])
  expect(['/wizard-templates/t/listing/plan', '/wizard-templates/t/listing/do', '/wizard-templates/listing/undo'].map(right)).toEqual(Array(3).fill('listings.publish'))
  expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['/api/products-tabs/copy/:id/do', '/api/products-tabs/copy/undo', '/api/wizard-templates/:id/listing/do', '/api/wizard-templates/listing/undo']))
})
it('🔴 a preset writes into a listing: without the right to change products nothing is written', async () => {
  rights.refuse = true
  expect([(await post('/wizard-templates/t/listing/do', { productId: 'p' })).statusCode, (await post('/wizard-templates/listing/undo', { undo: 'l' })).statusCode, rights.asked]).toEqual([403, 403, ['products.edit', 'products.edit']])
  expect([preset.presetDo, preset.presetUndo].some((f) => f.mock.calls.length)).toBe(false)
  rights.refuse = false
  await post('/wizard-templates/t/listing/do', { productId: ' p ', channel: 'amazon', market: 'de', accountId: 'a', token: 'x' })
  expect(preset.presetDo.mock.calls[0].slice(0, 3)).toEqual(['t', { productId: 'p', channel: 'AMAZON', market: 'DE', accountId: 'a' }, 'x'])
})
it('🔴 saving a listing as a preset asks the right that saves a preset anywhere, once for one press, and lets in only what it knows', async () => {
  const doors = ['/wizard-templates/from-listing/plan', '/wizard-templates/from-listing/do', '/wizard-templates/from-listing/undo']
  expect([...doors, '/wizard-templates'].map((path) => permissionForRoute('POST', `/api${path}`))).toEqual(Array(4).fill('listings.publish'))
  expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(doors.slice(1).map((d) => `/api${d}`)))
  await post(doors[1], { productId: 'p', channel: 'amazon', market: 'de', accountId: 'a', token: 't', name: ' Boots ', places: ['amazon:de', 'AMAZON:DE', 7], replace: { id: 'x', updatedAt: 'u', defaults: { pricing: 1 } }, defaults: { pricing: { basePrice: 9 } } })
  await post(doors[1], { name: 'Boots', replace: 'yes' })
  expect(kept.savePreset.mock.calls.map((c) => c.slice(0, 2))).toEqual([
    [{ productId: 'p', channel: 'AMAZON', market: 'DE', accountId: 'a' }, { name: 'Boots', token: 't', places: ['AMAZON:DE'], replace: { id: 'x', updatedAt: 'u' } }],
    [{ productId: '', channel: '', market: '', accountId: '' }, { name: 'Boots', token: '', places: [], replace: null }],
  ])
  expect([(await post(doors[0], { productId: 'p' })).statusCode, (await post(doors[2], { undo: 'l' })).json(), kept.savePresetUndo.mock.calls[0][0], rights.asked]).toEqual([200, { back: 'gone' }, 'l', []])
})
it('🔴 the word "many" is a door and no product; the name of a press is only a name', async () => {
  await post('/products-tabs/copy/many/plan', { ids: ['a', 'a', 'b', 3] })
  expect([copy.copyManyStart.mock.calls[0][0], copy.copyPlan.mock.calls.length]).toEqual([['a', 'b'], 0])
  await post('/products-tabs/copy/p1/plan', { many: true, from: 'EBAY:IT', to: ['x'], texts: true })
  await post('/products-tabs/copy/p1/plan', { from: 'EBAY:IT', to: ['x'] })
  expect([copy.copyManyPlan.mock.calls.length, copy.copyPlan.mock.calls.length, (copy.copyManyPlan.mock.calls[0][1] as { onlyEmpty: boolean }).onlyEmpty]).toEqual([1, 1, true])
  for (const run of ['00000000-0000-4000-8000-000000000001', "x' OR 1", 7]) await post('/products-tabs/copy/p1/do', { writes: [{ spot: 's', fact: 'f', productIds: ['p'], value: 'v', was: '' }], run })
  expect(copy.copyDo.mock.calls.map((c) => c[3])).toEqual(['00000000-0000-4000-8000-000000000001', undefined, undefined])
  expect((await post('/products-tabs/copy/undo', { undo: ['l', 'l'] })).json()).toEqual({ ok: true, back: 1, kept: 0 })
  expect(copy.copyUndo.mock.calls[0][0]).toEqual(['l'])
})
it('🔴 "AI fills the facts": looking is free, asking needs the right to run the AI, saving the one to change products; each once for one press', async () => {
  const doors = ['/products-tabs/ai-facts/p1/ask', '/products-tabs/ai-facts/p1/kind', '/products-tabs/ai-facts/p1/save', '/products-tabs/ai-facts/undo']
  expect([permissionForRoute('GET', '/api/products-tabs/ai-facts/p1'), ...doors.map((d) => permissionForRoute('POST', `/api${d}`))]).toEqual(['products.view', 'ai.run', 'products.edit', 'products.edit', 'products.edit'])
  expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(doors.map((d) => `/api${d.replace('/p1/', '/:id/')}`)))
  await app.inject({ url: '/api/products-tabs/ai-facts/p1?place=ebay:it@Acc1' })
  await post(doors[0], { place: 'amazon:de', which: 'EVERYTHING', filled: 'yes' })
  await post(doors[2], { place: 'EBAY:IT', writes: [{ fact: ' material ', value: ' Pelle ', was: ' x', productIds: ['other'] }, null] })
  expect([ai.aiFactsLook.mock.calls[0], ai.aiFactsAsk.mock.calls[0]]).toEqual([['p1', 'EBAY:IT@Acc1'], ['p1', 'AMAZON:DE', { which: 'MUST', filled: false }]])
  expect(ai.aiFactsSave.mock.calls[0].slice(0, 3)).toEqual(['p1', 'EBAY:IT', [{ fact: 'material', value: 'Pelle', was: ' x' }, { fact: '', value: '', was: '' }]])
})
