/**
 * Messages › Automatic and Templates — every route on real SQL (PGlite, production schema and policies): what the page
 * reads, the texts per product, preview, test run, one line of the log, the saved answers. No model and no channel is
 * asked: any `fetch` fails the test. Invented data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import type { AutomationView, PreviewView, SendAsk, TemplateView, TestRunView, TextsView, TextWindowView } from '@nexus/shared/messages'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const model = vi.hoisted(() => ({ answer: null as null | ((prompt: string) => string), prompts: [] as string[] }))
vi.mock('../ai-state.js', async (original) => ({ ...(await original<object>()), readyAi: async () => (model.answer ? { provider: { name: 'anthropic', generate: async ({ prompt }: { prompt: string }) => { model.prompts.push(prompt); return { text: model.answer!(prompt), usage: { inputTokens: 1, outputTokens: 1, costUSD: 0 } } } } } : { problem: 'The AI for messages is switched off on this server.' }), aiProblem: async () => (model.answer ? null : 'The AI for messages is switched off on this server.') }))
vi.mock('../../ai/budget.service.js', () => ({ checkBudget: async () => ({ allowed: true }), estimateCallCostUSD: () => 0 }))
vi.mock('../../ai/usage-logger.service.js', () => ({ logUsage: vi.fn() }))
vi.mock('../../ai/model-resolver.service.js', () => ({ resolveModelForFeature: async () => 'test-model', getProviderForFeature: async () => null }))

import automation from '../../../routes/message-automation.routes.js'
import templates from '../../../routes/message-templates.routes.js'
import { planAutomatic } from './planner.js'
import { runDue } from './runner.js'
import { changedTexts, gapsOf } from './text-store.js'
import { hashOf } from './rule-text.js'

/** The person on the page: an owner, or somebody who may only manage messages. */
const who = { isOwner: true }
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const NOW = new Date('2026-04-10T10:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000)
let app: FastifyInstance
const call = async <T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url: `/api/messages${url}`, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: res.statusCode, body: JSON.parse(res.body) as T & { error?: string; code?: string } }
}
const page = async (query = '') => (await call<AutomationView>('GET', `/automation${query}`)).body
const size = async () => (await page()).rules.find((r) => r.kind === 'SIZE_CHECK')!
const table = async (id: string) => (await call<TextsView>('GET', `/automation/rules/${id}/texts`)).body
const rowOf = (view: TextsView, targetId: string) => view.rows.find((r) => r.targetId === targetId)!
let n = 0
async function order(over: Record<string, unknown> = {}) {
  const id = `p-${++n}`
  await inside(() => db().order.create({ data: {
    id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Ada Prova', customerEmail: `${id}@example.test`, paidAt: at(-1), purchaseDate: at(-1), createdAt: at(-1), shipByDate: at(26),
    shippingAddress: { AddressLine1: 'Via Prova 1', City: 'Provaville', PostalCode: '00100', CountryCode: 'IT', Phone: '1' }, items: { create: [{ id: `${id}-0`, sku: 'P-JKT-M', productId: 'p-m', quantity: 1, price: '20.00' }] }, ...over,
  } as never }))
  return id
}

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  database = await formulaDatabase()
  await inside(async () => {
    const product = (id: string, over: Record<string, unknown>) => db().product.create({ data: { id, sku: id.toUpperCase(), name: 'Giacca Prova', basePrice: '20.00', ...over } as never })
    await product('p-line', { isParent: true, productType: 'OUTERWEAR' })
    await product('p-m', { parentId: 'p-line', productType: 'OUTERWEAR', variantAttributes: { Size: 'M', Color: 'Nero' } })
    await product('p-gloves', { isParent: true, productType: 'GLOVES', name: 'Guanti Prova' })
    await product('p-gloves-l', { parentId: 'p-gloves', productType: 'GLOVES', variantAttributes: { Size: 'L' } })
    await product('p-gloves-xl', { parentId: 'p-gloves', productType: 'GLOVES', variantAttributes: { Size: 'XL' } })
    await product('p-mug', { productType: 'MUG', name: 'Tazza Prova' })
    await db().bodySizeTable.create({ data: { level: 'TYPE', targetId: 'OUTERWEAR', measures: { measures: ['chest'], sizes: [{ name: 'M', chest: [97, 102] }] } } as never })
  })
  app = Fastify()
  // As the workspace hook leaves a request: the person, what they may do in this business, and the business.
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'test-user' }, __rbacResolved: { isOwner: who.isOwner, permissions: new Set(['messages.view', 'messages.send', 'messages.manage']) } }); withWorkspace(business, done) })
  await app.register(automation, { prefix: '/api' })
  await app.register(templates, { prefix: '/api' })
}, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); await app?.close(); await database?.close() })
beforeEach(async () => {
  who.isOwner = true
  model.answer = null
  model.prompts = []
  vi.unstubAllEnvs()
  await inside(async () => { await db().messageRuleRun.deleteMany({}); await db().buyerThread.deleteMany({}); await db().order.deleteMany({}); await db().messageRule.deleteMany({}); await db().messageSettings.deleteMany({}); await db().messageTemplate.deleteMany({}) })
})

