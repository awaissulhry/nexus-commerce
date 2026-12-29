/**
 * Messages that go BY THEMSELVES on a REAL multi-connection PostgreSQL: the scheduler runs twice at the same moment (a deploy, a lease that ended),
 * several workers take the same message, a sender dies between the call and the note, and a person presses "Pause all", Off or the channel's switch
 * in the middle. Still: ONE ORDER, ONE MESSAGE, ONE CALL; never more than the limit of the day; and after the press not one more call begins.
 * The wire is a spy that takes its time, so everybody who would call it is still there when the first does.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it. Listed in SUITES of scripts/run-real-postgres-tests.mjs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
/** Many rounds of many workers on a real database: the 10 seconds of a small test are not enough. */
vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 })
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({ calls: [] as { to: string; at: number }[], status: 201 }))
vi.mock('../../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { wire.calls.push({ to: JSON.parse(input.body).otherPartyUsername, at: performance.now() }); await new Promise((done) => setTimeout(done, 30)); return new Response(wire.status === 201 ? '{}' : '{"errors":[{"errorId":1,"message":"no"}]}', { status: wire.status }) }),
}))

import { deliver, messagesTick } from '../send.service.js'
import { switchWay } from '../way-switch.js'
import { planAutomatic } from './planner.js'
import { runDue } from './runner.js'
import { createRule, pauseAll, readState, setMode } from './rule-store.js'
import { settleRuns } from './run-store.js'
import { letGo, readSendAsk } from './send-yes.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: 'nexus_legacy_workspace', actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const HOUR = 3_600_000
/** Noon of a working day: the hours of the night are not the subject here. */
const NOW = new Date('2026-04-10T10:00:00.000Z')
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const times = <T>(count: number, work: (i: number) => Promise<T>) => Promise.all(Array.from({ length: count }, (_, i) => work(i)))
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe.skipIf(!concurrentDatabaseUrl())(`by itself, once per order (needs ${CONCURRENT_PG_ENV})`, () => {
  let connection = ''
  const orders = (count: number) => inside(() => times(count, async () => {
    const id = randomUUID()
    const now = new Date()
    await db().order.create({ data: {
      id, channel: 'EBAY', channelOrderId: `TEST-${id.slice(0, 8)}`, marketplace: 'EBAY_DE', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: id, customerEmail: 'none', paidAt: now, createdAt: now, purchaseDate: now, shipByDate: new Date(NOW.getTime() + 48 * HOUR), channelConnectionId: connection,
      ebayMetadata: { buyer: { username: id } }, shippingAddress: { name: 'Prova Persona', addressLine1: 'Teststr. 1', city: 'Teststadt', postalCode: '10115', countryCode: 'DE', phone: '1' }, items: { create: [{ sku: 'T-M', productId: 'alone-m', quantity: 1, price: '20.00', ebayMetadata: { legacyItemId: '110000000001' } }] },
    } as never })
    return id
  }))
  const messages = () => inside(() => db().buyerMessage.findMany({ select: { id: true, orderId: true, status: true, sendKey: true } }))
  /** Their 10 seconds are over. */
  const due = () => inside(() => db().$executeRawUnsafe(`UPDATE "BuyerMessage" SET "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE status = 'QUEUED'`))
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
  const runners = (count: number, now: Date) => times(count, () => inside(() => runDue(now)))
  const carry = async (workers = 3) => { await due(); const ids = (await messages()).filter((m) => m.status === 'QUEUED').map((m) => m.id); await Promise.all([...ids.flatMap((id) => Array.from({ length: workers }, () => inside(() => deliver(id)))), inside(() => messagesTick()), inside(() => messagesTick())]) }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    database = await concurrentDatabase({ maxConnections: 24 })
    await inside(async () => {
      connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } as never })).id
      await db().product.create({ data: { id: 'alone-line', sku: 'ALONE', name: 'Giacca Prova', basePrice: '20.00', isParent: true, productType: 'OUTERWEAR' } as never })
      await db().product.create({ data: { id: 'alone-m', sku: 'ALONE-M', name: 'Giacca Prova M', basePrice: '20.00', parentId: 'alone-line', productType: 'OUTERWEAR', variantAttributes: { Size: 'M' } } as never })
    })
  }, 180_000)
  afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() })

  /** As an owner leaves the page: drafts were read, the channel is on, the yes is given. */
  async function ready(most = 200) {
    wire.calls.length = 0; wire.status = 201
    for (const name of ['NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_MESSAGE_AUTOMATION', 'NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND', 'NEXUS_MESSAGES_SENDING']) vi.stubEnv(name, '')
    vi.setSystemTime(NOW)
    await inside(async () => {
      await db().order.deleteMany({}); await db().buyerThread.deleteMany({}); await db().messageRule.deleteMany({}); await db().messageSettings.deleteMany({})
      await setMode({ mode: 'DRAFT' }, 'test')
      for (const kind of ['SIZE_CHECK', 'ORDER_RECEIVED']) await createRule({ kind, isOn: true, channels: ['EBAY'], dailyCap: 500, delayMinutes: 0, ...(kind === 'SIZE_CHECK' ? { scope: { types: ['OUTERWEAR'] } } : {}) }, 'test')
      await orders(1)
      await planAutomatic(NOW); await runDue(NOW)
      await switchWay('EBAY', { on: true, readAt: new Date().toISOString() }, { actor: 'test', isOwner: true })
      // The switch counts from the clock of the database, which is not the made-up noon of this test: here it was pressed that morning.
      await db().messageSettings.updateMany({ data: { ways: { EBAY: { on: true, at: at(-180).toISOString(), by: 'test' } } } })
      const ask = await readSendAsk()
      await letGo({ yes: true, readAt: ask.readAt, most, kinds: ask.kinds.map(({ id, stamp }) => ({ id, stamp })) }, { actor: 'test', isOwner: true })
      await db().order.deleteMany({}); await db().buyerThread.deleteMany({})
    })
    vi.setSystemTime(at(1))
  }
  beforeEach(() => ready())

  it('🔴 four planners, four runners and a crowd of workers over 12 orders with two kinds of message each: one call per order', async () => {
    const ids = await orders(12)
    await times(4, () => inside(() => planAutomatic(at(1))))
    for (let round = 0; round < 6; round++) { vi.setSystemTime(at(1 + round * 3)); await runners(4, at(1 + round * 3)); await carry() }
    expect(wire.calls.map((c) => c.to).sort()).toEqual([...ids].sort())
    const all = await messages()
    expect(all.filter((m) => m.status === 'SENT')).toHaveLength(12)
    // The second kind of each order is a draft for a person.
    expect(all.filter((m) => m.status !== 'SENT').map((m) => m.status)).toEqual(Array(12).fill('DRAFT'))
  }, 120_000)

  it('🔴 two runners in the same instant on one order, 15 times: one message by itself, one call', async () => {
    for (let round = 0; round < 15; round++) {
      const [id] = await orders(1)
      await inside(() => planAutomatic(at(1)))
      await runners(2, at(1))
      expect((await messages()).filter((m) => m.orderId === id && m.status === 'QUEUED').map((m) => m.sendKey), `round ${round}`).toEqual([`alone:${id}`])
      await carry()
      expect(wire.calls.filter((c) => c.to === id), `round ${round}`).toHaveLength(1)
    }
  }, 120_000)

  it('🔴 the sender dies between the call and the note: "not sure", and no runner, worker or tick calls again', async () => {
    const [id] = await orders(1)
    await inside(() => planAutomatic(at(1))); await inside(() => runDue(at(1)))
    const mine = (await messages()).find((m) => m.status === 'QUEUED')!
    // The call was made; the process ended before it could write that down.
    await inside(() => db().$executeRawUnsafe(`UPDATE "BuyerMessage" SET status = 'SENDING', attempt = 1, "sendingAt" = $1::timestamp WHERE id = $2`, new Date(Date.now() - 6 * 60_000).toISOString().replace('Z', ''), mine.id))
    for (const minutes of [2, 8, 30]) {
      vi.setSystemTime(at(minutes))
      await Promise.all([inside(() => settleRuns(at(minutes))), ...Array.from({ length: 3 }, () => inside(() => planAutomatic(at(minutes)))), runners(3, at(minutes)), inside(() => messagesTick()), inside(() => deliver(mine.id))])
    }
    expect(wire.calls).toEqual([])
    expect((await messages()).filter((m) => m.orderId === id).map((m) => m.status).sort()).toEqual(['DRAFT', 'UNKNOWN'])
  }, 60_000)

  it('🔴 a limit of 4 a day holds with six runners and 12 orders', async () => {
    await ready(4)
    await orders(12)
    await inside(() => planAutomatic(at(1)))
    for (let round = 0; round < 4; round++) { vi.setSystemTime(at(1 + round * 3)); await runners(6, at(1 + round * 3)); await carry(1) }
    expect(wire.calls).toHaveLength(4)
    expect((await messages()).filter((m) => m.status === 'SENT')).toHaveLength(4)
  }, 120_000)

  it.each([
    ['"Pause all"', () => pauseAll('test')], ['Off', () => setMode({ mode: 'OFF' }, 'test')], ['"Drafts first"', () => setMode({ mode: 'DRAFT' }, 'test')], ['the switch of the channel', () => switchWay('EBAY', { on: false }, { actor: 'test', isOwner: true })],
  ])('🔴 %s in the middle of runners and workers, 4 times: after the press is answered not one more call begins, and nothing stands in the queue', async (_name, press) => {
    for (let round = 0; round < 4; round++) {
      await ready()
      await orders(8)
      await inside(() => planAutomatic(at(1)))
      if (round % 2) { await runners(1, at(1)); await due() }
      let pressed = Infinity
      const stop = (async () => { await sleep(round * 14); await inside(press as () => Promise<unknown>); pressed = performance.now() })()
      const work = (async () => { for (let i = 0; i < 4; i++) { await runners(2, at(1)); await carry(2) } })()
      await Promise.all([stop, work])
      await runners(2, at(4)); await carry(2)
      // A message whose sender had passed the last look before the press is the one exception: its call was beginning already.
      expect(wire.calls.filter((c) => c.at > pressed + 400), `round ${round}`).toEqual([])
      expect((await messages()).filter((m) => ['QUEUED', 'SENDING'].includes(m.status)), `round ${round}`).toEqual([])
    }
  }, 180_000)

  it('🔴 the channel says no to all: at most three calls and those that were on their way, one pause', async () => {
    wire.status = 403
    await orders(12)
    await inside(() => planAutomatic(at(1)))
    for (let round = 0; round < 4; round++) { vi.setSystemTime(at(1 + round * 3)); await runners(3, at(1 + round * 3)); await carry(1) }
    expect(wire.calls.length).toBeLessThanOrEqual(5)
    expect(await inside(() => readState())).toMatchObject({ automation: 'SEND', pausedAt: expect.any(Date), pausedBy: null })
    expect(await inside(() => db().auditLog.count({ where: { action: 'message-automation.pause-itself' } }))).toBe(1)
  }, 60_000)
})
