import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedHolds } from '../../../../../../packages/factory-db/seed/holds'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seed as seedSchedule, type ScheduleSeed } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { FakeSendcloud } from '../../../adapters/sendcloud/fake'
import { sendcloudAdapter } from '../../../adapters/sendcloud/sendcloud'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService, type SecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { SECRET_PURPOSES, storeSecret } from '../../../platform/secrets/store'
import { SOURCES } from '../../insights/sources'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../documents/testing/compliance'
import { createCarrierRuntime, useCarrier } from '../labels/carrier'
import { readableText } from '../../../testing/readable' // cw-fx9

/** These boxes go by courier and no label is bought here: the door asks, and this is the person's answer. */
const NO_COURIER_LABEL = { reason: 'They have their own', codes: ['COURIER_LABEL_MISSING'] }

/**
 * Shipping every day (B-W2a-48; LOG-004, LOG-012, LOG-028, LOG-105, LOG-090; SCOPE W2a rules 1 and 3) on the local stack,
 * with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level
 * security, the grants, the shipping, production and money triggers are real), the factory-db seeds of two tenants up to
 * the holds (plant A1's freight rule) and the schedule (A1-FG and SEED-JKT-02-BLK-52's finished-goods item), company A's
 * FAKE Sendcloud account, the gateway, the local file store. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs shipments/daily`.
 *
 *   partial    SO-0002's last released BLK 52 into finished goods, then on SB, a shipment of part of the order: the
 *              backorder per line and size, the list of orders with a backorder, the ready list a page at a time
 *   packing    the packing list per version (the same packing prints the same file; a new weight makes version 2)
 *   leaving    an order line closed short after packing stops it; reopened, SB leaves: the garment out of finished
 *              goods (one ADJUSTMENT out of A1-FG with the work order), the freight by the site's rule, counted once by
 *              "Report finished to stock"
 *   freight    the site's rule (the price grain to read and write it), the office's charge and back to the rule
 *   labels     SH-0002 (two parcels, labels bought): the carrier has parcel 2 already, so "void all" voids parcel 1
 *              only, and the single void of parcel 2 says why
 *   evidence   SH-0002 sold zero-rated to a business in Germany: AWAITED when it leaves, PARTIAL with the proof of
 *              delivery, COMPLETE refused with one paper, complete with the CMR, reopened
 *   caps       (tenant B) an order line never ships more than ordered, a closed-short line nothing more, a repair cell
 *              never
 *
 * W2b (B-W2b-19, the W2a follow-ups): the garment leaves as a SHIPMENT move naming its line; the packing list versions are
 * GeneratedDocument rows (contents back to version 1 make version 3 with version 1's file); the freight basis column and
 * the carrier's freight cost (the cost grain); the paper's kind as the file's category; the voided labels in the labels
 * read; the mode of transport and the DDT's language; a repair cell's line never grows; a carrier-returned shipment's
 * garment back into finished goods.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
let secrets: SecretsService
let fake: FakeSendcloud
let returnsA: ReturnsSeed
let returnsB: ReturnsSeed
let scheduleA: ScheduleSeed
let accountId: string

const ns = { a: 'daily-ship-a', b: 'daily-ship-b' } as const
const idOf = (namespace: string, key: string) => seedUuid(namespace, key)
const A = { tenant: idOf(ns.a, 'tenant'), companyA: idOf(ns.a, 'company:A'), companyB: idOf(ns.a, 'company:B'), siteA1: idOf(ns.a, 'site:A1') }
const B = { tenant: idOf(ns.b, 'tenant'), companyA: idOf(ns.b, 'company:A') }
const YEAR = businessDate(new Date()).slice(0, 4)

const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.settings.view', 'shipping.ddt.issue', 'shipping.ddt.cancel', 'shipping.labels.buy', 'shipping.labels.void']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (tenantId: string, grants: Grant[]): SessionContext => ({ audience: 'office', tenantId, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office(A.tenant, [grant([...SHIPPING, 'shipping.evidence.manage', 'files.read', 'files.upload'])]),
  finance: office(A.tenant, [grant(['shipping.view', 'shipping.settings.view', 'shipping.freight.manage', 'shipping.evidence.manage', 'files.read', 'files.upload', 'money.price'])]),
  // The price grain, but not the freight permission.
  pricedViewer: office(A.tenant, [grant(['shipping.view', 'shipping.settings.view', 'money.price'])]),
  viewer: office(A.tenant, [grant(['shipping.view', 'shipping.settings.view'])]),
  companyB: office(A.tenant, [grant([...SHIPPING, 'shipping.freight.manage', 'money.price'], [A.companyB])]),
  production: office(A.tenant, [grant(['workorders.view', 'workorders.manage', 'production.finish', 'inventory.stock.view'])]),
  sales: office(A.tenant, [grant(['orders.view', 'orders.manage'])]),
  quality: office(A.tenant, [grant(TRAVEL_DOCUMENT_PERMISSIONS)]),
  warehouseB: office(B.tenant, [grant([...SHIPPING, 'files.read'])]),
  /** B-W2b-19: a SHIPMENT move is never reversed on its own. */
  reverser: office(A.tenant, [grant(['inventory.reverse', 'inventory.stock.view'])]),
  /** gh-s4 (glitch hunt WO-1): finds a garment on the shelf (an adjustment in, valued). */
  // A protective garment found among the good ones is Quality's word (quality.lots.release).
  adjuster: office(A.tenant, [grant(['inventory.adjust', 'inventory.transfer', 'inventory.reverse', 'inventory.scrap', 'inventory.stock.view', 'quality.lots.release', 'money.cost'])]),
  /** B-W2b-19: the carrier's freight cost needs the cost grain too. */
  freightCost: office(A.tenant, [grant(['shipping.view', 'shipping.freight.manage', 'money.cost'])]),
  /** Finance's standards (B-W2a-21): the shipped garment's frozen standard (B-W2a-F7). */
  costing: office(A.tenant, [grant(['costing.view', 'costing.standards.manage', 'money.cost'])]),
  plannerB: office(B.tenant, [grant(['workorders.view', 'workorders.manage'])]),
  /** owr-ov-d (BLOCKS D22): who may ship a batch style's garments before their release (with a reason). */
  unreleasedB: office(B.tenant, [grant([...SHIPPING, 'shipping.unreleased.override', 'files.read'])]),
  /** owr-ov-dundo (BLOCKS D44, D47): who may undo a shipment's leaving and its delivery (the warehouse's template). */
  /** May ship a batch style's garments before their release, with a reason: never one that waits for Quality. */
  unreleasedA: office(A.tenant, [grant([...SHIPPING, 'shipping.unreleased.override', 'files.read'])]),
  undoer: office(A.tenant, [grant([...SHIPPING, 'shipping.ship.undo', 'shipping.delivery.undo', 'files.read'])]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: Method, url: string, payload?: unknown, idempotencyKey?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200, idempotencyKey?: string): Promise<Json> {
  const response = await call(session, method, url, payload, idempotencyKey)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const key = () => `daily-ship-${run}-${++keys}`
/** A write past the database's guards (the seed's facts only: never what the test then proves). */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
/** The value the stock ledger gave a move (none: not valued). */
const valuationOf = async (moveId: string) => (await admin<{ method: string; unitCost: string; valueAmount: number }>(`SELECT method::text, "unitCost"::text AS "unitCost", "valueAmount" FROM "StockValuation" WHERE "moveId" = $1`, [moveId]))[0] ?? null
const fromStockMove = async (shipmentId: string) => (await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE "idempotencyKey" = $1`, [`shipping.fromStock:${shipmentId}:1`]))[0]!.id

async function addAccount(tenantId: string, companyId: string): Promise<string> {
  const id = newId()
  await command(callerFor(database, { audience: 'office', tenantId, actorId: newId(), grants: [], requestId: newId() }), { name: 'integration.createAccount', input: { id } }, async (tools) => {
    const webhook = await storeSecret(tools, secrets, { purpose: SECRET_PURPOSES.webhook, plaintext: 'made-up-webhook-secret' })
    await tools.tx.integrationAccount.create({
      data: { id, provider: 'SENDCLOUD', code: `sc-${id.slice(-12)}`, label: 'Sendcloud (test)', mode: 'FAKE', companyId, webhookSecretId: webhook.id, rateLimitPerMinute: 6000, rateLimitBurst: 1000 },
      select: { id: true },
    })
    tools.audit({ recordType: 'IntegrationAccount', recordId: id })
    return { id }
  })
  return id
}

/** Announces a paper, PUTs its bytes to the store, and confirms it. */
async function filePaper(session: string, shipmentId: string, kind: string, name: string) {
  const body = Buffer.from(`%PDF-1.4 made-up ${kind} ${name}`)
  const announced = await ok(session, 'POST', `/shipping/shipments/${shipmentId}/evidence/papers`, { kind, originalName: name, contentType: 'application/pdf', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201, key())
  const put = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
  expect(put.statusCode, put.body).toBe(200)
  return ok(session, 'POST', `/shipping/shipments/${shipmentId}/evidence/papers/${announced.file.id}/complete`, {})
}

beforeAll(async () => {
  db = await migratedDatabase('daily_ship')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 12 } })
  for (const namespace of [ns.a, ns.b]) await seedCore({ db: database, namespace })
  returnsA = await seedReturns({ db: database, namespace: ns.a })
  await seedHolds({ db: database, namespace: ns.a })
  scheduleA = await seedSchedule({ db: database, namespace: ns.a })
  returnsB = await seedReturns({ db: database, namespace: ns.b })
  await seedSchedule({ db: database, namespace: ns.b })
  for (const [tenantId, companyId] of [
    [A.tenant, A.companyA],
    [B.tenant, B.companyA],
  ] as const) {
    await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyId])
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId])
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId, YEAR])
    await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [tenantId])
    if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [tenantId])).length === 0) {
      await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenantId])
    }
    await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [tenantId])
  }
  secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  accountId = await addAccount(A.tenant, A.companyA)
  await admin(`UPDATE "ShippingSettings" SET "integrationAccountId" = $1 WHERE id = $2`, [accountId, A.siteA1])
  // B-W2b-390: site A1 buys live labels through that account (every site starts in test mode, LOG-035).
  await admin(`UPDATE "ShippingSettings" SET "testMode" = false, "liveSince" = now(), "liveSetById" = $1 WHERE id = $2`, [newId(), A.siteA1])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-daily-ship-test-'))
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  fake = new FakeSendcloud()
  const noNetwork = (async () => {
    throw new Error('a test never reaches the network')
  }) as typeof fetch
  useCarrier(createCarrierRuntime({ gateway, environment: 'test', fake, remote: sendcloudAdapter({ fetch: noNetwork }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
      logger: false,
    },
  )
  const quality = returnsA.money.shipping.quality
  await fileTravelDocuments(app, 'quality', quality.serialStyleId, quality.serialRevisionId)
  await fileTravelDocuments(app, 'quality', quality.production.styleId, quality.production.revisionId)
}, 240_000)

afterAll(async () => {
  useFiles(undefined)
  useCarrier(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

const qa = () => returnsA.money.shipping.quality
const so2 = () => qa().production.salesOrderId
const wo1 = () => qa().production.workOrderId
const blk52 = () => qa().production.cellIds['BLK-52']
const sh2 = () => returnsA.money.shipping.draftShipmentId
const S: Record<string, string> = {}
const sizeOf = (backorder: Json, colourway: string, size: string) => (backorder.lines as Json[]).find((line) => line.colourwayCode === colourway)!.sizes.find((entry: Json) => entry.size === size)

describe('the freight rule of a site (LOG-105): a price, set with its grain', () => {
  it('reads the seeded rule; a reader without the price grain sees the rule, not its amounts', async () => {
    const seeded = await ok('finance', 'GET', `/shipping/sites/${A.siteA1}/freight-rule`)
    expect(seeded.freight).toMatchObject({ rule: 'PER_SHIPMENT', amount: 1200, freeFrom: 50_000, currency: 'EUR' })
    const blind = await ok('viewer', 'GET', `/shipping/sites/${A.siteA1}/freight-rule`)
    expect(blind.freight.rule).toBe('PER_SHIPMENT')
    expect(blind.freight).not.toHaveProperty('amount')
    expect(blind.freight).not.toHaveProperty('freeFrom')
  })

  it('refuses a rule from someone without the permission, a body with amounts without the grain, a bad rule; saves 7.00 per parcel', async () => {
    expect((await refused('pricedViewer', 'PUT', `/shipping/sites/${A.siteA1}/freight-rule`, { rule: 'PER_PARCEL', amount: 700 }, 403)).code).toBe('forbidden')
    expect((await refused('warehouse', 'PUT', `/shipping/sites/${A.siteA1}/freight-rule`, { rule: 'PER_PARCEL', amount: 700 }, 403)).code).toBe('forbidden')
    const bad = await refused('finance', 'PUT', `/shipping/sites/${A.siteA1}/freight-rule`, { rule: 'NONE', amount: 700 }, 400)
    expect(bad.issues).toMatchObject([{ path: 'body/amount', message: 'A site that charges no freight has no amount: leave it out, or choose a rule.' }])
    const saved = await ok('finance', 'PUT', `/shipping/sites/${A.siteA1}/freight-rule`, { rule: 'PER_PARCEL', amount: 700, freeFrom: null })
    expect(saved.freight).toMatchObject({ rule: 'PER_PARCEL', amount: 700, freeFrom: null })
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE action = 'shipping.saveFreightRule' AND "recordId" = $1`, [A.siteA1])
    expect(audit[0]!.after).toMatchObject({ freightRule: 'PER_PARCEL', freightAmount: { $money: 'price', value: 700 } })
    expect((await refused('companyB', 'GET', `/shipping/sites/${A.siteA1}/freight-rule`, undefined, 404)).code).toBe('not_found')
  })
})

