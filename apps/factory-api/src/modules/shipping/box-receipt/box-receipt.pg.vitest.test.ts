import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { labelContentsOf, readBench } from '../cartons/store'

/**
 * Boxes received one by one, the office's door, with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the
 * runtime login: row-level security, the column grants and the shipping guards are real) and the factory-db shipping seed — SEED-SH-0001
 * left in two labelled boxes (a black 50 in the first, a red 52 in the second), SEED-SH-0002 is being packed. Every name and number is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs box-receipt/box-receipt`.
 * The cases run in order on the one shipment: each starts where the one before left it.
 *
 *   lookup    the code of a label; a wrong code, another tenant's box: the same 404; no price, address or note in the answer
 *   received  one box with its person, a double press, two people at once, Undo; the last box delivers; a refusal in words
 *   arrived   through our warehouse: the last box arrives there; from Send on the boxes are open again and the last one delivers
 *   half      a box scanned in part at the bench: what is placed in it, as its label says
 *   refused   a reader, a shipment that has not left, a floor session
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seedA: ShippingSeed

const NS = 'box-receipt'
const A = { tenant: seedUuid(NS, 'tenant'), companyA: seedUuid(NS, 'company:A'), companyB: seedUuid(NS, 'company:B'), siteA1: seedUuid(NS, 'site:A1'), operator: seedUuid(NS, 'worker:A1:operator') }
const MANAGE: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.delivery.undo', 'orders.view']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const ANNA = newId()
const office = (grants: Grant[], tenantId = A.tenant, actorId = newId()): SessionContext => ({ audience: 'office', tenantId, actorId, grants })
const SESSIONS: Record<string, SessionContext> = {
  anna: office([grant(MANAGE)], A.tenant, ANNA),
  ugo: office([grant(MANAGE)]),
  reader: office([grant(['shipping.view'])]),
  companyB: office([grant(MANAGE, [A.companyB])]),
  otherTenant: office([grant(MANAGE)], newId()),
  floor: { audience: 'floor', tenantId: A.tenant, actorId: A.operator, siteId: A.siteA1, deviceId: newId(), grants: [grant(['shipping.pack'], [A.companyA])] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
/** Past the guards (the world's made-up facts only: never what the test then proves). */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(key ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
async function refusedFor(session: string, url: string, code: string): Promise<void> {
  const response = await call(session, 'POST', url, {})
  expect(response.statusCode, response.body).toBe(409)
  expect(response.json().error.issues[0].path).toBe(`refusal/${code}`)
}

const sh1 = () => seedA.shipmentId
const base = (shipmentId = sh1()) => `/shipping/shipments/${shipmentId}/boxes`
const boxes = (session = 'anna') => ok(session, 'GET', base())
const parcelOf = async (seq: number, shipmentId = sh1()): Promise<string> => (await admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1 AND seq = $2`, [shipmentId, seq]))[0]!.id
const statusOf = async (): Promise<string> => (await admin<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [sh1()]))[0]!.status
const receiptRows = (parcelId: string) => admin<{ code: string; by: string; source: string }>(`SELECT "carrierStatusCode" AS code, "createdById" AS by, source::text AS source FROM "TrackingEvent" WHERE "parcelId" = $1 AND source = 'MANUAL' ORDER BY "recordedAt", id`, [parcelId])
const tracking = () => ok('anna', 'GET', `/shipping/shipments/${sh1()}/tracking`)
const audits = async (action: string): Promise<Json[]> => (await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND action = $2 ORDER BY at, id`, [sh1(), action])).map((row) => row.after)
const receivedSeqs = (read: Json): number[] => (read.boxes as Json[]).filter((box) => box.received !== null).map((box) => box.seq)
const undoDelivery = () => ok('anna', 'POST', `/shipping/shipments/${sh1()}/undo-delivered`, { override: { reason: 'Test: a box was missing (made-up).', codes: ['DELIVERY_UNDO'] } })

