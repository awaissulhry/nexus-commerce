import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { fixedClock } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedHolds } from '../../../../../../packages/factory-db/seed/holds'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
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
import { useTraceReportClock } from './report'
import { useTraceClock } from './trace'

/**
 * FR-1c (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything related to any
 * other brand. But we, as the production unit, should be able to see it all."): the trace (find, graph, the reports list) for a
 * Read-only person limited to customer P2, on the local stack with the app's real routes (a throwaway PostgreSQL 17 from the
 * migrations, the runtime login: row-level security is real) and the factory-db seeds. Every work order, shipment, sales order
 * and garment of the seed is customer P1's: SEED-WO-0001 is of a BRAND style (P1's own label, SEED-JKT-02), SEED-WO-0003 is
 * made for P1 of a style of OUR OWN collection (its style's brand taken off here). The leather lot SEED-LOT-LEA-01 and its
 * hides are ours (supplier P2). The P2 person never gets a P1 work order, batch, bundle, serial, shipment, DDT, sales order or
 * P1's party, not even a count; one neutral node says the lot went into another customer's work. The every-customer person
 * sees all; the person limited to P1 keeps everything of P1's. A lot P1 sent us (T-WALL-P1-OWN, Lot.ownerPartyId) is P1's too.
 * The dated report: its JSON and its stored file (CSV, read from the local file store) hold the maker's walled view, and the
 * file opens only through GET /inventory/trace/reports/:fileId/download for its maker or an every-customer person — never through
 * the generic files routes, whoever reaches the lot or hide it was made for. (A work order of no customer and a site-only miss:
 * ./wall.vitest.test.ts; the seed has neither.) Run with `node scripts/factory/run-pg-tests.mjs trace-wall` (one file).
 */

type Json = Record<string, any>

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let world: ShippingSeed
let redis: TestRedis
let localRoot: string

const ns = 'trace-wall-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), P1: idOf('party:P1'), P2: idOf('party:P2') }

