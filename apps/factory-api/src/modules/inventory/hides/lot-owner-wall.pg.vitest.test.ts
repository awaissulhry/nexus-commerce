import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Grant, type Permission } from '@nexus/factory-domain/core/permissions'
import { RECORD_VIEW, type AlertRecordType } from '@nexus/factory-domain/quality/rules/alerts'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedSubcontractReceipts } from '../../../../../../packages/factory-db/seed/subcontract-receipts'
import { seed as seedWarehouseDepth } from '../../../../../../packages/factory-db/seed/warehouse-depth'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import type { Log } from '../../../core/queue'
import { systemContext } from '../../../platform/outbox/system'
import { indexNewTenants, LOT_AND_REGISTER_REREAD, rebuildIndex, rereadCompleteKey } from '../../../platform/search/indexing'
import { loadIndexers } from '../../../platform/search/registry'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { historyRowsReached } from '../../../platform/audit/read'
import { fileRecordScope, reachesFileRecord } from '../../../platform/files/record-scope'
import { alertFactsOf } from '../../quality/rules/notices'

/**
 * FR-1g (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything related to
 * any other brand. But we, as the production unit, should be able to see it all."): a lot of a customer's own material
 * (Lot.ownerPartyId) in the leather reads, the area check, a hide's grading and measures, the lab, incoming inspection (the
 * record, the list, the inspector queue and its scan, a plan's records) and the pick lists. T-LOW-P1-LEA is leather customer P1
 * sent us (a copy of the seed's leather lot SEED-LOT-LEA-01, in quarantine), one hide of it on hand in A1-STORE-01, and one OPEN
 * incoming inspection of it, T-LOW-P1-IIN (a copy of the seed's SEED-IIN-0001: the seed's APPROVED plan INC-LEATHER v1).
 * T-LOW-P3-LIN is grey lining customer P3 sent us (a copy of SEED-LOT-LIN-01, released), 10 m on hand: the lining of the
 * seed's work order SEED-WO-0001 (P1's). T-LOW-P1-LIN is grey lining P1 sent us (released, 10 m, received a day before
 * SEED-LOT-LIN-01: the pick list takes it first). T-LOW-P1-WSH is an OPEN incoming inspection of goods back from the workshop for
 * SEED-WO-0001 (the seed's receipt of SEED-SC-0002; the workshop is P2). Three people with the same rights: one limited to customer
 * P2, one limited to P1, one who reaches every customer. On the local stack with the app's real routes (a throwaway PostgreSQL 17
 * from the migrations, the runtime logins: row-level security is real) and the factory-db seeds up to the warehouse in depth, the
 * reasons and the subcontract receipts.
 *
 *   - the P2 person: every door of the lot, its hide or its inspection answers exactly as a made-up id (code and words, never
 *     the request id); the lists, tiles, counts and sums leave it out; nothing of P1's is in any answer;
 *   - the P1 person and the every-customer person: they read it, and the P1 person blocks it;
 *   - the pick lists of P1's work order (the work order's own rule, the database's: a lot of no owner or of its customer): nobody
 *     is offered, proposed or reserved P3's own lining (its pick list, sheet, walk by bin, substitutes); P1's own lining is
 *     offered and proposed, to the office and to a tablet alike; an issue of P3's lining answers as a made-up lot; a reserve of it
 *     by an every-customer person is the database's refusal in words (409), never a 500;
 *   - the files and the whole audit history of the inspection and the hide, the workshop's inspection and its receipt, the alert
 *     bell of a final inspection, a workshop's inspection, a hold and an NCR, and a hold and an NCR of the lot (lists, counts, one):
 *     the P2 person as a made-up id; the P1 and every-customer people as before.
 *
 * FR-1j (fix round 2026-12-21; review d of #3368, B3, F-I2 of #3375):
 *   - a work order takes a customer's own lot only when EVERY cell of it names that customer (the database's
 *     factory_work_order_only_for_party): SEED-WO-0002 (P1's, DRAFT) with its cell made a stock cell (no order line, no customer,
 *     as a SAMPLE of P1's round is) is offered none of P1's own lining; Create pick lists says the database's refusal of one work
 *     order (a 409 in words) beside it and answers the next one, never a 500 for the batch;
 *   - global search: the P2 person finds neither P1's own lot nor its hide by their codes, nor the receipt of goods P1 sent
 *     (CUSTOMER_SUPPLIED, review B5 of #3378: its title is P1's name) by its number (no hit, no count); the P1 and
 *     every-customer people do; the PPE register's entries are found only through a grant of every customer; the entries written
 *     before are read again once at the worker's start (LOT_AND_REGISTER_REREAD).
 *
 * Run with `node scripts/factory/run-pg-tests.mjs modules/inventory/hides/lot-owner-wall` (one file).
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = 'lot-owner-wall-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  owner: idOf('actor'),
  member: idOf('user:member'),
  P1: idOf('party:P1'),
  P2: idOf('party:P2'),
  leatherLot: idOf('inventory:lot:LEA-01'),
  bin: idOf('inventory:location:A1-STORE-01'),
  liningLot: idOf('inventory:lot:LIN-01'),
  site: idOf('site:A1'),
  workOrder: idOf('production:work-order:WO-0001'),
  P3: idOf('party:P3'),
  /** T-LOW-P1-LEA, its hide T-LOW-P1-H1 and its inspection T-LOW-P1-IIN; P3's lining T-LOW-P3-LIN: made in beforeAll. */
  ownedLeather: newId(),
  p1Hide: newId(),
  p1Inspection: newId(),
  p3Lining: newId(),
  /** T-LOW-P1-WSH: goods back from the workshop for SEED-WO-0001 (P1's), an OPEN incoming inspection of the seed's receipt. */
  p1Workshop: newId(),
  /** T-LOW-P1-LIN: P1's own grey lining, released, 10 m on hand, older than SEED-LOT-LIN-01. */
  p1Lining: newId(),
}
const OWNED_CODE = 'T-LOW-P1-LEA'
const HIDE_CODE = 'T-LOW-P1-H1'
const INSPECTION_CODE = 'T-LOW-P1-IIN'
const P3_CODE = 'T-LOW-P3-LIN'
const WORKSHOP_CODE = 'T-LOW-P1-WSH'
const P1_LINING_CODE = 'T-LOW-P1-LIN'

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const RIGHTS: Permission[] = [
  'inventory.stock.view',
  'inventory.hides.manage',
  'quality.lots.view',
  'quality.lots.test',
  'quality.lots.release',
  'quality.lots.reject',
  'quality.lots.documents',
  'quality.incoming.view',
  'quality.incoming.record',
  'quality.plans.view',
  'inventory.issue',
  'inventory.reserve',
  'quality.holds.view',
  'quality.holds.place',
  'quality.ncr.view',
  'quality.ncr.raise',
]
const SESSIONS: Record<string, SessionContext> = {
  // The production unit: every customer.
  every: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(RIGHTS)] },
  // The same rights, limited to customer P1 (whose lot it is) …
  p1: { audience: 'office', tenantId: A.tenant, actorId: A.owner, grants: [grant(RIGHTS, [A.P1])] },
  // … and limited to customer P2.
  p2: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(RIGHTS, [A.P2])] },
  // Reserves for P1 only, and reads the lab over every customer (so the reserve route's whole-warehouse rule as it stands on main
  // lets them by: what is judged is the lot).
  reserveP1: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(['quality.lots.view']), grant(['inventory.reserve', 'inventory.stock.view'], [A.P1])] },
}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let counter = 0
const freshKey = () => `low-${run}-${++counter}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** What a refusal says, without its request id: two refusals that say the same are the same to the person. */
const said = (body: Json) => ({ code: body.error?.code, message: body.error?.message, issues: body.error?.issues ?? null })

/** Every id, code and name of customer P1's the test holds: none may reach the P2 person, in any field. */
let p1: string[] = []
const holdsNothingOfP1 = (body: unknown) => {
  const text = JSON.stringify(body)
  for (const value of p1) expect(text, `P1's ${value} leaked`).not.toContain(value)
}

/**
 * The P2 person asks for P1's record (`url(real)`) and for a made-up one (`url(newId())`) with the same body: both 404, the
 * same code and words, and nothing of P1's.
 */
