/**
 * Messages › WhatsApp — from Meta's webhook to the chat, through the real route and the real signature check, on real SQL with two
 * businesses. The bodies have the shape of Meta's own reference pages. Invented names, numbers and secrets only; no network.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const logs = vi.hoisted(() => [] as unknown[])
vi.mock('../../../../utils/logger.js', () => { const log = (...args: unknown[]) => { logs.push(args) }; return { logger: { info: log, warn: log, error: log, debug: log } } })
/** Two Meta apps, one secret each. The check of the signature is the real one. */
const SECRETS = vi.hoisted(() => ({ 'meta-main': ['1111111111', 'secret-of-the-first-test-app'], 'meta-second': ['2222222222', 'secret-of-the-second-test-app'] }) as Record<string, [string, string]>)
vi.mock('../../../cx/token.service.js', async (original) => {
  const { metaWebhookSignatureOk } = await import('../../../cx/connectors/meta/webhook-signature.js')
  return { ...(await original<object>()), metaStoredAppId: async (id: string) => SECRETS[id][0], metaWebhookSignatureCheck: async (id: string, _app: string, raw: Buffer, header: string) => (metaWebhookSignatureOk(raw, header, SECRETS[id][1]) ? 'match' : 'mismatch') }
})

import Fastify, { type FastifyInstance } from 'fastify'
import whatsAppWebhookRoutes from '../../../../routes/whatsapp-webhooks.routes.js'
import { connectMeta } from '../../../../test-support/fake-meta.js'
import { claimInbound, runWithInboundClaim } from '../../../cx/ingress/claims.js'
import { inboundHandlerFor } from '../../../cx/ingress/handlers.js'
import { changeSource } from '../source-store.js'
import { readSources } from '../../source-read.js'
import { threadDetail } from '../../thread-read.js'
import { queueSend } from '../../send.service.js'
import { setUpWhatsApp, verifyWordOf } from './whatsapp-setup.js'

const SECOND = 'test_messages_whatsapp_second'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const NUMBER = { display_phone_number: '39 06 0000000', phone_number_id: '106540352242922' }
const now = Math.floor(Date.now() / 1000)
let app: FastifyInstance
let n = 0

const text = (body: string, more: object = {}) => ({ from: '390000000001', id: `wamid.${++n}`, timestamp: String(now - 60), type: 'text', text: { body }, ...more })
const delivery = (messages: object[], more: { field?: string; contacts?: object[]; metadata?: object } = {}) => ({
  object: 'whatsapp_business_account', entry: [{ id: '102290129340398', changes: [{ field: more.field ?? 'messages', value: { messaging_product: 'whatsapp', metadata: more.metadata ?? NUMBER, contacts: more.contacts ?? [{ profile: { name: 'Test Rider' }, wa_id: '390000000001' }], [more.field === 'smb_message_echoes' ? 'message_echoes' : 'messages']: messages } }] }],
})
const doorOf = async (workspaceId = LEGACY_WORKSPACE_ID, connectionId = 'meta-main') => inside(async () => { const id = await setUpWhatsApp({ connectionId, number: '+39 06 0000000' }, 'test-user'); return (await db().messageSource.findUniqueOrThrow({ where: { id } })).address! }, workspaceId)
const post = (door: string, body: object | string, secret = SECRETS['meta-main'][1]) => {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  return app.inject({ method: 'POST', url: `/webhooks/whatsapp/${door}`, payload: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` } })
}
const chats = (workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().buyerThread.findMany({ where: { channel: 'WHATSAPP' }, orderBy: { createdAt: 'asc' }, include: { messages: { orderBy: { channelAt: 'asc' } } } }), workspaceId)
/** Nothing may be deleted from the ledger, not even here: a test sees only the rows of its own time. */
let earlier: string[] = []
const ledger = () => inside(() => db().webhookEvent.findMany({ where: { channel: 'WHATSAPP', id: { notIn: earlier } }, orderBy: { createdAt: 'asc' } }))

beforeAll(async () => {
  vi.stubEnv('NEXUS_PUBLIC_API_URL', 'https://api.example.test')
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-messages-whatsapp' } })
  await inside(() => connectMeta(db() as never, { id: 'meta-main', authStatus: 'connected', pageId: '100000000000001' }))
  await inside(() => connectMeta(db() as never, { id: 'meta-second', authStatus: 'connected' }), SECOND)
  app = Fastify()
  await app.register(whatsAppWebhookRoutes)
}, 180_000)
beforeEach(async () => {
  logs.length = 0
  vi.stubEnv('NEXUS_ENABLE_META_MESSAGES_READ', '')
  for (const workspace of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => { await db().buyerThread.deleteMany(); await db().messageSource.deleteMany() }, workspace)
  earlier = []
  earlier = (await ledger()).map((row) => row.id)
})
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 30_000)

describe('the set-up', () => {
  it('one press makes one door that nobody can guess; the page shows the address and the word, and never as a mail address', async () => {
    const before = (await inside(() => readSources())).sources.find((s) => s.kind === 'WHATSAPP_API')!
    expect(before).toMatchObject({ id: 'new:WHATSAPP_API:meta-main:-', action: { kind: 'SETUP', held: null } })
    const door = await doorOf()
    expect([await doorOf(), /^wa-[a-f0-9]{32}$/.test(door)]).toEqual([door, true])
    const { sources, band } = await inside(() => readSources())
    const row = sources.find((s) => s.kind === 'WHATSAPP_API')!
    expect(row.steps!.slice(0, 2).map((s) => s.copy)).toEqual([`https://api.example.test/webhooks/whatsapp/${door}`, verifyWordOf(door)])
    expect(row.address).toBeNull()
    expect(band.map((h) => h.name)).toContain('WhatsApp')
  })

  it('Meta’s question is answered only for the right address and the right word; the page notes that Meta knows it', async () => {
    const door = await doorOf()
    const ask = (address: string, word: string) => app.inject({ method: 'GET', url: `/webhooks/whatsapp/${address}?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${word}` })
    expect((await ask(door, 'wrong')).statusCode).toBe(403)
    expect((await ask(`wa-${'0'.repeat(32)}`, verifyWordOf(door))).statusCode).toBe(403)
    const good = await ask(door, verifyWordOf(door))
    expect([good.statusCode, good.body, good.headers['content-type']]).toEqual([200, '1158201444', expect.stringMatching(/^text\/plain/)])
    const row = (await inside(() => readSources())).sources.find((s) => s.kind === 'WHATSAPP_API')!
    expect(row.steps!.map((s) => s.done)).toEqual([true, true, false, false])
  })
})

