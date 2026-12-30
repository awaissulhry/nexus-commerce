import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, type Grant, type Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedRoles } from '../../../../../packages/factory-db/seed/roles'
import { seed as seedWarehouseDepth, type WarehouseDepthSeed } from '../../../../../packages/factory-db/seed/warehouse-depth'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'

/**
 * FR-1f (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything related to
 * any other brand. But we, as the production unit, should be able to see it all."): the doors FR-1c found open in the warehouse
 * and the lab, for a person limited to customer P2 (RoleAssignment.partyIds) and for a person who reaches every customer, on the
 * local stack with the app's real routes (a throwaway PostgreSQL 17 from the migrations, the runtime logins: row-level security
 * is real) and the factory-db seeds up to the warehouse in depth. Every work order, sales order and garment of the seed is
 * customer P1's (SEED-WO-0001 plans the grey lining and took hide H1 of our leather lot SEED-LOT-LEA-01); the lining, the
 * leather and supplier P2's goods are ours. Each door's WHOLE answer is scanned for P1's ids, numbers and names:
 *
 *   - the reception report (GET, reserve, the note on the purchase order's thread: it names only what every reader of that
 *     thread reaches, whoever sends it; ./reception-report);
 *   - the warehouse tasks (GET list and counts, GET one, a source asked for, cancel, create; ./tasks);
 *   - the lab's trace when a lot is blocked (../quality/lab/decisions.ts);
 *   - the rolls (the list, the scanned tag) and the leather dashboard's hides of a lot of P1's own material (./rolls, ./hides);
 *   - B-PR-10's whole-warehouse check (./ledger/access.ts assertWholeWarehouse): asked with the route's own permission (and the
 *     put-away scan, ./putaway, now asks it as the bin-move scan does), at the place the route knows (review S1: a person who
 *     reaches every customer at site A1 reads A1, and is refused at site B1 where they are limited);
 *   - review S2: what the plan pegged to P1's work is "held for other work" in the report of the person limited to P2;
 *   - review S3: a person limited to P1 makes the pick list of P1's work order (the reserve inside judged by its customer): it
 *     reserves (CREATED), on stock made free for it here;
 *   - review R1: that pick list refused over a hide a closed work order of P2 still holds keeps its code and names no work order
 *     (../reservations/reserve.ts reserveInCommand; the words: factory-domain reservations/rules.ts OTHER_WORK_WORDS);
 *   - review S4: a person limited to the RIGHT customer (P1; for a receipt of supplier P2, P1 and P2) passes every walled door —
 *     the report's reserve, the tasks' counts, change and cancel — and the tasks of other sources (a lot of P1's own, a receipt
 *     of goods P1 sent, a garment of P1's style: P1's; a purchase order: none of a customer; a hold or a receipt that is not
 *     there: every-customer people only); the lab's later FAIL for the right customer: ../quality/lab/lab.pg.vitest.test.ts;
 *   - an adjustment and a scrap (./ledger/moves.ts) need every customer at their site, as a write-off does.
 *
 * Purchase orders to P2 are made up here; every name, number and quantity is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/inventory/inventory-walls` (one file).
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let world: WarehouseDepthSeed

const ns = 'inventory-walls-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  owner: idOf('actor'),
  member: idOf('user:member'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  P1: idOf('party:P1'),
  P2: idOf('party:P2'),
  P3: idOf('party:P3'),
  lining: idOf('product:item:lining'),
  liningGRY: idOf('product:item-colour:lining:GRY'),
  holding: idOf('warehouse:location:A1-HOLD'),
  leatherLot: idOf('inventory:lot:LEA-01'),
  /** T-IW-P1-OWN: lining P1 sent us for its orders (Lot.ownerPartyId = P1), and its roll; our own roll beside it. Made in beforeAll. */
  ownedLot: newId(),
  p1Roll: newId(),
  ourRoll: newId(),
  /** T-IW-P1-LEA: leather P1 sent us (owned, in quarantine), one hide of it on hand in A1-STORE-01. Made in beforeAll. */
  ownedLeather: newId(),
  p1Hide: newId(),
  bin: idOf('inventory:location:A1-STORE-01'),
  /** The protector (tracked by LOT) and its lot SEED-LOT-PRO-01, for the adjustments and scraps. */
  protector: idOf('product:item:protector'),
  protectorLot: idOf('leather:lot:PRO-01'),
  deviceA1: idOf('device:A1:cutting'),
  operatorA1: idOf('worker:A1:operator'),
}

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all', companies: Grant['companies'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies, sites, parties })
const VIEW: Permission = 'inventory.stock.view'
const OFFICE: Permission[] = [VIEW, 'inventory.reserve', 'inventory.tasks.manage', 'inventory.issue', 'threads.read', 'threads.post', 'quality.lots.view', 'quality.lots.reject']
const STORES: Permission[] = [VIEW, 'inventory.receive', 'inventory.adjust', 'inventory.scrap']
const SESSIONS: Record<string, SessionContext> = {
  floor: { audience: 'floor', tenantId: A.tenant, actorId: A.operatorA1, siteId: A.siteA1, deviceId: A.deviceA1, grants: [grant(['floor.work', 'inventory.receive', 'inventory.locations.view'], 'all', [A.companyA], [A.siteA1])] },
  // The production unit / the stores: every customer (the buyer of the seed, who also names the order of goods without a PO).
  every: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant([...OFFICE, 'inventory.transfer', 'inventory.unplanned.decide', 'tasks.manage', 'home.view', 'parties.view'])] },
  // The same rights, limited to customer P2 (a real person of the seed: the owner user).
  limited: { audience: 'office', tenantId: A.tenant, actorId: A.owner, grants: [grant(OFFICE, [A.P2])] },
  // B-PR-10's weak spot: the stock view limited to P2, and one more grant over every customer for something else (the threads).
  mixed: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant([VIEW], [A.P2]), grant(['threads.read'])] },
  // The put-away scan's right, limited to P2.
  limitedMover: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(['inventory.transfer', VIEW], [A.P2])] },
  // Every customer at company A's site A1, limited to P2 everywhere else: a list over every site needs every customer everywhere;
  // at A1 they read the warehouse, at B1 they are refused (review S1).
  halfWhole: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant([VIEW, 'inventory.locations.view'], 'all', [A.companyA], [A.siteA1]), grant([VIEW, 'inventory.locations.view'], [A.P2])] },
  // Review S4: limited to the RIGHT customer — P1, whose records the doors wall; for a receipt of supplier P2, P1 and P2.
  rightP1: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(OFFICE, [A.P1])] },
  rightBoth: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(OFFICE, [A.P1, A.P2])] },
  // The stores' own acts (goods a customer sends, adjustments, scraps): over every customer; limited to P2; every customer at A1
  // and limited to P2 elsewhere.
  stores: { audience: 'office', tenantId: A.tenant, actorId: A.member, grants: [grant(STORES)] },
  limitedStores: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(STORES, [A.P2])] },
  // Who gives material out and takes a customer's goods in, for customer P1 alone.
  giverP1: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant([VIEW, 'inventory.issue', 'inventory.issue.over'], [A.P1])] },
  storesP1: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(STORES, [A.P1])] },
  halfStores: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(STORES, 'all', [A.companyA], [A.siteA1]), grant(STORES, [A.P2])] },
}
/** The person behind a session (every session here is an office or floor one). */
const actorOf = (session: string): string => (SESSIONS[session] as { readonly actorId: string }).actorId

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let counter = 0
const freshKey = () => `iw-${run}-${++counter}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': freshKey() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** What a refusal says, without its request id: two refusals that say the same are the same to the person. */
const said = (body: Json) => ({ code: body.error?.code, message: body.error?.message, issues: body.error?.issues ?? null })

/** Every id, number and name of customer P1's records the seed holds: none may reach the P2 person, in any field. */
let p1: string[] = []
let p1Order: { id: string; number: string }

/** The whole answer holds nothing of customer P1's. */
const holdsNothingOfP1 = (body: unknown) => {
  const text = JSON.stringify(body)
  for (const value of p1) expect(text, `P1's ${value} leaked`).not.toContain(value)
}

