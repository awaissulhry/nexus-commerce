import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { ConflictError, ARRIVED_PATH, ARRIVED_WORDS, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { LOCAL_COOKIE_SECRET } from '../env'
import { createGateway, gatewayAccount, type Gateway } from '../platform/gateway/gateway'
import { asSystem, systemContext } from '../platform/outbox/system'
import { testRedis, type TestRedis } from '../platform/outbox/testing'
import { buildApp } from './app'
import { command, idempotencyKeyFrom } from './command'
import { testAuthenticator, type SessionContext } from './context'
import { defineManifest, defineRoutes } from './manifest'
import { ASKED_AGAIN_HEADER, ASKED_WITHIN_MS } from './only-tell-hook'

/**
 * "Only tell me what you did": the real app (buildApp) on a throwaway database, with made-up routes that do what routes of the factory do: one command, two
 * commands, a command and a call of the outside, a command that reads no id, no command at all. What was done is counted in the audit log and at the outside.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let gateway: Gateway

const tenant = newId()
const other = newId()
const company = newId()
const party = newId()
const account = newId()
const record = newId()
const grant = (): Grant => ({ permissions: ['threads.read'], companies: 'all', sites: 'all', parties: 'all' })
const person = newId()
const SESSIONS: Record<string, SessionContext> = {
  office: { audience: 'office', tenantId: tenant, actorId: person, companyId: company, grants: [grant()] },
  colleague: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: company, grants: [grant()] },
  elsewhere: { audience: 'office', tenantId: other, actorId: newId(), grants: [grant()] },
  elsewhereSameId: { audience: 'office', tenantId: other, actorId: person, grants: [grant()] },
  portal: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: party, grants: [grant()] },
  portalColleague: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: party, grants: [grant()] },
  link: { audience: 'link', tenantId: tenant, linkId: newId(), partyId: party, record: { type: 'Quote', id: newId() }, grants: [grant()] },
}

const SESSION_OF_A_JOB = systemContext(tenant, 'made-up-job')
/** What the made-up handlers do, for one test. */
const world = { ran: 0, sent: 0, plain: 0, over: false, gone: false, may: true, outside: async (): Promise<void> => undefined, between: async (): Promise<void> => undefined }
beforeEach(() => void Object.assign(world, { ran: 0, sent: 0, plain: 0, over: false, gone: false, may: true, outside: async () => undefined, between: async () => undefined }))

const PATHS = ['one', 'two', 'ship', 'no-id', 'no-command', 'refuses', 'parts', 'confirm', 'confirm-parts', 'confirm-mail', 'confirm-then', 'for-somebody', 'send-order'] as const
const access = { audiences: ['office', 'partner', 'link'], permission: 'signed-in', scope: 'tenant' } as const
const MANIFEST = defineManifest({ ...Object.fromEntries(PATHS.map((path) => [`POST /test-tell/${path}`, access])), 'GET /test-tell/look': access, 'DELETE /test-tell/note': access, 'POST /test-tell/note': access } as Record<string, typeof access>)
const routes = defineRoutes('test-tell', MANIFEST, async (instance) => {
  const act = (request: Parameters<typeof command>[0], name: `test.${string}`, idempotencyKey: string | undefined) =>
    command(request, { name, ...(idempotencyKey === undefined ? {} : { idempotencyKey }), input: null }, async ({ audit }) => {
      audit({ recordType: 'Site', recordId: record, companyId: company })
      return { did: name }
    })
  instance.post('/test-tell/one', async (request, reply) => {
    world.ran += 1
    const { result, replayed } = await act(request, 'test.tellOne', idempotencyKeyFrom(request))
    // Read after the command, as many handlers do.
    const [now] = await request.withClient((client) => client.$queryRaw<{ read: number }[]>`SELECT 1 AS read`)
    return reply.code(replayed ? 200 : 201).send({ ...result, read: now!.read })
  })
  instance.post('/test-tell/two', async (request) => {
    const key = idempotencyKeyFrom(request)!
    await act(request, 'test.tellFirst', key)
    await world.between()
    await act(request, 'test.tellSecond', `${key}:second`)
    return { both: true }
  })
  instance.post('/test-tell/ship', async (request) => {
    await act(request, 'test.tellShip', idempotencyKeyFrom(request))
    // A handler that goes on when the outside does not answer, and says so.
    const sent = await gateway
      .call(gatewayAccount(request, account), { name: 'test.send', idempotent: false }, async () => {
        await world.outside()
        world.sent += 1
      })
      .then(() => true, () => false)
    return { done: true, sent }
  })
  instance.post('/test-tell/parts', async (request) => {
    for (const part of [1, 2]) await act(request, `test.tellPart${part}`, `${idempotencyKeyFrom(request)}:${part}`)
    return { parts: 2 }
  })
  instance.post('/test-tell/no-id', async (request) => (await act(request, 'test.tellNoId', undefined)).result)
  instance.post('/test-tell/no-command', async () => ({ plain: (world.plain += 1) }))
  instance.post('/test-tell/refuses', async (request) => {
    await act(request, 'test.tellRefused', idempotencyKeyFrom(request))
    throw new ConflictError('Made-up: not now.')
  })
  // The handler looks at the state itself, before its command: its own act of a second ago is what it sees.
  const stillOpen = () => {
    world.ran += 1
    if (!world.may) throw new ForbiddenError('Made-up: not you.')
    if (world.over) throw new InvalidStateError('Made-up: this order is no longer open.')
  }
  for (const path of ['confirm', 'confirm-parts', 'confirm-mail', 'confirm-then'] as const)
    instance.post(`/test-tell/${path}`, async (request) => {
      const key = idempotencyKeyFrom(request)
      if (path === 'confirm-mail') await gateway.call(gatewayAccount(request, account), { name: 'test.look', idempotent: true }, async () => undefined).catch(() => undefined)
      stillOpen()
      await act(request, 'test.tellConfirm', path === 'confirm-parts' ? `${key}:1` : key)
      world.over = true
      if (path === 'confirm-then') throw new ConflictError('Made-up: not now.')
      return { confirmed: true }
    })
  // As the portal's own acts: the command runs in the office's scope, for the person of the portal, who can not see its receipt.
  instance.post('/test-tell/send-order', async (request) => {
    world.ran += 1
    const { tenantId, actorId } = request.factoryContext as { tenantId: string; actorId: string }
    const office = { audience: 'office', tenantId, actorId, grants: [], requestId: String(request.id) } as const
    return (await act({ factoryContext: office, withClient: (work) => database.withScope({ audience: 'office', tenantId, actorId }, work) }, 'test.tellSend', idempotencyKeyFrom(request))).result
  })
  instance.post('/test-tell/for-somebody', async (request) => {
    const key = idempotencyKeyFrom(request)!
    await act(request, 'test.tellMine', key)
    const system = Object.create(request, { factoryContext: { value: SESSION_OF_A_JOB } }) as typeof request
    system.withClient = (work) => asSystem(database, tenant, 'made-up-job', work)
    await act(system, 'test.tellSystem', `${key}:system`)
    return { both: true }
  })
  const note = async (request: Parameters<typeof command>[0] & Parameters<typeof idempotencyKeyFrom>[0]) => {
    if (world.gone) throw new NotFoundError('Made-up: no such note.')
    await act(request, 'test.tellNote', idempotencyKeyFrom(request))
    world.gone = true
    return { away: true }
  }
  instance.delete('/test-tell/note', note)
  instance.post('/test-tell/note', note)
  instance.get('/test-tell/look', async () => ({ looked: true }))
})

const admin = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
beforeAll(async () => {
  db = await migratedDatabase('only_tell')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  redis = testRedis()
  connection = redis.connect()
  gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets: null as never, log: { info() {}, warn() {}, error() {} } })
  for (const [id, slug] of [[tenant, 'tell-a'], [other, 'tell-b']] as const) await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [id, slug])
  await admin('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [company, tenant, 'tell-a-c'])
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, $3, 'BRAND-BETA', 'ORGANISATION', 'Brand Beta GmbH', '{CUSTOMER}')`, [party, tenant, company])
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "updatedAt") VALUES ($1, $2, 'SES', 'tell', 'Made up', 'FAKE', now())`, [account, tenant])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routes: [routes], authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)
afterAll(async () => {
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
}, 60_000)

