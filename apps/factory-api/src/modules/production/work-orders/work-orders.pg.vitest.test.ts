import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase, type Prisma } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { systemContext } from '../../../platform/outbox/system'
import { startOnFirstWork } from './moves'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

// ---- B-W2b-F43: the clock is fixed at Friday 13 Nov 2026 09:00 UTC (10:00 at the plant), in the seeds' week, and runs on from
// there: the expectations read the seeds' fixed days and failed once those days passed (a fake clock on 2026-12-07 or 2027-01-15
// found it). The routes read the same clock (serverClock); the office sign-in keeps its own movable clock.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())
// ---- end B-W2b-F43

/**
 * Work orders from order lines with a frozen spec (B-W1-38; MES-001, MES-002, MES-005, MES-007, MES-076, MES-305; A1
 * §2.5 "Work order") on the local stack, with the app's real routes: a throwaway PostgreSQL 17 database from the
 * migrations (the runtime login, so row-level security, the column grants and the …_production_guards triggers are
 * real), the factory-db seeds of two tenants up to production (style SEED-JKT-02, PPE category II, sizes 50/52/54,
 * revision 1 RELEASED with its ACTIVE label template, BOM of leather per size and colour, lining and protectors, routing
 * cutting / sewing / final inspection / packing; plants A1 and B1 with CUT, SEW, QC and PACK work centres; WO-0001
 * released and in progress) and the numbering seed (WORK_ORDER WO-{N:5} and BATCH BA-/BB-{N:5}), and on top: a made-up
 * certificate covering SEED-JKT-02 in sizes 50 and 52 only, released leather, lining and protectors at A1 (black
 * leather only; the red leather waits for its Cr VI result) and a little at B1, and sales orders typed per test. Sessions
 * come from the test authenticator. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs work-orders`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = { a: 'work-orders-a', b: 'work-orders-b' } as const
const idOf = (namespace: string, key: string) => seedUuid(namespace, key)
const lastId = (namespace: string, key: string) => `ffffffff${idOf(namespace, key).slice(8)}`
const A = {
  tenant: idOf(ns.a, 'tenant'),
  actor: idOf(ns.a, 'actor'),
  companyA: idOf(ns.a, 'company:A'),
  companyB: idOf(ns.a, 'company:B'),
  siteA1: idOf(ns.a, 'site:A1'),
  siteB1: idOf(ns.a, 'site:B1'),
  brand: idOf(ns.a, 'party:P1'),
  profile: idOf(ns.a, 'measurement:P1:rider:JACKET:1'),
  style: idOf(ns.a, 'production:style:JKT-02'),
  blk: idOf(ns.a, 'production:colourway:JKT-02:BLK'),
  red: idOf(ns.a, 'production:colourway:JKT-02:RED'),
  revision: lastId(ns.a, 'production:revision:JKT-02:1'),
  label: idOf(ns.a, 'production:label:JKT-02:1'),
  otherStyle: idOf(ns.a, 'product:style:JKT-01'),
  otherBlk: idOf(ns.a, 'product:colourway:JKT-01:BLK'),
  leather: idOf(ns.a, 'product:item:leather'),
  lining: idOf(ns.a, 'product:item:lining'),
  protector: idOf(ns.a, 'product:item:protector'),
  leatherBLK: idOf(ns.a, 'product:item-colour:leather:BLK'),
  leatherRED: idOf(ns.a, 'product:item-colour:leather:RED'),
  liningGRY: idOf(ns.a, 'product:item-colour:lining:GRY'),
  binA1: idOf(ns.a, 'inventory:location:A1-STORE-01'),
  storeB1: idOf(ns.a, 'inventory:location:B1-STORE'),
  packA1: idOf(ns.a, 'site:A1:work-centre:PACK'),
  seededWorkOrder: idOf(ns.a, 'production:work-order:WO-0001'),
}
const B = { tenant: idOf(ns.b, 'tenant') }

const ALL: Permission[] = ['workorders.view', 'workorders.manage', 'workorders.release']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies, sites, parties: 'all' })
const office = (tenantId: string, grants: Grant[]): SessionContext => ({ audience: 'office', tenantId, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {
  planner: office(A.tenant, [grant(ALL)]),
  manager: office(A.tenant, [grant(['workorders.view', 'workorders.manage'])]),
  viewer: office(A.tenant, [grant(['workorders.view'])]),
  companyB: office(A.tenant, [grant(ALL, [A.companyB])]),
  otherSite: office(A.tenant, [grant(ALL, [A.companyA], [idOf(ns.a, 'site:A2')])]),
  otherTenant: office(B.tenant, [grant(ALL)]),
  noWorkOrders: office(A.tenant, [grant(['planning.view'])]),
  floor: { audience: 'floor', tenantId: A.tenant, actorId: newId(), siteId: A.siteA1, deviceId: newId(), grants: [grant(['floor.work', ...ALL], [A.companyA], [A.siteA1])] },
  partner: { audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.brand, grants: [grant(ALL)] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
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
const asOffice = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>, tenantId = A.tenant) =>
  database.withScope({ audience: 'office', tenantId, actorId: A.actor }, (client) => client.$transaction(work))

/** A CONFIRMED sales order of company A (or B) for SEED-JKT-02 to the brand P1, typed by the office. */
let orders = 0
async function salesOrder(spec: {
  companyId?: string
  siteId?: string | null
  depositRequired?: boolean
  deposit?: 'OPEN' | 'PAID'
  promiseDate?: string
  lines: ({ colour: 'BLK' | 'RED'; sizes: Record<string, number>; styleId?: string; colourwayId?: string } | { madeToMeasure: true })[]
}): Promise<{ orderId: string; number: string; lineIds: string[]; depositId: string | null }> {
  const orderId = newId()
  const number = `T-${run}-SO-${++orders}`
  const lineIds: string[] = []
  let depositId: string | null = null
  await asOffice(async (tx) => {
    await tx.salesOrder.create({
      data: {
        id: orderId,
        companyId: spec.companyId ?? A.companyA,
        partyId: A.brand,
        number,
        status: 'CONFIRMED',
        orderDate: new Date('2026-10-20T00:00:00.000Z'),
        taxMode: 'IT_B2B',
        billTo: { legalName: 'Made-up customer' },
        shipTo: { name: 'Made-up workshop' },
        promiseDate: new Date(`${spec.promiseDate ?? '2026-12-10'}T00:00:00.000Z`),
        depositRequired: spec.depositRequired ?? false,
      },
      select: { id: true },
    })
    for (const [index, line] of spec.lines.entries()) {
      const lineId = newId()
      lineIds.push(lineId)
      const mtm = 'madeToMeasure' in line
      const pieces = mtm ? 1 : Object.values(line.sizes).reduce((sum, quantity) => sum + quantity, 0)
      await tx.salesOrderLine.create({
        data: {
          id: lineId,
          companyId: spec.companyId ?? A.companyA,
          orderId,
          partyId: A.brand,
          seq: (index + 1) * 10,
          kind: mtm ? 'MADE_TO_MEASURE' : 'SIZE_GRID',
          styleId: mtm ? A.style : (line.styleId ?? A.style),
          colourwayId: mtm ? A.blk : (line.colourwayId ?? (line.colour === 'BLK' ? A.blk : A.red)),
          measurementProfileId: mtm ? A.profile : null,
          baseSize: mtm ? '52' : null,
          quantity: pieces,
          unitPrice: '100.000000',
          netAmount: pieces * 10_000,
          vatRatePct: '22.00',
          vatAmount: pieces * 2_200,
          siteId: spec.siteId === undefined ? null : spec.siteId,
        },
        select: { id: true },
      })
      if (!mtm) await tx.salesOrderLineSize.createMany({ data: Object.entries(line.sizes).map(([size, quantity]) => ({ id: newId(), lineId, partyId: A.brand, size, quantity })) })
    }
    if (spec.deposit) {
      depositId = newId()
      await tx.depositRequest.create({
        data: {
          id: depositId,
          companyId: spec.companyId ?? A.companyA,
          partyId: A.brand,
          orderId,
          kind: 'ACCONTO',
          currency: 'EUR',
          amount: 30_000,
          dueDate: new Date('2026-11-20T00:00:00.000Z'),
          fiscalDocument: 'NONE',
          fiscalRule: 'MADE-UP-RULE',
          status: spec.deposit,
          paidAt: spec.deposit === 'PAID' ? new Date() : null,
        },
        select: { id: true },
      })
    }
  })
  return { orderId, number, lineIds, depositId }
}

/** A lot at a site with its stock in a location (leather: one hide), RELEASED or in quarantine waiting for Cr VI. */
async function stockLot(spec: { companyId: string; siteId: string; locationId: string; itemId: string; colourId: string | null; quantity: string; uom: string; leather?: 'PASS' | 'PENDING'; code: string }) {
  const lotId = newId()
  const leather = spec.leather !== undefined
  const pass = spec.leather === 'PASS' || !leather
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "qualityStatus", "qualityDecidedAt", "requiresCrViTest", "crViLimitMgKg", "crViStatus", "crViMgKg", "crViEvidence", "crViTestedAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      lotId,
      A.tenant,
      spec.companyId,
      spec.siteId,
      spec.itemId,
      spec.colourId,
      spec.code,
      pass ? 'RELEASED' : 'QUARANTINE',
      pass ? new Date() : null,
      leather,
      leather ? '3.000' : null,
      leather ? (pass ? 'PASS' : 'PENDING') : 'NOT_REQUIRED',
      leather && pass ? '1.100' : null,
      leather && pass ? 'LOT_REPORT' : null,
      leather && pass ? '2026-10-01' : null,
    ],
  )
  const hideId = leather ? newId() : null
  if (hideId) {
    await admin(`INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea") VALUES ($1, $2, $3, $4, $5, $6, $7, 'FT2', $7)`, [hideId, A.tenant, spec.siteId, lotId, spec.itemId, `${spec.code}-H1`, spec.quantity])
  }
  await admin(
    `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", "idempotencyKey", "occurredAt")
     VALUES ($1, $2, $3, $4, 'OPENING', $5, $6, $7, $8, $9, $10, $11, $10, $12, now())`,
    [newId(), A.tenant, spec.companyId, spec.siteId, spec.itemId, spec.colourId, lotId, hideId, spec.locationId, spec.quantity, spec.uom, `work-orders-test-${spec.code}`],
  )
}

const create = (lines: { salesOrderLineId: string; sizes?: { size: string; quantity: number }[] }[], session = 'planner', more: Json = {}) => ok(session, 'POST', '/production/work-orders', { lines, ...more }, 201)
const release = (workOrderId: string, body: Json = {}, session = 'planner') => call(session, 'POST', `/production/work-orders/${workOrderId}/release`, body)
const releaseCheck = (workOrderId: string, session = 'planner') => ok(session, 'GET', `/production/work-orders/${workOrderId}/release-check`)
const checkOf = (answer: Json, code: string): Json => (answer.checks as Json[]).find((check) => check.code === code)!
/** A DRAFT of one order line's sizes. */
async function draft(lines: { colour: 'BLK' | 'RED'; sizes: Record<string, number> }[], spec: Omit<Parameters<typeof salesOrder>[0], 'lines'> = {}) {
  const order = await salesOrder({ ...spec, lines })
  const { workOrder } = await create(order.lineIds.map((salesOrderLineId) => ({ salesOrderLineId })))
  return { order, workOrder }
}

