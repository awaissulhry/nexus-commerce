import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Redis } from 'ioredis'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { UNDO_KEEP_LOOK_MS, UNDO_KEEP_MORE_MS } from '@nexus/factory-domain/portal/notifications/undo-keep'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { openQueues, type QueueKit } from '../../core/queue'
import { LOCAL_COOKIE_SECRET } from '../../env'
import shellRoutes from '../shell/routes'
import { defineHandler, dispatchEvent, startEventWorkers, type EventWorkers } from './dispatch'
import { testRedis, type TestRedis } from './testing'
import { keptFor, redisUndoKeep, useUndoKeep, type UndoKeep } from './undo-keep'

/**
 * "I am still at the message with Undo": the page says it (POST /shell/undo-keep), and the worker does not run what the act set going until the page is
 * silent. On the local Redis with the real queue and worker; no database is asked.
 */

const tenant = newId()
const other = newId()
const WAIT_MS = 300
const SESSIONS: Record<string, SessionContext> = {
  office: { audience: 'office', tenantId: tenant, actorId: newId(), grants: [] },
  partner: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: newId(), grants: [] },
  floor: { audience: 'floor', tenantId: tenant, actorId: newId(), siteId: newId(), deviceId: newId(), grants: [] },
  elsewhere: { audience: 'office', tenantId: other, actorId: newId(), grants: [] },
}

let redis: TestRedis
let connection: Redis
let kit: QueueKit
let workers: EventWorkers
let keep: UndoKeep
const ran = new Map<string, number>()

const goes = defineHandler({ name: 'made.goes', events: ['made.act'], attempts: 1, delayMs: (event, now) => Math.max(0, Date.parse(event.occurredAt) + WAIT_MS - now.getTime()), handle: async (event) => void ran.set(event.correlationId, Date.now() - Date.parse(event.occurredAt)) })
const atOnce = defineHandler({ name: 'made.atOnce', events: ['made.act'], handle: async (event) => void ran.set(`${event.correlationId} at once`, Date.now() - Date.parse(event.occurredAt)) })
const act = (requestId: string): EventEnvelope => ({ eventId: newId(), type: 'made.act', version: 1, context: 'made', tenantId: tenant, companyId: null, siteId: null, subject: newId(), correlationId: requestId, causationId: null, source: 'test', occurredAt: new Date().toISOString(), payload: {} })
const until = async (done: () => boolean, ms = 6_000): Promise<void> => {
  const end = Date.now() + ms
  while (!done() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20))
}

beforeAll(() => {
  redis = testRedis()
  connection = redis.connect()
  kit = openQueues({ connection, prefix: redis.prefix })
  keep = redisUndoKeep(connection, redis.prefix)
  useUndoKeep(keep)
  workers = startEventWorkers({ kit, handlers: [goes, atOnce], database: {} as FactoryDatabase, live: connection, handlerBackoffMs: 10, log: { info() {}, warn() {}, error() {} } })
})
afterAll(async () => {
  useUndoKeep(undefined)
  await workers.close()
  await kit.close()
  await redis.cleanup()
})

describe('an act waits while its person is at the message', () => {
  it('nobody keeps it: it goes at its own time; what has no Undo never waits', async () => {
    const one = act('request-plain-1')
    await dispatchEvent(one, { kit, handlers: [goes, atOnce] })
    await until(() => ran.has('request-plain-1'))
    expect(ran.get('request-plain-1')).toBeGreaterThanOrEqual(WAIT_MS - 20)
    expect(ran.get('request-plain-1')).toBeLessThan(WAIT_MS + 900)
    expect(ran.get('request-plain-1 at once')).toBeLessThan(WAIT_MS)
  })

  it('kept, and let go when the message is gone: it runs once, soon after, and is no failed job', async () => {
    const one = act('request-kept-1')
    await keep.keep(tenant, ['request-kept-1'])
    await dispatchEvent(one, { kit, handlers: [goes, atOnce] })
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    expect(ran.has('request-kept-1')).toBe(false)
    await keep.letGo(tenant, ['request-kept-1'])
    // Said again after that, nothing is held a second time.
    await keep.keep(tenant, ['request-kept-1'])
    await until(() => ran.has('request-kept-1'))
    expect(ran.get('request-kept-1')).toBeGreaterThanOrEqual(1_200)
    expect(ran.get('request-kept-1')).toBeLessThan(1_200 + UNDO_KEEP_LOOK_MS + 1_500)
    // One try only, and it is spent on the real run: waiting longer is no failure.
    expect(await kit.queue('dead-letter').count()).toBe(0)
  })

  it('a hold is never renewed, nor said by another tenant; what waits for nothing cannot be kept', async () => {
    const one = act('request-kept-2')
    await keep.keep(other, ['request-kept-2'])
    expect(await keptFor(keep, goes, one, new Date())).toBe(0)
    await keep.letGo(tenant, ['request-kept-2'])
    expect(await keep.keeps(tenant, 'request-kept-2')).toBe(false)
    await keep.keep(tenant, ['request-kept-2'])
    expect(await keptFor(keep, goes, one, new Date())).toBe(UNDO_KEEP_LOOK_MS)
    expect(await keptFor(keep, atOnce, one, new Date())).toBe(0)
    // A minute after the act it goes, whoever still says it.
    const over = new Date(Date.parse(one.occurredAt) + WAIT_MS + UNDO_KEEP_MORE_MS)
    await keep.keep(tenant, ['request-kept-2'])
    expect(await keptFor(keep, goes, one, over)).toBe(0)
    // A Redis that does not answer keeps nothing.
    expect(await keptFor({ ...keep, keeps: () => Promise.reject(new Error('gone')) }, goes, one, new Date())).toBe(0)
  })
})