describe('a partial shipment from finished-goods stock and its backorder (LOG-004)', () => {
  it("puts WO-0001's last released BLK 52 into finished goods; the ready list says it is in stock, a page at a time", async () => {
    const report = await ok('production', 'POST', `/production/work-orders/${wo1()}/finished`, { cells: [{ cellId: blk52(), quantity: 1 }] }, 201)
    expect(report.report.pieces).toBe(1)
    const ready = await ok('warehouse', 'GET', `/shipping/ready?salesOrderId=${so2()}`)
    expect(ready.orders).toHaveLength(1)
    expect(ready.orders[0].cells.find((cell: Json) => cell.workOrderSizeId === blk52())).toMatchObject({ shippable: 1, inStock: 1 })
    const first = await ok('warehouse', 'GET', '/shipping/ready?limit=1')
    expect(first.orders).toHaveLength(1)
    expect(first.nextCursor).toBe(first.orders[0].salesOrderId)
    const second = await ok('warehouse', 'GET', `/shipping/ready?limit=1&cursor=${first.nextCursor}`)
    expect(second.orders.map((order: Json) => order.salesOrderId)).not.toContain(first.orders[0].salesOrderId)
    expect((await ok('companyB', 'GET', '/shipping/ready')).orders).toEqual([])
  })

  // owr-s2-21 (the Owner, 2026-11-30 13:02, "Follow the design": a customer hold stops only NEW orders and the office's Confirm; running
  // orders go on and CAN ship). SO-0002's customer goes on hold with company A (an account hold, a quality dispute) here; SB is planned,
  // packed and leaves under it (the next three tests, unchanged), then the hold is released.
  it('owr-s2-21: SO-0002’s customer goes on hold with company A — its running order still plans, packs and ships (below)', async () => {
    const [order] = await admin<{ partyId: string; companyId: string }>(`SELECT "partyId", "companyId" FROM "SalesOrder" WHERE id = $1`, [so2()])
    S.hold = newId()
    await admin(`INSERT INTO "PartyHold" (id, "tenantId", "partyId", "companyId", reason, words, "placedAt") VALUES ($1, $2, $3, $4, 'QUALITY_DISPUTE', 'A made-up dispute about last season.', now())`, [S.hold, A.tenant, order!.partyId, order!.companyId])
    expect(await admin(`SELECT 1 FROM "PartyHold" WHERE id = $1 AND "releasedAt" IS NULL`, [S.hold])).toHaveLength(1)
  })

  it('plans SB with part of SO-0002: the backorder per line and size, and the list of orders with a backorder', async () => {
    const sb = (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: so2(), lines: [{ workOrderSizeId: blk52(), quantity: 1 }] }, 201)).shipment
    S.sb = sb.id
    // The freight is not decided while it is planned: the rule's figure is shown (with the grain), the charge is null.
    const priced = (await ok('finance', 'GET', `/shipping/shipments/${sb.id}`)).shipment
    expect(priced.freight).toMatchObject({ charge: null, byHand: false, byRule: { basis: expect.any(String) } })
    // B-W2b-19: no charge decided, so no basis; nothing recorded of the transport yet.
    expect(await admin(`SELECT "freightBasis"::text AS basis, "transportMode"::text AS mode FROM "Shipment" WHERE id = $1`, [sb.id])).toEqual([{ basis: null, mode: null }])
    expect(priced).toMatchObject({ transportMode: null, freight: { cost: { currency: null } } })
    const blind = (await ok('warehouse', 'GET', `/shipping/shipments/${sb.id}`)).shipment
    expect(blind.freight).not.toHaveProperty('charge')
    expect(blind.freight.byRule).not.toHaveProperty('charge')

    const backorder = await ok('warehouse', 'GET', `/shipping/orders/${so2()}/backorder?shipmentId=${sb.id}`)
    expect(sizeOf(backorder, 'BLK', '52')).toMatchObject({ ordered: 2, thisShipment: 1, backorder: 1, readyNow: 0, inProduction: 1 })
    expect(sizeOf(backorder, 'BLK', '54')).toMatchObject({ ordered: 1, shipped: 0, thisShipment: 0, backorder: 1 })
    expect(backorder.totals.backorder).toBeGreaterThan(0)
    expect(backorder.words).toMatch(/stay(s)? on backorder/)
    expect(backorder.shipments.map((shipment: Json) => shipment.id)).toContain(sb.id)
    const listed = await ok('warehouse', 'GET', '/shipping/backorders')
    expect(listed.orders.map((order: Json) => order.salesOrderId)).toContain(so2())
    expect((await ok('warehouse', 'GET', '/shipping/backorders?limit=1')).orders).toHaveLength(1)
    expect((await ok('companyB', 'GET', '/shipping/backorders')).orders).toEqual([])
    expect((await refused('companyB', 'GET', `/shipping/orders/${so2()}/backorder`, undefined, 404)).code).toBe('not_found')
  })

  it('packs SB; the packing list prints once per packing (the same file again), a new weight makes version 2', async () => {
    S.sbParcel = (await ok('warehouse', 'POST', `/shipping/packing/${S.sb}/parcels`, { grossWeightKg: '2.5' }, 201)).parcelId
    const line = (await ok('warehouse', 'GET', `/shipping/shipments/${S.sb}`)).shipment.lines[0]
    S.sbLine = line.id
    await ok('warehouse', 'PUT', `/shipping/packing/${S.sb}/lines/${line.id}/parcel`, { parcelId: S.sbParcel })
    expect((await ok('warehouse', 'POST', `/shipping/packing/${S.sb}/pack`, {})).shipment.status).toBe('PACKED')
    const first = await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/packing-list`, {}, 201)
    expect(first).toMatchObject({ version: 1, reused: false })
    const again = await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/packing-list`, {}, 201)
    expect(again).toMatchObject({ version: 1, reused: true, file: { id: first.file.id } })
    await ok('warehouse', 'PATCH', `/shipping/packing/${S.sb}/parcels/${S.sbParcel}`, { grossWeightKg: '2.7' })
    const second = await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/packing-list`, {}, 201)
    expect(second).toMatchObject({ version: 2, reused: false })
    expect(second.number).toMatch(/\/2$/)
    expect(second.file.id).not.toBe(first.file.id)
    // B-W2b-19: back to version 1's weight: version 3, printed with version 1's file and number (the newest is current).
    await ok('warehouse', 'PATCH', `/shipping/packing/${S.sb}/parcels/${S.sbParcel}`, { grossWeightKg: '2.5' })
    const third = await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/packing-list`, {}, 201)
    expect(third).toMatchObject({ version: 3, reused: true, number: first.number, file: { id: first.file.id } })
    const lists = await ok('viewer', 'GET', `/shipping/shipments/${S.sb}/packing-lists`)
    expect(lists.packingLists.map((entry: Json) => [entry.version, entry.current, entry.parcels, entry.garments])).toEqual([
      [3, true, 1, 1],
      [2, false, 1, 1],
      [1, false, 1, 1],
    ])
    const rows = await admin(`SELECT version, "fileId", number, language, kind::text AS kind, "recordType" FROM "GeneratedDocument" WHERE "recordId" = $1 ORDER BY version`, [S.sb])
    expect(rows).toEqual([
      { version: 1, fileId: first.file.id, number: first.number, language: 'it', kind: 'PACKING_LIST', recordType: 'Shipment' },
      { version: 2, fileId: second.file.id, number: second.number, language: 'it', kind: 'PACKING_LIST', recordType: 'Shipment' },
      { version: 3, fileId: first.file.id, number: first.number, language: 'it', kind: 'PACKING_LIST', recordType: 'Shipment' },
    ])
    // The packers print the newest version's file (here version 1's again).
    const packing = await ok('warehouse', 'GET', `/shipping/packing/${S.sb}`)
    expect(packing.shipment.documents.packingList.fileId).toBe(first.file.id)
  })

  it('SAL-210: a line closed short after packing stops the shipment in words; reopened, SB leaves from finished goods', async () => {
    await ok('sales', 'POST', `/sales/orders/${so2()}/close-lines`, { version: await orderVersion(), reason: 'The customer takes no more black', lineIds: [await blkLine()] })
    const stopped = await refused('warehouse', 'POST', `/shipping/shipments/${S.sb}/ddt`, { ship: true, override: NO_COURIER_LABEL }, 409)
    expect(stopped.message).toMatch(/the order line was closed short after these were planned/)
    expect(await admin(`SELECT 1 FROM "Ddt" WHERE "shipmentId" = $1`, [S.sb])).toEqual([])
    await ok('sales', 'POST', `/sales/orders/${so2()}/reopen-lines`, { version: await orderVersion(), reason: 'Back on', lineIds: [await blkLine()] })

    const left = await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/ddt`, { ship: true, override: NO_COURIER_LABEL }, 201)
    expect(left.shipment.status).toBe('SHIPPED')
    const moves = await admin(
      `SELECT reason::text AS reason, "shipmentLineId", "fromLocationId", "toLocationId", "workOrderId", reference, note, "baseQuantity"::text AS quantity, "idempotencyKey" FROM "StockMove" WHERE "idempotencyKey" LIKE $1`,
      [`shipping.fromStock:${S.sb}:%`],
    )
    // B-W2b-19: a SHIPMENT move naming the shipment line (W2a posted an ADJUSTMENT).
    expect(moves).toEqual([
      { reason: 'SHIPMENT', shipmentLineId: S.sbLine, fromLocationId: scheduleA.finishedLocationId, toLocationId: null, workOrderId: wo1(), reference: left.shipment.number, note: expect.stringMatching(/^Shipped on .+ out of finished goods to the customer\.$/), quantity: '1.0000', idempotencyKey: `shipping.fromStock:${S.sb}:1` },
    ])
    // Never reversed on its own: the garment left with the shipment (a carrier return brings it back).
    const reverse = await refused('reverser', 'POST', `/inventory/moves/${await fromStockMove(S.sb!)}/reverse`, { note: 'Mistake' }, 409)
    expect(reverse.message).toBe("A shipment's move out of finished goods is not reversed: the garments left with the shipment (a carrier return brings them back into finished goods).")
    const leftAudit = await admin(`SELECT after FROM "AuditLog" WHERE action = 'shipping.left' AND "recordId" = $1`, [S.sb])
    expect(leftAudit[0]!.after.cells).toEqual([expect.objectContaining({ cellId: blk52(), garments: 1, fromStock: 1, fromRelease: 0 })])

    // "Report finished to stock" counts the garment once: received 1, on shipments from the release 0.
    const finished = await ok('production', 'GET', `/production/work-orders/${wo1()}/finished`)
    expect(finished.finished.cells.find((cell: Json) => cell.cellId === blk52())).toMatchObject({ inStock: 1, onShipments: 0, canReport: 0 })
    const stock = await ok('production', 'GET', `/inventory/finished?workOrderId=${wo1()}`)
    const item = (stock.items as Json[]).find((entry) => entry.id === scheduleA.finishedItemId || entry.itemId === scheduleA.finishedItemId)
    expect(item?.onHand ?? 0).toBe(0)
  })

  // gh-s4 (glitch hunt WO-1, WO-4): SB took WO-0001's reported BLK 52 out of finished goods. A garment of the same SKU that is not
  // WO-0001's then lies in the place (here: found on the shelf). Taking WO-0001's report back was judged on the place's balance
  // alone, so it went through and took that garment. Now the report says its garment left with a shipment, and stays.
  it("WO-0001's report whose garment SB shipped is not taken back, even with another garment of the SKU in the place", async () => {
    const found = await ok('adjuster', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: scheduleA.finishedItemId, locationId: scheduleA.finishedLocationId, direction: 'IN', quantity: '1', unitCost: '290', note: 'A garment found on the shelf (made up).' }, 201)
    const view = (await ok('production', 'GET', `/production/work-orders/${wo1()}/finished`)).finished
    const report = (view.reports as Json[]).find((entry) => entry.reversed === null && entry.cells.some((cell: Json) => cell.itemId === scheduleA.finishedItemId))!
    expect(report).toMatchObject({ open: 0, left: 1 })
    const refusedBack = await refused('production', 'POST', `/production/work-orders/${wo1()}/finished/${report.id}/reverse`, { reason: 'Reported by mistake' }, 409)
    expect(refusedBack.message).toBe("This report's garments are not all in finished goods any more (BLK 52: 1 of 1 left with a shipment). A report is taken back whole, so it stays.")
    expect(await admin(`SELECT 1 FROM "StockMove" WHERE "reversalOfId" = ANY($1::uuid[])`, [report.cells.map((cell: Json) => cell.moveId)])).toEqual([])
    // The found garment stays in the place; it goes again (the later cases count this place).
    await ok('reverser', 'POST', `/inventory/moves/${found.move.id}/reverse`, { note: 'Counted twice (made up).' }, 201)
  })

  it('owr-s2-21: SB left while its customer was on hold (planned, packed and shipped under it); the hold is then released', async () => {
    expect((await ok('warehouse', 'GET', `/shipping/shipments/${S.sb}`)).shipment.status).toBe('SHIPPED')
    expect(await admin(`SELECT 1 FROM "PartyHold" WHERE id = $1 AND "releasedAt" IS NULL`, [S.hold])).toHaveLength(1)
    const left = await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'shipping.left' AND "recordId" = $1`, [S.sb])
    expect(left).toHaveLength(1)
    // op-fx2: a hold is released with when, by whom and why, all three.
    await admin(`UPDATE "PartyHold" SET "releasedAt" = now(), "releasedById" = $2, "releaseWords" = 'Test over' WHERE id = $1`, [S.hold, newId()])
  })
})

