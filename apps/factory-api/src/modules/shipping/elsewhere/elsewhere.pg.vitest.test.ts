import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { ELSEWHERE_WORDS, leftOn, nexusDdtWords, overrideLineOf } from '@nexus/factory-domain/shipping/elsewhere'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
// op-fx5 (end check): the DDT issue route takes the process's files runtime before it refuses, as every shipping test that
// calls it gives one (a gateway on the local Redis, the local file store); without it the route loads the whole API
// configuration, which a test run does not have (on the end check: no FACTORY_REDIS_URL), and answers 500.
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
// ---- end op-fx5

/**
 * B-OP-032 (order page N5; R-2, R-9, R-10, R-23): "Record a shipment made elsewhere". On the local stack with the app's real
 * routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security, the column grants and
 * the …_order_page_guards are real), the factory-db shipping seed (Brand Alpha's SEED-SO-0002 with one released BLK 52 on no
 * shipment), a copy of SEED-SO-0002 for Alpha and one for another customer, Brand Beta (never named to anyone). Every name and
 * number is made up. Run with `node scripts/factory/run-pg-tests.mjs elsewhere`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seedA: ShippingSeed
let redis: TestRedis | undefined // op-fx5
let localRoot: string | undefined // op-fx5

const ns = 'shipping-elsewhere'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), alpha: idOf('party:P1') }
const beta = newId()

const BASE: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'orders.view']
const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office([grant(BASE)]),
  // R-9: a person who may release holds records over a customer hold with a reason.
  releaser: office([grant([...BASE, 'shipping.holds.release'])]),
  noDdt: office([grant(['shipping.view', 'shipping.manage'])]),
  viewer: office([grant(['shipping.view'])]),
  betaOnly: office([grant(BASE, [beta])]),
  // owr-ov-d (BLOCKS D45): who may record a batch style's garments beyond their releases (with a reason).
  unreleased: office([grant([...BASE, 'shipping.unreleased.override'])]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const call = (session: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { 'x-test-session': session }, payload: payload as object })
async function ok(session: string, url: string, payload: unknown, status = 200): Promise<Json> {
  const response = await call(session, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}

const so2 = () => seedA.quality.production.salesOrderId
const blk52 = () => seedA.quality.production.cellIds['BLK-52']
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
let counter = 0
/** A recording of one BLK 52 of SEED-SO-0002 that left a minute ago with a paper DDT of that day (a fresh number each time). */
const body = (over: Json = {}): Json => {
  const shippedAt = over.shippedAt ?? minutesAgo(1)
  return {
    salesOrderId: so2(),
    siteId: A.siteA1,
    lines: [{ workOrderSizeId: blk52(), quantity: 1 }],
    transportBy: 'CARRIER',
    carrierName: 'Demo Corriere',
    trackingNumber: 'DEMO-TRK-1',
    externalDdt: { number: `PAPER-${++counter}/2026`, date: leftOn(shippedAt, 'Europe/Rome') },
    ddtRequired: true,
    shippedAt,
    ...over,
  }
}
const ids: Record<string, string> = {}
const shipments = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Shipment" WHERE "tenantId" = $1`, [A.tenant]))[0]!.n