async function asUnknown(method: Method, url: (id: string) => string, real: string, payload?: unknown) {
  const walled = await call('p2', method, url(real), payload)
  const madeUp = await call('p2', method, url(newId()), payload)
  expect(walled.statusCode, walled.body).toBe(404)
  expect(madeUp.statusCode, madeUp.body).toBe(404)
  expect(said(walled.json())).toEqual(said(madeUp.json()))
  holdsNothingOfP1(walled.json())
}

let leatherItem: string

beforeAll(async () => {
  db = await migratedDatabase('lot_owner_wall')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: ns })
  await seedWarehouseDepth({ db: database, namespace: ns })
  await seedReasons({ db: database, namespace: ns })
  const { receiptId } = await seedSubcontractReceipts({ db: database, namespace: ns })
  // Leather P1 sent us (no receipt line: a customer's lot by the database's rule, Lot_owner_check; it starts in quarantine and
  // needs the Cr VI test as our lot of the same article does), one hide of it on hand (a customer's own lot is never valued).
  // FR-EC-2 (second end check 8c008739b4): with the article's Cr VI test and limit it waits PENDING in quarantine (factory_lot_guard,
  // REACH Annex XVII entry 47), as inventory-walls' P1 lot (#3384); NOT_REQUIRED with a limit was refused before any test ran.
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "requiresCrViTest", "crViLimitMgKg", "crViStatus", "ownerPartyId")
     SELECT $1, "tenantId", "companyId", "siteId", "itemId", "itemColourId", $4, "requiresCrViTest", "crViLimitMgKg",
            CASE WHEN "requiresCrViTest" THEN 'PENDING'::"CrViStatus" ELSE 'NOT_REQUIRED'::"CrViStatus" END, $2 FROM "Lot" WHERE id = $3`,
    [A.ownedLeather, A.P1, A.leatherLot, OWNED_CODE],
  )
  await admin(
    `INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea")
     SELECT $1, "tenantId", "siteId", id, "itemId", $3, 50, 'FT2'::"Uom", 50 FROM "Lot" WHERE id = $2`,
    [A.p1Hide, A.ownedLeather, HIDE_CODE],
  )
  await admin(
    `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
     SELECT $1, "tenantId", "companyId", "siteId", 'OPENING'::"StockMoveReason", "itemId", "itemColourId", id, $3, $4, 50, 'FT2'::"Uom", 50, 'Opening (FR-1g test)', $5, now(), $6 FROM "Lot" WHERE id = $2`,
    [newId(), A.ownedLeather, A.p1Hide, A.bin, `low-${run}-p1-hide`, A.owner],
  )
  // Its OPEN incoming inspection, as the seed's SEED-IIN-0001 of our lot (the seed's APPROVED plan INC-LEATHER v1, its sample),
  // nobody's yet.
  await admin(
    `INSERT INTO "IncomingInspection" (id, "tenantId", "companyId", "siteId", number, "lotId", "itemId", "planVersionId", "aqlProfileId", "codeLetter", "lotSize", uom, "sampleSize", "inspectionLevel", "aqlMajor", "aqlMinor", "acceptMajor", "acceptMinor", "dueAt", "createdById")
     SELECT $1, "tenantId", "companyId", "siteId", $2, $3, "itemId", "planVersionId", "aqlProfileId", "codeLetter", "lotSize", uom, "sampleSize", "inspectionLevel", "aqlMajor", "aqlMinor", "acceptMajor", "acceptMinor", "dueAt", "createdById"
       FROM "IncomingInspection" WHERE "tenantId" = $4 AND number = 'SEED-IIN-0001'`,
    [A.p1Inspection, INSPECTION_CODE, A.ownedLeather, A.tenant],
  )
  // Goods back from the workshop for SEED-WO-0001 (P1's), as a person opens their inspection (the seed's receipt; the seed's approved
  // incoming plan, a fixed sample of 1 of 1 piece), nobody's yet.
  await admin(
    `INSERT INTO "IncomingInspection" (id, "tenantId", "companyId", "siteId", number, "subcontractReceiptId", "workOrderId", "planVersionId", "lotSize", uom, "sampleSize")
     SELECT $1, r."tenantId", o."companyId", r."siteId", $2, r.id, r."workOrderId", i."planVersionId", 1, 'PCS'::"Uom", 1
       FROM "SubcontractReceipt" r JOIN "SubcontractOrder" o ON o.id = r."subcontractOrderId", "IncomingInspection" i
      WHERE r.id = $3 AND i."tenantId" = $4 AND i.number = 'SEED-IIN-0001'`,
    [A.p1Workshop, WORKSHOP_CODE, receiptId, A.tenant],
  )
  // Grey lining customer P3 sent us, released, 10 m on hand beside our SEED-LOT-LIN-01: the lining SEED-WO-0001 (P1's) uses (so
  // usable: only the wall keeps it out of P1's pick list). And grey lining P1 sent us, released, 10 m, received a day before ours:
  // the oldest usable lining, so P1's pick list takes it first.
  const lining = async (lotId: string, party: string, code: string, receivedAt: string) => {
    await admin(
      `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "requiresCrViTest", "crViLimitMgKg", "crViStatus", "ownerPartyId", "qualityStatus", "qualityDecidedAt", "receivedAt")
       SELECT $1, "tenantId", "companyId", "siteId", "itemId", "itemColourId", $4, "requiresCrViTest", "crViLimitMgKg", "crViStatus", $2, 'RELEASED'::"LotQualityStatus", now(), ${receivedAt} FROM "Lot" WHERE id = $3`,
      [lotId, party, A.liningLot, code],
    )
    await admin(
      `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
       SELECT $1, "tenantId", "companyId", "siteId", 'OPENING'::"StockMoveReason", "itemId", "itemColourId", id, $3, 10, 'M'::"Uom", 10, 'Opening (FR-1g test)', $4, now(), $5 FROM "Lot" WHERE id = $2`,
      [newId(), lotId, A.bin, `low-${run}-${code}`, A.owner],
    )
  }
  await lining(A.p3Lining, A.P3, P3_CODE, 'NULL')
  await lining(A.p1Lining, A.P1, P1_LINING_CODE, `"receivedAt" - interval '1 day'`)
  // A tablet of the site (a worker and the device): the floor's rights, no stock view (B1 of the review).
  const [worker] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Worker" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY "displayName", id LIMIT 1`, [A.tenant, A.site])
  const [device] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Device" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1`, [A.tenant, A.site])
  if (!worker || !device) throw new Error('The seeds made no worker or tablet at A1.')
  SESSIONS.floor = { audience: 'floor', tenantId: A.tenant, actorId: worker.id, siteId: A.site, deviceId: device.id, grants: [{ permissions: ['floor.work', 'inventory.issue'], companies: 'all', sites: [A.site], parties: 'all' }] }
  leatherItem = (await admin<{ itemId: string }>(`SELECT "itemId"::text AS "itemId" FROM "Lot" WHERE id = $1`, [A.leatherLot]))[0]!.itemId
  const strings = (rows: Json[]) => rows.flatMap((row) => Object.values(row).filter((value): value is string => typeof value === 'string' && value.length > 0))
  p1 = [A.P1, ...strings(await admin(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [A.P1])), A.ownedLeather, OWNED_CODE, A.p1Hide, HIDE_CODE, A.p1Inspection, INSPECTION_CODE, A.p1Workshop, WORKSHOP_CODE, A.p1Lining, P1_LINING_CODE]
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, logger: false, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('FR-1g: the seed is what the test says', () => {
  it("T-LOW-P1-LEA is P1's own leather, in quarantine, beside our lot of the same article; P1 and P2 are two customers", async () => {
    const [lot] = await admin(`SELECT "ownerPartyId"::text AS owner, "qualityStatus"::text AS status, "itemId"::text AS item, "receiptLineId" FROM "Lot" WHERE id = $1`, [A.ownedLeather])
    expect(lot).toEqual({ owner: A.P1, status: 'QUARANTINE', item: leatherItem, receiptLineId: null })
    expect((await admin(`SELECT "ownerPartyId" FROM "Lot" WHERE id = $1`, [A.leatherLot]))[0]!.ownerPartyId).toBeNull()
    expect(A.P1).not.toBe(A.P2)
    expect(p1.length).toBeGreaterThan(5)
  })

  it("T-LOW-P1-IIN is an OPEN inspection of it on the seed's approved plan; T-LOW-P3-LIN and T-LOW-P1-LIN are P3's and P1's own released lining, P1's the oldest", async () => {
    expect((await admin(`SELECT i.status::text AS status, v.status::text AS plan FROM "IncomingInspection" i JOIN "InspectionPlanVersion" v ON v.id = i."planVersionId" WHERE i.id = $1 AND i."lotId" = $2`, [A.p1Inspection, A.ownedLeather]))[0]).toEqual({ status: 'OPEN', plan: 'APPROVED' })
    const item = (await admin(`SELECT "itemId"::text AS item FROM "Lot" WHERE id = $1`, [A.liningLot]))[0]!.item
    const lot = `SELECT "ownerPartyId"::text AS owner, "itemId"::text AS item, "qualityStatus"::text AS status FROM "Lot" WHERE id = $1`
    expect((await admin(lot, [A.p3Lining]))[0]).toEqual({ owner: A.P3, item, status: 'RELEASED' })
    expect((await admin(lot, [A.p1Lining]))[0]).toEqual({ owner: A.P1, item, status: 'RELEASED' })
    expect((await admin(`SELECT (SELECT "receivedAt" FROM "Lot" WHERE id = $1) < (SELECT "receivedAt" FROM "Lot" WHERE id = $2) AS older`, [A.p1Lining, A.liningLot]))[0]).toEqual({ older: true })
    expect((await admin(`SELECT "partyId"::text AS party FROM "WorkOrder" WHERE id = $1`, [A.workOrder]))[0]).toEqual({ party: A.P1 })
  })

  it("T-LOW-P1-WSH is an OPEN inspection of goods back from the workshop for SEED-WO-0001 (P1's); a final inspection of it exists", async () => {
    expect((await admin(`SELECT status::text AS status, "workOrderId"::text AS "workOrderId", "lotId" FROM "IncomingInspection" WHERE id = $1`, [A.p1Workshop]))[0]).toEqual({ status: 'OPEN', workOrderId: A.workOrder, lotId: null })
    expect((await admin(`SELECT id FROM "Inspection" WHERE "workOrderId" = $1`, [A.workOrder])).length).toBeGreaterThan(0)
  })
})