beforeAll(async () => {
  db = await migratedDatabase('work_orders')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 10 } })
  for (const namespace of [ns.a, ns.b]) {
    await seedCore({ db: database, namespace })
    await seedProduction({ db: database, namespace })
    await seedNumbering({ db: database, namespace })
  }
  // A certificate covering SEED-JKT-02 in sizes 50 and 52 (every colourway); size 54 is not covered.
  await asOffice(async (tx) => {
    const certificateId = newId()
    await tx.certificate.create({
      data: {
        id: certificateId,
        holderPartyId: A.brand,
        standard: 'EN 17092-3:2020',
        ppeClass: 'AA',
        number: 'TEST-CERT-0001',
        notifiedBodyName: 'Made-up Notified Body',
        notifiedBodyNumber: '9999',
        modelReference: 'SEED-JKT-02',
        validFrom: new Date('2026-01-01T00:00:00.000Z'),
        validTo: new Date('2030-12-31T00:00:00.000Z'),
        status: 'VALID',
        statusChangedAt: new Date(),
      },
      select: { id: true },
    })
    await tx.certificateCoverage.create({ data: { id: newId(), certificateId, styleId: A.style, sizes: ['50', '52'] }, select: { id: true } })
  })
  // A1: plenty of black leather, lining and protectors; red leather only in quarantine (Cr VI pending).
  const atA1 = { companyId: A.companyA, siteId: A.siteA1, locationId: A.binA1 }
  await stockLot({ ...atA1, itemId: A.leather, colourId: A.leatherBLK, quantity: '2000.0000', uom: 'FT2', leather: 'PASS', code: `T-${run}-LEA-BLK` })
  await stockLot({ ...atA1, itemId: A.leather, colourId: A.leatherRED, quantity: '50.0000', uom: 'FT2', leather: 'PENDING', code: `T-${run}-LEA-RED` })
  await stockLot({ ...atA1, itemId: A.lining, colourId: A.liningGRY, quantity: '500.0000', uom: 'M', code: `T-${run}-LIN` })
  await stockLot({ ...atA1, itemId: A.protector, colourId: null, quantity: '1000.0000', uom: 'PCS', code: `T-${run}-PRO` })
  // B1: black leather for one of two small work orders only (150 ft²), lining and protectors for both.
  const atB1 = { companyId: A.companyB, siteId: A.siteB1, locationId: A.storeB1 }
  await stockLot({ ...atB1, itemId: A.leather, colourId: A.leatherBLK, quantity: '150.0000', uom: 'FT2', leather: 'PASS', code: `T-${run}-B-LEA` })
  await stockLot({ ...atB1, itemId: A.lining, colourId: A.liningGRY, quantity: '100.0000', uom: 'M', code: `T-${run}-B-LIN` })
  await stockLot({ ...atB1, itemId: A.protector, colourId: null, quantity: '100.0000', uom: 'PCS', code: `T-${run}-B-PRO` })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('a work order from order lines (MES-001, MES-002)', () => {
  it('makes a DRAFT of every open size, numbered, with the spec the release would freeze, audited and announced', async () => {
    const order = await salesOrder({ lines: [{ colour: 'BLK', sizes: { '50': 2, '52': 3 } }], promiseDate: '2026-12-10' })
    const { workOrder } = await create([{ salesOrderLineId: order.lineIds[0]! }])
    expect(workOrder).toMatchObject({
      number: 'WO-00001',
      batchNumber: null,
      status: 'DRAFT',
      kind: 'SIZE_GRID',
      version: 1,
      companyId: A.companyA,
      siteId: A.siteA1,
      site: { code: 'A1' },
      style: { id: A.style, code: 'SEED-JKT-02', ppeCategory: 'CATEGORY_II', sizes: ['50', '52', '54'] },
      revision: { id: A.revision, revision: 1, status: 'RELEASED' },
      labelTemplate: { id: A.label, code: 'SEED-LBL-JKT-02', status: 'ACTIVE' },
      dueDate: '2026-12-10',
      release: null,
      nextActions: ['RELEASED', 'CANCELLED'],
      orders: [{ id: order.orderId, number: order.number, partyId: A.brand }],
      pieces: 5,
      progress: { counted: false },
    })
    expect(workOrder.cells.map((cell: Json) => [cell.colourwayCode, cell.size, cell.quantity, cell.lineSeq, cell.progress])).toEqual([
      ['BLK', '50', 2, 10, { cut: null, bundled: null, sewn: null, finished: null }],
      ['BLK', '52', 3, 10, { cut: null, bundled: null, sewn: null, finished: null }],
    ])
    expect(workOrder.spec).toMatchObject({ frozen: false, frozenAt: null, standardMinutes: { perGarment: '122', allPieces: '610' } })
    expect(workOrder.spec.operations.map((op: Json) => [op.seq, op.code, op.standardMinutes, op.workCentreCode, op.id])).toEqual([
      [10, 'SEED-CUT-LEA', '14', 'CUT', null],
      [20, 'SEED-SEW-ASM', '96.5', 'SEW', null],
      [30, 'SEED-FIN-QC', '8', 'QC', null],
      [40, 'SEED-PACK', '3.5', 'PACK', null],
    ])
    // Leather: 43 × 1.12 × 2 + 45 × 1.12 × 3; lining 1.8 m × 1.05 × 5; protectors 2 × 5.
    expect(workOrder.spec.materials.map((material: Json) => [material.itemId, material.colourCode, material.planned, material.baseUom, material.issued])).toEqual([
      [A.leather, 'BLK', '247.52', 'FT2', '0'],
      [A.lining, 'GRY', '9.45', 'M', '0'],
      [A.protector, null, '10', 'PCS', '0'],
    ])
    const audit = await admin(`SELECT action, after FROM "AuditLog" WHERE "recordId" = $1`, [workOrder.id])
    expect(audit).toEqual([expect.objectContaining({ action: 'workorders.create', after: expect.objectContaining({ number: 'WO-00001', status: 'DRAFT', styleRevisionId: A.revision }) })])
    const [event] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'workorder.created' AND subject = $1`, [workOrder.id])
    expect(event!.payload).toEqual({ workOrderId: workOrder.id, number: 'WO-00001', partyId: A.brand /* B-PR-09 */, siteId: A.siteA1, styleId: A.style, salesOrderIds: [order.orderId], cells: 2, pieces: 5 })
    expect((await ok('viewer', 'GET', '/production/work-orders?late=true')).workOrders).toEqual([])
    // The seed's SEED-WO-0001 is in progress after its first cut.
    expect((await ok('viewer', 'GET', `/production/work-orders?status=IN_PROGRESS&styleId=${A.style}&siteId=${A.siteA1}`)).workOrders.map((row: Json) => row.number)).toEqual(['SEED-WO-0001'])
    const listed = await ok('viewer', 'GET', `/production/work-orders?salesOrderId=${order.orderId}`)
    expect(listed.workOrders).toEqual([expect.objectContaining({ id: workOrder.id, number: 'WO-00001', colourways: ['BLK'], pieces: 5, cells: 2, progress: null, daysLate: 0, orders: [expect.objectContaining({ number: order.number })] })])
    // The list's search (part of the number, the batch number, the style's code or name, any case) and its open view.
    const numbers = async (query: string) => (await ok('viewer', 'GET', `/production/work-orders?${query}`)).workOrders.map((row: Json) => row.number)
    expect(await numbers('q=wo-0000')).toEqual(['WO-00001'])
    expect(await numbers('q=seed-wo-0001')).toEqual(['SEED-WO-0001'])
    expect(await numbers('q=jkt-02&status=DRAFT')).toContain('WO-00001')
    expect(await numbers('q=no-such-thing')).toEqual([])
    const open = await ok('viewer', 'GET', '/production/work-orders?open=true&limit=200')
    expect(open.workOrders.map((row: Json) => row.status).every((status: string) => ['DRAFT', 'RELEASED', 'IN_PROGRESS'].includes(status))).toBe(true)
    expect(open.workOrders.map((row: Json) => row.number)).toContain('WO-00001')
    // A work order past its draft carries its progress, summed over its cells (the record's own counts).
    const seeded = (await ok('viewer', 'GET', `/production/work-orders?q=SEED-WO-0001`)).workOrders[0]
    const record = (await ok('viewer', 'GET', `/production/work-orders/${seeded.id}`)).workOrder
    const sum = (step: 'cut' | 'bundled' | 'sewn' | 'finished') => {
      const values = record.cells.map((cell: Json) => cell.progress[step]).filter((value: number | null) => value !== null)
      return values.length ? values.reduce((total: number, value: number) => total + value, 0) : null
    }
    expect(seeded.progress).toEqual({ cut: sum('cut'), bundled: sum('bundled'), sewn: sum('sewn'), finished: sum('finished') })
    // The tiles' counts: the same scope as the list, one count per state, late = open past the due date.
    const { counts } = await ok('viewer', 'GET', '/production/work-orders/counts')
    const all = (await ok('viewer', 'GET', '/production/work-orders?limit=200')).workOrders
    const of = (status: string) => all.filter((row: Json) => row.status === status).length
    // B-PR-34: at risk and waiting on the customer, over the open rows (each row says its risk and what it waits on).
    const openRows = all.filter((row: Json) => row.risk !== null)
    expect(counts).toEqual({ draft: of('DRAFT'), released: of('RELEASED'), inProgress: of('IN_PROGRESS'), completed: of('COMPLETED'), open: open.workOrders.length, late: 0, onHold: of('ON_HOLD'), atRisk: openRows.filter((row: Json) => row.risk.state === 'AT_RISK').length, waitingOnCustomer: openRows.filter((row: Json) => row.waitingOn?.on === 'BRAND').length, mine: 0 /* B-PR-42a: the viewer supervises none */ })
    expect((await ok('viewer', 'GET', `/production/work-orders/counts?siteId=${A.siteA1}`)).counts.draft).toBe(all.filter((row: Json) => row.status === 'DRAFT' && row.siteId === A.siteA1).length)
  })

  it('takes only what is open on the line, one style; a made-to-measure unit of a style not made to measure is refused in words (409)', async () => {
    const order = await salesOrder({ lines: [{ colour: 'BLK', sizes: { '50': 1, '52': 3 } }] })
    const line = order.lineIds[0]!
    await create([{ salesOrderLineId: line, sizes: [{ size: '52', quantity: 2 }] }])
    const open = await ok('viewer', 'GET', `/production/work-orders/open-lines?salesOrderId=${order.orderId}`)
    expect(open).toMatchObject({ numberPreview: 'WO-00003', lines: [{ id: line, madeToMeasure: false, sizes: [{ size: '50', ordered: 1, onWorkOrders: 0, open: 1 }, { size: '52', ordered: 3, onWorkOrders: 2, open: 1 }] }] })
    const tooMany = await refused('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line, sizes: [{ size: '52', quantity: 2 }] }] }, 400)
    expect(tooMany.message).toBe(`${order.number} line 10 size 52: 3 ordered, 2 already on other work orders, so 1 can still be made; 2 asked.`)
    const notOrdered = await refused('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line, sizes: [{ size: '54', quantity: 1 }] }] }, 400)
    expect(notOrdered.message).toBe(`${order.number} line 10 orders no size 54.`)
    // The rest of the line, then nothing is left.
    await create([{ salesOrderLineId: line }])
    expect((await refused('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line }] }, 400)).message).toBe('Nothing is open to make on these order lines.')

    const mixed = await salesOrder({ lines: [{ colour: 'BLK', sizes: { '50': 1 } }, { colour: 'BLK', sizes: { '50': 1 }, styleId: A.otherStyle, colourwayId: A.otherBlk }] })
    const otherStyle = await refused('planner', 'POST', '/production/work-orders', { lines: mixed.lineIds.map((salesOrderLineId) => ({ salesOrderLineId })) }, 400)
    expect(otherStyle.issues).toContainEqual(expect.objectContaining({ path: 'body/lines/1', message: `${mixed.number} line 20 is another style: a work order makes one style.` }))

    // B-W2b-F30: since B-W2b-297 (schema wave 44) the database refuses a made-to-measure line whose style is not flagged
    // made to measure (Style.mtmAllowed), so the style is flagged for this order only. B-W2b-368: a unit is its own work order
    // (modules/sales/mtm/followups.pg), refused in words while its style is no longer made to measure (GATE-MTM).
    await admin('UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1', [A.style])
    const mtm = await salesOrder({ lines: [{ madeToMeasure: true }] })
    await admin('UPDATE "Style" SET "mtmAllowed" = false WHERE id = $1', [A.style])
    expect(await refused('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: mtm.lineIds[0]! }] }, 409)).toMatchObject({ code: 'conflict', message: `${mtm.number} line 10: SEED-JKT-02 is not made to measure: a person flags the style first (PRD-017).` })
    expect((await refused('viewer', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line }] }, 403)).code).toBe('forbidden')
  })

  it("edits a DRAFT's cells and details under its version, and a cancelled one gives its pieces back", async () => {
    const order = await salesOrder({ lines: [{ colour: 'BLK', sizes: { '50': 2, '52': 3 } }, { colour: 'RED', sizes: { '50': 1 } }] })
    const [blkLine, redLine] = order.lineIds as [string, string]
    const { workOrder } = await create([{ salesOrderLineId: blkLine }])
    const url = `/production/work-orders/${workOrder.id}`
    const edited = await ok('manager', 'PUT', `${url}/cells`, {
      version: 1,
      cells: [
        { salesOrderLineId: blkLine, size: '50', quantity: 0 },
        { salesOrderLineId: blkLine, size: '52', quantity: 1 },
        { salesOrderLineId: redLine, size: '50', quantity: 1 },
      ],
    })
    expect(edited.workOrder.version).toBe(2)
    expect(edited.workOrder.cells.map((cell: Json) => [cell.colourwayCode, cell.size, cell.quantity])).toEqual([
      ['BLK', '52', 1],
      ['RED', '50', 1],
    ])
    expect(edited.workOrder.orders).toHaveLength(1)
    const stale = await refused('manager', 'PUT', `${url}/cells`, { version: 1, cells: [{ salesOrderLineId: blkLine, size: '52', quantity: 2 }] }, 409)
    expect(stale).toMatchObject({ code: 'conflict', message: expect.stringMatching(/now at version 2/) })
    const tooMany = await refused('manager', 'PUT', `${url}/cells`, { version: 2, cells: [{ salesOrderLineId: blkLine, size: '52', quantity: 4 }] }, 400)
    expect(tooMany.message).toMatch(/3 ordered, 0 already on other work orders, so 3 can still be made; 4 asked/)

    const details = await ok('manager', 'PATCH', url, { version: 2, dueDate: '2026-11-30', priority: 5, note: '  Rush for the fair  ' })
    expect(details.workOrder).toMatchObject({ version: 3, dueDate: '2026-11-30', priority: 5, note: 'Rush for the fair' })

    const cancelled = await ok('manager', 'POST', `${url}/cancel`, { version: 3, reason: 'Customer moved the sizes to another order' })
    expect(cancelled.workOrder).toMatchObject({ status: 'CANCELLED', cancelReason: 'Customer moved the sizes to another order', nextActions: [] })
    const open = await ok('viewer', 'GET', `/production/work-orders/open-lines?salesOrderId=${order.orderId}`)
    expect(open.lines.map((line: Json) => line.sizes.map((size: Json) => size.open))).toEqual([[2, 3], [1]])
    expect((await refused('manager', 'PUT', `${url}/cells`, { cells: [{ salesOrderLineId: blkLine, size: '52', quantity: 1 }] }, 409)).message).toMatch(/is CANCELLED; its cells are frozen/)
    const actions = await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 ORDER BY at, id`, [workOrder.id])
    expect(actions.map((row) => row.action)).toEqual(['workorders.create', 'workorders.setCells', 'workorders.update', 'workorders.cancel'])
    const cellRows = await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'workorders.setCell' AND coalesce(after, before)->>'salesOrderLineId' IN ($1, $2)`, [blkLine, redLine])
    expect(cellRows).toEqual([{ n: 3 }])
  })
})

describe('the release (MES-005, MES-076; A1 §2.5)', () => {
  let released: Json

  it('releases with everything in place: the frozen spec written, the label template frozen, a batch number, audited and announced', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1, '52': 2 } }])
    const check = await releaseCheck(workOrder.id)
    expect(check).toMatchObject({ status: 'DRAFT', frozen: false, releasable: true, blockers: [] })
    expect(check.checks.map((entry: Json) => [entry.code, entry.state])).toEqual([
      ['REVISION', 'OK'],
      ['LABEL_TEMPLATE', 'OK'],
      ['CERTIFICATE', 'OK'],
      ['WORK_CENTRES', 'OK'],
      ['BOM', 'OK'],
      ['CELLS', 'OK'],
      ['MATERIAL', 'OK'],
      ['BATCH_NUMBER', 'OK'],
      // B-W2a-46 (MES-004): no hold names it.
      ['HOLDS', 'OK'],
    ])
    expect(checkOf(check, 'CERTIFICATE').message).toBe("Certificate TEST-CERT-0001 (valid to 2030-12-31) covers every cell's colourway and size.")
    expect(check.materials.find((line: Json) => line.itemId === A.leather)).toMatchObject({ planned: '148.96', issued: '0', short: '0' })

    const response = await release(workOrder.id, { version: workOrder.version })
    expect(response.statusCode, response.body).toBe(200)
    released = response.json().workOrder
    expect(released).toMatchObject({
      status: 'RELEASED',
      batchNumber: 'BA-00001',
      version: workOrder.version + 1,
      revision: { id: A.revision, status: 'RELEASED' },
      labelTemplate: { id: A.label, status: 'ACTIVE' },
      release: { byId: expect.any(String), materialOverride: null },
      nextActions: ['IN_PROGRESS', 'CANCELLED'],
      spec: { frozen: true, frozenAt: expect.any(String) },
    })
    expect(released.spec.operations.every((op: Json) => typeof op.id === 'string')).toBe(true)
    const row = (await admin(`SELECT status, "batchNumber", "labelTemplateId", "styleRevisionId", "releasedAt" IS NOT NULL AS stamped FROM "WorkOrder" WHERE id = $1`, [workOrder.id]))[0]
    expect(row).toEqual({ status: 'RELEASED', batchNumber: 'BA-00001', labelTemplateId: A.label, styleRevisionId: A.revision, stamped: true })
    // One operation per routing step, copied exactly, at A1's work centres; BOM line × cell planned.
    const operations = await admin(
      `SELECT o.seq, o."routingSeq", o.code = r.code AND o.name = r.name AND o."standardMinutes" = r."standardMinutes" AND o."scanRequired" = r."scanRequired" AS copied, w.kind::text = r."workCentreKind"::text AS kind, w."siteId" = $2 AS here
         FROM "WorkOrderOperation" o JOIN "RoutingOperation" r ON r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq" JOIN "WorkCentre" w ON w.id = o."workCentreId"
        WHERE o."workOrderId" = $1 ORDER BY o.seq`,
      [workOrder.id, A.siteA1],
    )
    expect(operations).toEqual([10, 20, 30, 40].map((seq) => ({ seq, routingSeq: seq, copied: true, kind: true, here: true })))
    const materials = await admin(`SELECT "itemId", quantity::text AS q FROM "WorkOrderMaterial" WHERE "workOrderId" = $1 ORDER BY "itemId", quantity`, [workOrder.id])
    expect(materials).toHaveLength(6)
    expect(materials.filter((m) => m.itemId === A.leather).map((m) => m.q)).toEqual(['48.1600', '100.8000'])
    expect(await admin(`SELECT kind::text, formatted FROM "NumberAllocation" WHERE "recordId" = $1 ORDER BY kind`, [workOrder.id])).toEqual([
      { kind: 'BATCH', formatted: 'BA-00001' },
      { kind: 'WORK_ORDER', formatted: workOrder.number },
    ])
    const audit = (await admin(`SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [workOrder.id]))[0]!
    expect(audit).toMatchObject({ reason: null, after: { status: 'RELEASED', batchNumber: 'BA-00001', operations: 4, materials: 6, pieces: 3, materialOverride: null } })
    const [event] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'workorder.released' AND subject = $1`, [workOrder.id])
    expect(event!.payload).toMatchObject({ number: workOrder.number, batchNumber: 'BA-00001', styleRevisionId: A.revision, labelTemplateId: A.label, cells: 2, pieces: 3, operations: 4, materials: 6, materialOverride: false })
    expect(await releaseCheck(workOrder.id)).toMatchObject({ status: 'RELEASED', frozen: true, releasable: false, checks: [] })
  })

  it('is frozen after the release: the API answers 409 before the database, which refuses any edit itself', async () => {
    const url = `/production/work-orders/${released.id}`
    expect((await refused('planner', 'PUT', `${url}/cells`, { cells: [{ salesOrderLineId: released.cells[0].salesOrderLineId, size: '50', quantity: 1 }] }, 409)).message).toMatch(/is RELEASED; its cells are frozen/)
    expect((await refused('planner', 'PATCH', url, { styleRevisionId: newId() }, 409)).message).toBe(`Work order ${released.number} is RELEASED; its version is frozen (a different specification is a new work order).`)
    expect((await release(released.id)).statusCode).toBe(409)
    await expect(asOffice((tx) => tx.workOrderSize.update({ where: { id: released.cells[0].id }, data: { quantity: 5 } }))).rejects.toThrow(/frozen/)
    await expect(asOffice((tx) => tx.workOrderMaterial.updateMany({ where: { workOrderId: released.id }, data: { quantity: '1' } }))).rejects.toThrow(/frozen/)
    await expect(asOffice((tx) => tx.workOrderOperation.updateMany({ where: { workOrderId: released.id }, data: { name: 'Something else' } }))).rejects.toThrow(/frozen/)
    await expect(asOffice((tx) => tx.workOrder.update({ where: { id: released.id }, data: { batchNumber: 'BA-99999' } }))).rejects.toThrow(/never change/)
    // The due date and priority still move.
    expect((await ok('planner', 'PATCH', url, { dueDate: '2026-12-01', priority: 2 })).workOrder).toMatchObject({ dueDate: '2026-12-01', priority: 2 })
  })

  // owr-s2-f15dep (the Owner's word 2026-12-03, "Follow the prototype", rec.js:458): production never waits for the deposit.
  it('releases while the order\'s deposit is still open: no deposit check (the deposit stays open money)', async () => {
    const { order, workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }], { depositRequired: true, deposit: 'OPEN' })
    expect(checkOf(await releaseCheck(workOrder.id), 'DEPOSIT')).toBeUndefined()
    expect((await release(workOrder.id)).statusCode).toBe(200)
    expect((await admin(`SELECT status FROM "DepositRequest" WHERE id = $1`, [order.depositId]))[0]).toEqual({ status: 'OPEN' })
  })

  it('refuses a cell no valid certificate covers (size 54), naming the cell', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '52': 1, '54': 1 } }])
    const response = await release(workOrder.id)
    expect(response.statusCode, response.body).toBe(409)
    const error = response.json().error
    expect(error.message).toBe(`Work order ${workOrder.number} cannot be released yet: 1 problem(s) to fix first (certificate).`)
    const cell = workOrder.cells.find((entry: Json) => entry.size === '54')
    expect(error.issues).toMatchObject([{ path: `cells/${cell.id}/certificate`, message: 'BLK 54: Certificate TEST-CERT-0001 (EN 17092-3:2020, notified body 9999) does not cover size 54 of style SEED-JKT-02 (it covers 50, 52).' }])
  })

  it('what is on hold, or lies on the hold shelf, is not there for a print, beside good goods too', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    const grey = async () => (await releaseCheck(workOrder.id)).materials.find((line: Json) => line.itemId === A.lining) as Json
    // Five hundred metres of the test and the seed's own lot of 120.
    expect(await grey()).toMatchObject({ usable: '620', held: [] })
    const [shelf] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'QUARANTINE' ORDER BY code LIMIT 1`, [A.siteA1])
    const [move, hold] = [newId(), newId()]
    const replica = async (sql: string, values: unknown[]) => {
      await admin(`SET session_replication_role = 'replica'`)
      try {
        await admin(sql, values)
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    try {
      // Twenty metres nobody gave a lot lie on the hold shelf.
      await replica(
        `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "toLocationId", quantity, uom, "baseQuantity", "idempotencyKey", "occurredAt") VALUES ($1, $2, $3, $4, 'OPENING', $5, $6, $7, 20, 'M', 20, $8, now())`,
        [move, A.tenant, A.companyA, A.siteA1, A.lining, A.liningGRY, shelf!.id, `work-orders-shelf-${run}`],
      )
      expect(await grey()).toMatchObject({ usable: '620', held: [{ reason: 'QUALITY_HOLD', quantity: '20' }] })
      // And somebody puts the good lot aside.
      const [lot] = await admin<{ id: string }>(`SELECT id FROM "Lot" WHERE code = $1`, [`T-${run}-LIN`])
      await replica(
        `INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", "subjectType", "subjectIds", "reasonCode", "reasonNote", "placedAt", "placedById", "createdById", "number") VALUES ($1, $2, $3, $4, 'Lot', ARRAY[$5]::uuid[], 'QUALITY_CHECK', 'A stain (made up).', now(), $6, $6, $7)`,
        [hold, A.tenant, A.companyA, A.siteA1, lot!.id, newId(), `HLD-T-${run}`],
      )
      expect(await grey()).toMatchObject({ usable: '120', held: [{ reason: 'QUALITY_HOLD', quantity: '520' }] })
    } finally {
      await replica(`DELETE FROM "QualityHold" WHERE id = $1`, [hold])
      await replica(`DELETE FROM "StockMove" WHERE id = $1`, [move])
    }
    expect(await grey()).toMatchObject({ usable: '620', held: [] })
  })

  it("refuses a short material without the planner's override, says why the stock there is not usable, and releases with a reason", async () => {
    const { workOrder } = await draft([{ colour: 'RED', sizes: { '50': 1 } }])
    const check = await releaseCheck(workOrder.id)
    expect(check.releasable).toBe(false)
    expect(checkOf(check, 'MATERIAL')).toMatchObject({ state: 'BLOCKED' })
    const red = check.materials.find((line: Json) => line.itemId === A.leather)
    // SEED-WO-0001 (released, in progress) still needs its red leather: 48.16 + 50.4 + 53.2.
    expect(red).toMatchObject({ planned: '48.16', usable: '0', committed: '151.76', short: '48.16', held: [{ reason: 'CR_VI_PENDING', quantity: '50' }] })
    const refusal = (await release(workOrder.id)).json().error
    expect(refusal.message).toMatch(/1 problem\(s\) to fix first \(material\)/)
    expect(refusal.issues).toMatchObject([
      {
        path: `materials/${A.leather}/${A.leatherRED}`,
        message: 'SEED-LEA-100 RED: 48.16 ft² needed, 0 usable on hand and 151.76 promised to other released work orders, so 48.16 ft² short. On hand but not usable: 50 ft² no chromium VI test result yet.',
      },
    ])
    expect((await release(workOrder.id, { materialOverride: { reason: 'x' } })).statusCode).toBe(400)
    expect((await release(workOrder.id, {}, 'manager')).statusCode).toBe(403)
    const reason = 'The red lot passes its Cr VI test on Monday; cutting starts Tuesday'
    const response = await release(workOrder.id, { materialOverride: { reason } })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().workOrder.release).toMatchObject({ materialOverride: { reason, shortages: [expect.stringMatching(/^SEED-LEA-100 RED: 48.16 ft² needed/)] } })
    const audit = (await admin(`SELECT reason, after->'materialOverride'->>'reason' AS override FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [workOrder.id]))[0]
    expect(audit).toEqual({ reason, override: reason })
    const [event] = await admin(`SELECT payload->>'materialOverride' AS flag FROM "OutboxEvent" WHERE type = 'workorder.released' AND subject = $1`, [workOrder.id])
    expect(event).toEqual({ flag: 'true' })
    // The record reads it back from the audit row.
    expect((await ok('viewer', 'GET', `/production/work-orders/${workOrder.id}`)).workOrder.release.materialOverride).toMatchObject({ reason })
  })

  it('names a revision that is not released and its missing label template and routing', async () => {
    const revision2 = newId()
    await asOffice((tx) => tx.styleRevision.create({ data: { id: revision2, styleId: A.style, revision: 2, status: 'DRAFT', changeNote: 'Made-up next version.' }, select: { id: true } }))
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '52': 1 } }])
    const changed = await ok('planner', 'PATCH', `/production/work-orders/${workOrder.id}`, { styleRevisionId: revision2 })
    expect(changed.workOrder).toMatchObject({ revision: { id: revision2, revision: 2, status: 'DRAFT' }, labelTemplate: null, spec: { operations: [], materials: [] } })
    const error = (await release(workOrder.id)).json().error
    expect(error.message).toBe(`Work order ${workOrder.number} cannot be released yet: 3 problem(s) to fix first (version, label template, work centres).`)
    expect(error.issues).toMatchObject([
      { path: 'checks/REVISION/draft', message: "Version 2 is DRAFT; a work order is released only with a RELEASED version. The style's released version now is 1: choose it on the work order." }, // owr-ov-b3 (B9): its own path
      { path: 'checks/LABEL_TEMPLATE/none', message: 'Version 2 names no garment label template: set one on the version before it is released (Product › Labels).' }, // owr-ov-b2 (B10): its own path
      { path: 'checks/WORK_CENTRES/none', message: "The version's routing has no step: the floor would have nothing to scan." } /* owr-ov-bmig (B12): its own path */,
    ])
    // The frozen spec against today's master: the draft's revision 2 against the released revision 1.
    const compare = await ok('viewer', 'GET', `/production/work-orders/${workOrder.id}/spec/compare`)
    expect(compare).toMatchObject({ revision: { revision: 2 }, master: { revision: { id: A.revision, revision: 1 } }, sameRevision: false, labelChanged: true })
    expect(compare.summary[0]).toBe("The style's released version is now 1; the work order keeps version 2.")
    expect(compare.bom.added).toHaveLength(3)
    expect(compare.routing.added.map((step: Json) => step.code)).toEqual(['SEED-CUT-LEA', 'SEED-SEW-ASM', 'SEED-FIN-QC', 'SEED-PACK'])
    // Back to the released revision: releasable again.
    await ok('planner', 'PATCH', `/production/work-orders/${workOrder.id}`, { styleRevisionId: A.revision })
    expect((await releaseCheck(workOrder.id)).releasable).toBe(true)
  })

  it('names a kind of work the site has no active work centre for (owr-ov-bmig, B12: a warning asked with a reason)', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    await admin(`UPDATE "WorkCentre" SET status = 'ARCHIVED' WHERE id = $1`, [A.packA1])
    try {
      const error = (await release(workOrder.id)).json().error
      expect(error.issues).toMatchObject([{ path: 'override/NO_WORK_CENTRE', message: 'No active PACKING work centre on site A1 for step 40 SEED-PACK (Pack).' }])
      expect(checkOf(await releaseCheck(workOrder.id), 'WORK_CENTRES')).toMatchObject({ overridable: true, problems: [{ path: 'checks/WORK_CENTRES/PACKING' }] })
      expect(checkOf(await releaseCheck(workOrder.id), 'WORK_CENTRES').message).toBe('Site A1 has no active work centre for PACKING: add one, or release a routing the site can make.')
    } finally {
      await admin(`UPDATE "WorkCentre" SET status = 'ACTIVE' WHERE id = $1`, [A.packA1])
    }
    expect((await release(workOrder.id)).statusCode).toBe(200)
  })

  it('compares the frozen spec with the master: nothing changed while its revision is still released', async () => {
    const compare = await ok('viewer', 'GET', `/production/work-orders/${released.id}/spec/compare`)
    expect(compare).toMatchObject({ frozen: true, sameRevision: true, noMaster: false, labelChanged: false, summary: ["Version 1 is still the style's released version: nothing changed."], certificate: { state: 'OK' } })
    expect(compare.bom).toMatchObject({ added: [], removed: [], changed: [], unchanged: 3 })
  })
})

describe('the moves after the release (MES-007)', () => {
  it('starts, completes and closes with their times; cancels only with a reason; CLOSED is final', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '52': 1 } }])
    const url = `/production/work-orders/${workOrder.id}`
    expect((await refused('planner', 'POST', `${url}/start`, {}, 409)).message).toBe('A work order in DRAFT cannot move to IN_PROGRESS (from DRAFT it can go to RELEASED, CANCELLED).')
    expect((await release(workOrder.id)).statusCode).toBe(200)
    expect((await ok('planner', 'POST', `${url}/start`, {})).workOrder).toMatchObject({ status: 'IN_PROGRESS', startedAt: expect.any(String) })
    expect((await refused('planner', 'POST', `${url}/cancel`, { reason: ' ' }, 400)).code).toBe('validation_failed')
    expect((await ok('planner', 'POST', `${url}/complete`, {})).workOrder).toMatchObject({ status: 'COMPLETED', completedAt: expect.any(String), daysLate: null })
    expect((await refused('planner', 'POST', `${url}/cancel`, { reason: 'Too late' }, 409)).message).toMatch(/cannot move to CANCELLED/)
    // B-W2b-411: the close judges planned against actual: no garment made of 1 planned needs a reason.
    expect((await ok('planner', 'POST', `${url}/close`, { reasonCode: 'SHORT_PRODUCED' })).workOrder).toMatchObject({ status: 'CLOSED', closedAt: expect.any(String), nextActions: [] })
    expect((await refused('planner', 'PATCH', url, { priority: 9 }, 409)).message).toBe(`Work order ${workOrder.number} is CLOSED; only its note changes.`)
    expect((await ok('planner', 'PATCH', url, { note: 'Closed after the fair' })).workOrder.note).toBe('Closed after the fair')
    const events = await admin(`SELECT payload->>'to' AS "to" FROM "OutboxEvent" WHERE type = 'workorder.status_changed' AND subject = $1 ORDER BY "occurredAt", id`, [workOrder.id])
    expect(events.map((event) => event.to)).toEqual(['IN_PROGRESS', 'COMPLETED', 'CLOSED'])
  })
})

describe('the walls (A1 §2.2): tenant, company, site; the floor reads and never changes', () => {
  it('finds nothing of another tenant, company or site, and refuses the floor, partner and the unpermitted', async () => {
    const { order, workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    const url = `/production/work-orders/${workOrder.id}`
    expect((await refused('otherTenant', 'GET', url, undefined, 404)).message).toBe('Work order not found.')
    expect((await refused('companyB', 'GET', url, undefined, 404)).message).toBe('Work order not found.')
    expect((await refused('otherSite', 'GET', url, undefined, 404)).message).toBe('Work order not found.')
    // Tenant B sees its own seeded work orders only.
    const seenByB = (await ok('otherTenant', 'GET', '/production/work-orders')).workOrders as Json[]
    expect(seenByB.map((row) => row.id)).not.toContain(workOrder.id)
    expect(seenByB.some((row) => row.companyId === A.companyA || row.companyId === A.companyB)).toBe(false)
    expect((await ok('companyB', 'GET', '/production/work-orders')).workOrders.every((row: Json) => row.companyId === A.companyB)).toBe(true)
    expect((await ok('otherSite', 'GET', '/production/work-orders')).workOrders).toEqual([])
    expect((await ok('otherSite', 'GET', '/production/work-orders/counts')).counts).toEqual({ draft: 0, released: 0, inProgress: 0, completed: 0, open: 0, late: 0, onHold: 0, atRisk: 0, waitingOnCustomer: 0, mine: 0 }) // B-PR-34: + atRisk, waitingOnCustomer; B-PR-42a: + mine
    expect((await ok('otherTenant', 'GET', '/production/work-orders?q=WO-00')).workOrders.map((row: Json) => row.id)).not.toContain(workOrder.id)
    expect((await refused('companyB', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: order.lineIds[0]! }] }, 404)).message).toBe('Sales order line not found.')
    expect((await refused('companyB', 'GET', `/production/work-orders/open-lines?salesOrderId=${order.orderId}`, undefined, 404)).message).toBe('Sales order not found.')
    for (const session of ['floor', 'partner', 'noWorkOrders']) {
      expect((await call(session, 'GET', url)).statusCode).toBe(403)
      expect((await call(session, 'GET', '/production/work-orders/counts')).statusCode).toBe(403)
      expect((await call(session, 'POST', `${url}/release`, {})).statusCode).toBe(403)
    }
    expect((await call('viewer', 'POST', `${url}/release`, {})).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
  })

  it("lets a floor device read its own site's work orders through row-level security, and change none", async () => {
    const floor = (siteId: string) => ({ audience: 'floor' as const, tenantId: A.tenant, actorId: newId(), siteId })
    const seen = await database.withScope(floor(A.siteA1), (client) => client.workOrder.findMany({ select: { id: true, siteId: true } }))
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((row) => row.siteId === A.siteA1)).toBe(true)
    expect(seen.map((row) => row.id)).toContain(A.seededWorkOrder)
    expect(await database.withScope(floor(A.siteB1), (client) => client.workOrder.count({ where: { siteId: A.siteA1 } }))).toBe(0)
    await expect(database.withScope(floor(A.siteA1), (client) => client.workOrder.updateMany({ where: { id: A.seededWorkOrder }, data: { priority: 9 } }))).rejects.toThrow(/permission denied/)
    await expect(database.withScope(floor(A.siteA1), (client) => client.workOrderSize.deleteMany({ where: { workOrderId: A.seededWorkOrder } }))).rejects.toThrow(/permission denied/)
  })
})

describe('the first work starts the work order once (the worker, B-W1-39)', () => {
  it('two first works handled at once (two issues in one worker batch): one start, the other answers from its receipt', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    expect((await release(workOrder.id)).statusCode).toBe(200)
    const system = () => callerFor(database, systemContext(A.tenant, newId()))
    // Different causes, one start key: neither is refused as a reused Idempotency-Key (the worker would retry it).
    const answers = await Promise.all([startOnFirstWork(system(), workOrder.id, { what: 'the issue A' }), startOnFirstWork(system(), workOrder.id, { what: 'the issue B' })])
    expect(answers.every((answer) => typeof answer.started === 'boolean')).toBe(true)
    expect(answers.some((answer) => answer.started)).toBe(true)
    expect(await admin(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [workOrder.id])).toEqual([{ status: 'IN_PROGRESS' }])
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.start'`, [workOrder.id])).toEqual([{ n: 1 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'workorder.status_changed' AND subject = $1 AND payload->>'to' = 'IN_PROGRESS'`, [workOrder.id])).toEqual([{ n: 1 }])
    // A later first work (a third issue) changes nothing.
    expect((await startOnFirstWork(system(), workOrder.id, { what: 'the issue C' })).started).toBe(false)
  })
})

describe('releases at once take their turns (one transaction each, the site release lock)', () => {
  it('releases one work order once when two releases of it race', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    const answers = await Promise.all([release(workOrder.id), release(workOrder.id)])
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
    expect(await admin(`SELECT count(*)::int AS n FROM "NumberAllocation" WHERE "recordId" = $1 AND kind = 'BATCH'`, [workOrder.id])).toEqual([{ n: 1 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "WorkOrderOperation" WHERE "workOrderId" = $1`, [workOrder.id])).toEqual([{ n: 4 }])
  })

  it('releases one of two work orders of one order racing for leather enough for one, and refuses the other short', async () => {
    const order = await salesOrder({ companyId: A.companyB, siteId: A.siteB1, lines: [{ colour: 'BLK', sizes: { '50': 2, '52': 2 } }] })
    const line = order.lineIds[0]!
    // 96.32 ft² and 100.8 ft²: each fits in B1's 150 ft², both do not.
    const first = (await create([{ salesOrderLineId: line, sizes: [{ size: '50', quantity: 2 }] }])).workOrder
    const second = (await create([{ salesOrderLineId: line, sizes: [{ size: '52', quantity: 2 }] }])).workOrder
    expect(first).toMatchObject({ number: 'WO-00001', siteId: A.siteB1, companyId: A.companyB })
    expect((await releaseCheck(first.id)).releasable).toBe(true)
    expect((await releaseCheck(second.id)).releasable).toBe(true)
    const answers = await Promise.all([release(first.id), release(second.id)])
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
    const refusal = answers.find((answer) => answer.statusCode === 409)!.json().error
    expect(refusal.message).toMatch(/\(material\)/)
    expect(refusal.issues[0].message).toMatch(/^SEED-LEA-100 BLK: (96.32|100.8) ft² needed, 150 usable on hand and (100.8|96.32) promised to other released work orders/)
    const won = answers.find((answer) => answer.statusCode === 200)!.json().workOrder
    expect(won.batchNumber).toBe('BB-00001')
  })
})

