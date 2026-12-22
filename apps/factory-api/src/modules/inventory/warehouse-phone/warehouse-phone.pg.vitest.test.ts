import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * The warehouse on a person's own phone, on the local stack: a throwaway PostgreSQL 17 database from the migrations (row-level security, the
 * floor's column grants and the guards are real), the seeds up to production, the app's real routes. SEED-WO-0001 needs its leather, its
 * lining and a made-up zip that is counted without lots. Every name and number is made up.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'warehouse-phone'
const idOf = (key: string) => seedUuid(NS, key)
const A = {
  tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), siteB1: idOf('site:B1'), brand: idOf('party:P1'),
  lining: idOf('product:item:lining'), leather: idOf('product:item:leather'), hide2: idOf('inventory:hide:H2'), bin: idOf('inventory:location:A1-STORE-01'), hold: idOf('inventory:location:A1-QUA'),
  workOrder: idOf('production:work-order:WO-0001'), tablet: idOf('device:A1:cutting'), tabletB: idOf('device:B1:cutting'), operator: idOf('worker:A1:operator'), lead: idOf('worker:A1:lead'),
}
const OTHER = 'warehouse-other'
const ZIP = newId()
const RACK = newId()
const PHONE = newId()
const PHONE_2 = newId()
const PHONE_SESSION = newId()