beforeAll(async () => {
  db = await migratedDatabase('shipping_elsewhere')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  seedA = await seedShipping({ db: database, namespace: ns })
  // op-fx2 (end check): the seeds' quality releases are the story's days to come (seed-calendar: moved on to stay ahead), and
  // goods never leave before their release: this file's releases happened two days ago.
  await force(`UPDATE "QualityRelease" SET "releasedAt" = now() - interval '2 days' WHERE "tenantId" = $1 AND "releasedAt" > now() - interval '2 days'`, [A.tenant])
  // The company's legal data (the DDT routes read them before they refuse a shipment made elsewhere).
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [A.companyA])
  await admin(
    `INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`,
    [newId(), A.tenant, A.companyA],
  )
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, $3, 'BRAND-BETA', 'ORGANISATION', 'Brand Beta GmbH', '{CUSTOMER}')`, [beta, A.tenant, A.companyA])
  ids.beta1 = newId()
  await admin(
    `INSERT INTO "SalesOrder" SELECT (jsonb_populate_record(NULL::"SalesOrder", to_jsonb(o) || jsonb_build_object('id', $2::text, 'partyId', $3::text, 'number', 'SO-BETA-1', 'customerRef', NULL, 'customerSeq', NULL, 'quoteVersionId', NULL))).* FROM "SalesOrder" o WHERE o.id = $1`,
    [so2(), ids.beta1, beta],
  )
  // op-fx5 (end check): the files runtime the DDT issue route takes (nothing is stored: Nexus issues no DDT of these shipments).
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-shipping-elsewhere-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  // ---- end op-fx5
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  useFiles(undefined) // op-fx5
  await app?.close()
  await redis?.cleanup() // op-fx5
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true }) // op-fx5
}, 60_000)

describe('B-OP-032: the preview says what the recording would say, nothing written', () => {
  it('a released garment, a minute ago, with its paper DDT: no problem, the covering release, no hold, the DDT not used', async () => {
    const before = await shipments()
    const preview = await ok('viewer', '/shipping/shipments/elsewhere/preview', body())
    expect(preview.problems).toEqual([])
    expect(preview.order.id).toBe(so2())
    expect(preview.lines).toHaveLength(1)
    expect(preview.lines[0]).toMatchObject({ workOrderSizeId: blk52(), quantity: 1, shippable: 1, serialTracked: false })
    expect(preview.lines[0].releasedAt).not.toBeNull()
    expect(preview.earliest).toBe(preview.lines[0].releasedAt)
    expect(preview.holds).toEqual({ held: false, creditHeld: false, mayRelease: false })
    expect([preview.ddtUsed, preview.ddtCitable]).toEqual([false, true])
    expect(await shipments()).toBe(before)
  })

  it('every rule in its code: the future, 61 days, before the release, more than released, no DDT, a DDT after the day it left', async () => {
    const codes = async (over: Json) => (await ok('viewer', '/shipping/shipments/elsewhere/preview', body(over))).problems.map((problem: Json) => problem.code)
    expect(await codes({ shippedAt: new Date(Date.now() + 3_600_000).toISOString() })).toContain('FUTURE')
    expect(await codes({ shippedAt: new Date(Date.now() - 61 * 86_400_000).toISOString() })).toContain('TOO_OLD')
    const releasedAt = (await ok('viewer', '/shipping/shipments/elsewhere/preview', body())).lines[0].releasedAt as string
    expect(await codes({ shippedAt: new Date(Date.parse(releasedAt) - 3_600_000).toISOString() })).toContain('BEFORE_RELEASE')
    // owr-ov-d (BLOCKS D45): more than released of a batch style is no field problem but the release cap's warning (SHIP_UNRELEASED).
    expect(await codes({ lines: [{ workOrderSizeId: blk52(), quantity: 2 }] })).toEqual([])
    expect((await ok('viewer', '/shipping/shipments/elsewhere/preview', body({ lines: [{ workOrderSizeId: blk52(), quantity: 2 }] }))).warnings).toEqual([
      { code: 'SHIP_UNRELEASED', words: expect.stringMatching(/^Only released garments ship: .* so 1 can still ship; 2 asked\.$/), said: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') }, overridable: false },
    ])
    expect(await codes({ externalDdt: null })).toEqual(['DDT_REQUIRED'])
    expect(await codes({ externalDdt: null, ddtRequired: false })).toEqual([])
    expect(await codes({ externalDdt: { number: 'PAPER-X', date: '2099-01-01' } })).toEqual(['DDT_AFTER_LEFT'])
  })
})

describe('B-OP-032: the wall, the rights, several orders', () => {
  it("another customer's person gets Alpha's order as an unknown one, on both routes", async () => {
    const unknown = await refused('warehouse', '/shipping/shipments/elsewhere/preview', body({ salesOrderId: newId() }), 404)
    const preview = await refused('betaOnly', '/shipping/shipments/elsewhere/preview', body(), 404)
    const record = await refused('betaOnly', '/shipping/shipments/elsewhere', body(), 404)
    expect([preview.message, record.message]).toEqual([unknown.message, unknown.message])
    expect(unknown.message).toBe('Sales order not found.')
  })

  it("Beta's order with Alpha's cell is refused as an unknown cell (the cell's customer is the order's)", async () => {
    const error = await refused('warehouse', '/shipping/shipments/elsewhere/preview', body({ salesOrderId: ids.beta1 }), 400)
    expect(error.issues).toContainEqual(expect.objectContaining({ path: 'body/lines/0/workOrderSizeId', message: 'Not a work order cell.' }))
  })

  it('recording needs shipping.manage and shipping.ddt.issue; a second order is no longer held off (B-OP-047)', async () => {
    const before = await shipments()
    expect((await call('viewer', '/shipping/shipments/elsewhere', body())).statusCode).toBe(403)
    expect((await refused('noDdt', '/shipping/shipments/elsewhere', body(), 403)).message).toBe("Recording the goods' paper DDT needs the right to issue DDTs too.")
    const other = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND id <> $3 AND status IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED') LIMIT 1`, [A.tenant, A.alpha, so2()]))[0]
    // B-OP-047: a second order of the customer is checked by the real join rules only (the preview writes nothing).
    if (other) expect((await call('warehouse', '/shipping/shipments/elsewhere/preview', body({ salesOrderIds: [so2(), other.id] }))).body).not.toContain('Several orders in one shipment come with the next update.')
    expect(await shipments()).toBe(before)
  })
})