describe('the page', () => {
  it('an untouched business: all off, four messages from Nexus, the reasons beside what is shut', async () => {
    const view = await page()
    expect(view.state).toMatchObject({ mode: 'OFF', pausedAt: null, sendingOn: false, engineHeld: null, sendHeld: null, pausedWhy: null, asleep: null, today: { sent: 0, most: 10, refused: 0 }, shut: [], aiHeld: expect.any(String) })
    expect(view.rules.map((r) => [r.id, r.isOn, r.numbers.sent, r.version])).toEqual([['new:SIZE_CHECK', false, 0, 0], ['new:ADDRESS_CHECK', false, 0, 0], ['new:ORDER_RECEIVED', false, 0, 0], ['new:AFTER_DELIVERY', false, 0, 0]])
    expect(view.rules[0]).toMatchObject({ products: 0, covers: [], returns: { before: null, after: null }, numbers: { changed: 0 } })
    expect(view.rules[1]).toMatchObject({ products: 3, covers: ['All products'] })
    expect(view.choices!.types.map((t) => t.name).sort()).toEqual(['Gloves', 'Mug', 'Outerwear'])
    expect(view.runs).toEqual({ next: [], sent: [], notSent: [] })
  })
  it('switch on, pick the products, plan, draft, send and stop from the log', async () => {
    expect((await call('POST', '/automation/mode', { mode: 'DRAFT' })).body).toMatchObject({ state: { mode: 'DRAFT' } })
    const { body: { id } } = await call<{ id: string }>('PATCH', '/automation/rules/new:SIZE_CHECK', { isOn: true, scope: { types: ['OUTERWEAR'] } })
    const [a, b] = [await order(), await order({ paidAt: NOW })]
    const two = await order({ items: { create: [{ sku: 'P-GLV-L', productId: 'p-gloves-l', quantity: 1, price: '9.00' }, { sku: 'P-GLV-XL', productId: 'p-gloves-xl', quantity: 1, price: '9.00' }] } })
    await inside(async () => { await planAutomatic(NOW); await runDue(NOW) })
    const view = await page()
    expect(view.rules[0]).toMatchObject({ id, covers: ['Outerwear'], products: 1, missing: 0 })
    expect(view.counts).toEqual({ next: 3, drafts: 2, sent: 0, notSent: 0 })
    const of = (orderId: string) => view.runs.next.find((r) => r.orderId === orderId)!
    expect(of(a)).toMatchObject({ state: 'DRAFT', words: 'Waits for you', tone: 'info', product: 'Giacca Prova · M', buyer: 'Ada Prova', marketplace: 'IT' })
    expect(of(two)).toMatchObject({ product: 'Guanti Prova · L and XL' })
    expect(of(b)).toMatchObject({ state: 'PLANNED', words: 'Planned', at: at(0.25).toISOString() })
    // All switches are off here: the press is honest about it and nothing leaves.
    expect((await call('POST', `/automation/runs/${of(a).id}/send`)).body).toMatchObject({ status: 'DRY_RUN', threadId: of(a).threadId })
    expect((await page()).runs.next.find((r) => r.orderId === a)).toMatchObject({ words: 'Not sent: sending is off' })
    expect((await call('POST', `/automation/runs/${of(b).id}/send`)).status).toBe(404)
    expect((await call('POST', `/automation/runs/${of(b).id}/stop`)).body).toEqual({ ok: true })
    expect((await page()).runs.notSent).toMatchObject([{ orderId: b, words: 'Not sent', reason: 'You stopped it. It ships as ordered.' }])
    expect((await call('POST', `/automation/runs/${of(b).id}/stop`)).body.code).toBe('TOO_LATE')
    expect((await inside(() => db().order.findUniqueOrThrow({ where: { id: b } }))).shipSnoozedUntil).toBeNull()
  })
  it('stopping a draft takes it out of the chat and frees the parcel; too late for the question is said', async () => {
    await call('POST', '/automation/mode', { mode: 'DRAFT' })
    await call('PATCH', '/automation/rules/new:SIZE_CHECK', { isOn: true, scope: { all: true } })
    const [a, b] = [await order(), await order()]
    await inside(async () => { await planAutomatic(NOW); await runDue(NOW) })
    const runs = (await page()).runs.next
    expect((await call('POST', `/automation/runs/${runs.find((r) => r.orderId === a)!.id}/stop`)).status).toBe(200)
    expect(await inside(() => db().buyerMessage.count({ where: { orderId: a } }))).toBe(0)
    expect((await inside(() => db().order.findUniqueOrThrow({ where: { id: a } }))).shipSnoozeKind).toBeNull()
    vi.setSystemTime(at(25))
    expect((await call('POST', `/automation/runs/${runs.find((r) => r.orderId === b)!.id}/send`)).body).toMatchObject({ code: 'TOO_LATE', error: 'Too late for this question: the parcel ships as ordered.' })
    vi.setSystemTime(NOW)
  })
  it('"Sends by itself": the window shows what there is to read, and only an owner can say yes', async () => {
    await call('POST', '/automation/mode', { mode: 'DRAFT' })
    await call('PATCH', '/automation/rules/new:SIZE_CHECK', { isOn: true, scope: { types: ['OUTERWEAR'] } })
    await order()
    await inside(async () => { await planAutomatic(NOW); await runDue(NOW) })
    const { status, body: ask } = await call<SendAsk>('GET', '/automation/send-ask')
    expect(status).toBe(200)
    expect(ask).toMatchObject({ held: null, kinds: [{ name: 'Size check', held: null, drafts: [{ buyer: 'Ada Prova', product: 'Giacca Prova · M' }] }] })
    const yes = { mode: 'SEND', yes: true, most: 5, readAt: ask.readAt, kinds: ask.kinds.map(({ id, stamp }) => ({ id, stamp })) }
    who.isOwner = false
    expect((await call('POST', '/automation/mode', yes)).body).toMatchObject({ code: 'HELD', error: expect.stringContaining('Only an owner') })
    expect((await page()).state).toMatchObject({ mode: 'DRAFT', isOwner: false })
    who.isOwner = true
    expect((await call('POST', '/automation/mode', { mode: 'SEND', yes: true })).status).toBe(409)
    expect((await call('POST', '/automation/mode', yes)).body).toMatchObject({ state: { mode: 'SEND', isOwner: true, today: { sent: 0, most: 5, refused: 0 }, shut: ['Amazon', 'eBay', 'Shopify'] }, rules: [{ alone: { yes: true } }, {}, {}, {}] })
  })
})