describe('FR-1g: the leather reads (inventory/hides)', () => {
  it('grade-mix by lot: the P2 person gets no row of the lot; the P1 and every-customer people do', async () => {
    const byLot = '/inventory/leather/grade-mix?groupBy=lot'
    const mixP2 = await ok('p2', 'GET', byLot)
    expect(mixP2.groups.map((group: Json) => group.lot.code)).not.toContain(OWNED_CODE)
    holdsNothingOfP1(mixP2)
    expect((await ok('p1', 'GET', byLot)).groups.map((group: Json) => group.lot.code)).toContain(OWNED_CODE)
    expect((await ok('every', 'GET', byLot)).groups.map((group: Json) => group.lot.code)).toContain(OWNED_CODE)
  })

  it('grade-mix lotId=: the P2 person naming the lot gets what a made-up id gets', async () => {
    const one = (lotId: string) => `/inventory/leather/grade-mix?groupBy=lot&lotId=${lotId}`
    const walled = await ok('p2', 'GET', one(A.ownedLeather))
    expect(walled).toEqual(await ok('p2', 'GET', one(newId())))
    expect(walled.groups).toEqual([])
    holdsNothingOfP1(walled)
    expect((await ok('p1', 'GET', one(A.ownedLeather))).groups.map((group: Json) => group.lot.id)).toEqual([A.ownedLeather])
    expect((await ok('every', 'GET', one(A.ownedLeather))).groups.map((group: Json) => group.lot.id)).toEqual([A.ownedLeather])
  })

  it("grade-mix by article: the P2 person's sums leave P1's hide out (no difference to read it from)", async () => {
    const article = `/inventory/leather/grade-mix?itemId=${leatherItem}`
    const hides = (body: Json) => body.groups.reduce((sum: number, group: Json) => sum + group.hides, 0)
    const total = (body: Json) => body.totals.reduce((sum: number, row: Json) => sum + row.hides, 0)
    const [every, p1Mix, p2Mix] = [await ok('every', 'GET', article), await ok('p1', 'GET', article), await ok('p2', 'GET', article)]
    expect(hides(every) - hides(p2Mix)).toBe(1)
    expect(total(every) - total(p2Mix)).toBe(1)
    expect(hides(p1Mix)).toBe(hides(every))
    holdsNothingOfP1(p2Mix)
  })

  it('area check: the P2 person gets a made-up lot’s 404; the P1 and every-customer people read it', async () => {
    await asUnknown('GET', (id) => `/inventory/lots/${id}/area-check`, A.ownedLeather)
    expect((await ok('p1', 'GET', `/inventory/lots/${A.ownedLeather}/area-check`)).lot.id).toBe(A.ownedLeather)
    expect((await ok('every', 'GET', `/inventory/lots/${A.ownedLeather}/area-check`)).lot.id).toBe(A.ownedLeather)
  })

  it("a hide's grading and measures (read and write): the P2 person gets a made-up hide's 404; the P1 and every-customer people read them", async () => {
    await asUnknown('GET', (id) => `/inventory/hides/${id}/grading`, A.p1Hide)
    await asUnknown('GET', (id) => `/inventory/hides/${id}/measures`, A.p1Hide)
    await asUnknown('POST', (id) => `/inventory/hides/${id}/measures`, A.p1Hide, { measuredArea: '49.5', note: 'FR-1g wall test.' })
    await asUnknown('PATCH', (id) => `/inventory/hides/${id}/grading`, A.p1Hide, { version: 1, thicknessMm: '1.2', reason: 'FR-1g wall test.' })
    for (const session of ['p1', 'every']) {
      expect((await ok(session, 'GET', `/inventory/hides/${A.p1Hide}/grading`)).hide.id).toBe(A.p1Hide)
      await ok(session, 'GET', `/inventory/hides/${A.p1Hide}/measures`)
    }
  })
})

describe('FR-1g: the lab (quality/lab)', () => {
  it("the list and its tiles: the P2 person's leave the lot out; the P1 and every-customer people's hold it", async () => {
    const search = `q=${OWNED_CODE}`
    const listP2 = await ok('p2', 'GET', `/quality/lots?${search}&limit=200`)
    expect(listP2.lots).toEqual([])
    expect(await ok('p2', 'GET', `/quality/lots/counts?${search}`)).toEqual({ onHold: 0, waiting: 0, failed: 0, released: 0 })
    holdsNothingOfP1(await ok('p2', 'GET', '/quality/lots?limit=200'))
    for (const session of ['p1', 'every']) {
      expect((await ok(session, 'GET', `/quality/lots?${search}&limit=200`)).lots.map((lot: Json) => lot.id)).toEqual([A.ownedLeather])
      expect((await ok(session, 'GET', `/quality/lots/counts?${search}`)).onHold).toBe(1)
    }
  })

  it('the record, its release check, results and documents: the P2 person gets a made-up lot’s 404; the P1 and every-customer people read them', async () => {
    for (const door of ['', '/release-check', '/results', '/documents']) {
      await asUnknown('GET', (id) => `/quality/lots/${id}${door}`, A.ownedLeather)
      for (const session of ['p1', 'every']) await ok(session, 'GET', `/quality/lots/${A.ownedLeather}${door}`)
    }
  })

  it('release, reject and block: the P2 person gets a made-up lot’s 404 and the lot does not move; the P1 person reaches the lot and meets its own rule', async () => {
    const [row] = await admin<{ version: number }>(`SELECT version FROM "Lot" WHERE id = $1`, [A.ownedLeather])
    if (!row) throw new Error(`${OWNED_CODE} is missing.`)
    const { version } = row
    await asUnknown('POST', (id) => `/quality/lots/${id}/release`, A.ownedLeather, { version, confirmCode: OWNED_CODE })
    await asUnknown('POST', (id) => `/quality/lots/${id}/reject`, A.ownedLeather, { version, confirmCode: OWNED_CODE, reason: 'FR-1g wall test.' })
    await asUnknown('POST', (id) => `/quality/lots/${id}/block`, A.ownedLeather, { version, reason: 'FR-1g wall test.' })
    expect((await admin(`SELECT "qualityStatus"::text AS status, version FROM "Lot" WHERE id = $1`, [A.ownedLeather]))[0]).toEqual({ status: 'QUARANTINE', version })
    // FR-EC-2: only a RELEASED lot is blocked (quality/lab rules blockProblem, since #884) and this lot waits in quarantine (its Cr VI
    // test is PENDING), so the P1 person's block reaches the lot and is answered by the lot's own rule in its own words, exactly as
    // the every-customer person's is (not the made-up lot's 404); nothing moves, and the lot stays in quarantine for the inspection,
    // the hold and the NCR below.
    const asked = { version, reason: 'FR-1g wall test: held by the customer’s own person.' }
    const [p1Block, everyBlock] = [await call('p1', 'POST', `/quality/lots/${A.ownedLeather}/block`, asked), await call('every', 'POST', `/quality/lots/${A.ownedLeather}/block`, asked)]
    expect(p1Block.statusCode, p1Block.body).toBe(409)
    expect(said(p1Block.json())).toMatchObject({ code: 'invalid_state', message: `Lot ${OWNED_CODE} is in quarantine: it is not usable already; reject it, or release it when its checks pass.` })
    expect(said(p1Block.json())).toEqual(said(everyBlock.json()))
    expect((await admin(`SELECT "qualityStatus"::text AS status, version FROM "Lot" WHERE id = $1`, [A.ownedLeather]))[0]).toEqual({ status: 'QUARANTINE', version })
  })
})