// ── B-SA-040 (sales page plan, lead pick R1): "Lower to the order" ──
describe('Lower to the order: a released work order goes down to its order, never below what is cut (B-SA-040)', () => {
  /** The trigger-free insert of a row the test plants (a bundle, a cut order and its line, a reservation). */
  async function force(sql: string, values: unknown[] = []): Promise<void> {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  const lower = (workOrderId: string, body: Json, session = 'planner') => call(session, 'POST', `/production/work-orders/${workOrderId}/lower-to-order`, body)
  const cellOf = (workOrder: Json, size: string): Json => (workOrder.cells as Json[]).find((cell) => cell.size === size)!
  /** A RELEASED work order of one black line of these sizes. */
  async function released(sizes: Record<string, number>) {
    const { order, workOrder } = await draft([{ colour: 'BLK', sizes }])
    const response = await release(workOrder.id)
    expect(response.statusCode, response.body).toBe(200)
    return { order, workOrder: response.json().workOrder as Json }
  }
  const materialsOf = (cellId: string) => admin(`SELECT "itemId", quantity::text AS q, "baseQuantity"::text AS b FROM "WorkOrderMaterial" WHERE "workOrderSizeId" = $1 ORDER BY "itemId", quantity`, [cellId])

  it('lowers a released cell to the figure asked: its planned materials follow, the traveller is marked for a reprint, audited and announced', async () => {
    const { order, workOrder } = await released({ '50': 1, '52': 4 })
    const cell = cellOf(workOrder, '52')
    expect((await materialsOf(cell.id)).filter((row) => row.itemId === A.leather).map((row) => row.q)).toEqual(['201.6000'])
    const answer = await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, { version: workOrder.version, cells: [{ workOrderSizeId: cell.id, quantity: 3 }], reason: 'The customer ordered 3' })
    expect(answer.lowered.cells).toEqual([
      { workOrderSizeId: cell.id, salesOrderLineId: order.lineIds[0], size: '52', asked: 3, from: 4, to: 3, alreadyCut: 0, removed: false, words: { en: 'Lowered to the order: 52 4 → 3', it: "Ridotto all'ordine: 52 4 → 3" } },
    ])
    expect(answer.lowered.reprint).toEqual({ traveller: true, words: { en: 'Print the traveller again: its quantities changed.', it: 'Ristampa il foglio di lavorazione: le quantità sono cambiate.' } })
    expect(answer.workOrder).toMatchObject({ status: 'RELEASED', version: workOrder.version + 1 })
    expect(cellOf(answer.workOrder, '52').quantity).toBe(3)
    // 201.6 ft² for 4 → 151.2 ft² for 3 (scaled, rounded up once); the other materials follow too.
    const after = await materialsOf(cell.id)
    expect(after.filter((row) => row.itemId === A.leather).map((row) => row.q)).toEqual(['151.2000'])
    expect(answer.lowered.materials.lowered).toBe(after.length)
    const [audit] = await admin(`SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.lowerToOrder'`, [workOrder.id])
    expect(audit).toMatchObject({ reason: 'The customer ordered 3', after: { travellerReprint: true, cells: [{ cellId: cell.id, asked: 3, from: 4, to: 3, alreadyCut: 0 }] } })
    expect(await admin(`SELECT payload->'changes' AS changes, payload->>'partyId' AS "partyId" FROM "OutboxEvent" WHERE type = 'workorder.changed' AND subject = $1`, [workOrder.id])).toEqual([{ changes: ['cells'], partyId: A.brand }])
    // An old version is a conflict, never an overwrite.
    expect((await lower(workOrder.id, { version: workOrder.version, cells: [{ workOrderSizeId: cell.id, quantity: 2 }] })).statusCode).toBe(409)
  })

  it('lowers an in-progress cell only to what is already cut (the database floor, read with SELECT), and says so', async () => {
    const { workOrder } = await released({ '52': 4 })
    const url = `/production/work-orders/${workOrder.id}`
    const started = (await ok('planner', 'POST', `${url}/start`, {})).workOrder
    const cell = cellOf(started, '52')
    await force(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity) VALUES ($1, $2, $3, $4, $5, $6, 3)`, [newId(), A.tenant, A.siteA1, workOrder.id, cell.id, `T-${run}-SA040-BN`])
    const answer = await ok('planner', 'POST', `${url}/lower-to-order`, { version: started.version, cells: [{ workOrderSizeId: cell.id, quantity: 1 }] })
    expect(answer.lowered.cells[0]).toMatchObject({ asked: 1, from: 4, to: 3, alreadyCut: 3, removed: false, words: { en: 'Already cut: 3', it: 'Già tagliati: 3' } })
    expect(cellOf(answer.workOrder, '52').quantity).toBe(3)
    // The database holds the same floor for every login: never below what is cut, never up.
    await expect(asOffice((tx) => tx.workOrderSize.update({ where: { id: cell.id }, data: { quantity: 2, version: { increment: 1 } } }))).rejects.toThrow(/goes down only to what is already cut, bundled or on a cut order \(3\)/)
    await expect(asOffice((tx) => tx.workOrderSize.update({ where: { id: cell.id }, data: { quantity: 4, version: { increment: 1 } } }))).rejects.toThrow(/frozen/)
    // A raise is not lowering: MAKE_MORE (a DRAFT's cells, or a new DRAFT).
    const raise = await refused('planner', 'POST', `${url}/lower-to-order`, { cells: [{ workOrderSizeId: cell.id, quantity: 5 }] }, 409)
    expect(raise.issues).toMatchObject([{ path: 'refusal/ONLY_LOWERS', message: 'Lower to the order only lowers: size 52 makes 3, 5 asked. To make more, propose making more.' }])
  })

  it('removes a size nothing of which is cut (a cancelled size), with its planned materials', async () => {
    const { workOrder } = await released({ '50': 1, '52': 2 })
    const cell = cellOf(workOrder, '50')
    const answer = await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, { cells: [{ workOrderSizeId: cell.id, quantity: 0 }] })
    expect(answer.lowered.cells[0]).toMatchObject({ size: '50', from: 1, to: 0, removed: true })
    expect((answer.workOrder.cells as Json[]).map((entry) => entry.size)).toEqual(['52'])
    expect(await materialsOf(cell.id)).toEqual([])
    expect(answer.lowered.materials.removed).toBeGreaterThan(0)
  })

  it("refuses a cut order already fixed for the cell in words; a leather one still planned follows the cell down", async () => {
    const { workOrder } = await released({ '52': 4 })
    const cell = cellOf(workOrder, '52')
    const cutOrderId = newId()
    const number = `T-${run}-CO-SA040`
    await force(
      `INSERT INTO "CutOrder" (id, "tenantId", "companyId", "siteId", number, kind, "itemId", "itemColourId", status, "releasedAt") VALUES ($1, $2, $3, $4, $5, 'LEATHER', $6, $7, 'RELEASED', now())`,
      [cutOrderId, A.tenant, A.companyA, A.siteA1, number, A.leather, A.leatherBLK],
    )
    const lineId = newId()
    await force(`INSERT INTO "CutOrderLine" (id, "tenantId", "siteId", "cutOrderId", seq, "workOrderId", "workOrderSizeId", quantity) VALUES ($1, $2, $3, $4, 10, $5, $6, 4)`, [lineId, A.tenant, A.siteA1, cutOrderId, workOrder.id, cell.id])
    const fixed = await refused('planner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, { cells: [{ workOrderSizeId: cell.id, quantity: 2 }] }, 409)
    expect(fixed).toMatchObject({ message: `Re-plan the lay of ${number} first`, issues: [{ path: 'refusal/REPLAN_LAY', message: `Re-plan the lay of ${number} first` }] })
    expect((await admin(`SELECT quantity FROM "WorkOrderSize" WHERE id = $1`, [cell.id]))[0]).toEqual({ quantity: 4 })
    // Back to planning: the leather cut order follows the cell down (its line to 2), and is announced.
    await force(`UPDATE "CutOrder" SET status = 'PLANNED', "releasedAt" = NULL WHERE id = $1`, [cutOrderId])
    const answer = await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, { cells: [{ workOrderSizeId: cell.id, quantity: 2 }] })
    expect(answer.lowered.cutOrders).toEqual([{ cutOrderId, number, lineId, from: 4, to: 2 }])
    expect(answer.lowered.cells[0]).toMatchObject({ from: 4, to: 2, alreadyCut: 2 })
    expect(await admin(`SELECT quantity FROM "CutOrderLine" WHERE id = $1`, [lineId])).toEqual([{ quantity: 2 }])
    expect(await admin(`SELECT payload->>'change' AS change FROM "OutboxEvent" WHERE type = 'cut_order.changed' AND subject = $1`, [cutOrderId])).toEqual([{ change: 'PLAN_CHANGED' }])
  })

  it("lets the work order's reservations follow its planned need down, never below what was issued", async () => {
    const { workOrder } = await released({ '52': 4 })
    const cell = cellOf(workOrder, '52')
    const [lining] = await admin(`SELECT sum("baseQuantity")::text AS need, min("itemColourId"::text) AS colour FROM "WorkOrderMaterial" WHERE "workOrderId" = $1 AND "itemId" = $2`, [workOrder.id, A.lining])
    const reservationId = newId()
    await force(
      `INSERT INTO "Reservation" (id, "tenantId", "companyId", "siteId", kind, "itemId", "itemColourId", quantity, "workOrderId", status) VALUES ($1, $2, $3, $4, 'QUANTITY', $5, $6, $7, $8, 'ACTIVE')`,
      [reservationId, A.tenant, A.companyA, A.siteA1, A.lining, lining!.colour, lining!.need, workOrder.id],
    )
    const answer = await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, { cells: [{ workOrderSizeId: cell.id, quantity: 2 }] })
    expect(answer.lowered.reservations).toEqual({ lowered: 1, released: 0, issued: 0 })
    const [need] = await admin(`SELECT sum("baseQuantity")::text AS need FROM "WorkOrderMaterial" WHERE "workOrderId" = $1 AND "itemId" = $2`, [workOrder.id, A.lining])
    expect(await admin(`SELECT quantity::text AS q, status::text AS status FROM "Reservation" WHERE id = $1`, [reservationId])).toEqual([{ q: need!.need, status: 'ACTIVE' }])
  })

  it('keeps the wall: another customer is not found, a draft keeps its own command, the viewer may not lower', async () => {
    const { workOrder } = await released({ '52': 2 })
    const cell = cellOf(workOrder, '52')
    // A planner limited to another customer (Brand Beta) reaches nothing of this customer's work order: 404 as an unknown id.
    SESSIONS.betaPlanner = office(A.tenant, [{ permissions: ALL, companies: 'all', sites: 'all', parties: [newId()] }])
    const body = { cells: [{ workOrderSizeId: cell.id, quantity: 1 }] }
    expect((await refused('betaPlanner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, body, 404)).message).toBe('Work order not found.')
    expect((await refused('betaPlanner', 'POST', `/production/work-orders/${newId()}/lower-to-order`, body, 404)).message).toBe('Work order not found.')
    expect((await call('viewer', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, body)).statusCode).toBe(403)
    for (const session of ['floor', 'partner']) expect((await call(session, 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, body)).statusCode).toBe(403)
    const { workOrder: draftOne } = await draft([{ colour: 'BLK', sizes: { '52': 2 } }])
    const refusal = await refused('planner', 'POST', `/production/work-orders/${draftOne.id}/lower-to-order`, { cells: [{ workOrderSizeId: draftOne.cells[0].id, quantity: 1 }] }, 409)
    expect(refusal.issues[0].path).toBe('refusal/DRAFT')
    expect((await admin(`SELECT quantity FROM "WorkOrderSize" WHERE id = $1`, [cell.id]))[0]).toEqual({ quantity: 2 })
  })
})
// ── end B-SA-040 ──

// ── B-OP-024 (order page plan N1; review R-16): a work order's cancel check, and no cancel of cut pieces ──
describe('B-OP-024: what a cancel would meet, and a work order with cut pieces asks why it is cancelled anyway (owr-ov-b4, B33)', () => {
  /** The trigger-free insert of a row the test plants (a bundle: its pieces are cut). */
  async function force(sql: string, values: unknown[] = []): Promise<void> {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  const cancelCheckOf = (workOrderId: string, session = 'planner') => ok(session, 'GET', `/production/work-orders/${workOrderId}/cancel-check`)
  const words = (count: number) => `${count} pieces are in the works: lower the work order to these instead`

  it('a DRAFT: nothing cut, issued or at a workshop — it may be cancelled', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '52': 2 } }])
    expect(await cancelCheckOf(workOrder.id)).toEqual({ workOrderId: workOrder.id, number: workOrder.number, status: 'DRAFT', version: workOrder.version, cancellable: true, warning: null, cut: { pieces: 0, cells: [] }, issued: [], atWorkshop: [] })
  })

  it('the seeds\' WO-0001 (in progress): its cut pieces per cell and the leather issued to it; without a reason its cancel asks why, nothing moves', async () => {
    const check = await cancelCheckOf(A.seededWorkOrder)
    expect(check.cut.pieces).toBeGreaterThan(0)
    expect(check.cut.pieces).toBe((check.cut.cells as Json[]).reduce((sum, cell) => sum + cell.cut, 0))
    expect((check.cut.cells as Json[]).every((cell) => cell.cut > 0 && cell.cut <= cell.quantity)).toBe(true)
    expect(check).toMatchObject({ status: 'IN_PROGRESS', cancellable: true, warning: { en: words(check.cut.pieces), it: `${check.cut.pieces} pezzi sono già in lavorazione: riduci l'ordine di lavoro a questi` } })
    expect((check.issued as Json[]).find((row) => row.itemId === A.leather)).toMatchObject({ baseUom: expect.any(String), quantity: expect.stringMatching(/^[0-9.]+$/) })
    const refusal = await refused('planner', 'POST', `/production/work-orders/${A.seededWorkOrder}/cancel`, { version: check.version, reason: 'Made-up: not needed.' }, 409)
    expect(refusal).toMatchObject({ code: 'conflict', issues: [{ path: 'override/CUT_PIECES', message: words(check.cut.pieces) }] })
    expect((await admin(`SELECT status::text AS status, version FROM "WorkOrder" WHERE id = $1`, [A.seededWorkOrder]))[0]).toEqual({ status: 'IN_PROGRESS', version: check.version })
  })

  it('a released one with 3 pieces bundled asks why; with the reason it is cancelled anyway (owr-ov-b4, B33); with nothing cut it is cancelled as today', async () => {
    const cutOne = (await release((await draft([{ colour: 'BLK', sizes: { '52': 4 } }])).workOrder.id)).json().workOrder as Json
    await force(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity) VALUES ($1, $2, $3, $4, $5, $6, 3)`, [newId(), A.tenant, A.siteA1, cutOne.id, cutOne.cells[0].id, `T-${run}-OP024-BN`])
    const check = await cancelCheckOf(cutOne.id, 'viewer')
    expect(check).toMatchObject({ status: 'RELEASED', cancellable: true, warning: { en: words(3) }, cut: { pieces: 3, cells: [{ cellId: cutOne.cells[0].id, size: '52', quantity: 4, cut: 3 }] } })
    expect((await refused('planner', 'POST', `/production/work-orders/${cutOne.id}/cancel`, { reason: 'Made-up: not needed.' }, 409)).issues).toMatchObject([{ path: 'override/CUT_PIECES', message: words(3), words: { en: '3 pieces are in the works: lower the work order to these instead', it: "3 pezzi sono già in lavorazione: riduci l'ordine di lavoro a questi" } }])
    // A reason too short, or the code not named: still asked.
    await refused('planner', 'POST', `/production/work-orders/${cutOne.id}/cancel`, { reason: 'Made-up: not needed.', override: { reason: 'no', codes: ['CUT_PIECES'] } }, 400)
    await refused('planner', 'POST', `/production/work-orders/${cutOne.id}/cancel`, { reason: 'Made-up: not needed.', override: { reason: 'The customer dropped the colour (made up).', codes: ['NOT_FINISHED'] } }, 409)
    // owr-ov-b4 (B33): "Cancel anyway" — the reason on every audit row of the act; the cut pieces stay on the cancelled work order.
    const anyway = { reason: 'The customer dropped the colour; the 3 cut pieces stay as they are (made up).', codes: ['CUT_PIECES'] }
    expect((await ok('planner', 'POST', `/production/work-orders/${cutOne.id}/cancel`, { reason: 'Made-up: not needed.', override: anyway })).workOrder).toMatchObject({ status: 'CANCELLED' })
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND after->>'status' = 'CANCELLED'`, [cutOne.id])
    expect(audit!.after.overridden).toEqual(anyway)
    const free = (await release((await draft([{ colour: 'BLK', sizes: { '52': 1 } }])).workOrder.id)).json().workOrder as Json
    expect(await cancelCheckOf(free.id)).toMatchObject({ status: 'RELEASED', cancellable: true, warning: null, cut: { pieces: 0, cells: [] } })
    expect((await ok('planner', 'POST', `/production/work-orders/${free.id}/cancel`, { reason: 'Made-up: not needed.' })).workOrder).toMatchObject({ status: 'CANCELLED' })
    // A cancelled one takes no cancel any more (the machine's own words stay).
    expect(await cancelCheckOf(free.id)).toMatchObject({ status: 'CANCELLED', cancellable: false, warning: null })
  })

  it('the wall: another customer\'s work order is not found, as an unknown id; the floor and the portal are refused', async () => {
    SESSIONS.betaViewer = office(A.tenant, [{ permissions: ['workorders.view'], companies: 'all', sites: 'all', parties: [newId()] }])
    const walled = await refused('betaViewer', 'GET', `/production/work-orders/${A.seededWorkOrder}/cancel-check`, undefined, 404)
    const unknown = await refused('betaViewer', 'GET', `/production/work-orders/${newId()}/cancel-check`, undefined, 404)
    expect([walled.code, walled.message]).toEqual([unknown.code, unknown.message])
    expect(walled.message).toBe('Work order not found.')
    for (const session of ['floor', 'partner', 'noWorkOrders']) expect((await call(session, 'GET', `/production/work-orders/${A.seededWorkOrder}/cancel-check`)).statusCode).toBe(403)
  })
})
// ── end B-OP-024 ──