const FLOOR: Permission[] = ['floor.work', 'inventory.issue', 'inventory.transfer', 'inventory.receive', 'inventory.locations.view', 'inventory.counts.scan', 'shipping.pack', 'production.scan']
const floor = (over: Partial<{ tenant: string; site: string; company: string; device: string; actor: string; permissions: Permission[] }> = {}): SessionContext => ({
  audience: 'floor', tenantId: over.tenant ?? A.tenant, actorId: over.actor ?? A.operator, siteId: over.site ?? A.siteA1, deviceId: over.device ?? PHONE,
  grants: [{ permissions: over.permissions ?? FLOOR, companies: [over.company ?? A.companyA], sites: [over.site ?? A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  phone: floor(),
  second: floor({ device: PHONE_2, actor: A.lead }),
  tablet: floor({ device: A.tablet }),
  sewer: floor({ permissions: ['floor.work', 'production.scan'] }),
  otherSite: floor({ site: A.siteB1, company: A.companyB, device: A.tabletB, actor: idOf('worker:B1:operator') }),
  otherTenant: floor({ tenant: seedUuid(OTHER, 'tenant'), site: seedUuid(OTHER, 'site:A1'), company: seedUuid(OTHER, 'company:A'), device: seedUuid(OTHER, 'device:A1:cutting'), actor: seedUuid(OTHER, 'worker:A1:operator') }),
  office: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['inventory.stock.view', 'inventory.adjust', 'inventory.issue', 'inventory.transfer', 'inventory.locations.view'], companies: 'all', sites: 'all', parties: 'all' }] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = `wp-${run}-${++keys}`) => app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = method === 'POST' ? 201 : 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
const home = (session = 'phone') => ok(session, 'GET', '/inventory/warehouse-phone')
const rowOf = (answer: Json): Json | undefined => (answer.give?.rows as Json[] | undefined)?.find((row) => row.workOrderId === A.workOrder)
const adjust = (locationId: string, quantity: string, over: Json = {}) => ok('office', 'POST', '/inventory/adjustments', { siteId: A.siteA1, itemId: ZIP, locationId, direction: 'IN', quantity, note: 'Made-up stock.', ...over })
const missingZips = (answer: Json) => (rowOf(answer)?.missing as Json[]).find((entry) => entry.itemId === ZIP)
const session = async (): Promise<Json> => (await admin('SELECT "departmentId"::text AS d, "stationId"::text AS s, "atWarehouse" AS w FROM "FloorSession" WHERE id = $1', [PHONE_SESSION]))[0]!

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-16T09:00:00.000Z'), shouldAdvanceTime: true })
  db = await migratedDatabase('warehouse_phone')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const namespace of [NS, OTHER]) {
    await seedCore({ db: database, namespace })
    await seedProduction({ db: database, namespace })
    await seedNumbering({ db: database, namespace })
    await seedReasons({ db: database, namespace })
    await seedAndon({ db: database, namespace })
  }
  await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-ZIP-60', 'name', 'Seed zip black, 60 cm', 'kind', 'TRIM', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1', 'standardCost', '1.2'))).* FROM "Item" i WHERE i.id = $2`, [ZIP, A.lining])
  await admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'A3-2', 'rack A', 'BIN')`, [RACK, A.tenant, A.companyA, A.siteA1])
  const line = newId()
  const client = db.admin
  await client.query('BEGIN')
  await client.query(`SET LOCAL session_replication_role = replica`)
  await client.query(
    `INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(b) || jsonb_build_object('id', $1::text, 'seq', 90, 'itemId', $2::text, 'itemColourId', NULL, 'qty', '3', 'uom', 'PCS', 'wastagePct', '0', 'colourDependent', false, 'sizeDependent', false, 'placement', 'Front'))).* FROM "BomLine" b WHERE b.id = (SELECT "bomLineId" FROM "WorkOrderMaterial" WHERE "workOrderId" = $3 AND "itemId" = $4 LIMIT 1)`,
    [line, ZIP, A.workOrder, A.lining],
  )
  await client.query(
    `INSERT INTO "WorkOrderMaterial" SELECT (jsonb_populate_record(NULL::"WorkOrderMaterial", to_jsonb(m) || jsonb_build_object('id', gen_random_uuid()::text, 'bomLineId', $1::text, 'itemId', $2::text, 'itemColourId', NULL, 'quantity', (3 * s.quantity)::text, 'baseQuantity', (3 * s.quantity)::text, 'uom', 'PCS'))).* FROM "WorkOrderMaterial" m JOIN "WorkOrderSize" s ON s.id = m."workOrderSizeId" WHERE m."workOrderId" = $3 AND m."itemId" = $4`,
    [line, ZIP, A.workOrder, A.lining],
  )
  // Two phones of the site, each its person's own; the first person is signed in on theirs.
  for (const [phone, worker] of [[PHONE, A.operator], [PHONE_2, A.lead]] as const) {
    await client.query(`INSERT INTO "Device" SELECT (jsonb_populate_record(NULL::"Device", to_jsonb(d) || jsonb_build_object('id', $1::text, 'name', $1::text, 'mode', 'PHONE', 'stationId', NULL, 'lineId', NULL, 'currentSessionId', NULL, 'personalWorkerId', $2::text, 'tokenHash', $3::text))).* FROM "Device" d WHERE d.id = $4`, [phone, worker, randomBytes(32).toString('hex'), A.tablet])
  }
  await client.query(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7::timestamptz + interval '1 hour', $7::timestamptz + interval '8 hours')`, [PHONE_SESSION, A.tenant, A.siteA1, PHONE, A.operator, randomBytes(32).toString('hex'), '2026-11-16T09:00:00.000Z'])
  await client.query(`UPDATE "Device" SET "currentSessionId" = $1 WHERE id = $2`, [PHONE_SESSION, PHONE])
  await client.query('COMMIT')
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) })
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
  vi.useRealTimers()
}, 60_000)

describe('"I am at the warehouse"', { timeout: 120_000 }, () => {
  it('clears the department and the station of before, and a department picked ends it', async () => {
    const [department] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND "workCentreKind" = 'CUTTING' AND status = 'ACTIVE' LIMIT 1`, [A.tenant])
    expect(department).toBeDefined()
    if (department) {
      await ok('phone', 'POST', '/floor/session/department', { departmentId: department.id }, 200)
      expect(await session()).toMatchObject({ d: department.id, w: false })
    }
    expect(await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)).toEqual({ atWarehouse: true })
    expect(await session()).toEqual({ d: null, s: null, w: true })
    expect(await ok('phone', 'GET', '/floor/session/warehouse')).toEqual({ atWarehouse: true })
    expect(await ok('second', 'GET', '/floor/session/warehouse')).toEqual({ atWarehouse: false })
    if (department) {
      await ok('phone', 'POST', '/floor/session/department', { departmentId: department.id }, 200)
      expect(await session()).toMatchObject({ d: department.id, w: false })
      await ok('phone', 'POST', '/floor/session/warehouse', {}, 200)
      expect(await session()).toEqual({ d: null, s: null, w: true })
    }
  })

  it('the database never lets the mark stand beside a station', async () => {
    await expect(admin(`UPDATE "FloorSession" SET "stationId" = (SELECT id FROM "Station" WHERE "siteId" = $2 LIMIT 1) WHERE id = $1`, [PHONE_SESSION, A.siteA1])).rejects.toThrow(/FloorSession_one_place/)
  })

  it('REFUSED: a shared tablet, a person who gives, receives and moves nothing, the office', async () => {
    expect((await call('tablet', 'POST', '/floor/session/warehouse', {})).statusCode).toBe(403)
    expect((await call('sewer', 'POST', '/floor/session/warehouse', {})).statusCode).toBe(403)
    expect((await call('office', 'POST', '/floor/session/warehouse', {})).statusCode).toBe(403)
  })
})

