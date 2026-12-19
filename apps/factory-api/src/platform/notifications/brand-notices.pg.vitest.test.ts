import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor, type CommandCaller } from '../../core/command'
import { testAuthenticator } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { findMarkers, markersOf, productionTwoBrands, supervisorPeople, supervisorPeopleIds, twoBrandIds, twoBrandSessions, type Marker, type ProductionTwoBrands } from '../../modules/production/testing/two-brands'
import { systemContext } from '../outbox/system'
import { fanOut, fanOutEvents } from './fan-out'
import { BRAND_PRODUCTION_RULES } from './rules/brand-production'
import { FAN_OUT_RULES } from './rules'

/**
 * B-PR-32 — the factory is told of every customer action on its production (production plan §1 "Full control", §3, §6 slice 3; lead
 * picks L15, L21; review fixes R-43, R-51, R-60; Appendix C "a TOP refusal tells the office") and its wall tests PW-04 (the office
 * bell: a person limited to brand B receives nothing of A's acts), PW-09 (alerts and the bell) and PW-14 (a notice reaches a
 * supervisor or backup only while he reads that order's customer, re-checked at the fan-out). The Owner rule 2026-11-16: "One brand
 * must not be able to see anything related to any other brand. But we, as the production unit, should be able to see it all. And
 * manage it all as well."
 *
 * On a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), the core, files,
 * production and numbering seeds, the production two-brand harness (brand A = the seeds' P1 with SEED-SO-0002 and its new order, both
 * Urgent; brand B = the threads' second brand with SEED-SO-B001) and its supervisor people (REAL users with live roles: supervisorA
 * limited to A, backupA over every customer, officeB and plannerB limited to B, noThread without threads.read, inactive SUSPENDED).
 * A's supervisor and backup are set through B-PR-42a's real route. The customer's acts are the events their commands emit, written
 * here with the requests and approvals they name (made-up rows, the database's rules off for them as a partner's command would not
 * be in this harness); the fan-out runs in-process as the system, as the worker does.
 *
 *   - urgency: the customer's own mark (one event per command and customer: a bulk mark is ONE bell item per person, one group of
 *     the batch), back to Regular, a new order of its list, an undo; ours tell nobody here; each supervisor counts only his orders;
 *   - asks: one order (while it waits; one with a batchId skipped); a batch told ONCE on batch_asked; a batch's Undo told once;
 *   - our counter-offer answered; a production approval answered; a refused TOP; a refused new date, not to the person its follow-up
 *     task told; development samples, counter-offers' approvals and a new date accepted tell nothing;
 *   - PW-04 / PW-09 / PW-14: a customer with no supervisor → the holders of production.brand.manage who read it (never a person
 *     limited to the other customer); an event naming another customer's order tells nothing; a read taken away is re-checked at the
 *     fan-out; nothing B's people receive carries anything of A;
 *   - next round PR-11 (D3 = A): a withdrawn ask's notice is settled (done) — the bell down by 1 — and its "withdrew" line stays in the
 *     list, already read; a batch's only when its last order is out; B's notices untouched; WRITTEN, NOT RUN (the lead runs it at the end).
 *   - next round PR-11b (D3 = A): a file ask the customer cancels settles its own notice (done) — the bell down by 1 — and tells nothing
 *     new (file asks have no "withdrew" line); a cancel that is no cancel, or named with brand B, settles nothing; B's open file-ask
 *     notice untouched. Who keeps the customers' orders (orders.manage) are two made-up office people of this block. WRITTEN, NOT RUN.
 *
 * The tests run in order on one database (each builds on the state the one before left). Every name is made up. Run with
 * `env -u FACTORY_REDIS_URL node scripts/factory/run-pg-tests.mjs platform/notifications/brand-notices`.
 */

const ns = 'pr3n-brand-notices'
const ids = twoBrandIds(ns)
const people = supervisorPeopleIds(ns)
const PERMISSIONS: Permission[] = ['workorders.view', 'workorders.manage', 'production.brand.manage', 'threads.read']
const SESSIONS = twoBrandSessions(ids.tenantId, ids.a, ids.b, PERMISSIONS)

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let w: ProductionTwoBrands
let system: CommandCaller
let names: { readonly a: string; readonly b: string }
let numbers: { readonly so2: string; readonly aNew: string; readonly b: string }
let aMarkers: Marker[]

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T | undefined> => (await admin<T>(sql, values))[0]

async function ok(session: string, method: 'PUT' | 'POST', url: string, payload: unknown): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': newId() }, payload: payload as object })
  expect(response.statusCode, `${method} ${url}: ${response.body.slice(0, 600)}`).toBe(200)
  return response.json() as Json
}
const settingsVersion = async (partyId: string) => (await one<{ version: number }>(`SELECT version FROM "PortalSettings" WHERE "partyId" = $1`, [partyId]))?.version ?? 0