describe('texts per product', () => {
  it('one row per line that has sizes, with the state of each language; own words at each level', async () => {
    const first = await table('new:SIZE_CHECK')
    expect(first.rows.map((r) => [r.name, r.states.it, r.sub])).toEqual([['General text', 'OWN', 'Products without own text'], ['Giacca Prova', 'GENERAL', 'P-LINE · Outerwear'], ['Guanti Prova', 'GENERAL', 'P-GLOVES · Gloves']])
    expect((await table('new:ORDER_RECEIVED')).rows).toHaveLength(4)
    const { body: { ruleId } } = await call<{ ruleId: string }>('PUT', '/automation/rules/new:SIZE_CHECK/texts', { level: 'TYPE', targetId: 'OUTERWEAR', texts: { it: { text: 'La {size} va bene?' } } })
    expect(ruleId.startsWith('new:')).toBe(false)
    await call('PUT', `/automation/rules/${ruleId}/texts`, { level: 'LINE', targetId: 'p-line', texts: { de: { text: 'Passt {size}?' } } })
    const view = await table(ruleId)
    expect(rowOf(view, 'p-line').states).toEqual({ it: 'TYPE', de: 'OWN', fr: 'GENERAL', es: 'GENERAL', en: 'GENERAL' })
    expect(rowOf(view, 'p-gloves').states.it).toBe('GENERAL')
    expect(await size()).toMatchObject({ isOn: false, id: ruleId })
  })
  it('the window has every level, saves one language, and refuses a version that is old', async () => {
    const id = (await call<{ id: string }>('PATCH', '/automation/rules/new:SIZE_CHECK', {})).body.id
    const win = (await call<TextWindowView>('GET', `/automation/rules/${id}/texts?level=LINE&targetId=p-line`)).body
    expect(win.levels.map((l) => [l.level, l.name, Object.keys(l.texts).length])).toEqual([['LINE', 'This product', 0], ['TYPE', 'All outerwear', 0], ['ALL', 'General text', 5]])
    const save = (texts: unknown, version = win.levels[0].version) => call('PUT', `/automation/rules/${id}/texts`, { level: 'LINE', targetId: 'p-line', texts, version })
    expect((await save({ it: { text: 'Taglia {size}?' } })).status).toBe(200)
    expect((await save({ it: { text: 'Un altro testo {size}' } })).body.code).toBe('VERSION')
    expect((await call('PUT', `/automation/rules/${id}/texts`, { level: 'LINE', targetId: 'p-line', texts: { it: { text: 'Prezzo {price}?' } } })).body).toMatchObject({ code: 'CHECK', error: expect.stringContaining('{price}') })
    // Taking the last own word away takes the row away: the line uses the general text again.
    const now = (await call<TextWindowView>('GET', `/automation/rules/${id}/texts?level=LINE&targetId=p-line`)).body
    await save({ it: null }, now.levels[0].version)
    expect(rowOf(await table(id), 'p-line').states.it).toBe('GENERAL')
    expect((await call('PUT', `/automation/rules/${id}/texts`, { level: 'ALL', texts: { it: null, de: null, fr: null, es: null, en: null } })).body.code).toBe('CHECK')
  })
  it('Old and Missing: a translation knows the words it came from', () => {
    const start = changedTexts({}, { it: { text: 'Ciao' }, de: { text: 'Hallo', by: 'AI', fromLanguage: 'it' } }, NOW)
    expect(start.de).toMatchObject({ by: 'AI', from: hashOf('Ciao') })
    const later = changedTexts(start, { it: { text: 'Ciao a tutti' } }, NOW)
    expect(later.de!.from).toBe(hashOf('Ciao'))
    expect(changedTexts(later, { de: { text: 'Hallo', seen: true } }, NOW).de!.from).toBe(hashOf('Ciao a tutti'))
    expect(changedTexts(later, { de: { text: 'Hallo alle' } }, NOW).de).toMatchObject({ by: 'PERSON', from: hashOf('Ciao a tutti') })
    const row = (texts: object) => [{ level: 'ALL', targetId: '', texts, never: false }]
    expect(gapsOf(row(later), [{ id: 'x', familyId: null, type: null }]).map((g) => `${g.level} ${g.from}>${g.to}`)).toEqual(['ALL it>de', 'ALL it>fr', 'ALL it>es', 'ALL it>en'])
  })
  it('🔴 the AI: switched off it says so; on, the parts come back whole or the text is refused; nothing of a buyer goes in', async () => {
    const id = (await call<{ id: string }>('PATCH', '/automation/rules/new:SIZE_CHECK', {})).body.id
    await call('PUT', `/automation/rules/${id}/texts`, { level: 'ALL', texts: { fr: null, es: null } })
    expect((await call('POST', '/automation/translate', { ruleId: id })).body.code).toBe('AI_OFF')
    model.answer = (prompt) => JSON.stringify({ text: `T ${/TEXT\n([\s\S]*)\nTEXT/.exec(prompt)![1]}` })
    expect((await call('POST', '/automation/translate', { ruleId: id })).body).toEqual({ ruleId: id, done: 2, left: 0 })
    expect(model.prompts[0]).toContain('[size]')
    const view = (await call<TextWindowView>('GET', `/automation/rules/${id}/texts?level=ALL`)).body
    expect(view.levels[0].texts.es).toMatchObject({ by: 'AI', text: expect.stringMatching(/^T .*\{size\}/) })
    model.answer = () => JSON.stringify({ text: 'Senza parti' })
    expect((await call('POST', '/automation/translate', { ruleId: id, text: 'La {size}?', from: 'it', to: 'de' })).body.code).toBe('AI_FAILED')
    expect((await call('POST', `/automation/rules/${id}/write`, { language: 'it', text: 'La {size}?' })).body.code).toBe('AI_FAILED')
  })
})