describe('FR-1g: incoming inspection (quality/incoming)', () => {
  it('the scan of the lot and opening an inspection of it: the P2 person gets a made-up lot’s 404; the P1 and every-customer people scan it', async () => {
    await asUnknown('GET', (id) => `/quality/incoming/lots/${id}`, A.ownedLeather)
    // The lot is named in the body here, not the path.
    const opened = await call('p2', 'POST', '/quality/incoming', { lotId: A.ownedLeather })
    const madeUp = await call('p2', 'POST', '/quality/incoming', { lotId: newId() })
    expect(opened.statusCode, opened.body).toBe(404)
    expect(madeUp.statusCode, madeUp.body).toBe(404)
    expect(said(opened.json())).toEqual(said(madeUp.json()))
    holdsNothingOfP1(opened.json())
    expect(await admin(`SELECT id::text AS id FROM "IncomingInspection" WHERE "lotId" = $1`, [A.ownedLeather])).toEqual([{ id: A.p1Inspection }])
    for (const session of ['p1', 'every']) expect((await ok(session, 'GET', `/quality/incoming/lots/${A.ownedLeather}`)).lot.id).toBe(A.ownedLeather)
  })
})

describe('FR-1g: incoming inspections of the lot (quality/incoming, quality/queue, quality/plans)', () => {
  it('the record: the P2 person gets a made-up inspection’s 404; the P1 and every-customer people read it', async () => {
    await asUnknown('GET', (id) => `/quality/incoming/${id}`, A.p1Inspection)
    for (const session of ['p1', 'every']) expect((await ok(session, 'GET', `/quality/incoming/${A.p1Inspection}`)).inspection.id).toBe(A.p1Inspection)
  })

  it("the list: the P2 person's leaves it out (asked by the lot, as a made-up lot); the P1 and every-customer people's hold it", async () => {
    const ids = (body: Json) => body.items.map((row: Json) => row.id)
    const listP2 = await ok('p2', 'GET', '/quality/incoming?limit=200')
    expect(ids(listP2)).not.toContain(A.p1Inspection)
    holdsNothingOfP1(listP2)
    const byLot = (lotId: string) => `/quality/incoming?lotId=${lotId}&limit=200`
    expect(ids(await ok('p2', 'GET', byLot(A.ownedLeather)))).toEqual([])
    expect(await ok('p2', 'GET', byLot(A.ownedLeather))).toEqual(await ok('p2', 'GET', byLot(newId())))
    for (const session of ['p1', 'every']) {
      expect(ids(await ok(session, 'GET', '/quality/incoming?limit=200'))).toContain(A.p1Inspection)
      expect(ids(await ok(session, 'GET', byLot(A.ownedLeather)))).toEqual([A.p1Inspection])
    }
  })

  it("the inspector queue: the P2 person's leaves it out; the P1 and every-customer people's hold it", async () => {
    const queue = '/quality/queue?scope=all&kind=INCOMING&limit=200'
    const keys = (body: Json) => body.rows.map((row: Json) => row.key)
    const queueP2 = await ok('p2', 'GET', queue)
    expect(keys(queueP2)).not.toContain(`IncomingInspection:${A.p1Inspection}`)
    holdsNothingOfP1(queueP2)
    for (const session of ['p1', 'every']) expect(keys(await ok(session, 'GET', queue))).toContain(`IncomingInspection:${A.p1Inspection}`)
  })

  it('the queue scan: for the P2 person the inspection’s number and the lot’s code are unknown codes; the P1 and every-customer people find them', async () => {
    const scan = (session: string, code: string) => ok(session, 'GET', `/quality/queue/scan?code=${code}`)
    // The answer repeats the code typed: compared with the answer to a made-up code of the same shape, the code put aside.
    const asTyped = (body: Json, code: string) => JSON.parse(JSON.stringify(body).split(code).join('<code>'))
    for (const [code, type, id] of [[INSPECTION_CODE, 'INCOMING_INSPECTION', A.p1Inspection], [OWNED_CODE, 'LOT', A.ownedLeather]] as const) {
      const madeUp = code.replace('P1', 'P9')
      const walled = await scan('p2', code)
      expect(walled).toMatchObject({ found: null, outcome: 'NOTHING', open: null, start: null })
      expect(asTyped(walled, code)).toEqual(asTyped(await scan('p2', madeUp), madeUp))
      expect(JSON.stringify(walled).split(code).join('')).not.toContain(id)
      for (const session of ['p1', 'every']) expect((await scan(session, code)).found).toMatchObject({ type, id })
    }
  })

  it("a plan's version: the P2 person's records and counts leave it out; the every-customer person's hold it", async () => {
    const [version] = await admin<{ planId: string; versionId: string }>(
      `SELECT v."planId"::text AS "planId", v.id::text AS "versionId" FROM "IncomingInspection" i JOIN "InspectionPlanVersion" v ON v.id = i."planVersionId" WHERE i.id = $1`,
      [A.p1Inspection],
    )
    if (!version) throw new Error(`${INSPECTION_CODE} has no plan version.`)
    const url = `/quality/plans/${version.planId}/versions/${version.versionId}`
    const [every, p2] = [await ok('every', 'GET', url), await ok('p2', 'GET', url)]
    // T-LOW-P1-WSH (goods back from the workshop for P1's work order) runs on the same version: walled the same way.
    for (const id of [A.p1Inspection, A.p1Workshop]) {
      expect(every.records.map((row: Json) => row.id)).toContain(id)
      expect(p2.records.map((row: Json) => row.id)).not.toContain(id)
    }
    expect(every.version.usedBy.incoming - p2.version.usedBy.incoming).toBe(2)
    expect(JSON.stringify(p2.records)).not.toContain(INSPECTION_CODE)
    expect(JSON.stringify(p2.records)).not.toContain(WORKSHOP_CODE)
  })
})

