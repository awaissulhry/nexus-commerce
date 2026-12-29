/**
 * Messages › Instagram, Messenger, WhatsApp — two runners at the same moment, on a REAL multi-connection PostgreSQL (one connection cannot
 * show a race). Every message comes in once, every answer leaves once.
 *
 *   read      two processes read the same Page at once, while a person opens the chat · an answer comes back while it is being sent
 *   WhatsApp  Meta sends the same delivery five times at once
 *   send      four workers and the tick on one answer: one call to Meta
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it. Listed in SUITES of
 * scripts/run-real-postgres-tests.mjs. Invented names and numbers only; Meta is made up (test-support/fake-meta.ts).
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), buyerMessageSendQueue: {}, redis: { connection: null } }))
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
vi.mock('../../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../gateway/gateway.js', async (original) => ({
  ...(await original<object>()),
  // Meta takes its time, so everybody who would write is still there when the first does.
  gatewayCall: async (req: never) => { const answer = await (await import('../../test-support/fake-meta.js')).fakeMetaCall(req); await new Promise((done) => setTimeout(done, 40)); return answer },
}))
const SECRET = vi.hoisted(() => 'a-made-up-app-secret-for-tests')
vi.mock('../cx/token.service.js', async (original) => {
  const { metaWebhookSignatureOk } = await import('../cx/connectors/meta/webhook-signature.js')
  return { ...(await original<object>()), metaStoredAppId: async () => '1111111111', metaWebhookSignatureCheck: async (_id: string, _app: string, raw: Buffer, header: string) => (metaWebhookSignatureOk(raw, header, SECRET) ? 'match' : 'mismatch') }
})

import { fakeMeta, type FakeMetaChat } from '../../test-support/fake-meta.js'
import { deliver, messagesTick, queueSend } from './send.service.js'
import { ensureMetaSources } from './sources/meta-accounts.js'
import { forgetReadChats, readMetaChat, syncMeta } from './sources/meta-read.js'
import { receiveWhatsApp, whatsAppDoor } from './sources/whatsapp/receive-whatsapp.js'
import { setUpWhatsApp } from './sources/whatsapp/whatsapp-setup.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const PAGE = '100000000000001', RIDER = { id: '7001000000000001', name: 'Test Rider' }, US = { id: PAGE, name: 'Test Riders' }

describe.skipIf(!serverUrl)(`Meta at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  let n = 0
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const talk = (lines: ['buyer' | 'us', number, string][]): FakeMetaChat => ({ id: `t_${++n}`, platform: 'messenger', pageId: PAGE, people: [US, { ...RIDER, id: `700${n}` }], messages: lines.map(([who, minutes, message], i) => ({ id: `m_${n}_${i}`, created_time: new Date(Date.now() - minutes * 60_000).toISOString(), from: who === 'us' ? US : { ...RIDER, id: `700${n}` }, message })) })
  /** Another process: it knows nothing of what the first one read. */
  const run = async () => { for (const source of await ensureMetaSources()) { forgetReadChats(); await syncMeta(source) } }
  const rows = (chat: string) => q<{ direction: string; status: string; body: string }>(`SELECT m.direction, m.status, m.body FROM "BuyerMessage" m JOIN "BuyerThread" t ON t.id = m."threadId" WHERE t."externalThreadId" = $1 ORDER BY m."channelAt", m.id`, [chat])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    vi.stubEnv('NEXUS_PUBLIC_API_URL', 'https://api.example.test')
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`INSERT INTO "ChannelConnection" (id, "workspaceId", "channelType", "isActive", "authStatus", "grantedScopes", "updatedAt") VALUES ('meta-race',$1,'META',true,'connected',ARRAY['pages_messaging','pages_manage_metadata','pages_read_engagement'],now())`, [WS])
    await q(`INSERT INTO "MetaAccountLink" (id, "workspaceId", "connectionId", product, "externalId", label, "selectedByUserId", "updatedAt") VALUES ('link-race',$1,'meta-race','PAGE',$2,'Test Riders','test',now())`, [WS, PAGE])
    await q(`INSERT INTO "MessageSettings" ("workspaceId", id, ways, "updatedAt") VALUES ($1,'settings-race','{"MESSENGER":{"on":true,"at":"2020-01-01T00:00:00.000Z","by":"test"}}',now())`, [WS])
  }, 180_000)
  beforeEach(() => fakeMeta.reset())
  afterAll(async () => {
    vi.unstubAllEnvs()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('three processes read the same Page at once: one row of the account, one chat each, every message once', async () => {
    fakeMeta.chats = [talk([['buyer', 9, 'Eins'], ['us', 8, 'Zwei'], ['buyer', 7, 'Drei']]), talk([['buyer', 5, 'Ciao']])]
    const ended = await Promise.allSettled([inside(run), inside(run), inside(run)])
    expect(ended.map((e) => e.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled'])
    expect((await rows('t_1')).map((m) => m.body)).toEqual(['Eins', 'Zwei', 'Drei'])
    expect(await rows('t_2')).toHaveLength(1)
    expect(await q(`SELECT unread FROM "BuyerThread" WHERE "externalThreadId" = 't_2'`)).toEqual([{ unread: 1 }])
    expect(await q(`SELECT count(*)::int AS n FROM "MessageSource" WHERE kind = 'MESSENGER_API'`)).toEqual([{ n: 1 }])
  })

  it('an answer that leaves while the chat is read, by four workers and the tick: one call, one message', async () => {
    fakeMeta.chats = [talk([['buyer', 9, 'Is it warm?']])]
    await inside(run)
    const [chat] = await q<{ id: string; seen: string; name: string }>(`SELECT t.id, m.id AS seen, t."externalThreadId" AS name FROM "BuyerThread" t JOIN "BuyerMessage" m ON m."threadId" = t.id WHERE t."externalThreadId" = $1`, [fakeMeta.chats[0].id])
    const { messageId } = await inside(() => queueSend(chat.id, { text: 'Yes, very.', language: 'en', seenMessageId: chat.seen }, { actor: 'test-user', sendKey: 'meta-crowd', via: 'app' }))
    await q(`UPDATE "BuyerMessage" SET "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = $1`, [messageId])
    await Promise.allSettled([...Array.from({ length: 4 }, () => inside(() => deliver(messageId))), inside(() => messagesTick()), ...[30, 60, 90].map((ms) => inside(async () => { await new Promise((done) => setTimeout(done, ms)); await readMetaChat(chat.id) }))])
    await inside(() => readMetaChat(chat.id))
    expect(fakeMeta.sent()).toHaveLength(1)
    expect((await rows(chat.name)).map((m) => [m.direction, m.status, m.body])).toEqual([['IN', 'RECEIVED', 'Is it warm?'], ['OUT', 'SENT', 'Yes, very.']])
  })

  it('Meta sends the same WhatsApp delivery five times at once: one chat, each message once, nothing left in the ledger', async () => {
    const id = await inside(() => setUpWhatsApp({ connectionId: 'meta-race', number: '+39 06 0000000' }, 'test'))
    const [{ address }] = await q<{ address: string }>(`SELECT address FROM "MessageSource" WHERE id = $1`, [id])
    const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value: { metadata: { display_phone_number: '39 06 0000000', phone_number_id: '106' }, contacts: [{ profile: { name: 'Test Rider' }, wa_id: '390000000001' }], messages: ['Eins', 'Zwei'].map((body, i) => ({ from: '390000000001', id: `wamid.${i}`, timestamp: String(Math.floor(Date.now() / 1000) - 10 + i), type: 'text', text: { body } })) } }] }] }))
    const signature = `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`
    const answers = await Promise.all(Array.from({ length: 5 }, async () => receiveWhatsApp((await whatsAppDoor(address))!, raw, signature)))
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200])
    expect(await q(`SELECT t.unread, count(m.id)::int AS messages FROM "BuyerThread" t JOIN "BuyerMessage" m ON m."threadId" = t.id WHERE t.channel = 'WHATSAPP' GROUP BY t.id, t.unread`)).toEqual([{ unread: 2, messages: 2 }])
    expect(await q(`SELECT status, payload FROM "WebhookEvent" WHERE channel = 'WHATSAPP'`)).toEqual([{ status: 'done', payload: null }, { status: 'done', payload: null }])
  })
})