describe('preview and test run', () => {
  it('what the buyer reads: a real order in the parts, English beside it, a check for each channel', async () => {
    const id = await order()
    const view = (await call<PreviewView>('POST', '/automation/preview', { ruleId: 'new:SIZE_CHECK', orderId: id, level: 'LINE', targetId: 'p-line', language: 'it', text: '{first name}: {product}, {colour}, {size}. {size help} Va bene?', textEn: '{first name}: {size}?' })).body
    expect(view).toMatchObject({ text: 'Ada: Giacca Prova, nero, M. La M è per 97–102 cm di torace. Va bene?', textEn: 'Ada: M?', missing: [], order: { words: 'Ada Prova · Shopify IT · M' } })
    expect(view.checks.map((c) => [c.channel, c.ok])).toEqual([['AMAZON', true], ['EBAY', true], ['SHOPIFY', true], ['ETSY', false]])
    expect(view.checks[0].words).toMatch(/^OK · \d+ of 2,000 · it is a question · no links$/)
    const two = await order({ items: { create: [{ sku: 'P-GLV-L', productId: 'p-gloves-l', quantity: 1, price: '9.00' }, { sku: 'P-GLV-XL', productId: 'p-gloves-xl', quantity: 1, price: '9.00' }] } })
    expect((await call<PreviewView>('POST', '/automation/preview', { ruleId: 'new:SIZE_CHECK', orderId: two, language: 'it', text: 'Taglia {size}?' })).body).toMatchObject({ text: 'Taglia L e XL?', order: { words: 'Ada Prova · Shopify IT · L, XL' } })
    const none = (await call<PreviewView>('POST', '/automation/preview', { ruleId: 'new:SIZE_CHECK', level: 'LINE', targetId: 'p-gloves', language: 'de', text: 'Hallo {first name}, {size} www.example.test' })).body
    expect(none).toMatchObject({ order: null, text: 'Hallo Anna, L www.example.test' })
    expect(none.checks[0]).toMatchObject({ ok: false })
  })
  it('the test run asks the same questions as the engine and writes nothing', async () => {
    await order(); await order({ shipByDate: at(2) }); await order({ channel: 'AMAZON', fulfillmentMethod: 'FBA' })
    const run = async (body: unknown) => (await call<TestRunView>('POST', '/automation/rules/new:SIZE_CHECK/test', body)).body
    const view = await run({ scope: { types: ['OUTERWEAR'] } })
    expect(view).toMatchObject({ looked: 3, asked: 1, example: { buyer: 'Ada Prova', product: 'Giacca Prova · M', waitUntil: at(24).toISOString(), shipBy: at(26).toISOString() } })
    expect(view.orders[0].words).toBe('Would be asked')
    expect(view.orders.slice(1).map((o) => o.words.slice(0, 8)).sort()).toEqual(['Amazon s', 'Too late'])
    // One that was asked before is not asked again.
    await inside(async () => { await db().messageRuleRun.create({ data: { kind: 'SIZE_CHECK', orderId: view.orders[0].orderId, onceKey: 'x', state: 'SENT' } as never }) })
    expect((await run({ scope: { types: ['OUTERWEAR'] } })).orders.map((o) => o.words)).toContain('It had its question already.')
    await inside(() => db().messageRuleRun.deleteMany({}))
    expect(await run({ scope: { types: ['GLOVES'] }, twoSizes: false })).toMatchObject({ asked: 0, orders: [] })
    expect(await inside(async () => [await db().messageRuleRun.count(), await db().messageRule.count(), await db().buyerThread.count()])).toEqual([0, 0, 0])
  })
  it('a test mail says that mails are off, and never takes an address from the page', async () => {
    await inside(() => db().userProfile.create({ data: { id: 'test-user', email: 'me@example.test', displayName: 'Me' } as never }).catch(() => undefined))
    expect((await call('POST', '/automation/test-mail', { ruleId: 'new:SIZE_CHECK', text: 'Ciao?', to: 'other@example.test' })).body).toMatchObject({ code: 'SWITCH_OFF' })
  })
})

