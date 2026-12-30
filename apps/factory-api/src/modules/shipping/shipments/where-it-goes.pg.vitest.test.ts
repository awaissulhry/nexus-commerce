import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Redis } from 'ioredis'
import { newId } from '@nexus/factory-domain/core/ids'
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import type { FactoryClient } from '@nexus/factory-db'
import { packagesWorld, type Json, type World } from '../packages/testing/world'
import { newLabelsOf } from '../warehouse-leg/new-labels'
import { customerAddressOf } from '../warehouse-leg/way'

/**
 * The first goods of a customer who had no address when the order was taken: the shipment asks where they go, by every way there is, and the orders
 * whose goods travel take that address. With the real routes on a real database. Made-up data.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
let partyId: string
const WAREHOUSE = newId()

const post = (url: string, body: Json = {}) => w.office('warehouse', 'POST', url, body)
const placeOf = async (order: string) => (await w.admin<Json>(`SELECT "shipTo" FROM "SalesOrder" WHERE id = $1`, [order]))[0]!.shipTo as Json | null
const places = async () => [(await placeOf(w.orders.alpha2))?.line1 ?? null, (await placeOf(w.orders.so2))?.line1 ?? null]
const storiesOf = (order: string) => w.admin<Json>(`SELECT after->>'addressId' AS address, reason FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'orders.changeShipTo'`, [order])
const linesOf = async (...of: readonly (readonly [line: string, quantity: number])[]) => Promise.all(of.map(async ([line, quantity]) => ({ workOrderSizeId: await w.release(line, '50', quantity), quantity })))

/** A delivery address of the customer, as somebody types it in the window. */
async function typed(line1: string, city = 'Milano', country = 'IT'): Promise<string> {
  const id = newId()
  await w.force(
    `INSERT INTO "PartyAddress" SELECT * FROM jsonb_populate_record(NULL::"PartyAddress", (SELECT to_jsonb(a) || jsonb_build_object('id', $1::uuid, 'line1', $3::text, 'city', $4::text, 'country', $5::text, 'postalCode', '80010', 'province', NULL, 'kinds', '["SHIP_TO"]'::jsonb, 'isDefaultBillTo', false, 'isDefaultShipTo', false, 'status', 'ACTIVE') FROM "PartyAddress" a WHERE a."partyId" = $2 LIMIT 1))`,
    [id, partyId, line1, city, country],
  )
  return id
}

/** The customer names somebody for the order: its goods go straight there. */
const straight = (order: string, lines = 'Via Privata 77') =>
  w.force(
    `INSERT INTO "OrderDeliverTo" (id, "tenantId", "partyId", "recordType", "recordId", name, lines, postcode, city, country, "createdById") SELECT $1, "tenantId", "partyId", 'SalesOrder', id, 'Made-up Rider', $3, '00100', 'Roma', 'IT', $1 FROM "SalesOrder" WHERE id = $2`,
    [newId(), order, lines],
  )

beforeAll(async () => {
  w = await packagesWorld('where-it-goes')
  partyId = (await w.admin<{ id: string }>(`SELECT "partyId" AS id FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2]))[0]!.id
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.force(
    `INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'WH-WHERE', 'name', 'Demo warehouse', 'kind', 'WAREHOUSE', 'address', '{"line1": "Demo Street 1", "postalCode": "20100", "city": "Milano", "province": "MI", "country": "IT"}'::jsonb) FROM "Site" s WHERE s."companyId" = $2 LIMIT 1))`,
    [WAREHOUSE, w.companyId],
  )
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'where-it-goes-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 120 WHERE "lineId" = ANY ($1::uuid[])`, [[...Object.values(w.lines.alpha2), ...Object.values(w.lines.so2)]])
  await w.admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [w.companyId])
  await w.filePapers()
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await w?.close()
  await redis?.cleanup()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

// Each begins with two orders that were taken before anybody knew where they go.
beforeEach(async () => {
  await w.force(`UPDATE "WorkOrderSize" SET "labelsCountedFrom" = '2100-01-01'`)
  await w.force(`UPDATE "SalesOrder" SET "shipTo" = 'null'::jsonb WHERE id = ANY ($1::uuid[])`, [[w.orders.alpha2, w.orders.so2]])
  await w.force(`DELETE FROM "AuditLog" WHERE action = 'orders.changeShipTo'`)
  await w.force(`DELETE FROM "OrderDeliverTo"`)
})

