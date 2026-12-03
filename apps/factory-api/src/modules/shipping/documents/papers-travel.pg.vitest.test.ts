import { randomBytes } from 'node:crypto'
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
import { seed as seedMoney } from '../../../../../../packages/factory-db/seed/money'
import type { ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'

/**
 * owr-ov-d1 (BLOCKS D15; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden … we get different
 * drafts, or everything in single PDF files") — "The papers travel": PPE whose signed DoC and user leaflet are not on file for
 * its frozen revision leaves with a person's reason, under the override kit, on the local stack with the app's real routes (a
 * throwaway PostgreSQL 17 from the migrations; the runtime login: row-level security and the shipping triggers are real; the
 * factory-db seeds of one tenant up to money: the DRAFT SH-0002 of the serial-tracked SEED-JKT-03, whose papers are NOT filed
 * here). Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs shipping/documents/papers-travel`.
 *
 *   without the right   (shipping only) a stop as before, `check/PPE_PAPERS_NOT_ON_FILE`: no number used, nothing moves
 *   with the right      (compliance.gates.override) a warning `override/PPE_PAPERS_NOT_ON_FILE`: without a reason (or one under
 *                       three characters: 400) refused; with it the goods leave and the audit row keeps `after.overridden`
 *   a KEEP neighbour    once the goods left nothing leaves again, a reason or not
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
let seedA: ShippingSeed

const ns = 'papers-travel-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1') }
const YEAR = businessDate(new Date()).slice(0, 4)

const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel']
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office([grant([...SHIPPING, 'files.read'])]),
  // Who may pass a gate (B-W2b-254's right): here, the papers too.
  lead: office([grant([...SHIPPING, 'files.read', 'compliance.gates.override'])]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': `papers-travel-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}

beforeAll(async () => {
  db = await migratedDatabase('papers_travel')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 12 } })
  await seedCore({ db: database, namespace: ns })
  seedA = (await seedMoney({ db: database, namespace: ns })).shipping
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [A.companyA])
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), A.tenant, A.companyA])
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true) ON CONFLICT DO NOTHING`, [newId(), A.tenant, A.companyA, YEAR])
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [A.tenant])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])

  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-papers-travel-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
      logger: false,
    },
  )
}, 180_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

const sh2 = () => seedA.draftShipmentId
const statusOf = async (id: string) => (await admin<{ status: string }>('SELECT status::text AS status FROM "Shipment" WHERE id = $1', [id]))[0]!.status
const ddtNumbers = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "NumberAllocation" WHERE "recordType" = 'Ddt'`))[0]!.n
const PAPERS = 'PPE_PAPERS_NOT_ON_FILE'
const REASON = 'The DoC and leaflet travel in the customer’s own combined PDF (made-up).'

describe('owr-ov-d1 (BLOCKS D15): "The papers travel" — PPE papers not on file are a warning for who may pass a gate', () => {
  it('packs SH-0002 (SEED-JKT-03, its DoC and leaflet not on file) into two parcels with a serial each', async () => {
    const [, second, third] = seedA.quality.serialIds
    const codes = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[second, third]])).map((row) => [row.id, row.serial]))
    const added = (await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/lines`, { lines: [{ workOrderSizeId: seedA.quality.serialCellId, quantity: 1 }] })).shipment
    const p1 = seedA.draftParcelId
    const p2 = (await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/parcels`, {}, 201)).parcelId
    const loose = added.lines.find((line: Json) => line.parcelId === null)
    await ok('warehouse', 'PUT', `/shipping/packing/${sh2()}/lines/${loose.id}/parcel`, { parcelId: p2 })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/serials`, { serial: codes[second!], parcelId: p1 })
    await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/serials`, { serial: codes[third!], parcelId: p2 })
    await ok('warehouse', 'PATCH', `/shipping/packing/${sh2()}/parcels/${p1}`, { grossWeightKg: '1.85' })
    await ok('warehouse', 'PATCH', `/shipping/packing/${sh2()}/parcels/${p2}`, { grossWeightKg: '1.90' })
    expect((await ok('warehouse', 'POST', `/shipping/packing/${sh2()}/pack`, {})).shipment.status).toBe('PACKED')
    const { documents } = await ok('warehouse', 'GET', `/shipping/shipments/${sh2()}/documents`)
    expect(documents.blockers.map((check: Json) => check.code)).toEqual(['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'])
  })

  it('without the right: a stop as before (check/…), no number used; with it, a warning that asks the reason (override/…)', async () => {
    const before = await ddtNumbers()
    const stop = await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/ddt`, { ship: true, override: { reason: REASON, codes: [PAPERS] } }, 409)
    expect(stop).toMatchObject({ code: 'conflict', issues: [{ path: `check/${PAPERS}`, message: expect.stringMatching(/^The EU Declaration of Conformity is not on file for SEED-JKT-03 revision 1/) }] })
    const warned = await refused('lead', 'POST', `/shipping/shipments/${sh2()}/ddt`, { ship: true }, 409)
    expect(warned).toMatchObject({ code: 'conflict', message: stop.message, issues: [{ path: `override/${PAPERS}`, message: stop.message }] })
    // A reason under three characters is no reason (the kit's contract: 400), another code: still refused.
    expect((await refused('lead', 'POST', `/shipping/shipments/${sh2()}/ddt`, { ship: true, override: { reason: 'ok', codes: [PAPERS] } }, 400)).issues[0].path).toBe('body/override/reason')
    expect((await refused('lead', 'POST', `/shipping/shipments/${sh2()}/ddt`, { ship: true, override: { reason: REASON, codes: ['SOMETHING_ELSE'] } }, 409)).issues[0].path).toBe(`override/${PAPERS}`)
    expect(await ddtNumbers()).toBe(before)
    expect(await admin('SELECT id FROM "Ddt" WHERE "shipmentId" = $1', [sh2()])).toEqual([])
    expect(await statusOf(sh2())).toBe('PACKED')
  })

  it('with the reason the goods leave (the DDT issued first, then handed over); the audit row keeps the papers passed and why', async () => {
    await ok('warehouse', 'POST', `/shipping/shipments/${sh2()}/ddt`, {}, 201)
    expect((await refused('warehouse', 'POST', `/shipping/shipments/${sh2()}/ship`, {}, 409)).issues[0].path).toBe(`check/${PAPERS}`)
    expect((await refused('lead', 'POST', `/shipping/shipments/${sh2()}/ship`, {}, 409)).issues[0].path).toBe(`override/${PAPERS}`)
    const shipped = (await ok('lead', 'POST', `/shipping/shipments/${sh2()}/ship`, { override: { reason: `  ${REASON}  `, codes: [PAPERS] } })).shipment
    expect(shipped.status).toBe('SHIPPED')
    const rows = await admin<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND after->>'status' = 'SHIPPED'`, [sh2()])
    expect(rows).toEqual([expect.objectContaining({ reason: REASON, after: expect.objectContaining({ status: 'SHIPPED', overridden: { codes: [PAPERS], reason: REASON } }) })])
    // Every audit row of the act carries it (the serials shipped with it too).
    const serialRows = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'shipping.shipSerial' AND after->>'shipmentId' = $1`, [sh2()])
    expect(serialRows).toHaveLength(2)
    for (const row of serialRows) expect(row.after.overridden).toEqual({ codes: [PAPERS], reason: REASON })
  })

  it('a KEEP neighbour: once the goods left nothing leaves again, a reason or not', async () => {
    const again = await refused('lead', 'POST', `/shipping/shipments/${sh2()}/ship`, { override: { reason: REASON, codes: [PAPERS] } }, 409)
    expect(again.code).toBe('invalid_state')
    expect(await statusOf(sh2())).toBe('SHIPPED')
  })
})