describe("FR-1j (review d): a work order takes a customer's own lot only when every cell of it names that customer (the database's rule)", () => {
  // SEED-WO-0002: P1's, DRAFT, one cell (BLK 52) of P1's order line. Below, a SAMPLE work order of a pre-production round of P1's
  // (T-LOW-P1-SR: the same style, revision and BLK 52): P1's, its cells name no order line and no customer (FR-EC-2: the database
  // allows that on a SAMPLE work order only, so SEED-WO-0002's own cell cannot become one), and the database holds none of P1's own
  // lots for it.
  let draft = ''
  const onlyFor = async (workOrderId: string, party: string) =>
    (await admin<{ ok: boolean }>(`SELECT "factory_work_order_only_for_party"($1::uuid, $2::uuid, $3::uuid, $4::uuid) AS ok`, [A.tenant, A.site, workOrderId, party]))[0]!.ok
  const offersP1Lining = (list: Json) => list.lines.some((line: Json) => line.usable.candidates.some((candidate: Json) => candidate.lotCode === P1_LINING_CODE))

  beforeAll(async () => {
    const [row] = await admin<{ id: string }>(`SELECT id::text AS id FROM "WorkOrder" WHERE "tenantId" = $1 AND number = 'SEED-WO-0002' AND status = 'DRAFT'`, [A.tenant])
    if (!row) throw new Error('The seeds made no DRAFT SEED-WO-0002.')
    draft = row.id
  })

  it("while its cell names P1, SEED-WO-0002's pick list offers P1's own lining: the database holds it for it", async () => {
    expect(await onlyFor(draft, A.P1)).toBe(true)
    expect(offersP1Lining(await ok('every', 'GET', `/inventory/picking/work-orders/${draft}`))).toBe(true)
  })

  it("a SAMPLE of P1's round whose cells name no customer (the work order still P1's): nobody is offered P1's own lining, as the database refuses it", async () => {
    // P1's round (as the samples seed writes SEED-SR-0003), and its sample work order as createSampleWorkOrder makes one
    // (production/work-orders): the round's customer and pinned revision, cells of neither line nor customer; SEED-WO-0002's planned
    // materials on its cell (the same style, revision and BLK 52), so its pick list asks for the same leather, lining and protector.
    const [round, sample, cell] = [newId(), newId(), newId()]
    const one = async (sql: string, params: unknown[]) => expect(await admin(`${sql} RETURNING id`, params)).toHaveLength(1)
    await one(
      `INSERT INTO "SampleRound" (id, "tenantId", "companyId", number, "styleId", "revisionId", kind, "roundNo", "partyId", cells)
       SELECT $1, w."tenantId", w."companyId", 'T-LOW-P1-SR', w."styleId", w."styleRevisionId", 'PRE_PRODUCTION'::"SampleKind", 1, w."partyId",
              jsonb_agg(jsonb_build_object('colourwayId', c."colourwayId", 'size', c.size, 'quantity', c.quantity))
         FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id WHERE w.id = $2 GROUP BY w.id`,
      [round, draft],
    )
    await one(
      `INSERT INTO "WorkOrder" (id, "tenantId", "companyId", "siteId", number, kind, "styleId", "styleRevisionId", status, priority, "sampleRoundId", "partyId", "createdById")
       SELECT $1, w."tenantId", w."companyId", w."siteId", 'T-LOW-P1-SMP', 'SAMPLE'::"WorkOrderKind", w."styleId", r."revisionId", 'DRAFT'::"WorkOrderStatus", 0, r.id, r."partyId", w."createdById"
         FROM "WorkOrder" w JOIN "SampleRound" r ON r.id = $3 WHERE w.id = $2`,
      [sample, draft, round],
    )
    await one(
      `INSERT INTO "WorkOrderSize" (id, "tenantId", "siteId", "workOrderId", "styleId", "colourwayId", size, quantity, "createdById")
       SELECT $1, "tenantId", "siteId", $2, "styleId", "colourwayId", size, quantity, "createdById" FROM "WorkOrderSize" WHERE "workOrderId" = $3`,
      [cell, sample, draft],
    )
    expect(
      await admin(
        `INSERT INTO "WorkOrderMaterial" (id, "tenantId", "siteId", "workOrderId", "styleRevisionId", "bomLineId", "itemId", "itemColourId", "workOrderSizeId", quantity, uom, "baseQuantity", "createdById")
         SELECT gen_random_uuid(), "tenantId", "siteId", $1, "styleRevisionId", "bomLineId", "itemId", "itemColourId", $2, quantity, uom, "baseQuantity", "createdById"
           FROM "WorkOrderMaterial" WHERE "workOrderId" = $3 RETURNING id`,
        [sample, cell, draft],
      ),
    ).not.toHaveLength(0)
    expect(await admin(`SELECT kind::text AS kind, "partyId"::text AS party FROM "WorkOrder" WHERE id = $1`, [sample])).toEqual([{ kind: 'SAMPLE', party: A.P1 }])
    expect(await admin(`SELECT "partyId", "salesOrderLineId" FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [sample])).toEqual([{ partyId: null, salesOrderLineId: null }])
    expect(await onlyFor(sample, A.P1)).toBe(false)
    // The same lining as SEED-WO-0002's is still asked for, and our own SEED-LOT-LIN-01 offered: only the database's rule keeps P1's out.
    const lots = (list: Json) => list.lines.flatMap((line: Json) => line.usable.candidates.map((candidate: Json) => candidate.lotCode))
    expect(lots(await ok('every', 'GET', `/inventory/picking/work-orders/${draft}`))).toEqual(expect.arrayContaining([P1_LINING_CODE, 'SEED-LOT-LIN-01']))
    expect(lots(await ok('every', 'GET', `/inventory/picking/work-orders/${sample}`))).toEqual(['SEED-LOT-LIN-01'])
    for (const session of ['every', 'p1', 'floor']) {
      const text = JSON.stringify(await ok(session, 'GET', `/inventory/picking/work-orders/${sample}`))
      expect(text, session).not.toContain(P1_LINING_CODE)
      expect(text, session).not.toContain(A.p1Lining)
      expect(text, session).not.toContain(P3_CODE)
    }
  })

  // Before FR-1g's Create pick lists below: SEED-WO-0001's lining is not reserved yet, so its reserve reaches the database.
  it("Create pick lists: the database's refusal of one work order (a 409 in words) is said beside it and the next one is answered; nothing is held for it", async () => {
    const active = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Reservation" WHERE "workOrderId" = $1 AND status = 'ACTIVE'`, [A.workOrder]))[0]!.n
    const before = await active()
    // The database's own refusal (Reservation_customer_owned's words), as a reserve meets it when the work order's cells changed
    // after its pick list was read: made up here for SEED-WO-0001's reservations only, and only for this one request.
    await admin(
      `CREATE FUNCTION fr1j_refuse_reserve() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW."workOrderId" = '${A.workOrder}'::uuid THEN RAISE EXCEPTION 'inventory: lot % is a customer''s own material; it is held only for that customer''s order lines, or for a work order whose every cell makes them (reservation %)', NEW."lotId", NEW."id" USING ERRCODE = 'check_violation'; END IF; RETURN NULL; END $f$`,
    )
    await admin(`CREATE TRIGGER fr1j_refuse_reserve AFTER INSERT ON "Reservation" FOR EACH ROW EXECUTE FUNCTION fr1j_refuse_reserve()`)
    const created = await (async () => {
      try {
        return await call('every', 'POST', '/inventory/picking/pick-lists', { siteId: A.site, workOrderIds: [A.workOrder, draft] })
      } finally {
        await admin(`DROP TRIGGER IF EXISTS fr1j_refuse_reserve ON "Reservation"`)
        await admin(`DROP FUNCTION IF EXISTS fr1j_refuse_reserve()`)
      }
    })()
    expect(created.statusCode, created.body).toBe(201)
    const body = created.json()
    expect(body.results.map((result: Json) => [result.workOrderId, result.outcome, result.refusal?.code ?? null])).toEqual([
      [A.workOrder, 'REFUSED', 'CONFLICT'],
      [draft, 'REFUSED', 'NOT_RELEASED'],
    ])
    expect(body.results[0].refusal.message).toBe("This lot is a customer's own material: it is held only for that customer's order lines, or for a work order made only for them.")
    expect(body.results[0].reserved).toEqual([])
    expect(body.created).toBe(0)
    expect(await active()).toBe(before)
  })
})