describe('POST /shell/undo-keep', () => {
  /** Made-up history: who wrote with which request, and how long ago (the real one: platform/outbox/testing-worker.ts and the tests that use it). */
  const wrote = (session: string, requestId: string, agoMs = 1_000) => ({ requestId, by: SESSIONS[session]!, at: new Date(Date.now() - agoMs) })
  const history = [wrote('office', 'request-of-office'), wrote('partner', 'request-of-partner'), wrote('office', 'request-no-redis'), wrote('office', 'request-long-ago', 11_800), wrote('elsewhere', 'request-theirs-1')]
  const asked: unknown[] = []
  const database = {
    withScope: async (scope: { audience: string; tenantId: string }, work: (client: unknown) => Promise<unknown>) =>
      work({
        auditLog: {
          groupBy: async ({ where }: { where: { requestId: { in: string[] }; actorId: string } }) => {
            asked.push(scope.audience)
            // A customer's package is written as an act of the office, with their own id: the id is the wall.
            expect(where).not.toHaveProperty('audience')
            return history.filter((row) => 'tenantId' in row.by && row.by.tenantId === scope.tenantId && where.requestId.in.includes(row.requestId) && 'actorId' in row.by && row.by.actorId === where.actorId).map((row) => ({ requestId: row.requestId, _max: { at: row.at } }))
          },
        },
      }),
  } as unknown as FactoryDatabase

  it('a person of the office or the portal keeps the acts of their page, and lets them go; nobody else', async () => {
    const app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), routes: [shellRoutes] })
    const ask = (session: string | null, payload: object) => app.inject({ method: 'POST', url: '/shell/undo-keep', payload, headers: session ? { 'x-test-session': session } : {} })
    try {
      for (const session of ['office', 'partner']) {
        const answer = await ask(session, { requests: [`request-of-${session}`], here: true })
        expect([answer.statusCode, answer.json()], session).toEqual([200, { here: true }])
        expect(await keep.keeps(tenant, `request-of-${session}`), session).toBe(true)
        expect((await ask(session, { requests: [`request-of-${session}`], here: false })).json(), session).toEqual({ here: false })
        expect(await keep.keeps(tenant, `request-of-${session}`), session).toBe(false)
      }
      expect((await ask('floor', { requests: ['request-of-floor'], here: true })).statusCode).toBe(403)
      expect((await ask(null, { requests: ['request-of-nobody'], here: true })).statusCode).toBe(401)
      expect((await ask('office', { requests: [], here: true })).statusCode).toBe(400)
      // The history is read by the server: the portal's person has no right to it, and gets none.
      expect(new Set(asked)).toEqual(new Set(['office']))
      // Somebody else's number: told or guessed, it is not theirs to keep, nor to let go; their own beside it is.
      for (const [session, theirs] of [['partner', 'request-of-office'], ['office', 'request-of-partner'], ['elsewhere', 'request-of-office'], ['office', 'request-made-up']] as const) {
        expect((await ask(session, { requests: [theirs], here: true })).json(), `${session} ${theirs}`).toEqual({ here: false })
      }
      await keep.keep(tenant, ['request-colleague'])
      expect((await ask('office', { requests: ['request-colleague'], here: false })).json()).toEqual({ here: false })
      expect(await keep.keeps(tenant, 'request-colleague')).toBe(true)
      expect((await ask('elsewhere', { requests: ['request-of-office', 'request-theirs-1'], here: true })).json()).toEqual({ here: true })
      expect(await keep.keeps(tenant, 'request-theirs-1')).toBe(false)
      expect(await keep.keeps(other, 'request-theirs-1')).toBe(true)
      expect(await keep.keeps(other, 'request-of-office')).toBe(false)
      // Said so late that what the act set going may have gone: no yes, so the page's seconds go on.
      expect((await ask('office', { requests: ['request-long-ago'], here: true })).json()).toEqual({ here: false })
      // Nothing keeps it: the page hears it, and its button ends when the act goes.
      useUndoKeep({ ...keep, keep: () => Promise.reject(new Error('gone')) })
      expect((await ask('office', { requests: ['request-no-redis'], here: true })).statusCode).toBe(503)
    } finally {
      useUndoKeep(keep)
      await app.close()
    }
  })
})