describe('an order whose delivery address is still to follow', () => {
  it('two of them in one shipment: the list offers it, the address is asked once, and both take it', async () => {
    const ready = await w.office('warehouse', 'GET', `/shipping/ready?salesOrderId=${w.orders.alpha2}&together=1`)
    expect(ready.status, ready.text).toBe(200)
    const lines = await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1])
    const body = { salesOrderId: w.orders.alpha2, salesOrderIds: [w.orders.alpha2, w.orders.so2], lines }
    const none = await post('/shipping/shipments', body)
    expect([none.status, none.body.error.issues[0].path]).toEqual([400, 'body/shipToAddressId'])
    const shipToAddressId = await typed('Via Prima 1')
    const made = await post('/shipping/shipments', { ...body, shipToAddressId })
    expect(made.status, made.text).toBe(201)
    expect(made.body.shipment.shipTo).toMatchObject({ line1: 'Via Prima 1' })
    expect(await places()).toEqual(['Via Prima 1', 'Via Prima 1'])
    for (const order of [w.orders.alpha2, w.orders.so2]) expect(await storiesOf(order)).toEqual([{ address: shipToAddressId, reason: 'Its first shipment says where it goes.' }])
  })

  it('it travels with an order that has its address, and takes that one; an order that has another address does not', async () => {
    const lines = await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1])
    const with2 = { salesOrderIds: [w.orders.alpha2, w.orders.so2], salesOrderId: w.orders.alpha2, lines }
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = '{"line1": "Via Sua 9", "postalCode": "20100", "city": "Milano", "country": "IT"}'::jsonb WHERE id = $1`, [w.orders.alpha2])
    const made = await post('/shipping/shipments', with2)
    expect(made.status, made.text).toBe(201)
    expect(await places()).toEqual(['Via Sua 9', 'Via Sua 9'])
    expect(await storiesOf(w.orders.alpha2)).toEqual([])
    // Put on a shipment that is there already: the same.
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = 'null'::jsonb WHERE id = $1`, [w.orders.so2])
    const alone = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: await linesOf([w.lines.alpha2.BLK, 1]) })
    expect(alone.status, alone.text).toBe(201)
    const more = await post(`/shipping/shipments/${alone.body.shipment.id}/lines`, { lines: await linesOf([w.lines.so2.BLK, 1]) })
    expect(more.status, more.text).toBeLessThan(300)
    expect(await places()).toEqual(['Via Sua 9', 'Via Sua 9'])
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = '{"line1": "Via Altra 3", "postalCode": "20100", "city": "Milano", "country": "IT"}'::jsonb WHERE id = $1`, [w.orders.so2])
    const other = await post('/shipping/shipments', { ...with2, lines: await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1]) })
    expect([other.status, other.body.error.message]).toEqual([409, expect.stringContaining('one shipment goes to one address')])
  })

  it('to our warehouse first: the address is asked at the start, the order takes it, and the goods go on to it', async () => {
    const lines = await linesOf([w.lines.alpha2.BLK, 1])
    const body = { salesOrderId: w.orders.alpha2, lines, destination: { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE } }
    const none = await post('/shipping/shipments', body)
    expect([none.status, none.body.error.issues[0].path]).toEqual([400, 'body/shipToAddressId'])
    const made = await post('/shipping/shipments', { ...body, shipToAddressId: await typed('Via Seconda 2') })
    expect(made.status, made.text).toBe(201)
    expect(made.body).toMatchObject({ leg: { warehouseSiteId: WAREHOUSE }, shipment: { shipToAddressId: null, shipTo: { line1: 'Demo Street 1' } } })
    expect((await placeOf(w.orders.alpha2))?.line1).toBe('Via Seconda 2')
    const id = made.body.shipment.id as string
    expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
    for (const [act, body] of [[`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, print: false }], [`/shipping/shipments/${id}/ship`], [`/shipping/shipments/${id}/arrived`], [`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null }]] as [string, Json?][]) {
      const done = await post(act, body)
      expect(done.status, `${act} ${done.text}`).toBeLessThan(300)
    }
    expect((await w.admin<Json>(`SELECT "sentTo" FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = $1`, [id]))[0]!.sentTo).toMatchObject({ line1: 'Via Seconda 2' })
    // An order that has its address names none here, as before.
    const again = await post('/shipping/shipments', { ...body, lines: await linesOf([w.lines.alpha2.BLK, 1]), shipToAddressId: await typed('Via Terza 3') })
    expect([again.status, again.body.error.message]).toEqual([400, expect.stringContaining('leave the delivery address out')])
  })

  it('goods that left from somewhere else say it as well', async () => {
    const [line] = await linesOf([w.lines.alpha2.BLK, 1])
    const [cell] = await w.admin<Json>(`SELECT "siteId" FROM "WorkOrderSize" WHERE id = $1`, [line!.workOrderSizeId])
    const gone = await post('/shipping/shipments/elsewhere', { salesOrderId: w.orders.alpha2, siteId: cell!.siteId, shipToAddressId: await typed('Via Quarta 4'), lines: [line], transportBy: 'RECIPIENT', ddtRequired: false, externalDdt: null, shippedAt: w.h.clock.now().toISOString() })
    expect(gone.status, gone.text).toBe(201)
    expect((await placeOf(w.orders.alpha2))?.line1).toBe('Via Quarta 4')
  })

  it('two shipments made at once: one address stands on the order, each shipment keeps its own', async () => {
    const [one, two] = [await typed('Via Quinta 5'), await typed('Via Sesta 6')]
    const [a, b] = [await linesOf([w.lines.alpha2.BLK, 1]), await linesOf([w.lines.alpha2.BLK, 1])]
    const made = await Promise.all([post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: a, shipToAddressId: one }), post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: b, shipToAddressId: two })])
    expect(made.map((answer) => answer.status)).toEqual([201, 201])
    expect(made.map((answer) => answer.body.shipment.shipTo.line1)).toEqual(['Via Quinta 5', 'Via Sesta 6'])
    expect(await storiesOf(w.orders.alpha2)).toHaveLength(1)
  })

  it('an address abroad that comes at the last moment asks for the same papers as one that was there from the first day', async () => {
    const through = async (late: boolean) => {
      const shipToAddressId = late ? await typed('Seed Street 1', 'Zürich', 'CH') : null
      await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, late ? 'null' : JSON.stringify({ line1: 'Seed Street 1', postalCode: '80010', city: 'Zürich', country: 'CH' })])
      const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: await linesOf([w.lines.alpha2.BLK, 2]), ...(shipToAddressId ? { shipToAddressId } : {}) })
      expect(made.status, made.text).toBe(201)
      const id = made.body.shipment.id as string
      const packed = await post(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, print: false })
      expect(packed.status, packed.text).toBe(200)
      const papers = (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/papers-needed`)).body
      const leaves = await post(`/shipping/shipments/${id}/ship`)
      return { customs: papers.customs, papers: papers.papers.map((paper: Json) => [paper.paper, paper.state]), leaves: [leaves.status, leaves.body.error?.issues?.map((issue: Json) => issue.path)] }
    }
    const early = await through(false)
    expect(early.customs).toMatchObject({ from: 'IT', to: 'CH', destination: 'EXPORT' })
    expect(await through(true)).toEqual(early)
  })

  it('an order that goes straight to somebody the customer named travels with no other, and never takes another address', async () => {
    const says = (answer: Json) => [answer.status, answer.body.error?.message]
    const no = [409, expect.stringContaining('goes straight to the person the customer named')]
    const both = async () => ({ salesOrderId: w.orders.alpha2, salesOrderIds: [w.orders.alpha2, w.orders.so2], lines: await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1]) })
    const alone = async (order = w.orders.alpha2, line = w.lines.alpha2.BLK) => ({ salesOrderId: order, lines: await linesOf([line, 1]) })
    const more = async (shipment: Json) => post(`/shipping/shipments/${shipment.body.shipment.id}/lines`, { lines: await linesOf([w.lines.so2.BLK, 1]) })
    const offered = async () => ((await w.office('warehouse', 'GET', `/shipping/ready?salesOrderId=${w.orders.alpha2}&together=1`)).body.orders as Json[]).find((order) => order.salesOrderId === w.orders.so2)?.shipsWith
    await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1])
    expect(await offered()).toMatchObject({ allowed: true })
    await straight(w.orders.so2)
    // The list does not offer it; and nobody puts it on a new shipment, or on one that is there already.
    expect(await offered()).toMatchObject({ allowed: false, code: 'SHIP_TO' })
    expect(says(await post('/shipping/shipments', { ...(await both()), shipToAddressId: await typed('Via Prima 1') }))).toEqual(no)
    const made = await post('/shipping/shipments', { ...(await alone()), shipToAddressId: await typed('Via Prima 1') })
    expect(made.status, made.text).toBe(201)
    expect(says(await more(made))).toEqual(no)
    // Nor by moving its goods over from a shipment of its own.
    const own = await post('/shipping/shipments', await alone(w.orders.so2, w.lines.so2.BLK))
    expect(own.status, own.text).toBe(201)
    expect(own.body.shipment.shipTo).toMatchObject({ line1: 'Via Privata 77' })
    const moved = await post(`/shipping/shipments/${own.body.shipment.id}/merge`, { version: own.body.shipment.version, intoShipmentId: made.body.shipment.id, intoVersion: made.body.shipment.version })
    expect(says(moved)).toEqual(no)
    // Also when it has the very address of the other one: its goods are for somebody else.
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = (SELECT "shipTo" FROM "SalesOrder" WHERE id = $1) WHERE id = $2`, [w.orders.alpha2, w.orders.so2])
    expect(says(await post('/shipping/shipments', await both()))).toEqual(no)
    // The other way round: nobody goes along with it, by our warehouse either.
    await w.force(`UPDATE "OrderDeliverTo" SET "recordId" = $1 WHERE "recordId" = $2`, [w.orders.alpha2, w.orders.so2])
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = 'null'::jsonb WHERE id = $1`, [w.orders.so2])
    for (const destination of [{ kind: 'CUSTOMER' }, { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE }]) {
      const first = await post('/shipping/shipments', { ...(await alone()), destination })
      expect(first.status, first.text).toBe(201)
      expect(says(await more(first))).toEqual([409, expect.stringContaining('has no delivery address yet: send it by itself')])
    }
    expect(await places()).toEqual(['Via Prima 1', null])
  })

  it('goods for somebody the customer named, by our warehouse first: from there they go on to that person, on every page, paper and label', async () => {
    const theirs = { line1: 'Via Sua 9', postalCode: '20100', city: 'Milano', country: 'IT' }
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, JSON.stringify(theirs)])
    await straight(w.orders.alpha2)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: await linesOf([w.lines.alpha2.BLK, 2]), destination: { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE } })
    expect(made.status, made.text).toBe(201)
    const id = made.body.shipment.id as string
    const step = async (act: string, body: Json = {}) => {
      const done = await post(act, body)
      expect(done.status, `${act} ${done.text}`).toBeLessThan(300)
      return done.body
    }
    await step(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, print: false })
    await step(`/shipping/shipments/${id}/ship`)
    await step(`/shipping/shipments/${id}/arrived`)
    // The note of the sale, and where one single piece of it may go: the first place offered.
    expect((await step(`/shipping/shipments/${id}/ddt/preview`, {})).draft.destination).toMatchObject({ name: 'Made-up Rider', line1: 'Via Privata 77', city: 'Roma' })
    const shipment = { id, salesOrderId: w.orders.alpha2 }
    const scoped = <T>(work: (client: FactoryClient) => Promise<T>) => w.h.database.withScope({ audience: 'office', tenantId: w.tenantId, actorId: newId() }, work)
    expect(await scoped((client) => customerAddressOf(client as never, shipment))).toMatchObject({ line1: 'Via Privata 77' })
    // The label on the box says our warehouse still: a new one is due, for that person.
    const due = async () => (await scoped((client) => newLabelsOf(client as never, [{ ...shipment, number: made.body.shipment.number }]))).get(id)!.map((box) => box.good)
    expect(await due()).toEqual([false])
    await step(`/shipping/shipments/${id}/ddt`, {})
    await step(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null })
    expect((await w.admin<Json>(`SELECT "sentTo" FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = $1`, [id]))[0]!.sentTo).toMatchObject({ name: 'Made-up Rider', line1: 'Via Privata 77' })
    // The order's own address is as it was.
    expect(await placeOf(w.orders.alpha2)).toMatchObject(theirs)
  })

  it('two orders of one address go to our warehouse together, also when the second is put on later; one of another address does not', async () => {
    const theirs = (line1: string) => JSON.stringify({ line1, postalCode: '20100', city: 'Milano', country: 'IT' })
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = ANY ($1::uuid[])`, [[w.orders.alpha2, w.orders.so2], theirs('Via Sua 9')])
    const destination = { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE }
    const both = async () => ({ salesOrderId: w.orders.alpha2, salesOrderIds: [w.orders.alpha2, w.orders.so2], lines: await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1]), destination })
    const made = await post('/shipping/shipments', await both())
    expect(made.status, made.text).toBe(201)
    const alone = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: await linesOf([w.lines.alpha2.BLK, 1]), destination })
    const more = async () => post(`/shipping/shipments/${alone.body.shipment.id}/lines`, { lines: await linesOf([w.lines.so2.BLK, 1]) })
    const put = await more()
    expect(put.status, put.text).toBeLessThan(300)
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.so2, theirs('Via Altra 3')])
    const other = await post('/shipping/shipments', await both())
    expect([other.status, other.body.error.message]).toEqual([409, expect.stringContaining('Via Altra 3')])
  })
  it('a person named for one of two orders never gets the goods of the other: none is put on, and what lies together is not sent on as one', async () => {
    const theirs = JSON.stringify({ line1: 'Via Sua 9', postalCode: '20100', city: 'Milano', country: 'IT' })
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = ANY ($1::uuid[])`, [[w.orders.alpha2, w.orders.so2], theirs])
    const warehouse = { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE }
    // The person was named first: the goods of the other order, of the very same address, are put on neither way.
    await straight(w.orders.alpha2)
    for (const destination of [{ kind: 'CUSTOMER' }, warehouse]) {
      const alone = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: await linesOf([w.lines.alpha2.BLK, 1]), destination })
      expect(alone.status, alone.text).toBe(201)
      const more = await post(`/shipping/shipments/${alone.body.shipment.id}/lines`, { lines: await linesOf([w.lines.so2.BLK, 1]) })
      expect([more.status, more.body.error?.message], destination.kind).toEqual([400, expect.stringContaining('one shipment goes to one address')])
      const offered = await w.office('warehouse', 'GET', `/shipping/shipments/${alone.body.shipment.id}/orders/candidates`)
      expect((offered.body.orders as Json[]).find((order) => order.salesOrderId === w.orders.so2)?.joinable, destination.kind).toMatchObject({ allowed: false, code: 'SHIP_TO' })
    }
    // Named after both were put together, for the first or for the second: the goods stay on the way they were put together for, and wait at our warehouse.
    for (const named of [w.orders.alpha2, w.orders.so2]) {
      await w.force(`DELETE FROM "OrderDeliverTo"`)
      const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, salesOrderIds: [w.orders.alpha2, w.orders.so2], lines: await linesOf([w.lines.alpha2.BLK, 1], [w.lines.so2.BLK, 1]), destination: warehouse })
      expect(made.status, made.text).toBe(201)
      const id = made.body.shipment.id as string
      await straight(named)
      for (const [act, body] of [[`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, print: false }], [`/shipping/shipments/${id}/ship`], [`/shipping/shipments/${id}/arrived`]] as const) {
        const done = await post(act, body)
        expect(done.status, `${act} ${done.text}`).toBeLessThan(300)
      }
      expect((await post(`/shipping/shipments/${id}/ddt/preview`, {})).body.draft.destination).toMatchObject({ line1: 'Via Sua 9' })
      const sent = await post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null })
      expect([sent.status, sent.body.error?.issues]).toEqual([409, [{ path: 'refusal/SEVERAL_WAYS', message: expect.stringContaining('send the pieces one by one'), words: { en: expect.any(String), it: expect.stringContaining('manda i capi uno per uno') } }]])
      expect((await w.admin<Json>(`SELECT "forwardedAt", "sentTo" FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = $1`, [id]))[0]).toEqual({ forwardedAt: null, sentTo: null })
      // Piece by piece both places are there to choose.
      const pieces = await w.office('warehouse', 'GET', `/shipping/shipments/${id}/warehouse-parts`)
      expect(pieces.status, pieces.text).toBe(200)
      expect((pieces.body.addresses as Json[]).map((address) => address.line1)).toEqual(expect.arrayContaining(['Via Sua 9', 'Via Privata 77']))
    }
  })
})