const VIEW: Permission = 'inventory.stock.view'
const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const READS: Permission[] = [VIEW, 'parties.view', 'files.read', 'inventory.trace.report', 'quality.lots.view']
const SESSIONS: Record<string, SessionContext> = {
  // The production unit / the stores: every customer.
  warehouse: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(READS)] },
  // The Read-only template's stock view (and the report, files), limited to customer P2 (RoleAssignment.partyIds).
  readOnlyP2: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(READS, [A.P2])] },
  // …and limited to customer P1: keeps everything of P1's.
  readOnlyP1: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(READS, [A.P1])] },
}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
async function post(session: string, url: string, payload: Json, status = 201): Promise<Json> {
  const response = await app.inject({ method: 'POST', url, headers: { 'x-test-session': session, 'idempotency-key': `trace-wall-${newId()}` }, payload })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function ok(session: string, url: string): Promise<Json> {
  const response = await call(session, url)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const trace = (session: string, kind: string, id: string, direction = 'BOTH') => ok(session, `/inventory/trace?kind=${kind}&id=${id}&direction=${direction}`)
const find = (session: string, code: string) => ok(session, `/inventory/trace/find?code=${encodeURIComponent(code)}`)
const kinds = (body: Json): string[] => [...new Set<string>(body.nodes.map((node: Json) => node.kind))].sort()

const inventory = () => world.quality.production.inventory
const leatherLot = () => inventory().leatherLotId
const hide1 = () => inventory().hideIds[0]
const brandOrder = () => world.quality.production.workOrderId
const ownCollectionOrder = () => world.quality.serialWorkOrderId
/** T-WALL-P1-OWN: leather P1 sent us for its orders (Lot.ownerPartyId = P1), made in beforeAll. */
const ownedLot = idOf('trace-wall:lot:P1-OWN')

/** Every id, number and name of customer P1's records the seed holds: none may reach the P2 person, in any field. */
let p1: string[] = []

beforeAll(async () => {
  db = await migratedDatabase('inventory_trace_wall')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedCore({ db: database, namespace: ns })
  await seedHolds({ db: database, namespace: ns })
  world = await seedShipping({ db: database, namespace: ns })
  // The tenant's file store (an R2 account in FAKE mode: a local folder), for the dated report's file.
  await seedFiles({ db: database, namespace: ns })
  // A lot of P1's own material, beside ours (no receipt line: a customer's lot by the database's rule, Lot_owner_check). The
  // leather needs Cr VI evidence (REACH Annex XVII entry 47, factory_lot_guard): the lot takes the item's test and limit and,
  // in quarantine, waits for its result (PENDING).
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "requiresCrViTest", "crViLimitMgKg", "crViStatus", "ownerPartyId")
     SELECT $1, "tenantId", "companyId", "siteId", "itemId", "itemColourId", 'T-WALL-P1-OWN', "requiresCrViTest", "crViLimitMgKg",
            CASE WHEN "requiresCrViTest" THEN 'PENDING'::"CrViStatus" ELSE 'NOT_REQUIRED'::"CrViStatus" END, $2
       FROM "Lot" WHERE id = $3`,
    [ownedLot, A.P1, leatherLot()],
  )
  // SEED-WO-0003 is made for P1 out of a style of OUR OWN collection (no brand): its style's brand comes off.
  await admin(`UPDATE "Style" SET "brandPartyId" = NULL, "soldUnderOurName" = false WHERE id = (SELECT "styleId" FROM "WorkOrder" WHERE id = $1)`, [ownCollectionOrder()])
  const orders = await admin<{ id: string; number: string; batch: string | null }>(`SELECT id::text, number, "batchNumber" AS batch FROM "WorkOrder" WHERE "partyId" = $1`, [A.P1])
  const orderIds = orders.map((row) => row.id)
  const shipments = await admin<{ id: string; number: string; order: string }>(`SELECT id::text, number, "salesOrderId"::text AS order FROM "Shipment" WHERE "partyId" = $1`, [A.P1])
  const shipmentIds = shipments.map((row) => row.id)
  const strings = (rows: Json[]) => rows.flatMap((row) => Object.values(row).filter((value): value is string => typeof value === 'string' && value.length > 0))
  p1 = [
    A.P1,
    ...strings(await admin(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [A.P1])),
    ...strings(orders),
    ...strings(await admin(`SELECT id::text, code FROM "Bundle" WHERE "workOrderId"::text = ANY($1)`, [orderIds])),
    ...strings(await admin(`SELECT id::text, serial FROM "GarmentSerial" WHERE "workOrderId"::text = ANY($1)`, [orderIds])),
    ...strings(await admin(`SELECT id::text FROM "WorkOrderSize" WHERE "workOrderId"::text = ANY($1)`, [orderIds])),
    ...strings(shipments),
    ...strings(await admin(`SELECT id::text FROM "ShipmentLine" WHERE "shipmentId"::text = ANY($1)`, [shipmentIds])),
    ...strings(await admin(`SELECT id::text, number FROM "Ddt" WHERE "shipmentId"::text = ANY($1)`, [shipmentIds])),
    ...strings(await admin(`SELECT id::text, number FROM "SalesOrder" WHERE "partyId" = $1`, [A.P1])),
    // P1's brand style (its own label): its id and its code.
    ...strings(await admin(`SELECT id::text, code FROM "Style" WHERE "brandPartyId" = $1`, [A.P1])),
    // The lot P1 sent us.
    ownedLot,
    'T-WALL-P1-OWN',
  ]
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-trace-wall-test-'))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  useTraceClock(fixedClock('2026-12-01T09:00:00.000Z'))
  useTraceReportClock(fixedClock('2026-12-01T09:00:00.000Z'))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      clock: fixedClock('2026-12-01T09:00:00.000Z'),
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
      logger: false,
    },
  )
}, 240_000)

afterAll(async () => {
  useTraceClock(undefined)
  useTraceReportClock(undefined)
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

/** The whole answer holds nothing of customer P1's. */
const holdsNothingOfP1 = (body: Json) => {
  const text = JSON.stringify(body)
  for (const value of p1) expect(text, `P1's ${value} leaked`).not.toContain(value)
}

describe('FR-1c: the seed is what the test says', () => {
  it('P1 has work orders of a brand style and of our own collection, shipments, DDTs and a sales order', async () => {
    const styles = await admin<{ number: string; brand: string | null }>(`SELECT w.number, s."brandPartyId"::text AS brand FROM "WorkOrder" w JOIN "Style" s ON s.id = w."styleId" WHERE w.id = ANY($1::uuid[]) ORDER BY w.number`, [[brandOrder(), ownCollectionOrder()]])
    expect(styles).toEqual([
      { number: 'SEED-WO-0001', brand: A.P1 },
      { number: 'SEED-WO-0003', brand: null },
    ])
    for (const value of ['SEED-WO-0001', 'SEED-WO-0003', 'SEED-BT-0001', 'SEED-SH-0001', 'SEED-SH-0002', '144/2026', world.shipmentId, world.draftShipmentId]) expect(p1).toContain(value)
  })
})

describe('FR-1c: find — a person limited to P2 finds nothing of customer P1', () => {
  it('no work order (by number or batch), bundle, serial, shipment or DDT of P1; our own lot and hide are found', async () => {
    const [serial] = await admin<{ serial: string }>('SELECT serial FROM "GarmentSerial" WHERE id = $1', [world.quality.serialIds[1]])
    const [bundle] = await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1', [brandOrder()])
    for (const code of ['SEED-WO-0001', 'SEED-BT-0001', 'SEED-WO-0003', serial!.serial, bundle!.code, 'SEED-SH-0001', 'SEED-SH-0002', '144/2026', '143/2026']) {
      // The every-customer person finds each one …
      expect((await find('warehouse', code)).matches.length, `warehouse: ${code}`).toBeGreaterThan(0)
      // … the P2 person nothing, in the same words as a code that names nothing.
      const answer = await find('readOnlyP2', code)
      expect(answer, `readOnlyP2: ${code}`).toEqual({ code: expect.any(String), matches: [], problem: null })
    }
    expect((await find('readOnlyP2', 'SEED-LOT-LEA-01')).matches).toEqual([expect.objectContaining({ kind: 'LOT', id: leatherLot() })])
    expect((await find('readOnlyP2', 'SEED-HIDE-0001')).matches).toEqual([expect.objectContaining({ kind: 'HIDE', id: hide1() })])
  })
})

describe('FR-1c: trace — a start of P1 is not found for P2 (brand style and own-collection style)', () => {
  it('a garment serial, a work order, a bundle and a shipment of P1: 404 for P2, the trace for the every-customer person', async () => {
    const [bundle] = await admin<{ id: string }>('SELECT id::text FROM "Bundle" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1', [brandOrder()])
    const starts: [string, string][] = [
      ['SERIAL', world.quality.serialIds[1]!], // own-collection style
      ['WORK_ORDER', ownCollectionOrder()],
      ['WORK_ORDER', brandOrder()], // brand style
      ['BUNDLE', bundle!.id],
      ['SHIPMENT', world.shipmentId],
      ['SHIPMENT', world.draftShipmentId],
    ]
    for (const [kind, id] of starts) {
      const url = `/inventory/trace?kind=${kind}&id=${id}`
      expect((await call('readOnlyP2', url)).statusCode, `${kind} ${id}`).toBe(404)
      // The same refusal as an id that names nothing (its request id aside): it never says the record exists.
      const refusal = async (path: string) => {
        const { requestId: _requestId, ...error } = (await call('readOnlyP2', path)).json().error
        return error
      }
      expect(await refusal(url)).toEqual(await refusal(`/inventory/trace?kind=${kind}&id=${newId()}`))
      const seen = await trace('warehouse', kind, id)
      expect(seen.nodes.some((node: Json) => node.kind === 'OTHER_CUSTOMERS')).toBe(false)
    }
  })

  it('the reports made for a P1 record are not listed for P2 (not found), and are for the every-customer person', async () => {
    expect((await call('readOnlyP2', `/inventory/trace/reports?kind=SERIAL&id=${world.quality.serialIds[1]}`)).statusCode).toBe(404)
    expect((await call('readOnlyP2', `/inventory/trace/reports?kind=SHIPMENT&id=${world.shipmentId}`)).statusCode).toBe(404)
    expect((await ok('warehouse', `/inventory/trace/reports?kind=SHIPMENT&id=${world.shipmentId}`)).reports).toEqual([])
  })
})

describe('FR-1c: trace — our own lot and hide, traced by P2: only what P2 reaches, one neutral node for the rest', () => {
  it('the leather lot both ways: the lot, its hides, receipt and supplier; P1 work and shipments only as "another customer"', async () => {
    const seen = await trace('warehouse', 'LOT', leatherLot())
    // The every-customer person: exactly as before (P1's work order, shipment and customer, no neutral node).
    expect(kinds(seen)).toEqual(expect.arrayContaining(['WORK_ORDER', 'BUNDLE', 'SHIPMENT', 'CUSTOMER']))
    expect(JSON.stringify(seen)).toContain('SEED-WO-0001')
    expect(JSON.stringify(seen)).toContain(A.P1)
    expect(seen.nodes.some((node: Json) => node.kind === 'OTHER_CUSTOMERS')).toBe(false)

    const body = await trace('readOnlyP2', 'LOT', leatherLot())
    expect(body.start).toEqual({ key: `LOT:${leatherLot()}`, kind: 'LOT', id: leatherLot(), code: 'SEED-LOT-LEA-01' })
    expect(kinds(body)).toEqual(['HIDE', 'LOT', 'OTHER_CUSTOMERS', 'RECEIPT', 'SUPPLIER'])
    // One neutral node: no id, no code, no holds; on the side the lot went.
    const others = body.nodes.filter((node: Json) => node.kind === 'OTHER_CUSTOMERS')
    expect(others).toEqual([{ key: 'OTHER_CUSTOMERS', kind: 'OTHER_CUSTOMERS', id: null, code: null, reach: expect.any(String), sides: expect.arrayContaining(['FORWARD']), restricted: [], holds: [] }])
    // Its links carry no quantity; the hide cut and issued for P1's work order links to it.
    const linked = body.edges.filter((edge: Json) => edge.to === 'OTHER_CUSTOMERS' || edge.from === 'OTHER_CUSTOMERS')
    expect(linked.length).toBeGreaterThan(0)
    expect(linked.every((edge: Json) => edge.quantity === null && edge.uom === null)).toBe(true)
    expect(linked.map((edge: Json) => edge.from)).toContain(`HIDE:${hide1()}`)
    // Never in the levels or a count: no work order, size, bundle, garment, shipment or customer counted.
    expect(body.levels.map((level: Json) => level.kind).sort()).toEqual(['HIDE', 'LOT', 'RECEIPT', 'SUPPLIER'])
    expect(body.customersReceived).toEqual({ exact: 0, possible: 0 })
    expect(body.restricted).toEqual([])
    // Our supplier (P2, reached) is named as before.
    expect(body.nodes.find((node: Json) => node.kind === 'SUPPLIER')).toMatchObject({ id: A.P2, party: { id: A.P2 } })
    holdsNothingOfP1(body)
  })

  it('forward and backward alone, and from a hide: the same wall', async () => {
    for (const [kind, id, direction] of [
      ['LOT', leatherLot(), 'FORWARD'],
      ['LOT', leatherLot(), 'BACKWARD'],
      ['HIDE', hide1(), 'BOTH'],
      ['HIDE', hide1(), 'FORWARD'],
    ] as const) {
      const body = await trace('readOnlyP2', kind, id, direction)
      holdsNothingOfP1(body)
      expect(body.nodes.some((node: Json) => ['WORK_ORDER', 'CELL', 'BUNDLE', 'SERIAL', 'SHIPMENT', 'CUSTOMER', 'SUBCONTRACT'].includes(node.kind)), `${kind} ${direction}`).toBe(false)
      if (direction !== 'BACKWARD') expect(body.nodes.filter((node: Json) => node.kind === 'OTHER_CUSTOMERS'), `${kind} ${direction}`).toHaveLength(1)
      else expect(body.nodes.some((node: Json) => node.kind === 'OTHER_CUSTOMERS')).toBe(false)
    }
  })
})

describe('FR-1c: the person limited to P1 keeps everything of P1', () => {
  it('finds and traces P1 work orders, serials and shipments; the lot trace holds every P1 node the every-customer person sees', async () => {
    expect((await find('readOnlyP1', 'SEED-WO-0001')).matches).toEqual([expect.objectContaining({ kind: 'WORK_ORDER', id: brandOrder() })])
    expect((await find('readOnlyP1', '144/2026')).matches).toEqual([expect.objectContaining({ kind: 'SHIPMENT', id: world.shipmentId })])
    for (const [kind, id] of [
      ['WORK_ORDER', brandOrder()],
      ['WORK_ORDER', ownCollectionOrder()],
      ['SERIAL', world.quality.serialIds[1]!],
      ['SHIPMENT', world.shipmentId],
    ] as const) {
      const mine = await trace('readOnlyP1', kind, id)
      const all = await trace('warehouse', kind, id)
      expect(mine.nodes.map((node: Json) => node.key).sort(), `${kind} ${id}`).toEqual(all.nodes.map((node: Json) => node.key).sort())
      expect(mine.levels, `${kind} ${id}`).toEqual(all.levels)
    }
    const p1Keys = [
      ...(await admin<{ id: string }>(`SELECT id::text FROM "WorkOrder" WHERE "partyId" = $1`, [A.P1])).map((row) => `WORK_ORDER:${row.id}`),
      ...(await admin<{ id: string }>(`SELECT id::text FROM "Shipment" WHERE "partyId" = $1`, [A.P1])).map((row) => `SHIPMENT:${row.id}`),
      `CUSTOMER:${A.P1}`,
    ]
    const all = (await trace('warehouse', 'LOT', leatherLot())).nodes.map((node: Json) => node.key).filter((key: string) => p1Keys.includes(key))
    expect(all.length).toBeGreaterThan(0)
    const mine = (await trace('readOnlyP1', 'LOT', leatherLot())).nodes.map((node: Json) => node.key)
    for (const key of all) expect(mine, key).toContain(key)
    expect((await trace('readOnlyP1', 'LOT', leatherLot())).nodes.find((node: Json) => node.key === `CUSTOMER:${A.P1}`)).toMatchObject({ party: { id: A.P1 }, restricted: [] })
  })
})

describe('FR-1c: a lot of a customer own material (Lot.ownerPartyId) is that customer', () => {
  it('T-WALL-P1-OWN: P1 and the every-customer person find, trace and recall it; P2 gets nothing (the same 404 as a wrong id)', async () => {
    for (const session of ['warehouse', 'readOnlyP1']) {
      expect((await find(session, 'T-WALL-P1-OWN')).matches, session).toEqual([expect.objectContaining({ kind: 'LOT', id: ownedLot })])
      expect((await trace(session, 'LOT', ownedLot)).start, session).toMatchObject({ id: ownedLot, code: 'T-WALL-P1-OWN' })
      expect((await ok(session, `/inventory/lots/${ownedLot}/protector-recall`)).lot, session).toMatchObject({ id: ownedLot })
    }
    expect(await find('readOnlyP2', 'T-WALL-P1-OWN')).toEqual({ code: expect.any(String), matches: [], problem: null })
    for (const url of [`/inventory/trace?kind=LOT&id=${ownedLot}`, `/inventory/lots/${ownedLot}/protector-recall`, `/inventory/trace/reports?kind=LOT&id=${ownedLot}`]) {
      const response = await call('readOnlyP2', url)
      expect(response.statusCode, url).toBe(404)
      expect(response.body, url).not.toContain('T-WALL-P1-OWN')
    }
  })
})

describe('FR-1c: the dated report — its JSON, its stored file, and the files routes', () => {
  const body = (kind: string, id: string) => ({ kind, id, direction: 'BOTH', audience: 'CUSTOMER', recipient: 'A customer who asked', reference: null, requestedOn: '2026-12-01', format: 'CSV', language: 'en' })
  const bytesOf = async (fileId: string): Promise<string> => {
    const [row] = await admin<{ key: string; type: string; record: string }>(`SELECT "storageKey" AS key, "recordType" AS type, "recordId"::text AS record FROM "StoredFile" WHERE id = $1`, [fileId])
    expect(row!.type).toBe('TraceReport')
    return readFileSync(join(localRoot, row!.key), 'utf8')
  }

  it("the every-customer person's report (full view) is out of P2's reach: not listed, not opened, by the trace's routes or the files routes", async () => {
    const lotReport = await post('warehouse', '/inventory/trace/report', body('LOT', leatherLot()))
    const hideReport = await post('warehouse', '/inventory/trace/report', body('HIDE', hide1()))
    // Its maker's full view: P1's work order is in it.
    expect(await bytesOf(lotReport.file.id)).toContain('SEED-WO-0001')
    for (const [report, recordType, recordId] of [
      [lotReport, 'Lot', leatherLot()],
      [hideReport, 'Hide', hide1()],
    ] as const) {
      const fileId = report.file.id as string
      // The start record's files (P2 reaches the lot's: P2 is its supplier) never list it, for anyone.
      for (const session of ['readOnlyP2', 'warehouse']) {
        const listed = await ok(session, `/files?recordType=${recordType}&recordId=${recordId}`)
        expect(listed.files.map((file: Json) => file.id), `${session} ${recordType}`).not.toContain(fileId)
        expect((await ok(session, `/files?recordType=TraceReport&recordId=${recordId}`)).files, session).toEqual([])
        // The generic routes do not open it (module-read: GET /inventory/trace/reports/:fileId/download only).
        for (const url of [`/files/${fileId}`, `/files/${fileId}/download`]) expect((await call(session, url)).statusCode, `${session} ${url}`).toBe(404)
      }
      // The trace's own route: its maker and every-customer people only.
      expect((await call('readOnlyP2', `/inventory/trace/reports/${fileId}/download`)).statusCode).toBe(404)
      expect((await call('readOnlyP1', `/inventory/trace/reports/${fileId}/download`)).statusCode).toBe(404)
      expect((await ok('warehouse', `/inventory/trace/reports/${fileId}/download`)).download).toMatchObject({ method: 'GET', url: expect.any(String) })
    }
    // P2's list of the lot's reports: none of another person's.
    expect((await ok('readOnlyP2', `/inventory/trace/reports?kind=LOT&id=${leatherLot()}`)).reports).toEqual([])
    expect((await ok('warehouse', `/inventory/trace/reports?kind=LOT&id=${leatherLot()}`)).reports).toHaveLength(1)
  })

  it("P2's own report holds P2's walled view, in its JSON and in its stored file; P2 and the every-customer person open it", async () => {
    const made = await post('readOnlyP2', '/inventory/trace/report', body('LOT', leatherLot()))
    holdsNothingOfP1(made)
    const text = await bytesOf(made.file.id)
    for (const value of p1) expect(text, `P1's ${value} in the stored file`).not.toContain(value)
    expect(text).toContain("Another customer's records: not shown")
    expect((await ok('readOnlyP2', `/inventory/trace/reports/${made.file.id}/download`)).download).toMatchObject({ url: expect.any(String) })
    expect((await ok('warehouse', `/inventory/trace/reports/${made.file.id}/download`)).download).toMatchObject({ url: expect.any(String) })
    expect((await call('readOnlyP1', `/inventory/trace/reports/${made.file.id}/download`)).statusCode).toBe(404)
    expect((await ok('readOnlyP2', `/inventory/trace/reports?kind=LOT&id=${leatherLot()}`)).reports.map((row: Json) => row.fileId)).toEqual([made.file.id])
    expect((await ok('warehouse', `/inventory/trace/reports?kind=LOT&id=${leatherLot()}`)).reports).toHaveLength(2)
    // A report of P1's records cannot be made by P2 (the same 404 as a wrong id).
    await post('readOnlyP2', '/inventory/trace/report', body('SERIAL', world.quality.serialIds[1]!), 404)
    await post('readOnlyP2', '/inventory/trace/report', body('LOT', ownedLot), 404)
  })
})
