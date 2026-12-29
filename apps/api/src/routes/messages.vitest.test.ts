/**
 * Messages — the routes of the chats, through the real plugins, the real rights (enforce) and the real command receipts, on
 * real SQL (PGlite, production schema and policies, two businesses). Every way out is a spy that must stay silent: all
 * switches are off here. Invented names, numbers and addresses only.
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
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const wire = vi.hoisted(() => ({ email: vi.fn(), amazon: vi.fn(), ebay: vi.fn(), trading: vi.fn(), hints: [] as Record<string, unknown>[] }))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: wire.email, defaultFrom: () => 'Test shop <ship@example.test>', __test: { isReal: () => false } }))
vi.mock('../services/gateway/amazon-sdk.js', async (original) => ({ ...(await original<object>()), amazonSellerFetch: wire.amazon }))
vi.mock('../services/gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebayGatewayFetch: wire.ebay, ebayTradingSend: wire.trading }))
vi.mock('../services/message-events.service.js', async (original) => {
  const real = await original<typeof import('../services/message-events.service.js')>()
  const publishMessageEvent = (event: never) => { wire.hints.push(event) }
  return { ...real, publishMessageEvent, threadChanged: (threadId: string) => publishMessageEvent({ type: 'message.thread.changed', threadId } as never) }
})

const store = vi.hoisted(() => ({ on: false, put: [] as { key: string; mime: string }[] }))
vi.mock('../services/messages/file-store.js', () => ({
  fileStoreProblem: () => (store.on ? null : 'File storage is not set up on this server.'), putFile: async (key: string, _bytes: Buffer, mime: string) => { store.put.push({ key, mime }) },
  getFile: async () => null, removeFiles: async () => {}, fileLink: async () => '',
}))

import multipart from '@fastify/multipart'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { registerCommandIdempotency } from '../lib/command-idempotency.js'
import { adoptOldMessages, upsertIncoming } from '../services/messages/thread-store.js'
import { threadKeys } from '../services/messages/thread-rules.js'

const SECOND = 'test_messages_second_business'
const USER = 'test-user-messages'
const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace(business(workspaceId), work)
const ALL = [F.messagesView, F.messagesSend, F.messagesManage].join(',')
type Json = any
let app: FastifyInstance
const ids: Record<string, string> = {}

async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const answer = await app.inject({ method, url: `/api${url}`, payload: payload as never, headers: { 'x-test-permissions': ALL, ...headers } })
  return { status: answer.statusCode, body: answer.body ? answer.json() : null }
}
const mail = (over: Partial<Parameters<typeof upsertIncoming>[0]> & { body: string; id: string }) => ({
  channel: 'SHOPIFY', threadKey: threadKeys.mail('src', 'testa@example.test', 'TEST-1'), externalMessageId: over.id, from: 'BUYER' as const, route: 'EMAIL', at: new Date(), buyerName: 'Testa Persona', replyTo: 'testa@example.test', ...over,
})
const order = (data: Record<string, unknown>, workspaceId = LEGACY_WORKSPACE_ID) => inside(async () => (await database.client.order.create({
  data: { channel: 'SHOPIFY', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '129.90', customerName: 'Testa Persona', customerEmail: 'testa@example.test', shippingAddress: { address1: 'Via Inventata 12', city: 'Testopoli', zip: '36199', country_code: 'IT' }, ...data } as never,
})).id, workspaceId)

beforeAll(async () => {
  database = await formulaDatabase()
  await database.client.workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-messages-second' } })
  const product = await inside(async () => {
    const parent = await database.client.product.create({ data: { sku: 'TEST-JACKET', name: 'Test jacket', basePrice: '129.90', isParent: true, productType: 'OUTERWEAR' } as never })
    const sizes: Record<string, string> = {}
    for (const [size, here] of [['M', 1], ['L', 7], ['S', 0]] as const) {
      const row = await database.client.product.create({ data: { sku: `TEST-JACKET-${size}`, name: `Test jacket ${size}`, basePrice: '129.90', parentId: parent.id, productType: 'OUTERWEAR', categoryAttributes: { variations: { Size: size, Color: 'Black' } } } as never })
      sizes[size] = row.id
      ids.location ??= (await database.client.stockLocation.create({ data: { code: 'TEST-MAIN', name: 'Test', type: 'WAREHOUSE' } as never })).id
      if (here) await database.client.stockLevel.create({ data: { locationId: ids.location, productId: row.id, quantity: here, available: here } as never })
    }
    await database.client.product.create({ data: { sku: 'TEST-JACKET-M-RED', name: 'Test jacket M red', basePrice: '129.90', parentId: parent.id, categoryAttributes: { variations: { Size: 'M', Color: 'Red' } } } as never })
    return sizes
  })
  ids.m = product.M
  ids.order = await order({ channelOrderId: 'TEST-1', items: { create: [{ sku: 'TEST-JACKET-M', quantity: 1, price: '129.90', productId: product.M }] } })
  ids.ebayOne = await order({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: '99-00001-00001', customerName: 'test_rider', customerEmail: 'test_rider@buyer.ebay.invalid', ebayMetadata: { buyer: { username: 'test_rider' } } })
  ids.ebayTwo = await order({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: '99-00001-00002', customerName: 'test_rider', customerEmail: 'test_rider@buyer.ebay.invalid', ebayMetadata: { buyer: { username: 'test_rider' } } })
  ids.secondOrder = await order({ channelOrderId: 'TEST-SECOND' }, SECOND)
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: USER, email: 'messages@example.test' } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business(request.headers['x-test-business'] === 'second' ? SECOND : LEGACY_WORKSPACE_ID), done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  // As index.ts registers it: 50 MB for the server, 10 MB for this route.
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1 } })
  for (const file of ['messages', 'message-sources', 'message-templates', 'message-automation', 'mail-inbound']) await app.register((await import(`./${file}.routes.ts`)).default, { prefix: '/api' })
  await app.ready()
  const first = await inside(() => upsertIncoming(mail({ id: 'mail-1', body: 'Buongiorno, sono Testa Persona, Via Inventata 12, tel. 333 123 4567. Quando arriva il mio pacco?', orderNumber: 'TEST-1' })))
  ids.thread = first.threadId
}, 180_000)
beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); wire.hints.length = 0 })
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 30_000)

describe('the list and one chat', () => {
  it('filters by several channels at once, and an eBay chat by the country of its parcel', async () => {
    const orderId = await order({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: '99-00001-00009', customerName: 'test_de', customerEmail: 'x@buyer.ebay.invalid', shippingAddress: { countryCode: 'DE' }, ebayMetadata: { buyer: { username: 'test_de' } } })
    const { threadId } = (await call('POST', `/messages/for-order/${orderId}`)).body
    const list = async (query: string) => { const { body } = await call('GET', `/messages/threads?view=all&${query}`); return [body.rows.map((r: Json) => r.id).sort(), body.counts.all] }
    expect(await list('market=DE')).toEqual([[threadId], 1])
    expect(await list('market=FR')).toEqual([[], 0])
    expect((await list('market=IT'))[0]).not.toContain(threadId)
    expect((await list('channel=EBAY,SHOPIFY'))[0]).toEqual(expect.arrayContaining([threadId, ids.thread]))
    expect((await list('channel=EBAY'))[0]).not.toContain(ids.thread)
    await inside(() => database.client.buyerThread.delete({ where: { id: threadId } }))
  })

  it('lists the chat with its order, clock, topic and counts', async () => {
    const { status, body } = await call('GET', '/messages/threads')
    expect(status, JSON.stringify(body)).toBe(200)
    expect(body.rows).toHaveLength(1)
    expect(body.rows[0]).toMatchObject({ id: ids.thread, channel: 'SHOPIFY', market: 'IT', buyer: 'Testa Persona', state: 'TO_ANSWER', unread: 1, topic: 'DELIVERY', order: { id: ids.order, number: 'TEST-1' }, clock: { kind: 'GOAL' }, productName: 'Test jacket' })
    expect(body.counts).toMatchObject({ answer: 1, waiting: 0, drafts: 0, done: 0, all: 1, notices: 0, deleted: 0, red: 0 })
  })

  it('a chat: messages, box, order, all sizes of the colour, and a copy without the person', async () => {
    const { body } = await call('GET', `/messages/threads/${ids.thread}`)
    expect(body.messages).toEqual([expect.objectContaining({ side: 'buyer', author: 'Testa Persona', status: 'RECEIVED', body: expect.stringContaining('333 123 4567') })])
    expect(body.composer).toMatchObject({ route: 'EMAIL', language: 'it', live: false, heldCode: 'SENDING_OFF', seenMessageId: body.messages[0].id })
    expect(body.panel.order).toMatchObject({ number: 'TEST-1', ships: 'US', lines: [{ size: 'M', colour: 'Black' }] })
    expect(body.panel.sizes.cells.map((c: Json) => [c.size, c.here, c.ordered])).toEqual([['S', 0, false], ['M', 1, true], ['L', 7, false]])
    expect(JSON.stringify(body.copy)).not.toMatch(/Testa|Persona|Inventata|4567|example\.test/)
    expect(body.copy.messages[0].words).toContain('Quando arriva il mio pacco?')
  })

  it('search by name, order number, SKU and words; a % is a sign, not a joker', async () => {
    for (const q of ['persona', 'TEST-1', 'test-jacket-m', 'il mio pacco']) expect((await call('GET', `/messages/threads?view=all&q=${encodeURIComponent(q)}`)).body.rows, q).toHaveLength(1)
    for (const q of ['nobody', '%', '_____']) expect((await call('GET', `/messages/threads?view=all&q=${encodeURIComponent(q)}`)).body.rows, q).toHaveLength(0)
  })

  it('pages by a cursor: every chat once, in the order of the list', async () => {
    await inside(async () => { for (let i = 0; i < 55; i++) await upsertIncoming(mail({ id: `page-${i}`, body: `Pagina numero ${i}, quando arriva il pacco?`, threadKey: threadKeys.mail('page', `p${i}@example.test`), at: new Date(Date.now() - i * 60_000), buyerName: `Pagina ${i}`, replyTo: `p${i}@example.test` })) })
    const first = (await call('GET', '/messages/threads?q=pagina')).body
    const second = (await call('GET', `/messages/threads?q=pagina&cursor=${first.next}`)).body
    const seen = [...first.rows, ...second.rows].map((row: Json) => row.id)
    expect([first.rows.length, second.rows.length, new Set(seen).size, second.next]).toEqual([50, 5, 55, null])
    // Most urgent first: the oldest question has the least time left.
    expect(first.rows[0].buyer).toBe('Pagina 54')
    await inside(async () => { await database.client.buyerThread.deleteMany({ where: { buyerName: { startsWith: 'Pagina' } } }) })
  })

  it('another business sees none of it, not by the list, not by id, not by a change', async () => {
    const other = { 'x-test-business': 'second' }
    expect((await call('GET', '/messages/threads?view=all', undefined, other)).body.rows).toEqual([])
    expect((await call('GET', `/messages/threads/${ids.thread}`, undefined, other)).status).toBe(404)
    expect((await call('POST', '/messages/threads/state', { ids: [ids.thread], change: 'done' }, other)).body).toMatchObject({ done: [], skipped: [{ id: ids.thread }] })
    expect((await call('POST', `/messages/for-order/${ids.order}`, {}, other)).status).toBe(404)
  })
})

describe('rights', () => {
  it('view reads and may not change; send may not delete; nobody without a right gets in', async () => {
    const as = (...rights: string[]) => ({ 'x-test-permissions': rights.join(',') })
    expect((await call('GET', '/messages/threads', undefined, as(F.ordersView))).status).toBe(403)
    expect((await call('GET', '/messages/threads', undefined, as(F.messagesView))).status).toBe(200)
    expect((await call('GET', `/messages/threads/${ids.thread}`, undefined, as(F.messagesView))).body.composer).toMatchObject({ live: false, heldCode: 'NO_RIGHT' })
    expect((await call('POST', '/messages/threads/state', { ids: [ids.thread], change: 'read' }, as(F.messagesView))).status).toBe(403)
    expect((await call('POST', `/messages/threads/${ids.thread}/messages`, { text: 'x' }, as(F.messagesView))).status).toBe(403)
    expect((await call('POST', '/messages/check', { threadId: ids.thread, text: 'Buongiorno, arriva domani.' }, as(F.messagesView))).status).toBe(200)
    expect((await call('DELETE', '/messages/threads', { ids: [ids.thread] }, as(F.messagesView, F.messagesSend))).status).toBe(403)
    expect((await call('PUT', '/messages/settings', { version: 0 }, as(F.messagesView, F.messagesSend))).status).toBe(403)
  })
})

describe('what a person does', () => {
  const one = async () => (await call('GET', `/messages/threads/${ids.thread}`)).body.thread
  const state = (body: unknown) => call('POST', '/messages/threads/state', body)

  it('nothing to do closes the chat and its clock; Undo puts all of it back', async () => {
    const before = await one()
    const { body } = await state({ ids: [ids.thread], change: 'nothing' })
    expect(body.done).toEqual([ids.thread])
    expect(await one()).toMatchObject({ state: 'DONE', doneAs: 'NOTHING_TO_DO', clock: null, unread: 0 })
    expect((await state({ undo: body.undo })).body.done).toEqual([ids.thread])
    expect(await one()).toMatchObject({ state: 'TO_ANSWER', unread: 1, clock: { answerBy: before.clock.answerBy } })
    expect(wire.hints).toEqual([{ type: 'message.thread.changed', threadId: ids.thread }, { type: 'message.thread.changed', threadId: ids.thread }])
  })

  it('🔴 a chat that still waits for something says what, so that "Done" can ask first; a chat that is answered or closed says nothing', async () => {
    const orderId = await order({ channelOrderId: 'TEST-WAITS' })
    const { threadId } = (await call('POST', `/messages/for-order/${orderId}`)).body
    const waits = async (data: Json) => { await inside(() => database.client.buyerThread.update({ where: { id: threadId }, data })); return (await call('GET', '/messages/threads?view=all')).body.rows.find((row: Json) => row.id === threadId).waits }
    expect(await waits({ state: 'TO_ANSWER', topic: 'DELIVERY' })).toBeNull()
    expect(await waits({ topic: 'CANCEL' })).toBe('Wants to cancel')
    expect(await waits({ topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: 'L', by: 'RULE' } })).toBe('Wants size L')
    expect(await waits({ hasFailed: true })).toBe('Your message did not go out. Wants size L')
    expect(await waits({ hasFailed: false, sizeAnswer: { kind: 'RIGHT', by: 'RULE' } }), 'the size is right').toBeNull()
    expect(await waits({ topic: 'CANCEL', state: 'WAITING' }), 'we answered').toBeNull()
    expect(await waits({ state: 'DONE', hasFailed: true }), 'it is closed').toBeNull()
    await inside(() => database.client.buyerThread.delete({ where: { id: threadId } }))
  })

  it('an Undo can put back only what a press can change', async () => {
    await state({ undo: { items: [{ id: ids.thread, fields: { state: 'TO_ANSWER', unread: 1, topic: 'DELIVERY', topicBy: 'RULE', workspaceId: SECOND, orderId: 'x', replyTo: 'evil@example.test' } }] } })
    expect(await inside(() => database.client.buyerThread.findUnique({ where: { id: ids.thread } }))).toMatchObject({ workspaceId: LEGACY_WORKSPACE_ID, orderId: ids.order, replyTo: 'testa@example.test' })
    expect((await state({ undo: { items: [{ id: ids.thread, fields: { state: 'HACKED' } }] } })).status).toBe(400)
  })

  it('snooze takes it out of "to answer" and puts it in "waiting"; a new message brings it back', async () => {
    await state({ ids: [ids.thread], change: 'snooze', until: new Date(Date.now() + 3_600_000).toISOString() })
    expect((await call('GET', '/messages/threads')).body.rows).toEqual([])
    expect((await call('GET', '/messages/threads?view=waiting')).body.rows).toHaveLength(1)
    await inside(() => upsertIncoming(mail({ id: 'mail-2', body: 'Ci siete? Aspetto una risposta.', orderNumber: 'TEST-1' })))
    expect((await call('GET', '/messages/threads')).body.rows[0]).toMatchObject({ id: ids.thread, snoozedUntil: null, unread: 2 })
  })

  it('a topic a person chose stays when the buyer writes about something else', async () => {
    await state({ ids: [ids.thread], change: 'topic', topic: 'PROBLEM' })
    await inside(() => upsertIncoming(mail({ id: 'mail-3', body: 'Mi serve anche la fattura.', orderNumber: 'TEST-1' })))
    expect(await one()).toMatchObject({ topic: 'PROBLEM' })
  })

  it('refuses a past snooze, a stranger, an unknown change, an empty list', async () => {
    for (const body of [{ ids: [ids.thread], change: 'snooze', until: '2020-01-01T00:00:00Z' }, { ids: [ids.thread], change: 'assign', userId: 'not-in-the-team' }, { ids: [ids.thread], change: 'explode' }, { ids: [], change: 'done' }]) expect((await state(body)).status, JSON.stringify(body)).toBe(400)
  })

  it('one eBay buyer with two orders: nothing is guessed, both are shown, a person picks', async () => {
    const { threadId } = await inside(() => upsertIncoming({ channel: 'EBAY', threadKey: threadKeys.ebay('conn', 'c-1'), externalThreadId: 'c-1', externalMessageId: 'e-1', from: 'BUYER', route: 'EBAY', body: 'Hallo, wann kommt das Paket?', at: new Date(), buyerName: 'test_rider', replyTo: 'test_rider' }))
    const before = (await call('GET', `/messages/threads/${threadId}`)).body
    expect(before.panel.order).toBeNull()
    expect(before.panel.candidates.map((c: Json) => c.orderId).sort()).toEqual([ids.ebayOne, ids.ebayTwo].sort())
    // A chat we had started for that order is joined into this one.
    const started = (await call('POST', `/messages/for-order/${ids.ebayTwo}`, {})).body.threadId
    expect(started).not.toBe(threadId)
    expect((await state({ ids: [threadId], change: 'link', orderId: ids.ebayTwo })).body.done).toEqual([threadId])
    expect((await call('GET', `/messages/threads/${threadId}`)).body).toMatchObject({ thread: { orderBasis: 'PERSON' }, panel: { order: { number: '99-00001-00002' }, candidates: [] } })
    expect((await call('GET', `/messages/threads/${started}`)).status).toBe(404)
    expect((await call('POST', `/messages/for-order/${ids.ebayTwo}`, {})).body.threadId).toBe(threadId)
    expect((await state({ ids: [threadId], change: 'link', orderId: ids.order })).body.error).toMatch(/another channel/)
  })

  it('delete, restore, delete for good: only from "Deleted", and the run of an automatic message stays', async () => {
    const { threadId } = await inside(() => upsertIncoming(mail({ id: 'gone-1', body: 'Da cancellare', threadKey: threadKeys.mail('src', 'gone@example.test'), replyTo: 'gone@example.test', buyerName: 'Gone' })))
    await inside(() => database.client.messageRuleRun.create({ data: { kind: 'SIZE_CHECK', orderId: ids.order, onceKey: `SIZE_CHECK:${ids.order}`, state: 'SENT', threadId } }))
    expect((await call('POST', '/messages/threads/delete-for-good', { ids: [threadId] })).body.done).toBe(0)
    expect((await call('DELETE', '/messages/threads', { ids: [threadId] })).body.done).toBe(1)
    expect((await call('GET', '/messages/threads?view=deleted')).body.rows.map((r: Json) => r.id)).toEqual([threadId])
    expect((await call('POST', '/messages/threads/restore', { ids: [threadId] })).body.done).toBe(1)
    await call('DELETE', '/messages/threads', { ids: [threadId] })
    expect((await call('POST', '/messages/threads/delete-for-good', { ids: [threadId] })).body.done).toBe(1)
    expect(await inside(() => database.client.messageRuleRun.findMany({ where: { orderId: ids.order } }))).toEqual([expect.objectContaining({ threadId: null, onceKey: `SIZE_CHECK:${ids.order}` })])
  })
})

describe('the check, drafts and a send with everything switched off', () => {
  const send = (body: Record<string, unknown>, key?: string) => call('POST', `/messages/threads/${ids.thread}/messages`, body, key ? { 'idempotency-key': key } : {})
  const seen = async () => (await call('GET', `/messages/threads/${ids.thread}`)).body.composer.seenMessageId

  it('a pasted answer is cleaned and checked by the server\'s rules', async () => {
    expect((await call('POST', '/messages/check', { threadId: ids.thread, text: '```\nBuongiorno [name], il pacco arriva domani.\n```' })).body).toMatchObject({ text: 'Buongiorno [name], il pacco arriva domani.', language: 'it', max: 5000, issues: [{ code: 'GAP', level: 'block' }] })
  })

  it('keeps what a person typed, one row for one box; an old copy is refused; an empty text takes it away', async () => {
    const url = `/messages/threads/${ids.thread}/draft`
    const first = (await call('PUT', url, { text: 'Buon', language: 'it' })).body
    const second = (await call('PUT', url, { text: 'Buongiorno', textEn: 'Hello', language: 'it', draftId: first.messageId, updatedAt: first.updatedAt })).body
    expect(second.messageId).toBe(first.messageId)
    expect((await call('GET', `/messages/threads/${ids.thread}`)).body.composer.draft).toMatchObject({ messageId: first.messageId, text: 'Buongiorno', textEn: 'Hello', by: 'PERSON' })
    expect((await call('GET', '/messages/threads?view=drafts')).body.rows).toHaveLength(1)
    expect((await call('PUT', url, { text: 'x', draftId: first.messageId, updatedAt: first.updatedAt })).body.code).toBe('VERSION')
    expect((await call('PUT', url, { text: '', draftId: first.messageId, updatedAt: second.updatedAt })).body).toEqual({ messageId: null, updatedAt: null })
    expect((await call('GET', '/messages/threads?view=drafts')).body.rows).toEqual([])
  })

  it('a press makes one row that says "sending is off"; the same press twice is one row; nothing is called', async () => {
    const body = { text: 'Buongiorno Testa, il pacco arriva domani.', textEn: 'Hello Testa, the parcel arrives tomorrow.', language: 'it', seenMessageId: await seen() }
    const first = await send(body, 'press-1')
    expect(first, JSON.stringify(first.body)).toMatchObject({ status: 202, body: { status: 'DRY_RUN', undoUntil: null } })
    expect((await send(body, 'press-1')).body).toEqual(first.body)
    const { messages, thread } = (await call('GET', `/messages/threads/${ids.thread}`)).body
    expect(messages.filter((m: Json) => m.side === 'us')).toEqual([expect.objectContaining({ id: first.body.messageId, author: 'You', state: { words: 'Not sent: sending is off', tone: 'warning' }, failed: expect.objectContaining({ canSendAgain: true, needsYesOrNo: false }) })])
    // The buyer still waits: a message that did not go out answers nobody.
    expect(thread).toMatchObject({ state: 'TO_ANSWER', clock: { kind: 'GOAL' } })
    for (const spy of [wire.email, wire.amazon, wire.ebay, wire.trading]) expect(spy).not.toHaveBeenCalled()
  })

  it('refuses a text the channel forbids, an old view of the chat, a file, an action that is not built', async () => {
    const seenMessageId = await seen()
    expect((await send({ text: 'Un buono sconto per la sua recensione', seenMessageId }))).toMatchObject({ status: 422, body: { code: 'CHECK', issues: [expect.objectContaining({ code: 'REVIEW_REWARD' })] } })
    expect((await send({ text: 'Buongiorno', seenMessageId: 'an-older-one' }))).toMatchObject({ status: 409, body: { code: 'NEW_MESSAGE' } })
    expect((await send({ text: 'Buongiorno', seenMessageId, fileIds: ['f'] })).body.code).toBe('BAD_INPUT')
    // No store on this server: the button says so before the press, and the upload is refused without reading the file.
    expect((await call('GET', `/messages/threads/${ids.thread}`)).body.composer.files).toMatchObject({ max: 5, held: 'File storage is not set up on this server.' })
    expect(await call('POST', `/messages/files?threadId=${ids.thread}`, {})).toMatchObject({ status: 503, body: { code: 'STORAGE_OFF' } })
    // "messages.send" alone changes no order; with the right the server's own switch still has to be on.
    expect((await send({ text: 'Buongiorno', seenMessageId, action: 'CHANGE_SIZE' })).body).toMatchObject({ code: 'HELD', error: expect.stringMatching(/right to change orders/) })
    expect((await call('POST', `/messages/threads/${ids.thread}/messages`, { text: 'Buongiorno', seenMessageId, action: 'CHANGE_SIZE', change: { toProductId: 'x' } }, { 'x-test-permissions': `${ALL},${F.ordersEdit}` })).body).toMatchObject({ code: 'HELD', error: expect.stringMatching(/switched off/) })
    // "messages.send" alone cancels no order; with the right the channel still has to take a cancel (here: a shop order).
    expect((await send({ text: 'Buongiorno', seenMessageId, action: 'CANCEL_ORDER' })).body).toMatchObject({ code: 'HELD', error: expect.stringMatching(/right to cancel orders/) })
    expect((await call('POST', `/messages/threads/${ids.thread}/messages`, { text: 'Buongiorno', seenMessageId, action: 'CANCEL_ORDER' }, { 'x-test-permissions': `${ALL},${F.ordersCancel}` })).body).toMatchObject({ code: 'HELD', error: expect.stringMatching(/only on eBay/) })
    expect((await send({ text: 'Buongiorno' }, undefined)).body.code).toBe('NEW_MESSAGE')
  })

  it('"copy and answer on the channel": nothing is sent, a person says yes, and only then the chat is answered', async () => {
    const { body } = await send({ text: 'Buongiorno, arriva domani.', seenMessageId: await seen(), copied: true }, 'press-copy')
    expect(body.status).toBe('DRAFT')
    const copied = (await call('GET', `/messages/threads/${ids.thread}`)).body
    expect(copied.messages.at(-1)).toMatchObject({ id: body.messageId, state: { words: 'Copied. Did you send it?' }, failed: { needsYesOrNo: true } })
    expect(copied.composer.draft).toBeNull()
    expect((await call('POST', `/messages/messages/${body.messageId}/resolve`, { went: true })).status).toBe(200)
    expect((await call('GET', `/messages/threads/${ids.thread}`)).body.thread).toMatchObject({ state: 'WAITING', clock: null, unread: 0 })
    expect((await call('POST', `/messages/messages/${body.messageId}/resolve`, { went: true })).status).toBe(409)
  })
})

describe('settings, size tables, saved answers, automatic, accounts', () => {
  it('settings: defaults without a row, saved with a version, an old version is refused', async () => {
    expect((await call('GET', '/messages/settings')).body.settings).toMatchObject({ redBeforeHours: 4, keepMonths: 24, version: 0 })
    expect((await call('PUT', '/messages/settings', { version: 0, goals: { EBAY: 12 }, redBeforeHours: 6 })).body.settings).toMatchObject({ goals: { EBAY: 12 }, redBeforeHours: 6, version: 1 })
    expect((await call('PUT', '/messages/settings', { version: 0, redBeforeHours: 5 })).body.code).toBe('VERSION')
    expect((await call('PUT', '/messages/settings', { version: 1, goals: { EBAY: 0 } })).status).toBe(400)
    expect((await call('PUT', '/messages/settings', { version: 1, owners: [{ topic: 'WEATHER', userId: 'u' }] })).status).toBe(400)
    expect((await call('PUT', '/messages/settings', { version: 1, owners: [{ topic: 'ALL', userId: 'u' }] })).body.settings.owners).toEqual([{ topic: 'ALL', userId: 'u' }])
  })

  it('a size table of the type gives the centimetres beside the chat', async () => {
    const measures = { measures: ['chest'], sizes: [{ name: 'M', chest: [97, 102] }, { name: 'L', chest: [103, 108] }] }
    expect((await call('PUT', '/messages/size-tables', { level: 'TYPE', targetId: 'OUTERWEAR', measures, version: 0 })).body.table).toMatchObject({ level: 'TYPE', version: 1 })
    expect((await call('GET', `/messages/threads/${ids.thread}`)).body.panel.sizes).toMatchObject({ measuresFrom: 'OWN', measures: [{ key: 'chest', label: 'Chest cm', values: [null, [97, 102], [103, 108]] }] })
    expect((await call('PUT', '/messages/size-tables', { level: 'TYPE', targetId: 'OUTERWEAR', measures: { measures: ['chest'], sizes: [{ name: 'M', chest: [102, 97] }] }, version: 1 })).status).toBe(422)
  })

  it('the GET routes read their tables; what is shut says why', async () => {
    await inside(async () => {
      const rule = await database.client.messageRule.create({ data: { kind: 'SIZE_CHECK', name: 'Size check', channels: ['EBAY'], scope: { types: ['OUTERWEAR'] } } })
      ids.rule = rule.id
      await database.client.messageRuleText.create({ data: { ruleId: rule.id, level: 'ALL', texts: { it: { text: 'La taglia è giusta?' } } } })
      await database.client.messageTemplate.create({ data: { name: 'Link', shortcut: 'link', texts: { it: { text: 'Ecco: {product link}' } } } })
      await database.client.messageSource.create({ data: { kind: 'AMAZON_MAIL', sourceKey: 'a', label: 'Amazon IT', address: 'it@in.example.test', lastInAt: new Date(Date.now() - 3 * 86_400_000) } })
    })
    expect((await call('GET', '/messages/automation')).body).toMatchObject({ state: { mode: 'OFF' }, rules: expect.arrayContaining([expect.objectContaining({ name: 'Size check', isOn: false, scope: expect.objectContaining({ all: false, types: ['OUTERWEAR'], never: [] }) })]) })
    // What stands in these answers is tested beside the engine (services/messages/automation).
    expect((await call('GET', `/messages/automation/rules/${ids.rule}/texts`)).status).toBe(200)
    expect((await call('GET', '/messages/templates')).body.templates).toEqual([expect.objectContaining({ name: 'Link', refusedBy: [expect.objectContaining({ channel: 'AMAZON' }), expect.objectContaining({ channel: 'EBAY' })] })])
    expect((await call('GET', '/messages/sources')).body).toMatchObject({ sources: [{ label: 'Amazon IT', health: { tone: 'warning', words: 'Silent: last mail 3 days ago' } }], band: [{ id: 'AMAZON', name: 'Amazon' }] })
    expect((await call('POST', `/messages/threads/${ids.thread}/size`, { kind: 'EVERYTHING' })).status).toBe(400)
    expect((await call('POST', `/messages/threads/${ids.thread}/keep-size`, { size: 'L' })).body).toMatchObject({ code: 'HELD', error: expect.stringMatching(/may change stock/) })
    // The AI is there, and shut: the page says why beside the grey button.
    expect(await call('POST', `/messages/threads/${ids.thread}/draft-ai`, {})).toMatchObject({ status: 503, body: { code: 'AI_OFF', error: expect.stringMatching(/switched off on this server/) } })
    expect((await call('POST', `/messages/threads/${ids.thread}/translate`, { textEn: 'Hello' })).body.code).toBe('AI_OFF')
    expect((await call('POST', '/webhooks/mail/resend', {}, { 'x-test-permissions': '' })).status).toBe(503)
  })
})

describe('a file for the write box', () => {
  it('goes up as a form, hangs on the draft, comes off again; a person who only reads cannot; more than 10 MB is refused', async () => {
    store.on = true
    try {
      const { threadId } = await inside(() => upsertIncoming(mail({ id: 'upload-1', body: 'Avete la tabella?', threadKey: 'mail:upload:1' })))
      const up = async (bytes: Buffer, rights = ALL) => {
        const form = new FormData()
        form.append('file', new Blob([new Uint8Array(bytes)], { type: 'text/html' }), 'Tabella taglie.pdf')
        const request = new Request('http://local/', { method: 'POST', body: form })
        return app.inject({ method: 'POST', url: `/api/messages/files?threadId=${threadId}`, payload: Buffer.from(await request.arrayBuffer()), headers: { 'content-type': request.headers.get('content-type')!, 'x-test-permissions': rights } })
      }
      const answer = await up(Buffer.from('%PDF-1.4 test'))
      expect(answer.statusCode).toBe(200)
      const { draftId, file } = answer.json()
      expect(file).toMatchObject({ name: 'Tabella taglie.pdf', mime: 'application/pdf', from: 'US' })
      expect(store.put).toEqual([{ key: expect.stringMatching(new RegExp(`^messages/${LEGACY_WORKSPACE_ID}/[0-9a-f-]+\\.pdf$`)), mime: 'application/pdf' }])
      expect((await call('GET', `/messages/threads/${threadId}`)).body.composer.draft).toMatchObject({ messageId: draftId, files: [{ id: file.id }] })
      expect((await up(Buffer.from('%PDF-1.4 test'), F.messagesView)).statusCode).toBe(403)
      expect((await up(Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(11 * 1024 * 1024)]))).json()).toMatchObject({ code: 'TOO_BIG' })
      expect((await up(Buffer.from('<html>'))).statusCode).toBe(415)
      expect((await call('DELETE', `/messages/files/${file.id}`)).body).toEqual({ draftId: null })
    } finally { store.on = false }
  })
})

describe('a file the buyer sent', () => {
  it('is fetched when a person of this business opens it, and nobody else can', async () => {
    const make = (workspaceId?: string) => inside(async () => {
      const { messageId } = await upsertIncoming(mail({ id: `file-${workspaceId ?? 'mine'}`, body: 'Ecco la foto.', threadKey: 'mail:file:1', files: [{ name: 'foto <1>.jpg', mime: 'text/html', sourceRef: 'https://i.ebayimg.com/images/g/x/s-l1600.jpg' }] }))
      return (await database.client.buyerMessageFile.findFirstOrThrow({ where: { messageId } })).id
    }, workspaceId)
    const [mine, theirs] = [await make(), await make(SECOND)]
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2])))
    try {
      const open = (id: string, rights = ALL) => app.inject({ method: 'GET', url: `/api/messages/files/${id}`, headers: { 'x-test-permissions': rights } })
      const answer = await open(mine)
      expect(answer.statusCode).toBe(200)
      expect([...answer.rawPayload]).toEqual([0xff, 0xd8, 0xff, 1, 2])
      expect(answer.headers).toMatchObject({ 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
      expect((await open(theirs)).statusCode).toBe(404)
      expect((await open('nobody')).statusCode).toBe(404)
      expect((await open(mine, F.ordersView)).statusCode).toBe(403)
      expect(asked).toHaveBeenCalledTimes(1)
    } finally { asked.mockRestore() }
  })
})

describe('old rows and privacy', () => {
  it('a draft written before Messages existed gets its chat on the first look, once', async () => {
    const old = await order({ channelOrderId: 'TEST-OLD' })
    await inside(() => database.client.buyerMessage.create({ data: { orderId: old, channel: 'SHOPIFY', route: 'EMAIL', language: 'it', body: 'Vecchia bozza', status: 'DRAFT', via: 'app' } }))
    const { rows } = (await call('GET', '/messages/threads?view=drafts')).body
    expect(rows).toEqual([expect.objectContaining({ words: 'Vecchia bozza', order: { id: old, number: 'TEST-OLD' }, state: 'WAITING' })])
    expect(await inside(() => adoptOldMessages())).toBe(0)
    // It waits for us, not for the buyer: it does not count as "waiting".
    expect((await call('GET', '/messages/threads?view=waiting')).body.rows.map((r: Json) => r.id)).not.toContain(rows[0].id)
  })

  it('a buyer\'s words, name and phone stand only in the two chat tables: no event, receipt, audit row or call log has them', async () => {
    const tables = (await database.db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.t).filter((t) => !['BuyerMessage', 'BuyerThread', 'Order'].includes(t))
    expect(tables.length).toBeGreaterThan(500)
    for (const table of tables) {
      const { rows } = await database.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" x WHERE x::text ~* '4567|Via Inventata|quando arriva|arriva domani|Testa Persona'`)
      expect(rows[0].n, table).toBe(0)
    }
  })
})