async function orderVersion(): Promise<number> {
  return (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [so2()]))[0]!.version
}

async function blkLine(): Promise<string> {
  const [row] = await admin<{ id: string }>(`SELECT l.id FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 AND c.code = 'BLK'`, [so2()])
  return row!.id
}

describe('the freight charged (LOG-105): the rule when the goods leave, the office after', () => {
  it('SB left with the rule of its one parcel; the office types another, then puts it back to the rule', async () => {
    const shipped = (await ok('finance', 'GET', `/shipping/shipments/${S.sb}`)).shipment
    expect(shipped.freight).toMatchObject({ byHand: false, currency: 'EUR' })
    expect(shipped.freight.charge).toBe(shipped.freight.byRule.charge)
    const list = await ok('finance', 'GET', `/shipping/shipments?salesOrderId=${so2()}`)
    expect(list.shipments.find((row: Json) => row.id === S.sb)).toMatchObject({ freightCharge: shipped.freight.charge, currency: 'EUR', transportEvidence: 'NOT_NEEDED' })
    expect((await ok('warehouse', 'GET', `/shipping/shipments?salesOrderId=${so2()}`)).shipments.find((row: Json) => row.id === S.sb)).not.toHaveProperty('freightCharge')

    expect((await refused('warehouse', 'PUT', `/shipping/shipments/${S.sb}/freight`, { freightCharge: 900 }, 403)).code).toBe('forbidden')
    const basis = async () => (await admin<{ basis: string | null }>(`SELECT "freightBasis"::text AS basis FROM "Shipment" WHERE id = $1`, [S.sb]))[0]!.basis
    expect(await basis()).toBe('RULE')
    const typed = await ok('finance', 'PUT', `/shipping/shipments/${S.sb}/freight`, { freightCharge: 900 })
    expect(typed.freight).toMatchObject({ charge: 900, byHand: true })
    // B-W2b-19: the basis is a column now (MANUAL typed, RULE the rule's), not the last audit row.
    expect(await basis()).toBe('MANUAL')
    const back = await ok('finance', 'PUT', `/shipping/shipments/${S.sb}/freight`, { freightCharge: null })
    expect(back.freight).toMatchObject({ charge: shipped.freight.charge, byHand: false })
    expect(await basis()).toBe('RULE')
    const events = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'shipment.freight_changed' AND subject = $1 ORDER BY "occurredAt", id`, [S.sb])
    expect(events.map((row) => row.payload.byHand)).toEqual([false, true, false])
    expect(readableText(events)).not.toMatch(/900/) // cw-fx9: the figure is looked for in what a person reads — never in a generated id or a time (testing/readable).
  })

  it('B-W2b-19: the carrier\'s freight cost, a cost: the permission and the cost grain to set it, the grain to read it', async () => {
    expect((await refused('warehouse', 'PUT', `/shipping/shipments/${S.sb}/freight-cost`, { freightCost: 1850 }, 403)).code).toBe('forbidden')
    // Finance holds the freight permission but not the cost grain: the grain wall refuses the body.
    expect((await refused('finance', 'PUT', `/shipping/shipments/${S.sb}/freight-cost`, { freightCost: 1850 }, 403)).code).toBe('forbidden')
    const recorded = await ok('freightCost', 'PUT', `/shipping/shipments/${S.sb}/freight-cost`, { freightCost: 1850 })
    expect(recorded.freight.cost).toEqual({ amount: 1850, currency: 'EUR' })
    expect(await admin(`SELECT "freightCost", "freightCostCurrency" FROM "Shipment" WHERE id = $1`, [S.sb])).toEqual([{ freightCost: 1850, freightCostCurrency: 'EUR' }])
    // A reader without the cost grain sees that one is recorded (its currency), never the amount.
    const blind = (await ok('finance', 'GET', `/shipping/shipments/${S.sb}`)).shipment
    expect(blind.freight.cost).toEqual({ currency: 'EUR' })
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE action = 'shipping.setFreightCost' AND "recordId" = $1`, [S.sb])
    expect(audit[0]!.after).toMatchObject({ freightCost: { $money: 'cost', value: 1850 }, currency: 'EUR' })
    const cleared = await ok('freightCost', 'PUT', `/shipping/shipments/${S.sb}/freight-cost`, { freightCost: null })
    expect(cleared.freight.cost).toEqual({ amount: null, currency: null })
    const events = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'shipment.freight_cost_changed' AND subject = $1 ORDER BY "occurredAt", id`, [S.sb])
    expect(events.map((row) => row.payload.recorded)).toEqual([true, false])
    expect(readableText(events)).not.toMatch(/1850/) // cw-fx9: the figure is looked for in what a person reads — never in a generated id or a time (testing/readable).
  })

  it('B-W2b-19: the mode of transport (Intrastat) is recorded after the goods left too', async () => {
    const shipment = (await ok('warehouse', 'PATCH', `/shipping/shipments/${S.sb}`, { transportMode: 'ROAD' })).shipment
    expect(shipment.transportMode).toBe('ROAD')
    expect((await refused('warehouse', 'PATCH', `/shipping/shipments/${S.sb}`, { transportMode: 'TRUCK' }, 400)).code).toBe('validation_failed')
    expect((await ok('viewer', 'GET', `/shipping/shipments/${S.sb}`)).shipment.transportMode).toBe('ROAD')
  })
})

describe('labels voided every day (LOG-028)', () => {
  it('SH-0002 with two parcels and their labels; the carrier has parcel 2: "void all" voids parcel 1 only', async () => {
    // SO-0003 sold zero-rated to a business in Germany (the evidence below): its order and SH-0002's ship-to.
    await admin(`UPDATE "SalesOrder" SET "taxMode" = 'EU_B2B' WHERE id = $1`, [qa().serialSalesOrderId])
    await admin(`UPDATE "Shipment" SET "shipTo" = jsonb_set("shipTo", '{country}', '"DE"') WHERE id = $1`, [sh2()])
    const [, second, third] = qa().serialIds
    const codes = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[second, third]])).map((row) => [row.id, row.serial])) as Record<string, string>
    const added = (await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/lines`, { lines: [{ workOrderSizeId: qa().serialCellId, quantity: 1 }] })).shipment
    S.p1 = returnsA.money.shipping.draftParcelId
    S.p2 = (await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/parcels`, {}, 201)).parcelId
    const loose = added.lines.find((line: Json) => line.parcelId === null)
    await ok('warehouse', 'PUT', `/shipping/packing/${sh2()}/lines/${loose.id}/parcel`, { parcelId: S.p2 })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/serials`, { serial: codes[second!], parcelId: S.p1 })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/serials`, { serial: codes[third!], parcelId: S.p2 })
    await ok('warehouse', 'PATCH', `/shipping/packing/${sh2()}/parcels/${S.p1}`, { grossWeightKg: '1.85' })
    await ok('warehouse', 'PATCH', `/shipping/packing/${sh2()}/parcels/${S.p2}`, { grossWeightKg: '2.1' })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/pack`, {})
    // B-W2b-19: the shipment's mode of transport goes onto its DDT, with the language the DDT is printed in.
    await ok('warehouse', 'PATCH', `/shipping/shipments/${sh2()}`, { transportMode: 'ROAD' })
    const issued = await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/ddt`, {}, 201)
    expect(issued.ddt).toMatchObject({ transportMode: 'ROAD', language: expect.stringMatching(/^(it|en)$/) })
    expect(await admin(`SELECT "transportMode"::text AS mode, language FROM "Ddt" WHERE id = $1`, [issued.ddt.id])).toEqual([{ mode: 'ROAD', language: issued.ddt.language }])
    const bought = await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/labels`, {}, 201)
    expect(bought.outcomes.every((outcome: Json) => outcome.ok)).toBe(true)
    expect(bought.voided).toEqual([])
    S.p1Tracking = bought.parcels.find((parcel: Json) => parcel.seq === 1).trackingNumber
    // The carrier collected parcel 2 (a tracking event, as a webhook records it).
    await admin(
      `INSERT INTO "TrackingEvent" (id, "tenantId", "siteId", "partyId", "shipmentId", "parcelId", status, "occurredAt", source, "externalEventId") SELECT $1, s."tenantId", s."siteId", s."partyId", s.id, $2, 'IN_TRANSIT', now(), 'WEBHOOK', $3 FROM "Shipment" s WHERE s.id = $4`,
      [newId(), S.p2, `made-up-${run}`, sh2()],
    )
    const single = await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/parcels/${S.p2}/label/void`, { reason: 'Wrong box' }, 409)
    expect(single.message).toMatch(/^The carrier has parcel 2 already \(tracking says in transit\)/)
    expect((await refused('viewer', 'POST', `/shipping/shipments/${sh2()}/labels/void`, { reason: 'Wrong service' }, 403)).code).toBe('forbidden')

    const all = await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/labels/void`, { reason: 'Wrong service' })
    expect(all.outcomes.map((outcome: Json) => [outcome.seq, outcome.ok, outcome.carrier])).toEqual([
      [1, true, 'CANCELLED'],
      [2, false, null],
    ])
    expect(all.outcomes[1].problem).toMatch(/The carrier has parcel 2 already/)
    expect(all.problem).toBe('1 of 2 labels were voided; see each parcel.')
    expect(all.parcels.map((parcel: Json) => parcel.trackingNumber === null)).toEqual([true, false])
    expect(await admin(`SELECT reason FROM "AuditLog" WHERE action = 'shipping.voidLabels' AND "recordId" = $1`, [sh2()])).toEqual([{ reason: 'Wrong service' }])
    // Nothing left to void that the carrier would take back: a 409 with its words.
    expect((await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/labels/void`, { reason: 'Again' }, 409)).message).toMatch(/The carrier has parcel 2 already/)
    // Parcel 1 takes a new label, and the goods leave.
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/labels`, {}, 201)).outcomes).toEqual([expect.objectContaining({ seq: 1, ok: true })])
    // B-W2b-19: the labels read lists the voided label (its tracking number, the carrier's answer, the reason, its files).
    const labels = await ok('warehouse', 'GET', `/shipping/shipments/${sh2()}/labels`)
    expect(labels.voided).toEqual([
      expect.objectContaining({ parcelId: S.p1, seq: 1, trackingNumber: S.p1Tracking, carrier: 'CANCELLED', reason: 'Wrong service', voidedById: (SESSIONS.warehouse as { actorId: string }).actorId, files: [expect.objectContaining({ format: 'PDF' })] }),
    ])
    expect(labels.parcels.find((parcel: Json) => parcel.seq === 1).trackingNumber).not.toBe(S.p1Tracking)
  })
})