describe("FR-1g: the pick lists (inventory/issue) and the reserve: another customer's own lot", () => {
  const p3 = () => [A.P3, A.p3Lining, P3_CODE]
  const holdsNothingOfP3 = (body: unknown) => {
    const text = JSON.stringify(body)
    for (const value of p3()) expect(text, `P3's ${value} leaked`).not.toContain(value)
  }

  it("the sheet and the pick list of P1's work order: nobody is offered P3's lining (the work order's rule); P1's own lining is offered, first", async () => {
    const sheet = `/inventory/picking/pick-lists/sheet?workOrderIds=${A.workOrder}`
    const pickList = `/inventory/picking/work-orders/${A.workOrder}`
    for (const session of ['p1', 'every']) {
      const [sheetOf, listOf] = [await ok(session, 'GET', sheet), await ok(session, 'GET', pickList)]
      holdsNothingOfP3(sheetOf)
      holdsNothingOfP3(listOf)
      expect(JSON.stringify(sheetOf), session).toContain(P1_LINING_CODE)
      const lining = listOf.lines.find((line: Json) => line.usable.candidates.some((candidate: Json) => candidate.lotCode === P1_LINING_CODE))
      expect(lining?.usable.candidates[0].lotCode, session).toBe(P1_LINING_CODE)
    }
  })

  it("the pick list by bin on a tablet (no stock view): P1's own lining is proposed, as in the office; nothing of P3's", async () => {
    const url = `/inventory/pick-lists/work-orders/${A.workOrder}`
    const stopsOf = (walk: Json) => walk.stops.map((stop: Json) => [stop.source, stop.lotCode, stop.hideCode, stop.quantity, stop.location.code])
    const floor = await ok('floor', 'GET', url)
    expect(floor.stops.filter((stop: Json) => stop.source === 'PROPOSED').map((stop: Json) => stop.lotCode)).toContain(P1_LINING_CODE)
    holdsNothingOfP3(floor)
    const office = await ok('every', 'GET', url)
    holdsNothingOfP3(office)
    expect(stopsOf(floor)).toEqual(stopsOf(office))
    expect(floor.workOrders[0].lines.map((line: Json) => [line.key, line.short, line.toPick])).toEqual(office.workOrders[0].lines.map((line: Json) => [line.key, line.short, line.toPick]))
  })

  it("the substitutes of P1's lining line: another lot of it lists P1's own lining, never P3's (office and tablet)", async () => {
    const [line] = await admin<{ id: string }>(
      `SELECT b.id::text AS id FROM "BomLine" b JOIN "WorkOrder" w ON w."styleRevisionId" = b."revisionId" WHERE w.id = $1 AND b."itemId" = (SELECT "itemId" FROM "Lot" WHERE id = $2) ORDER BY b.seq LIMIT 1`,
      [A.workOrder, A.liningLot],
    )
    if (!line) throw new Error('SEED-WO-0001 has no grey lining line.')
    for (const session of ['p1', 'every', 'floor']) {
      const options = await ok(session, 'GET', `/inventory/substitutions/options?workOrderId=${A.workOrder}&bomLineId=${line.id}`)
      holdsNothingOfP3(options)
      const own = options.choices.find((choice: Json) => choice.kind === 'OWN_MATERIAL')
      expect(own.stock.lots.map((row: Json) => row.lot?.code), session).toContain(P1_LINING_CODE)
    }
  })

  // Before Create pick lists below: the work order's lining is not reserved yet, so the reserve reaches the database's own rule.
  it("a reserve of P3's lining for P1's work order by an every-customer person: the database's refusal in words (409), never a 500; nothing held", async () => {
    const refused = await call('every', 'POST', '/inventory/reservations', { siteId: A.site, workOrderId: A.workOrder, lines: [{ lotId: A.p3Lining, quantity: '1' }] })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.json().error).toMatchObject({ code: 'conflict', message: expect.stringContaining("customer's own material") })
    expect(await admin(`SELECT id FROM "Reservation" WHERE "lotId" = $1`, [A.p3Lining])).toEqual([])
  })

  it("Create pick lists by the P1 person reserves P1's own lining and nothing of P3's (with FR-1f, #3363: a person limited to P1 makes P1's pick lists)", async () => {
    const created = await call('p1', 'POST', '/inventory/picking/pick-lists', { siteId: A.site, workOrderIds: [A.workOrder] })
    expect(created.statusCode, created.body).toBe(201)
    const [result] = created.json().results
    expect(result).toMatchObject({ workOrderId: A.workOrder, outcome: 'CREATED' })
    expect(result.reserved.map((row: Json) => row.lotCode)).toContain(P1_LINING_CODE)
    holdsNothingOfP3(created.json())
    expect((await admin(`SELECT "workOrderId"::text AS "workOrderId" FROM "Reservation" WHERE "lotId" = $1 AND status = 'ACTIVE'`, [A.p1Lining])).map((row) => row.workOrderId)).toEqual([A.workOrder])
    expect(await admin(`SELECT id FROM "Reservation" WHERE "lotId" = $1`, [A.p3Lining])).toEqual([])
  })

  it("a reserve naming P3's lining answers exactly as a made-up lot, and holds nothing", async () => {
    const reserve = (lotId: string) => call('reserveP1', 'POST', '/inventory/reservations', { siteId: A.site, workOrderId: A.workOrder, lines: [{ lotId, quantity: '1' }] })
    const walled = await reserve(A.p3Lining)
    const madeUp = await reserve(newId())
    expect(walled.statusCode, walled.body).toBe(madeUp.statusCode)
    expect(walled.statusCode).toBeGreaterThanOrEqual(400)
    expect(said(walled.json())).toEqual(said(madeUp.json()))
    holdsNothingOfP3(walled.json())
    expect(await admin(`SELECT id FROM "Reservation" WHERE "lotId" = $1`, [A.p3Lining])).toEqual([])
  })

  it("an issue of P3's lining to P1's work order answers exactly as a made-up lot, for the P1 and the every-customer people, and moves nothing", async () => {
    const issue = (session: string, lotId: string) => call(session, 'POST', `/inventory/picking/work-orders/${A.workOrder}/issue`, { lotId, quantity: '1' })
    for (const session of ['p1', 'every']) {
      const walled = await issue(session, A.p3Lining)
      const madeUp = await issue(session, newId())
      // Not stock of this work order (the database's own rule, StockMove_customer_owned): never named, never a database refusal.
      expect(walled.statusCode, walled.body).toBe(400)
      expect(madeUp.statusCode, madeUp.body).toBe(400)
      expect(said(walled.json())).toEqual(said(madeUp.json()))
      holdsNothingOfP3(walled.json())
    }
    expect(await admin(`SELECT id FROM "StockMove" WHERE "lotId" = $1 AND reason = 'ISSUE'`, [A.p3Lining])).toEqual([])
  })
})

describe("FR-1g: goods back from a workshop follow their work order's customer (quality/incoming)", () => {
  it('the receipt and its inspection: the P2 person (the workshop’s own party) gets a made-up id’s 404; the P1 and every-customer people read them', async () => {
    const [receipt] = await admin<{ id: string }>(`SELECT "subcontractReceiptId"::text AS id FROM "IncomingInspection" WHERE id = $1`, [A.p1Workshop])
    if (!receipt) throw new Error(`${WORKSHOP_CODE} is missing.`)
    await asUnknown('GET', (id) => `/quality/incoming/receipts/${id}`, receipt.id)
    await asUnknown('GET', (id) => `/quality/incoming/${id}`, A.p1Workshop)
    // Opening one names the receipt in the body.
    const opened = await call('p2', 'POST', '/quality/incoming', { subcontractReceiptId: receipt.id })
    const madeUp = await call('p2', 'POST', '/quality/incoming', { subcontractReceiptId: newId() })
    expect(opened.statusCode, opened.body).toBe(404)
    expect(said(opened.json())).toEqual(said(madeUp.json()))
    holdsNothingOfP1(opened.json())
    for (const session of ['p1', 'every']) {
      expect((await ok(session, 'GET', `/quality/incoming/${A.p1Workshop}`)).inspection).toMatchObject({ id: A.p1Workshop, subject: 'WORKSHOP' })
      await ok(session, 'GET', `/quality/incoming/receipts/${receipt.id}`)
    }
  })

  it("the list and the inspector queue: the P2 person's leave it out; the P1 and every-customer people's hold it", async () => {
    const ids = (body: Json) => body.items.map((row: Json) => row.id)
    const keys = (body: Json) => body.rows.map((row: Json) => row.key)
    const list = '/quality/incoming?limit=200'
    const queue = '/quality/queue?scope=all&kind=INCOMING&limit=200'
    const [listP2, queueP2] = [await ok('p2', 'GET', list), await ok('p2', 'GET', queue)]
    expect(ids(listP2)).not.toContain(A.p1Workshop)
    expect(keys(queueP2)).not.toContain(`IncomingInspection:${A.p1Workshop}`)
    holdsNothingOfP1(listP2)
    holdsNothingOfP1(queueP2)
    for (const session of ['p1', 'every']) {
      expect(ids(await ok(session, 'GET', list))).toContain(A.p1Workshop)
      expect(keys(await ok(session, 'GET', queue))).toContain(`IncomingInspection:${A.p1Workshop}`)
    }
  })

  it('the queue scan of its number: an unknown code for the P2 person; the P1 and every-customer people find it', async () => {
    const scan = (session: string, code: string) => ok(session, 'GET', `/quality/queue/scan?code=${code}`)
    const asTyped = (body: Json, code: string) => JSON.parse(JSON.stringify(body).split(code).join('<code>'))
    const madeUp = WORKSHOP_CODE.replace('P1', 'P9')
    const walled = await scan('p2', WORKSHOP_CODE)
    expect(walled).toMatchObject({ found: null, outcome: 'NOTHING', open: null, start: null })
    expect(asTyped(walled, WORKSHOP_CODE)).toEqual(asTyped(await scan('p2', madeUp), madeUp))
    for (const session of ['p1', 'every']) expect((await scan(session, WORKSHOP_CODE)).found).toMatchObject({ type: 'INCOMING_INSPECTION', id: A.p1Workshop })
  })
})

