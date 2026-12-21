import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { HIDDEN_LINE_WORDS } from '@nexus/factory-domain/production/work-orders/repair'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * FR-1d (fix round 2026-12-21, review row B2; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything
 * related to any other brand. But we, as the production unit, should be able to see it all. And manage it all as well."): the
 * repair work order's dialog (GET /production/work-orders/repair-options) and its make (POST /production/work-orders/repairs)
 * follow a repair's serial to the sales order line the garment was made on. Here customer P3's repair names SEED-SN-0001, a
 * garment of ours made on P1's SEED-SO-0003 line 10 (work order SEED-WO-0003, batch SEED-BT-0003). A person limited to P3 gets
 * no fact of P1's line and cannot make the work order from it: the WHOLE JSON answer is scanned for P1 itself, P1's order (id,
 * number, reference), the line (id, number), its style, revision, work order, batch and cell; the dialog shows no revision and no
 * routing step. A person who reaches P1 and P3 sees the line; a person who reaches every customer gets today's answer. Run twice:
 * the garment's style as OUR OWN collection (no brand) and as P1's private label (then P3's repair that names that style is not
 * found either, as the repair's own record). The factory-db seeds of tenant A up to returns (SEED-SO-0003 and its serials come
 * with the quality seed). Every name and number is made up. Written for the end check (not run in the PR):
 * `node scripts/factory/run-pg-tests.mjs repair-options-wall`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let returnsA: ReturnsSeed

const ns = 'fr1d-repair-wall'
const idOf = (key: string) => seedUuid(ns, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const siteA1 = idOf('site:A1')
/** The customer whose line must never show. */
const P1 = idOf('party:P1')
/** The reader's customer (the seeds' other customer; their P2 is a supplier). */
const P3 = idOf('party:P3')

const PERMISSIONS: Permission[] = ['workorders.view', 'workorders.manage', 'workorders.release']
const office = (parties: Grant['parties']): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: PERMISSIONS, companies: 'all', sites: 'all', parties }] })
const SESSIONS: Record<string, SessionContext> = {
  /** The production unit: every customer. */
  'office.all': office('all'),
  /** A desk limited to P3: the reader. */
  'office.p3': office([P3]),
  /** A desk that reaches both customers: sees P1's line. */
  'office.both': office([P1, P3]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
async function call(session: string, method: Method, url: string, payload?: unknown): Promise<{ status: number; body: Json; raw: string }> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: response.statusCode, body: response.json() as Json, raw: response.body }
}
async function answer(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const reply = await call(session, method, url, payload)
  expect(reply.status, reply.raw).toBe(status)
  return reply.body
}
const optionsOf = (session: string, repairId: string, status = 200) => answer(session, 'GET', `/production/work-orders/repair-options?repairOrderId=${repairId}`, undefined, status)
const make = (session: string, body: Json, status: number) => answer(session, 'POST', '/production/work-orders/repairs', body, status).then((reply) => (status >= 400 ? (reply.error as Json) : reply))

const quality = () => returnsA.money.shipping.quality
const PLAIN = 'T-FR1D-REP-1'
const STYLED = 'T-FR1D-REP-2'
const repairs = { plain: '', styled: '' }
/** Everything of P1's that a person limited to P3 must never read. */
let secrets: string[] = []
/** What the line's check says today to a person who reaches it (the order and line it names are P1's). */
let soldToAnother = ''
const leaks = (body: unknown): string[] => {
  const text = JSON.stringify(body)
  return secrets.filter((secret) => text.includes(secret))
}

/** P3's repair of one of our garments (RECEIVED, with its first stage event), written as the hand-made repair of repairs.pg is. */
async function repairOfP3(number: string, serial: string, styleId: string | null): Promise<string> {
  const id = newId()
  await admin('BEGIN')
  await admin(
    `INSERT INTO "RepairOrder" (id, "tenantId", "companyId", "siteId", "partyId", number, kind, problem, stage, "receivedAt", serial, "styleId") VALUES ($1, $2, $3, $4, $5, $6, 'REPAIR', 'Made-up: the cuff seam opened.', 'RECEIVED', now(), $7, $8)`,
    [id, T, companyA, siteA1, P3, number, serial, styleId],
  )
  await admin(`INSERT INTO "RepairStageEvent" (id, "tenantId", "siteId", "repairId", stage, "repairVersion", at, "requestId") VALUES ($1, $2, $3, $4, 'RECEIVED', 1, now(), $5)`, [newId(), T, siteA1, id, `test-${number}`])
  await admin('COMMIT')
  return id
}