describe('intra-EU transport evidence (LOG-090; art. 41 DL 331/1993)', () => {
  it('AWAITED when the zero-rated sale to Germany leaves; papers only through the module, with their kind', async () => {
    expect((await ok('warehouse', 'GET', `/shipping/shipments/${sh2()}/evidence`)).evidence).toMatchObject({ status: 'NOT_NEEDED', neededBySale: true })
    expect((await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/evidence/papers`, { kind: 'POD', originalName: 'pod.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: '0'.repeat(64) }, 409)).message).toMatch(/once the goods left/)
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/ship`, {})).shipment.status).toBe('SHIPPED')
    const awaited = (await ok('viewer', 'GET', `/shipping/shipments/${sh2()}/evidence`)).evidence
    expect(awaited).toMatchObject({ status: 'AWAITED', papers: [], missing: expect.stringMatching(/On file: nothing\.$/) })
    expect((await ok('viewer', 'GET', '/shipping/shipments?evidence=open')).shipments.map((row: Json) => row.id)).toContain(sh2())
    expect((await refused('viewer', 'POST', `/shipping/shipments/${sh2()}/evidence/complete`, {}, 403)).code).toBe('forbidden')
  })

  it('PARTIAL with the proof of delivery; COMPLETE refused with one paper, given with the CMR; reopened with its reason', async () => {
    const pod = await filePaper('warehouse', sh2(), 'POD', 'pod-sh0002.pdf')
    expect(pod.evidence).toMatchObject({ status: 'PARTIAL', onFile: '1 proof of delivery', papers: [expect.objectContaining({ kind: 'POD', status: 'AVAILABLE' })] })
    // B-W2b-19: the paper's kind is the file's category (W2a: an audit row).
    expect(await admin(`SELECT category::text AS category FROM "StoredFile" WHERE id = $1`, [pod.file.id])).toEqual([{ category: 'POD' }])
    const one = await refused('finance', 'POST', `/shipping/shipments/${sh2()}/evidence/complete`, {}, 409)
    expect(one.message).toMatch(/On file: 1 proof of delivery\.$/)
    await filePaper('warehouse', sh2(), 'CMR', 'cmr-sh0002.pdf')
    const done = await ok('finance', 'POST', `/shipping/shipments/${sh2()}/evidence/complete`, { note: 'CMR signed by the consignee in Munich' })
    expect(done.evidence).toMatchObject({ status: 'COMPLETE', completedAt: expect.any(String), completedById: (SESSIONS.finance as { actorId: string }).actorId, note: 'CMR signed by the consignee in Munich' })
    expect((await refused('finance', 'POST', `/shipping/shipments/${sh2()}/evidence/needed`, { needed: false, reason: 'not EU after all' }, 409)).message).toMatch(/reopen it first/)
    const reopened = await ok('finance', 'POST', `/shipping/shipments/${sh2()}/evidence/reopen`, { reason: 'The CMR names another consignee' })
    expect(reopened.evidence).toMatchObject({ status: 'PARTIAL', completedAt: null, completedById: null })
    const events = await admin(`SELECT payload->>'from' AS "from", payload->>'to' AS "to" FROM "OutboxEvent" WHERE type = 'shipment.evidence_changed' AND subject = $1 ORDER BY "occurredAt", id`, [sh2()])
    expect(events.map((row) => `${row.from}>${row.to}`)).toEqual(['NOT_NEEDED>AWAITED', 'AWAITED>PARTIAL', 'PARTIAL>COMPLETE', 'COMPLETE>PARTIAL'])
    const [files] = await admin(`SELECT count(*)::int AS n, min("retainUntil") AS keep FROM "StoredFile" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND kind = 'ATTACHMENT'`, [sh2()])
    expect(files!.n).toBe(2)
    expect(new Date(files!.keep).getUTCFullYear()).toBeGreaterThanOrEqual(new Date().getUTCFullYear() + 9)
  })
})

describe('what a shipment may take of its order (tenant B: LOG-004 with SAL-210)', () => {
  const qb = () => returnsB.money.shipping.quality
  it('never more than the order line ordered of a size, nothing of a line closed short, never a repair cell', async () => {
    // SO-0003 ordered 4 of BLK 52; make it 1 (SH-0002 holds one garment already).
    const [line] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [qb().serialSalesOrderId])
    await admin(`UPDATE "SalesOrderLineSize" SET quantity = 1 WHERE "lineId" = $1`, [line!.id])
    await admin(`UPDATE "SalesOrderLine" SET quantity = 1 WHERE id = $1`, [line!.id])
    const over = await refused('warehouseB', 'POST', `/shipping/shipments/${returnsB.money.shipping.draftShipmentId}/lines`, { lines: [{ workOrderSizeId: qb().serialCellId, quantity: 1 }] }, 409)
    expect(over.message).toBe('Order line 10 (SEED-JKT-03 BLK), size 52: 1 ordered and 1 on shipments already, so 0 more can ship; 1 asked.')
    // owr-ov-d2 (BLOCKS D23): overs are a warning of the override kit — with a reason the line takes one more; the audit keeps it.
    expect(over.issues).toEqual([{ path: 'override/SHIP_OVER_ORDERED', message: over.message, words: { en: 'Order line 10 (SEED-JKT-03 BLK), size 52: 1 ordered and 1 on shipments already, so 0 more can ship; 1 asked.', it: 'La riga 10 dell’ordine (SEED-JKT-03 BLK), taglia 52: ordinati 1, già in spedizione 1. Possono ancora partire: 0; ne chiedi 1.' } }])
    const linesUrl = `/shipping/shipments/${returnsB.money.shipping.draftShipmentId}/lines`
    const reason = 'The customer takes the one over, agreed by mail (made-up).'
    const unpackedOf = (shipment: Json) => (shipment.lines as Json[]).find((entry) => entry.workOrderSizeId === qb().serialCellId && entry.parcelId === null)
    const before = unpackedOf((await ok('warehouseB', 'GET', `/shipping/shipments/${returnsB.money.shipping.draftShipmentId}`)).shipment)?.quantity ?? 0
    const withOvers = (await ok('warehouseB', 'POST', linesUrl, { lines: [{ workOrderSizeId: qb().serialCellId, quantity: 1 }], override: { reason, codes: ['SHIP_OVER_ORDERED'] } })).shipment
    const overLine = unpackedOf(withOvers)!
    expect(overLine.quantity).toBe(before + 1)
    const [audit] = await admin<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE "recordType" = 'Shipment' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [returnsB.money.shipping.draftShipmentId])
    expect(audit).toMatchObject({ reason, after: { overridden: { codes: ['SHIP_OVER_ORDERED'], reason } } })
    // Back as it was (the over taken off again).
    if (before === 0) await ok('warehouseB', 'DELETE', `${linesUrl}/${overLine.id}`)
    else await ok('warehouseB', 'PATCH', `${linesUrl}/${overLine.id}`, { quantity: before })
    await admin(`UPDATE "SalesOrderLineSize" SET quantity = 4 WHERE "lineId" = $1`, [line!.id])
    await admin(`UPDATE "SalesOrderLine" SET quantity = 4, "closedShortQuantity" = 3, "closedShortAt" = now(), "closedShortById" = $2, "closeShortReason" = 'Season over' WHERE id = $1`, [line!.id, newId()])
    const closed = await refused('warehouseB', 'POST', `/shipping/shipments/${returnsB.money.shipping.draftShipmentId}/lines`, { lines: [{ workOrderSizeId: qb().serialCellId, quantity: 1 }] }, 409)
    expect(closed.message).toMatch(/was closed short \(Season over\): what is left of it will not ship/)
    // owr-ov-d2: a KEEP neighbour — a line closed short takes none, a reason or not (reopen the line).
    const keep = await refused('warehouseB', 'POST', `/shipping/shipments/${returnsB.money.shipping.draftShipmentId}/lines`, { lines: [{ workOrderSizeId: qb().serialCellId, quantity: 1 }], override: { reason: 'Ship it anyway (made-up).', codes: ['ORDER_LINE_CLOSED_SHORT'] } }, 409)
    expect(keep.issues).toEqual([{ path: 'check/ORDER_LINE_CLOSED_SHORT', message: closed.message, words: { en: 'Order line 10 (SEED-JKT-03 BLK), size 52 was closed short (Season over): what is left of it will not ship. Reopen the line on the order first.', it: 'La riga 10 dell’ordine (SEED-JKT-03 BLK), taglia 52 è chiusa prima della fine (Season over): il resto non parte. Prima riapri la riga nell’ordine.' } }])

    const { workOrder } = await ok('plannerB', 'POST', '/production/work-orders/repairs', { repairOrderId: returnsB.repairId, routingSeqs: [20] }, 201)
    const repair = await refused('warehouseB', 'POST', '/shipping/shipments', { salesOrderId: qb().production.salesOrderId, lines: [{ workOrderSizeId: workOrder.cells[0].id, quantity: 1 }] }, 400)
    expect(repair.issues).toMatchObject([{ path: 'body/lines/0/workOrderSizeId', message: `${workOrder.number} is a repair work order: its garment goes back with the repair's DDT, never on a shipment of the order.` }])

    // B-W2b-19: a repair cell's line made before the rule (forced here, past the guards) never grows.
    const draft = returnsB.money.shipping.draftShipmentId
    const lineId = newId()
    await force(
      `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity)
       SELECT $1, c."tenantId", c."siteId", s."partyId", s.id, c."workOrderId", c.id, c."salesOrderLineId", c.size, 1 FROM "WorkOrderSize" c, "Shipment" s WHERE c.id = $2 AND s.id = $3`,
      [lineId, workOrder.cells[0].id, draft],
    )
    const grown = await refused('warehouseB', 'PATCH', `/shipping/shipments/${draft}/lines/${lineId}`, { quantity: 2 }, 409)
    expect(grown.message).toBe(`${workOrder.number} is a repair work order: its garment goes back with the repair's DDT, never on a shipment of the order.`)
    await force(`DELETE FROM "ShipmentLine" WHERE id = $1`, [lineId])
  })
})