const send = (session: string, path: string, key: string | null, asks = false, body: object = {}) =>
  app.inject({ method: 'POST', url: `/test-tell/${path}`, headers: { 'x-test-session': session, ...(key === null ? {} : { 'idempotency-key': key }), ...(asks ? { [ASKED_AGAIN_HEADER]: '1' } : {}) }, payload: body })
const press = (session: string, path: string, key: string | null) => send(session, path, key)
const ask = (session: string, path: string, key: string | null) => send(session, path, key, true)
/** What was done under this id: the commands, in the audit log. */
const doneWith = async (key: string) => (await admin<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "idempotencyKey" LIKE $1 ORDER BY id`, [`${key}%`])).map((row) => row.action)
const NOT_KNOWN = { error: { code: 'not_ready', message: 'It is not known whether this was done.' } }

describe('the program asks what was done', () => {
  it.each(['office', 'portal', 'link'])('%s: the answer was lost: the first answer again, and nothing twice. Never arrived: "not known", the handler does not even run, and the next press does it', async (who) => {
    const [arrived, lost] = [newId(), newId()]
    const first = await press(who, 'one', arrived)
    expect(first.json()).toEqual({ did: 'test.tellOne', read: 1 })
    const told = await ask(who, 'one', arrived)
    expect([told.statusCode, told.json()]).toEqual([200, { did: 'test.tellOne', read: 1 }])
    // With the number of the request that did it: the history has that one, and "Undo" goes by it.
    expect(told.headers['x-request-id']).toBe(first.headers['x-request-id'])
    expect([await doneWith(arrived), world.ran]).toEqual([['test.tellOne'], 2])

    const unknown = await ask(who, 'one', lost)
    expect([unknown.statusCode, unknown.json()]).toMatchObject([425, NOT_KNOWN])
    expect([await doneWith(lost), world.ran]).toEqual([[], 2])
    expect((await press(who, 'one', lost)).statusCode).toBe(201)
    expect(await doneWith(lost)).toEqual(['test.tellOne'])
  })

  it('only the first of two steps was done: the second is not done by the question; the next press does it, and then it is known', async () => {
    const key = newId()
    world.between = async () => {
      throw new Error('made-up: the server fell over between the two')
    }
    expect((await press('office', 'two', key)).statusCode).toBe(500)
    world.between = async () => undefined
    const unknown = await ask('office', 'two', key)
    expect([unknown.statusCode, unknown.json()]).toMatchObject([425, NOT_KNOWN])
    expect(await doneWith(key)).toEqual(['test.tellFirst'])
    expect((await press('office', 'two', key)).json()).toEqual({ both: true })
    expect([(await ask('office', 'two', key)).json(), await doneWith(key)]).toEqual([{ both: true }, ['test.tellFirst', 'test.tellSecond']])
  })

  it('a handler that gives every step an id of its own, made of the one that came: known all the same', async () => {
    const key = newId()
    await press('office', 'parts', key)
    expect([(await ask('office', 'parts', key)).json(), await doneWith(key)]).toEqual([{ parts: 2 }, ['test.tellPart1', 'test.tellPart2']])
  })

  it('the first request is still busy with the outside: the question sends nothing a second time, and never tells half a truth', async () => {
    const key = newId()
    let goes: () => void = () => undefined
    let there: () => void = () => undefined
    const reached = new Promise<void>((done) => (there = done))
    world.outside = () => {
      there()
      return new Promise<void>((done) => (goes = done))
    }
    const first = press('office', 'ship', key)
    await reached
    const unknown = await ask('office', 'ship', key)
    // The handler caught the refusal and answered { sent: false }: that is not true, and nobody reads it.
    expect([unknown.statusCode, unknown.json(), unknown.body.includes('sent')]).toMatchObject([425, NOT_KNOWN, false])
    expect(unknown.headers['x-request-id']).toBe(unknown.json().error.requestId)
    expect(Number(unknown.headers['content-length'])).toBe(Buffer.byteLength(unknown.body))
    goes()
    expect((await first).json()).toEqual({ done: true, sent: true })
    expect([world.sent, await doneWith(key), (await admin('SELECT id FROM "IntegrationCall" WHERE operation = $1', ['test.send'])).length]).toEqual([1, ['test.tellShip'], 1])
  })

  it('a route that reads no id, one without a command, and a request without an id: nothing is done, whatever they are', async () => {
    const [a, b] = [newId(), newId()]
    await press('office', 'no-id', a)
    await press('office', 'no-command', b)
    const count = async () => (await admin(`SELECT id FROM "AuditLog" WHERE action = 'test.tellNoId'`)).length
    const before = await count()
    for (const [path, key] of [['no-id', a], ['no-command', b], ['no-id', null], ['no-command', null], ['one', null]] as const) expect((await ask('office', path, key)).statusCode, `${path} ${key}`).toBe(425)
    expect([await count(), world.plain, world.ran]).toEqual([before, 1, 0])
  })

  it('it is told only to who did it, and only for some minutes', async () => {
    const key = newId()
    await press('office', 'one', key)
    for (const who of ['colleague', 'elsewhere', 'elsewhereSameId', 'portal', 'link']) expect((await ask(who, 'one', key)).statusCode, who).toBe(425)
    expect((await ask('office', 'one', key)).statusCode).toBe(200)
    const older = (ms: number) => db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "IdempotencyReceipt" SET "expiresAt" = "expiresAt" - interval '${ms} milliseconds' WHERE key = '${key}'; COMMIT`)
    await older(ASKED_WITHIN_MS - 60_000)
    expect((await ask('office', 'one', key)).statusCode).toBe(200)
    await older(61_000)
    expect((await ask('office', 'one', key)).statusCode).toBe(425)
    expect(await doneWith(key)).toEqual(['test.tellOne'])
  })

  it('the handler sees its own act and says "no longer open": "your press arrived", in both languages, and nothing is done twice', async () => {
    const key = newId()
    const first = await press('office', 'confirm', key)
    expect(first.json()).toEqual({ confirmed: true })
    const told = await ask('office', 'confirm', key)
    expect([told.statusCode, told.json()]).toEqual([409, { error: { code: 'invalid_state', message: ARRIVED_WORDS.en, words: ARRIVED_WORDS, requestId: expect.any(String), issues: [{ path: ARRIVED_PATH, message: ARRIVED_WORDS.en, words: ARRIVED_WORDS }] } }])
    // The number of the request that did it: by it the page knows that the change was its own.
    expect(told.headers['x-request-id']).toBe(first.headers['x-request-id'])
    expect(told.json().error.requestId).not.toBe(first.headers['x-request-id'])
    expect(Number(told.headers['content-length'])).toBe(Buffer.byteLength(told.body))
    expect(await doneWith(key)).toEqual(['test.tellConfirm'])
    // A press hears the handler's own words, as ever.
    expect((await press('office', 'confirm', key)).json()).toMatchObject({ error: { message: 'Made-up: this order is no longer open.' } })
  })

  it('"your press arrived" is never said of what somebody else did, nor to anybody else, nor of another act of one’s own', async () => {
    const [mine, theirs] = [newId(), newId()]
    // Mine never arrived; a colleague did it meanwhile.
    await press('colleague', 'confirm', theirs)
    for (const [who, key] of [['office', mine], ['office', theirs], ['elsewhere', theirs], ['elsewhereSameId', theirs], ['portal', theirs], ['link', theirs]] as const) {
      const said = await ask(who, 'confirm', key)
      expect([said.statusCode, said.json()], who).toMatchObject([425, NOT_KNOWN])
    }
    // The id of another act of mine opens nothing: the handler does not even run.
    await press('office', 'one', mine)
    const ran = world.ran
    for (const path of ['confirm', 'two', 'ship', 'refuses']) expect((await ask('office', path, mine)).statusCode, path).toBe(425)
    expect([world.ran, world.sent, await doneWith(mine)]).toEqual([ran, 0, ['test.tellOne']])
  })

  it('"your press arrived" is not said when only a part is known, when a door refused, or when the right is gone: then nobody knows, or the handler’s own words', async () => {
    const [parts, mail, right] = [newId(), newId(), newId()]
    await press('office', 'confirm-parts', parts)
    expect((await ask('office', 'confirm-parts', parts)).json()).toMatchObject({ error: { message: 'Made-up: this order is no longer open.' } })
    world.over = false
    await press('office', 'confirm-mail', mail)
    expect((await ask('office', 'confirm-mail', mail)).statusCode).toBe(425)
    world.over = false
    await press('office', 'confirm', right)
    world.may = false
    expect([(await ask('office', 'confirm', right)).statusCode, await doneWith(right)]).toEqual([403, ['test.tellConfirm']])
  })

  it('two steps, the first done and the second refused, and that no was lost: "your press arrived" is true, and "done" is never said', async () => {
    const key = newId()
    expect((await press('office', 'confirm-then', key)).json()).toMatchObject({ error: { message: 'Made-up: not now.' } })
    const told = await ask('office', 'confirm-then', key)
    expect([told.statusCode, told.json().error.words, await doneWith(key)]).toEqual([409, ARRIVED_WORDS, ['test.tellConfirm']])
    expect(`${ARRIVED_WORDS.en} ${ARRIVED_WORDS.it}`).not.toMatch(/done|fatto/i)
  })

  it('the receipt knows its request by a hash, and only where the person’s own act left it: one of the system says of nobody through which door it came', async () => {
    const [key, plain] = [newId(), newId()]
    await press('office', 'for-somebody', key)
    await command({ factoryContext: SESSION_OF_A_JOB, withClient: (work) => asSystem(database, tenant, 'made-up-job', work) }, { name: 'test.tellJob', idempotencyKey: plain, input: null }, async ({ audit }) => {
      audit({ recordType: 'Site', recordId: record, companyId: company })
      return null
    })
    const kept = await admin<{ scope: string; of: string | null }>(`SELECT scope, response->>'of' AS of FROM "IdempotencyReceipt" WHERE key LIKE $1 OR key = $2 ORDER BY scope`, [`${key}%`, plain])
    expect(kept).toEqual([{ scope: 'test.tellJob', of: null }, { scope: 'test.tellMine', of: expect.stringMatching(/^[0-9a-f]{32}$/) }, { scope: 'test.tellSystem', of: null }])
  })

  it('an act of the portal that is written in the office’s scope is known to the person who did it, and to nobody else', async () => {
    const [key, never] = [newId(), newId()]
    expect((await press('portal', 'send-order', key)).json()).toEqual({ did: 'test.tellSend' })
    const told = await ask('portal', 'send-order', key)
    expect([told.statusCode, told.json(), world.ran]).toEqual([200, { did: 'test.tellSend' }, 2])
    for (const [who, id] of [['portalColleague', key], ['office', key], ['link', key], ['elsewhere', key], ['portal', never]] as const) expect((await ask(who, 'send-order', id)).statusCode, who).toBe(425)
    expect((await ask('portal', 'one', key)).statusCode).toBe(425)
    expect([world.ran, await doneWith(key), await doneWith(never)]).toEqual([2, ['test.tellSend'], []])
  })

  it('what was taken away is gone: it arrived, for a DELETE; anything else that finds nothing says so', async () => {
    const [away, other] = [newId(), newId()]
    const note = (method: 'DELETE' | 'POST', key: string, asks = false) =>
      app.inject({ method, url: '/test-tell/note', headers: { 'x-test-session': 'office', 'idempotency-key': key, ...(asks ? { [ASKED_AGAIN_HEADER]: '1' } : {}) } })
    expect((await note('DELETE', away)).statusCode).toBe(200)
    expect((await note('DELETE', away, true)).json()).toMatchObject({ error: { code: 'invalid_state', words: ARRIVED_WORDS } })
    world.gone = false
    expect((await note('POST', other)).statusCode).toBe(200)
    expect((await note('POST', other, true)).statusCode).toBe(404)
    expect([await doneWith(away), await doneWith(other)]).toEqual([['test.tellNote'], ['test.tellNote']])
  })

  it('a no is told as a no; a bad id as a bad id; a question by GET is a question', async () => {
    const key = newId()
    expect((await press('office', 'refuses', key)).statusCode).toBe(409)
    expect((await ask('office', 'refuses', key)).json()).toMatchObject({ error: { code: 'conflict', message: 'Made-up: not now.' } })
    expect((await ask('office', 'one', '§')).statusCode).toBe(400)
    const look = await app.inject({ method: 'GET', url: '/test-tell/look', headers: { 'x-test-session': 'office', [ASKED_AGAIN_HEADER]: '1' } })
    expect([look.statusCode, look.json()]).toEqual([200, { looked: true }])
    expect((await app.inject({ method: 'POST', url: '/test-tell/one', headers: { [ASKED_AGAIN_HEADER]: '1', 'idempotency-key': key }, payload: {} })).statusCode).toBe(401)
  })

  it('the closed doors are of that request only: presses that run beside it act as ever', async () => {
    const asked = Array.from({ length: 5 }, () => newId())
    const pressed = Array.from({ length: 5 }, () => newId())
    const answers = await Promise.all(asked.flatMap((key, at) => [ask('office', 'one', key), press('office', 'ship', pressed[at]!)]))
    expect(answers.map((answer) => answer.statusCode)).toEqual(asked.flatMap(() => [425, 200]))
    expect(world.sent).toBe(5)
    for (const key of asked) expect(await doneWith(key)).toEqual([])
    for (const key of pressed) expect(await doneWith(key)).toEqual(['test.tellShip'])
  })
})