beforeAll(async () => {
  db = await migratedDatabase('box_receipt')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  seedA = await seedShipping({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the box a label\'s code names', () => {
  it('its shipment, its number, its contents; any case; no price, address or note', async () => {
    const read = await ok('anna', 'GET', '/shipping/boxes/by-code?code=SEED-SH-0001-1')
    expect(read).toMatchObject({ number: 'SEED-SH-0001', seq: 1, company: { id: A.companyA }, alsoIn: [], boxes: { shipmentId: sh1(), state: 'ON_THE_WAY', received: 0, may: { receive: true, held: null, undoHeld: null } } })
    expect(read.boxes.boxes.map((box: Json) => [box.seq, box.pieces, box.received])).toEqual([[1, 1, null], [2, 1, null]])
    expect(read.boxes.boxes[0].contents[0].products[0].sizes).toEqual([{ size: '50', quantity: 1 }])
    expect(JSON.stringify(read)).not.toMatch(/price|freight|amount|shipTo|address|internalNote|hold/i)
    expect((await ok('reader', 'GET', '/shipping/boxes/by-code?code=seed-sh-0001-2')).seq).toBe(2)
  })

  it('a wrong code, a box number it has not, another company\'s and another tenant\'s reader: the same 404', async () => {
    const answers = await Promise.all([
      call('anna', 'GET', '/shipping/boxes/by-code?code=SEED-SH-9999-1'),
      call('anna', 'GET', '/shipping/boxes/by-code?code=SEED-SH-0001-9'),
      call('anna', 'GET', '/shipping/boxes/by-code?code=nothing'),
      call('companyB', 'GET', '/shipping/boxes/by-code?code=SEED-SH-0001-1'),
      call('otherTenant', 'GET', '/shipping/boxes/by-code?code=SEED-SH-0001-1'),
    ])
    expect(answers.map((answer) => [answer.statusCode, answer.json().error.message])).toEqual(answers.map(() => [404, 'No box with this code.']))
  })
})

describe('who may, and when', () => {
  it('a reader reads and may not press; the floor has neither; nothing is written', async () => {
    expect((await boxes('reader')).may.receive).toBe(false)
    expect((await call('reader', 'POST', `${base()}/${await parcelOf(1)}/received`, {})).statusCode).toBe(403)
    expect((await call('reader', 'POST', `${base()}/received`, {})).statusCode).toBe(403)
    expect([401, 403, 404]).toContain((await call('floor', 'GET', base())).statusCode)
    expect([401, 403, 404]).toContain((await call('floor', 'POST', `${base()}/${await parcelOf(1)}/received`, {}, newId())).statusCode)
    expect([401, 403, 404]).toContain((await call('floor', 'GET', '/shipping/boxes/by-code?code=SEED-SH-0001-1')).statusCode)
    expect(await receiptRows(await parcelOf(1))).toEqual([])
  })

  it('a shipment that has not left: NOT_LEFT, in the read and on the press', async () => {
    const draft = seedA.draftShipmentId
    expect((await ok('anna', 'GET', base(draft))).may).toEqual({ receive: true, held: 'NOT_LEFT', undoHeld: 'NOT_LEFT' })
    await refusedFor('anna', `${base(draft)}/${await parcelOf(1, draft)}/received`, 'NOT_LEFT')
    await refusedFor('anna', `${base(draft)}/received`, 'NOT_LEFT')
  })

  it('a box scanned in part at the bench: the garments placed in it, and the count of its printed label', async () => {
    const draft = seedA.draftShipmentId
    const [line] = await admin<{ id: string; quantity: number }>(`SELECT l.id, l.quantity FROM "ShipmentLine" l JOIN "Parcel" p ON p.id = l."parcelId" WHERE l."shipmentId" = $1 AND p.seq = 1`, [draft])
    const { id, quantity } = line!
    try {
      await force(`UPDATE "ShipmentLine" SET quantity = 3 WHERE id = $1`, [id])
      await force(
        `INSERT INTO "ParcelLine" ("id", "tenantId", "siteId", "partyId", "shipmentId", "parcelId", "shipmentLineId", "size", "quantity", "updatedAt")
         SELECT $2, "tenantId", "siteId", "partyId", "shipmentId", "parcelId", "id", "size", 1, now() FROM "ShipmentLine" WHERE id = $1`,
        [id, newId()],
      )
      const box = (await ok('anna', 'GET', base(draft))).boxes.find((entry: Json) => entry.seq === 1)
      const bench = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: ANNA }, (client) => client.$transaction((tx) => readBench(tx, draft)))
      const label = labelContentsOf(bench, box.parcelId)
      expect(bench.contents.reduce((sum, content) => sum + content.quantity, 0)).toBe(1)
      expect(box.pieces).toBe(3)
      expect(box.pieces).toBe(label.reduce((sum, content) => sum + content.quantity, 0))
      expect(box.contents[0].products[0].sizes).toEqual(label.map(({ size, quantity: count }) => ({ size, quantity: count })))
    } finally {
      await force(`DELETE FROM "ParcelLine" WHERE "shipmentLineId" = $1`, [id])
      await force(`UPDATE "ShipmentLine" SET quantity = $2 WHERE id = $1`, [id, quantity])
    }
  })

  it('a box of another shipment is no box of this one', async () => {
    expect((await call('anna', 'POST', `${base()}/${await parcelOf(1, seedA.draftShipmentId)}/received`, {})).statusCode).toBe(404)
  })
})

describe('received, undone, all received', () => {
  it('one box: who and when, one event, one audit row; the shipment stays on its way', async () => {
    const box = await parcelOf(1)
    const read = await ok('anna', 'POST', `${base()}/${box}/received`, {})
    expect(receivedSeqs(read)).toEqual([1])
    expect(read.boxes[0].received).toEqual({ at: expect.any(String), by: { name: null, factory: true } })
    expect(await receiptRows(box)).toEqual([{ code: 'BOX_RECEIVED', by: ANNA, source: 'MANUAL' }])
    expect(await audits('shipping.boxReceived')).toEqual([expect.objectContaining({ parcelId: box, box: 1, door: 'office' })])
    expect(await statusOf()).toBe('SHIPPED')
    expect(read.boxes.map((entry: Json) => entry.code)).toEqual(['SEED-SH-0001-1', 'SEED-SH-0001-2'])
  })

  it('the tracking read says the box apart: the carrier\'s status and its label stay the carrier\'s', async () => {
    const read = await tracking()
    expect(read.parcels.map((parcel: Json) => [parcel.seq, parcel.status, parcel.received])).toEqual([[1, 'LABEL_CREATED', true], [2, 'LABEL_CREATED', false]])
    expect(read).toMatchObject({ shipment: { status: 'SHIPPED' }, boxes: { state: 'ON_THE_WAY', received: 1, total: 2 }, problem: null })
    expect(read.events[0]).toMatchObject({ seq: 1, status: 'DELIVERED', carrierStatusCode: 'BOX_RECEIVED', source: 'MANUAL' })
  })

  it('pressed again, by another person: nothing is written, the first person and time stay', async () => {
    const box = await parcelOf(1)
    const before = (await boxes()).boxes[0].received
    expect((await ok('ugo', 'POST', `${base()}/${box}/received`, {})).boxes[0].received).toEqual(before)
    expect(await receiptRows(box)).toHaveLength(1)
  })

  it('Undo: the box is open again, the carrier\'s news stays; a second Undo writes nothing', async () => {
    const box = await parcelOf(1)
    expect(receivedSeqs(await ok('ugo', 'POST', `${base()}/${box}/received/undo`, {}))).toEqual([])
    expect(receivedSeqs(await ok('ugo', 'POST', `${base()}/${box}/received/undo`, {}))).toEqual([])
    expect((await receiptRows(box)).map((row) => row.code)).toEqual(['BOX_RECEIVED', 'BOX_RECEIVED_UNDONE'])
    expect(await admin(`SELECT status::text AS status FROM "TrackingEvent" WHERE "parcelId" = $1 ORDER BY "recordedAt" DESC, id DESC LIMIT 1`, [box])).toEqual([{ status: 'LABEL_CREATED' }])
    expect(await audits('shipping.boxReceivedUndone')).toHaveLength(1)
  })

  it('two people press the same box at once: both are answered 200, one receipt', async () => {
    const box = await parcelOf(1)
    const answers = await Promise.all(['anna', 'ugo'].map((session) => call(session, 'POST', `${base()}/${box}/received`, {})))
    expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200])
    expect((await receiptRows(box)).filter((row) => row.code === 'BOX_RECEIVED')).toHaveLength(2) // the first round's, and one of this press
    expect(receivedSeqs(await boxes())).toEqual([1])
  })

  it('"All received" takes only the box still to come, and delivers the shipment once', async () => {
    const first = (await boxes()).boxes[0].received
    const read = await ok('ugo', 'POST', `${base()}/received`, {})
    expect(read).toMatchObject({ state: 'DELIVERED', received: 2, may: { held: null, undoHeld: null } }) // their own press, for a minute
    expect(read.boxes[0].received).toEqual(first)
    expect(await statusOf()).toBe('DELIVERED')
    const whole = () => admin(`SELECT "deliveredAt" = "TrackingEvent"."recordedAt" AS same FROM "TrackingEvent" JOIN "Shipment" ON "Shipment".id = "shipmentId" WHERE "shipmentId" = $1 AND "carrierStatusCode" = 'ALL_BOXES_RECEIVED'`, [sh1()])
    expect(await whole()).toEqual([{ same: true }])
    await ok('ugo', 'POST', `${base()}/received`, {})
    expect(await whole()).toHaveLength(1)
  })

  it('a box of a shipment the boxes delivered, by another person: the delivery is undone first, which opens the last press again', async () => {
    // Who pressed takes the last box back with the delivery, for a minute; the box received before stays received.
    const back = await ok('ugo', 'POST', `${base()}/${await parcelOf(2)}/received/undo`, {})
    expect(back).toMatchObject({ state: 'ON_THE_WAY', received: 1 })
    expect(await statusOf()).toBe('SHIPPED')
    expect((await ok('ugo', 'POST', `${base()}/${await parcelOf(2)}/received`, {})).state).toBe('DELIVERED')
    expect((await ok('anna', 'GET', base())).may.undoHeld).toBe('DELIVERED')
    await refusedFor('anna', `${base()}/${await parcelOf(1)}/received/undo`, 'DELIVERED')
    await undoDelivery()
    expect(await statusOf()).toBe('SHIPPED')
    expect(receivedSeqs(await boxes())).toEqual([1])
    // The box taken back leaves its own line and the labelled parcel's: the carrier's older news does not deliver it again.
    expect((await tracking()).parcels.map((parcel: Json) => [parcel.seq, parcel.status, parcel.received])).toEqual([[1, 'IN_TRANSIT', true], [2, 'IN_TRANSIT', false]])
    expect((await receiptRows(await parcelOf(2))).map((row) => String(row.code)).sort()).toEqual(['BOX_RECEIVED', 'BOX_RECEIVED', 'BOX_RECEIVED_UNDONE', 'BOX_RECEIVED_UNDONE', 'null', 'null'])
  })

  it('delivered already by the carrier: the boxes are still received and undone, the shipment stays delivered', async () => {
    await force(`UPDATE "Shipment" SET status = 'DELIVERED', "deliveredAt" = now() - interval '1 minute' WHERE id = $1`, [sh1()])
    const box = await parcelOf(2)
    expect(receivedSeqs(await ok('anna', 'POST', `${base()}/${box}/received`, {}))).toEqual([1, 2])
    expect(receivedSeqs(await ok('anna', 'POST', `${base()}/${box}/received/undo`, {}))).toEqual([1])
    expect(await statusOf()).toBe('DELIVERED')
    await force(`UPDATE "Shipment" SET status = 'SHIPPED', "deliveredAt" = NULL WHERE id = $1`, [sh1()])
    await ok('anna', 'POST', `${base()}/${await parcelOf(1)}/received/undo`, {})
  })
})

