import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { PROPOSE_ACTION } from '@nexus/factory-domain/planning/promise-keep/repromise'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { quotedPhraseKeyOf, sayPhraseWords } from './record-links' // B-SC-005

/**
 * B-TH-077 (threads plan TH-6; X-G02, ORD-G04, ORD-G09; wall W27): GET /sales/orders/:orderId/links — what points at an order —
 * through the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level
 * security and the guards are real), tenant A from EVERY seed: the production seed's order with its complaint (SEED-CMP-0001)
 * and its returns, its work orders and their gate refusals. All words are made up.
 *   - its complaints and returns, each by its own right (null without it); another customer's never (W27);
 *   - planning's re-promise still waiting for sales: accept and decline with orders.manage, never by who proposed it, read only
 *     for the production manager; declined, it is gone;
 *   - the gates' refusals that still block its work orders: words for every order reader, the event with the compliance right;
 *     a refusal of another customer's work order never;
 *   - B-SC-005 (the red notice in plain words): an older sentence that quotes its phrase key (the seeds' label refusal as it was
 *     written before F-OP-313) reads the warning's own words, never the key; nothing stored changes.
 * Run with `node scripts/factory/run-pg-tests.mjs record-links`.
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'record-links-a'
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let serial = 0
const idem = () => `record-links-${Date.now()}-${++serial}`

const A = { tenant: seedUuid(NS, 'tenant') }
const grant = (permissions: readonly string[], scope: Partial<Grant> = {}): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all', ...scope })
const office = (grants: Grant[], actorId: string = newId()): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId, grants })
const SALES = ['orders.view', 'orders.manage', 'email.send', 'quality.complaints.view', 'sales.returns.view', 'compliance.certificates.view', 'planning.promise.view']
const SESSIONS: Record<string, SessionContext> = {}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
type Method = 'GET' | 'POST'
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': idem() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as Json
}
const links = (session: string) => ok(session, 'GET', `/sales/orders/${order.id}/links`)

let order: { id: string; number: string; partyId: string; companyId: string }
let other: { id: string; partyId: string }
let plannerId: string

beforeAll(async () => {
  db = await migratedDatabase('record_links')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  order = await one(`SELECT o.id, o.number, o."partyId", o."companyId" FROM "SalesOrder" o JOIN "Complaint" c ON c."salesOrderId" = o.id WHERE c."tenantId" = $1 AND c.number = 'SEED-CMP-0001'`, [A.tenant])
  other = await one(`SELECT id, "partyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" <> $2 ORDER BY number LIMIT 1`, [A.tenant, order.partyId])
  plannerId = newId()
  SESSIONS.sales = office([grant(SALES)])
  // The planner who proposes (with orders.manage too: still never decides their own proposal).
  SESSIONS.planner = office([grant(['orders.view', 'orders.manage', 'planning.promise.view', 'planning.promise.manage'])], plannerId)
  // The production manager reads orders only.
  SESSIONS.manager = office([grant(['orders.view'])])
  // A sales rep of another customer.
  SESSIONS.otherRep = office([grant(SALES, { parties: [other.partyId] })])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

describe('its complaints and returns', () => {
  it('the order’s own customer’s, each by its own right; W27: another customer’s never, and another customer’s rep finds no order', async () => {
    const answer = await links('sales')
    expect(answer.order).toEqual({ id: order.id, number: order.number })
    const complaints = await admin<{ number: string }>(`SELECT number FROM "Complaint" WHERE "salesOrderId" = $1 AND "partyId" = $2 ORDER BY number`, [order.id, order.partyId])
    expect(complaints.map((row) => row.number)).toContain('SEED-CMP-0001')
    expect(answer.complaints.map((row: Json) => row.number).sort()).toEqual(complaints.map((row) => row.number))
    expect(answer.complaints.find((row: Json) => row.number === 'SEED-CMP-0001')).toMatchObject({ status: 'TRIAGED', category: 'SAFETY', severity: 'MAJOR' })
    const returns = await admin<{ number: string }>(`SELECT number FROM "ReturnAuthorisation" WHERE "salesOrderId" = $1 AND "partyId" = $2 ORDER BY number`, [order.id, order.partyId])
    expect(returns.length).toBeGreaterThan(0)
    expect(answer.returns.map((row: Json) => row.number).sort()).toEqual(returns.map((row) => row.number))

    // A complaint of another customer: on its own order, and (if the database lets one name it at all) on this order.
    const foreign = await admin<{ number: string }>(`SELECT number FROM "Complaint" WHERE "tenantId" = $1 AND "partyId" <> $2`, [A.tenant, order.partyId])
    for (const row of foreign) expect(answer.complaints.map((entry: Json) => entry.number)).not.toContain(row.number)
    const template = await one(`SELECT * FROM "Complaint" WHERE number = 'SEED-CMP-0001' AND "tenantId" = $1`, [A.tenant])
    await admin(
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "salesOrderId", status)
       VALUES ($1, $2, $3, $4, 'SEED-CMP-9901', 'EMAIL', now(), 'Made-up words of another customer.', $5, 'NEW')`,
      [newId(), A.tenant, template.companyId, other.partyId, order.id],
    ).catch(() => null)
    expect((await links('sales')).complaints.map((entry: Json) => entry.number)).not.toContain('SEED-CMP-9901')

    // Without the complaint and return rights the sections are not drawn; another customer's rep finds no order.
    const manager = await links('manager')
    expect(manager.complaints).toBeNull()
    expect(manager.returns).toBeNull()
    expect((await call('otherRep', 'GET', `/sales/orders/${order.id}/links`)).statusCode).toBe(404)
  })
})

describe('planning’s re-promise waiting for sales', () => {
  let proposalId: string

  it('accept and decline with orders.manage, never by who proposed it; the production manager reads it only', async () => {
    const line = await one<{ id: string; seq: number; siteId: string | null }>(`SELECT id, seq, "siteId" FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq LIMIT 1`, [order.id])
    const site = line.siteId ?? (await one<{ id: string }>(`SELECT id FROM "Site" WHERE "companyId" = $1 AND kind = 'PLANT' AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [order.companyId])).id
    proposalId = newId()
    // The proposal as planning writes it (B-W2b-317): its task on the order for sales and its audit row on the order.
    await command(callerFor(database, { ...(SESSIONS.planner as Extract<SessionContext, { audience: 'office' }>), requestId: newId() }), { name: PROPOSE_ACTION, input: { test: 'record-links' } }, async (tools) => {
      await tools.tx.task.create({
        data: { id: proposalId, companyId: order.companyId, siteId: null, partyId: order.partyId, title: `Accept the new date: ${order.number} line ${line.seq}`, description: 'Made up.', recordType: 'SalesOrder', recordId: order.id, recordLabel: order.number, checklist: [], createdAt: tools.now, updatedAt: tools.now, createdById: plannerId },
        select: { id: true },
      })
      tools.audit({
        action: PROPOSE_ACTION,
        recordType: 'SalesOrder',
        recordId: order.id,
        companyId: order.companyId,
        siteId: site,
        after: { proposalId, orderLineId: line.id, siteId: site, planVersionId: null, sizes: [{ size: '52', from: null, to: '2027-01-15' }], reasonCode: 'CAPACITY', reason: 'Made-up capacity note', message: { language: 'it', subject: 'Nuova data', body: 'Parole inventate.' }, recipients: [], assigneeId: null },
      })
      return null
    })
    const sales = (await links('sales')).rePromises as Json[]
    expect(sales).toHaveLength(1)
    expect(sales[0]).toMatchObject({ id: proposalId, state: 'WAITING', line: { id: line.id, seq: line.seq }, sizes: [{ size: '52', from: null, to: '2027-01-15' }], reasonCode: 'CAPACITY', reason: 'Made-up capacity note', may: { accept: true, decline: true, tell: true } })
    expect(sales[0]!.words).toContain('52')
    expect((await links('planner')).rePromises[0].may).toEqual({ accept: false, decline: false, tell: false })
    expect((await links('manager')).rePromises[0].may).toEqual({ accept: false, decline: false, tell: false })
  })

  it('declined through planning’s own route, it no longer waits on the order', async () => {
    const declined = await call('sales', 'POST', `/planning/promises/re-promises/${proposalId}/decline`, { reason: 'Made-up: the customer needs the old date.' })
    expect(declined.statusCode, declined.body).toBe(200)
    expect((await links('sales')).rePromises).toEqual([])
  })
})

describe('the gates’ refusals', () => {
  it('a refusal that still blocks one of its work orders: words for every order reader, the event with the compliance right; never another customer’s', async () => {
    const cells = await admin<{ workOrderId: string }>(
      `SELECT DISTINCT s."workOrderId" FROM "WorkOrderSize" s JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE l."orderId" = $1
         AND NOT EXISTS (SELECT 1 FROM "WorkOrderSize" x WHERE x."workOrderId" = s."workOrderId" AND (x."partyId" IS NULL OR x."partyId" <> $2))`,
      [order.id, order.partyId],
    )
    expect(cells.length).toBeGreaterThan(0)
    const workOrder = cells[0]!.workOrderId
    const seeded = await one(`SELECT id FROM "GateEvent" WHERE "tenantId" = $1 AND outcome = 'REFUSED' AND gate = 'WORK_ORDER_RELEASE' ORDER BY "createdAt" LIMIT 1`, [A.tenant])
    const copy = (eventId: string, subjectId: string, reason: string) =>
      admin(
        `INSERT INTO "GateEvent" (id, "tenantId", "companyId", "siteId", gate, "subjectType", "subjectId", outcome, "requirementId", "styleId", "marketCode", reason, explanation, "createdAt")
         SELECT $1, "tenantId", "companyId", "siteId", gate, 'WorkOrder', $2, 'REFUSED', "requirementId", "styleId", "marketCode", $3, explanation,
                -- the newest of its kind and after the work order's release (the seeds write days to come): it still blocks
                GREATEST(now(), (SELECT max("createdAt") FROM "GateEvent"), coalesce((SELECT "releasedAt" FROM "WorkOrder" WHERE id = $2), now())) + interval '1 minute'
           FROM "GateEvent" WHERE id = $4`,
        [eventId, subjectId, reason, seeded.id],
      )
    const mine = newId()
    await copy(mine, workOrder, 'Made-up refusal: the release waits for the certificate of the jacket.')
    // Another customer's work order (none of its cells is this order's customer's).
    const foreignOrder = await admin<{ workOrderId: string }>(`SELECT DISTINCT "workOrderId" FROM "WorkOrderSize" WHERE "tenantId" = $1 AND "partyId" IS NOT NULL AND "partyId" <> $2 LIMIT 1`, [A.tenant, order.partyId])
    const theirs = newId()
    if (foreignOrder[0]) await copy(theirs, foreignOrder[0].workOrderId, 'Made-up refusal of another customer’s work order.')

    const sales = (await links('sales')).gates as Json[]
    expect(sales.find((gate) => gate.eventId === mine)).toMatchObject({ gate: 'WORK_ORDER_RELEASE', subject: { type: 'WorkOrder', id: workOrder }, reason: 'Made-up refusal: the release waits for the certificate of the jacket.' })
    expect(sales.map((gate) => gate.eventId)).not.toContain(theirs)
    expect(JSON.stringify(sales)).not.toContain('another customer')
    // Without the compliance right: the same words, no event to open.
    const manager = (await links('manager')).gates as Json[]
    const words = manager.find((gate) => gate.subject.id === workOrder && gate.reason.startsWith('Made-up refusal: the release'))
    expect(words).toMatchObject({ eventId: null, place: expect.any(String) })
  })
})

// ── B-SC-005 (stage control B: the red notice in plain words) ──
describe('B-SC-005: a refusal that quotes its phrase key reads in plain words', () => {
  const OLD = 'The label for Germany cannot print: the warning "warning.class-a" has no approved German words. Who can fix it: compliance. How: approve the German translation in Rules & markets › Phrases.'

  it('the seeds’ label refusal as first written: the warning’s approved English words in its place, never "warning.class-a"; the stored row unchanged', async () => {
    const cells = await admin<{ workOrderId: string }>(
      `SELECT DISTINCT s."workOrderId" FROM "WorkOrderSize" s JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE l."orderId" = $1
         AND NOT EXISTS (SELECT 1 FROM "WorkOrderSize" x WHERE x."workOrderId" = s."workOrderId" AND (x."partyId" IS NULL OR x."partyId" <> $2))`,
      [order.id, order.partyId],
    )
    const workOrder = cells[0]!.workOrderId
    const label = await one(`SELECT id, explanation FROM "GateEvent" WHERE "tenantId" = $1 AND outcome = 'REFUSED' AND gate = 'LABEL_PRINT' ORDER BY "createdAt" LIMIT 1`, [A.tenant])
    expect(label.explanation).toMatchObject({ phrase: 'warning.class-a' })
    const eventId = newId()
    await admin(
      `INSERT INTO "GateEvent" (id, "tenantId", "companyId", "siteId", gate, "subjectType", "subjectId", outcome, "requirementId", "styleId", "marketCode", reason, explanation, "createdAt")
       SELECT $1, "tenantId", "companyId", "siteId", gate, 'WorkOrder', $2, 'REFUSED', "requirementId", "styleId", "marketCode", $3, explanation,
              GREATEST(now(), (SELECT max("createdAt") FROM "GateEvent"), coalesce((SELECT "releasedAt" FROM "WorkOrder" WHERE id = $2), now())) + interval '1 minute'
         FROM "GateEvent" WHERE id = $4`,
      [eventId, workOrder, OLD, label.id],
    )
    const gate = ((await links('sales')).gates as Json[]).find((row) => row.eventId === eventId)
    expect(gate).toMatchObject({ gate: 'LABEL_PRINT', subject: { type: 'WorkOrder', id: workOrder } })
    expect(gate!.reason).toBe('The label for Germany cannot print: the warning "Class A garment: read the instructions before use." has no approved German words. Who can fix it: compliance. How: approve the German translation in Rules & markets › Phrases.')
    expect(JSON.stringify(await links('manager'))).not.toContain('warning.class-a')
    // Read time only: the stored sentence is as it was.
    expect((await one(`SELECT reason FROM "GateEvent" WHERE id = $1`, [eventId])).reason).toBe(OLD)
  })

  it('the rule, pure: only a quoted key its facts name; no words found — the quoted key goes', () => {
    expect(quotedPhraseKeyOf(OLD, { code: 'phrase.notApproved', phrase: 'warning.class-a', language: 'de' })).toBe('warning.class-a')
    expect(quotedPhraseKeyOf(OLD, { code: 'phrase.notApproved' })).toBeNull()
    expect(quotedPhraseKeyOf(OLD, null)).toBeNull()
    expect(quotedPhraseKeyOf('Made-up refusal: the release waits for the certificate.', { phrase: 'warning.class-a' })).toBeNull()
    expect(sayPhraseWords(OLD, 'warning.class-a', null)).toBe('The label for Germany cannot print: the warning has no approved German words. Who can fix it: compliance. How: approve the German translation in Rules & markets › Phrases.')
    expect(sayPhraseWords(OLD, 'warning.class-a', '  ')).not.toContain('warning.class-a')
    expect(sayPhraseWords(OLD, 'warning.class-a', 'Made-up warning words.')).toContain('the warning "Made-up warning words." has')
  })
})
// ── end B-SC-005 ──

// ── B-OS-004 (order shipments tab; H4-B1, H4-B2, H4-B3; wall W27): a complaint about one of its shipments only, a return of its lines
// that names another order (shown on both, each with its own pieces) and its replacement order, and the lists' "there are more" ──
describe('B-OS-004: shipment-level complaints, returns by the order’s lines, the replacement order, truncated lists', () => {
  const replica = async (sql: string, values: unknown[] = []) => {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  const linksOf = (orderId: string) => ok('sales', 'GET', `/sales/orders/${orderId}/links`)
  const sizeOf = async (lineId: string) => (await admin<{ size: string }>(`SELECT size FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size LIMIT 1`, [lineId]))[0]?.size ?? null

  it('a complaint about one of its shipments shows with that shipment; another customer’s naming it never does', async () => {
    const shipment = await one<{ id: string; number: string }>(`SELECT id, number FROM "Shipment" WHERE "salesOrderId" = $1 AND "partyId" = $2 ORDER BY number LIMIT 1`, [order.id, order.partyId])
    await admin(
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "shipmentId", status) VALUES ($1, $2, $3, $4, 'SEED-CMP-9902', 'EMAIL', now(), 'Made-up words about one shipment.', $5, 'NEW')`,
      [newId(), A.tenant, order.companyId, order.partyId, shipment.id],
    )
    // Another customer's complaint naming this order's shipment (if the database lets one name it at all) never shows.
    await admin(
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "shipmentId", status) VALUES ($1, $2, $3, $4, 'SEED-CMP-9903', 'EMAIL', now(), 'Made-up words of another customer.', $5, 'NEW')`,
      [newId(), A.tenant, order.companyId, other.partyId, shipment.id],
    ).catch(() => null)
    // os-fx2: a complaint that names the order only (no shipment).
    await admin(
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "salesOrderId", status) VALUES ($1, $2, $3, $4, 'SEED-CMP-9904', 'EMAIL', now(), 'Made-up words about the order only.', $5, 'NEW')`,
      [newId(), A.tenant, order.companyId, order.partyId, order.id],
    )
    const answer = await linksOf(order.id)
    expect((answer.complaints as Json[]).find((row) => row.number === 'SEED-CMP-9902')).toMatchObject({ status: 'NEW', shipment: { id: shipment.id, number: shipment.number } })
    expect((answer.complaints as Json[]).map((row) => row.number)).not.toContain('SEED-CMP-9903')
    // os-fx2: the order's own seeded complaint names the order AND a shipment (seed/returns.ts: the jacket that left with
    // SEED-SH-0001): it shows with that shipment. A complaint that names the order only reads no shipment.
    const named = await one<{ id: string; number: string }>(`SELECT s.id, s.number FROM "Complaint" c JOIN "Shipment" s ON s.id = c."shipmentId" WHERE c."tenantId" = $1 AND c.number = 'SEED-CMP-0001'`, [A.tenant])
    expect((answer.complaints as Json[]).find((row) => row.number === 'SEED-CMP-0001')).toMatchObject({ shipment: { id: named.id, number: named.number } })
    expect((answer.complaints as Json[]).find((row) => row.number === 'SEED-CMP-9904')).toMatchObject({ status: 'NEW', shipment: null })
    expect(answer.truncated).toEqual({ complaints: false, returns: false })
    // Another customer's rep still finds no order.
    expect((await call('otherRep', 'GET', `/sales/orders/${order.id}/links`)).statusCode).toBe(404)
  })

  it('a return across two orders shows on both, each with its own pieces, and names its replacement order', async () => {
    const second = await one<{ id: string; number: string }>(`SELECT id, number FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND "companyId" = $3 AND id <> $4 ORDER BY number LIMIT 1`, [A.tenant, order.partyId, order.companyId, order.id])
    const ownLine = await one<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq LIMIT 1`, [order.id])
    const otherLine = await one<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq LIMIT 1`, [second.id])
    const source = await one<{ id: string }>(`SELECT id FROM "ReturnAuthorisation" WHERE "salesOrderId" = $1 AND "partyId" = $2 ORDER BY number LIMIT 1`, [order.id, order.partyId])
    const rma = newId()
    // A copy of the order's return, past the guards (the read is what is tested): it names the SECOND order and makes it its
    // replacement, with 2 pieces of this order's line and 1 of the second order's. os-fx2: no scan code of its own (the source's
    // is unique in the tenant — seed/service.ts gives SEED-RMA-0002 one; a null is not compared), nor the customer's own number of it.
    await replica(`
      CREATE TEMP TABLE os_rma AS SELECT * FROM "ReturnAuthorisation" WHERE id = '${source.id}';
      CREATE TEMP TABLE os_rma_line AS SELECT * FROM "ReturnLine" WHERE "returnId" = '${source.id}' ORDER BY seq LIMIT 1;
      UPDATE os_rma SET id = '${rma}', number = 'SEED-RMA-9901', "salesOrderId" = '${second.id}', "replacementOrderId" = '${second.id}', "scanCode" = NULL, "customerSeq" = NULL;
      INSERT INTO "ReturnAuthorisation" SELECT * FROM os_rma;
      DROP TABLE os_rma;`)
    try {
      await replica(`
        UPDATE os_rma_line SET id = '${newId()}', "returnId" = '${rma}', seq = 10, "salesOrderLineId" = '${ownLine.id}', size = ${(await sizeOf(ownLine.id)) === null ? 'NULL' : `'${await sizeOf(ownLine.id)}'`}, "invoiceLineId" = NULL, quantity = 2, "receivedQuantity" = 0;
        INSERT INTO "ReturnLine" SELECT * FROM os_rma_line;
        UPDATE os_rma_line SET id = '${newId()}', seq = 20, "salesOrderLineId" = '${otherLine.id}', size = ${(await sizeOf(otherLine.id)) === null ? 'NULL' : `'${await sizeOf(otherLine.id)}'`}, quantity = 1;
        INSERT INTO "ReturnLine" SELECT * FROM os_rma_line;
        DROP TABLE os_rma_line;`)
      const onThis = ((await linksOf(order.id)).returns as Json[]).find((row) => row.number === 'SEED-RMA-9901')
      expect(onThis).toMatchObject({ pieces: 2, replacementOrder: { id: second.id, number: second.number } })
      const onSecond = ((await linksOf(second.id)).returns as Json[]).find((row) => row.number === 'SEED-RMA-9901')
      expect(onSecond).toMatchObject({ pieces: 1, replacementOrder: { id: second.id, number: second.number } })
      // The order's own return keeps its own pieces (its lines of this order).
      const own = await one<{ pieces: number }>(`SELECT COALESCE(SUM(quantity), 0)::int AS pieces FROM "ReturnLine" WHERE "returnId" = $1 AND "salesOrderLineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $2)`, [source.id, order.id])
      const sourceNumber = (await one<{ number: string }>(`SELECT number FROM "ReturnAuthorisation" WHERE id = $1`, [source.id])).number
      expect(((await linksOf(order.id)).returns as Json[]).find((row) => row.number === sourceNumber)).toMatchObject({ pieces: own.pieces })
    } finally {
      await replica(`DELETE FROM "ReturnLine" WHERE "returnId" = $1`, [rma])
      await replica(`DELETE FROM "ReturnAuthorisation" WHERE id = $1`, [rma])
    }
  })

  it('a list stops at 50 and says there are more', async () => {
    await admin(
      `INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "salesOrderId", status)
       SELECT gen_random_uuid(), $1, $2, $3, 'SEED-CMP-95' || lpad(n::text, 2, '0'), 'EMAIL', now() - make_interval(mins => n), 'Made-up words.', $4, 'NEW' FROM generate_series(1, 51) AS n`,
      [A.tenant, order.companyId, order.partyId, order.id],
    )
    const answer = await linksOf(order.id)
    expect(answer.complaints).toHaveLength(50)
    expect(answer.truncated).toEqual({ complaints: true, returns: false })
  })
})
// ── end B-OS-004 ──