/** An office person holding `permissions` for these customers ('all': every customer), as the routes' decisions read one. */
const officeActor = (permissions: Permission[], parties: Grant['parties']): Actor => ({ audience: 'office', tenantId: A.tenant, grants: [grant(permissions, parties)] })

describe("FR-1g: files and audit history of the lot's records (platform/files, platform/audit)", () => {
  it('the inspection and the hide of P1’s lot, and the workshop’s inspection: the P2 person reaches neither their files nor their whole history; the P1 and every-customer people do', async () => {
    const records = [['IncomingInspection', A.p1Inspection], ['Hide', A.p1Hide], ['IncomingInspection', A.p1Workshop]] as const
    for (const [recordType, recordId] of records) {
      const found = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.member }, (client) => fileRecordScope(client, A.tenant, { recordType, recordId }))
      const files = (parties: Grant['parties']) => reachesFileRecord(officeActor(['files.read'], parties), 'files.read', found, null)
      const history = (parties: Grant['parties']) => database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.member }, async (client) => (await historyRowsReached(client, officeActor(['audit.read'], parties), recordType, recordId))(null)) // FR-1m: a row of no company
      expect(files([A.P2]), `${recordType} files, P2`).toBe(false)
      expect(files([A.P1]), `${recordType} files, P1`).toBe(true)
      expect(files('all'), `${recordType} files, every customer`).toBe(true)
      expect(await history([A.P2]), `${recordType} history, P2`).toBe(false)
      expect(await history([A.P1]), `${recordType} history, P1`).toBe(true)
      expect(await history('all'), `${recordType} history, every customer`).toBe(true)
    }
  })
})

describe('FR-1g: the alert bell (quality/rules notices)', () => {
  it("a final inspection of P1's work order, an inspection of P1's lot and the workshop's inspection name P1: the P2 person's bell check fails, the P1 and every-customer people's pass", async () => {
    const [final] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Inspection" WHERE "workOrderId" = $1 ORDER BY "createdAt" LIMIT 1`, [A.workOrder])
    if (!final) throw new Error('SEED-WO-0001 has no final inspection.')
    const records: [AlertRecordType, string][] = [['Inspection', final.id], ['IncomingInspection', A.p1Inspection], ['IncomingInspection', A.p1Workshop]]
    for (const [recordType, recordId] of records) {
      const facts = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.member }, (client) => alertFactsOf(client, recordType, recordId))
      expect(facts?.scope.partyId, recordType).toBe(A.P1)
      const rings = (parties: Grant['parties']) => can(officeActor([RECORD_VIEW[recordType]], parties), RECORD_VIEW[recordType], facts!.scope)
      expect(rings([A.P2])).toBe(false)
      expect(rings([A.P1])).toBe(true)
      expect(rings('all')).toBe(true)
    }
  })
})

describe("FR-1g: a hold and an NCR of P1's lot (quality/holds, quality/ncr)", () => {
  let holdId = ''
  let ncrId = ''
  let before: Record<string, { holds: number; ncrs: number }> = {}
  const counts = async (session: string) => ({ holds: (await ok(session, 'GET', '/quality/holds/counts')).counts.open as number, ncrs: (await ok(session, 'GET', '/quality/ncr/counts')).counts.open as number })

  beforeAll(async () => {
    for (const session of ['p1', 'p2', 'every']) before[session] = await counts(session)
    holdId = (await ok('every', 'POST', '/quality/holds', { subjectType: 'Lot', subjectIds: [A.ownedLeather], reasonCode: 'QUALITY_CHECK', reasonNote: 'FR-1g wall test.' }, 201)).hold.id
    // An NCR that names the lot only by its lot (no source, no link).
    ncrId = (await ok('every', 'POST', '/quality/ncr', { siteId: A.site, title: 'FR-1g wall test: grain cracks', severity: 'MINOR', quantityAffected: '1', uom: 'FT2', lotId: A.ownedLeather }, 201)).record.ncr.id
  }, 60_000)

  it('the counts: the P2 person’s stay as they were; the P1 and every-customer people’s count one more of each', async () => {
    expect(await counts('p2')).toEqual(before.p2)
    for (const session of ['p1', 'every']) expect(await counts(session)).toEqual({ holds: before[session]!.holds + 1, ncrs: before[session]!.ncrs + 1 })
  })

  it("the lists: the P2 person's leave them out and never name the lot; the P1 and every-customer people's hold them", async () => {
    const holds = async (session: string) => (await ok(session, 'GET', '/quality/holds?status=ALL')).holds as Json[]
    const ncrs = async (session: string) => (await ok(session, 'GET', '/quality/ncr?open=false')).items as Json[]
    const [holdsP2, ncrsP2] = [await holds('p2'), await ncrs('p2')]
    expect(holdsP2.map((row) => row.id)).not.toContain(holdId)
    expect(ncrsP2.map((row) => row.id)).not.toContain(ncrId)
    expect(JSON.stringify([holdsP2, ncrsP2])).not.toContain(OWNED_CODE)
    for (const session of ['p1', 'every']) {
      expect((await holds(session)).map((row) => row.id)).toContain(holdId)
      expect((await ncrs(session)).map((row) => row.id)).toContain(ncrId)
    }
  })

  it('one hold, its goods, one NCR: the P2 person gets a made-up id’s 404; the P1 and every-customer people read them', async () => {
    await asUnknown('GET', (id) => `/quality/holds/${id}`, holdId)
    await asUnknown('GET', (id) => `/quality/holds/${id}/affected`, holdId)
    await asUnknown('GET', (id) => `/quality/ncr/${id}`, ncrId)
    for (const session of ['p1', 'every']) {
      await ok(session, 'GET', `/quality/holds/${holdId}`)
      await ok(session, 'GET', `/quality/ncr/${ncrId}`)
    }
  })

  it("their alert bell names P1: the P2 person's bell check fails, the P1 and every-customer people's pass", async () => {
    for (const [recordType, recordId] of [['QualityHold', holdId], ['Nonconformance', ncrId]] as [AlertRecordType, string][]) {
      const facts = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.member }, (client) => alertFactsOf(client, recordType, recordId))
      expect(facts?.scope.partyId, recordType).toBe(A.P1)
      const rings = (parties: Grant['parties']) => can(officeActor([RECORD_VIEW[recordType]], parties), RECORD_VIEW[recordType], facts!.scope)
      expect(rings([A.P2])).toBe(false)
      expect(rings([A.P1])).toBe(true)
      expect(rings('all')).toBe(true)
    }
  })
})