/** The garment's style as our own collection (no brand) or as P1's private label (the seed's). */
async function styleOf(brand: string | null): Promise<void> {
  await admin(`UPDATE "Style" SET "brandPartyId" = $2::uuid, "soldUnderOurName" = ("soldUnderOurName" AND $2::uuid IS NOT NULL) WHERE id = $1`, [quality().serialStyleId, brand])
}

beforeAll(async () => {
  db = await migratedDatabase('fr1d_repair_wall')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  returnsA = await seedReturns({ db: database, namespace: ns })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  const q = quality()
  // The precondition: SEED-SN-0001 was made in P1's cell of P1's SEED-SO-0003 line.
  expect(await one(`SELECT s."workOrderSizeId" AS cell, c."salesOrderLineId" AS line, l."partyId" AS party FROM "GarmentSerial" s JOIN "WorkOrderSize" c ON c.id = s."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE s.serial = 'SEED-SN-0001'`)).toEqual({
    cell: q.serialCellId,
    line: q.serialSalesOrderLineId,
    party: P1,
  })
  repairs.plain = await repairOfP3(PLAIN, 'SEED-SN-0001', null)
  repairs.styled = await repairOfP3(STYLED, 'SEED-SN-0002', q.serialStyleId)

  const order = await one<{ number: string; customerRef: string | null }>(`SELECT number, "customerRef" FROM "SalesOrder" WHERE id = $1`, [q.serialSalesOrderId])
  const line = await one<{ seq: number; styleRevisionId: string | null }>(`SELECT seq, "styleRevisionId" FROM "SalesOrderLine" WHERE id = $1`, [q.serialSalesOrderLineId])
  const style = await one<{ code: string }>(`SELECT code FROM "Style" WHERE id = $1`, [q.serialStyleId])
  const workOrder = await one<{ number: string; batchNumber: string | null }>(`SELECT number, "batchNumber" FROM "WorkOrder" WHERE id = $1`, [q.serialWorkOrderId])
  const p1 = await one<{ code: string; legalName: string; tradeName: string | null }>(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [P1])
  expect(order.number).toBe('SEED-SO-0003')
  soldToAnother = `${order.number} line ${line.seq} was sold to another customer than repair ${PLAIN}'s.`
  secrets = [
    P1,
    p1.code,
    p1.legalName,
    ...(p1.tradeName ? [p1.tradeName] : []),
    q.serialSalesOrderId,
    order.number,
    ...(order.customerRef ? [order.customerRef] : []),
    q.serialSalesOrderLineId,
    `line ${line.seq}`,
    q.serialStyleId,
    style.code,
    q.serialRevisionId,
    ...(line.styleRevisionId ? [line.styleRevisionId] : []),
    q.serialWorkOrderId,
    workOrder.number,
    ...(workOrder.batchNumber ? [workOrder.batchNumber] : []),
    q.serialCellId,
  ]
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

const MODES = [
  { label: 'our own collection', brand: null },
  { label: "P1's private label", brand: P1 },
] as const

describe.each(MODES)("FR-1d: a repair's serial made on another customer's order line (the garment's style as $label)", { timeout: 60_000 }, ({ brand }) => {
  beforeAll(async () => {
    await styleOf(brand)
  })

  it("a person limited to P3: the dialog shows no fact of P1's line, no revision and no step, and says why in words that name nothing", async () => {
    const options = await optionsOf('office.p3', repairs.plain)
    expect(options.repair).toMatchObject({ id: repairs.plain, number: PLAIN, serial: 'SEED-SN-0001' })
    expect(options.workOrder).toBeNull()
    expect(options.garment).toEqual({ from: null, salesOrderLineId: null, orderNumber: null, lineSeq: null, kind: null, size: null, problems: [HIDDEN_LINE_WORDS.en] })
    expect(options.revision).toBeNull()
    expect(options.steps).toEqual([])
    expect(options.blockers).toContain(HIDDEN_LINE_WORDS.en)
    expect(leaks(options)).toEqual([])
  })

  it("a person limited to P3: the make stops (from the serial: the same words; P1's line asked by its id: as if there were none) and makes nothing", async () => {
    const fromSerial = await make('office.p3', { repairOrderId: repairs.plain, routingSeqs: [10] }, 400)
    expect(fromSerial).toMatchObject({ code: 'validation_failed', message: HIDDEN_LINE_WORDS.en, issues: [{ path: 'repair', message: HIDDEN_LINE_WORDS.en }] })
    expect(leaks(fromSerial)).toEqual([])
    const asked = await make('office.p3', { repairOrderId: repairs.plain, routingSeqs: [10], salesOrderLineId: quality().serialSalesOrderLineId, size: '52' }, 400)
    expect(asked).toMatchObject({ code: 'validation_failed', message: 'Not a sales order line.', issues: [{ path: 'body/salesOrderLineId', message: 'Expected the sales order line the garment was sold on.' }] })
    expect(leaks(asked)).toEqual([])
    expect(await admin(`SELECT 1 FROM "WorkOrder" WHERE "tenantId" = $1 AND kind = 'REPAIR'`, [T])).toEqual([])
  })

  it(`P3's repair that names the garment's style: ${brand ? 'not found (a brand P3 does not reach)' : 'shown, without the line (our own style)'}`, async () => {
    if (brand) {
      const read = await optionsOf('office.p3', repairs.styled, 404)
      expect(read.error).toMatchObject({ code: 'not_found', message: 'Repair order not found.' })
      expect(leaks(read)).toEqual([])
      const made = await make('office.p3', { repairOrderId: repairs.styled, routingSeqs: [10] }, 404)
      expect(made).toMatchObject({ code: 'not_found', message: 'Repair order not found.' })
      expect(leaks(made)).toEqual([])
    } else {
      const options = await optionsOf('office.p3', repairs.styled)
      expect(options.garment).toEqual({ from: null, salesOrderLineId: null, orderNumber: null, lineSeq: null, kind: null, size: null, problems: [HIDDEN_LINE_WORDS.en] })
      expect(options.revision).toBeNull()
      expect(options.steps).toEqual([])
      expect(leaks(options)).toEqual([])
      const made = await make('office.p3', { repairOrderId: repairs.styled, routingSeqs: [10] }, 400)
      expect(made.message).toBe(HIDDEN_LINE_WORDS.en)
      expect(leaks(made)).toEqual([])
    }
    // The production unit still opens it.
    expect((await optionsOf('office.all', repairs.styled)).repair).toMatchObject({ id: repairs.styled, number: STYLED })
  })

  it('a person who reaches P1 and P3 sees the line (the wall hides only what the person does not reach)', async () => {
    const options = await optionsOf('office.both', repairs.plain)
    expect(options.garment).toEqual({ from: 'SERIAL', salesOrderLineId: quality().serialSalesOrderLineId, orderNumber: 'SEED-SO-0003', lineSeq: 10, kind: 'SIZE_GRID', size: '52', problems: [soldToAnother] })
    expect(options.revision).toMatchObject({ id: quality().serialRevisionId })
    expect(options.blockers).not.toContain(HIDDEN_LINE_WORDS.en)
    expect((await optionsOf('office.both', repairs.styled)).repair).toMatchObject({ id: repairs.styled })
  })

  it("the production unit (every customer) gets today's answer: the line, its revision and routing; the make's words name the order", async () => {
    const options = await optionsOf('office.all', repairs.plain)
    expect(options.garment).toEqual({ from: 'SERIAL', salesOrderLineId: quality().serialSalesOrderLineId, orderNumber: 'SEED-SO-0003', lineSeq: 10, kind: 'SIZE_GRID', size: '52', problems: [soldToAnother] })
    expect(options.revision).toMatchObject({ id: quality().serialRevisionId, revision: 1 })
    expect((options.steps as Json[]).length).toBeGreaterThan(0)
    expect(options.blockers).not.toContain(HIDDEN_LINE_WORDS.en)
    const made = await make('office.all', { repairOrderId: repairs.plain, routingSeqs: [10] }, 400)
    expect(made).toMatchObject({ code: 'validation_failed', message: soldToAnother, issues: [{ path: 'repair', message: soldToAnother }] })
    expect(await admin(`SELECT 1 FROM "WorkOrder" WHERE "tenantId" = $1 AND kind = 'REPAIR'`, [T])).toEqual([])
  })
})

describe('FR-1d: the words', () => {
  // FR-1e (review R2): neutral — they do not blame another customer when the cause is the brand or the company.
  it('name no order, line, size or customer, nor another customer as the cause, in English and Italian', () => {
    expect(HIDDEN_LINE_WORDS).toEqual({ en: "The garment's first order is not shown to you.", it: 'Il primo ordine del capo non ti viene mostrato.' })
  })
})