describe('saved answers', () => {
  const make = (over: Record<string, unknown> = {}) => call<{ id: string; templates: TemplateView[] }>('POST', '/templates', { name: 'Parcel leaves today', topic: 'DELIVERY', shortcut: '/Today', texts: { it: { text: 'Parte oggi, {first name}.' }, de: { text: 'Heute', by: 'AI', fromLanguage: 'it' } }, ...over })
  it('new, change, delete and back; name and short word are single, and free again after a delete', async () => {
    const made = (await make()).body
    expect(made.templates[0]).toMatchObject({ id: made.id, shortcut: 'today', version: 1, old: [], refusedBy: [] })
    expect([(await make()).body.code, (await make({ name: 'Other' })).body.code, (await make({ name: 'Other', shortcut: 'two words' })).status, (await make({ name: 'Other', shortcut: null, texts: {} })).body.code]).toEqual(['NAME', 'SHORTCUT', 400, 'CHECK'])
    const saved = (await call<{ templates: TemplateView[] }>('PATCH', `/templates/${made.id}`, { version: 1, texts: { it: { text: 'Parte domani: https://shop.example.test' } } })).body
    expect(saved.templates[0]).toMatchObject({ version: 2, old: ['de'], refusedBy: [{ channel: 'AMAZON' }, { channel: 'EBAY' }] })
    expect((await call('PATCH', `/templates/${made.id}`, { version: 1, name: 'Late' })).body.code).toBe('VERSION')
    expect((await call<{ templates: TemplateView[] }>('DELETE', `/templates/${made.id}`)).body.templates).toEqual([])
    expect((await call<{ templates: TemplateView[] }>('DELETE', `/templates/${made.id}?undo=1`)).body.templates).toHaveLength(1)
    await call('DELETE', `/templates/${made.id}`)
    expect((await make()).status).toBe(200)
    expect((await call('POST', '/templates/translate', { text: 'Ciao {first name}', from: 'it', to: 'de' })).body.code).toBe('AI_OFF')
    model.answer = () => JSON.stringify({ text: 'Hallo [first name]' })
    expect((await call('POST', '/templates/translate', { text: 'Ciao {first name}', from: 'it', to: 'de' })).body).toEqual({ text: 'Hallo {first name}' })
    expect((await call('POST', '/templates/write', { text: 'Hi {first name}', language: 'de' })).body).toMatchObject({ text: 'Hallo {first name}', by: 'Claude' })
  })
})