/** Rows a partner's command would write, the database's rules off for the statements (the harness has no portal session here). */
async function replica(statements: readonly { readonly sql: string; readonly values?: unknown[] }[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query('SET LOCAL session_replication_role = replica')
    for (const statement of statements) await db.admin.query(statement.sql, statement.values ?? [])
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

/** A made-up event as the relay hands it over (its id new: the fan-out keys its command by it). */
const eventOf = (type: string, payload: Json): EventEnvelope => ({ eventId: newId(), type, version: 1, context: type.split('.')[0]!, tenantId: ids.tenantId, companyId: w.companyId, siteId: null, subject: newId(), correlationId: newId(), causationId: null, source: 'factory-api', occurredAt: new Date().toISOString(), payload }) as unknown as EventEnvelope

const urgencyEvent = (partyId: string, orderIds: readonly string[], over: Json = {}) =>
  eventOf('brand_production.urgency_changed', { partyId, orderIds: [...orderIds], urgency: 'URGENT', by: 'BRAND', change: 'MARK', locked: false, undo: false, asked: false, batchId: newId(), ...over })

interface Told {
  readonly userId: string
  readonly category: string
  readonly messageKey: string
  readonly params: Json
  readonly recordType: string
  readonly recordId: string
  readonly recordLabel: string
  readonly companyId: string | null
  readonly actorId: string | null
  readonly groupKey: string | null
}
/** The notifications one event made, by person. */
const told = (eventId: string) =>
  admin<Told>(
    `SELECT "userId", category::text AS category, "messageKey", params, "recordType", "recordId", "recordLabel", "companyId", "actorId", "groupKey" FROM "Notification" WHERE "tenantId" = $1 AND "eventId" = $2 ORDER BY "userId"`,
    [ids.tenantId, eventId],
  )
/** Fans one event out and answers who was told. */
async function tell(event: EventEnvelope): Promise<Told[]> {
  await fanOut(system, event)
  return told(event.eventId)
}
const whoOf = (rows: readonly Told[]) => rows.map((row) => row.userId).sort()

/** Who of the test's people a step must never reach (PW-04, PW-14). */
const outsideA = () => [people.officeB, people.plannerB, people.noThread, people.inactive]

/** A made-up request of a customer's order (OPEN unless said), written as the partner's command would. */
async function request(input: { readonly orderId: string; readonly partyId: string; readonly kind: string; readonly batchId?: string | null; readonly status?: string }): Promise<string> {
  const id = newId()
  await replica([
    {
      sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, reason, "batchId") VALUES ($1, $2, $3, $4, $5, $6::"OrderChangeRequestKind", $7::"OrderChangeRequestStatus", 'Made-up: as the customer wrote it', $8)`,
      values: [id, ids.tenantId, w.companyId, input.partyId, input.orderId, input.kind, input.status ?? 'OPEN', input.batchId ?? null],
    },
  ])
  return id
}

/** A made-up answered approval request of a customer (the answer as its link or portal wrote it). */
async function answered(input: { readonly recordType: string; readonly recordId: string; readonly partyId: string; readonly kind: string; readonly status: string }): Promise<string> {
  const id = newId()
  await replica([
    {
      sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, answer, "typedName", "answeredAt", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7::"ApprovalKind", 'Made-up: is it right?', now() + interval '5 days', $8::"ApprovalStatus", 'Made-up: our words', 'Made-up Signer', now(), now(), now())`,
      values: [id, ids.tenantId, w.companyId, input.recordType, input.recordId, input.partyId, input.kind, input.status],
    },
  ])
  return id
}
const answeredEvent = (requestId: string, input: { readonly recordType: string; readonly recordId: string; readonly partyId: string; readonly kind: string; readonly status: string }) =>
  eventOf('approval_request.answered', { requestId, kind: input.kind, recordType: input.recordType, recordId: input.recordId, partyId: input.partyId, status: input.status, via: 'PORTAL', markedUp: false })

/** A made-up sample round of a customer, of our own style (its revision 1). */
async function sampleRound(partyId: string, kind: string): Promise<{ readonly id: string; readonly number: string }> {
  const id = newId()
  const number = `T-PR32-SMP-${id.slice(-6)}`
  const revision = (await one<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY id LIMIT 1`, [w.styleId]))!.id
  await replica([
    {
      sql: `INSERT INTO "SampleRound" (id, "tenantId", "companyId", number, "styleId", "revisionId", kind, "partyId", cells, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7::"SampleKind", $8, '[]'::jsonb, now(), now())`,
      values: [id, ids.tenantId, w.companyId, number, w.styleId, revision, kind, partyId],
    },
  ])
  return { id, number }
}

/** A person's live read of every customer narrowed to one (his role assignment's parties), and back. */
const assignmentOf = (key: 'supervisorA' | 'backupA') => `ffffffff${seedUuid(ns, `two-brands:supervisor-people:assignment:${key}`).slice(8)}`
async function limitedTo<T>(keys: readonly ('supervisorA' | 'backupA')[], partyId: string, run: () => Promise<T>): Promise<T> {
  const before = new Map<string, string[]>()
  for (const key of keys) before.set(key, (await one<{ parties: string[] }>(`SELECT "partyIds"::text[] AS parties FROM "RoleAssignment" WHERE id = $1`, [assignmentOf(key)]))!.parties)
  for (const key of keys) await admin(`UPDATE "RoleAssignment" SET "partyIds" = $2::uuid[] WHERE id = $1`, [assignmentOf(key), [partyId]])
  try {
    return await run()
  } finally {
    for (const key of keys) await admin(`UPDATE "RoleAssignment" SET "partyIds" = $2::uuid[] WHERE id = $1`, [assignmentOf(key), before.get(key) ?? []])
  }
}

beforeAll(async () => {
  db = await migratedDatabase('pr3n_brand_notices')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  await seedFiles({ db: database, namespace: ns })
  await seedProduction({ db: database, namespace: ns })
  await seedNumbering({ db: database, namespace: ns })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session']) as keyof typeof SESSIONS] ?? null) },
  )
  w = await productionTwoBrands({ db, database, app, namespace: ns })
  expect(await supervisorPeople({ database, namespace: ns }, w)).toEqual(people)
  system = callerFor(database, systemContext(ids.tenantId, newId()))
  const nameOf = async (partyId: string) => (await one<{ name: string }>(`SELECT coalesce("tradeName", "legalName") AS name FROM "Party" WHERE id = $1`, [partyId]))!.name
  const numberOf = async (orderId: string) => (await one<{ number: string }>(`SELECT number FROM "SalesOrder" WHERE id = $1`, [orderId]))!.number
  names = { a: await nameOf(ids.a), b: await nameOf(ids.b) }
  numbers = { so2: await numberOf(w.production.urgent[0]), aNew: await numberOf(w.production.urgent[1]), b: await numberOf(w.b.salesOrderId) }
  expect(numbers.so2 < numbers.aNew).toBe(true)
  aMarkers = await markersOf(db, ids.a)
  // A's supervisor and backup, through B-PR-42a's real route.
  await ok('office.all', 'PUT', `/production/brands/${ids.a}/supervisor`, { supervisorId: people.supervisorA, backupId: people.backupA, version: await settingsVersion(ids.a) })
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('B-PR-32 the rule', () => {
  it('is registered once, on the customer’s acts', () => {
    expect(FAN_OUT_RULES.filter((rule) => BRAND_PRODUCTION_RULES.includes(rule))).toHaveLength(BRAND_PRODUCTION_RULES.length)
    for (const type of ['brand_production.urgency_changed', 'order_change_request.asked', 'order_change_request.batch_asked', 'order_change_request.withdrawn', 'order_change_request.counter_answered', 'approval_request.answered']) expect(fanOutEvents(), type).toContain(type)
  })
})

describe('B-PR-32 the customer’s urgency (one event per command and customer)', { timeout: 120_000 }, () => {
  it('a bulk mark: ONE item per person — the supervisor and the backup — over the orders, one bell group of the batch; FOLLOWING; nobody of B', async () => {
    const [so2, aNew] = w.production.urgent
    const event = urgencyEvent(ids.a, [aNew, so2])
    const rows = await tell(event)
    expect(whoOf(rows)).toEqual([people.supervisorA, people.backupA].sort())
    const batchId = (event.payload as Json).batchId as string
    for (const row of rows) {
      expect(row).toMatchObject({ category: 'FOLLOWING', messageKey: 'notifications.production.customerUrgentMany', recordType: 'SalesOrder', recordId: so2, recordLabel: numbers.so2, companyId: w.companyId, actorId: null, groupKey: `batch:${batchId}:FOLLOWING` })
      expect(row.params).toEqual({ customer: names.a, count: 2 })
    }
    // One order: its own words; back to Regular, a new order of its list, an undo — each its own.
    expect((await tell(urgencyEvent(ids.a, [aNew])))[0]).toMatchObject({ messageKey: 'notifications.production.customerUrgent', recordId: aNew, params: { customer: names.a, count: 1 } })
    expect((await tell(urgencyEvent(ids.a, [so2], { urgency: 'REGULAR' })))[0]?.messageKey).toBe('notifications.production.customerRegular')
    expect((await tell(urgencyEvent(ids.a, [so2, aNew], { change: 'ORDER' })))[0]?.messageKey).toBe('notifications.production.customerReordered')
    expect((await tell(urgencyEvent(ids.a, [so2, aNew], { undo: true, urgency: 'REGULAR' })))[0]?.messageKey).toBe('notifications.production.customerUndidMany')
  })

  it('ours tell nobody here: set back, locked, unlocked, our mark, our yes to its "Urgent – asked"', async () => {
    const [so2] = w.production.urgent
    for (const over of [{ by: 'FACTORY', change: 'SET_BACK', urgency: 'REGULAR' }, { by: 'FACTORY', change: 'LOCK', urgency: 'REGULAR', locked: true }, { by: 'FACTORY', change: 'UNLOCK', urgency: 'REGULAR' }, { by: 'FACTORY', change: 'MARK' }, { by: 'FACTORY', change: 'MARK', asked: true }]) {
      expect(await tell(urgencyEvent(ids.a, [so2], over)), JSON.stringify(over)).toEqual([])
    }
  })

  it('each supervisor counts only the orders he supervises: an order’s own supervisor beside the customer’s default', async () => {
    const [so2, aNew] = w.production.urgent
    await ok('office.all', 'POST', '/production/orders/supervisor', { orderIds: [aNew], supervisorId: people.backupA })
    try {
      const rows = await tell(urgencyEvent(ids.a, [so2, aNew]))
      // supervisorA (the default) supervises SEED-SO-0002 only; backupA is aNew's own supervisor and the customer's backup: both.
      expect(rows.find((row) => row.userId === people.supervisorA)).toMatchObject({ messageKey: 'notifications.production.customerUrgent', recordId: so2, params: { count: 1 } })
      expect(rows.find((row) => row.userId === people.backupA)).toMatchObject({ messageKey: 'notifications.production.customerUrgentMany', recordId: so2, params: { count: 2 } })
      expect(rows).toHaveLength(2)
    } finally {
      await ok('office.all', 'POST', '/production/orders/supervisor', { orderIds: [aNew], supervisorId: null })
    }
  })
})

describe('B-PR-32 the customer’s asks: one order, one batch, an Undo, our counter-offer', { timeout: 120_000 }, () => {
  let hold: string
  let batchId: string
  let resumes: string[]

  it('an ask of one order: told while it waits (APPROVAL, "answer in Approvals"); one that carries a batchId is skipped; a forged one tells nothing', async () => {
    const [, aNew] = w.production.urgent
    hold = await request({ orderId: aNew, partyId: ids.a, kind: 'HOLD' })
    const payload = { requestId: hold, orderId: aNew, partyId: ids.a, kind: 'HOLD', lines: 0, wholeOrder: true }
    const rows = await tell(eventOf('order_change_request.asked', payload))
    expect(whoOf(rows)).toEqual([people.supervisorA, people.backupA].sort())
    for (const row of rows) expect(row).toMatchObject({ category: 'APPROVAL', messageKey: 'notifications.production.customerAskedHold', recordType: 'SalesOrder', recordId: aNew, params: { customer: names.a, count: 1 } })
    // R-51: a request of a batch is told by its batch_asked, never on its own.
    expect(await tell(eventOf('order_change_request.asked', { ...payload, batchId: newId() }))).toEqual([])
    // Named with the other customer, or no such request: nothing.
    expect(await tell(eventOf('order_change_request.asked', { ...payload, partyId: ids.b }))).toEqual([])
    expect(await tell(eventOf('order_change_request.asked', { ...payload, requestId: newId() }))).toEqual([])
  })

  it('a bulk ask: ONE notice per batch on batch_asked ("asks to resume 2 orders"), one bell group; its requests’ own asked tell nothing', async () => {
    const [so2, aNew] = w.production.urgent
    batchId = newId()
    resumes = [await request({ orderId: so2, partyId: ids.a, kind: 'RESUME', batchId }), await request({ orderId: aNew, partyId: ids.a, kind: 'RESUME', batchId })].sort()
    const rows = await tell(eventOf('order_change_request.batch_asked', { batchId, partyId: ids.a, kind: 'RESUME', count: 2 }))
    expect(whoOf(rows)).toEqual([people.supervisorA, people.backupA].sort())
    for (const row of rows) expect(row).toMatchObject({ category: 'APPROVAL', messageKey: 'notifications.production.customerAskedResumeMany', recordId: so2, params: { customer: names.a, count: 2 }, groupKey: `batch:${batchId}:APPROVAL` })
    for (const requestId of resumes) {
      const row = (await one<{ orderId: string }>(`SELECT "orderId" FROM "OrderChangeRequest" WHERE id = $1`, [requestId]))!
      expect(await tell(eventOf('order_change_request.asked', { requestId, orderId: row.orderId, partyId: ids.a, kind: 'RESUME', lines: 0, wholeOrder: true, batchId }))).toEqual([])
    }
    // Another customer's batch id, or another kind: nothing of A's batch.
    expect(await tell(eventOf('order_change_request.batch_asked', { batchId, partyId: ids.b, kind: 'RESUME', count: 2 }))).toEqual([])
    expect(await tell(eventOf('order_change_request.batch_asked', { batchId, partyId: ids.a, kind: 'HOLD', count: 2 }))).toEqual([])
  })

  it('a batch’s Undo (one withdrawn per request, no batchId) is told ONCE, by the first request; a withdrawal alone its own', async () => {
    const at = new Date('2026-11-18T09:00:00.000Z')
    await replica([{ sql: `UPDATE "OrderChangeRequest" SET status = 'WITHDRAWN', "withdrawnAt" = $2 WHERE id = ANY($1::uuid[])`, values: [resumes, at] }])
    const events: EventEnvelope[] = []
    for (const requestId of resumes) {
      const row = (await one<{ orderId: string }>(`SELECT "orderId" FROM "OrderChangeRequest" WHERE id = $1`, [requestId]))!
      events.push(eventOf('order_change_request.withdrawn', { requestId, orderId: row.orderId, partyId: ids.a, kind: 'RESUME' }))
    }
    const first = await tell(events[0]!)
    expect(whoOf(first)).toEqual([people.supervisorA, people.backupA].sort())
    for (const row of first) expect(row).toMatchObject({ category: 'APPROVAL', messageKey: 'notifications.production.customerWithdrewMany', params: { customer: names.a, count: 2 }, groupKey: `batch:${batchId}:APPROVAL` })
    expect(await tell(events[1]!)).toEqual([])

    const [, aNew] = w.production.urgent
    await replica([{ sql: `UPDATE "OrderChangeRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE id = $1`, values: [hold] }])
    const alone = await tell(eventOf('order_change_request.withdrawn', { requestId: hold, orderId: aNew, partyId: ids.a, kind: 'HOLD' }))
    expect(alone.map((row) => row.messageKey)).toEqual(['notifications.production.customerWithdrew', 'notifications.production.customerWithdrew'])
    for (const row of alone) expect(row.groupKey).not.toMatch(/^batch:/)
  })

  it('our counter-offer answered: its no is a decision, its yes waits for our accept', async () => {
    const [, aNew] = w.production.urgent
    const change = await request({ orderId: aNew, partyId: ids.a, kind: 'CHANGE', status: 'COUNTERED' })
    const payload = { requestId: change, orderId: aNew, partyId: ids.a, kind: 'CHANGE', answer: 'ACCEPTED' }
    const yes = await tell(eventOf('order_change_request.counter_answered', payload))
    expect(yes.map((row) => row.messageKey)).toEqual(['notifications.production.customerCounterAccepted', 'notifications.production.customerCounterAccepted'])
    const no = await tell(eventOf('order_change_request.counter_answered', { ...payload, answer: 'REFUSED' }))
    expect(no.map((row) => row.messageKey)).toEqual(['notifications.production.customerCounterRefused', 'notifications.production.customerCounterRefused'])
    for (const row of [...yes, ...no]) expect(row).toMatchObject({ category: 'APPROVAL', recordId: aNew, params: { customer: names.a, count: 1 } })
    expect(await tell(eventOf('order_change_request.counter_answered', { ...payload, partyId: ids.b }))).toEqual([])
  })
})