let orders = 0
/** A CONFIRMED purchase order of company A for site A1 to supplier P2, made by the owner (the buyer the note goes to). */
async function makeOrder(quantity: string): Promise<{ id: string; number: string; lines: string[] }> {
  const id = newId()
  const number = `T-PO-${run}-${++orders}`
  await admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate", "createdById") VALUES ($1, $2, $3, $4, $5, $6, current_date, $7)`, [id, A.tenant, A.companyA, A.siteA1, number, A.P2, A.owner])
  const lineId = newId()
  await admin(
    `INSERT INTO "PurchaseOrderLine" (id, "tenantId", "purchaseOrderId", "partyId", "siteId", seq, "itemId", "itemColourId", quantity, uom, "baseQuantity", "unitPrice", "netAmount", "needDate")
     VALUES ($1, $2, $3, $4, $5, 10, $6, $7, $8, 'M'::"Uom", $8, '2.100000', 0, current_date + 20)`,
    [lineId, A.tenant, id, A.P2, A.siteA1, A.lining, A.liningGRY, quantity],
  )
  await admin(`UPDATE "PurchaseOrder" SET status = 'SENT', "sentAt" = now(), "sentById" = $2, version = 2 WHERE id = $1`, [id, A.owner])
  await admin(`UPDATE "PurchaseOrder" SET status = 'CONFIRMED', "confirmedAt" = now(), "confirmedVia" = 'OFFICE', version = 3 WHERE id = $1`, [id])
  return { id, number, lines: [lineId] }
}

beforeAll(async () => {
  db = await migratedDatabase('inventory_walls')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: ns })
  world = await seedWarehouseDepth({ db: database, namespace: ns })
  await seedRoles({ db: database, namespace: ns })
  // A lot of P1's own material beside ours (no receipt line: a customer's lot by the database's rule, Lot_owner_check), one roll
  // of each (no place: listed with state=all).
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "ownerPartyId")
     SELECT $1, "tenantId", "companyId", "siteId", "itemId", "itemColourId", 'T-IW-P1-OWN', $2 FROM "Lot" WHERE id = $3`,
    [A.ownedLot, A.P1, world.lotId],
  )
  for (const [rollId, lotId, code] of [[A.p1Roll, A.ownedLot, 'RL-IW-P1-1'], [A.ourRoll, world.lotId, 'RL-IW-OWN-1']] as const) {
    await admin(
      `INSERT INTO "FabricRoll" (id, "tenantId", "companyId", "siteId", "itemId", "lotId", code, length, uom, "lengthLeft")
       SELECT $1, "tenantId", "companyId", "siteId", "itemId", id, $3, 40, 'M'::"Uom", 40 FROM "Lot" WHERE id = $2`,
      [rollId, lotId, code],
    )
  }
  // …and leather P1 sent us, one hide of it on hand (a customer's own lot is never valued: no valuation row). It needs Cr VI
  // evidence like our leather (REACH Annex XVII entry 47, factory_lot_guard): in quarantine its result is still PENDING.
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "requiresCrViTest", "crViLimitMgKg", "crViStatus", "ownerPartyId")
     SELECT $1, "tenantId", "companyId", "siteId", "itemId", "itemColourId", 'T-IW-P1-LEA', "requiresCrViTest", "crViLimitMgKg",
            CASE WHEN "requiresCrViTest" THEN 'PENDING'::"CrViStatus" ELSE 'NOT_REQUIRED'::"CrViStatus" END, $2
       FROM "Lot" WHERE id = $3`,
    [A.ownedLeather, A.P1, A.leatherLot],
  )
  await admin(
    `INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea")
     SELECT $1, "tenantId", "siteId", id, "itemId", 'T-IW-P1-H1', 50, 'FT2'::"Uom", 50 FROM "Lot" WHERE id = $2`,
    [A.p1Hide, A.ownedLeather],
  )
  await admin(
    `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
     SELECT $1, "tenantId", "companyId", "siteId", 'OPENING'::"StockMoveReason", "itemId", "itemColourId", id, $3, $4, 50, 'FT2'::"Uom", 50, 'Opening (FR-1f test)', $5, now(), $6 FROM "Lot" WHERE id = $2`,
    [newId(), A.ownedLeather, A.p1Hide, A.bin, `iw-${run}-p1-hide`, A.owner],
  )
  const strings = (rows: Json[]) => rows.flatMap((row) => Object.values(row).filter((value): value is string => typeof value === 'string' && value.length > 0))
  const workOrders = await admin<{ id: string; number: string; batch: string | null }>(`SELECT id::text, number, "batchNumber" AS batch FROM "WorkOrder" WHERE "partyId" = $1`, [A.P1])
  p1Order = workOrders.find((row) => row.number === 'SEED-WO-0001')!
  p1 = [
    A.P1,
    ...strings(await admin(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [A.P1])),
    ...strings(workOrders),
    ...strings(await admin(`SELECT id::text, number FROM "SalesOrder" WHERE "partyId" = $1`, [A.P1])),
    ...strings(await admin(`SELECT id::text FROM "SalesOrderLine" WHERE "partyId" = $1`, [A.P1])),
    ...strings(await admin(`SELECT code FROM "Style" WHERE "brandPartyId" = $1`, [A.P1])),
    A.ownedLot,
    'T-IW-P1-OWN',
    A.p1Roll,
    'RL-IW-P1-1',
    A.ownedLeather,
    'T-IW-P1-LEA',
    A.p1Hide,
    'T-IW-P1-H1',
  ]
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, logger: false, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('FR-1f: the seed is what the test says', () => {
  it('P1 has SEED-WO-0001 (it plans the grey lining and took a hide of our leather lot); the lining and the leather are ours', async () => {
    expect(p1Order).toBeDefined()
    expect(p1).toEqual(expect.arrayContaining([A.P1, 'SEED-WO-0001', p1Order.id]))
    const [lot] = await admin<{ status: string; owner: string | null }>(`SELECT "qualityStatus"::text AS status, "ownerPartyId"::text AS owner FROM "Lot" WHERE id = $1`, [A.leatherLot])
    expect(lot).toEqual({ status: 'RELEASED', owner: null })
    const issued = await admin(`SELECT 1 FROM "StockMove" WHERE "lotId" = $1 AND reason = 'ISSUE' AND "workOrderId" = $2`, [A.leatherLot, p1Order.id])
    expect(issued.length).toBeGreaterThan(0)
  })
})

// ---- 1. the reception report ------------------------------------------------------------------------------------------------------