describe('a message', () => {
  it('comes into a chat of its person, and nothing of it stays behind in the ledger', async () => {
    const door = await doorOf()
    expect((await post(door, delivery([text('Avete la L?')]))).json()).toEqual({ received: true, used: 1 })
    await post(door, delivery([text('È per domani', { timestamp: String(now - 30) })]))
    const [row, ...more] = await chats()
    expect(more).toEqual([])
    expect(row).toMatchObject({ kind: 'BUYER', state: 'TO_ANSWER', buyerName: 'Test Rider', replyTo: '390000000001', clockKind: 'GOAL', unread: 2 })
    expect(row.messages.map((m) => [m.direction, m.body])).toEqual([['IN', 'Avete la L?'], ['IN', 'È per domani']])
    expect(row.threadKey).not.toContain('390000000001')
    const rows = await ledger()
    expect(rows.map((r) => [r.status, r.payload, r.rawBody, r.signatureOk])).toEqual([['done', null, null, true], ['done', null, null, true]])
    expect(JSON.stringify([rows, logs])).not.toMatch(/390000000001|Avete|Rider/)
    const detail = await inside(() => threadDetail(row.id, { viewer: null }))
    expect(detail!.composer).toMatchObject({ copyOnly: true, held: null, open: { url: 'https://wa.me/390000000001' } })
    expect((await inside(() => readSources())).sources.find((s) => s.kind === 'WHATSAPP_API')).toMatchObject({ health: { tone: 'success' }, why: null })
  })

  it('sent again by Meta it stays one message; two in one delivery are two', async () => {
    const door = await doorOf()
    const body = delivery([text('Eins'), text('Zwei')])
    await Promise.all([post(door, body), post(door, body)])
    await post(door, body)
    expect((await chats())[0].messages.map((m) => m.body).sort()).toEqual(['Eins', 'Zwei'])
    expect(await ledger()).toHaveLength(2)
  })

  it('what we write in the WhatsApp Business app stands at the right, and the chat waits for the buyer', async () => {
    const door = await doorOf()
    await post(door, delivery([text('Avete la L?')]))
    await post(door, delivery([{ from: '39060000000', to: '390000000001', id: `wamid.${++n}`, timestamp: String(now - 10), type: 'text', text: { body: 'Sì, certo.' } }], { field: 'smb_message_echoes', contacts: [] }))
    const [row, ...more] = await chats()
    expect(more).toEqual([])
    expect(row).toMatchObject({ state: 'WAITING', unread: 0 })
    expect(row.messages.map((m) => [m.direction, m.status, m.body])).toEqual([['IN', 'RECEIVED', 'Avete la L?'], ['OUT', 'SENT', 'Sì, certo.']])
  })

  it('an answer copied from Nexus and pasted there is one message, and “Did you send it?” is answered by WhatsApp', async () => {
    const door = await doorOf()
    await post(door, delivery([text('Avete la L?')]))
    const [before] = await chats()
    await inside(() => queueSend(before.id, { text: 'Sì, la L è qui.', language: 'it', seenMessageId: before.messages[0].id }, { actor: 'test-user', sendKey: `copy-${++n}`, via: 'app' }))
    expect((await chats())[0]).toMatchObject({ state: 'TO_ANSWER', messages: [{}, { status: 'DRAFT', errorCode: 'COPIED' }] })
    await post(door, delivery([{ from: '39060000000', to: '390000000001', id: `wamid.${++n}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Sì, la L è qui.' } }], { field: 'smb_message_echoes', contacts: [] }))
    const [row] = await chats()
    expect(row).toMatchObject({ state: 'WAITING' })
    expect(row.messages.map((m) => [m.direction, m.status, m.via, m.body])).toEqual([['IN', 'RECEIVED', expect.anything(), 'Avete la L?'], ['OUT', 'SENT', 'copied', 'Sì, la L è qui.']])
  })

  it('a person who hides the number later stays in the same chat; one who hid it from the start has a chat too', async () => {
    const door = await doorOf()
    await post(door, delivery([text('Prima', { from_user_id: 'IT.111' })], { contacts: [{ profile: { name: 'Test Rider' }, wa_id: '390000000001', user_id: 'IT.111' }] }))
    const { from: _gone, ...hidden } = text('Poi', { from_user_id: 'IT.111', timestamp: String(now - 20) }) as { from: string }
    await post(door, delivery([hidden], { contacts: [{ profile: { name: 'Test Rider', username: 'rider1' }, user_id: 'IT.111' }] }))
    const { from: _never, ...other } = text('Nuovo', { from_user_id: 'IT.222' }) as { from: string }
    await post(door, delivery([other], { contacts: [{ profile: { username: 'rider2' }, user_id: 'IT.222' }] }))
    expect((await chats()).map((c) => [c.buyerName, c.replyTo, c.messages.length])).toEqual([['Test Rider', '390000000001', 2], ['rider2', null, 1]])
  })

  it('pictures, reactions and kinds nobody knows: words in every case; a reaction starts no clock', async () => {
    const door = await doorOf()
    const kind = (type: string, body: object, ago: number) => ({ from: '390000000001', id: `wamid.${++n}`, timestamp: String(now - ago), type, [type]: body })
    await post(door, delivery([kind('reaction', { message_id: 'wamid.0', emoji: '👍' }, 50)]))
    expect((await chats())[0]).toMatchObject({ state: 'DONE', answerBy: null })
    await post(door, delivery([kind('image', { id: '9', mime_type: 'image/jpeg', caption: 'Questa?' }, 40), kind('button', { text: 'Sì', payload: 'YES' }, 30), kind('something_new', {}, 20), kind('reaction', { message_id: 'wamid.0' }, 10)]))
    expect((await chats())[0].messages.map((m) => m.body)).toEqual(['(They reacted: 👍)', '(Photo. Open WhatsApp to see it.)\nQuesta?', 'Sì', '(A message that WhatsApp does not give to a program. Open WhatsApp to see it.)'])
  })

  it('states of messages and other fields are heard, and nothing is kept', async () => {
    const door = await doorOf()
    const states = { object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value: { metadata: NUMBER, statuses: [{ id: 'wamid.x', status: 'read', recipient_id: '390000000001' }] } }, { field: 'account_update', value: {} }] }] }
    expect((await post(door, states)).json()).toEqual({ received: true, used: 0 })
    expect(await ledger()).toEqual([])
  })
})

describe('who may come in', () => {
  it('🔴 a wrong signature: nothing is read or kept of the words, and the page says where to look; the next good message clears it', async () => {
    const door = await doorOf()
    const answer = await post(door, delivery([text('GEHEIM')]), 'another-secret')
    expect(answer.statusCode).toBe(401)
    expect(await chats()).toEqual([])
    expect(JSON.stringify([await ledger(), logs])).not.toContain('GEHEIM')
    const red = async () => (await inside(() => readSources())).sources.find((s) => s.kind === 'WHATSAPP_API')!
    expect(await red()).toMatchObject({ health: { tone: 'danger', words: 'Wrong app secret' }, why: expect.stringContaining('app secret') })
    await post(door, delivery([text('Ciao')]))
    expect(await red()).toMatchObject({ health: { tone: 'success' } })
  })

  it('🔴 two businesses: the address decides whose chat it is, and the app of the other one opens nothing', async () => {
    const [mine, theirs] = [await doorOf(), await doorOf(SECOND, 'meta-second')]
    await post(mine, delivery([text('An die erste')]))
    await post(theirs, delivery([text('An die zweite')]), SECRETS['meta-second'][1])
    expect((await post(theirs, delivery([text('Falsche Tür')]))).statusCode).toBe(401)
    expect([(await chats()).flatMap((c) => c.messages.map((m) => m.body)), (await chats(SECOND)).flatMap((c) => c.messages.map((m) => m.body))]).toEqual([['An die erste'], ['An die zweite']])
  })

  it('🔴 one Meta app for two businesses: Meta tells one address of both numbers, and only our own number comes in', async () => {
    const door = await doorOf()
    const other = { metadata: { display_phone_number: '+39 02 1111222', phone_number_id: '206540352242922' } }
    expect((await post(door, delivery([text('Für die andere Firma')], other))).json()).toEqual({ received: true, used: 0 })
    expect([await chats(), await ledger(), JSON.stringify(logs)]).toEqual([[], [], expect.not.stringMatching(/andere|1111222/)])
    const look = async () => (await inside(() => readSources())).sources.find((s) => s.kind === 'WHATSAPP_API')!
    expect(JSON.stringify(await look())).toContain('it ends with 222')
    await post(door, delivery([text('Für uns')]))
    await post(door, delivery([text('Wieder für die andere')], other))
    expect((await chats()).flatMap((c) => c.messages.map((m) => m.body))).toEqual(['Für uns'])
    expect(await look()).toMatchObject({ place: '+39060000000', health: { tone: 'success' } })
    // A new number: from then on only that one counts.
    await inside(async () => changeSource((await look()).id, { sendingAddress: '0039 02 1111222' }, 'test-user'))
    await post(door, delivery([text('Alte Nummer')])); await post(door, delivery([text('Neue Nummer')], other))
    expect((await chats()).flatMap((c) => c.messages.map((m) => m.body)).sort()).toEqual(['Für uns', 'Neue Nummer'])
  })
  it('a number without its country, or none, sets nothing up', async () => {
    for (const number of [undefined, '', '06 0000000', '+39', 'my phone']) await expect(inside(() => setUpWhatsApp({ connectionId: 'meta-main', number }, 'test-user'))).rejects.toMatchObject({ code: 'BAD_INPUT' })
    expect(await inside(() => db().messageSource.count({ where: { kind: 'WHATSAPP_API' } }))).toBe(0)
  })

  it('an address nobody has, or one that a person switched off: Meta hears "not here" and tries again later', async () => {
    const door = await doorOf()
    expect((await post(`wa-${'0'.repeat(32)}`, delivery([text('x')]))).statusCode).toBe(404)
    const [source] = await inside(() => db().messageSource.findMany({ where: { kind: 'WHATSAPP_API' } }))
    await inside(() => changeSource(source.id, { isOn: false }, 'test-user'))
    expect((await post(door, delivery([text('x')]))).statusCode).toBe(404)
  })
})

it('switched off on the server a message waits, is handled by the retry when it is on again, and is forgotten after 7 days', async () => {
  const door = await doorOf()
  vi.stubEnv('NEXUS_ENABLE_META_MESSAGES_READ', '0')
  await post(door, delivery([text('Wartet')]))
  const [waiting] = await ledger()
  expect(waiting).toMatchObject({ status: 'failed', attempts: 0, lastError: expect.stringContaining('switched off') })
  expect(await chats()).toEqual([])
  const again = async () => {
    await inside(() => db().webhookEvent.update({ where: { id: waiting.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }))
    const claim = (await inside(() => claimInbound(waiting.id)))!
    const handler = (await inboundHandlerFor('WHATSAPP', 'message'))!
    await inside(() => runWithInboundClaim(claim, (row) => handler(row.payload)))
  }
  await inside(() => db().webhookEvent.update({ where: { id: waiting.id }, data: { payload: { ...(waiting.payload as object), receivedAt: new Date(Date.now() - 8 * 86_400_000).toISOString() } } }))
  await again()
  expect([(await ledger())[0].status, (await ledger())[0].payload, await chats()]).toEqual(['done', null, []])
  vi.stubEnv('NEXUS_ENABLE_META_MESSAGES_READ', '')
  await inside(() => db().webhookEvent.update({ where: { id: waiting.id }, data: { status: 'pending', attempts: 0, isProcessed: false, payload: waiting.payload as never } }))
  await again()
  expect((await chats())[0].messages.map((m) => m.body)).toEqual(['Wartet'])
})