describe('B-PR-32 the customer’s production approvals answered', { timeout: 120_000 }, () => {
  it('a refused top of production tells the office (it gates nothing: quality decides) — the customer’s default and backup, on the round', async () => {
    const round = await sampleRound(ids.a, 'TOP_OF_PRODUCTION')
    const input = { recordType: 'SampleRound', recordId: round.id, partyId: ids.a, kind: 'SAMPLE', status: 'REFUSED' }
    const rows = await tell(answeredEvent(await answered(input), input))
    expect(whoOf(rows)).toEqual([people.supervisorA, people.backupA].sort())
    for (const row of rows) expect(row).toMatchObject({ category: 'APPROVAL', messageKey: 'notifications.production.customerRefusedTop', recordType: 'SampleRound', recordId: round.id, recordLabel: round.number, params: { customer: names.a }, actorId: null })
    // A PP sample approved, a size set approved with changes: their own words.
    const pp = await sampleRound(ids.a, 'PRE_PRODUCTION')
    const ppInput = { ...input, recordId: pp.id, status: 'APPROVED' }
    expect((await tell(answeredEvent(await answered(ppInput), ppInput)))[0]?.messageKey).toBe('notifications.production.customerApprovedSample')
    const sizeSet = await sampleRound(ids.a, 'SIZE_SET')
    const sizeInput = { ...input, recordId: sizeSet.id, status: 'APPROVED_WITH_CHANGES' }
    expect((await tell(answeredEvent(await answered(sizeInput), sizeInput)))[0]?.messageKey).toBe('notifications.production.customerApprovedSampleChanges')
  })

  it('a development sample, a new date accepted, a counter-offer’s approval, an answer named with the other customer: nothing', async () => {
    const proto = await sampleRound(ids.a, 'PROTO')
    const protoInput = { recordType: 'SampleRound', recordId: proto.id, partyId: ids.a, kind: 'SAMPLE', status: 'REFUSED' }
    expect(await tell(answeredEvent(await answered(protoInput), protoInput))).toEqual([])
    const [so2] = w.production.urgent
    const dateInput = { recordType: 'SalesOrder', recordId: so2, partyId: ids.a, kind: 'REPROMISE', status: 'APPROVED' }
    expect(await tell(answeredEvent(await answered(dateInput), dateInput))).toEqual([])
    const top = await sampleRound(ids.a, 'TOP_OF_PRODUCTION')
    const topInput = { recordType: 'SampleRound', recordId: top.id, partyId: ids.a, kind: 'SAMPLE', status: 'REFUSED' }
    const requestId = await answered(topInput)
    expect(await tell(answeredEvent(requestId, { ...topInput, partyId: ids.b }))).toEqual([])
    expect(await tell(answeredEvent(requestId, { ...topInput, status: 'APPROVED' }))).toEqual([])
  })

  it('a refused new date: not to the person its follow-up task told (B-PR-28: the task’s id is the request’s), to the backup', async () => {
    const [so2] = w.production.urgent
    const input = { recordType: 'SalesOrder', recordId: so2, partyId: ids.a, kind: 'REPROMISE', status: 'REFUSED' }
    const requestId = await answered(input)
    await replica([
      {
        sql: `INSERT INTO "Task" (id, "tenantId", "companyId", "partyId", title, "recordType", "recordId", "recordLabel", "assigneeId", "assignedById", "assignedAt", checklist, status, "createdAt", "updatedAt")
              VALUES ($1, $2, $3, $4, 'Made-up: the customer refused the new date', 'SalesOrder', $5, $6, $7, $7, now(), '[]'::jsonb, 'OPEN', now(), now())`,
        values: [requestId, ids.tenantId, w.companyId, ids.a, so2, numbers.so2, people.supervisorA],
      },
    ])
    const rows = await tell(answeredEvent(requestId, input))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ userId: people.backupA, category: 'APPROVAL', messageKey: 'notifications.production.customerRefusedNewDate', recordType: 'SalesOrder', recordId: so2, params: { customer: names.a } })
  })
})