describe('a garment shipped from finished goods leaves at its frozen standard (B-W2a-F7)', () => {
  let standard: Json

  it('a standard frozen after SB left values its move out of finished goods, with the receipt before it', async () => {
    const out = await fromStockMove(S.sb!)
    // SB left before any standard of the garment existed: no value yet.
    expect(await valuationOf(out)).toBeNull()
    const made = await ok('costing', 'POST', '/costing/standards', { companyId: A.companyA, itemId: scheduleA.finishedItemId, validFrom: `${businessDate(new Date()).slice(0, 7)}-01`, materialCost: '210.000000', labourCost: '80.000000', note: 'Season standard of the black 52 (made up).' }, 201)
    const frozen = await ok('costing', 'POST', `/costing/standards/${made.standard.id}/freeze`, { version: made.standard.version })
    // The receipt into finished goods (its work order's completion posted) and SB's move out of it.
    expect(frozen.valued).toMatchObject({ moves: 2, workOrders: [{ id: wo1() }], skipped: [] })
    // Out of stock: the value is signed (290.00 a garment leaves).
    expect(await valuationOf(out)).toMatchObject({ method: 'STANDARD_COST', valueAmount: -29_000 })
    expect(Number((await valuationOf(out))!.unitCost)).toBe(290)
    standard = frozen.standard
  })

  it('a garment shipped after the freeze carries the standard at once', async () => {
    // One more BLK 52 released (made up: the seeded reversal of WO-0001's second release taken back), into finished goods.
    await force(`DELETE FROM "QualityReleaseReversal" WHERE "workOrderSizeId" = $1`, [blk52()])
    const report = await ok('production', 'POST', `/production/work-orders/${wo1()}/finished`, { cells: [{ cellId: blk52(), quantity: 1 }] }, 201)
    expect(await valuationOf(report.report.moveIds[0])).toMatchObject({ method: 'STANDARD_COST', valueAmount: 29_000 })
    const sc = (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: so2(), lines: [{ workOrderSizeId: blk52(), quantity: 1 }] }, 201)).shipment
    S.sc = sc.id
    const parcelId = (await ok('warehouse', 'POST', `/shipping/packing/${sc.id}/parcels`, { grossWeightKg: '2.4' }, 201)).parcelId
    const line = (await ok('warehouse', 'GET', `/shipping/shipments/${sc.id}`)).shipment.lines[0]
    await ok('warehouse', 'PUT', `/shipping/packing/${sc.id}/lines/${line.id}/parcel`, { parcelId })
    expect((await ok('warehouse', 'POST', `/shipping/packing/${sc.id}/pack`, {})).shipment.status).toBe('PACKED')
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sc.id}/ddt`, { ship: true, override: NO_COURIER_LABEL }, 201)).shipment.status).toBe('SHIPPED')
    // Out of finished goods at the standard in force today (inventory/finished/post.ts standardCostFor).
    const out = await fromStockMove(sc.id)
    expect(await valuationOf(out)).toMatchObject({ method: 'STANDARD_COST', valueAmount: -29_000 })
    expect(Number((await valuationOf(out))!.unitCost)).toBe(Number(standard.unitCost))
  })
})

describe('B-W2b-19: a carrier-returned shipment back into finished goods (the B-W2a-48 gap)', () => {
  it('only once the carrier brought it back; then its garment goes back into finished goods at its standard, once', async () => {
    expect((await ok('viewer', 'GET', `/shipping/shipments/${S.sc}/carrier-return`)).carrierReturn).toMatchObject({ state: 'NOT_RETURNED', garments: 1, moveIds: [] })
    const early = await refused('warehouse', 'POST', `/shipping/shipments/${S.sc}/carrier-return`, {}, 409)
    expect(early.message).toMatch(/is SHIPPED: its garments go back into finished goods once the carrier brought it back/)
    // The carrier's tracking says it went back to the sender (as a webhook records it: SHIPPED → RETURNED).
    await admin(`UPDATE "Shipment" SET status = 'RETURNED', "returnedAt" = now() WHERE id = $1`, [S.sc])
    const awaited = (await ok('viewer', 'GET', `/shipping/shipments/${S.sc}/carrier-return`)).carrierReturn
    expect(awaited).toMatchObject({ state: 'AWAITED', garments: 1, defaultLocationId: scheduleA.finishedLocationId, cells: [{ cellId: blk52(), garments: 1 }] })
    expect((await refused('viewer', 'POST', `/shipping/shipments/${S.sc}/carrier-return`, {}, 403)).code).toBe('forbidden')
    expect((await refused('warehouse', 'POST', `/shipping/shipments/${S.sc}/carrier-return`, { whole: true, locationId: newId() }, 400)).issues).toMatchObject([
      { path: 'body/locationId', message: 'Expected a FINISHED_GOODS location of the site, or a place inside one, not archived.' },
    ])

    // A protective garment is in it: nobody puts it among the good ones without a word about the parcel.
    expect(awaited).toMatchObject({ protective: 1, onHold: null })
    expect(await refused('warehouse', 'POST', `/shipping/shipments/${S.sc}/carrier-return`, {}, 400)).toMatchObject({ message: expect.stringMatching(/came back closed and whole: one protective garment is in it/), issues: [{ path: 'body/whole', message: expect.any(String) }] })
    const back = await ok('warehouse', 'POST', `/shipping/shipments/${S.sc}/carrier-return`, { whole: true, note: 'Refused by the customer.' }, 201)
    expect(back.carrierReturn).toMatchObject({ state: 'RECEIVED', locationId: scheduleA.finishedLocationId, receivedById: (SESSIONS.warehouse as { actorId: string }).actorId })
    expect(back.valued).toBe(true)
    const moves = await admin(`SELECT id, reason::text AS reason, "fromLocationId", "toLocationId", "workOrderId", "shipmentLineId", reference, "baseQuantity"::text AS quantity, "idempotencyKey" FROM "StockMove" WHERE "idempotencyKey" LIKE $1`, [`shipping.carrierReturn:${S.sc}:%`])
    expect(moves).toEqual([
      { id: back.carrierReturn.moveIds[0], reason: 'ADJUSTMENT', fromLocationId: null, toLocationId: scheduleA.finishedLocationId, workOrderId: wo1(), shipmentLineId: null, reference: expect.stringMatching(/^SH-/), quantity: '1.0000', idempotencyKey: `shipping.carrierReturn:${S.sc}:1` },
    ])
    // At the garment's frozen standard, as it left (B-W2a-F7).
    expect(await valuationOf(moves[0]!.id)).toMatchObject({ method: 'STANDARD_COST', valueAmount: 29_000 })
    expect((await refused('warehouse', 'POST', `/shipping/shipments/${S.sc}/carrier-return`, {}, 409)).message).toMatch(/back in finished goods already/)

    // On hand in finished goods again; "Report finished to stock" counts nothing twice (the returned shipment keeps its line).
    const stock = await ok('production', 'GET', `/inventory/finished?workOrderId=${wo1()}`)
    const item = (stock.items as Json[]).find((entry) => entry.id === scheduleA.finishedItemId || entry.itemId === scheduleA.finishedItemId)
    expect(item?.onHand).toBe(1)
    const finished = await ok('production', 'GET', `/production/work-orders/${wo1()}/finished`)
    expect(finished.finished.cells.find((entry: Json) => entry.cellId === blk52())).toMatchObject({ canReport: 0 })
    const events = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'shipment.carrier_return_received' AND subject = $1`, [S.sc])
    // B-SA-004: the event names the shipment's own customer (for the office's live wall).
    const partyId = (await admin<{ partyId: string }>(`SELECT "partyId" FROM "Shipment" WHERE id = $1`, [S.sc]))[0]!.partyId
    expect(events.map((row) => row.payload)).toEqual([{ shipmentId: S.sc, number: expect.stringMatching(/^SH-/), garments: 1, locationId: scheduleA.finishedLocationId, partyId }])
  })

  it('B-W2b-F1: received back, the shipment no longer holds its garment: the same cell ships it again, from finished goods', async () => {
    expect(await admin(`SELECT "carrierReturnReceivedAt" IS NOT NULL AS received FROM "Shipment" WHERE id = $1`, [S.sc])).toEqual([{ received: true }])
    // A batch-tracked jacket: no serial went back to RELEASED.
    expect((await admin(`SELECT after FROM "AuditLog" WHERE action = 'shipping.carrierReturnReceived' AND "recordId" = $1`, [S.sc]))[0]!.after.serialIds).toEqual([])
    const ready = await ok('warehouse', 'GET', `/shipping/ready?salesOrderId=${so2()}`)
    expect(ready.orders[0].cells.find((cell: Json) => cell.workOrderSizeId === blk52())).toMatchObject({ shippable: 1, inStock: 1 })
    // owr-gh-s2-ready-closed (glitch hunt F5): the line closed short, its garment is not ready to ship any more (the create would stop on
    // it, ORDER_LINE_CLOSED_SHORT, and "Ship the whole order" sends every listed cell); reopened, it is ready again.
    await ok('sales', 'POST', `/sales/orders/${so2()}/close-lines`, { version: await orderVersion(), reason: 'The customer takes no more black (made-up)', lineIds: [await blkLine()] })
    const closedReady = await ok('warehouse', 'GET', `/shipping/ready?salesOrderId=${so2()}`)
    expect((closedReady.orders as Json[]).flatMap((order) => order.cells as Json[]).find((cell) => cell.workOrderSizeId === blk52())).toBeUndefined()
    await ok('sales', 'POST', `/sales/orders/${so2()}/reopen-lines`, { version: await orderVersion(), reason: 'Back on (made-up)', lineIds: [await blkLine()] })
    expect((await ok('warehouse', 'GET', `/shipping/ready?salesOrderId=${so2()}`)).orders[0].cells.find((cell: Json) => cell.workOrderSizeId === blk52())).toMatchObject({ shippable: 1, inStock: 1 })
    const sd = (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: so2(), lines: [{ workOrderSizeId: blk52(), quantity: 1 }] }, 201)).shipment
    const parcelId = (await ok('warehouse', 'POST', `/shipping/packing/${sd.id}/parcels`, { grossWeightKg: '2.4' }, 201)).parcelId
    const line = (await ok('warehouse', 'GET', `/shipping/shipments/${sd.id}`)).shipment.lines[0]
    await ok('warehouse', 'PUT', `/shipping/packing/${sd.id}/lines/${line.id}/parcel`, { parcelId })
    expect((await ok('warehouse', 'POST', `/shipping/packing/${sd.id}/pack`, {})).shipment.status).toBe('PACKED')
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sd.id}/ddt`, { ship: true, override: NO_COURIER_LABEL }, 201)).shipment.status).toBe('SHIPPED')
    // It left out of finished goods (the garment the carrier brought back), and nothing counts twice.
    expect(await admin(`SELECT reason::text AS reason, "shipmentLineId", "baseQuantity"::text AS quantity FROM "StockMove" WHERE "idempotencyKey" LIKE $1`, [`shipping.fromStock:${sd.id}:%`])).toEqual([
      { reason: 'SHIPMENT', shipmentLineId: line.id, quantity: '1.0000' },
    ])
    const stock = await ok('production', 'GET', `/inventory/finished?workOrderId=${wo1()}`)
    expect((stock.items as Json[]).find((entry) => entry.id === scheduleA.finishedItemId || entry.itemId === scheduleA.finishedItemId)?.onHand ?? 0).toBe(0)
    const finished = await ok('production', 'GET', `/production/work-orders/${wo1()}/finished`)
    expect(finished.finished.cells.find((entry: Json) => entry.cellId === blk52())).toMatchObject({ canReport: 0 })
  })

  it('opened on its way: the protective garment waits on the hold place, and ships again only after Quality moved it among the good ones', async () => {
    const sd = (await admin<{ id: string; number: string }>(`SELECT s.id, s.number FROM "Shipment" s JOIN "ShipmentLine" l ON l."shipmentId" = s.id WHERE l."workOrderSizeId" = $1 AND s.status = 'SHIPPED' ORDER BY s.id DESC LIMIT 1`, [blk52()]))[0]!
    await admin(`UPDATE "Shipment" SET status = 'RETURNED', "returnedAt" = now() WHERE id = $1`, [sd.id])
    const holds = (await ok('warehouse', 'GET', `/shipping/shipments/${sd.id}/carrier-return`)).carrierReturn
    const holdId = holds.defaultHoldLocationId ?? holds.holdPlaces[0].id
    expect((await refused('warehouse', 'POST', `/shipping/shipments/${sd.id}/carrier-return`, { whole: false, holdLocationId: scheduleA.finishedLocationId }, 400)).issues.map((issue: Json) => issue.path)).toEqual(['body/holdLocationId'])
    const back = (await ok('warehouse', 'POST', `/shipping/shipments/${sd.id}/carrier-return`, { whole: false, holdLocationId: holdId, note: 'The box was open.' }, 201)).carrierReturn
    expect(back).toMatchObject({ state: 'RECEIVED', locationId: null, onHold: { garments: 1, locationId: holdId } })
    expect(await admin(`SELECT "toLocationId", "baseQuantity"::text AS quantity, note FROM "StockMove" WHERE "idempotencyKey" LIKE $1`, [`shipping.carrierReturnHeld:${sd.id}:%`])).toEqual([{ toLocationId: holdId, quantity: '1.0000', note: expect.stringMatching(/came back opened or damaged\. Quality looks at it\. The box was open\.$/) }])
    expect((await admin(`SELECT after FROM "AuditLog" WHERE action = 'shipping.carrierReturnReceived' AND "recordId" = $1`, [sd.id]))[0]!.after).toMatchObject({ whole: false, onHold: 1, holdLocationId: holdId, locationId: null })

    const cellNow = async () => ((await ok('warehouse', 'GET', `/shipping/ready?salesOrderId=${so2()}`)).orders as Json[]).flatMap((order) => order.cells as Json[]).find((cell) => cell.workOrderSizeId === blk52())
    const again = { salesOrderId: so2(), lines: [{ workOrderSizeId: blk52(), quantity: 1 }] }
    expect(await cellNow()).toBeUndefined()
    expect((await refused('warehouse', 'POST', '/shipping/shipments', again, 409)).message).toMatch(/1 came back and waits for Quality/)

    // Neither the packer's reason sends it out, nor does the list of what is left to send call it ready.
    const pushed = await refused('unreleasedA', 'POST', '/shipping/shipments', { ...again, override: { reason: 'The customer waits (made-up).', codes: ['SHIP_UNRELEASED'] } }, 409)
    expect(pushed.issues.map((issue: Json) => issue.path)).toEqual(['check/SHIP_UNRELEASED'])
    const readyNow = async () => sizeOf(await ok('warehouse', 'GET', `/shipping/orders/${so2()}/backorder`), 'BLK', '52')!.readyNow
    expect(await readyNow()).toBe(0)

    // Quality has it on Today, with the shipment's number for who sees shipments.
    const today = async (permissions: Permission[]) => {
      const actor = { audience: 'office' as const, tenantId: A.tenant, grants: [grant(permissions)] }
      return (await SOURCES.GARMENT_ON_HOLD!({ caller: callerFor(database, { ...actor, actorId: newId(), requestId: newId() }), viewer: { actor, now: new Date() } as never })).candidates.map((row) => row.sentence.params?.returns ?? null)
    }
    expect([await today(['inventory.stock.view', 'quality.lots.release', 'shipping.view']), await today(['inventory.stock.view', 'quality.lots.release'])]).toEqual([[sd.number], [null]])

    // Quality says that it is good: it lies with the good ones, and it is ready to ship again, from there.
    const { itemId, siteId } = (await admin<{ itemId: string; siteId: string }>(`SELECT "itemId", "siteId" FROM "StockMove" WHERE "idempotencyKey" LIKE $1`, [`shipping.carrierReturnHeld:${sd.id}:%`]))[0]!
    const good = { siteId, itemId, fromLocationId: holdId, toLocationId: scheduleA.finishedLocationId, quantity: '1' }
    await refused('adjuster', 'POST', '/inventory/transfers', good, 409)
    await ok('adjuster', 'POST', '/inventory/transfers', { ...good, override: { reason: 'Looked at, it is good (made-up).', codes: ['HOLD_PLACE'] } }, 201)
    expect(await cellNow()).toMatchObject({ shippable: 1, inStock: 1 })
    expect(await readyNow()).toBe(1)
    // That word taken back: it waits again.
    const word = (await admin<{ id: string }>(`SELECT id FROM "StockMove" WHERE reason = 'TRANSFER' AND "itemId" = $1 AND "fromLocationId" = $2 ORDER BY "createdAt" DESC LIMIT 1`, [itemId, holdId]))[0]!
    await ok('adjuster', 'POST', `/inventory/moves/${word.id}/reverse`, { note: 'Test: the seam is open after all.' }, 201)
    expect(await cellNow()).toBeUndefined()
  })

  it('B-W2b-F1: a serial-tracked shipment received back puts its serials back to RELEASED, unpacked, to be packed again', async () => {
    const serials = await admin<{ id: string; status: string }>(`SELECT g.id, g.status::text AS status FROM "GarmentSerial" g JOIN "ShipmentLine" l ON l.id = g."shipmentLineId" WHERE l."shipmentId" = $1 ORDER BY g.id`, [sh2()])
    expect(serials.length).toBeGreaterThan(0)
    expect(serials.every((serial) => serial.status === 'SHIPPED')).toBe(true)
    const ids = serials.map((serial) => serial.id)
    // SH-0002 came back with the carrier (its tracking, as a webhook records it); the jacket's SKU (made up: the seed gives
    // the serial-tracked style no SKU matrix).
    await admin(`UPDATE "Shipment" SET status = 'RETURNED', "returnedAt" = now() WHERE id = $1`, [sh2()])
    await admin(
      `INSERT INTO "Variant" (id, "tenantId", "styleId", "colourwayId", size, sku) SELECT $1, w."tenantId", w."styleId", c."colourwayId", c.size, 'SEED-JKT-03-F1-' || c.size FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c.id = $2`,
      [newId(), qa().serialCellId],
    )
    // It came back opened: its garments wait for Quality.
    const view = (await ok('warehouse', 'GET', `/shipping/shipments/${sh2()}/carrier-return`)).carrierReturn
    const holdId = view.defaultHoldLocationId ?? view.holdPlaces[0].id
    expect((await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/carrier-return`, { whole: false, holdLocationId: holdId }, 201)).carrierReturn).toMatchObject({ state: 'RECEIVED', onHold: { garments: ids.length } })
    expect(await admin(`SELECT status::text AS status, "shipmentLineId" FROM "GarmentSerial" WHERE id = ANY($1::uuid[])`, [ids])).toEqual(ids.map(() => ({ status: 'RELEASED', shipmentLineId: null })))
    expect((await admin(`SELECT after FROM "AuditLog" WHERE action = 'shipping.carrierReturnReceived' AND "recordId" = $1`, [sh2()]))[0]!.after.serialIds).toEqual(ids)

    // The card of a basket picks numbers by itself, and cannot know which one lies in quarantine: it picks none until Quality said "good".
    const cellId = qa().serialCellId
    const [cell] = await admin<{ orderId: string; workOrderId: string }>(`SELECT l."orderId", c."workOrderId" FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1`, [cellId])
    const bundleId = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(
        `INSERT INTO "Bundle" SELECT (jsonb_populate_record(NULL::"Bundle", to_jsonb(b) || jsonb_build_object('id', $1::text, 'code', 'SEED-BN-F1', 'workOrderId', $2::text, 'workOrderSizeId', $3::text, 'quantity', 2))).* FROM "Bundle" b WHERE b."tenantId" = $4 AND b.status::text = 'ACTIVE' LIMIT 1`,
        [bundleId, cell!.workOrderId, cellId, A.tenant],
      )
      await admin(`UPDATE "GarmentSerial" SET "bundleId" = $1 WHERE "workOrderSizeId" = $2`, [bundleId, cellId])
      await admin(`UPDATE "QualityRelease" SET "bundleId" = $1 WHERE "workOrderSizeId" = $2`, [bundleId, cellId])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const { itemId, siteId } = (await admin<{ itemId: string; siteId: string }>(`SELECT "itemId", "siteId" FROM "StockMove" WHERE "idempotencyKey" LIKE $1`, [`shipping.carrierReturnHeld:${sh2()}:%`]))[0]!
    // Both garments came back, each known by its number. Quality looks at one of them and is asked which; the other one still waits.
    expect(ids).toHaveLength(2)
    const wait = await ok('adjuster', 'GET', `/inventory/now/which?siteId=${siteId}&itemId=${itemId}&locationId=${holdId}`)
    expect(wait).toMatchObject({ asks: true, pieces: 2, garments: [{ atMost: 1, number: 'SEED-SN-0002', came: 'PARCEL', paper: null }, { atMost: 1, number: 'SEED-SN-0003', came: 'PARCEL' }] })
    const seen = await ok('unreleasedA', 'GET', `/inventory/now/which?siteId=${siteId}&itemId=${itemId}&locationId=${holdId}`).catch((error: unknown) => error)
    expect(seen).toBeInstanceOf(Error)
    const move = { siteId, itemId, fromLocationId: holdId, toLocationId: scheduleA.finishedLocationId, onHold: true, quantity: '1', override: { reason: 'Looked at, it is good (made-up).', codes: ['HOLD_PLACE'] } }
    expect((await refused('adjuster', 'POST', '/inventory/now/move', move, 409)).issues[0]).toMatchObject({ path: 'refusal/WHICH_ONE' })
    // One that never lay there, more of one than there are, and fewer named than go: a no, and nothing moved.
    for (const which of [[{ moveId: newId(), quantity: 1 }], [{ moveId: wait.garments[1].moveId, quantity: 2 }], wait.garments.map((garment: Json) => ({ moveId: garment.moveId, quantity: 1 }))]) {
      expect((await refused('adjuster', 'POST', '/inventory/now/move', { ...move, which }, 409)).issues[0]).toMatchObject({ path: 'refusal/WHICH_ONE' })
    }
    // The scrap asks the same.
    await admin(`INSERT INTO "ReasonCode" (id, "tenantId", list, code, "labelIt", "labelEn", active, "needsDetail", "createdAt", "updatedAt") VALUES ($1, $2, 'WRITE_OFF', 'DAMAGED', 'Danneggiato', 'Damaged', true, false, now(), now()) ON CONFLICT DO NOTHING`, [newId(), A.tenant])
    const scrap = (which?: unknown) => ({ siteId, reasonCode: 'DAMAGED', note: 'Made up: the seam is torn.', lines: [{ itemId, fromLocationId: holdId, quantity: '1', ...(which ? { which } : {}) }] })
    expect((await refused('adjuster', 'POST', '/inventory/write-offs', scrap(), 409)).issues.map((issue: Json) => issue.path)).toContain('refusal/WHICH_ONE')
    const chosen = { ...move, which: [{ moveId: wait.garments[1].moveId, quantity: 1 }] }
    // The Undo: both wait again, as before.
    const undone = await ok('adjuster', 'POST', '/inventory/now/move', chosen, 201)
    await ok('adjuster', 'POST', `/inventory/now/acts/${undone.actId}/back`, { note: null })
    expect(await ok('adjuster', 'GET', `/inventory/now/which?siteId=${siteId}&itemId=${itemId}&locationId=${holdId}`)).toEqual(wait)
    // Two people name the same garment at the same moment: it goes once, and the other one hears that it is not there any more.
    const both = await Promise.all([call('adjuster', 'POST', '/inventory/now/move', chosen, key()), call('adjuster', 'POST', '/inventory/now/move', chosen, key())])
    expect(both.map((answer) => answer.statusCode).sort()).toEqual([201, 409])
    expect(await admin(`SELECT "garmentSerial", "ofMoveId" FROM "StockMove" WHERE reason = 'TRANSFER' AND "itemId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [itemId])).toEqual([{ garmentSerial: 'SEED-SN-0003', ofMoveId: wait.garments[1].moveId }])
    // The card of the basket takes the good one, never the one that waits; nor does the packer by its number.
    const next = (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: cell!.orderId, lines: [{ workOrderSizeId: cellId, quantity: 1 }] }, 201)).shipment
    expect((await refused('warehouse', 'POST', `/shipping/packing/${next.id}/scan`, { code: 'SEED-SN-0002' }, 409)).message).toMatch(/waits for Quality in quarantine/)
    expect((await ok('warehouse', 'POST', `/shipping/packing/${next.id}/scan`, { code: 'SEED-BN-F1' })).scan).toMatchObject({ kind: 'BASKET', quantity: 1 })
    expect(await admin(`SELECT serial FROM "GarmentSerial" WHERE "shipmentLineId" IS NOT NULL AND id = ANY($1::uuid[])`, [ids])).toEqual([{ serial: 'SEED-SN-0003' }])
    // The one that is left waits alone: nobody is asked which.
    expect(await ok('adjuster', 'GET', `/inventory/now/which?siteId=${siteId}&itemId=${itemId}&locationId=${holdId}`)).toMatchObject({ asks: false, pieces: 1, garments: [{ number: 'SEED-SN-0002' }] })
    // It is scrapped: the ledger knows which one it was, and nobody packs it.
    await ok('adjuster', 'POST', '/inventory/write-offs', scrap(), 201)
    expect(await admin(`SELECT "garmentSerial", "ofMoveId" FROM "StockMove" WHERE reason = 'SCRAP' AND "itemId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [itemId])).toEqual([{ garmentSerial: 'SEED-SN-0002', ofMoveId: wait.garments[0].moveId }])
    // Another shipment for the good one: the scrapped number is refused for what it is, and the card takes the good one, though the other number comes first.
    const again = async (was: string) => {
      await ok('warehouse', 'POST', `/shipping/shipments/${was}/cancel`, { reason: 'Made up: packed once more.' })
      return (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: cell!.orderId, lines: [{ workOrderSizeId: cellId, quantity: 1 }] }, 201)).shipment.id as string
    }
    const second = await again(next.id)
    expect((await refused('warehouse', 'POST', `/shipping/packing/${second}/scan`, { code: 'SEED-SN-0002' }, 409)).message).toMatch(/SEED-SN-0002 came back and was written off/)
    expect((await ok('warehouse', 'POST', `/shipping/packing/${second}/scan`, { code: 'SEED-BN-F1' })).scan).toMatchObject({ kind: 'BASKET', quantity: 1 })
    expect(await admin(`SELECT serial FROM "GarmentSerial" WHERE "shipmentLineId" IS NOT NULL AND id = ANY($1::uuid[])`, [ids])).toEqual([{ serial: 'SEED-SN-0003' }])
    // Somebody puts the good one back into quarantine by hand: nobody knows its number there. The card stops, and no shipment gets it.
    const third = await again(second)
    const back = await ok('adjuster', 'POST', '/inventory/now/move', { siteId, itemId, fromLocationId: scheduleA.finishedLocationId, toLocationId: holdId, quantity: '1' }, 201)
    expect((await refused('warehouse', 'POST', `/shipping/packing/${third}/scan`, { code: 'SEED-BN-F1' }, 409)).message).toMatch(/came back and waits for Quality: scan each garment's own number/)
    await ok('warehouse', 'POST', `/shipping/shipments/${third}/cancel`, { reason: 'Made up: it waits.' })
    const none = { salesOrderId: cell!.orderId, lines: [{ workOrderSizeId: cellId, quantity: 1 }] }
    expect((await refused('warehouse', 'POST', '/shipping/shipments', none, 409)).message).toMatch(/1 came back and waits for Quality, 1 came back and was scrapped and 0 on shipments, so 0 can still ship/)
    // It may be the good one of before, or one that nobody knows; the scrapped one is not asked about.
    expect((await ok('adjuster', 'GET', `/inventory/now/which?siteId=${siteId}&itemId=${itemId}&locationId=${holdId}`)).garments.map((garment: Json) => [garment.number, garment.came])).toEqual([['SEED-SN-0003', 'PARCEL'], [null, 'HAND']])
    await ok('adjuster', 'POST', '/inventory/now/move', move, 201)
    const fourth = (await ok('warehouse', 'POST', '/shipping/shipments', none, 201)).shipment
    expect((await ok('warehouse', 'POST', `/shipping/packing/${fourth.id}/scan`, { code: 'SEED-BN-F1' })).scan).toMatchObject({ kind: 'BASKET', quantity: 1 })
    expect(await admin(`SELECT serial FROM "GarmentSerial" WHERE "shipmentLineId" IS NOT NULL AND id = ANY($1::uuid[])`, [ids])).toEqual([{ serial: 'SEED-SN-0003' }])
    expect(back.moved).toBe('1.0000')
  })
})