// ── owr-ov-b1 (design/finish-audit-2026-12-03 BLOCKS B14; the override kit) ──
/**
 * The Owner (2026-12-04): "in manufacturing, everything should be able to be overridden". A cell whose size the style no longer
 * offers (BLOCKS B14) is a stop the person who releases passes with a reason: the record's check marks it `overridable`, the release
 * answers 409 `override/SIZE_RANGE` without one and goes on with it, every audit row of the act keeping `after.overridden`. A stop
 * nobody passes beside it (no certificate covers size 54) still refuses as today. The size is taken out of the style's range with the
 * triggers off (a made-up fact, as a person narrowing the range after the order would); it goes back after each case.
 */
/** A made-up fact written with the triggers off (as a person or another module would): SQL as the database owner, replica role. */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}

/** owr-ov-b1: the style's range without `size` while `work` runs (a person narrowing the range after the order); it goes back after. */
async function withoutSize(size: string, work: () => Promise<void>) {
  const [style] = await admin<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [A.style])
  await replica(`UPDATE "Style" SET sizes = array_remove(sizes, $2) WHERE id = $1`, [A.style, size])
  try {
    await work()
  } finally {
    await replica(`UPDATE "Style" SET sizes = $2 WHERE id = $1`, [A.style, style!.sizes])
  }
}

