import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { periodOfMonth } from '@nexus/factory-domain/accounting/periods'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { localFileStore } from '../../../adapters/local-files/local'
import { callerFor } from '../../../core/command'
import { createFilesRuntime, processFiles, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { systemContext } from '../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { readPeriodFacts } from '../../accounting/facts'
import { fromDdtsCandidates } from '../../invoicing/from-shipment/candidates'
import { createFromDdts } from '../../invoicing/from-shipment/draft'
import { shippedNotInvoiced } from '../../invoicing/from-shipment/queue'
import { createRun } from '../../invoicing/runs/runs'
import { datedFor } from '../../../platform/alerts/evaluators'
import { warehouseBoxes } from '../packages/pieces'
import { packagesWorld, type Json, type World } from '../packages/testing/world'
import { atWarehouseOf } from '../warehouse-leg/portal'
import { getExport } from '../customs/export'
import { customsFactsOf } from '../customs/facts'
import { makeCommercialInvoice } from '../customs/papers'
import { readPack } from '../broker-pack/pack'
import { packState } from '../shipment-pack/pack'
import { readShipment } from '../store'
import { partCustomsPaper, partPapers } from './papers'
import { pieceOnItsWay } from './store'

/**
 * One piece out of our warehouse, with the real routes on a real database (PostgreSQL 17, the runtime login, every guard): a box of three
 * lies in a made-up warehouse; one goes to one rider with its own note, the others stay; the last one ends the leg; every one comes back.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
const WAREHOUSE = newId()

type Session = 'warehouse' | 'sales' | 'reader' | 'betaOnly'
const post = (session: Session, url: string, body: Json = {}) => w.office(session, 'POST', url, body)
const get = (session: Session, url: string) => w.office(session, 'GET', url)
const parts = (id: string) => `/shipping/shipments/${id}/warehouse-parts`
const rider = (name: string, more: Json = {}) => ({ name, line1: 'Demo Lane 2', postalCode: '20121', city: 'Milano', country: 'IT', ...more })
const read = async (id: string): Promise<Json> => {
  const answer = await get('warehouse', parts(id))
  expect(answer.status, answer.text).toBe(200)
  return answer.body
}
const send = async (id: string, pieces: Json[], to: Json, more: Json = {}) => post('warehouse', parts(id), { pieces, to, transportBy: 'CARRIER', carrierName: 'Seed Courier', packages: 1, grossWeightKg: '1.5', ...more })
const refusal = (body: Json): string => body.error?.issues?.[0]?.path ?? JSON.stringify(body)
/** An office person with these rights, for what has no route of its own in this world. */
const person = (...permissions: Permission[]) => callerFor(w.h.database, { audience: 'office', tenantId: w.tenantId, actorId: newId(), requestId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })
const PRICE = 'money.price' as Permission
const notesToBill = async (): Promise<Json[]> => {
  return ((await shippedNotInvoiced(person('invoices.view', 'invoices.manage', PRICE), { partyId: w.alpha })) as unknown as Json).customers.flatMap((customer: Json) => customer.ddts)
}

/** Three garments of the customer's second order, left with the way to our warehouse, arrived there. */
async function boxInWarehouse(arrives = true, withNote = true): Promise<string> {
  const cells = [await w.release(w.lines.alpha2.BLK, '50', 2), await w.release(w.lines.alpha2.RED, '52', 1)]
  const made = await post('warehouse', '/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cells[0]!, quantity: 2 }, { workOrderSizeId: cells[1]!, quantity: 1 }], destination: { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE } })
  expect(made.status, made.text).toBe(201)
  const id = made.body.shipment.id as string
  if (!withNote) expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
  const left = await post('warehouse', `/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '6' }], transport: { kind: 'OUR_DRIVER' }, leaves: true })
  expect(left.status, left.text).toBe(200)
  if (arrives) expect((await post('warehouse', `/shipping/shipments/${id}/arrived`)).status).toBe(200)
  return id
}

beforeAll(async () => {
  w = await packagesWorld('warehouse-parts')
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
  await w.force(`INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'WH-DEMO', 'name', 'Demo warehouse', 'kind', 'WAREHOUSE', 'address', '{"line1": "Demo Street 9", "postalCode": "20100", "city": "Milano", "country": "IT"}'::jsonb) FROM "Site" s WHERE s.id = $2))`, [WAREHOUSE, w.siteId])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'warehouse-parts-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 40 WHERE "lineId" = ANY ($1::uuid[])`, [Object.values(w.lines.alpha2)])
  await w.admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [w.companyId])
  await w.filePapers()
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await w?.close()
  await redis?.cleanup()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('one piece to one rider, the others stay', () => {
  let id: string
  let first: Json

  it('nothing leaves before it arrived there; then the window knows the pieces, the address and a weight to propose', async () => {
    const away = await boxInWarehouse(false)
    expect((await read(away)).held?.code).toBe('NOT_THERE')
    expect((await post('warehouse', `/shipping/shipments/${away}/arrived`)).status).toBe(200)
    id = away
    const view = await read(id)
    expect(view).toMatchObject({ left: 3, held: null, may: true, note: true, boxGrams: 6000, warehouse: { name: 'Demo warehouse', city: 'Milano' }, customs: { from: 'IT', by: 'AGENT' }, parts: [] })
    expect(view.goods.map((row: Json) => row.left).sort()).toEqual([1, 2])
    expect(view.addresses.length).toBeGreaterThan(0)
  })

  it('goes with its own delivery note: a sale from the warehouse, to the rider, with that piece only', async () => {
    const goods = (await read(id)).goods as Json[]
    const pair = goods.find((row) => row.left === 2)!
    const sent = await send(id, [{ shipmentLineId: pair.shipmentLineId, quantity: 1 }], rider('Made-up Rider'), { trackingNumber: 'SEED-1' })
    expect(sent.status, sent.text).toBe(201)
    expect(sent.body).toMatchObject({ seq: 1, pieces: 1, left: 2, notePrinted: true })
    first = sent.body
    const [note] = await w.admin<Json>(`SELECT d.reason::text AS reason, d."siteId"::text AS site, d."shipmentId", d.lines, d.destination, d.recipient, d.remarks, p.id::text AS part FROM "Ddt" d JOIN "ShipmentWarehousePart" p ON p."ddtId" = d.id WHERE d.number = $1`, [sent.body.note])
    expect(note).toMatchObject({ reason: 'SALE', site: WAREHOUSE, shipmentId: null, part: first.partId, destination: { name: 'Made-up Rider', city: 'Milano' } })
    expect(note!.lines).toHaveLength(1)
    expect(note!.lines[0]).toMatchObject({ quantity: '1' })
    expect(note!.remarks).toContain('Demo warehouse')
    const view = await read(id)
    expect(view.left).toBe(2)
    expect(view.parts).toEqual([expect.objectContaining({ seq: 1, trackingNumber: 'SEED-1', carrierName: 'Seed Courier', note: expect.objectContaining({ live: true }), back: null })])
  })

  it('every other door knows it: the rest counts, "Send on" and a note for the whole are over, no package takes the box whole', async () => {
    const places = await get('warehouse', '/shipping/our-warehouses')
    expect(places.body.warehouses.find((row: Json) => row.siteId === WAREHOUSE).atWarehouse.find((row: Json) => row.shipmentId === id).pieces).toBe(2)
    const legs = (await get('warehouse', `/shipping/warehouse-legs?salesOrderId=${w.orders.alpha2}`)).body.legs as Json[]
    expect(legs.find((leg) => leg.shipmentId === id)).toMatchObject({ gone: 1, may: { sendOn: false } })
    expect(refusal((await post('warehouse', `/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null })).body)).toBe('refusal/PARTS_LEFT')
    expect(refusal((await post('warehouse', `/shipping/shipments/${id}/ddt`, {})).body)).toBe('refusal/PARTS_LEFT')
    const boxes = await person().withClient((client) => warehouseBoxes(client, { companyId: w.companyId, partyId: w.alpha }, []))
    expect(boxes.map((box) => box.shipmentId)).not.toContain(id)
  })

  it('the shipment stays whole for the order; only the piece that left is to be invoiced', async () => {
    const [counts] = await w.admin<Json>(`SELECT sum(l.quantity)::int AS garments, s.status::text AS status FROM "Shipment" s JOIN "ShipmentLine" l ON l."shipmentId" = s.id WHERE s.id = $1 GROUP BY s.id`, [id])
    expect(counts).toEqual({ garments: 3, status: 'SHIPPED' })
    const mine = (await notesToBill()).filter((note) => note.shipmentId === id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ number: first.note, lines: [expect.objectContaining({ shipped: '1' })] })
  })

  it('never more than are there, never a piece of another shipment, never without a place', async () => {
    const goods = (await read(id)).goods as Json[]
    expect(refusal((await send(id, [{ shipmentLineId: goods[0]!.shipmentLineId, quantity: 2 }], rider('Made-up Rider'))).body)).toBe('refusal/TOO_MANY')
    expect(refusal((await send(id, [{ shipmentLineId: newId(), quantity: 1 }], rider('Made-up Rider'))).body)).toBe('refusal/NOT_ON_IT')
    expect((await send(id, [{ shipmentLineId: goods[0]!.shipmentLineId, quantity: 1 }], rider('Made-up Rider'), { carrierName: '' })).status).toBe(400)
    // The database holds it too, past the API.
    await expect(w.admin(`UPDATE "ShipmentWarehousePart" SET pieces = 2, version = version + 1 WHERE id = $1`, [first.partId])).rejects.toThrow(/stays as it was sent/)
    await expect(w.admin(`DELETE FROM "ShipmentWarehousePartLine" WHERE "partId" = $1`, [first.partId])).rejects.toThrow(/stay as they were written/)
    await expect(w.admin(`UPDATE "ShipmentWarehouseLeg" SET "forwardedAt" = now(), "forwardedById" = $2, "forwardedWithoutLabel" = true, version = version + 1 WHERE "shipmentId" = $1`, [id, newId()])).rejects.toThrow(/when the last one left/)
  })

  it('who may not: a reader looks, Sales and a person of another brand do not send', async () => {
    const goods = (await read(id)).goods as Json[]
    const body = { pieces: [{ shipmentLineId: goods[0]!.shipmentLineId, quantity: 1 }], to: rider('Made-up Rider'), transportBy: 'SENDER', packages: 1, grossWeightKg: '1' }
    expect((await get('reader', parts(id))).body).toMatchObject({ may: false })
    expect((await post('reader', parts(id), body)).status).toBe(403)
    expect((await post('sales', parts(id), body)).status).toBe(403)
    expect((await get('betaOnly', parts(id))).status).toBe(404)
    expect((await post('betaOnly', parts(id), body)).status).toBe(404)
  })

  it('the customer sees what left and what is still there, never who sent it; another brand sees nothing', async () => {
    const seen = async (partyId: string) => person().withClient((client) => atWarehouseOf(client, { partyId, shipmentIds: [id] }))
    expect((await seen(w.alpha)).get(id)).toMatchObject({ left: 2, sentOn: false, parts: [{ pieces: 1, to: 'Made-up Rider, Milano', carrierName: 'Seed Courier', trackingNumber: 'SEED-1' }] })
    expect((await seen(w.beta)).size).toBe(0)
  })

  it('the customer hears that pieces left, once and with the courier; that they did not, only when it was told so', async () => {
    const news = async (key: string) => w.admin<Json>(`SELECT "messageKey", params, "partyId"::text AS party FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = $2`, [id, key])
    const tell = async (type: string) => partnerFanOut(w.system, await w.lastEvent(type), { clock: w.h.clock, unsubscribeKey: unsubscribeKeyOf(w.h.auth.secrets) })
    await tell('shipment.part_sent')
    const told = await news('portal.shipment.part_sent')
    expect(told.length).toBeGreaterThan(0)
    expect(told.every((row) => row.party === w.alpha && row.params.carrier === 'Seed Courier')).toBe(true)
    // One taken back before anybody was told: no news at all. The pieces are there again.
    const goods = (await read(id)).goods as Json[]
    const early = await send(id, [{ shipmentLineId: goods[0]!.shipmentLineId, quantity: 1 }], rider('Too Early'))
    expect((await post('warehouse', `/shipping/warehouse-parts/${early.body.partId}/take-back`, { reason: 'too early' })).status).toBe(200)
    await tell('shipment.part_sent')
    expect(await news('portal.shipment.part_sent')).toHaveLength(told.length)
    expect((await read(id)).left).toBe(2)
  })

  it('the last pieces end the leg; one taken back opens it, annuls its note and is there again', async () => {
    const goods = (await read(id)).goods as Json[]
    const rest = await send(id, goods.map((row) => ({ shipmentLineId: row.shipmentLineId, quantity: row.left })), rider('Second Rider', { country: 'DE', city: 'Berlin', postalCode: '10115' }), { transportBy: 'SENDER', carrierName: null })
    expect(rest.status, rest.text).toBe(201)
    expect(rest.body.left).toBe(0)
    const leg = async () => (await w.admin<Json>(`SELECT "forwardedAt" IS NOT NULL AS gone FROM "ShipmentWarehouseLeg" WHERE "shipmentId" = $1`, [id]))[0]!.gone
    expect(await leg()).toBe(true)
    expect((await read(id)).held.code).toBe('ALL_GONE')
    expect((await notesToBill()).filter((note) => note.shipmentId === id).map((note) => note.number).sort()).toEqual([first.note, rest.body.note].sort())

    const back = await post('warehouse', `/shipping/warehouse-parts/${first.partId}/take-back`, { reason: 'the wrong rider' })
    expect(back.status, back.text).toBe(200)
    expect(back.body).toMatchObject({ pieces: 1, left: 1, note: first.note })
    expect(await leg()).toBe(false)
    expect((await w.admin<Json>(`SELECT count(*)::int AS n FROM "DdtCancellation" c JOIN "Ddt" d ON d.id = c."ddtId" WHERE d.number = $1`, [first.note]))[0]!.n).toBe(1)
    expect((await notesToBill()).filter((note) => note.shipmentId === id).map((note) => note.number)).toEqual([rest.body.note])
    expect(refusal((await post('warehouse', `/shipping/warehouse-parts/${first.partId}/take-back`, { reason: 'once more' })).body)).toBe('refusal/TAKEN_BACK')
    // Its paper is gone with it; the other one's prints, as a PDF.
    const warehouse = person('shipping.view')
    await expect(partPapers(processFiles(), warehouse, first.partId)).rejects.toThrow('There is no paper of these pieces.')
    expect((await partPapers(processFiles(), warehouse, rest.body.partId)).pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const refusedPaper = await post('warehouse', `/shipping/warehouse-parts/${first.partId}/papers`)
    expect(refusedPaper.status, refusedPaper.text).toBe(409)
    expect((await post('warehouse', `/shipping/warehouse-parts/${rest.body.partId}/papers`)).status).toBe(200)
    // It goes out again, as a new one.
    const again = await send(id, [{ shipmentLineId: (await read(id)).goods[0].shipmentLineId, quantity: 1 }], rider('Right Rider'))
    expect(again.body).toMatchObject({ seq: 4, left: 0 })
    expect((await w.office('warehouse', 'PUT', `/shipping/warehouse-parts/${again.body.partId}/tracking`, { carrierName: null, trackingNumber: 'SEED-9' })).status).toBe(200)
    expect((await read(id)).parts[0]).toMatchObject({ seq: 4, trackingNumber: 'SEED-9', carrierName: 'Seed Courier' })
  })
})

describe('without a note, and two at once', () => {
  it('a shipment that travels without a delivery note makes none, and is invoiced once the last piece left', async () => {
    const id = await boxInWarehouse(true, false)
    const goods = (await read(id)).goods as Json[]
    expect((await read(id)).note).toBe(false)
    const queued = async () => {
      return ((await shippedNotInvoiced(person('invoices.view', PRICE), { partyId: w.alpha })) as unknown as Json).customers.flatMap((customer: Json) => customer.shipments).filter((row: Json) => row.shipmentId === id).length
    }
    const one = await send(id, [{ shipmentLineId: goods[0]!.shipmentLineId, quantity: 1 }], rider('Made-up Rider'))
    expect(one.status, one.text).toBe(201)
    expect(one.body).toMatchObject({ note: null, notePrinted: false, left: 2 })
    expect(await queued()).toBe(0)
    const rest = (await read(id)).goods as Json[]
    expect((await send(id, rest.map((row) => ({ shipmentLineId: row.shipmentLineId, quantity: row.left })), rider('Made-up Rider'))).body.left).toBe(0)
    expect(await queued()).toBe(1)
  })

  it('two people send the same pieces at the same moment: they go once, and the other one is told that something changed', async () => {
    const id = await boxInWarehouse()
    const goods = (await read(id)).goods as Json[]
    const all = goods.map((row) => ({ shipmentLineId: row.shipmentLineId, quantity: row.left }))
    const answers = await Promise.all([send(id, all, rider('First')), send(id, all, rider('Second'))])
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    // Which stop comes first depends on the moment: the shipment moved, or nothing is there any more.
    expect(['version', 'refusal/ALL_GONE']).toContain(refusal(answers.find((answer) => answer.status === 409)!.body))
    expect((await w.admin<Json>(`SELECT count(*)::int AS n FROM "ShipmentWarehousePart" WHERE "shipmentId" = $1`, [id]))[0]!.n).toBe(1)
  })
})

describe('a piece that goes to another state of the EU', () => {
  it('keeps the proof that it arrived there; taken back it is awaited no more, unless another piece needs it', async () => {
    const [{ taxMode }] = (await w.admin<Json>(`SELECT "taxMode"::text FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2])) as [Json]
    await w.force(`UPDATE "SalesOrder" SET "taxMode" = 'EU_B2B' WHERE id = $1`, [w.orders.alpha2])
    try {
      const id = await boxInWarehouse()
      const proof = async () => (await w.admin<Json>(`SELECT "transportEvidence"::text AS proof FROM "Shipment" WHERE id = $1`, [id]))[0]!.proof
      const pair = ((await read(id)).goods as Json[]).find((row) => row.left === 2)!
      const to = (country: string, city: string, postalCode: string) => send(id, [{ shipmentLineId: pair.shipmentLineId, quantity: 1 }], rider(`Rider ${city}`, { country, city, postalCode }))
      expect((await to('IT', 'Torino', '10121')).status).toBe(201)
      expect(await proof()).toBe('NOT_NEEDED')
      const abroad = await to('DE', 'Berlin', '10115')
      expect(abroad.status, abroad.text).toBe(201)
      expect(await proof()).toBe('AWAITED')
      const { evidence } = (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/evidence`)).body
      expect(evidence).toMatchObject({ status: 'AWAITED', neededBySale: true, toCountry: 'DE' })
      expect((await post('warehouse', `/shipping/warehouse-parts/${abroad.body.partId}/take-back`, { reason: 'the wrong rider' })).status).toBe(200)
      expect(await proof()).toBe('NOT_NEEDED')
    } finally {
      await w.force(`UPDATE "SalesOrder" SET "taxMode" = $2::"PartyTaxMode" WHERE id = $1`, [w.orders.alpha2, taxMode])
    }
  })
})

describe('a proof that was complete, and one more piece goes', () => {
  it('is asked again, by the name of that piece; the papers from before prove nothing of it; taken back, it is complete as before', async () => {
    const [{ taxMode }] = (await w.admin<Json>(`SELECT "taxMode"::text FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2])) as [Json]
    await w.force(`UPDATE "SalesOrder" SET "taxMode" = 'EU_B2B' WHERE id = $1`, [w.orders.alpha2])
    try {
      const id = await boxInWarehouse()
      const evidence = async () => (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/evidence`)).body.evidence as Json
      const line = ((await read(id)).goods as Json[]).find((row) => row.left === 2)!.shipmentLineId as string
      const to = (country: string, city: string, postalCode: string) => send(id, [{ shipmentLineId: line, quantity: 1 }], rider(`Rider ${city}`, { country, city, postalCode }))
      expect((await to('DE', 'Berlin', '10115')).status).toBe(201)
      expect((await evidence()).toProve).toEqual([expect.objectContaining({ name: 'Rider Berlin', city: 'Berlin', country: 'DE', pieces: 1 })])
      // Two papers are filed and a person says that they are enough.
      const file = async (kind: string) => w.force(`INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || jsonb_build_object('id', $1::uuid, 'storageKey', f."storageKey" || $1::text, 'recordType', 'Shipment', 'recordId', $2::uuid, 'category', $3::text, 'kind', 'ATTACHMENT', 'status', 'AVAILABLE', 'createdAt', now()) FROM "StoredFile" f WHERE f.status::text = 'AVAILABLE' LIMIT 1))`, [newId(), id, kind])
      await file('CMR')
      await file('CARRIER_INVOICE')
      const complete = () => post('warehouse', `/shipping/shipments/${id}/evidence/complete`)
      expect((await complete()).status).toBe(200)
      const done = await evidence()
      expect(done).toMatchObject({ status: 'COMPLETE', toProve: [] })

      const lyon = await to('FR', 'Lyon', '69001')
      expect(lyon.status, lyon.text).toBe(201)
      const again = await evidence()
      expect(again).toMatchObject({ status: 'PARTIAL', completedAt: null, onFile: null, papersCountSince: done.completedAt })
      expect(again.toProve).toEqual([expect.objectContaining({ partId: lyon.body.partId, name: 'Rider Lyon', country: 'FR' })])
      expect((await complete()).status).toBe(409)

      expect((await post('warehouse', `/shipping/warehouse-parts/${lyon.body.partId}/take-back`, { reason: 'the wrong rider' })).status).toBe(200)
      expect(await evidence()).toMatchObject({ status: 'COMPLETE', completedAt: done.completedAt, toProve: [] })
      // Two more go, and both come back, the first of them first: nobody is left to prove, so it is complete as before.
      const back = async (partId: string) => expect((await post('warehouse', `/shipping/warehouse-parts/${partId}/take-back`, { reason: 'the wrong rider' })).status).toBe(200)
      const red = ((await read(id)).goods as Json[]).find((row) => row.shipmentLineId !== line)!.shipmentLineId as string
      const two = [await to('FR', 'Lyon', '69001'), await send(id, [{ shipmentLineId: red, quantity: 1 }], rider('Rider Vienna', { country: 'AT', city: 'Vienna', postalCode: '1010' }))]
      expect(two.map((sent) => sent.status)).toEqual([201, 201])
      await back(two[0]!.body.partId)
      expect(await evidence()).toMatchObject({ status: 'PARTIAL', toProve: [expect.objectContaining({ name: 'Rider Vienna' })] })
      await back(two[1]!.body.partId)
      expect(await evidence()).toMatchObject({ status: 'COMPLETE', completedAt: done.completedAt, toProve: [] })
      // It goes once more, and now its papers come.
      expect((await to('FR', 'Lyon', '69001')).status).toBe(201)
      await file('CMR')
      expect((await complete()).status).toBe(409)
      await file('CARRIER_INVOICE')
      expect((await complete()).status).toBe(200)
    } finally {
      await w.force(`UPDATE "SalesOrder" SET "taxMode" = $2::"PartyTaxMode" WHERE id = $1`, [w.orders.alpha2, taxMode])
    }
  })
})

describe('a pack never carries the customs invoice of another border', () => {
  it('one border to our warehouse, another one behind it: the driver’s pack, the broker’s pack and the page want an invoice of their own; pieces on their own leave none for the whole', async () => {
    const customs = () => person('shipping.view', 'shipping.pack', 'shipping.customs.manage', PRICE)
    const system = (tenantId: string) => callerFor(w.h.database, systemContext(tenantId, newId()))
    const [site] = (await w.admin<Json>(`SELECT address FROM "Site" WHERE id = $1`, [w.siteId])) as [Json]
    const [order] = (await w.admin<Json>(`SELECT "shipTo" FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2])) as [Json]
    const eoriBefore = (await w.admin<Json>(`SELECT eori FROM "Company" WHERE id = $1`, [w.companyId]))[0]!.eori
    await w.force(`UPDATE "Company" SET eori = 'IT00000003038' WHERE id = $1`, [w.companyId])
    await w.force(`UPDATE "Style" SET "hsCode" = '42031000', "originCountry" = 'IT', "netMassKg" = 1.2 WHERE "hsCode" IS NULL`)
    await w.force(`UPDATE "Site" SET address = '{"line1": "1 Seed Road", "postalCode": "54000", "city": "Seedabad", "country": "PK"}'::jsonb WHERE id = $1`, [w.siteId])
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = "shipTo" || '{"line1": "Seedstrasse 1", "postalCode": "8001", "city": "Zurich", "country": "CH", "province": null}'::jsonb WHERE id = $1`, [w.orders.alpha2])
    try {
      const id = await boxInWarehouse(false)
      const packs = async () => {
        const driver = ((await packState({ caller: customs(), system }, id)).parts as Json[]).find((part) => part.kind === 'COMMERCIAL_INVOICE')!
        const broker = await customs().withClient(async (db) => (await readPack(db, (await readShipment(db, id))!, [])).find((part) => part.part === 'COMMERCIAL_INVOICE')!)
        const page = (await getExport(customs(), id, new Date())).papers.commercialInvoice as Json[]
        const listed = (await get('warehouse', `/shipping/shipments/${id}/papers-needed`)).body.papers.find((paper: Json) => paper.paper === 'CUSTOMS_INVOICE')
        return { driver: driver.state, broker: broker.state, current: page.filter((row) => row.current).length, listed: listed?.state ?? null }
      }
      // Out of Pakistan to our warehouse in Italy: that border has its invoice.
      const first = await makeCommercialInvoice(processFiles(), customs(), id, {})
      expect(await packs()).toMatchObject({ driver: 'READY', broker: 'READY', current: 1 })
      // It arrived: the next border is on the way to Zurich.
      expect((await post('warehouse', `/shipping/shipments/${id}/arrived`)).status).toBe(200)
      expect(await packs()).toEqual({ driver: 'MISSING', broker: 'MISSING', current: 0, listed: 'MISSING' })
      const second = await makeCommercialInvoice(processFiles(), customs(), id, {})
      expect((second as Json).document.documentId).not.toBe((first as Json).document.documentId)
      expect(await packs()).toMatchObject({ driver: 'READY', broker: 'READY', current: 1 })
      // One piece goes on its own: no paper is for the whole box any more.
      const line = ((await read(id)).goods as Json[]).find((row) => row.left === 2)!.shipmentLineId as string
      const sent = await send(id, [{ shipmentLineId: line, quantity: 1 }], rider('Rider Bern', { country: 'CH', city: 'Bern', postalCode: '3011' }))
      expect(sent.status, sent.text).toBe(201)
      expect(await packs()).toMatchObject({ driver: 'NONE', broker: 'MISSING', current: 0 })
    } finally {
      await w.force(`UPDATE "Site" SET address = $2::jsonb WHERE id = $1`, [w.siteId, site.address === null ? null : JSON.stringify(site.address)])
      await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, JSON.stringify(order.shipTo)])
      await w.force(`UPDATE "Company" SET eori = $2 WHERE id = $1`, [w.companyId, eoriBefore])
    }
  })
})

describe('a piece that crosses a customs border', () => {
  const customs = () => person('shipping.view', 'shipping.customs.manage', PRICE)

  it('has a customs invoice of its own: its address, only what goes; the whole has none any more', async () => {
    const companyBefore = (await w.admin<Json>(`SELECT eori FROM "Company" WHERE id = $1`, [w.companyId]))[0]!.eori
    await w.force(`UPDATE "Company" SET eori = 'IT00000003038' WHERE id = $1`, [w.companyId])
    await w.force(`UPDATE "Style" SET "hsCode" = '42031000', "originCountry" = 'IT', "netMassKg" = 1.2 WHERE "hsCode" IS NULL`)
    try {
      const id = await boxInWarehouse()
      const goods = (await read(id)).goods as Json[]
      const one = (country: string, city: string, postalCode: string) => send(id, [{ shipmentLineId: goods.find((row) => row.left === 2)!.shipmentLineId, quantity: 1 }], rider(`Rider ${city}`, { country, city, postalCode }))
      const [toBern, toRome] = [await one('CH', 'Bern', '3011'), await one('IT', 'Roma', '00184')]
      expect([toBern.status, toRome.status]).toEqual([201, 201])
      const partIn = async (partId: string) => ((await read(id)).parts as Json[]).find((part) => part.id === partId)!
      expect((await partIn(toRome.body.partId)).customs).toBeNull()
      expect((await partIn(toBern.body.partId)).customs).toEqual({ invoice: null, postalForm: null, postal: false, asked: null })

      // Who may not make it asks for it, by the number of these pieces; asked twice it is one task.
      const ask = { paper: 'CUSTOMS_INVOICE', shipmentId: id, partId: toBern.body.partId }
      const asked = await post('warehouse', '/shipping/papers-needed/ask', ask)
      expect([200, 201]).toContain(asked.status)
      expect((await post('warehouse', '/shipping/papers-needed/ask', ask)).body.taskId).toBe(asked.body.taskId)
      const task = async () => (await w.admin<Json>(`SELECT title, status::text FROM "Task" WHERE id = $1`, [asked.body.taskId]))[0]!
      expect((await task()).title).toContain(`/ ${toBern.body.seq}`)
      expect((await partIn(toBern.body.partId)).customs.asked).not.toBeNull()

      // The facts of its paper.
      const facts = await customs().withClient(async (db) => customsFactsOf(db, (await readShipment(db, id))!, (await pieceOnItsWay(db, id, toBern.body.partId))!))
      expect(facts).toMatchObject({ country: 'CH', destination: 'EXPORT', packages: 1, inPieces: false, liveDdt: { number: toBern.body.note }, deliverTo: { city: 'Bern' } })
      expect(facts.lines.map((line) => line.quantity)).toEqual([1])
      expect(facts.grossKg?.toString()).toBe('1.5')

      const made = await partCustomsPaper(processFiles(), customs(), toBern.body.partId, 'INVOICE')
      expect(made).toMatchObject({ status: 201, document: { kind: 'COMMERCIAL_INVOICE', made: true } })
      expect(made.document.number).toMatch(/ \/ \d+$/)
      expect((await partCustomsPaper(processFiles(), customs(), toBern.body.partId, 'INVOICE')).document).toMatchObject({ documentId: made.document.documentId, made: false })
      expect((await partIn(toBern.body.partId)).customs).toMatchObject({ invoice: { documentId: made.document.documentId }, asked: null })
      expect((await task()).status).toBe('DONE')

      // The whole goes nowhere as one any more: no customs paper of it, and none of a piece stands for it.
      await expect(makeCommercialInvoice(processFiles(), customs(), id, {})).rejects.toThrow('one by one')
      const papers = (await get('warehouse', `/shipping/shipments/${id}/papers-needed`)).body
      expect((papers.papers as Json[]).map((paper) => paper.paper)).not.toContain('CUSTOMS_INVOICE')
      expect((await getExport(customs(), id, new Date())).papers).toMatchObject({ held: 'IN_PIECES', commercialInvoice: [] })

      // One PDF: with the invoice only for who sees what goods cost.
      const pages = async (caller: ReturnType<typeof person>) => (await partPapers(processFiles(), caller, toBern.body.partId)).pdf.length
      expect(await pages(customs())).toBeGreaterThan(await pages(person('shipping.view')))
      await expect(partCustomsPaper(processFiles(), person('shipping.view', 'shipping.customs.manage'), toBern.body.partId, 'INVOICE')).rejects.toThrow('price grain')

      expect((await post('warehouse', `/shipping/warehouse-parts/${toBern.body.partId}/take-back`, { reason: 'the wrong rider' })).status).toBe(200)
      await expect(partCustomsPaper(processFiles(), customs(), toBern.body.partId, 'INVOICE')).rejects.toThrow()
    } finally {
      await w.force(`UPDATE "Company" SET eori = $2 WHERE id = $1`, [w.companyId, companyBefore])
    }
  })
})

describe('the four places that bill a delivery note, for one piece out of our warehouse', () => {
  const finance = () => person('invoices.view', 'invoices.manage', PRICE)
  const system = () => callerFor(w.h.database, systemContext(w.tenantId, newId()))
  const linesOf = (invoiceId: string) => w.admin<Json>(`SELECT d.number AS note, l.quantity::float AS quantity FROM "InvoiceLine" l JOIN "Ddt" d ON d.id = l."ddtId" WHERE l."invoiceId" = $1 AND l.kind = 'GOODS' ORDER BY d.number`, [invoiceId])
  const month = businessDate(new Date()).slice(0, 7)
  let piece: Json
  let transfer: string

  beforeAll(async () => {
    await w.force(`UPDATE "Party" SET "invoiceTiming" = 'MONTHLY' WHERE id = $1`, [w.alpha])
    const id = await boxInWarehouse()
    const goods = (await read(id)).goods as Json[]
    const sent = await send(id, [{ shipmentLineId: goods.find((row) => row.left === 2)!.shipmentLineId, quantity: 1 }], rider('Billed Rider'))
    expect(sent.status, sent.text).toBe(201)
    piece = sent.body
    transfer = (await w.admin<Json>(`SELECT number FROM "Ddt" WHERE "shipmentId" = $1`, [id]))[0]!.number
  }, 120_000)

  it('the chosen orders: a draft of that piece, never of the box that went to our warehouse', async () => {
    const offered = (await fromDdtsCandidates(finance(), [w.orders.alpha2])).drafts.flatMap((draft) => draft.ddts)
    expect(offered.filter((note) => note.number === piece.note)).toMatchObject([{ garments: '1' }])
    expect(offered.map((note) => note.number)).not.toContain(transfer)
    const { ddtId } = offered.find((note) => note.number === piece.note)!
    const { invoice } = await createFromDdts(finance(), { ddtIds: [ddtId] })
    expect(await linesOf(invoice.id)).toEqual([{ note: piece.note, quantity: 1 }])
    await w.force(`DELETE FROM "InvoiceLine" WHERE "invoiceId" = $1`, [invoice.id])
    await w.force(`DELETE FROM "Invoice" WHERE id = $1`, [invoice.id])
  })

  it('the alert of the last day to invoice: that note, with its day', async () => {
    const dated = await system().withClient(async (client) => datedFor('INVOICE_DEADLINE', client, { companyId: w.companyId, siteId: null, threshold: {} } as never, new Date()))
    expect(dated.filter((entry) => entry.label === piece.note)).toMatchObject([{ recordType: 'Ddt', scope: { partyId: w.alpha }, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }])
    expect(dated.map((entry) => entry.label)).not.toContain(transfer)
  })

  it('the close of the month: it is still to be invoiced', async () => {
    const open = await system().withClient(async (client) => {
      const company = await client.company.findUniqueOrThrow({ where: { id: w.companyId } })
      return (await readPeriodFacts(client, company as never, periodOfMonth(month as never), [])).openDdts.map((note) => note.number)
    })
    expect(open).toContain(piece.note)
    expect(open).not.toContain(transfer)
  })

  it('the monthly run: its invoice has the piece, and nothing of what still lies there', async () => {
    const { run } = (await createRun(finance(), { companyId: w.companyId, month, partyIds: [w.alpha] })) as unknown as Json
    const [invoice] = (await w.admin<Json>(`SELECT id FROM "Invoice" WHERE "invoiceRunId" = $1`, [run.id])) as [Json]
    const lines = await linesOf(invoice.id)
    expect(lines.filter((line) => line.note === piece.note)).toEqual([{ note: piece.note, quantity: 1 }])
    expect(lines.map((line) => line.note)).not.toContain(transfer)
  })
})

describe('the papers of the law, by way of a warehouse of ours outside the EU', () => {
  const PAPERS = 'PPE_PAPERS_NOT_ON_FILE'
  const paths = (answer: { body: Json }): string[] => (answer.body.error?.issues ?? []).map((issue: Json) => issue.path)
  const customerIn = (country: string) => w.force(`UPDATE "SalesOrder" SET "shipTo" = jsonb_build_object('name', 'Made-up Rider', 'line1', 'Demo Lane 2', 'postalCode', '50667', 'city', 'Demotown', 'country', $2::text) WHERE id = $1`, [w.orders.alpha2, country])
  const passed = { override: { reason: 'The law there asks other papers', codes: [PAPERS] } }

  it('are asked at every door: on the way there, at "Send on" and of one piece, by where the goods end', async () => {
    const [{ address, shipTo }] = (await w.admin<Json>(`SELECT s.address, (SELECT o."shipTo" FROM "SalesOrder" o WHERE o.id = $2) AS "shipTo" FROM "Site" s WHERE s.id = $1`, [WAREHOUSE, w.orders.alpha2])) as [Json]
    const papers = await w.admin<Json>(`SELECT id, status::text FROM "ComplianceDocument" WHERE status = 'ISSUED'`)
    try {
      await w.force(`UPDATE "Site" SET address = address || '{"country": "PK", "city": "Demotown"}'::jsonb WHERE id = $1`, [WAREHOUSE])
      await w.force(`UPDATE "ComplianceDocument" SET status = 'WITHDRAWN' WHERE status = 'ISSUED'`)
      const cell = await w.release(w.lines.alpha2.BLK, '50', 2)
      const made = await post('warehouse', '/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 2 }], destination: { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE } })
      expect(made.status, made.text).toBe(201)
      const id = made.body.shipment.id as string
      expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
      const leave = (more: Json = {}) => post('warehouse', `/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '4' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, ...more })
      // The box goes to a country outside the EU; the customer behind it is inside.
      await customerIn('DE')
      expect(paths(await leave())).toEqual([`check/${PAPERS}`])
      // For a customer outside it a reason is enough, and the box lies in that warehouse.
      await customerIn('US')
      expect(paths(await leave())).toEqual([`override/${PAPERS}`])
      const left = await leave(passed)
      expect(left.status, left.text).toBe(200)
      expect((await post('warehouse', `/shipping/shipments/${id}/arrived`)).status).toBe(200)

      // One piece: the address THIS piece goes to.
      const line = (await read(id)).goods[0].shipmentLineId as string
      const piece = (country: string, more: Json = {}) => send(id, [{ shipmentLineId: line, quantity: 1 }], rider('Made-up Rider', { country, postalCode: '50667', city: 'Demotown' }), more)
      expect(paths(await piece('DE'))).toEqual([`check/${PAPERS}`])
      expect(paths(await piece('US'))).toEqual([`override/${PAPERS}`])
      const gone = await piece('US', passed)
      expect(gone.status, gone.text).toBe(201)
      expect((await post('warehouse', `/shipping/warehouse-parts/${gone.body.partId}/take-back`, { reason: 'The wrong rider was picked' })).status).toBe(200)

      // The whole box: the customer moved into the EU meanwhile.
      const forward = (more: Json = {}) => post('warehouse', `/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null, ...more })
      await customerIn('DE')
      expect(paths(await forward())).toEqual([`check/${PAPERS}`])
      expect((await get('warehouse', `/shipping/shipments/${id}/papers-needed`)).body.papers.filter((row: Json) => row.paper === 'DECLARATION' && row.state === 'MISSING').every((row: Json) => row.stops === true)).toBe(true)
      await customerIn('US')
      expect(paths(await forward())).toEqual([`override/${PAPERS}`])
      const on = await forward(passed)
      expect(on.status, on.text).toBe(200)
    } finally {
      await w.force(`UPDATE "Site" SET address = $2::jsonb WHERE id = $1`, [WAREHOUSE, JSON.stringify(address)])
      await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, JSON.stringify(shipTo)])
      for (const paper of papers) await w.force(`UPDATE "ComplianceDocument" SET status = $2::"ComplianceDocumentStatus" WHERE id = $1`, [paper.id, paper.status])
    }
  })
})