describe('what now?', { timeout: 120_000 }, () => {
  it('work that waits for material is there by itself, and what is short is said by name', async () => {
    const answer = await home()
    expect(answer.unread).toEqual([])
    expect(rowOf(answer)).toMatchObject({ number: 'SEED-WO-0001', nothingHere: false })
    expect(missingZips(answer)).toMatchObject({ name: 'Seed zip black, 60 cm', quantity: '21.0000', uom: 'PCS' })
  })

  it('stock on a shelf counts as here; the same on hold does not', async () => {
    await adjust(RACK, '12')
    expect(missingZips(await home())).toMatchObject({ quantity: '9.0000' })
    await adjust(A.hold, '30')
    expect(missingZips(await home())).toMatchObject({ quantity: '9.0000' })
    await adjust(RACK, '9')
    expect(missingZips(await home())).toBeUndefined()
  })

  it('given by one scan, sent twice under one key: once; the row then waits for one thing less', async () => {
    const things = rowOf(await home())!.things as number
    const give = { itemId: ZIP, quantity: '21', fromLocationId: RACK }
    const first = await ok('phone', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, give, 201, 'same-scan')
    const again = await ok('phone', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, give, 201, 'same-scan')
    expect(again.issue.id).toBe(first.issue.id)
    expect(rowOf(await home())!.things).toBe(things - 1)
    // Taken back by who did it, on their own phone, while it is fresh; never by somebody else.
    expect([403, 404, 409]).toContain((await call('second', 'POST', `/inventory/now/acts/${first.issue.id}/back`, {})).statusCode)
    await ok('phone', 'POST', `/inventory/now/acts/${first.issue.id}/back`, {}, 200)
    expect(rowOf(await home())!.things).toBe(things)
  })

  it('two people scan the same hide at the same moment: one gives it, the other reads a refusal', async () => {
    const both = await Promise.all(['phone', 'second'].map((who) => call(who, 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { hideId: A.hide2 })))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([201, 409])
  })

  it('NO PRICE, NO COST, NO CUSTOMER in the answer', async () => {
    const text = JSON.stringify(await home())
    expect(text).not.toMatch(/cost|price|amount|currency|eur/i)
    const [brand] = await admin<{ legalName: string; tradeName: string | null; code: string | null }>(`SELECT "legalName", "tradeName", code FROM "Party" WHERE id = $1`, [A.brand])
    for (const word of [brand!.legalName, brand!.tradeName, A.brand]) if (word) expect(text).not.toContain(word)
  })

  it('another site and another company see nothing of it; the office has its own page', async () => {
    expect(rowOf(await home('otherSite'))).toBeUndefined()
    expect(rowOf(await home('otherTenant'))).toBeUndefined()
    expect((await call('office', 'GET', '/inventory/warehouse-phone')).statusCode).toBe(403)
  })

  it('a part a person may not do is not there', async () => {
    expect(await home('sewer')).toMatchObject({ give: null, comesIn: null, putAway: null, send: null, count: null, calls: [] })
  })
})

describe('a worker waits for material', { timeout: 120_000 }, () => {
  const raise = async (over: Json = {}) => {
    const [row] = await admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND kind = 'MATERIAL' LIMIT 1`, [A.siteA1])
    return ok('tablet', 'POST', '/production/calls/station', { typeId: row!.id, clientEventId: `call-${run}-${++keys}`, workOrderId: A.workOrder, note: 'zip 60', reasonCode: 'MATERIAL_SHORT', ...over }, 201)
  }

  it('is read at the warehouse with the place and the words; when material went there, the row says when', async () => {
    const { call: raised } = await raise()
    const row = (await home()).calls.find((entry: Json) => entry.id === raised.id)
    expect(row).toMatchObject({ words: 'zip 60', reason: 'MATERIAL_SHORT', workOrderId: A.workOrder, givenAt: null, coming: false })
    expect(row.place.length).toBeGreaterThan(0)
    await ok('phone', 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { itemId: ZIP, quantity: '2', fromLocationId: RACK })
    expect((await home()).calls.find((entry: Json) => entry.id === raised.id).givenAt).not.toBeNull()
    // Another site hears nothing of it, and nobody at the warehouse may answer it.
    expect((await home('otherSite')).calls).toEqual([])
    expect((await call('phone', 'POST', `/production/calls/${raised.id}/on-the-way`, {})).statusCode).toBeGreaterThanOrEqual(400)
  })
})