describe('owr-ov-b1: a size no longer in the range is released with a reason; a hard stop beside it still refuses', () => {
  it('the check marks CELLS overridable; without a reason 409 override/SIZE_RANGE; with one released, the reason on the audit row', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    await withoutSize('50', async () => {
      const check = await releaseCheck(workOrder.id)
      expect(check.releasable).toBe(false)
      expect(checkOf(check, 'CELLS')).toMatchObject({ state: 'BLOCKED', overridable: true })
      // The earlier cases may have promised the leather: a short material keeps its own reason (the planner's), as today.
      const blocked = check.checks.filter((entry: Json) => entry.state === 'BLOCKED').map((entry: Json) => entry.code)
      expect(blocked.filter((code: string) => code !== 'MATERIAL')).toEqual(['CELLS'])
      const material = blocked.includes('MATERIAL') ? { materialOverride: { reason: 'Test: the leather comes on Monday' } } : {}
      const asked = await release(workOrder.id, material)
      expect(asked.statusCode, asked.body).toBe(409)
      expect(asked.json().error).toMatchObject({ code: 'conflict', issues: [{ path: 'override/SIZE_RANGE', message: expect.stringContaining('the size is not in the style') }] })
      expect((await release(workOrder.id, { ...material, override: { reason: 'no', codes: ['SIZE_RANGE'] } })).statusCode).toBe(400)
      // A code not named is refused as before.
      expect((await release(workOrder.id, { ...material, override: { reason: 'The customer asked for one more 50 (made up)', codes: ['BOM_GAP'] } })).json().error.issues).toMatchObject([{ path: 'override/SIZE_RANGE', message: expect.any(String) }])
      const reason = 'The customer asked for one more 50 (made up)'
      const done = await release(workOrder.id, { ...material, override: { reason, codes: ['SIZE_RANGE'] } })
      expect(done.statusCode, done.body).toBe(200)
      expect(done.json().workOrder.status).toBe('RELEASED')
      const [audit] = await admin(`SELECT reason, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [workOrder.id])
      expect(audit!.after.overridden).toEqual({ codes: ['SIZE_RANGE'], reason })
      expect(audit!.after.checks).toContainEqual({ code: 'CELLS', state: 'OVERRIDDEN' })
      // The row's reason is the material's when it asked one, else the override's.
      expect(audit!.reason).toBe(blocked.includes('MATERIAL') ? 'Test: the leather comes on Monday' : reason)
    })
  })

  it('a size out of the range beside a size no certificate covers: refused as today (invalid_state), the override changes nothing', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '52': 1, '54': 1 } }])
    await withoutSize('52', async () => {
      const check = await releaseCheck(workOrder.id)
      expect(checkOf(check, 'CELLS')).toMatchObject({ state: 'BLOCKED', overridable: true })
      expect(checkOf(check, 'CERTIFICATE')).toMatchObject({ state: 'BLOCKED', overridable: false })
      for (const body of [{}, { override: { reason: 'The customer asked for it (made up)', codes: ['SIZE_RANGE'] } }]) {
        const response = await release(workOrder.id, body)
        expect(response.statusCode, response.body).toBe(409)
        const error = response.json().error
        expect(error.code).toBe('invalid_state')
        expect(error.issues.map((issue: Json) => issue.path.split('/').at(-1))).toEqual(expect.arrayContaining(['certificate', 'size']))
      }
      expect((await admin(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [workOrder.id]))[0]).toEqual({ status: 'DRAFT' })
    })
  })
})
// ── end owr-ov-b1 ──

// ── owr-ov-b2 (design/finish-audit-2026-12-03 BLOCKS B10, B19, B32; the override kit) ──
/**
 * The Owner (2026-12-04): "in manufacturing, everything should be able to be overridden". B10: a revision that names no garment label
 * template — the work starts with a reason, no label frozen, the labels wait. B32: Complete with pieces not finished keeps the reason
 * given (the server completes it short as before). B19: the bulk release marks a row held only by stops a person may pass. Plenty of
 * made-up black leather first, so a short material (its own reason) never decides these cases.
 */
describe('owr-ov-b2: started without a label (B10), completed short (B32), passable rows in the bulk release (B19)', () => {
  beforeAll(async () => {
    await stockLot({ companyId: A.companyA, siteId: A.siteA1, locationId: A.binA1, itemId: A.leather, colourId: A.leatherBLK, quantity: '5000', uom: 'FT2', leather: 'PASS', code: `OWR-B2-${run}` })
  })
  const releasedOf = async (id: string) => (await admin<{ status: string; labelTemplateId: string | null }>(`SELECT status::text AS status, "labelTemplateId" FROM "WorkOrder" WHERE id = $1`, [id]))[0]!

  it('B10: the check marks LABEL_TEMPLATE overridable; 409 override/NO_LABEL; released with a reason and no label, the event says none', async () => {
    const [revision] = await admin<{ labelTemplateId: string | null }>(`SELECT "labelTemplateId" FROM "StyleRevision" WHERE id = $1`, [A.revision])
    await replica(`UPDATE "StyleRevision" SET "labelTemplateId" = NULL WHERE id = $1`, [A.revision])
    try {
      const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
      const check = await releaseCheck(workOrder.id)
      expect(checkOf(check, 'LABEL_TEMPLATE')).toMatchObject({ state: 'BLOCKED', overridable: true, problems: [{ path: 'checks/LABEL_TEMPLATE/none' }] })
      expect(check.checks.filter((entry: Json) => entry.state === 'BLOCKED').map((entry: Json) => entry.code)).toEqual(['LABEL_TEMPLATE'])
      const asked = await release(workOrder.id)
      expect(asked.statusCode, asked.body).toBe(409)
      expect(asked.json().error.issues).toMatchObject([{ path: 'override/NO_LABEL', message: expect.stringContaining('names no garment label template') }])
      const reason = 'The customer sends its own labels (made up)'
      const done = await release(workOrder.id, { override: { reason, codes: ['NO_LABEL'] } })
      expect(done.statusCode, done.body).toBe(200)
      expect(await releasedOf(workOrder.id)).toEqual({ status: 'RELEASED', labelTemplateId: null })
      const [event] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'workorder.released' AND subject = $1`, [workOrder.id])
      expect(event!.payload.labelTemplateId).toBeNull()
      const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [workOrder.id])
      expect(audit!.after.overridden).toEqual({ codes: ['NO_LABEL'], reason })
    } finally {
      await replica(`UPDATE "StyleRevision" SET "labelTemplateId" = $2 WHERE id = $1`, [A.revision, revision!.labelTemplateId])
    }
  })

  it('B32: Complete short keeps its reason (after.overridden NOT_FINISHED); without one it completes as before', async () => {
    const short = await draft([{ colour: 'BLK', sizes: { '52': 2 } }])
    const plain = await draft([{ colour: 'BLK', sizes: { '52': 1 } }])
    for (const one of [short, plain]) {
      expect((await release(one.workOrder.id)).statusCode).toBe(200)
      await ok('planner', 'POST', `/production/work-orders/${one.workOrder.id}/start`, {})
    }
    const reason = 'The customer takes the pieces made; the rest is cancelled on the order (made up)'
    expect((await ok('planner', 'POST', `/production/work-orders/${short.workOrder.id}/complete`, { override: { reason, codes: ['NOT_FINISHED'] } })).workOrder.status).toBe('COMPLETED')
    const [shortAudit] = await admin(`SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1 AND after->>'status' = 'COMPLETED'`, [short.workOrder.id])
    expect(shortAudit!.after.overridden).toEqual({ codes: ['NOT_FINISHED'], reason })
    expect(shortAudit!.reason).toBe(reason)
    expect((await ok('planner', 'POST', `/production/work-orders/${plain.workOrder.id}/complete`, {})).workOrder.status).toBe('COMPLETED')
    const [plainAudit] = await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND after->>'status' = 'COMPLETED'`, [plain.workOrder.id])
    expect(plainAudit!.after).not.toHaveProperty('overridden')
  })

  it('B19: the bulk release marks a row held only by passable stops `passable`; a hard stop beside it never', async () => {
    const passable = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    const hard = await draft([{ colour: 'BLK', sizes: { '50': 1, '54': 1 } }])
    await withoutSize('50', async () => {
      const preview = await ok('planner', 'POST', '/views/bulk/preview', { listKey: 'production.work-orders.release', ids: [passable.workOrder.id, hard.workOrder.id], changes: { status: 'RELEASED' } })
      const rowOf = (id: string): Json => (preview.rows as Json[]).find((row) => row.id === id)!
      expect(rowOf(passable.workOrder.id).refusal).toMatchObject({ code: 'held', reasons: ['CELLS'], passable: true })
      expect(rowOf(hard.workOrder.id).refusal).toMatchObject({ code: 'held', reasons: expect.arrayContaining(['CERTIFICATE', 'CELLS']) })
      expect(rowOf(hard.workOrder.id).refusal).not.toHaveProperty('passable')
      // "Release as is…" is the row's own release with the reason: done, as the record's.
      const done = await release(passable.workOrder.id, { override: { reason: 'The customer asked for one more 50 (made up)', codes: ['SIZE_RANGE'] } })
      expect(done.statusCode, done.body).toBe(200)
    })
  })
})
// ── end owr-ov-b2 ──

// ── owr-ov-b3 (design/finish-audit-2026-12-03 BLOCKS B9; the override kit) — LAST in this file: it releases SEED-JKT-01's revision ──
/**
 * The Owner (2026-12-04): "in manufacturing, everything should be able to be overridden" — the product's spec is still a draft (it lives
 * in the customer's PDF), so the release refused "Revision N is DRAFT". "Release revision N and start": a holder of product.bom.release
 * passes REVISION_DRAFT with a reason; the product's OWN release runs first in the same command (its checks, its "Release as is" stops
 * with the same reason for product.release.override), then the work order's. SEED-JKT-01 (the product seed: revision 1 DRAFT, Category
 * II PPE, no label) gets a made-up certificate first, so only the draft, its missing label and whatever the product's gate says remain.
 */
describe('owr-ov-b3: "Release revision N and start" — the DRAFT revision released first, then the work order (B9)', () => {
  const draftRevision = idOf(ns.a, 'product:revision:JKT-01:1')
  beforeAll(async () => {
    SESSIONS['keeper'] = office(A.tenant, [grant([...ALL, 'product.bom.view', 'product.bom.release', 'product.release.override'])])
    await asOffice(async (tx) => {
      const certificateId = newId()
      await tx.certificate.create({
        data: { id: certificateId, holderPartyId: A.brand, standard: 'EN 17092-3:2020', number: `TEST-CERT-B9-${run}`, notifiedBodyName: 'Made-up Notified Body', notifiedBodyNumber: '9999', modelReference: 'SEED-JKT-01', validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: new Date('2030-12-31T00:00:00.000Z'), status: 'VALID', statusChangedAt: new Date() },
        select: { id: true },
      })
      await tx.certificateCoverage.create({ data: { id: newId(), certificateId, styleId: A.otherStyle, sizes: ['50', '52', '54'] }, select: { id: true } })
    })
  })

  it("owr-s4-eb (BLOCKS E10): the revision's change order not yet approved is product.changes.override's to pass — a stop for the keeper, a warning for who holds it", async () => {
    // A made-up DRAFT change order proposing the draft (one atomic statement; SEED-JKT-01 is the tenant's, the order company A's).
    const eco = newId()
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "ChangeOrder" (id, "tenantId", "companyId", number, "styleId", "fromRevisionId", "toRevisionId", title, reason, status, "authorId")
        VALUES ('${eco}', '${A.tenant}', '${A.companyA}', 'ECO-E10-${run}', '${A.otherStyle}', '${draftRevision}', '${draftRevision}', 'Made-up: a new pocket', 'Made-up reason', 'DRAFT', '${newId()}');
    END $$`)
    SESSIONS['changer'] = office(A.tenant, [grant([...ALL, 'product.bom.view', 'product.bom.release', 'product.release.override', 'product.changes.override'])])
    try {
      const order = await salesOrder({ lines: [{ colour: 'BLK', sizes: { '50': 1 }, styleId: A.otherStyle, colourwayId: A.otherBlk }] })
      const { workOrder } = await create(order.lineIds.map((salesOrderLineId) => ({ salesOrderLineId })))
      await ok('planner', 'PATCH', `/production/work-orders/${workOrder.id}`, { styleRevisionId: draftRevision })
      /** Asks again with every code offered until the change order's stop shows (never passing it): that answer's issue paths. */
      const stopsFor = async (session: string): Promise<string[]> => {
        const codes = new Set<string>()
        let response = await release(workOrder.id, {}, session)
        for (let round = 0; round < 4 && response.statusCode === 409; round++) {
          const paths = (response.json().error.issues as Json[]).map((issue) => String(issue.path))
          if (paths.some((path) => path.endsWith('/CHANGE_ORDER_NOT_APPROVED'))) return paths
          for (const path of paths) if (path.startsWith('override/')) codes.add(path.slice('override/'.length))
          response = await release(workOrder.id, { override: { reason: 'Made-up: the customer waits for it', codes: [...codes] } }, session)
        }
        return [`status ${response.statusCode}: ${response.body}`]
      }
      expect(await stopsFor('keeper')).toContain('check/CHANGE_ORDER_NOT_APPROVED')
      const changer = await stopsFor('changer')
      expect(changer).toContain('override/CHANGE_ORDER_NOT_APPROVED')
      expect(changer.filter((path) => path.startsWith('check/'))).toEqual([])
    } finally {
      await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; DELETE FROM "ChangeOrder" WHERE id = '${eco}'; END $$`)
    }
    expect((await admin(`SELECT status::text AS status FROM "StyleRevision" WHERE id = $1`, [draftRevision]))[0]).toEqual({ status: 'DRAFT' })
  })

  it('the planner (no product.bom.release) is refused as today; the keeper is asked why, the revision is released, then the work order', async () => {
    const order = await salesOrder({ lines: [{ colour: 'BLK', sizes: { '50': 1 }, styleId: A.otherStyle, colourwayId: A.otherBlk }] })
    const { workOrder } = await create(order.lineIds.map((salesOrderLineId) => ({ salesOrderLineId })))
    await ok('planner', 'PATCH', `/production/work-orders/${workOrder.id}`, { styleRevisionId: draftRevision })
    // Without the product's right: the draft is a stop, as before.
    expect(checkOf(await releaseCheck(workOrder.id), 'REVISION')).toMatchObject({ state: 'BLOCKED', overridable: false, problems: [{ path: 'checks/REVISION/draft' }] })
    // With it: the draft may be released first.
    expect(checkOf(await releaseCheck(workOrder.id, 'keeper'), 'REVISION')).toMatchObject({ state: 'BLOCKED', overridable: true })
    const reason = 'The spec is the customer’s PDF; the draft goes as it is (made up)'
    const codes = new Set<string>()
    let response = await release(workOrder.id, {}, 'keeper')
    // The kit asks why (409 override/…), naming REVISION_DRAFT and every other stop to pass — the product's own after the first try.
    for (let round = 0; round < 3 && response.statusCode === 409; round++) {
      const issues = response.json().error.issues as Json[]
      expect(issues.every((issue) => String(issue.path).startsWith('override/')), JSON.stringify(issues)).toBe(true)
      for (const issue of issues) codes.add(String(issue.path).slice('override/'.length))
      expect(codes.has('REVISION_DRAFT')).toBe(true)
      response = await release(workOrder.id, { override: { reason, codes: [...codes] } }, 'keeper')
    }
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().workOrder).toMatchObject({ status: 'RELEASED', revision: { id: draftRevision, status: 'RELEASED' } })
    expect((await admin(`SELECT status::text AS status FROM "StyleRevision" WHERE id = $1`, [draftRevision]))[0]).toEqual({ status: 'RELEASED' })
    // The product's own release wrote its own rows and event; the work order's audit keeps the override.
    expect(await admin(`SELECT 1 FROM "OutboxEvent" WHERE type = 'style.revision_released' AND payload->>'revisionId' = $1`, [draftRevision])).toHaveLength(1)
    const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [workOrder.id])
    expect(audit!.after.overridden).toMatchObject({ codes: expect.arrayContaining(['REVISION_DRAFT']), reason })
  })
})
// ── end owr-ov-b3 ──

// ── owr-ov-bmig (design/finish-audit-2026-12-03 BLOCKS B10, B12, B41; the override kit + its database half) ──
/**
 * The database's release guard reads the same codes the release passes with a reason: a RETIRED label template (B10,
 * LABEL_RETIRED), a kind of work with no active work centre on the site — its steps left out of the work order (B12, NO_WORK_CENTRE).
 * B41 (a bug): a held work order's cells follow the status it was held from — a held released one is lowered to the order, a held
 * DRAFT's cells are set; the hold stays. Made-up holds, a retired label and an archived work centre are written with the triggers off.
 */
describe('owr-ov-bmig: a retired label (B10), a missing work centre (B12), a held work order changed (B41)', () => {
  beforeAll(async () => {
    await stockLot({ companyId: A.companyA, siteId: A.siteA1, locationId: A.binA1, itemId: A.leather, colourId: A.leatherBLK, quantity: '5000', uom: 'FT2', leather: 'PASS', code: `OWR-BMIG-${run}` })
  })
  const rowOf = async (id: string) => (await admin<{ status: string; labelTemplateId: string | null; heldFromStatus: string | null }>(`SELECT status::text AS status, "labelTemplateId", "heldFromStatus"::text AS "heldFromStatus" FROM "WorkOrder" WHERE id = $1`, [id]))[0]!
  const releaseAudit = async (id: string) => (await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [id]))[0]!

  it('B10: a RETIRED label template asks why (409 override/LABEL_RETIRED); with a reason the work order keeps it', async () => {
    await replica(`UPDATE "LabelTemplate" SET status = 'RETIRED' WHERE id = $1`, [A.label])
    try {
      const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
      expect(checkOf(await releaseCheck(workOrder.id), 'LABEL_TEMPLATE')).toMatchObject({ state: 'BLOCKED', overridable: true, problems: [{ path: 'checks/LABEL_TEMPLATE/retired' }] })
      const asked = await release(workOrder.id)
      expect(asked.statusCode, asked.body).toBe(409)
      expect(asked.json().error.issues).toMatchObject([{ path: 'override/LABEL_RETIRED', message: expect.stringContaining('is RETIRED; the release needs it ACTIVE') }])
      const reason = 'The retired label is the one the customer approved for this run (made up)'
      const done = await release(workOrder.id, { override: { reason, codes: ['LABEL_RETIRED'] } })
      expect(done.statusCode, done.body).toBe(200)
      expect(await rowOf(workOrder.id)).toMatchObject({ status: 'RELEASED', labelTemplateId: A.label })
      expect((await releaseAudit(workOrder.id)).after.overridden).toEqual({ codes: ['LABEL_RETIRED'], reason })
    } finally {
      await replica(`UPDATE "LabelTemplate" SET status = 'ACTIVE' WHERE id = $1`, [A.label])
    }
  })

  it('B12: no active PACKING work centre — with a reason the work order is released without that step', async () => {
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '50': 1 } }])
    await admin(`UPDATE "WorkCentre" SET status = 'ARCHIVED' WHERE id = $1`, [A.packA1])
    try {
      const reason = 'Packing is done by the customer this time (made up)'
      const done = await release(workOrder.id, { override: { reason, codes: ['NO_WORK_CENTRE'] } })
      expect(done.statusCode, done.body).toBe(200)
      expect((await rowOf(workOrder.id)).status).toBe('RELEASED')
      expect((await admin<{ routingSeq: number }>(`SELECT "routingSeq" FROM "WorkOrderOperation" WHERE "workOrderId" = $1 ORDER BY seq`, [workOrder.id])).map((op) => op.routingSeq)).toEqual([10, 20, 30])
      expect((await releaseAudit(workOrder.id)).after).toMatchObject({ operations: 3, overridden: { codes: ['NO_WORK_CENTRE'], reason } })
    } finally {
      await admin(`UPDATE "WorkCentre" SET status = 'ACTIVE' WHERE id = $1`, [A.packA1])
    }
  })

  it('B41: a held released work order is lowered to the order and a held DRAFT\'s cells are set; the hold stays', async () => {
    const hold = (id: string, from: string) => replica(`UPDATE "WorkOrder" SET status = 'ON_HOLD', "heldFromStatus" = $2::"WorkOrderStatus", "heldAt" = now(), "holdReason" = 'Customer pause (made up)' WHERE id = $1`, [id, from])
    // A released one, held: Lower to the order takes BLK 52 from 3 to 1.
    const { workOrder } = await draft([{ colour: 'BLK', sizes: { '52': 3 } }])
    expect((await release(workOrder.id)).statusCode).toBe(200)
    await hold(workOrder.id, 'RELEASED')
    const cell = (await admin<{ id: string }>(`SELECT id FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [workOrder.id]))[0]!
    const lowered = await call('planner', 'POST', `/production/work-orders/${workOrder.id}/lower-to-order`, { cells: [{ workOrderSizeId: cell.id, quantity: 1 }] })
    expect(lowered.statusCode, lowered.body).toBe(200)
    expect(await admin(`SELECT quantity FROM "WorkOrderSize" WHERE id = $1`, [cell.id])).toEqual([{ quantity: 1 }])
    expect(await rowOf(workOrder.id)).toMatchObject({ status: 'ON_HOLD', heldFromStatus: 'RELEASED' })
    // A DRAFT, held: its cells are set (BLK 52 from 2 to 1).
    const { workOrder: held } = await draft([{ colour: 'BLK', sizes: { '52': 2 } }])
    await hold(held.id, 'DRAFT')
    const [line] = await admin<{ salesOrderLineId: string; version: number }>(`SELECT c."salesOrderLineId", w.version FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c."workOrderId" = $1`, [held.id])
    const set = await call('planner', 'PUT', `/production/work-orders/${held.id}/cells`, { version: line!.version, cells: [{ salesOrderLineId: line!.salesOrderLineId, size: '52', quantity: 1 }] })
    expect(set.statusCode, set.body).toBe(200)
    expect(await admin(`SELECT quantity FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [held.id])).toEqual([{ quantity: 1 }])
    expect(await rowOf(held.id)).toMatchObject({ status: 'ON_HOLD', heldFromStatus: 'DRAFT' })
  })
})
// ── end owr-ov-bmig ──