// ---- fix-pr-4 (pr3n open point, lead decision): the office person who asked the customer is told of its answer too ---------------
describe('fix-pr-4 the office person who asked: the counter-offer’s maker and the approval request’s, while active and reading the customer', { timeout: 120_000 }, () => {
  const askers: string[] = []
  /** A made-up office person of the plan role (threads.read), limited to these customers, made for this step. */
  async function officePerson(key: string, partyIds: readonly string[]): Promise<string> {
    const id = newId()
    const roleId = `ffffffff${seedUuid(ns, 'two-brands:supervisor-people:role:plan').slice(8)}`
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId: newId() }, (client) =>
      client.$transaction(async (tx) => {
        await tx.user.create({ data: { id, email: `${key}.${ns}@example.com`, displayName: `T ${key} (made up)`, status: 'ACTIVE', requireMfa: false }, select: { id: true } })
        await tx.roleAssignment.create({ data: { id: newId(), userId: id, roleId, allCompanies: true, partyIds: [...partyIds], validFrom: new Date(Date.now() - 60_000) }, select: { id: true } })
      }),
    )
    askers.push(id)
    return id
  }
  afterAll(async () => {
    // Out of the later steps' fallbacks (the plan role holds production.brand.manage).
    if (askers.length > 0) await admin(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = ANY($1::uuid[])`, [askers])
  })

  it('our counter-offer answered: its maker is told beside the supervisor and the backup — once; never one limited to the other customer or suspended', async () => {
    const [, aNew] = w.production.urgent
    const askerA = await officePerson('t-fixpr4-counter-a', [ids.a])
    const counterBy = async (userId: string) => {
      const change = await request({ orderId: aNew, partyId: ids.a, kind: 'CHANGE', status: 'COUNTERED' })
      await replica([{ sql: `UPDATE "OrderChangeRequest" SET "counteredById" = $2, "counteredAt" = now() WHERE id = $1`, values: [change, userId] }])
      return tell(eventOf('order_change_request.counter_answered', { requestId: change, orderId: aNew, partyId: ids.a, kind: 'CHANGE', answer: 'REFUSED' }))
    }
    const rows = await counterBy(askerA)
    expect(whoOf(rows)).toEqual([people.supervisorA, people.backupA, askerA].sort())
    for (const row of rows) expect(row).toMatchObject({ category: 'APPROVAL', messageKey: 'notifications.production.customerCounterRefused', recordType: 'SalesOrder', recordId: aNew, params: { customer: names.a, count: 1 }, actorId: null })
    // The supervisor who countered: told once.
    expect(whoOf(await counterBy(people.supervisorA))).toEqual([people.supervisorA, people.backupA].sort())
    // The wall: limited to the other customer, without threads.read, suspended — never told.
    for (const userId of [people.plannerB, people.noThread, people.inactive]) expect(whoOf(await counterBy(userId)), userId).toEqual([people.supervisorA, people.backupA].sort())
  })

  it('a production approval answered: the person who sent the request is told too; one limited to the other customer is not', async () => {
    const askerA = await officePerson('t-fixpr4-approval-a', [ids.a])
    const sentBy = async (userId: string) => {
      const round = await sampleRound(ids.a, 'TOP_OF_PRODUCTION')
      const input = { recordType: 'SampleRound', recordId: round.id, partyId: ids.a, kind: 'SAMPLE', status: 'REFUSED' }
      const requestId = await answered(input)
      await replica([{ sql: `UPDATE "ApprovalRequest" SET "createdById" = $2 WHERE id = $1`, values: [requestId, userId] }])
      return { round, rows: await tell(answeredEvent(requestId, input)) }
    }
    const { round, rows } = await sentBy(askerA)
    expect(whoOf(rows)).toEqual([people.supervisorA, people.backupA, askerA].sort())
    for (const row of rows) expect(row).toMatchObject({ messageKey: 'notifications.production.customerRefusedTop', recordType: 'SampleRound', recordId: round.id, params: { customer: names.a } })
    expect(whoOf((await sentBy(people.officeB)).rows)).toEqual([people.supervisorA, people.backupA].sort())
  })
})
// ---- end fix-pr-4

describe('B-PR-32 the wall: PW-04, PW-09, PW-14', { timeout: 120_000 }, () => {
  it('a customer with no supervisor or backup: the holders of production.brand.manage who read it — never a person limited to the other customer', async () => {
    const rows = await tell(urgencyEvent(ids.b, [w.b.salesOrderId]))
    const who = whoOf(rows)
    expect(who).toEqual(expect.arrayContaining([people.officeB, people.plannerB, people.backupA]))
    for (const userId of [people.supervisorA, people.noThread, people.inactive]) expect(who, userId).not.toContain(userId)
    for (const row of rows) expect(row).toMatchObject({ messageKey: 'notifications.production.customerUrgent', recordId: w.b.salesOrderId, recordLabel: numbers.b, params: { customer: names.b, count: 1 } })
    expect(findMarkers(rows, aMarkers)).toEqual([])
    // B's supervisor named: only he is told (the managers are the fallback only).
    await ok('office.all', 'PUT', `/production/brands/${ids.b}/supervisor`, { supervisorId: people.officeB, backupId: null, version: await settingsVersion(ids.b) })
    expect(whoOf(await tell(urgencyEvent(ids.b, [w.b.salesOrderId])))).toEqual([people.officeB])
  })

  it('an event that names another customer’s order tells nothing of it, to anybody', async () => {
    const [so2, aNew] = w.production.urgent
    expect(await tell(urgencyEvent(ids.b, [so2, aNew]))).toEqual([])
    expect(await tell(urgencyEvent(ids.a, [w.b.salesOrderId]))).toEqual([])
    // Mixed: only the event's customer's own order is told.
    const mixed = await tell(urgencyEvent(ids.a, [w.b.salesOrderId, so2]))
    expect(whoOf(mixed)).toEqual([people.supervisorA, people.backupA].sort())
    for (const row of mixed) expect(row).toMatchObject({ recordId: so2, params: { count: 1 } })
  })

  it('PW-14: re-checked at the fan-out — the supervisor whose read of A was taken away is not told (the backup is); neither reading A: no test person is', async () => {
    const [so2] = w.production.urgent
    const withoutHim = await limitedTo(['supervisorA'], ids.b, () => tell(urgencyEvent(ids.a, [so2])))
    expect(whoOf(withoutHim)).toEqual([people.backupA])
    const neither = await limitedTo(['supervisorA', 'backupA'], ids.b, () => tell(urgencyEvent(ids.a, [so2])))
    for (const userId of [people.supervisorA, people.backupA, ...outsideA()]) expect(whoOf(neither), userId).not.toContain(userId)
    // His read back: he is told again.
    expect(whoOf(await tell(urgencyEvent(ids.a, [so2])))).toEqual([people.supervisorA, people.backupA].sort())
  })

  it('PW-04 / PW-09: everything a person limited to B was ever told of this suite names only B — none of A’s orders, rounds, names or ids', async () => {
    const rows = await admin<Told>(
      `SELECT "userId", category::text AS category, "messageKey", params, "recordType", "recordId", "recordLabel", "companyId", "actorId", "groupKey" FROM "Notification" WHERE "tenantId" = $1 AND "userId" = ANY($2::uuid[]) AND "messageKey" LIKE 'notifications.production.customer%'`,
      [ids.tenantId, [people.officeB, people.plannerB]],
    )
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row, JSON.stringify(row)).toMatchObject({ recordId: w.b.salesOrderId, params: { customer: names.b } })
    expect(findMarkers(rows, aMarkers)).toEqual([])
  })
})

/** Next round PR-11 / PR-11b (D3 = A): each person's bell as GET /notifications/counts counts it: their unread OPEN rows (not done, not snoozed), the office's only. */
const bells = async (userIds: readonly string[]): Promise<Record<string, number>> =>
  Object.fromEntries(
    (
      await admin<{ userId: string; unread: number }>(
        `SELECT u.id::text AS "userId", (SELECT count(*)::int FROM "Notification" n WHERE n."tenantId" = $1 AND n."userId" = u.id AND n."partyId" IS NULL AND n."readAt" IS NULL AND n."doneAt" IS NULL AND (n."snoozedAt" IS NULL OR n."snoozedUntil" <= now())) AS unread FROM unnest($2::uuid[]) AS u(id)`,
        [ids.tenantId, [...userIds]],
      )
    ).map((row) => [row.userId, row.unread]),
  )
/** The read and done marks of the notifications one event made, by person. */
const states = (eventId: string) => admin<{ readAt: Date | null; doneAt: Date | null }>(`SELECT "readAt", "doneAt" FROM "Notification" WHERE "tenantId" = $1 AND "eventId" = $2 ORDER BY "userId"`, [ids.tenantId, eventId])

describe('next round PR-11 (D3 = A): a withdrawn ask — its notice settled, the bell down by 1, the "withdrew" line stays (read); brand B untouched', { timeout: 120_000 }, () => {
  const withdraw = (requestIds: readonly string[]) => replica([{ sql: `UPDATE "OrderChangeRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE id = ANY($1::uuid[])`, values: [[...requestIds]] }])

  it('one order: the ask is 1 on the bell of each person told; withdrawn: its notice done, the bell back by 1, the "withdrew" line in the list already read; B\'s ask still waits', async () => {
    const [, aNew] = w.production.urgent
    // Brand B's own ask, told before: it must stay as it is.
    const bRequest = await request({ orderId: w.b.salesOrderId, partyId: ids.b, kind: 'HOLD' })
    const bAsked = eventOf('order_change_request.asked', { requestId: bRequest, orderId: w.b.salesOrderId, partyId: ids.b, kind: 'HOLD', lines: 0, wholeOrder: true })
    const bRows = await tell(bAsked)
    expect(bRows.length).toBeGreaterThan(0)
    const everyone = [...new Set([...Object.values(people), ...whoOf(bRows)])]
    const before = await bells(everyone)

    const hold = await request({ orderId: aNew, partyId: ids.a, kind: 'HOLD' })
    const asked = eventOf('order_change_request.asked', { requestId: hold, orderId: aNew, partyId: ids.a, kind: 'HOLD', lines: 0, wholeOrder: true })
    const askRows = await tell(asked)
    expect(whoOf(askRows)).toEqual([people.supervisorA, people.backupA].sort())
    for (const row of askRows) expect(row.params).toEqual({ customer: names.a, count: 1, requestIds: [hold] })
    const told = new Set(whoOf(askRows))
    expect(await bells(everyone)).toEqual(Object.fromEntries(everyone.map((userId) => [userId, before[userId]! + (told.has(userId) ? 1 : 0)])))

    await withdraw([hold])
    const withdrawn = eventOf('order_change_request.withdrawn', { requestId: hold, orderId: aNew, partyId: ids.a, kind: 'HOLD' })
    const lines = await tell(withdrawn)
    expect(lines.map((row) => row.messageKey)).toEqual(['notifications.production.customerWithdrew', 'notifications.production.customerWithdrew'])
    // The bell down by 1: where it was before the ask.
    expect(await bells(everyone)).toEqual(before)
    for (const row of await states(asked.eventId)) expect(row).toMatchObject({ readAt: expect.any(Date), doneAt: expect.any(Date) })
    // The "withdrew" line stays in the list (open), already read.
    for (const row of await states(withdrawn.eventId)) expect(row).toMatchObject({ readAt: expect.any(Date), doneAt: null })
    // Brand B: untouched.
    expect(await states(bAsked.eventId)).toEqual(bRows.map(() => ({ readAt: null, doneAt: null })))
    // The fan-out's audit row says how many it settled (never who).
    const audit = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'notifications.fanOut' AND "recordId" = $2`, [ids.tenantId, withdrawn.eventId])
    expect(audit?.after).toMatchObject({ settled: 2 })
    // A repeat of the job: nothing more.
    await fanOut(system, withdrawn)
    expect(await bells(everyone)).toEqual(before)
  })

  it('a batch: its notice stays while one of its orders still waits; the last one withdrawn settles it; a withdrawal named with brand B settles nothing of A', async () => {
    const [so2, aNew] = w.production.urgent
    const batchId = newId()
    const resumes = [await request({ orderId: so2, partyId: ids.a, kind: 'RESUME', batchId }), await request({ orderId: aNew, partyId: ids.a, kind: 'RESUME', batchId })].sort()
    const asked = eventOf('order_change_request.batch_asked', { batchId, partyId: ids.a, kind: 'RESUME', count: 2 })
    const askRows = await tell(asked)
    expect(askRows.length).toBe(2)
    for (const row of askRows) expect(row.params).toEqual({ customer: names.a, count: 2, requestIds: resumes })
    const everyone = Object.values(people)
    const afterAsk = await bells(everyone)

    // One order taken back: the other still waits — the batch's notice stays on the bell; its "withdrew" line comes read.
    await withdraw([resumes[0]!])
    const firstOrder = (await one<{ orderId: string }>(`SELECT "orderId" FROM "OrderChangeRequest" WHERE id = $1`, [resumes[0]]))!.orderId
    await tell(eventOf('order_change_request.withdrawn', { requestId: resumes[0], orderId: firstOrder, partyId: ids.a, kind: 'RESUME' }))
    for (const row of await states(asked.eventId)) expect(row).toEqual({ readAt: null, doneAt: null })
    expect(await bells(everyone)).toEqual(afterAsk)
    // Named with brand B: nothing (the wall).
    const secondOrder = (await one<{ orderId: string }>(`SELECT "orderId" FROM "OrderChangeRequest" WHERE id = $1`, [resumes[1]]))!.orderId
    await withdraw([resumes[1]!])
    expect(await tell(eventOf('order_change_request.withdrawn', { requestId: resumes[1], orderId: secondOrder, partyId: ids.b, kind: 'RESUME' }))).toEqual([])
    for (const row of await states(asked.eventId)) expect(row).toEqual({ readAt: null, doneAt: null })
    // The last one: settled, the bell down by 1 for each person told.
    await tell(eventOf('order_change_request.withdrawn', { requestId: resumes[1], orderId: secondOrder, partyId: ids.a, kind: 'RESUME' }))
    for (const row of await states(asked.eventId)) expect(row).toMatchObject({ doneAt: expect.any(Date) })
    const told = new Set(whoOf(askRows))
    expect(await bells(everyone)).toEqual(Object.fromEntries(everyone.map((userId) => [userId, afterAsk[userId]! - (told.has(userId) ? 1 : 0)])))
  })
})

describe('next round PR-11b (D3 = A): a cancelled file ask — its notice settled, the bell down by 1, no line; brand B\'s open file ask untouched', { timeout: 120_000 }, () => {
  /** Who keeps the customers' orders (orders.manage: the file-ask notice's readers): one over every customer, one limited to brand B. */
  const sales = { all: newId(), b: newId() }
  /** The customers' people who ask (made up; their asks are planted as the portal's command writes them). */
  const askers = { a: newId(), b: newId() }

  beforeAll(async () => {
    const actorId = newId()
    const at = new Date('2026-11-10T08:00:00.000Z')
    await database.withScope({ audience: 'office', tenantId: ids.tenantId, actorId }, (client) =>
      client.$transaction(async (tx) => {
        const roleId = newId()
        await tx.role.create({ data: { id: roleId, key: 't-pr11b-orders', name: 'T orders (made up)', audience: 'OFFICE', permissions: ['orders.view', 'orders.manage', 'threads.read'], grains: [], createdAt: at }, select: { id: true } })
        for (const [key, partyIds] of [['all', []], ['b', [ids.b]]] as const) {
          await tx.user.create({ data: { id: sales[key], email: `sales-${key}.${ns}@example.com`, displayName: `T Sales ${key}`, status: 'ACTIVE', requireMfa: false, createdAt: at, createdById: actorId }, select: { id: true } })
          await tx.roleAssignment.create({ data: { id: newId(), userId: sales[key], roleId, allCompanies: true, companyIds: [], siteIds: [], partyIds: [...partyIds], validFrom: at, grantedById: actorId, createdAt: at }, select: { id: true } })
        }
      }),
    )
    await replica(
      (['a', 'b'] as const).map((key) => ({
        sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "partyId", "partnerKind") VALUES ($1, $2, $3, $4, 'ACTIVE', 'PARTNER', $5, 'CUSTOMER')`,
        values: [askers[key], ids.tenantId, `asker-${key}.${ns}@example.com`, `Made-up Asker ${key}`, ids[key]],
      })),
    )
  })

  /** A customer's OPEN ask for a file on its order, as the portal's command writes it (the database's rules off: no portal session here). */
  async function fileAsk(partyId: string, orderId: string, askedById: string): Promise<string> {
    const id = newId()
    await replica([
      {
        sql: `INSERT INTO "CustomerFileAsk" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", what, "askedById", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'SalesOrder', $5, 'Made-up: photos of the finished suit', $6, 1, now(), now())`,
        values: [id, ids.tenantId, w.companyId, partyId, orderId, askedById],
      },
    ])
    return id
  }
  /** "Cancel this ask", as the portal's command writes it. */
  const cancel = (askId: string) => replica([{ sql: `UPDATE "CustomerFileAsk" SET "withdrawnAt" = now(), version = version + 1, "updatedAt" = now() WHERE id = $1`, values: [askId] }])
  const askedEvent = (askId: string, partyId: string, orderId: string) => eventOf('customer_file_ask.asked', { askId, recordType: 'SalesOrder', recordId: orderId, partyId, again: false })
  const withdrawnEvent = (askId: string, partyId: string, orderId: string) => eventOf('customer_file_ask.withdrawn', { askId, recordType: 'SalesOrder', recordId: orderId, partyId })

  it('A asks a file: 1 on the bell of who keeps A\'s orders; cancelled: its notice done, the bell back by 1, nothing new told; B\'s open file ask still waits', async () => {
    expect(fanOutEvents()).toContain('customer_file_ask.withdrawn')
    const [so2] = w.production.urgent
    // Brand B's own open file ask, told before: it must stay as it is.
    const bAsk = await fileAsk(ids.b, w.b.salesOrderId, askers.b)
    const bAsked = askedEvent(bAsk, ids.b, w.b.salesOrderId)
    const bRows = await tell(bAsked)
    expect(whoOf(bRows)).toEqual([sales.all, sales.b].sort())
    for (const row of bRows) expect(row).toMatchObject({ messageKey: 'notifications.orders.customerAskedFile', recordId: w.b.salesOrderId, params: { customer: names.b, requestIds: [bAsk] } })
    const everyone = [sales.all, sales.b, ...Object.values(people)]
    const before = await bells(everyone)

    // A's ask: who keeps A's orders is told (never who is limited to B); the notice names its ask.
    const aAsk = await fileAsk(ids.a, so2, askers.a)
    const aAsked = askedEvent(aAsk, ids.a, so2)
    const aRows = await tell(aAsked)
    expect(whoOf(aRows)).toEqual([sales.all])
    expect(aRows[0]).toMatchObject({ category: 'ASSIGNMENT', messageKey: 'notifications.orders.customerAskedFile', recordType: 'SalesOrder', recordId: so2, params: { customer: names.a, requestIds: [aAsk] } })
    const asked = { ...before, [sales.all]: before[sales.all]! + 1 }
    expect(await bells(everyone)).toEqual(asked)

    // THE WALL: a "withdrawal" while the ask still waits, B's own open ask named, A's cancelled ask named with brand B: none settles anything.
    expect(await tell(withdrawnEvent(aAsk, ids.a, so2))).toEqual([])
    expect(await tell(withdrawnEvent(bAsk, ids.b, w.b.salesOrderId))).toEqual([])
    await cancel(aAsk)
    expect(await tell(withdrawnEvent(aAsk, ids.b, so2))).toEqual([])
    expect(await bells(everyone)).toEqual(asked)
    expect(await states(aAsked.eventId)).toEqual([{ readAt: null, doneAt: null }])

    // The customer's own cancel: its notice done, the bell back where it was; nothing new told (file asks have no "withdrew" line).
    const withdrawn = withdrawnEvent(aAsk, ids.a, so2)
    expect(await tell(withdrawn)).toEqual([])
    expect(await bells(everyone)).toEqual(before)
    expect(await states(aAsked.eventId)).toEqual([{ readAt: expect.any(Date), doneAt: expect.any(Date) }])
    // Brand B: untouched.
    expect(await states(bAsked.eventId)).toEqual(bRows.map(() => ({ readAt: null, doneAt: null })))
    // The fan-out's audit row says how many it settled (never who).
    const audit = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'notifications.fanOut' AND "recordId" = $2`, [ids.tenantId, withdrawn.eventId])
    expect(audit?.after).toMatchObject({ eventType: 'customer_file_ask.withdrawn', rules: ['orders.customerWithdrewFileAsk'], made: 0, settled: 1 })
    // A repeat of the job: nothing more.
    await fanOut(system, withdrawn)
    expect(await bells(everyone)).toEqual(before)
  })
})