describe('owr-ov-d (BLOCKS D22): a batch style ships before quality released it only with the reason (tenant B)', () => {
  const qb = () => returnsB.money.shipping.quality
  /** What a cell can still put on a shipment: released less reversed less on shipments (as the database's cap counts). */
  const free = async (cellId: string): Promise<number> =>
    (
      await admin<{ n: number }>(
        `SELECT ((SELECT coalesce(sum(quantity), 0) FROM "QualityRelease" WHERE "workOrderSizeId" = $1)
               - (SELECT coalesce(sum(quantity), 0) FROM "QualityReleaseReversal" WHERE "workOrderSizeId" = $1)
               - (SELECT coalesce(sum(l.quantity), 0) FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId"
                   WHERE l."workOrderSizeId" = $1 AND s.status <> 'CANCELLED' AND NOT (s.status = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL)))::int AS n`,
        [cellId],
      )
    )[0]!.n
  const reason = 'The customer collects the batch with the rest on Friday; quality releases it before (made-up).'

  it("409 in today's words; a person with shipping.unreleased.override passes it with a reason, audited, and quality is told", async () => {
    const production = qb().production
    const cell = production.cellIds['BLK-52']!
    const [style] = await admin<{ tracking: string }>(`SELECT s."garmentTracking"::text AS tracking FROM "WorkOrder" w JOIN "Style" s ON s.id = w."styleId" WHERE w.id = $1`, [production.workOrderId])
    expect(style!.tracking).toBe('BATCH')
    const left = Math.max(0, await free(cell))
    const body = { salesOrderId: production.salesOrderId, lines: [{ workOrderSizeId: cell, quantity: left + 2 }] }
    const words = new RegExp(`^Only released garments ship: .* so ${left} can still ship; ${left + 2} asked\\.`)
    // Without the right: a stop (check/), in today's words; with it and no reason: the warning (override/).
    const stop = await refused('warehouseB', 'POST', '/shipping/shipments', body, 409)
    expect(stop.message).toMatch(words)
    expect(stop.issues).toEqual(expect.arrayContaining([{ path: 'check/SHIP_UNRELEASED', message: expect.stringMatching(words), words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }]))
    expect((await refused('warehouseB', 'POST', '/shipping/shipments', { ...body, override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } }, 409)).issues).toEqual(
      expect.arrayContaining([{ path: 'check/SHIP_UNRELEASED', message: expect.stringMatching(words), words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }]),
    )
    const warned = await refused('unreleasedB', 'POST', '/shipping/shipments', body, 409)
    expect(warned.issues).toEqual(expect.arrayContaining([{ path: 'override/SHIP_UNRELEASED', message: expect.stringMatching(words), words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }]))

    const { shipment } = await ok('unreleasedB', 'POST', '/shipping/shipments', { ...body, override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } }, 201)
    const line = (shipment.lines as Json[]).find((entry) => entry.workOrderSizeId === cell)!
    expect(line.quantity).toBe(left + 2)
    const [audit] = await admin<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE "recordType" = 'Shipment' AND "recordId" = $1 ORDER BY at LIMIT 1`, [shipment.id])
    expect(audit!.reason).toBe(reason)
    expect(audit!.after.overridden.codes).toContain('SHIP_UNRELEASED')
    const told = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'quality.unreleased_shipped' AND subject = $1`, [shipment.id])
    expect(told.map((row) => row.payload)).toEqual([{ shipmentId: shipment.id, number: shipment.number, partyId: shipment.partyId, cells: [{ workOrderId: production.workOrderId, workOrderSizeId: cell, garments: 2 }] }])

    // Growing the line asks the reason again.
    const lineUrl = `/shipping/shipments/${shipment.id}/lines/${line.id}`
    expect((await refused('unreleasedB', 'PATCH', lineUrl, { quantity: left + 3 }, 409)).issues).toEqual(expect.arrayContaining([{ path: 'override/SHIP_UNRELEASED', message: expect.stringMatching(/^Only released garments ship: /), words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }]))
    const grown = (await ok('unreleasedB', 'PATCH', lineUrl, { quantity: left + 3, override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } })).shipment
    expect((grown.lines as Json[]).find((entry) => entry.id === line.id)!.quantity).toBe(left + 3)
    expect((await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'quality.unreleased_shipped' AND subject = $1 ORDER BY "occurredAt"`, [shipment.id])).at(-1)!.payload.cells).toEqual([{ workOrderId: production.workOrderId, workOrderSizeId: cell, garments: 1 }])
    // Taken off, no reason asked (a write that puts no more of the cell on shipments is never capped).
    await ok('unreleasedB', 'DELETE', lineUrl)
    await ok('unreleasedB', 'POST', `/shipping/shipments/${shipment.id}/cancel`, { reason: 'Made-up: the test is done.' })
  })

  it("packing splits or moves a passed line with the shipment's own reason, never a second one; a shipment without one is refused", async () => {
    const production = qb().production
    const cell = production.cellIds['BLK-52']!
    const left = await free(cell)
    expect(left).toBeGreaterThanOrEqual(1)
    // A shipment of one released garment (no reason needed) …
    const plain = (await ok('warehouseB', 'POST', '/shipping/shipments', { salesOrderId: production.salesOrderId, lines: [{ workOrderSizeId: cell, quantity: 1 }] }, 201)).shipment
    // … then one that takes the cell two past its releases with the reason.
    const passed = (await ok('unreleasedB', 'POST', '/shipping/shipments', { salesOrderId: production.salesOrderId, lines: [{ workOrderSizeId: cell, quantity: left + 1 }], override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } }, 201)).shipment
    const lineOf = (shipment: Json) => (shipment.lines as Json[]).find((entry) => entry.workOrderSizeId === cell)!
    // Set-up only: the plain line grown to 2 in the database with the code and no audit row (a line past its releases on a
    // shipment that carries no reason — a write of before the override kit, say).
    await admin(`WITH pass AS (SELECT "factory_override_allow"(ARRAY['SHIP_UNRELEASED'], 'made-up set-up') AS ok) UPDATE "ShipmentLine" SET quantity = 2, version = version + 1 FROM pass WHERE id = $1`, [lineOf(plain).id])
    expect(await free(cell)).toBe(-3)

    // The packer (no override right) splits the passed line into a carton: the shipment's own reason passes it again.
    const box = (await ok('warehouseB', 'POST', `/shipping/packing/${passed.id}/parcels`, {}, 201)).parcelId
    await ok('warehouseB', 'PUT', `/shipping/packing/${passed.id}/lines/${lineOf(passed).id}/parcel`, { parcelId: box, quantity: 1 })
    const [split] = await admin<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'shipping.placeLine' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [lineOf(passed).id])
    expect(split!.after.overridden).toEqual({ codes: ['SHIP_UNRELEASED'], reason })
    expect(split!.reason).toBe(reason)
    // The rest joins it (a merge grows the carton's line): the same reason.
    await ok('warehouseB', 'PUT', `/shipping/packing/${passed.id}/lines/${lineOf(passed).id}/parcel`, { parcelId: box })

    // The plain shipment's garments are past the cell's releases now, with no reason on it: moved whole into a carton (no more of
    // the cell on shipments) it packs; split, it is refused in words.
    const crate = (await ok('warehouseB', 'POST', `/shipping/packing/${plain.id}/parcels`, {}, 201)).parcelId
    await ok('warehouseB', 'PUT', `/shipping/packing/${plain.id}/lines/${lineOf(plain).id}/parcel`, { parcelId: crate })
    const refusal = await refused('warehouseB', 'PUT', `/shipping/packing/${plain.id}/lines/${lineOf(plain).id}/parcel`, { parcelId: null, quantity: 1 }, 409)
    expect(refusal.message).toMatch(/^Only released garments ship: this line's garments are beyond their releases .* No reason on this shipment passed them/)

    for (const shipment of [passed, plain]) await ok('warehouseB', 'POST', `/shipping/shipments/${shipment.id}/cancel`, { reason: 'Made-up: the test is done.' })
    expect(await free(cell)).toBe(left)
  })

  it('owr-b-68 (D22): the ready list names a batch cell\'s garments before their release only for the right, and only when asked', async () => {
    const production = qb().production
    const cell = production.cellIds['BLK-52']!
    const read = async (session: string, unreleased: boolean): Promise<Json | undefined> =>
      ((await ok(session, 'GET', `/shipping/ready?salesOrderId=${production.salesOrderId}${unreleased ? '&unreleased=1' : ''}`)).orders as Json[]).flatMap((order) => order.cells as Json[]).find((entry) => entry.workOrderSizeId === cell)
    const [facts] = await admin<{ pieces: number; net: number; shipped: number }>(
      `SELECT c.quantity AS pieces,
              ((SELECT coalesce(sum(quantity), 0) FROM "QualityRelease" WHERE "workOrderSizeId" = c.id)
             - (SELECT coalesce(sum(quantity), 0) FROM "QualityReleaseReversal" WHERE "workOrderSizeId" = c.id))::int AS net,
              (SELECT coalesce(sum(l.quantity), 0) FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId"
                WHERE l."workOrderSizeId" = c.id AND s.status <> 'CANCELLED' AND NOT (s.status = 'RETURNED' AND s."carrierReturnReceivedAt" IS NOT NULL))::int AS shipped
         FROM "WorkOrderSize" c WHERE c.id = $1`,
      [cell],
    )
    const expected = Math.max(0, facts!.pieces - Math.max(facts!.net, facts!.shipped))
    expect(expected).toBeGreaterThan(0)
    // the right and asked: the garments before release, beside what is released
    const listed = await read('unreleasedB', true)
    expect(listed).toMatchObject({ beforeRelease: expected, shippable: Math.max(0, facts!.net - facts!.shipped), serialTracked: false })
    // asked without the right: never named (the cell only as far as released garments list it)
    expect((await read('warehouseB', true))?.beforeRelease ?? 0).toBe(0)
    // the right, not asked: as before
    expect((await read('unreleasedB', false))?.beforeRelease ?? 0).toBe(0)
    // a serial-tracked style: never, whatever the right (D12)
    const serial = ((await ok('unreleasedB', 'GET', `/shipping/ready?salesOrderId=${qb().serialSalesOrderId}&unreleased=1`)).orders as Json[]).flatMap((order) => order.cells as Json[]).find((entry) => entry.workOrderSizeId === qb().serialCellId)
    expect(serial?.beforeRelease ?? 0).toBe(0)
  })

  it('a serial-tracked style never: only RELEASED serials ship (D12), whatever the right and the reason', async () => {
    const cell = qb().serialCellId
    const left = Math.max(0, await free(cell))
    const serial = await refused('unreleasedB', 'POST', '/shipping/shipments', { salesOrderId: qb().serialSalesOrderId, lines: [{ workOrderSizeId: cell, quantity: left + 1 }], override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } }, 409)
    expect(serial.issues).toEqual(expect.arrayContaining([{ path: 'check/SHIP_UNRELEASED', message: expect.stringMatching(/^Only released garments ship: /), words: { en: expect.any(String), it: expect.stringContaining('Partono solo i capi rilasciati dalla Qualità') } }]))
  })
})

describe('owr-ov-dundo (BLOCKS D44, D47): undo shipped, undo delivered — with a reason (tenant A)', () => {
  const reason = 'Marked shipped by mistake: the van left without it (made-up).'
  const undoShipped = () => `/shipping/shipments/${S.sb}/undo-shipped`
  const undoDelivered = () => `/shipping/shipments/${S.sb}/undo-delivered`
  const row = async () => (await admin(`SELECT status::text, "shippedAt", "deliveredAt", "freightCharge", "freightBasis"::text AS basis, "podSignedBy", "podAt" FROM "Shipment" WHERE id = $1`, [S.sb]))[0]!

  it('D44: 403 without the right, 409 override/SHIP_UNDO without the reason; then SB is packed again — its move out of finished goods reversed at its cost, the rule\'s freight cleared, audited', async () => {
    expect((await row()).status).toBe('SHIPPED')
    expect((await refused('warehouse', 'POST', undoShipped(), {}, 403)).code).toBe('forbidden')
    expect((await refused('undoer', 'POST', undoShipped(), {}, 409)).issues).toEqual([{ path: 'override/SHIP_UNDO', message: expect.stringMatching(/^Take shipment .+ back to packed: .+ the DDT stays live\.$/), words: { en: expect.any(String), it: expect.stringContaining('torna a «imballata»: i suoi capi tornano tra i prodotti finiti e il costo del venduto si storna. Il DDT resta valido') } }])
    expect((await refused('undoer', 'POST', undoShipped(), { override: { reason: 'no', codes: ['SHIP_UNDO'] } }, 400)).issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'body/override/reason' })]))
    const moved = await fromStockMove(S.sb!)

    const undone = await ok('undoer', 'POST', undoShipped(), { override: { reason, codes: ['SHIP_UNDO'] } })
    expect(undone.shipment.status).toBe('PACKED')
    expect(undone.words).toMatch(/is packed again: 1 stock move\(s\) reversed/)
    expect(await row()).toMatchObject({ status: 'PACKED', shippedAt: null, freightCharge: null, basis: null })
    const [reversal] = await admin(`SELECT id, reason::text, "fromLocationId", "toLocationId", "shipmentLineId", "workOrderId" FROM "StockMove" WHERE "reversalOfId" = $1`, [moved])
    expect(reversal).toMatchObject({ reason: 'SHIPMENT', fromLocationId: null, toLocationId: scheduleA.finishedLocationId, shipmentLineId: S.sbLine, workOrderId: wo1() })
    // The same standard cost: the cost of sales goes back with the garment.
    expect((await valuationOf(reversal!.id))?.unitCost).toBe((await valuationOf(moved))?.unitCost)
    const [audit] = await admin(`SELECT after, reason FROM "AuditLog" WHERE action = 'shipping.shipUndone' AND "recordId" = $1`, [S.sb])
    expect(audit!.reason).toBe(reason)
    expect(audit!.after).toMatchObject({ status: 'PACKED', stockMoveIds: [reversal!.id], freightCleared: true, overridden: { codes: ['SHIP_UNDO'], reason } })
    expect((await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'shipment.status_changed' AND subject = $1 ORDER BY "occurredAt" DESC LIMIT 1`, [S.sb]))[0]!.payload).toMatchObject({ from: 'SHIPPED', to: 'PACKED' })
    // A shipment's move is still never reversed on its own.
    expect((await refused('reverser', 'POST', `/inventory/moves/${moved}/reverse`, { note: 'Mistake' }, 409)).message).toMatch(/^This move was reversed already|^A shipment's move out of finished goods is not reversed/)
  })

  it('D44: SB leaves again with its live DDT (moves of their own); two days later it may still be taken back, and the warning says when it left', async () => {
    const left = await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/ship`, { override: NO_COURIER_LABEL })
    expect(left.shipment.status).toBe('SHIPPED')
    const moves = await admin<{ key: string }>(`SELECT "idempotencyKey" AS key FROM "StockMove" WHERE reason = 'SHIPMENT' AND "shipmentLineId" = $1 AND "reversalOfId" IS NULL ORDER BY "createdAt"`, [S.sbLine])
    expect(moves.map((move) => move.key)).toEqual([`shipping.fromStock:${S.sb}:1`, expect.stringMatching(new RegExp(`^shipping\\.fromStock:${S.sb}:again1:`))])
    await force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" - interval '2 days' WHERE id = $1`, [S.sb])
    try {
      expect((await refused('undoer', 'POST', undoShipped(), {}, 409)).issues).toEqual([{ path: 'override/SHIP_UNDO', message: expect.stringMatching(/ back to packed: it left on \d{4}-\d{2}-\d{2}; its garments come back/), words: { en: expect.any(String), it: expect.stringContaining('i suoi capi tornano tra i prodotti finiti e il costo del venduto si storna. Il DDT resta valido') } }])
    } finally {
      await force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" + interval '2 days' WHERE id = $1`, [S.sb])
    }
  })

  it('owr-b-69: the doors before the press say what the act says — offered only with the right, held with the act\'s own first stop', async () => {
    const doors = (session: string) => ok(session, 'GET', `/shipping/shipments/${S.sb}/undo`)
    expect((await row()).status).toBe('SHIPPED')
    expect(await doors('warehouse')).toEqual({ shipped: { offered: false, held: null }, delivered: { offered: false, held: null } })
    expect(await doors('undoer')).toEqual({ shipped: { offered: true, held: null, leftOn: null, told: false }, delivered: { offered: false, held: null } })
    await force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" - interval '2 days' WHERE id = $1`, [S.sb])
    try {
      expect((await doors('undoer')).shipped).toEqual({ offered: true, held: null, leftOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), told: false })
    } finally {
      await force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" + interval '2 days' WHERE id = $1`, [S.sb])
    }
  })

  it('D44 in the database: SHIPPED back to PACKED only with SHIP_UNDO, never for a shipment made elsewhere', async () => {
    const sql = (codes: string) => `WITH pass AS (SELECT "factory_override_allow"(ARRAY[${codes}]::text[], 'made-up database case') AS ok) UPDATE "Shipment" SET status = 'PACKED', "shippedAt" = NULL, version = version + 1 FROM pass WHERE id = $1`
    await expect(admin(sql(`'POD_REPLACE'`), [S.sb])).rejects.toThrow(/cannot move from SHIPPED to PACKED/)
    await expect(admin(`UPDATE "Shipment" SET status = 'PACKED', "shippedAt" = NULL WHERE id = $1`, [S.sb])).rejects.toThrow(/cannot move from SHIPPED to PACKED/)
  })

  it('D47: delivered by hand with its proof, undone with the reason — back to shipped, the proof cleared, a manual line "undone"', async () => {
    await ok('warehouse', 'POST', `/shipping/shipments/${S.sb}/own-transport/events`, { status: 'DELIVERED', reason: 'Made-up: signed by hand.' }, 201)
    // owr-b-69: the door before the press — offered to who holds shipping.delivery.undo, nothing holds it
    expect((await ok('undoer', 'GET', `/shipping/shipments/${S.sb}/undo`)).delivered).toEqual({ offered: true, held: null })
    expect((await row()).status).toBe('DELIVERED')
    await force(`UPDATE "Shipment" SET "podSignedBy" = 'M. Rossi', "podAt" = "deliveredAt" WHERE id = $1`, [S.sb])
    expect((await refused('warehouse', 'POST', undoDelivered(), {}, 403)).code).toBe('forbidden')
    expect((await refused('undoer', 'POST', undoDelivered(), {}, 409)).issues).toEqual([{ path: 'override/DELIVERY_UNDO', message: expect.stringMatching(/back to shipped: it is no longer delivered, and its proof of delivery is cleared\.$/), words: { en: expect.any(String), it: expect.stringContaining('torna a «spedita»: non è più consegnata e la sua prova di consegna si cancella') } }])
    const undone = await ok('undoer', 'POST', undoDelivered(), { override: { reason: 'Not there yet: the driver pressed the wrong stop (made-up).', codes: ['DELIVERY_UNDO'] } })
    expect(undone.shipment.status).toBe('SHIPPED')
    expect(await row()).toMatchObject({ status: 'SHIPPED', deliveredAt: null, podSignedBy: null, podAt: null })
    const lines = await admin(`SELECT status::text, source::text, description FROM "TrackingEvent" WHERE "shipmentId" = $1 AND description LIKE 'Delivery undone:%'`, [S.sb])
    expect(lines.length).toBeGreaterThanOrEqual(1)
    expect(lines.every((line) => line.status === 'IN_TRANSIT' && line.source === 'MANUAL')).toBe(true)
    const [audit] = await admin(`SELECT before, after FROM "AuditLog" WHERE action = 'shipping.deliveryUndone' AND "recordId" = $1`, [S.sb])
    expect(audit).toMatchObject({ before: { status: 'DELIVERED', pod: { signedBy: true } }, after: { status: 'SHIPPED', overridden: { codes: ['DELIVERY_UNDO'] } } })
    // Not delivered or returned: nothing to undo.
    expect((await refused('undoer', 'POST', undoDelivered(), { override: { reason, codes: ['DELIVERY_UNDO'] } }, 409)).message).toMatch(/is shipped: only a delivery or a return is undone\.$/)
  })

  it('D47 (box labels, fix wave 3): delivered without the DDT it needs, its delivery stays, in words at the door and in the act; one that travels without a DDT goes back', async () => {
    const body = { override: { reason, codes: ['DELIVERY_UNDO'] } }
    await force(`UPDATE "Shipment" SET status = 'DELIVERED', "deliveredAt" = now() WHERE id = $1`, [S.sb])
    await force(`INSERT INTO "DdtCancellation" (id, "tenantId", "siteId", "partyId", "ddtId", reason, "cancelledAt")
      SELECT gen_random_uuid(), d."tenantId", d."siteId", d."partyId", d.id, 'Made-up: printed wrong', now() FROM "Ddt" d WHERE d."shipmentId" = $1`, [S.sb])
    const words = /^Shipment .+ has no valid DDT, and none is issued once the transport is over: its delivery is not undone\.$/
    expect((await ok('undoer', 'GET', `/shipping/shipments/${S.sb}/undo`)).delivered).toEqual({ offered: true, held: expect.stringMatching(words) })
    expect((await refused('undoer', 'POST', undoDelivered(), body, 409)).message).toMatch(words)
    expect((await row()).status).toBe('DELIVERED')
    // An immediate invoice travelled instead: nothing needs a DDT.
    await force(`UPDATE "Shipment" SET "ddtRequired" = false WHERE id = $1`, [S.sb])
    expect((await ok('undoer', 'GET', `/shipping/shipments/${S.sb}/undo`)).delivered).toEqual({ offered: true, held: null })
    expect((await ok('undoer', 'POST', undoDelivered(), body)).shipment.status).toBe('SHIPPED')
  })
})