describe('B-OP-032: one command — made elsewhere, its lines, SHIPPED at the time it left', () => {
  it('records it SHIPPED with packedAt = shippedAt, its paper DDT, origin ELSEWHERE; the events say from DRAFT; stock posts now (D5)', async () => {
    const asked = body({ shippedAt: minutesAgo(90) })
    const answer = await ok('warehouse', '/shipping/shipments/elsewhere', asked, 201)
    const shipment = answer.shipment
    ids.recorded = shipment.id
    ids.paper = asked.externalDdt.number
    ids.paperDate = asked.externalDdt.date
    expect(shipment).toMatchObject({ status: 'SHIPPED', origin: 'ELSEWHERE', externalDdt: { number: asked.externalDdt.number, date: asked.externalDdt.date }, salesOrderId: so2(), transportBy: 'CARRIER', carrierName: 'Demo Corriere' })
    expect(shipment.shippedAt).toBe(asked.shippedAt)
    expect(shipment.packedAt).toBe(asked.shippedAt)
    expect(shipment.lines).toHaveLength(1)
    const [row] = await admin<{ origin: string; ddtRequired: boolean; manualTrackingNumber: string | null }>(`SELECT origin::text AS origin, "ddtRequired", "manualTrackingNumber" FROM "Shipment" WHERE id = $1`, [shipment.id])
    expect(row).toEqual({ origin: 'ELSEWHERE', ddtRequired: true, manualTrackingNumber: 'DEMO-TRK-1' })
    const events = await admin<{ type: string; payload: Json }>(`SELECT type, payload FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id`, [shipment.id])
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['shipment.created', 'shipment.status_changed']))
    expect(events.find((event) => event.type === 'shipment.status_changed')!.payload).toMatchObject({ from: 'DRAFT', to: 'SHIPPED' })
    // The audit names both days: when it left, when it was recorded (stock and cost of sales post on the recording day).
    const [left] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'shipping.left' AND "recordId" = $1`, [shipment.id])
    expect(left!.after).toMatchObject({ madeElsewhere: true, shippedAt: asked.shippedAt, holdsOverridden: false })
    expect(Date.parse(left!.after.recordedAt)).toBeGreaterThan(Date.parse(asked.shippedAt))
    const [recorded] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'shipping.recordedElsewhere' AND "recordId" = $1`, [shipment.id])
    expect(recorded!.after).toMatchObject({ status: 'SHIPPED', externalDdt: { number: asked.externalDdt.number, date: asked.externalDdt.date }, holds: null })
    // PPE documents not on file never refuse it: they are the answer's warnings and a line on the order's thread.
    expect(recorded!.after.missingDocuments).toEqual(answer.warnings)
    const lines = await admin(`SELECT m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."authorKind" = 'SYSTEM' AND m."bodyText" LIKE $2`, [so2(), `%${shipment.number}%`])
    expect(lines).toHaveLength(answer.warnings.length > 0 ? 1 : 0)
    // The garment is on it now: nothing more of the cell is recorded without a reason (owr-ov-d BLOCKS D45: the release cap warns).
    const after = await ok('viewer', '/shipping/shipments/elsewhere/preview', body())
    expect(after.problems).toEqual([])
    expect(after.warnings.map((warning: Json) => [warning.code, warning.overridable])).toEqual([['SHIP_UNRELEASED', false]])
  })

  it('Nexus issues no DDT of it: the issue and the preview say it left with its paper DDT', async () => {
    const words = nexusDdtWords({ number: ids.paper! })
    const issue = await refused('warehouse', `/shipping/shipments/${ids.recorded}/ddt`, {}, 409)
    expect(issue.message).toBe(words)
    expect(issue.issues).toMatchObject([{ path: 'refusal/NEXUS_DDT', message: words }])
    const preview = await ok('warehouse', `/shipping/shipments/${ids.recorded}/ddt/preview`, {})
    expect(preview.problems).toContainEqual(expect.objectContaining({ path: 'refusal/NEXUS_DDT', message: words }))
    expect(await admin(`SELECT 1 FROM "Ddt" WHERE "shipmentId" = $1`, [ids.recorded])).toEqual([])
  })

  it('R-10: one customer never records a paper DDT twice ("already recorded", no customer named); another customer may share it', async () => {
    // Another customer's shipment with the same paper DDT number and date: the key is per customer (made past the guards).
    await force(
      `INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, "shipTo", "transportBy", status, origin, "externalDdtNumber", "externalDdtDate", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, 'SH-BETA-PAPER', '{}'::jsonb, 'SENDER', 'DRAFT', 'ELSEWHERE', $7, $8::date, now(), now())`,
      [newId(), A.tenant, A.companyA, A.siteA1, beta, ids.beta1, ids.paper, ids.paperDate],
    )
    const preview = await ok('viewer', '/shipping/shipments/elsewhere/preview', body({ externalDdt: { number: ` ${ids.paper} `, date: ids.paperDate } }))
    expect(preview.ddtUsed).toBe(true)
    const again = await refused('warehouse', '/shipping/shipments/elsewhere', body({ externalDdt: { number: ids.paper, date: ids.paperDate } }), 409)
    expect(again.message).toBe(ELSEWHERE_WORDS.DDT_NUMBER_USED)
    expect(again.message).not.toMatch(/Alpha|Beta|P1/)
  })
})

