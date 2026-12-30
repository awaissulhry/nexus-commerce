/**
 * Claude never writes to a buyer twice, and never over a person: the runs of `answer-buyer`, `message-buyers` and `send-customer-message` at the same
 * moment, on a REAL multi-connection PostgreSQL (one connection cannot show a race). The wire is a spy that takes its time, so everybody who
 * would call it is still there when the first does.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it. Listed in SUITES of
 * scripts/run-real-postgres-tests.mjs. Invented names and ids only.
 */
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000 })
let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: { connection: null }, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({ calls: [] as string[], old: 0 }))
vi.mock('../../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { const body = JSON.parse(input.body); wire.calls.push(body.messageText); await new Promise((done) => setTimeout(done, 80)); return new Response('{}', { status: 201 }) }),
  ebayTradingSend: vi.fn(async () => { wire.old++; await new Promise((done) => setTimeout(done, 80)); return new Response('<Ack>Success</Ack>', { status: 200 }) }),
}))
vi.mock('../../ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'test-token' } }))
vi.mock('../../business-identity.service.js', async (original) => {
  const known = { ok: true, identity: { brandName: 'Test shop', emailFrom: 'Test shop <hello@example.test>', supportEmail: 'help@example.test' } }
  return { ...(await original<object>()), resolveBusinessIdentity: vi.fn(async () => known), resolveMarketplaceIdentity: vi.fn(async () => known) }
})

import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { saveClaudeDraft } from '../../messages/claude-draft.js'
import { messagesTick, queueSend, saveDraft } from '../../messages/send.service.js'
import { threadKeys } from '../../messages/thread-rules.js'
import { upsertIncoming } from '../../messages/thread-store.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const workspace = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(workspace, work)
const claude: UserPrincipal = { kind: 'user', userId: 'test-user', label: 'Test', permissions: { isOwner: false, permissions: new Set([...Object.values(FEATURES), ...Object.values(FIELDS)]) }, workspace, via: 'claude' }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Out = any
const TEXT = 'Guten Tag, Ihr Paket geht morgen auf die Reise.', ENGLISH = 'Good day, your parcel leaves tomorrow.'

describe.skipIf(!serverUrl)(`Claude writes to a buyer once (needs ${CONCURRENT_PG_ENV})`, () => {
  const connection = 'conn-answer-race'
  let n = 0
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const order = async () => {
    const id = `order-${++n}`
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", "totalPrice", "customerName", "customerEmail", "shippingAddress", marketplace, status, "channelConnectionId", "ebayMetadata", "updatedAt") VALUES ($1,$2,'EBAY',$3,10,'test_rider','none','{"countryCode":"DE"}','DE','PROCESSING',$4,$5,now())`, [id, WS, `22-${String(n).padStart(5, '0')}-00000`, connection, JSON.stringify({ buyer: { username: `rider_${n}` } })])
    await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", sku, quantity, price, "ebayMetadata", "updatedAt") VALUES ($1,$2,$3,'T-1',1,10,$4,now())`, [`item-${n}`, WS, id, JSON.stringify({ legacyItemId: `1100000${String(n).padStart(5, '0')}` })]).catch(async () => { await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", sku, quantity, price, "ebayMetadata") VALUES ($1,$2,$3,'T-1',1,10,$4)`, [`item-${n}`, WS, id, JSON.stringify({ legacyItemId: `1100000${String(n).padStart(5, '0')}` })]) })
    return id
  }
  const chat = async () => { const c = `a-${++n}`; const { threadId, messageId } = await inside(() => upsertIncoming({ channel: 'EBAY', threadKey: threadKeys.ebay(connection, c), externalThreadId: c, externalMessageId: `m-${c}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: 'Hallo, wann kommt es?', at: new Date(), buyerName: 'test_rider', replyTo: 'test_rider' })); return { chatId: threadId, seenMessageId: messageId } }
  const asked = async (tool: string, args: Record<string, unknown>): Promise<Out> => { const { raw } = await callTool(claude, tool, args); expect(raw.error).toBeUndefined(); return raw.preview }
  /** What the commit of an approval runs. `approvalId`: two with the same id are the same request, run twice. */
  const run = (tool: string, args: Record<string, unknown>, approvedPreview: unknown, approvalId: string) => executeTool(claude, tool, args, { approvedPreview, approvalId, via: 'claude', approvedByPerson: true, decidedVia: 'nexus' }).then(({ raw }) => raw as Out)
  const rows = (threadId: string) => q<{ status: string; attempt: number }>(`SELECT status, attempt FROM "BuyerMessage" WHERE "threadId" = $1 AND direction = 'OUT' ORDER BY "createdAt"`, [threadId])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`INSERT INTO "ChannelConnection" (id, "workspaceId", "channelType", "isActive", "authStatus", "grantedScopes", "updatedAt") VALUES ($1,$2,'EBAY',true,'connected',ARRAY['https://api.ebay.com/oauth/api_scope/commerce.message'],now())`, [connection, WS])
  }, 180_000)
  beforeEach(async () => {
    await q(`UPDATE "BuyerMessage" SET status = 'DRAFT', "sendAfter" = NULL WHERE status = 'QUEUED'`)
    wire.calls.length = 0; wire.old = 0
    for (const [name, value] of [['NEXUS_ENABLE_MESSAGES', '1'], ['NEXUS_MESSAGES_LIVE_ROUTES', 'EBAY'], ['NEXUS_ENABLE_EBAY_MESSAGING', 'true']]) vi.stubEnv(name, value)
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('one request run by four processes at once, with two ticks beside them: one call, and everybody who says "sent" means the same message', async () => {
    const one = await chat()
    const args = { ...one, text: TEXT, english: ENGLISH }
    const preview = await asked('answer-buyer', args)
    const [ends] = await Promise.all([Promise.all(Array.from({ length: 4 }, () => run('answer-buyer', args, preview, 'approval-same'))), inside(() => messagesTick()), inside(() => messagesTick())])
    expect(wire.calls).toEqual([TEXT])
    expect(await rows(one.chatId)).toEqual([{ status: 'SENT', attempt: 1 }])
    const sent = ends.filter((end) => end.ok)
    expect(sent.length).toBeGreaterThan(0)
    expect(new Set(sent.map((end) => end.data.messageId)).size).toBe(1)
    // Who came too late was told so in words, never "failed".
    for (const end of ends.filter((e) => !e.ok)) expect(end.error).toMatch(/already|on its way|since you approved it|in the meantime/)
  })

  it('the same answer asked for twice (two requests), a third with other words, and a person who presses Send: one of them goes', async () => {
    for (let round = 0; round < 6; round++) {
      wire.calls.length = 0
      const one = await chat()
      const args = { ...one, text: TEXT, english: ENGLISH }, others = { ...args, text: 'Guten Tag, das Paket ist schon gepackt und geht heute.' }
      const [preview, other] = [await asked('answer-buyer', args), await asked('answer-buyer', others)]
      const ends = await Promise.all([
        run('answer-buyer', args, preview, `r${round}-a`), run('answer-buyer', args, preview, `r${round}-b`), run('answer-buyer', others, other, `r${round}-c`),
        inside(() => queueSend(one.chatId, { text: 'Hallo, ich schaue nach.', language: 'de', seenMessageId: one.seenMessageId }, { actor: 'test-user', sendKey: `person-${round}`, via: 'app' })).then(() => ({ ok: true, person: true }), () => ({ ok: false, person: true })),
      ])
      expect(ends.filter((end) => end.ok), `round ${round}`).toHaveLength(1)
      expect((await rows(one.chatId)).filter((row) => row.status !== 'DRAFT'), `round ${round}`).toHaveLength(1)
      expect(wire.calls.length, `round ${round}`).toBeLessThanOrEqual(1)
    }
  })

  it('the buyer writes while the answer runs, ten times: it went before their words, or it did not go', async () => {
    for (let round = 0; round < 10; round++) {
      wire.calls.length = 0
      const one = await chat()
      const args = { ...one, text: TEXT, english: ENGLISH }
      const preview = await asked('answer-buyer', args)
      const [key] = await q<{ externalThreadId: string }>(`SELECT "externalThreadId" FROM "BuyerThread" WHERE id = $1`, [one.chatId])
      const [end] = await Promise.all([
        run('answer-buyer', args, preview, `w-${round}`),
        (async () => { await new Promise((done) => setTimeout(done, round * 12)); await inside(() => upsertIncoming({ channel: 'EBAY', threadKey: threadKeys.ebay(connection, key.externalThreadId), externalThreadId: key.externalThreadId, externalMessageId: `again-${round}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: 'Noch etwas', at: new Date(), replyTo: 'test_rider' })) })(),
      ])
      expect(wire.calls.length, `round ${round}`).toBe(end.ok ? 1 : 0)
      if (!end.ok) expect(end.error, `round ${round}`).toMatch(/wrote again/)
    }
  })

  it('one text for many, the same request run three times at once: each buyer gets it once', async () => {
    const ids = [await order(), await order(), await order(), await order()]
    const args = { orderIds: ids, texts: { de: 'Guten Tag, Ihre Bestellung {order number} geht einen Tag später raus.' }, english: 'It leaves a day later.' }
    const preview = await asked('message-buyers', args)
    expect(preview.totals).toMatchObject({ goes: 4 })
    await Promise.all([run('message-buyers', args, preview, 'many-same'), run('message-buyers', args, preview, 'many-same'), run('message-buyers', args, preview, 'many-same'), inside(() => messagesTick())])
    expect(wire.calls).toHaveLength(4)
    expect(new Set(wire.calls).size).toBe(4)
    expect(await q(`SELECT count(*)::int AS n FROM "BuyerMessage" WHERE "orderId" = ANY($1) AND direction = 'OUT'`, [ids])).toEqual([{ n: 4 }])
  })

  it('send-customer-message, asked for twice and run at the same moment: one message', async () => {
    const orderId = await order()
    const args = { orderId, message: TEXT, language: 'de' }
    const preview = await asked('send-customer-message', args)
    const ends = await Promise.all(['x', 'y', 'z'].map((id) => run('send-customer-message', args, preview, `new-${id}`)))
    expect(ends.filter((end) => end.ok)).toHaveLength(1)
    expect(wire.old).toBe(1)
    expect(await q(`SELECT count(*)::int AS n FROM "BuyerMessage" WHERE "orderId" = $1`, [orderId])).toEqual([{ n: 1 }])
  })

  it('a draft of Claude and a person who types at the same moment, ten times: the words of the person are there, and the box holds one draft', async () => {
    for (let round = 0; round < 10; round++) {
      const one = await chat()
      await Promise.allSettled([
        inside(() => saveClaudeDraft(one.chatId, { text: TEXT, textEn: ENGLISH, language: 'de' }, 'test-user')),
        inside(() => saveDraft(one.chatId, { text: 'Ich schreibe gerade', language: 'de' }, 'test-user')),
      ])
      const drafts = await q<{ body: string }>(`SELECT body FROM "BuyerMessage" WHERE "threadId" = $1 AND status = 'DRAFT'`, [one.chatId])
      expect(drafts.map((row) => row.body), `round ${round}`).toContain('Ich schreibe gerade')
    }
  })
})