describe("FR-1j (B3, F-I2): global search follows the lot's owner; the PPE register is found only through a grant of every customer", () => {
  const QUIET: Log = { info: () => {}, warn: () => {}, error: () => {} }
  const routesRoot = fileURLToPath(new URL('../../..', import.meta.url))
  /** T-FR1J-REG-P1: a register entry of P1's; T-FR1J-REG-00: one of no customer (made in beforeAll, on SEED-WO-0001's style). */
  const register = { p1: newId(), none: newId() }
  const P1_REG = 'T-FR1J-REG-P1'
  const NONE_REG = 'T-FR1J-REG-00'
  /** T-FR1J-GR-P1: an OPEN receipt of goods P1 sent us (CUSTOMER_SUPPLIED: P1 is its supplier), made in beforeAll. */
  const receipt = newId()
  const RECEIPT_CODE = 'T-FR1J-GR-P1'
  const ownLotAndHide = [A.ownedLeather, A.p1Hide, A.p1Lining]
  const find = async (session: string, q: string) => ok(session, 'GET', `/search?q=${encodeURIComponent(q)}&limit=50`)
  const idsOf = (answer: Json): string[] => answer.results.map((row: Json) => row.recordId)
  /** No hit and no count: one page holds every hit, what the answer counts is exactly what it shows, and none of it is these records. */
  const nothingOf = (answer: Json, ids: readonly string[], banned: readonly string[] = [...ownLotAndHide, OWNED_CODE, HIDE_CODE, P1_LINING_CODE]) => {
    for (const id of ids) expect(idsOf(answer)).not.toContain(id)
    expect(answer.nextOffset).toBeNull()
    expect(answer.total).toBe(answer.results.length)
    const shown: Record<string, number> = {}
    for (const row of answer.results as Json[]) shown[row.recordType] = (shown[row.recordType] ?? 0) + 1
    expect(Object.fromEntries((answer.counts as Json[]).map((row) => [row.recordType, row.count]))).toEqual(shown)
    // The query and its words echo what was typed; nothing else of the lot, its hide or P1's lining is in the answer.
    const text = JSON.stringify({ ...answer, query: null, words: null })
    for (const value of banned) expect(text).not.toContain(value)
  }
  const foundByNumber = async (session: string, q: string, id: string) => (await find(session, q)).results.find((row: Json) => row.recordId === id)?.match

  beforeAll(async () => {
    const reader = (parties: Grant['parties']): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(['compliance.register.view'], parties)] })
    SESSIONS.registerEvery = reader('all')
    SESSIONS.registerP1 = reader([A.P1])
    SESSIONS.registerP2 = reader([A.P2])
    const [workOrder] = await admin<{ styleId: string; companyId: string }>(`SELECT "styleId"::text AS "styleId", "companyId"::text AS "companyId" FROM "WorkOrder" WHERE id = $1`, [A.workOrder])
    if (!workOrder) throw new Error('SEED-WO-0001 is missing.')
    for (const [id, reference, party] of [[register.p1, P1_REG, A.P1], [register.none, NONE_REG, null]] as const) {
      await admin(
        `INSERT INTO "PpeRegisterEntry" (id, "tenantId", "companyId", reference, kind, "styleId", "partyId", "reportedAt", description)
         VALUES ($1, $2, $3, $4, 'NON_CONFORMITY', $5, $6, now(), 'Made up: FR-1j search test.')`,
        [id, A.tenant, workOrder.companyId, reference, workOrder.styleId, party],
      )
    }
    await admin(
      `INSERT INTO "GoodsReceipt" (id, "tenantId", "companyId", "siteId", number, "supplierId", kind, "receivedAt")
       VALUES ($1, $2, $3, $4, $5, $6, 'CUSTOMER_SUPPLIED', now())`,
      [receipt, A.tenant, workOrder.companyId, A.site, RECEIPT_CODE, A.P1],
    )
    await rebuildIndex(callerFor(database, systemContext(A.tenant, 'fr1j-search')), await loadIndexers(routesRoot), {
      recordTypes: ['Lot', 'Hide', 'StockCount', 'GoodsReceipt', 'PpeRegisterEntry'],
      key: `fr1j-search-${run}`,
    })
  })

  it("the P2 person finds neither P1's own lot nor its hide by their codes (no hit, no count); the P1 and every-customer people do", async () => {
    for (const [code, id] of [[OWNED_CODE, A.ownedLeather], [HIDE_CODE, A.p1Hide]] as const) {
      nothingOf(await find('p2', code), ownLotAndHide)
      for (const session of ['p1', 'every']) expect(await foundByNumber(session, code, id), `${session} ${code}`).toBe('number')
    }
    // The entries carry P1; our own lot of the same leather carries no customer, as before.
    const entries = await admin(`SELECT "recordId"::text AS id, "partyId"::text AS party, "everyParty" FROM "SearchEntry" WHERE "tenantId" = $1 AND "recordId" = ANY($2::uuid[]) ORDER BY "recordType", "recordId"`, [A.tenant, [A.ownedLeather, A.p1Hide, A.leatherLot]])
    expect(entries).toEqual(expect.arrayContaining([{ id: A.ownedLeather, party: A.P1, everyParty: false }, { id: A.p1Hide, party: A.P1, everyParty: false }, { id: A.leatherLot, party: null, everyParty: false }]))
  })

  it("review B5: the P2 person does not find the receipt of goods P1 sent by its number (no hit, no count, never P1's name); the P1 and every-customer people do", async () => {
    // The receipt's title is its supplier's name: P1's. Nothing of it, nor any of P1's names, reaches the P2 person.
    const p1Names = p1.filter((value) => value !== A.P1).slice(0, 3)
    nothingOf(await find('p2', RECEIPT_CODE), [receipt], [receipt, RECEIPT_CODE, A.P1, ...p1Names])
    for (const session of ['p1', 'every']) expect(await foundByNumber(session, RECEIPT_CODE, receipt), session).toBe('number')
    expect(await admin(`SELECT "partyId"::text AS party, "everyParty" FROM "SearchEntry" WHERE "tenantId" = $1 AND "recordType" = 'GoodsReceipt' AND "recordId" = $2`, [A.tenant, receipt])).toEqual([{ party: A.P1, everyParty: false }])
  })

  it('the PPE register: a person limited to some customers finds no entry (P1’s, or of no customer), no hit and no count; an every-customer person finds both', async () => {
    for (const [reference, id] of [[P1_REG, register.p1], [NONE_REG, register.none]] as const) {
      for (const session of ['registerP1', 'registerP2']) {
        const answer = await find(session, reference)
        expect(answer.results, `${session} ${reference}`).toEqual([])
        expect(answer.counts, `${session} ${reference}`).toEqual([])
        expect(answer.total, `${session} ${reference}`).toBe(0)
      }
      expect(await foundByNumber('registerEvery', reference, id), reference).toBe('number')
    }
  })

  it('the re-read: entries written before FR-1j are read again once at the worker’s start; then nobody limited finds them, and it is done', async () => {
    // As they were written before: P1's lot and hide of no customer, the register's entries open to every grant.
    await admin(`UPDATE "SearchEntry" SET "partyId" = NULL WHERE "tenantId" = $1 AND "recordId" = ANY($2::uuid[])`, [A.tenant, [A.ownedLeather, A.p1Hide, receipt]])
    await admin(`UPDATE "SearchEntry" SET "everyParty" = false WHERE "tenantId" = $1 AND "recordId" = ANY($2::uuid[])`, [A.tenant, [register.p1, register.none]])
    // The leak as it stood.
    expect(idsOf(await find('p2', OWNED_CODE))).toContain(A.ownedLeather)
    expect(idsOf(await find('p2', RECEIPT_CODE))).toContain(receipt)
    expect(idsOf(await find('registerP2', NONE_REG))).toContain(register.none)
    const indexers = await loadIndexers(routesRoot)
    const rows = async () =>
      (await admin<{ key: string }>(`SELECT "idempotencyKey" AS key FROM "AuditLog" WHERE "recordType" = 'Tenant' AND "recordId" = $1 AND action = 'search.rebuild' AND "idempotencyKey" LIKE $2`, [A.tenant, `${LOT_AND_REGISTER_REREAD.key}-%`])).map((row) => row.key)
    expect(await indexNewTenants({ database, indexers, log: QUIET })).toMatchObject({ failed: 0 })
    const done = await rows()
    expect(done).toContain(rereadCompleteKey(LOT_AND_REGISTER_REREAD.key))
    nothingOf(await find('p2', OWNED_CODE), ownLotAndHide)
    nothingOf(await find('p2', HIDE_CODE), ownLotAndHide)
    nothingOf(await find('p2', RECEIPT_CODE), [receipt], [receipt, RECEIPT_CODE])
    for (const [session, reference] of [['registerP2', NONE_REG], ['registerP1', P1_REG], ['registerP1', NONE_REG]] as const) expect((await find(session, reference)).total, `${session} ${reference}`).toBe(0)
    expect(await foundByNumber('p1', OWNED_CODE, A.ownedLeather)).toBe('number')
    expect(await foundByNumber('registerEvery', NONE_REG, register.none)).toBe('number')
    // Done: the next start reads nothing of it again.
    await indexNewTenants({ database, indexers, log: QUIET })
    expect((await rows()).length).toBe(done.length)
  })
})