describe('B-OP-032 (R-9): a customer on hold', () => {
  // owr-s2-21 (pin moved: an account hold of reason CREDIT held the recording) — the Owner, 2026-11-30 13:02: a customer hold stops only new
  // orders; running orders go on and ship. An account hold alone no longer holds it; the CREDIT check does, exactly as before (here: a
  // credit limit with company A and an active credit rule "on credit hold" — the check's ON_HOLD finding of the credit account hold).
  it('an account hold alone holds nothing; a credit-held customer is refused in words; a person who may release holds records it with a reason, written on the order’s thread', async () => {
    // A fresh released garment of the cell for this test (the earlier one left): one more release, now.
    await force(
      `INSERT INTO "QualityRelease" (id, "tenantId", number, "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", quantity, "certificateIds", "releasedById", "releasedAt", "signatureSha256", "createdAt", "createdById")
       SELECT $1, "tenantId", 'REL-ELSEWHERE-1', "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", 1, "certificateIds", "releasedById", now() - interval '2 hours', "signatureSha256", now(), "createdById"
         FROM "QualityRelease" WHERE "workOrderSizeId" = $2 LIMIT 1`,
      [newId(), blk52()],
    )
    // owr-s2-21: an account hold alone (a legal matter) holds nothing — the preview says so, and no reason is asked.
    const legalId = newId()
    await admin(`INSERT INTO "PartyHold" (id, "tenantId", "partyId", "companyId", reason, words, "placedAt") VALUES ($1, $2, $3, $4, 'LEGAL', 'A made-up legal matter.', now())`, [legalId, A.tenant, A.alpha, A.companyA])
    try {
      expect((await ok('releaser', '/shipping/shipments/elsewhere/preview', body())).holds).toEqual({ held: false, creditHeld: false, mayRelease: true })
      expect((await ok('warehouse', '/shipping/shipments/elsewhere/preview', body())).holds).toEqual({ held: false, creditHeld: false, mayRelease: false })
    } finally {
      await admin(`UPDATE "PartyHold" SET "releasedAt" = now(), "releasedById" = $2, "releaseWords" = 'Test over' WHERE id = $1`, [legalId, newId()])
    }
    const holdId = newId()
    await admin(`INSERT INTO "PartyHold" (id, "tenantId", "partyId", "companyId", reason, words, "placedAt") VALUES ($1, $2, $3, $4, 'CREDIT', 'Overdue invoices: nothing ships until they are paid.', now())`, [holdId, A.tenant, A.alpha, A.companyA])
    // owr-s2-21: the credit check holds it — a limit with company A (the live terms row, made here when the seed has none) and an active
    // CREDIT_OVERRIDE rule whose condition is the check's "on credit hold" (made-up facts, past the API).
    const terms = await admin<{ id: string; creditLimitAmount: number | null; creditLimitCurrency: string | null }>(`SELECT id, "creditLimitAmount", "creditLimitCurrency" FROM "PartyCompanyTerms" WHERE "tenantId" = $1 AND "partyId" = $2 AND "companyId" = $3 AND "endedAt" IS NULL`, [A.tenant, A.alpha, A.companyA])
    const termsId = terms[0]?.id ?? newId()
    if (terms[0]) await force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = 900000000, "creditLimitCurrency" = 'EUR' WHERE id = $1`, [termsId])
    else await force(`INSERT INTO "PartyCompanyTerms" (id, "tenantId", "partyId", "companyId", "creditLimitAmount", "creditLimitCurrency") VALUES ($1, $2, $3, $4, 900000000, 'EUR')`, [termsId, A.tenant, A.alpha, A.companyA])
    const ruleId = newId()
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, sequence, active) VALUES ($1, $2, $3, 'CREDIT_OVERRIDE', 'Customers on credit hold (made up)', $4::jsonb, 10, true)`, [ruleId, A.tenant, A.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'onHold', operator: 'isTrue', value: null }] })])
    try {
      const before = await shipments()
      const preview = await ok('releaser', '/shipping/shipments/elsewhere/preview', body())
      expect(preview.holds).toEqual({ held: true, creditHeld: true, mayRelease: true })
      const held = await refused('warehouse', '/shipping/shipments/elsewhere', body(), 409)
      expect(held.issues[0].path).toBe('refusal/HELD')
      const noReason = await refused('releaser', '/shipping/shipments/elsewhere', body(), 409)
      expect(noReason.issues[0].path).toBe('refusal/REASON_REQUIRED')
      expect(await shipments()).toBe(before)
      const reason = 'The van delivered it before the hold was placed'
      const answer = await ok('releaser', '/shipping/shipments/elsewhere', body({ holdReason: reason }), 201)
      const [recorded] = await admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'shipping.recordedElsewhere' AND "recordId" = $1`, [answer.shipment.id])
      expect(recorded!.after.holds).toMatchObject({ reason })
      expect(recorded!.reason).toBe(reason)
      const [left] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'shipping.left' AND "recordId" = $1`, [answer.shipment.id])
      expect(left!.after.holdsOverridden).toBe(true)
      const lines = await admin<{ bodyText: string }>(`SELECT m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."authorKind" = 'SYSTEM' AND m.direction = 'INTERNAL_NOTE' AND m."bodyText" LIKE $2`, [so2(), `%${reason}%`])
      const locale = (await admin<{ locale: string }>(`SELECT locale FROM "Company" WHERE id = $1`, [A.companyA]))[0]!.locale === 'en' ? 'en' : 'it'
      expect(lines.map((line) => line.bodyText)).toEqual([overrideLineOf({ shipment: answer.shipment.number, reason, ddt: answer.shipment.externalDdt.number }, locale)])
      // No system hold is ever synced onto it (holds/system.ts skips a shipment made elsewhere).
      expect(await admin(`SELECT 1 FROM "ShipmentHold" WHERE "shipmentId" = $1`, [answer.shipment.id])).toEqual([])
    } finally {
      // op-fx2 (end check): a hold is released with when, by whom and why, all three.
      await admin(`UPDATE "PartyHold" SET "releasedAt" = now(), "releasedById" = $2, "releaseWords" = 'Test over' WHERE id = $1`, [holdId, newId()])
      await force(`UPDATE "ApprovalRule" SET active = false WHERE id = $1`, [ruleId])
      if (terms[0]) await force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = $2, "creditLimitCurrency" = $3 WHERE id = $1`, [termsId, terms[0].creditLimitAmount, terms[0].creditLimitCurrency])
      else await force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = NULL, "creditLimitCurrency" = NULL WHERE id = $1`, [termsId])
    }
  })
})

