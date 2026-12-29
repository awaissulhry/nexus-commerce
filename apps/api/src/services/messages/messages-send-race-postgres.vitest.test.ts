/**
 * Messages — nothing goes out twice and nothing comes in twice, on a REAL multi-connection PostgreSQL (one connection cannot
 * show a race). The wire is a spy that takes its time, so everybody who would call it is still there when the first does.
 *
 *   send   the same press twice · two people press Send in one chat · four workers and the tick on one message · Undo against
 *          the claim at the same moment · a process that died in the middle
 *   in     one message read by five readers at once · one order, five doors that make its chat
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it. Listed in SUITES of
 * scripts/run-real-postgres-tests.mjs. Invented names and ids only.
 */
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
const wire = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { wire.calls.push(JSON.parse(input.body).messageText); await new Promise((done) => setTimeout(done, 60)); return new Response('{}', { status: 201 }) }),
}))

import { deliver, messagesTick, queueSend, undoSend } from './send.service.js'
import { threadKeys } from './thread-rules.js'
import { ensureThreadForOrder, upsertIncoming } from './thread-store.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const settled = async <T>(works: (() => Promise<T>)[]) => Promise.allSettled(works.map((work) => inside(work)))
const good = <T>(results: PromiseSettledResult<T>[]) => results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
const codes = (results: PromiseSettledResult<unknown>[]) => results.flatMap((r) => (r.status === 'rejected' ? [(r.reason as { code?: string }).code ?? String(r.reason)] : []))