describe('FR-1f: the reception report — a person limited to P2 gets no demand of P1, reserves none, sends no word of P1', () => {
  let receiptId: string
  let lineId: string
  let p1Key: string
  let free: string

  beforeAll(async () => {
    const goods = await ok('floor', 'POST', '/inventory/receiving/unplanned', { supplierId: A.P2, holdingLocationId: A.holding, supplierDdtNumber: `DDT-IW-${run}`, supplierDdtDate: '2026-11-10', lines: [{ itemId: A.lining, itemColourId: A.liningGRY, quantity: '5' }] }, 201)
    receiptId = goods.receipt.id
    const order = await makeOrder('20')
    const detail = await ok('every', 'GET', `/inventory/unplanned/${receiptId}`)
    await ok('every', 'POST', `/inventory/unplanned/${receiptId}/order`, { version: detail.receipt.version, purchaseOrderId: order.id, lines: [{ receiptLineId: detail.lines[0].id, purchaseOrderLineId: order.lines[0] }] })
  }, 120_000)

  it('the every-customer person reads it as before: SEED-WO-0001 needs the lining, proposed', async () => {
    const report = await ok('every', 'GET', `/inventory/receipts/${receiptId}/reception-report`)
    const line = report.lines[0]
    lineId = line.receiptLineId
    free = line.lots[0].free
    const serve = (line.serves as Json[]).find((entry) => entry.kind === 'WORK_ORDER' && entry.workOrder?.id === p1Order.id)
    expect(serve).toMatchObject({ workOrder: { number: 'SEED-WO-0001' } })
    p1Key = serve!.key
    expect(report.can).toEqual({ reserve: true, send: true })
  })

  it('the person limited to P2 gets the receipt and its lots, no demand of P1: not one P1 id, number or name in the whole answer', async () => {
    const report = await ok('limited', 'GET', `/inventory/receipts/${receiptId}/reception-report`)
    expect(report.lines).toHaveLength(1)
    expect(report.lines[0]).toMatchObject({ receiptLineId: lineId, received: '5.0000', serves: [], heldForOtherWork: null })
    // What the lots have free stays the stock's figure (P1's work order needs the lining; the plan pegged it nothing here).
    expect(report.lines[0].lots[0].free).toBe(free)
    holdsNothingOfP1(report)
  })

  it('a person limited to the right customers (P1, and P2 the supplier) reads P1\'s work order in it as the every-customer person does', async () => {
    const report = await ok('rightBoth', 'GET', `/inventory/receipts/${receiptId}/reception-report`)
    expect((report.lines[0].serves as Json[]).map((serve) => serve.key)).toContain(p1Key)
    expect(report.lines[0]).toMatchObject({ lots: [expect.objectContaining({ free })], heldForOtherWork: null })
  })

  it("a reserve for P1's work order is the wall stop: refused as a made-up demand, nothing reserved", async () => {
    const walled = await call('limited', 'POST', `/inventory/receipts/${receiptId}/reception-report/reserve`, { demands: [{ receiptLineId: lineId, key: p1Key }] })
    const madeUp = await call('limited', 'POST', `/inventory/receipts/${receiptId}/reception-report/reserve`, { demands: [{ receiptLineId: lineId, key: `WORK_ORDER:${newId()}` }] })
    expect(walled.statusCode, walled.body).toBe(400)
    expect(madeUp.statusCode, madeUp.body).toBe(400)
    expect(said(walled.json())).toEqual(said(madeUp.json()))
    expect(said(walled.json()).issues?.map(({ words: _words, ...issue }: { words?: unknown }) => issue)).toEqual([{ path: 'body/demands/0', message: 'Not a work order or order these goods serve.' }])
    holdsNothingOfP1(walled.json())
    expect(await admin(`SELECT id FROM "Reservation" WHERE "workOrderId" = $1 AND "lotId" IN (SELECT l.id FROM "Lot" l JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE r."receiptId" = $2)`, [p1Order.id, receiptId])).toEqual([])
  })

  it("the note on the purchase order's thread (supplier P2's: people limited to P2 read it) names no record of P1, whoever sends it", async () => {
    // The thread's readers reach the supplier, not necessarily P1: P1's work order is one neutral phrase, with no figure to stock.
    const others = /other work orders or orders \(not named here|altri ordini di lavoro o ordini \(non nominati qui/
    const limited = await ok('limited', 'POST', `/inventory/receipts/${receiptId}/reception-report/send`, {})
    holdsNothingOfP1(limited)
    const [mine] = await admin<{ bodyText: string }>('SELECT "bodyText" FROM "Message" WHERE id = $1', [limited.sent.messageId])
    holdsNothingOfP1(mine!.bodyText)
    expect(mine!.bodyText).toMatch(others)
    const every = await ok('every', 'POST', `/inventory/receipts/${receiptId}/reception-report/send`, {})
    const [theirs] = await admin<{ bodyText: string }>('SELECT "bodyText" FROM "Message" WHERE id = $1', [every.sent.messageId])
    holdsNothingOfP1(theirs!.bodyText)
    expect(theirs!.bodyText).toMatch(others)
    expect(theirs!.bodyText).not.toMatch(/to stock|a magazzino/)
    // The every-customer person still reads P1's work order in the report itself.
    expect(JSON.stringify(await ok('every', 'GET', `/inventory/receipts/${receiptId}/reception-report`))).toContain('SEED-WO-0001')
  })

  it("review S4: a person limited to the right customers (P1, and P2 the supplier) reserves these goods for P1's work order", async () => {
    const reserved = await ok('rightBoth', 'POST', `/inventory/receipts/${receiptId}/reception-report/reserve`, { demands: [{ receiptLineId: lineId, key: p1Key }] })
    expect(reserved.reservationIds.length).toBeGreaterThan(0)
    const rows = await admin<{ workOrderId: string; createdById: string }>(`SELECT "workOrderId"::text AS "workOrderId", "createdById"::text AS "createdById" FROM "Reservation" WHERE id = ANY($1::uuid[])`, [reserved.reservationIds])
    expect(rows).toEqual(reserved.reservationIds.map(() => ({ workOrderId: p1Order.id, createdById: actorOf('rightBoth') })))
  })
})

// ---- 1b. review S2: what the plan pegged to P1's work is held for other work -------------------------------------------------------

describe("FR-1f (review S2): the reception report — what the plan pegged to P1's work is one neutral quantity held for other work", () => {
  let receiptId: string
  let p1Key: string
  const fixed = (value: number) => value.toFixed(4)

  beforeAll(async () => {
    const goods = await ok('floor', 'POST', '/inventory/receiving/unplanned', { supplierId: A.P2, holdingLocationId: A.holding, supplierDdtNumber: `DDT-IW-S2-${run}`, supplierDdtDate: '2026-11-11', lines: [{ itemId: A.lining, itemColourId: A.liningGRY, quantity: '6' }] }, 201)
    receiptId = goods.receipt.id
    const order = await makeOrder('20')
    const detail = await ok('every', 'GET', `/inventory/unplanned/${receiptId}`)
    await ok('every', 'POST', `/inventory/unplanned/${receiptId}/order`, { version: detail.receipt.version, purchaseOrderId: order.id, lines: [{ receiptLineId: detail.lines[0].id, purchaseOrderLineId: order.lines[0] }] })
    // The site's latest finished planning run (the seed's) pegs 2 m of this order line to P1's work order.
    const [planRun] = await admin<{ id: string }>(`SELECT id FROM "PlanningRun" WHERE "tenantId" = $1 AND "siteId" = $2 AND status = 'DONE' ORDER BY "finishedAt" DESC, id DESC LIMIT 1`, [A.tenant, A.siteA1])
    const [requirement] = await admin<{ id: string }>(`SELECT id FROM "MaterialRequirement" WHERE "runId" = $1 ORDER BY id LIMIT 1`, [planRun!.id])
    await admin(
      `INSERT INTO "RequirementPegging" (id, "tenantId", "siteId", "runId", "requirementId", seq, "demandKind", "workOrderId", "demandDate", quantity, "supplyKind", "purchaseOrderLineId", "supplyDate", "createdAt")
       VALUES ($1, $2, $3, $4, $5, 9101, 'WORK_ORDER'::"PeggingDemandKind", $6, current_date + 5, '2.0000', 'PURCHASE_ORDER'::"PeggingSupplyKind", $7, current_date + 20, now())`,
      [newId(), A.tenant, A.siteA1, planRun!.id, requirement!.id, p1Order.id, order.lines[0]],
    )
  }, 120_000)

  it('the every-customer person reads P1\'s work order PEGGED and proposed, nothing held, as before; the person limited to P2 gets its share as one neutral quantity off the lot', async () => {
    const every = (await ok('every', 'GET', `/inventory/receipts/${receiptId}/reception-report`)).lines[0]
    const serve = (every.serves as Json[]).find((entry) => entry.workOrder?.id === p1Order.id)!
    expect(serve).toMatchObject({ why: 'PEGGED', pegged: '2.0000' })
    p1Key = serve.key
    const share = Number(serve.proposed)
    // SEED-WO-0001 still needs the lining (the first section saw it proposed): the plan's 2 m, or what it still needs.
    expect(share).toBeGreaterThan(0)
    expect(every.heldForOtherWork).toBeNull()
    const free = Number(every.lots[0].free)

    const limited = await ok('limited', 'GET', `/inventory/receipts/${receiptId}/reception-report`)
    expect(limited.lines[0]).toMatchObject({ serves: [], heldForOtherWork: fixed(share), left: fixed(free - share) })
    expect(limited.lines[0].lots[0].free).toBe(fixed(free - share))
    expect(limited.proposals).toBe(0)
    holdsNothingOfP1(limited)

    // The person limited to the right customers reads the work order as the every-customer person does: nothing held.
    const right = (await ok('rightBoth', 'GET', `/inventory/receipts/${receiptId}/reception-report`)).lines[0]
    expect(right).toMatchObject({ heldForOtherWork: null, lots: [expect.objectContaining({ free: every.lots[0].free })] })
    expect((right.serves as Json[]).find((entry) => entry.key === p1Key)).toMatchObject({ proposed: serve.proposed })
  })

  it('the limited person cannot reserve it (no demand of theirs takes it; P1\'s is a made-up demand); the every-customer person moves it as today', async () => {
    const walled = await call('limited', 'POST', `/inventory/receipts/${receiptId}/reception-report/reserve`, { demands: [{ receiptLineId: (await ok('every', 'GET', `/inventory/receipts/${receiptId}/reception-report`)).lines[0].receiptLineId, key: p1Key }] })
    expect(walled.statusCode, walled.body).toBe(400)
    holdsNothingOfP1(walled.json())
    const lineOf = async () => (await ok('every', 'GET', `/inventory/receipts/${receiptId}/reception-report`)).lines[0]
    const before = await lineOf()
    const reserved = await ok('every', 'POST', `/inventory/receipts/${receiptId}/reception-report/reserve`, { demands: [{ receiptLineId: before.receiptLineId, key: p1Key }] })
    expect(reserved.reservationIds.length).toBeGreaterThan(0)
  })
})

// ---- 2. the warehouse tasks -------------------------------------------------------------------------------------------------------

describe("FR-1f: the warehouse tasks — P1's task is not listed, not counted, its id a wrong id", () => {
  let task: Json

  beforeAll(async () => {
    task = (await ok('every', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PICK', source: { type: 'WorkOrder', id: p1Order.id }, note: 'Pick the lining for the jackets (test)' }, 201)).task
  })

  it('the every-customer person lists and counts it; the person limited to P2 does not, and sees our own tasks as before', async () => {
    const every = await ok('every', 'GET', '/inventory/tasks')
    expect((every.tasks as Json[]).map((row) => row.id)).toEqual(expect.arrayContaining([task.id, world.taskIds.open]))
    const limited = await ok('limited', 'GET', '/inventory/tasks')
    const ids = (limited.tasks as Json[]).map((row) => row.id)
    expect(ids).not.toContain(task.id)
    // The seed's put-away of our own receipt (supplier P2's goods, our lining) stays.
    expect(ids).toContain(world.taskIds.open)
    expect(limited.counts.PICK).toBe(every.counts.PICK - 1)
    expect(limited.counts.PUT_AWAY).toBe(every.counts.PUT_AWAY)
    holdsNothingOfP1(limited)
  })

  it('asked by its source, the limited list is empty; asked by id, it answers as a made-up id (to read or cancel)', async () => {
    expect((await ok('limited', 'GET', `/inventory/tasks?sourceType=WorkOrder&sourceId=${p1Order.id}&status=ALL`)).tasks).toEqual([])
    expect((await ok('every', 'GET', `/inventory/tasks?sourceType=WorkOrder&sourceId=${p1Order.id}&status=ALL`)).tasks.map((row: Json) => row.id)).toEqual([task.id])
    const madeUp = newId()
    const one = await call('limited', 'GET', `/inventory/tasks/${task.id}`)
    const none = await call('limited', 'GET', `/inventory/tasks/${madeUp}`)
    expect(one.statusCode, one.body).toBe(404)
    expect(said(one.json())).toEqual(said(none.json()))
    const cancel = await call('limited', 'POST', `/inventory/tasks/${task.id}/cancel`, { version: task.version, reason: 'Not mine (test)' })
    const cancelNone = await call('limited', 'POST', `/inventory/tasks/${madeUp}/cancel`, { version: 1, reason: 'Not mine (test)' })
    expect(cancel.statusCode, cancel.body).toBe(404)
    expect(said(cancel.json())).toEqual(said(cancelNone.json()))
    holdsNothingOfP1([one.json(), cancel.json()])
    expect((await ok('every', 'GET', `/inventory/tasks/${task.id}`)).task.id).toBe(task.id)
  })

  it("the limited person may not make a task for P1's work order: refused as a record that is not of the site", async () => {
    const walled = await call('limited', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PICK', source: { type: 'WorkOrder', id: p1Order.id } })
    const madeUp = await call('limited', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PICK', source: { type: 'WorkOrder', id: newId() } })
    expect(walled.statusCode, walled.body).toBe(400)
    expect(said(walled.json())).toEqual(said(madeUp.json()))
    expect(said(walled.json()).issues?.map(({ words: _words, ...issue }: { words?: unknown }) => issue)).toEqual([{ path: 'body/source/id', message: 'Not a record of this site.' }])
    expect(await admin(`SELECT id FROM "WarehouseTask" WHERE "sourceId" = $1 AND id <> $2`, [p1Order.id, task.id])).toEqual([])
  })

  it('the person limited to P1 (the right customer) lists, counts and reads P1\'s task, changes it, makes one for P1\'s work order and cancels it', async () => {
    const every = await ok('every', 'GET', '/inventory/tasks')
    const right = await ok('rightP1', 'GET', '/inventory/tasks')
    expect((right.tasks as Json[]).map((row) => row.id)).toContain(task.id)
    // Review S4: every open task of the site is P1's or of no customer, so the person limited to P1 counts what the every-customer person counts.
    expect(right.counts).toEqual(every.counts)
    expect((await ok('rightP1', 'GET', `/inventory/tasks/${task.id}`)).task.id).toBe(task.id)
    expect((await ok('rightP1', 'GET', `/inventory/tasks?sourceType=WorkOrder&sourceId=${p1Order.id}&status=ALL`)).tasks.map((row: Json) => row.id)).toContain(task.id)
    // Review S4: the change (PATCH) is the right customer's; to the person limited to P2 it is a made-up task.
    const walled = await call('limited', 'PATCH', `/inventory/tasks/${task.id}`, { version: task.version, note: 'Not mine (test)' })
    const none = await call('limited', 'PATCH', `/inventory/tasks/${newId()}`, { version: 1, note: 'Not mine (test)' })
    expect(walled.statusCode, walled.body).toBe(404)
    expect(said(walled.json())).toEqual(said(none.json()))
    holdsNothingOfP1(walled.json())
    const changed = await ok('rightP1', 'PATCH', `/inventory/tasks/${task.id}`, { version: task.version, note: 'Pick the lining first (test, P1)' })
    expect(changed.task).toMatchObject({ id: task.id, note: 'Pick the lining first (test, P1)' })
    const made = await ok('rightP1', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PICK', source: { type: 'WorkOrder', id: p1Order.id }, note: 'Pick the lining (test, P1)' }, 201)
    expect(made.task.id).toBeDefined()
    const cancelled = await ok('rightP1', 'POST', `/inventory/tasks/${made.task.id}/cancel`, { version: made.task.version, reason: 'Made twice (test, P1)' })
    expect(cancelled.task).toMatchObject({ id: made.task.id, status: 'CANCELLED' })
  })

  it("other sources: a task of P1's own lot is P1's (walled from P2, read by P1); a task of a purchase order names no customer (read by both)", async () => {
    const [owned] = await admin<{ itemId: string }>('SELECT "itemId"::text FROM "Lot" WHERE id = $1', [A.ownedLot])
    const lotTask = (await ok('every', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'MOVE', itemId: owned!.itemId, lotId: A.ownedLot, note: 'Move the lining P1 sent (test)' }, 201)).task
    const order = await makeOrder('5')
    const orderTask = (await ok('every', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'RECEIVE', source: { type: 'PurchaseOrder', id: order.id }, note: 'Receive the lining (test)' }, 201)).task
    const idsOf = async (session: string) => ((await ok(session, 'GET', '/inventory/tasks')).tasks as Json[]).map((row) => row.id)
    const limited = await idsOf('limited')
    expect(limited).not.toContain(lotTask.id)
    expect(limited).toContain(orderTask.id)
    const right = await idsOf('rightP1')
    expect(right).toEqual(expect.arrayContaining([lotTask.id, orderTask.id]))
    const one = await call('limited', 'GET', `/inventory/tasks/${lotTask.id}`)
    expect(one.statusCode, one.body).toBe(404)
    expect(said(one.json())).toEqual(said((await call('limited', 'GET', `/inventory/tasks/${newId()}`)).json()))
    expect((await ok('limited', 'GET', `/inventory/tasks/${orderTask.id}`)).task.id).toBe(orderTask.id)
    expect((await ok('rightP1', 'GET', `/inventory/tasks/${lotTask.id}`)).task.id).toBe(lotTask.id)
    // Naming P1's own lot is refused to the person limited to P2, as a lot that is not there.
    const named = await call('limited', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'MOVE', itemId: owned!.itemId, lotId: A.ownedLot })
    expect(named.statusCode, named.body).toBe(400)
    holdsNothingOfP1(named.json())
  })

  it("review S4, the other sources: a receipt of goods P1 sent and a garment of P1's style are P1's; a hold or a receipt that is not there is every-customer people's only", async () => {
    // Lining P1 sent us for its orders (a CUSTOMER_SUPPLIED receipt: its lot is P1's), and a put-away task of that receipt.
    const received = await ok('stores', 'POST', '/inventory/receipts/customer', { siteId: A.siteA1, partyId: A.P1, locationId: A.bin, supplierDdtNumber: `DDT-IW-P1-${run}`, lines: [{ itemId: A.lining, itemColourId: A.liningGRY, quantity: '3' }] }, 201)
    expect(received.receipt.lines[0].ownerPartyId).toBe(A.P1)
    const receiptTask = (await ok('every', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PUT_AWAY', source: { type: 'GoodsReceipt', id: received.receipt.id }, note: 'Put away the lining P1 sent (test)' }, 201)).task
    // A garment of P1's style: the finished item of one of its SKUs (made up here), and a move of it.
    const [variant] = await admin<{ id: string }>(`SELECT v.id::text FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" WHERE s."brandPartyId" = $1 AND NOT EXISTS (SELECT 1 FROM "Item" i WHERE i."variantId" = v.id) ORDER BY v.id LIMIT 1`, [A.P1])
    const garment = newId()
    await admin(
      `INSERT INTO "Item" (id, "tenantId", code, name, kind, sourcing, "baseUom", "purchaseUom", "consumptionUom", "variantId")
       VALUES ($1, $2, $3, 'Jacket of P1 (test garment)', 'FINISHED'::"ItemKind", 'MAKE'::"ItemSourcing", 'PCS'::"Uom", 'PCS'::"Uom", 'PCS'::"Uom", $4)`,
      [garment, A.tenant, `T-IW-GARMENT-${run}`, variant!.id],
    )
    const garmentTask = (await ok('every', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'MOVE', itemId: garment, note: 'Move the jackets (test)' }, 201)).task
    // Tasks whose source is not read back (a hold, a receipt that is not there): of customer work of no known customer.
    const gone = [newId(), newId()]
    for (const [index, sourceType] of (['QualityHold', 'GoodsReceipt'] as const).entries()) {
      await admin(
        `INSERT INTO "WarehouseTask" (id, "tenantId", "companyId", "siteId", kind, "sourceType", "sourceId", note) VALUES ($1, $2, $3, $4, 'MOVE'::"WarehouseTaskKind", $5, $6, 'Its source is gone (test)')`,
        [gone[index], A.tenant, A.companyA, A.siteA1, sourceType, newId()],
      )
    }
    const mine = [receiptTask.id, garmentTask.id]
    const idsOf = async (session: string) => ((await ok(session, 'GET', '/inventory/tasks')).tasks as Json[]).map((row) => row.id)
    expect(await idsOf('every')).toEqual(expect.arrayContaining([...mine, ...gone]))
    const limited = await idsOf('limited')
    for (const id of [...mine, ...gone]) expect(limited).not.toContain(id)
    const right = await idsOf('rightP1')
    expect(right).toEqual(expect.arrayContaining(mine))
    for (const id of gone) expect(right).not.toContain(id)
    // By id: P1's to the person limited to P1 (a wrong id to the person limited to P2); the gone ones to the every-customer person only.
    for (const id of mine) {
      const one = await call('limited', 'GET', `/inventory/tasks/${id}`)
      expect(one.statusCode, one.body).toBe(404)
      holdsNothingOfP1(one.json())
      expect((await ok('rightP1', 'GET', `/inventory/tasks/${id}`)).task.id).toBe(id)
    }
    for (const id of gone) {
      expect((await call('rightP1', 'GET', `/inventory/tasks/${id}`)).statusCode).toBe(404)
      expect((await ok('every', 'GET', `/inventory/tasks/${id}`)).task.id).toBe(id)
    }
    // Naming P1's receipt or garment: refused to the person limited to P2 as a record or an item that is not there; made by the person limited to P1.
    const receipt = await call('limited', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PUT_AWAY', source: { type: 'GoodsReceipt', id: received.receipt.id } })
    const madeUp = await call('limited', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PUT_AWAY', source: { type: 'GoodsReceipt', id: newId() } })
    expect(receipt.statusCode, receipt.body).toBe(400)
    expect(said(receipt.json())).toEqual(said(madeUp.json()))
    const item = await call('limited', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'MOVE', itemId: garment })
    expect(item.statusCode, item.body).toBe(400)
    holdsNothingOfP1([receipt.json(), item.json()])
    await ok('rightP1', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'PUT_AWAY', source: { type: 'GoodsReceipt', id: received.receipt.id }, note: 'Put away (test, P1)' }, 201)
    await ok('rightP1', 'POST', '/inventory/tasks', { siteId: A.siteA1, kind: 'MOVE', itemId: garment, note: 'Move the jackets (test, P1)' }, 201)
  })
})

// ---- 3. the lab's trace -----------------------------------------------------------------------------------------------------------

describe("FR-1f: the lab's trace — blocking our leather lot, the limited person learns only that other customers' work orders took it", () => {
  const version = async () => (await admin<{ version: number }>('SELECT version FROM "Lot" WHERE id = $1', [A.leatherLot]))[0]!.version

  it('the person limited to P2 blocks it: no work order of P1, one neutral flag; the event keeps every work order', async () => {
    const blocked = await ok('limited', 'POST', `/quality/lots/${A.leatherLot}/block`, { version: await version(), reason: 'A shade finding (test).' })
    expect(blocked.lot.qualityStatus).toBe('BLOCKED')
    expect(blocked.trace).toEqual({ workOrders: [], otherCustomers: true })
    holdsNothingOfP1(blocked)
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'lot.blocked' AND subject = $1`, [A.leatherLot])
    expect(events.at(-1)!.payload.workOrderIds).toEqual([p1Order.id])
  })

  it('the every-customer person blocks it (released again by hand here): SEED-WO-0001, no flag', async () => {
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityDecidedAt" = now(), version = version + 1 WHERE id = $1`, [A.leatherLot])
    const blocked = await ok('every', 'POST', `/quality/lots/${A.leatherLot}/block`, { version: await version(), reason: 'A shade finding (test).' })
    expect(blocked.trace.otherCustomers).toBe(false)
    expect(blocked.trace.workOrders).toEqual([expect.objectContaining({ workOrderId: p1Order.id, number: 'SEED-WO-0001' })])
  })

  it('the person limited to P1 (the right customer) blocks it (released again by hand): SEED-WO-0001 named, no flag', async () => {
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityDecidedAt" = now(), version = version + 1 WHERE id = $1`, [A.leatherLot])
    const blocked = await ok('rightP1', 'POST', `/quality/lots/${A.leatherLot}/block`, { version: await version(), reason: 'A shade finding (test).' })
    expect(blocked.trace).toEqual({ workOrders: [expect.objectContaining({ workOrderId: p1Order.id, number: 'SEED-WO-0001' })], otherCustomers: false })
  })
})

// ---- 4. the rolls ----------------------------------------------------------------------------------------------------------------

describe("FR-1f: the rolls — a roll of P1's own material is not listed and not found by its tag", () => {
  it("the every-customer person lists both rolls; the person limited to P2 only ours, and no lot check for P1's lot", async () => {
    const every = await ok('every', 'GET', '/inventory/rolls?state=all&limit=200')
    expect((every.rows as Json[]).map((row) => row.id)).toEqual(expect.arrayContaining([A.p1Roll, A.ourRoll]))
    const limited = await ok('limited', 'GET', '/inventory/rolls?state=all&limit=200')
    const ids = (limited.rows as Json[]).map((row) => row.id)
    expect(ids).toContain(A.ourRoll)
    expect(ids).not.toContain(A.p1Roll)
    expect(limited.summary.rolls).toBe(every.summary.rolls - 1)
    holdsNothingOfP1(limited)
    const named = await ok('limited', 'GET', `/inventory/rolls?state=all&limit=200&lotId=${A.ownedLot}`)
    expect(named).toMatchObject({ rows: [], lot: null, summary: { rolls: 0 } })
    holdsNothingOfP1(named)
    expect((await ok('limited', 'GET', '/inventory/rolls?state=all&limit=200&q=RL-IW-P1')).rows).toEqual([])
  })

  it("the scanned tag of P1's roll answers as a tag that is not at the person's sites; ours is found", async () => {
    const walled = await call('limited', 'GET', '/inventory/rolls/lookup?code=rl-iw-p1-1')
    const madeUp = await call('limited', 'GET', '/inventory/rolls/lookup?code=RL-IW-NONE-1')
    expect(walled.statusCode, walled.body).toBe(404)
    expect(said(walled.json())).toEqual(said(madeUp.json()))
    holdsNothingOfP1(walled.json())
    expect((await ok('limited', 'GET', '/inventory/rolls/lookup?code=RL-IW-OWN-1')).roll.id).toBe(A.ourRoll)
    expect((await ok('every', 'GET', '/inventory/rolls/lookup?code=RL-IW-P1-1')).roll.id).toBe(A.p1Roll)
  })

  it("the person limited to P1 (the right customer) lists P1's roll beside ours, checks its lot and finds its tag", async () => {
    const right = await ok('rightP1', 'GET', '/inventory/rolls?state=all&limit=200')
    expect((right.rows as Json[]).map((row) => row.id)).toEqual(expect.arrayContaining([A.p1Roll, A.ourRoll]))
    expect((await ok('rightP1', 'GET', `/inventory/rolls?state=all&limit=200&lotId=${A.ownedLot}`)).rows.map((row: Json) => row.id)).toEqual([A.p1Roll])
    expect((await ok('rightP1', 'GET', '/inventory/rolls/lookup?code=RL-IW-P1-1')).roll.id).toBe(A.p1Roll)
  })
})

// ---- 5. the leather dashboard ---------------------------------------------------------------------------------------------------

describe("FR-1f: the leather dashboard — P1's own hides are in no panel and no sum of the person limited to P2", () => {
  const notReleased = (body: Json): number => (body.onHold.sums as Json[]).reduce((sum, row) => sum + row.lotNotReleased.hides, 0)

  it('the every-customer person counts P1\'s hide in quarantine; the limited person does not', async () => {
    const every = await ok('every', 'GET', '/inventory/leather/dashboard')
    const limited = await ok('limited', 'GET', '/inventory/leather/dashboard')
    expect(notReleased(every)).toBeGreaterThanOrEqual(1)
    expect(notReleased(limited)).toBe(notReleased(every) - 1)
    holdsNothingOfP1(limited)
    // The person limited to P1 (the right customer) counts it as the every-customer person does.
    expect(notReleased(await ok('rightP1', 'GET', '/inventory/leather/dashboard'))).toBe(notReleased(every))
  })
})

// ---- 6. B-PR-10: the whole warehouse, asked with the route's own permission -------------------------------------------------------

describe("FR-1f: B-PR-10 — the whole warehouse needs every customer with the route's own right", () => {
  it('a stock view limited to P2 is refused, even with another grant over every customer; the every-customer person reads it', async () => {
    for (const url of ['/inventory/stock', '/inventory/lots', '/inventory/ledger', '/inventory/reservations']) {
      const mixed = await call('mixed', 'GET', url)
      expect(mixed.statusCode, `${url} ${mixed.body}`).toBe(403)
      expect(mixed.json().error.message).toBe(EVERY_PARTY_WORDS.en)
      holdsNothingOfP1(mixed.json())
      expect((await call('every', 'GET', url)).statusCode, url).toBe(200)
    }
  })

  it('the put-away scan reads the whole warehouse as the bin-move scan does: refused to a person limited to P2', async () => {
    const limited = await call('limitedMover', 'GET', '/inventory/putaway/scan?code=RL-IW-P1-1')
    expect(limited.statusCode, limited.body).toBe(403)
    expect(limited.json().error.message).toBe(EVERY_PARTY_WORDS.en)
    holdsNothingOfP1(limited.json())
    expect((await call('every', 'GET', '/inventory/putaway/scan?code=RL-IW-OWN-1')).statusCode).not.toBe(403)
  })

  it('every customer at one site, limited to P2 elsewhere: a list over every site is refused', async () => {
    const half = await call('halfWhole', 'GET', '/inventory/stock')
    expect(half.statusCode, half.body).toBe(403)
    expect(half.json().error.message).toBe(EVERY_PARTY_WORDS.en)
  })

  it('review S1: the same person reads the warehouse at A1 (where they reach every customer) and is refused at B1 (limited to P2 there)', async () => {
    for (const url of [`/inventory/stock?siteId=${A.siteA1}`, `/inventory/stock/card?siteId=${A.siteA1}&itemId=${A.lining}`, `/inventory/locations?siteId=${A.siteA1}`]) {
      expect((await call('halfWhole', 'GET', url)).statusCode, url).toBe(200)
    }
    for (const url of [`/inventory/stock?siteId=${A.siteB1}`, `/inventory/stock/card?siteId=${A.siteB1}&itemId=${A.lining}`, `/inventory/locations?siteId=${A.siteB1}`]) {
      const refused = await call('halfWhole', 'GET', url)
      expect(refused.statusCode, `${url} ${refused.body}`).toBe(403)
      expect(refused.json().error.message).toBe(EVERY_PARTY_WORDS.en)
    }
    // The person limited everywhere is refused at A1 as before.
    expect((await call('mixed', 'GET', `/inventory/stock/card?siteId=${A.siteA1}&itemId=${A.lining}`)).statusCode).toBe(403)
  })

  it("review S3: the person limited to P1 makes the pick list of P1's work order (judged by its customer); to the person limited to P2 it is a made-up work order", async () => {
    // Stock made free for it (review (d)): our leather lot released again (the lab's section left it BLOCKED), and what the earlier
    // sections reserved for SEED-WO-0001 let go, so the pick list has the lining to reserve (the leather's free hide, H2, is held
    // by the plan's reservation for SEED-WO-0002, as before).
    await admin(`UPDATE "Lot" SET "qualityStatus" = 'RELEASED', "qualityDecidedAt" = now(), version = version + 1 WHERE id = $1 AND "qualityStatus" <> 'RELEASED'`, [A.leatherLot])
    const held = await admin<{ id: string; version: number }>(`SELECT id::text, version FROM "Reservation" WHERE "workOrderId" = $1 AND status = 'ACTIVE' ORDER BY id`, [p1Order.id])
    if (held.length > 0) await ok('every', 'POST', '/inventory/reservations/release', { reservations: held, reason: 'Let go for the pick list test (FR-1f).' })
    const right = await call('rightP1', 'POST', '/inventory/picking/pick-lists', { siteId: A.siteA1, workOrderIds: [p1Order.id] })
    expect(right.statusCode, right.body).toBe(201)
    const [result] = right.json().results as Json[]
    expect(result).toMatchObject({ workOrderId: p1Order.id, number: 'SEED-WO-0001', outcome: 'CREATED', refusal: null })
    expect(result!.reserved.length).toBeGreaterThan(0)
    expect(right.json().created).toBe(1)
    // It reserved, in the person's name (the reserve inside ran: reserveAt).
    expect((await admin(`SELECT id FROM "Reservation" WHERE "workOrderId" = $1 AND status = 'ACTIVE' AND "createdById" = $2`, [p1Order.id, actorOf('rightP1')])).length).toBeGreaterThan(0)
    const madeUp = newId()
    const limited = await ok('limited', 'POST', '/inventory/picking/pick-lists', { siteId: A.siteA1, workOrderIds: [p1Order.id, madeUp] }, 201)
    const [walled, none] = limited.results as Json[]
    expect({ ...walled, workOrderId: null }).toEqual({ ...none, workOrderId: null })
    expect(walled).toMatchObject({ number: null, outcome: 'REFUSED', refusal: { code: 'NOT_FOUND' } })
  })

  it("review R1: the pick list refused over a hide a closed work order of P2 still holds keeps its code; the person limited to P1 reads no work order in it", async () => {
    // A work order of customer P2 (made up, as SEED-WO-0002), a new hide of our leather lot (H1's shade: the shade lot P1's work
    // order already cut from) reserved for it, then the work order cancelled: its reservation stays ACTIVE until the worker or the
    // night lets it go (reservations/system-release.ts). The pick sheet leaves a closed demand's reservation out, so P1's pick
    // list proposes the hide; the reserve counts it and refuses.
    const p2Order = { id: newId(), number: `T-IW-P2-WO-${run}` }
    await admin(
      `INSERT INTO "WorkOrder" (id, "tenantId", "companyId", "siteId", number, kind, "styleId", "styleRevisionId", "dueDate", "partyId")
       SELECT $1, "tenantId", "companyId", "siteId", $2, kind, "styleId", "styleRevisionId", "dueDate", $3 FROM "WorkOrder" WHERE "tenantId" = $4 AND number = 'SEED-WO-0002'`,
      [p2Order.id, p2Order.number, A.P2, A.tenant],
    )
    const hide = { id: newId(), code: `T-IW-H9-${run}` }
    expect(
      await admin(
        `INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea", grade, "gradeId", shade, "shadeGroupId")
         SELECT $1, "tenantId", "siteId", "lotId", "itemId", $2, 30, 'FT2'::"Uom", 30, grade, "gradeId", shade, "shadeGroupId" FROM "Hide" WHERE "lotId" = $3 AND code = 'SEED-HIDE-0001' RETURNING id`,
        [hide.id, hide.code, A.leatherLot],
      ),
    ).toHaveLength(1)
    await admin(
      `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
       SELECT $1, "tenantId", "companyId", "siteId", 'OPENING'::"StockMoveReason", "itemId", "itemColourId", id, $3, $4, 30, 'FT2'::"Uom", 30, 'Opening (FR-1f R1 test)', $5, now(), $6 FROM "Lot" WHERE id = $2`,
      [newId(), A.leatherLot, hide.id, A.bin, `iw-${run}-r1-hide`, A.owner],
    )
    // Stock made free for the new hide (as review S3 lets go of SEED-WO-0001's): the seed's AREA reservation of the lot for SEED-WO-0002
    // (48 ft², seed/planning.ts) stands on hide H2, which a quality hold holds (seed/holds.ts), so it would take any free hide of the
    // lot first (factory-domain reservations/rules.ts availabilityOf) and H9 could not be reserved at all.
    const plan = await admin<{ id: string; version: number }>(
      `SELECT r.id::text, r.version FROM "Reservation" r JOIN "WorkOrder" w ON w.id = r."workOrderId" WHERE w."tenantId" = $1 AND w.number = 'SEED-WO-0002' AND r."lotId" = $2 AND r.status = 'ACTIVE' ORDER BY r.id`,
      [A.tenant, A.leatherLot],
    )
    if (plan.length > 0) await ok('every', 'POST', '/inventory/reservations/release', { reservations: plan, reason: 'Let go for the R1 test (FR-1f).' })
    await ok('every', 'POST', '/inventory/reservations', { siteId: A.siteA1, workOrderId: p2Order.id, lines: [{ hideId: hide.id }] }, 201)
    await admin(`UPDATE "WorkOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Cancelled for the test (FR-1f R1).', version = version + 1 WHERE id = $1`, [p2Order.id])
    const activeOf = async () => (await admin(`SELECT id FROM "Reservation" WHERE "hideId" = $1 AND status = 'ACTIVE'`, [hide.id])).length

    const answer = await ok('rightP1', 'POST', '/inventory/picking/pick-lists', { siteId: A.siteA1, workOrderIds: [p1Order.id] }, 201)
    const [result] = answer.results as Json[]
    expect(result).toMatchObject({ workOrderId: p1Order.id, number: 'SEED-WO-0001', outcome: 'REFUSED', reserved: [], refusal: { code: 'HIDE_RESERVED' } })
    // Neutral words in the person's language (their own hide named), never the holder: not its number, id or customer.
    expect(result!.refusal.message).toMatch(/held for other work|impegnata per altro lavoro/)
    expect(result!.refusal.message).toContain(hide.code)
    for (const value of [p2Order.number, p2Order.id, A.P2]) expect(JSON.stringify(answer)).not.toContain(value)
    expect(await activeOf()).toBe(1)

    // The every-customer person is told whose reservation it is, as before (nothing reserved either).
    const every = (await ok('every', 'POST', '/inventory/picking/pick-lists', { siteId: A.siteA1, workOrderIds: [p1Order.id] }, 201)).results[0]
    expect(every).toMatchObject({ outcome: 'REFUSED', refusal: { code: 'HIDE_RESERVED' } })
    expect(every.refusal.message).toContain(p2Order.number)
    expect(await activeOf()).toBe(1)
  })
})

// ---- 7. adjustments and scraps: the whole warehouse at their site, as a write-off ---------------------------------------------

describe('FR-1f (review, pre-existing): an adjustment and a scrap need every customer at their site, as a write-off does', () => {
  // The protector is tracked by LOT: its lot SEED-LOT-PRO-01 (seed/leather.ts, RELEASED, no stock until the adjustment brings two).
  const adjustment = (siteId: string) => ({ siteId, itemId: A.protector, lotId: A.protectorLot, locationId: A.bin, direction: 'IN', quantity: '2', note: 'Found two more on the rack (test).' })
  const scrapped = { siteId: A.siteA1, itemId: A.protector, lotId: A.protectorLot, fromLocationId: A.bin, quantity: '1', note: 'Damaged on the rack (test).' }

  it('a person limited to P2 is refused both before anything is read; the every-customer person posts both', async () => {
    for (const [url, body] of [['/inventory/adjustments', adjustment(A.siteA1)], ['/inventory/scraps', scrapped]] as const) {
      const refused = await call('limitedStores', 'POST', url, body)
      expect(refused.statusCode, `${url} ${refused.body}`).toBe(403)
      expect(refused.json().error.message).toBe(EVERY_PARTY_WORDS.en)
      holdsNothingOfP1(refused.json())
    }
    expect(await admin(`SELECT id FROM "StockMove" WHERE "createdById" = $1`, [actorOf('limitedStores')])).toEqual([])
    await ok('stores', 'POST', '/inventory/adjustments', adjustment(A.siteA1), 201)
    await ok('stores', 'POST', '/inventory/scraps', scrapped, 201)
  })

  it('every customer at A1, limited to P2 elsewhere: adjusts at A1, refused at B1 (the check at the site, as review S1)', async () => {
    await ok('halfStores', 'POST', '/inventory/adjustments', adjustment(A.siteA1), 201)
    const refused = await call('halfStores', 'POST', '/inventory/adjustments', adjustment(A.siteB1))
    expect(refused.statusCode, refused.body).toBe(403)
    expect(refused.json().error.message).toBe(EVERY_PARTY_WORDS.en)
    const scrapB1 = await call('halfStores', 'POST', '/inventory/scraps', { ...scrapped, siteId: A.siteB1 })
    expect(scrapB1.statusCode, scrapB1.body).toBe(403)
  })
})

describe("another customer's own material is not said to a person limited to P1: not that it lies here, not how much, not that it is on hold", () => {
  const code = `T-IW-P3-${run}`
  const lining = newId()
  const leather = newId()
  const hide = newId()
  /** P3's own lots beside ours, on hold: 77 m of the grey lining, and one hide of the leather. */
  const theyLieHere = async () => {
    await admin('BEGIN')
    try {
      await admin('SET LOCAL session_replication_role = replica')
      for (const [id, of, name, colour] of [[lining, world.lotId, `${code}-LIN`, { itemId: A.lining, itemColourId: A.liningGRY }], [leather, A.leatherLot, `${code}-LEA`, {}]] as const)
        await admin(`INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', $1::text, 'code', $2::text, 'ownerPartyId', $3::text, 'receiptLineId', NULL, 'qualityStatus', 'QUARANTINE', 'lifecycle', 'QUARANTINE') || $5::jsonb)).* FROM "Lot" l WHERE l.id = $4`, [id, name, A.P3, of, JSON.stringify(colour)])
      await admin(`INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea") SELECT $1, "tenantId", "siteId", id, "itemId", $3, 50, 'FT2'::"Uom", 50 FROM "Lot" WHERE id = $2`, [hide, leather, `${code}-H1`])
      for (const [lotId, hideId, quantity, uom] of [[lining, null, 77, 'M'], [leather, hide, 50, 'FT2']] as const)
        await admin(
          `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", reference, "idempotencyKey", "occurredAt", "createdById")
           SELECT $1, "tenantId", "companyId", "siteId", 'OPENING'::"StockMoveReason", "itemId", "itemColourId", id, $3, $4, $5, $6::"Uom", $5, 'Opening (made up)', $7, now(), $8 FROM "Lot" WHERE id = $2`,
          [newId(), lotId, hideId, A.bin, quantity, uom, `iw-${run}-p3-${lotId}`, A.owner],
        )
    } finally {
      await admin('COMMIT')
    }
  }
  const give = (what: Json) => ({ siteId: A.siteA1, workOrderId: p1Order.id, ...what })

  it('"not enough" counts what is there for this order: the 77 m of another customer on hold are in none of its numbers', async () => {
    const ask = async () => said((await call('giverP1', 'POST', '/inventory/now/give', give({ itemId: A.lining, itemColourId: A.liningGRY, quantity: '99999', overReason: 'Made-up: all there is' }))).json())
    const before = await ask()
    expect((before.issues as Json[]).map((issue) => issue.path)).toEqual(['refusal/NOT_ENOUGH', 'facts/free', 'facts/onHold', 'facts/inRolls'])
    await theyLieHere()
    // They do lie here, of this very material, for who reaches every customer.
    const [there] = await admin<{ quantity: string }>(`SELECT sum(m."baseQuantity")::float8::text AS quantity FROM "StockMove" m JOIN "Lot" l ON l.id = m."lotId" WHERE l."ownerPartyId" = $1 AND m."siteId" = $2 AND m."itemId" = $3 AND m."itemColourId" = $4`, [A.P3, A.siteA1, A.lining, A.liningGRY])
    expect(there!.quantity).toBe('77')
    expect(await ask()).toEqual(before)
  })

  it('a hide of another customer answers as a hide nobody knows', async () => {
    const [of] = await admin<{ itemId: string; itemColourId: string | null }>('SELECT "itemId"::text, "itemColourId"::text FROM "Lot" WHERE id = $1', [leather])
    const ask = async (hideId: string) => said((await call('giverP1', 'POST', '/inventory/now/give', give({ ...of, hideIds: [hideId], overReason: 'Made-up: all there is' }))).json())
    const unknown = await ask(newId())
    expect((unknown.issues as Json[]).map((issue) => issue.path)).toEqual(['refusal/NOT_HERE'])
    expect(await ask(hide)).toEqual(unknown)
  })

  it('a lot of another customer does not go back to P1, and answers as a lot nobody knows', async () => {
    const ask = async (lotId: string) => said((await call('storesP1', 'POST', '/inventory/receipts/customer/returns', { siteId: A.siteA1, partyId: A.P1, lines: [{ lotId, fromLocationId: A.bin, quantity: '1' }] })).json())
    const unknown = await ask(newId())
    expect((unknown.issues as Json[]).map((issue) => issue.path)).toEqual(['body/lines/0/lotId'])
    expect(await ask(lining)).toEqual(unknown)
  })
})