describe('through our warehouse first', () => {
  const leg = async () => (await admin<Json>(`SELECT "arrivedAt", "arrivedById", "forwardedAt" FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = $1`, [sh1()]))[0]!

  it('the last box arrives at our warehouse: the shipment is not delivered', async () => {
    const warehouse = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, address) VALUES ($1, $2, $3, 'SEED-WH3', 'Seed warehouse East', 'WAREHOUSE', jsonb_build_object('line1', 'Via Deposito 9', 'postalCode', '00000', 'city', 'Seedport', 'country', 'IT'))`, [warehouse, A.tenant, A.companyA])
    await admin(
      `INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "createdById") SELECT $1, s."tenantId", s."companyId", s."siteId", s."partyId", s.id, $2, $3 FROM "Shipment" s WHERE s.id = $4`,
      [newId(), warehouse, newId(), sh1()],
    )
    expect((await boxes()).state).toBe('TO_OUR_WAREHOUSE')
    await ok('anna', 'POST', `${base()}/${await parcelOf(1)}/received`, {})
    expect((await leg()).arrivedAt).toBeNull()
    const read = await ok('anna', 'POST', `${base()}/${await parcelOf(2)}/received`, {})
    expect(read).toMatchObject({ state: 'AT_OUR_WAREHOUSE', received: 2 })
    expect(await tracking()).toMatchObject({ shipment: { status: 'SHIPPED' }, boxes: { state: 'AT_OUR_WAREHOUSE', received: 2, total: 2 } })
    expect(await leg()).toMatchObject({ arrivedAt: expect.any(Date), arrivedById: ANNA, forwardedAt: null })
    expect(await statusOf()).toBe('SHIPPED')
    expect(await audits('shipping.warehouseLeg.arrived')).toHaveLength(1)
  })

  it('a box undone after it arrived: the arrival stays; received again, nothing arrives twice', async () => {
    const box = await parcelOf(2)
    expect(await ok('anna', 'POST', `${base()}/${box}/received/undo`, {})).toMatchObject({ state: 'AT_OUR_WAREHOUSE', received: 1 })
    await ok('anna', 'POST', `${base()}/${box}/received`, {})
    expect(await audits('shipping.warehouseLeg.arrived')).toHaveLength(1)
  })

  it('from Send on every box is open again; the last one delivers', async () => {
    await force(`UPDATE "ShipmentWarehouseLeg" SET "forwardedAt" = $3, "forwardedById" = $2 WHERE "shipmentId" = $1`, [sh1(), newId(), new Date()])
    expect(await boxes()).toMatchObject({ state: 'ON_THE_WAY', received: 0 })
    expect((await tracking()).boxes).toEqual({ state: 'ON_THE_WAY', received: 0, total: 2 })
    expect(await ok('anna', 'POST', `${base()}/received`, {})).toMatchObject({ state: 'DELIVERED', received: 2 })
    expect(await statusOf()).toBe('DELIVERED')
  })
})