describe('owr-ov-d (BLOCKS D45): made elsewhere is a past fact — recorded past the release cap and a quality hold with one reason', () => {
  const reason = 'The goods left with the paper DDT on Monday; quality checks the batch at the customer (made-up).'
  const recorded = async (shipmentId: string) => (await admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'shipping.recordedElsewhere' AND "recordId" = $1`, [shipmentId]))[0]!

  it("a batch style's garments beyond their releases: a stop without shipping.unreleased.override, a warning with it; quality is told", async () => {
    // Every released BLK 52 left already (above): one more is beyond its releases.
    const preview = await ok('unreleased', '/shipping/shipments/elsewhere/preview', body())
    expect(preview.problems).toEqual([])
    expect(preview.warnings).toEqual([{ code: 'SHIP_UNRELEASED', words: expect.stringMatching(/^Only released garments ship: .* so 0 can still ship; 1 asked\.$/), said: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') }, overridable: true }])
    const before = await shipments()
    expect((await refused('warehouse', '/shipping/shipments/elsewhere', body({ override: { reason, codes: ['SHIP_UNRELEASED'] } }), 409)).issues).toEqual([{ path: 'check/SHIP_UNRELEASED', message: preview.warnings[0].words, words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }])
    expect((await refused('unreleased', '/shipping/shipments/elsewhere', body(), 409)).issues).toEqual([{ path: 'override/SHIP_UNRELEASED', message: preview.warnings[0].words, words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }])
    expect(await shipments()).toBe(before)
    const answer = await ok('unreleased', '/shipping/shipments/elsewhere', body({ override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } }), 201)
    expect(answer.shipment).toMatchObject({ status: 'SHIPPED', origin: 'ELSEWHERE' })
    const audit = await recorded(answer.shipment.id)
    expect(audit.after.overridden.codes).toContain('SHIP_UNRELEASED')
    expect(audit.after.overridden.reason).toBe(reason)
    const told = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'quality.unreleased_shipped' AND subject = $1`, [answer.shipment.id])
    expect(told.map((row) => row.payload)).toEqual([{ shipmentId: answer.shipment.id, number: answer.shipment.number, partyId: A.alpha, cells: [{ workOrderId: seedA.quality.production.workOrderId, workOrderSizeId: blk52(), garments: 1 }] }])
  })

  it('goods of a work order on a quality hold: recorded with ELSEWHERE_HELD_GOODS by who records it; the hold stays open, the order thread says so', async () => {
    // A fresh released garment (so only the hold speaks) and a hold of its work order.
    await force(
      `INSERT INTO "QualityRelease" (id, "tenantId", number, "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", quantity, "certificateIds", "releasedById", "releasedAt", "signatureSha256", "createdAt", "createdById")
       SELECT $1, "tenantId", 'REL-ELSEWHERE-D45', "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", 2, "certificateIds", "releasedById", now() - interval '2 hours', "signatureSha256", now(), "createdById"
         FROM "QualityRelease" WHERE "workOrderSizeId" = $2 LIMIT 1`,
      [newId(), blk52()],
    )
    const holdId = newId()
    await force(
      `INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", number, "subjectType", "subjectIds", "reasonCode", "placedAt", "placedById") VALUES ($1, $2, $3, $4, 'HLD-ELSEWHERE-D45', 'WorkOrder', ARRAY[$5::uuid], 'QUALITY_CHECK', now(), $6)`,
      [holdId, A.tenant, A.companyA, A.siteA1, seedA.quality.production.workOrderId, newId()],
    )
    const preview = await ok('warehouse', '/shipping/shipments/elsewhere/preview', body())
    expect(preview.problems).toEqual([])
    expect(preview.warnings).toEqual([{ code: 'ELSEWHERE_HELD_GOODS', words: expect.stringMatching(/is on a quality hold: the goods left already/), said: { en: expect.any(String), it: expect.stringContaining('è fermo per la Qualità: la merce è già partita, quindi si registra sopra il fermo, che resta aperto per la Qualità') }, overridable: true }])
    const before = await shipments()
    const held = await refused('warehouse', '/shipping/shipments/elsewhere', body(), 409)
    expect(held.issues).toEqual([{ path: 'override/ELSEWHERE_HELD_GOODS', message: preview.warnings[0].words, words: { en: expect.any(String), it: expect.stringContaining('è fermo per la Qualità: la merce è già partita, quindi si registra sopra il fermo, che resta aperto per la Qualità') } }])
    expect(await shipments()).toBe(before)
    const answer = await ok('warehouse', '/shipping/shipments/elsewhere', body({ override: { reason, codes: ['ELSEWHERE_HELD_GOODS', 'SHIP_OVER_ORDERED'] } }), 201)
    expect(answer.shipment).toMatchObject({ status: 'SHIPPED', origin: 'ELSEWHERE' })
    const audit = await recorded(answer.shipment.id)
    expect(audit.after.overridden).toEqual({ codes: expect.arrayContaining(['ELSEWHERE_HELD_GOODS']), reason })
    expect((await admin<{ status: string }>(`SELECT status::text AS status FROM "QualityHold" WHERE id = $1`, [holdId]))[0]!.status).toBe('ACTIVE')
    const lines = await admin<{ bodyText: string }>(`SELECT m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."authorKind" = 'SYSTEM' AND m."bodyText" LIKE $2`, [so2(), `%${answer.shipment.number}%${reason}%`])
    expect(lines).toHaveLength(1)
    expect(answer.warnings).toContainEqual(expect.stringMatching(/hold/))
  })
})