describe.skipIf(!serverUrl)(`Messages at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  const connection = 'conn-race'
  let n = 0
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const incoming = (conversation: string, id: string) => ({ channel: 'EBAY', threadKey: threadKeys.ebay(connection, conversation), externalThreadId: conversation, externalMessageId: id, connectionId: connection, from: 'BUYER' as const, route: 'EBAY', body: 'Hallo, passt die Größe?', at: new Date(), buyerName: 'test_rider', replyTo: 'test_rider' })
  const chat = async () => { const c = `c-${++n}`; const { threadId, messageId } = await inside(() => upsertIncoming(incoming(c, `m-${c}`))); return { threadId, seen: messageId } }
  const press = ({ threadId, seen }: { threadId: string; seen: string }, key: string, text = `Hallo, ja, sie passt (${key}).`) => () => queueSend(threadId, { text, language: 'de', seenMessageId: seen }, { actor: 'test-user', sendKey: key, via: 'app' })
  const rows = (threadId: string) => q<{ id: string; status: string; attempt: number }>(`SELECT id, status, attempt FROM "BuyerMessage" WHERE "threadId" = $1 AND direction = 'OUT' ORDER BY "createdAt"`, [threadId])
  const due = (id: string) => q(`UPDATE "BuyerMessage" SET "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = $1`, [id])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`INSERT INTO "ChannelConnection" (id, "workspaceId", "channelType", "isActive", "authStatus", "grantedScopes", "updatedAt") VALUES ($1,$2,'EBAY',true,'connected',ARRAY['https://api.ebay.com/oauth/api_scope/commerce.message'],now())`, [connection, WS])
  }, 180_000)
  beforeEach(async () => {
    // Answers of the test before still wait their 10 seconds: on a slow machine the ticks of a later test would carry them.
    await q(`UPDATE "BuyerMessage" SET status = 'DRAFT', "sendAfter" = NULL WHERE status = 'QUEUED'`)
    wire.calls.length = 0
    for (const [name, value] of [['NEXUS_ENABLE_MESSAGES', '1'], ['NEXUS_MESSAGES_LIVE_ROUTES', 'EBAY'], ['NEXUS_ENABLE_EBAY_MESSAGING', 'true']]) vi.stubEnv(name, value)
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('the same press five times at once: one row, and every answer names it', async () => {
    const one = await chat()
    const answers = good(await settled(Array.from({ length: 5 }, () => press(one, 'press-same'))))
    expect(answers).toHaveLength(5)
    expect(new Set(answers.map((a) => a.messageId)).size).toBe(1)
    expect(await rows(one.threadId)).toHaveLength(1)
  })

  it('two people press Send in one chat at once: one message leaves, the other person is told', async () => {
    const one = await chat()
    const results = await settled([press(one, 'anna'), press(one, 'ben'), press(one, 'carla')])
    expect(good(results)).toHaveLength(1)
    expect(codes(results)).toEqual(['SENDING_ALREADY', 'SENDING_ALREADY'])
    expect(await rows(one.threadId)).toHaveLength(1)
  })

  it('four workers and two ticks on one message: one call to the channel', async () => {
    const one = await chat()
    const { messageId } = await inside(press(one, 'crowd'))
    await due(messageId)
    await settled<unknown>([...Array.from({ length: 4 }, () => () => deliver(messageId)), () => messagesTick(), () => messagesTick()])
    expect(wire.calls).toHaveLength(1)
    expect(await rows(one.threadId)).toEqual([{ id: messageId, status: 'SENT', attempt: 1 }])
  })

  it('Undo and the worker at the last moment, 25 times: taken back or sent, never both and never neither', async () => {
    const endings = { undone: 0, sent: 0 }
    for (let i = 0; i < 25; i++) {
      wire.calls.length = 0
      const one = await chat()
      const { messageId } = await inside(press(one, `last-${i}`))
      // The 10 seconds end somewhere inside this race.
      await q(`UPDATE "BuyerMessage" SET "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') + ($2 || ' milliseconds')::interval WHERE id = $1`, [messageId, String(i % 5 * 4)])
      const undo = settled([() => undoSend(messageId)])
      const workers = settled(Array.from({ length: 3 }, (_, w) => async () => { await new Promise((done) => setTimeout(done, w * 6)); return deliver(messageId) }))
      const [undone] = await undo
      await workers
      // The undo may win before the time is over; else the workers of the next moment carry it.
      if (undone.status === 'rejected') { expect((undone.reason as { code?: string }).code).toBe('TOO_LATE'); await inside(() => deliver(messageId)) }
      const [row] = await rows(one.threadId)
      if (undone.status === 'fulfilled') { endings.undone++; expect([row.status, wire.calls.length], `round ${i}`).toEqual(['DRAFT', 0]) }
      else { endings.sent++; expect([row.status, wire.calls.length], `round ${i}`).toEqual(['SENT', 1]) }
    }
    expect(endings.undone + endings.sent).toBe(25)
  })

  it('a process died in the middle: every later worker and tick leaves the wire alone, and the row says "not sure"', async () => {
    const one = await chat()
    const { messageId } = await inside(press(one, 'crash'))
    await q(`UPDATE "BuyerMessage" SET status = 'SENDING', attempt = 1, "sendingAt" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '6 minutes', "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '7 minutes' WHERE id = $1`, [messageId])
    await settled<unknown>([() => deliver(messageId), () => messagesTick(), () => messagesTick(), () => deliver(messageId)])
    expect(wire.calls).toEqual([])
    expect(await rows(one.threadId)).toEqual([{ id: messageId, status: 'UNKNOWN', attempt: 1 }])
  })

  it('one incoming message read by five readers at once: one chat, one message, one unread', async () => {
    const answers = good(await settled(Array.from({ length: 5 }, () => () => upsertIncoming(incoming('same', 'same-1')))))
    expect(answers).toHaveLength(5)
    expect(answers.filter((a) => a.isNew)).toHaveLength(1)
    expect(await q(`SELECT t.unread, count(m.id)::int AS messages FROM "BuyerThread" t JOIN "BuyerMessage" m ON m."threadId" = t.id WHERE t."externalThreadId" = 'same' GROUP BY t.id, t.unread`)).toEqual([{ unread: 1, messages: 1 }])
  })

  it('one order, five doors at once: one chat', async () => {
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt") VALUES ('order-race',$1,'SHOPIFY','R-1',10,'Testa','testa@example.test','{}',now())`, [WS])
    const threads = good(await settled(Array.from({ length: 5 }, () => () => ensureThreadForOrder('order-race'))))
    expect(new Set(threads).size).toBe(1)
    expect(await q(`SELECT count(*)::int AS n FROM "BuyerThread" WHERE "orderId" = 'order-race'`)).toEqual([{ n: 1 }])
  })
})
