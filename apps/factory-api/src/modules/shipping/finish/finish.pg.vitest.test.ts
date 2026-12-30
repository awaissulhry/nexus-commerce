import { mkdtempSync, rmSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Redis } from 'ioredis'
import sharp from 'sharp'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles, type FilesRuntime } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { packagesWorld, type Json, type World } from '../packages/testing/world'
import { readDdt, startForPaper } from '../ddt/store'
import { readableText } from '../../../testing/readable'
import { papersPdf } from './papers'

/**
 * The end of the packing in one press, with the real routes on a real database (PostgreSQL 17, the runtime login, every guard): the
 * office's window and a floor device, the way back, and who may not. The office person has the REAL rights of the warehouse role, the
 * floor device only shipping.pack.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
let files: FilesRuntime

const key = () => `finish-${newId()}`
const post = (session: 'warehouse' | 'sales' | 'planner' | 'reader' | 'betaOnly', url: string, body: Json = {}) => w.office(session, 'POST', url, body)
const get = (session: 'warehouse' | 'sales' | 'betaOnly', url: string) => w.office(session, 'GET', url)
const path = (id: string, what: string) => `/shipping/packing/${id}/${what}`

/** A DRAFT with these pieces of the customer's second order. */
async function draft(pieces: readonly { colour: 'BLK' | 'RED'; size: string; quantity: number }[]): Promise<{ id: string; version: number; cells: string[] }> {
  const cells: string[] = []
  for (const piece of pieces) cells.push(await w.release(w.lines.alpha2[piece.colour], piece.size, piece.quantity))
  const made = await post('warehouse', '/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: pieces.map((piece, index) => ({ workOrderSizeId: cells[index]!, quantity: piece.quantity })) })
  expect(made.status, made.text).toBe(201)
  return { id: made.body.shipment.id, version: made.body.shipment.version, cells }
}
const stateOf = async (id: string) => (await w.admin<Json>(`SELECT status, version, "transportBy", "carrierName", "manualTrackingNumber", (SELECT count(*)::int FROM "Parcel" p WHERE p."shipmentId" = s.id) AS boxes, (SELECT count(*)::int FROM "Ddt" d WHERE d."shipmentId" = s.id AND NOT EXISTS (SELECT 1 FROM "DdtCancellation" c WHERE c."ddtId" = d.id)) AS notes FROM "Shipment" s WHERE id = $1`, [id]))[0]!

beforeAll(async () => {
  w = await packagesWorld('finish-packing')
  // The tenant's file store of the local runs, and this year's notes after the seeded ones.
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'finish-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  files = createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) })
  useFiles(files)
  // Enough ordered of each size for every box of this file (only what quality released is packed).
  const lines = [...Object.values(w.lines.alpha2), ...Object.values(w.lines.so2)]
  await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 40 WHERE "lineId" = ANY ($1::uuid[])`, [lines])
  await w.admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [w.companyId])
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await w?.close()
  await redis?.cleanup()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('one press in the office', () => {
  let shipment: Awaited<ReturnType<typeof draft>>

  it('says what the app knows, and asks for the weight only', async () => {
    shipment = await draft([{ colour: 'BLK', size: '50', quantity: 2 }, { colour: 'RED', size: '52', quantity: 1 }])
    const { status, body, text } = await get('warehouse', path(shipment.id, 'finish'))
    expect(status, text).toBe(200)
    expect(body.customer.id).toBe(w.alpha)
    expect(body.pieces.map((piece: Json) => [piece.quantity, piece.released])).toEqual(expect.arrayContaining([[2, 2], [1, 1]]))
    expect(body.numbers).toEqual([])
    expect(body.note.state).toBe('MADE')
    expect(body.couriers[0].name).toBe('Seed Express')
    expect(text).not.toMatch(/Beta/)
  })

  it('without a weight nothing of it is written', async () => {
    const answer = await post('warehouse', path(shipment.id, 'finish'), { version: shipment.version })
    expect(answer.status).toBe(409)
    expect(answer.body.error.issues[0].path).toBe('refusal/WEIGHT_NEEDED')
    expect(await stateOf(shipment.id)).toMatchObject({ status: 'DRAFT', boxes: 0, notes: 0 })
  })

  it('one box takes every piece by itself: packed, weighed, with its note', async () => {
    const answer = await post('warehouse', path(shipment.id, 'finish'), { version: shipment.version, boxes: [{ grossWeightKg: '5.1' }], transport: { kind: 'COURIER', courierName: 'Seed Parcel', trackingNumber: 'SP-0001' } })
    expect(answer.status, answer.text).toBe(200)
    expect(answer.body).toMatchObject({ shipment: { id: shipment.id, status: 'PACKED' }, left: false, note: { state: 'MADE' } })
    expect(answer.body.boxes).toEqual([expect.objectContaining({ seq: 1, of: 1, pieces: 3, grossWeightKg: '5.1000' })])
    expect(answer.body.note.number).toMatch(/\d/)
    expect(answer.body.note.fileId, JSON.stringify(answer.body.note)).toBeTruthy()
    // No printer at this site: the answer says it, the packing stands.
    expect(answer.body.labels.printed).toBe(false)
    expect(answer.body.labels.problem).toBeTruthy()
    expect(await stateOf(shipment.id)).toMatchObject({ status: 'PACKED', boxes: 1, notes: 1, carrierName: 'Seed Parcel', manualTrackingNumber: 'SP-0001' })
    shipment = { ...shipment, version: answer.body.shipment.version }
  })

  it('gives label and note as one PDF', async () => {
    const answer = await w.office('warehouse', 'POST', path(shipment.id, 'papers'), {})
    expect([answer.status, answer.text.slice(0, 5)]).toEqual([200, '%PDF-'])
    const file = await w.admin<Json>(`SELECT "marksPrintedAt" FROM "Parcel" WHERE "shipmentId" = $1`, [shipment.id])
    expect(file[0]!.marksPrintedAt).not.toBeNull()
  })

  it('a second press finds nothing to do', async () => {
    const answer = await post('warehouse', path(shipment.id, 'finish'), {})
    expect(answer.status).toBe(409)
    expect(answer.body.error.issues[0].path).toBe('refusal/NOTHING_TO_DO')
  })

  it('comes back until it leaves: the note is annulled and keeps its number, and it goes again', async () => {
    const [{ number: first }] = (await w.admin<Json>(`SELECT number FROM "Ddt" WHERE "shipmentId" = $1`, [shipment.id])) as [Json]
    const back = await post('warehouse', path(shipment.id, 'take-back'), {})
    expect(back.status, back.text).toBe(200)
    expect(back.body).toMatchObject({ shipment: { status: 'DRAFT' }, note: first, labelsVoided: 0 })
    expect(await stateOf(shipment.id)).toMatchObject({ status: 'DRAFT', boxes: 1, notes: 0 })
    const again = await post('warehouse', path(shipment.id, 'finish'), {})
    expect(again.status, again.text).toBe(200)
    expect(again.body.note.number).not.toBe(first)
    expect(again.body.boxes[0].grossWeightKg).toBe('5.1000')
    // The page's history keeps the first packing: when it was packed, and when it was opened again.
    const { shipment: read } = (await w.office('warehouse', 'GET', `/shipping/shipments/${shipment.id}`)).body
    expect(read.openedAgain).toEqual([{ packedAt: expect.any(String), at: expect.any(String) }])
    expect(read.openedAgain[0].packedAt < read.openedAgain[0].at && read.openedAgain[0].at < read.packedAt).toBe(true)
  })
})

describe('several boxes', () => {
  it('says how many pieces lie in no box, then takes what is said and what is left', async () => {
    const shipment = await draft([{ colour: 'BLK', size: '54', quantity: 3 }, { colour: 'RED', size: '54', quantity: 1 }])
    const [black, red] = shipment.cells as [string, string]
    const open = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ contents: [{ cellId: black, quantity: 1 }], grossWeightKg: '1' }, { contents: [{ cellId: red, quantity: 1 }], grossWeightKg: '1' }] })
    expect(open.status).toBe(409)
    expect(open.body.error.issues[0].path).toBe('refusal/NOT_IN_A_BOX')
    const many = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ contents: [{ cellId: black, quantity: 4 }], grossWeightKg: '1' }, { grossWeightKg: '1' }] })
    expect(many.body.error.issues[0].path).toBe('refusal/TOO_MANY')
    const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ contents: [{ cellId: black, quantity: 1 }], grossWeightKg: '1.2' }, { grossWeightKg: '2.3' }] })
    expect(done.status, done.text).toBe(200)
    expect(done.body.boxes.map((box: Json) => [box.seq, box.pieces, box.grossWeightKg])).toEqual([[1, 1, '1.2000'], [2, 3, '2.3000']])
    // Taken back, all of it goes into the one box that is left; the other box goes.
    const back = await post('warehouse', path(shipment.id, 'take-back'), { reason: 'One box is enough' })
    expect(back.status, back.text).toBe(200)
    const one = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ parcelId: done.body.boxes[0].parcelId, grossWeightKg: '3.5' }] })
    expect(one.status, one.text).toBe(200)
    expect(one.body.boxes.map((box: Json) => [box.seq, box.pieces, box.grossWeightKg])).toEqual([[1, 4, '3.5000']])
  })
})

describe('a floor device', () => {
  it('ends the packing with the weight; the office makes the paper with one press', async () => {
    const shipment = await draft([{ colour: 'BLK', size: '52', quantity: 1 }])
    const box = await post('warehouse', path(shipment.id, 'parcels'), {})
    expect(box.status, box.text).toBe(201)
    const floor = (body: Json, what = 'finish') => w.floorKeyed('pia', 'POST', path(shipment.id, what), body, key())
    // Nothing is put into the box by the app here.
    const loose = await floor({ boxes: [{ parcelId: box.body.parcelId, grossWeightKg: '2' }] })
    expect(loose.status).toBe(409)
    const line = box.body.shipment.lines[0]
    expect((await w.office('warehouse', 'PUT', path(shipment.id, `lines/${line.id}/parcel`), { parcelId: box.body.parcelId })).status).toBe(200)
    // Who brings it and that it leaves are not the bench's.
    expect((await floor({ boxes: [{ parcelId: box.body.parcelId, grossWeightKg: '2' }], leaves: true })).status).toBe(403)
    expect((await floor({ boxes: [{ parcelId: box.body.parcelId, grossWeightKg: '2' }], transport: { kind: 'OUR_DRIVER' } })).status).toBe(403)
    const done = await floor({ boxes: [{ parcelId: box.body.parcelId, grossWeightKg: '2.4' }] })
    expect(done.status, done.text).toBe(200)
    expect(done.body).toMatchObject({ shipment: { status: 'PACKED' }, note: { state: 'OFFICE', number: null } })
    // The bench opens it again while no paper names it, and closes it.
    expect((await floor({}, 'take-back')).body.shipment.status).toBe('DRAFT')
    expect((await floor({})).body.shipment.status).toBe('PACKED')
    const office = await post('warehouse', path(shipment.id, 'finish'), {})
    expect(office.status, office.text).toBe(200)
    expect(office.body.note.state).toBe('MADE')
    // Now the note names it: the bench does not take it back.
    const late = await floor({}, 'take-back')
    expect(late.status).toBe(409)
    expect(late.body.error.issues[0].path).toBe('refusal/NOTE_RIGHT')
  })
})

describe('goods nobody planned', () => {
  it('shows the window and leaves nothing behind', async () => {
    const cell = await w.release(w.lines.alpha2.RED, '50', 2)
    const count = async () => (await w.admin<Json>(`SELECT (SELECT count(*)::int FROM "Shipment") AS shipments, (SELECT "nextValue" FROM "NumberSeries" WHERE kind = 'SHIPMENT' AND "companyId" = $1) AS next, (SELECT count(*)::int FROM "OutboxEvent") AS events`, [w.companyId]))[0]!
    const before = await count()
    const create = { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 2 }] }
    const window = await post('warehouse', '/shipping/finish/look', { create })
    expect(window.status, window.text).toBe(200)
    expect(window.body).toMatchObject({ shipment: null, pieces: [{ quantity: 2, released: 2 }], note: { state: 'MADE' } })
    expect(await count()).toEqual(before)
    // The press: made, packed and with its paper; and all of it back.
    const done = await post('warehouse', '/shipping/finish', { create, boxes: [{ grossWeightKg: '1.8' }], transport: { kind: 'OUR_DRIVER' } })
    expect(done.status, done.text).toBe(201)
    expect(await stateOf(done.body.shipment.id)).toMatchObject({ status: 'PACKED', boxes: 1, notes: 1, transportBy: 'SENDER' })
    const back = await post('warehouse', path(done.body.shipment.id, 'take-back'), { withShipment: true })
    expect(back.status, back.text).toBe(200)
    expect(back.body.shipment.status).toBe('CANCELLED')
    // The pieces are ready again.
    expect((await post('warehouse', '/shipping/finish/look', { create })).body.pieces[0].released).toBe(2)
  })

  it('a law paper that is missing stops the leaving, and then nothing of the press is written', async () => {
    const cell = await w.release(w.lines.so2.RED, '54', 1)
    const done = await post('warehouse', '/shipping/finish', { create: { salesOrderId: w.orders.so2, lines: [{ workOrderSizeId: cell, quantity: 1 }] }, boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' }, leaves: true })
    expect(done.status, done.text).toBe(409)
    // The warehouse has no right to pass it: a stop, not a warning.
    expect(done.body.error.issues.some((issue: Json) => issue.path === 'check/PPE_PAPERS_NOT_ON_FILE'), done.text).toBe(true)
    expect((await w.admin<Json>(`SELECT count(*)::int AS n FROM "ShipmentLine" WHERE "workOrderSizeId" = $1`, [cell]))[0]!.n).toBe(0)
  })
})

describe('what the Shipping page reads of a packed shipment', () => {
  // From here on the declaration and the paper for the user are on file: goods may leave.
  beforeAll(() => w.filePapers(), 60_000)

  it('its paper, its package, its weight; and how many of its garments are released', async () => {
    const shipment = await draft([{ colour: 'RED', size: '52', quantity: 2 }])
    const row = async () => ((await get('warehouse', '/shipping/shipments?open=true&limit=100')).body.shipments as Json[]).find((entry) => entry.id === shipment.id)!
    expect(await row()).toMatchObject({ status: 'DRAFT', ddt: null, ddtRequired: true, package: null })
    const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '2.5' }] })
    expect(done.status, done.text).toBe(200)
    expect(await row()).toMatchObject({ status: 'PACKED', ddt: { number: done.body.note.number }, grossWeightKg: '2.5000', version: done.body.shipment.version })
    const read = async () => (await get('warehouse', `/shipping/shipments/${shipment.id}`)).body.shipment
    expect(await read()).toMatchObject({ garments: 2, releasedGarments: 2 })
    // A release taken back since: the count says so, never a tick for all.
    await w.force(`UPDATE "QualityRelease" SET quantity = quantity - 1 WHERE id = (SELECT id FROM "QualityRelease" WHERE "workOrderSizeId" = $1 ORDER BY id DESC LIMIT 1)`, [shipment.cells[0]])
    expect(await read()).toMatchObject({ garments: 2, releasedGarments: 1 })
    await w.force(`UPDATE "QualityRelease" SET quantity = quantity + 1 WHERE id = (SELECT id FROM "QualityRelease" WHERE "workOrderSizeId" = $1 ORDER BY id DESC LIMIT 1)`, [shipment.cells[0]])
  })

  it('a payment seen and passed at the packing is not asked again when it leaves; one nobody saw is', async () => {
    const [milestone] = [newId()]
    await w.force(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, status) SELECT $1, o."tenantId", o."companyId", o.id, o."partyId", 90, 'BEFORE_SHIPPING', 10000, 'OPEN' FROM "SalesOrder" o WHERE o.id = $2`, [milestone, w.orders.alpha2])
    const leaves = async (overrides?: string[]) => {
      const shipment = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], ...(overrides ? { overrides } : {}) })
      expect(done.status, done.text).toBe(200)
      const answer = await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, { version: done.body.shipment.version })
      return { status: answer.status, asks: (answer.body.error?.issues ?? []).map((issue: Json) => issue.path), now: (await stateOf(shipment.id)).status }
    }
    expect(await leaves()).toEqual({ status: 409, asks: ['warning/PAYMENT_DUE_AT_SHIP'], now: 'PACKED' })
    expect(await leaves(['PAYMENT_DUE_AT_SHIP'])).toEqual({ status: 200, asks: [], now: 'SHIPPED' })
    // The same with a new note for another day. Taken back after it, it is asked again: why it came back may be just the payment.
    const later = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
    const packed = await post('warehouse', path(later.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], overrides: ['PAYMENT_DUE_AT_SHIP'], transport: { kind: 'OUR_DRIVER' } })
    expect(packed.status, packed.text).toBe(200)
    await w.force(`UPDATE "Ddt" SET "documentDate" = "documentDate" - 2 WHERE id = $1`, [packed.body.note.id])
    const fresh = await post('warehouse', path(later.id, 'finish'), { version: packed.body.shipment.version, leaves: true, newNote: true })
    expect([fresh.status, fresh.body.left], fresh.text).toEqual([200, true])
    expect((await post('warehouse', `/shipping/shipments/${later.id}/undo-shipped`, { override: { reason: 'The wrong box was marked', codes: ['SHIP_UNDO'] } })).status).toBe(200)
    const again = await post('warehouse', `/shipping/shipments/${later.id}/ship`, {})
    expect([again.status, again.body.error?.issues.map((issue: Json) => issue.path)], again.text).toEqual([409, ['warning/PAYMENT_DUE_AT_SHIP']])
    expect((await post('warehouse', `/shipping/shipments/${later.id}/ship`, { overrides: ['PAYMENT_DUE_AT_SHIP'] })).status).toBe(200)
    await w.force(`DELETE FROM "SalesOrderMilestone" WHERE id = $1`, [milestone])
  })

  it('an open deposit is said like the step before shipping: before the press and when it leaves, by order and without a sum; a waived one is not', async () => {
    const milestone = newId()
    await w.force(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, status) SELECT $1, o."tenantId", o."companyId", o.id, o."partyId", 91, 'DEPOSIT', 76543, 'OPEN' FROM "SalesOrder" o WHERE o.id = $2`, [milestone, w.orders.alpha2])
    try {
      const number = (await w.admin<Json>(`SELECT number FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2]))[0]!.number
      const shipment = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      const look = await get('warehouse', path(shipment.id, 'finish'))
      expect(look.body, look.text).toMatchObject({ leavingAsks: ['PAYMENT_DUE_AT_SHIP'], notPaid: [number] })
      expect(readableText(look.body)).not.toContain('76543')
      const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })
      expect(done.status, done.text).toBe(200)
      const asked = await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, { version: done.body.shipment.version })
      expect([asked.status, asked.body.error?.issues.map((issue: Json) => issue.path)], asked.text).toEqual([409, ['warning/PAYMENT_DUE_AT_SHIP']])
      // Waived: the customer owes nothing before the goods, so nothing is said.
      await w.force(`UPDATE "SalesOrderMilestone" SET status = 'WAIVED' WHERE id = $1`, [milestone])
      expect((await get('warehouse', path(shipment.id, 'finish'))).body).toMatchObject({ leavingAsks: [], notPaid: [] })
      expect((await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, { version: done.body.shipment.version })).status).toBe(200)
    } finally {
      await w.force(`DELETE FROM "SalesOrderMilestone" WHERE id = $1`, [milestone])
    }
    // An extra deposit asked after a change has no step of its own: its open request is said all the same.
    const extra = newId()
    await w.force(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status, version, "createdAt", "updatedAt") SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, 'ACCONTO', 'EUR', 4321, current_date + 7, 'NONE', 'made-up-rule', 'OPEN', 1, now(), now() FROM "SalesOrder" o WHERE o.id = $2`, [extra, w.orders.alpha2])
    try {
      const next = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      expect((await get('warehouse', path(next.id, 'finish'))).body).toMatchObject({ leavingAsks: ['PAYMENT_DUE_AT_SHIP'], notPaid: [expect.any(String)] })
    } finally {
      await w.force(`DELETE FROM "DepositRequest" WHERE id = $1`, [extra])
    }
  })

  it('what is open about the price is asked at the same moment: said before the press, passed with it, kept in the history; never a stop', async () => {
    const line = w.lines.alpha2.BLK
    const [before] = (await w.admin<Json>(`SELECT "unitPrice", "netAmount", "vatAmount" FROM "SalesOrderLine" WHERE id = $1`, [line])) as [Json]
    const task = newId()
    await w.force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0 WHERE id = $1`, [line])
    await w.force(`INSERT INTO "ApprovalTask" (id, "tenantId", kind, "recordType", "recordId", "companyId", summary, preview, fingerprint, "requestedById", status) SELECT $1, "tenantId", 'SALES_ORDER', 'SalesOrder', id, "companyId", 'A price', '{"changes": []}', repeat('a', 64), $3, 'PENDING' FROM "SalesOrder" WHERE id = $2`, [task, w.orders.alpha2, newId()])
    try {
      const asks = ['PRICE_YES_WAITS', 'PRICE_TO_FOLLOW']
      const shipment = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      const look = await get('warehouse', path(shipment.id, 'finish'))
      expect(look.body, look.text).toMatchObject({ leavingAsks: asks, notPaid: [] })
      // Packed without a word about it: only the leaving asks.
      const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })
      expect(done.status, done.text).toBe(200)
      expect((await get('warehouse', `/shipping/shipments/${shipment.id}`)).body.shipment).toMatchObject({ paymentDue: false, leavingAsks: asks })
      const asked = await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, {})
      expect([asked.status, asked.body.error.issues.map((issue: Json) => issue.path)]).toEqual([409, asks.map((kind) => `warning/${kind}`)])
      // Half of it passed asks the other half; a sum is never in the words.
      const half = await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, { overrides: ['PRICE_TO_FOLLOW'] })
      expect(half.body.error.issues).toMatchObject([{ path: 'warning/PRICE_YES_WAITS', message: expect.not.stringMatching(/\d/) }])
      const gone = await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, { overrides: asks })
      expect(gone.status, gone.text).toBe(200)
      const [kept] = (await w.admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'shipping.ship' ORDER BY at DESC LIMIT 1`, [shipment.id])) as [Json]
      expect(kept.after.passedWarnings).toEqual(asks)
      // A second person said no, and no rule asks for their yes any more: nothing of it is left to say (with a rule: sales/order-price).
      await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OTHER', "rejectReason" = 'Too low' WHERE id = $1`, [task, newId()])
      const next = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      expect((await get('warehouse', path(next.id, 'finish'))).body.leavingAsks).toEqual(['PRICE_TO_FOLLOW'])
    } finally {
      await w.force(`DELETE FROM "ApprovalTask" WHERE id = $1`, [task])
      await w.force(`UPDATE "SalesOrderLine" SET "priceToFollow" = false, "unitPrice" = $2, "netAmount" = $3, "vatAmount" = $4 WHERE id = $1`, [line, before.unitPrice, before.netAmount, before.vatAmount])
    }
  })

  it('the papers of several come as one PDF; another customer’s among them is not found', async () => {
    const [one, two] = [await draft([{ colour: 'RED', size: '50', quantity: 1 }]), await draft([{ colour: 'RED', size: '54', quantity: 1 }])]
    const noteFiles: string[] = []
    for (const each of [one, two]) {
      const done = await post('warehouse', path(each.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })
      expect(done.status, done.text).toBe(200)
      noteFiles.push(done.body.note.fileId)
    }
    // The label printer took the labels: only the notes come, and no box is said to have a label from here.
    const marked = () => w.admin<Json>(`SELECT 1 FROM "Parcel" WHERE "shipmentId" = ANY ($1::uuid[]) AND "marksPrintedAt" IS NOT NULL`, [[one.id, two.id]])
    const notes = await post('warehouse', path(one.id, 'papers'), { and: [two.id], labels: false })
    expect([notes.status, notes.text.slice(0, 5), (await marked()).length], notes.text.slice(0, 300)).toEqual([200, '%PDF-', 0])
    const paper = await post('warehouse', path(one.id, 'papers'), { and: [two.id] })
    expect([paper.status, paper.text.slice(0, 5)]).toEqual([200, '%PDF-'])
    const printed = await w.admin<Json>(`SELECT "marksPrintedAt" FROM "Parcel" WHERE "shipmentId" = ANY ($1::uuid[])`, [[one.id, two.id]])
    expect(printed).toHaveLength(2)
    expect(printed.every((box) => box.marksPrintedAt !== null)).toBe(true)
    expect((await post('warehouse', path(one.id, 'papers'), { and: [newId()] })).status).toBe(404)
    // The goods arrived: the note is printed again, no box gets a label any more, and the courier's used label stays away.
    const pages = (answer: { readonly text: string }) => answer.text.match(/\/Type\s*\/Page\b/g)?.length ?? 0
    const arrived = (status: 'SHIPPED' | 'DELIVERED') => w.force(`UPDATE "Shipment" SET status = $2::"ShipmentStatus", "deliveredAt" = CASE $2 WHEN 'DELIVERED' THEN now() END WHERE id = $1`, [one.id, status])
    await arrived('DELIVERED')
    await w.force(`UPDATE "Parcel" SET "marksPrintedAt" = NULL WHERE "shipmentId" = $1`, [one.id])
    const later = await post('warehouse', path(one.id, 'papers'), {})
    expect([later.status, later.text.slice(0, 5)], later.text.slice(0, 300)).toEqual([200, '%PDF-'])
    expect(await w.admin<Json>(`SELECT 1 FROM "Parcel" WHERE "shipmentId" = $1 AND "marksPrintedAt" IS NOT NULL`, [one.id])).toEqual([])
    // With a label that the customer gave (here the other note's file stands for it): only while the goods are on their way.
    await w.force(`UPDATE "StoredFile" SET "recordType" = 'Shipment', "recordId" = $1, category = 'CUSTOMER_LABEL' WHERE id = $2`, [one.id, noteFiles[1]])
    expect(pages(await post('warehouse', path(one.id, 'papers'), {}))).toBe(pages(later))
    await arrived('SHIPPED')
    expect(pages(await post('warehouse', path(one.id, 'papers'), { labels: false }))).toBeGreaterThan(pages(later))
    // Goods that arrived without a note were packed all the same.
    const bare = await draft([{ colour: 'RED', size: '50', quantity: 1 }])
    await w.force(`UPDATE "Shipment" SET status = 'DELIVERED', "deliveredAt" = now() WHERE id = $1`, [bare.id])
    const none = await post('warehouse', path(bare.id, 'papers'), {})
    expect([none.status, none.body.error?.message], none.text).toEqual([409, 'This shipment has no delivery note.'])
  })
})

describe('a paper that can not be printed now', () => {
  it('the file store is down: the press says so, the PDF never comes without the note, and it is there once the store is back', async () => {
    const shipment = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
    const down = async (): Promise<never> => {
      throw new DomainError('conflict', 'The file store does not answer.')
    }
    useFiles({ ...files, storage: { ...files.storage, put: down, read: down } })
    const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })
    expect(done.status, done.text).toBe(200)
    expect(done.body).toMatchObject({ shipment: { status: 'PACKED' }, labels: { due: true }, note: { state: 'MADE', printed: false, fileId: null, problem: expect.stringContaining('PDF') } })
    const without = await post('warehouse', path(shipment.id, 'papers'), {})
    expect([without.status, without.body.error?.issues?.[0]?.path], without.text).toEqual([409, 'refusal/NOTE_NOT_READY'])

    useFiles(files)
    const caller = callerFor(w.h.database, { audience: 'office', tenantId: w.tenantId, actorId: newId(), requestId: newId(), grants: [{ permissions: [...templateOf('warehouse')!.permissions], companies: 'all', sites: 'all', parties: 'all' }] })
    const { pdf } = await papersPdf(files, { caller, system: (tenantId) => callerFor(w.h.database, systemContext(tenantId, 'papers-test')) }, [shipment.id])
    const [note] = await w.admin<Json>(`SELECT count(*)::int AS n FROM "GeneratedDocument" g JOIN "Ddt" d ON d.id = g."recordId" WHERE d."shipmentId" = $1`, [shipment.id])
    // The label and the note.
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)!.length, JSON.stringify(note)).toBeGreaterThanOrEqual(2)
  })
})

describe('a customer over the credit limit', () => {
  it('"make the paper, and it leaves" packs it with its paper, asks the yes, and only the leaving waits', async () => {
    const [terms, rule] = [newId(), newId()]
    const [{ id: role }] = (await w.admin<Json>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'finance'`, [w.tenantId])) as [Json]
    await w.force(`INSERT INTO "PartyCompanyTerms" (id, "tenantId", "companyId", "partyId", "creditLimitAmount", "creditLimitCurrency") VALUES ($1, $2, $3, $4, 1, 'EUR')`, [terms, w.tenantId, w.companyId, w.alpha])
    await w.force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverRoleId", sequence, active, "effectiveFrom") VALUES ($1, $2, $3, 'CREDIT_OVERRIDE', 'Seed limit', '{"combinator":"and","rows":[{"id":"r1","field":"overLimit","operator":"isTrue","value":null}]}'::jsonb, $4, 10, true, now() - interval '1 day')`, [rule, w.tenantId, w.companyId, role])
    try {
      const requests = (id: string) => w.admin<Json>(`SELECT t.status::text FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE t.kind = 'CREDIT_OVERRIDE' AND c."recordId" = $1`, [id])
      // Nobody has the role that may say yes: nothing is asked, and the answer never says that it is.
      const early = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      const alone = await post('warehouse', path(early.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], leaves: true })
      expect(alone.body, alone.text).toMatchObject({ shipment: { status: 'PACKED' }, left: false, waits: { for: 'CREDIT', asked: false } })
      expect(await requests(early.id)).toEqual([])
      // Somebody gets the role: "It left" asks them.
      const approver = newId()
      await w.admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, 'seed-finish-yes@example.com', 'Seed Fiona', 'ACTIVE', 'OFFICE')`, [approver, w.tenantId])
      await w.admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), w.tenantId, approver, role])
      const left = await post('warehouse', `/shipping/shipments/${early.id}/ship`, {})
      expect([left.status, left.body.error?.issues?.[0]?.path], left.text).toEqual([409, 'credit/ASKED'])
      expect(await requests(early.id)).toEqual([{ status: 'PENDING' }])

      const cell = await w.release(w.lines.alpha2.BLK, '54', 1)
      const press = { create: { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] }, boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' }, leaves: true }
      const done = await post('warehouse', '/shipping/finish', press)
      expect(done.status, done.text).toBe(201)
      expect(done.body).toMatchObject({ shipment: { status: 'PACKED' }, left: false, waits: { for: 'CREDIT', asked: true }, note: { state: 'MADE' } })
      const asked = await w.admin<Json>(`SELECT t.status::text FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE t.kind = 'CREDIT_OVERRIDE' AND c."recordId" = $1`, [done.body.shipment.id])
      expect(asked).toEqual([{ status: 'PENDING' }])
      // Pressed again it waits for the same yes.
      expect((await post('warehouse', `/shipping/shipments/${done.body.shipment.id}/ship`, {})).status).toBe(409)
      expect((await w.admin<Json>(`SELECT count(*)::int AS n FROM "CreditCheck" WHERE "recordId" = $1`, [done.body.shipment.id]))[0]!.n).toBe(1)
      // Undo cancels the shipment this press made: nobody has to say yes to it any more.
      expect((await post('warehouse', path(done.body.shipment.id, 'take-back'), { withShipment: true })).status).toBe(200)
      expect(await w.admin<Json>(`SELECT t.status::text FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE t.kind = 'CREDIT_OVERRIDE' AND c."recordId" = $1`, [done.body.shipment.id])).toEqual([{ status: 'WITHDRAWN' }])
      // A shipment that is there already: the same.
      const planned = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      const second = await post('warehouse', path(planned.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], leaves: true })
      expect(second.body, second.text).toMatchObject({ shipment: { status: 'PACKED' }, left: false, waits: { for: 'CREDIT', asked: true } })
      // On another day too: goods that stay keep the note they have.
      await w.force(`UPDATE "Ddt" SET "documentDate" = "documentDate" - 2 WHERE id = $1`, [second.body.note.id])
      const third = await post('warehouse', path(planned.id, 'finish'), { leaves: true, newNote: true })
      expect(third.body, third.text).toMatchObject({ left: false, waits: { for: 'CREDIT' }, note: { state: 'THERE', id: second.body.note.id } })
      expect((await w.admin<Json>(`SELECT count(*)::int AS n FROM "Ddt" WHERE "shipmentId" = $1`, [planned.id]))[0]!.n).toBe(1)
    } finally {
      await w.force(`UPDATE "ApprovalRule" SET active = false WHERE id = $1`, [rule])
      await w.force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = NULL, "creditLimitCurrency" = NULL WHERE id = $1`, [terms])
    }
  })
})

describe('two customers with one name', () => {
  it('each is said with its number behind the name, where it is packed and in the lists; and only while they share it', async () => {
    const shipment = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
    const [mine] = (await w.admin<Json>(`SELECT code, "legalName", "tradeName" FROM "Party" WHERE id = $1`, [w.alpha])) as [Json]
    const [beta] = (await w.admin<Json>(`SELECT id, "tradeName", status::text FROM "Party" WHERE code = 'BRAND-BETA'`)) as [Json]
    const short = mine.tradeName ?? mine.legalName
    const said = async () => {
      const window = (await get('warehouse', path(shipment.id, 'finish'))).body.customer.name
      const row = (await get('warehouse', '/shipping/shipments?limit=100')).body.shipments.find((one: Json) => one.id === shipment.id)
      const ready = (await get('warehouse', '/shipping/ready?limit=100')).body.orders.filter((order: Json) => order.partyId === w.alpha).map((order: Json) => order.party.tradeName ?? order.party.legalName)
      return [window, row.partyTradeName ?? row.partyName, ...new Set(ready)]
    }
    expect(new Set(await said())).toEqual(new Set([short]))
    // Written in another way, it is the same name to who reads it.
    await w.force(`UPDATE "Party" SET "tradeName" = $2 WHERE id = $1`, [beta.id, short.toUpperCase()])
    try {
      expect(new Set(await said())).toEqual(new Set([`${short} (${mine.code})`]))
      // One in the archive gets no goods any more: nobody mixes it up.
      await w.force(`UPDATE "Party" SET status = 'ARCHIVED' WHERE id = $1`, [beta.id])
      expect(new Set(await said())).toEqual(new Set([short]))
    } finally {
      await w.force(`UPDATE "Party" SET "tradeName" = $2, status = $3::"PartyStatus" WHERE id = $1`, [beta.id, beta.tradeName, beta.status])
    }
  })
})

describe('one packer for one box', () => {
  it('names who has it, and lets another take it over on purpose', async () => {
    const shipment = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
    expect((await w.floorKeyed('pia', 'POST', `/shipping/packer/${shipment.id}/open`, {}, key())).status).toBe(200)
    const stopped = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })
    expect(stopped.status).toBe(409)
    expect(stopped.body.error.issues[0].path).toBe('refusal/PACKED_BY_OTHER')
    expect((await get('warehouse', path(shipment.id, 'finish'))).body.packer).toMatchObject({ mine: false })
    expect((await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], takeOver: true })).status).toBe(200)
  })
})

describe('garments with a number of their own', () => {
  it('writes them by itself when there is no choice, else asks which', async () => {
    const seeded = w.seed.draftShipmentId
    const window = await get('warehouse', path(seeded, 'finish'))
    expect(window.status, window.text).toBe(200)
    const [need] = window.body.numbers as Json[]
    if (need) {
      const asked = await post('warehouse', path(seeded, 'finish'), { boxes: [{ parcelId: window.body.boxes[0].parcelId, grossWeightKg: '3' }] })
      expect(asked.status).toBe(409)
      expect(asked.body.error.issues[0].path).toBe('refusal/SERIALS_NEEDED')
    }
    const done = await post('warehouse', path(seeded, 'finish'), { boxes: [{ parcelId: window.body.boxes[0].parcelId, grossWeightKg: '3' }], serials: need ? need.free.slice(0, need.missing) : [] })
    expect(done.status, done.text).toBe(200)
    const packed = await w.admin<Json>(`SELECT count(*)::int AS n FROM "GarmentSerial" g JOIN "ShipmentLine" l ON l.id = g."shipmentLineId" WHERE l."shipmentId" = $1`, [seeded])
    expect(packed[0]!.n).toBe(done.body.boxes[0].pieces)
  })
})

describe('who may not', () => {
  it('another customer’s shipment is not found, and planning is not packing', async () => {
    const shipment = await draft([{ colour: 'RED', size: '50', quantity: 1 }])
    for (const what of ['finish', 'take-back', 'papers']) expect((await post('betaOnly', path(shipment.id, what), {})).status, what).toBe(404)
    expect((await get('betaOnly', path(shipment.id, 'finish'))).status).toBe(404)
    for (const session of ['planner', 'sales', 'reader'] as const) expect((await post(session, path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })).status, session).toBe(403)
    expect(await stateOf(shipment.id)).toMatchObject({ status: 'DRAFT', boxes: 0 })
  })

  it('a courier typed for one customer is offered to nobody who sees only another', async () => {
    const theirs = await draft([{ colour: 'RED', size: '50', quantity: 1 }])
    await w.force(`UPDATE "Shipment" SET "carrierName" = 'Seed Nephew With A Van', "transportBy" = 'CARRIER' WHERE id = $1`, [theirs.id])
    const cell = await w.release(w.lines.beta1.BLK, '50', 1)
    const made = await post('warehouse', '/shipping/shipments', { salesOrderId: w.orders.beta1, lines: [{ workOrderSizeId: cell, quantity: 1 }] })
    expect(made.status, made.text).toBe(201)
    const offered = async (session: 'warehouse' | 'betaOnly') => {
      const window = await get(session, path(made.body.shipment.id, 'finish'))
      expect(window.status, window.text).toBe(200)
      return (window.body.couriers as Json[]).map((courier) => courier.name)
    }
    expect(await offered('warehouse')).toContain('Seed Nephew With A Van')
    expect(await offered('betaOnly')).not.toContain('Seed Nephew With A Van')
  })
})

describe('what a paper says stays true', () => {
  it('a box that was closed and printed, then takes one more piece, is no longer the box of its label', async () => {
    const first = await draft([{ colour: 'BLK', size: '52', quantity: 1 }])
    const cell = await w.release(w.lines.alpha2.RED, '52', 1)
    // The bench closed box 1 and printed its label; the office adds a piece to the shipment and packs it.
    const [box] = [newId()]
    await w.force(`INSERT INTO "Parcel" (id, "tenantId", "siteId", "partyId", "shipmentId", seq, "grossWeightKg", "cartonNumber", "cartonCount", "marksPrintedAt") SELECT $1, "tenantId", "siteId", "partyId", id, 1, 1.5, 1, 1, now() FROM "Shipment" WHERE id = $2`, [box, first.id])
    await w.force(`UPDATE "ShipmentLine" SET "parcelId" = $1 WHERE "shipmentId" = $2`, [box, first.id])
    const more = await w.office('warehouse', 'POST', `/shipping/shipments/${first.id}/lines`, { lines: [{ workOrderSizeId: cell, quantity: 1 }] })
    expect(more.status, more.text).toBe(200)
    const done = await post('warehouse', path(first.id, 'finish'), { boxes: [{ parcelId: box, grossWeightKg: '2.6' }] })
    expect(done.status, done.text).toBe(200)
    // Its label is due again (no printer here: not printed, and never "printed already").
    expect(done.body.labels).toMatchObject({ due: true, printed: false })
    expect((await w.admin<Json>(`SELECT "marksPrintedAt" FROM "Parcel" WHERE id = $1`, [box]))[0]!.marksPrintedAt).toBeNull()
  })

  it('"They collect" does not wipe a courier that a note names', async () => {
    const shipment = await draft([{ colour: 'BLK', size: '54', quantity: 1 }])
    expect((await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], transport: { kind: 'COURIER', courierName: 'Seed Parcel' } })).status).toBe(200)
    const changed = await post('warehouse', path(shipment.id, 'finish'), { transport: { kind: 'THEY_COLLECT' }, leaves: true })
    expect([changed.status, changed.body.error?.issues?.[0]?.path], changed.text).toEqual([409, 'refusal/DECLARED'])
    expect(await stateOf(shipment.id)).toMatchObject({ transportBy: 'CARRIER', carrierName: 'Seed Parcel' })
  })

  it('a site with no usual words for its boxes makes the note all the same', async () => {
    const [{ usual }] = (await w.admin<Json>(`SELECT "defaultGoodsAppearance" AS usual FROM "ShippingSettings" WHERE id = $1`, [w.siteId])) as [Json]
    await w.force(`UPDATE "ShippingSettings" SET "defaultGoodsAppearance" = NULL WHERE id = $1`, [w.siteId])
    try {
      const shipment = await draft([{ colour: 'RED', size: '54', quantity: 1 }])
      const done = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' } })
      expect(done.status, done.text).toBe(200)
      expect((await w.admin<Json>(`SELECT appearance FROM "Ddt" WHERE id = $1`, [done.body.note.id]))[0]!.appearance).toMatch(/scatole di cartone|cardboard boxes/)
    } finally {
      await w.force(`UPDATE "ShippingSettings" SET "defaultGoodsAppearance" = $2 WHERE id = $1`, [w.siteId, usual])
    }
  })
})

describe('the day and the hour a note says', () => {
  const zoned = (zone: string) => w.force(`UPDATE "Site" SET timezone = $1 WHERE id = $2`, [zone, w.siteId])
  const dayIn = (zone: string, at = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(at)
  const row = async (id: string) => ((await get('warehouse', '/shipping/shipments?limit=100')).body.shipments as Json[]).find((entry) => entry.id === id)!
  const notesOf = (id: string) => w.admin<Json>(`SELECT d.number, d."documentDate"::text AS day, EXISTS (SELECT 1 FROM "DdtCancellation" c WHERE c."ddtId" = d.id) AS annulled FROM "Ddt" d WHERE d."shipmentId" = $1 ORDER BY d."issuedAt", d.id`, [id])
  const textOf = async (id: string) => {
    const { row: ddt } = await w.system.withClient(async (client) => ({ row: (await readDdt(client, id))! }))
    return startForPaper(ddt)
  }

  it('is the site’s own day; a site that numbered in tomorrow never blocks the ones behind it', async () => {
    // The place on earth that is a day ahead of the other for most of the day.
    const [east, west] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']
    try {
      await zoned(east)
      const first = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      expect((await post('warehouse', path(first.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })).status).toBe(200)
      expect((await notesOf(first.id))[0]!.day).toBe(dayIn(east))
      expect((await row(first.id)).noteDay).toBeNull()
      // An hour of the site behind: its own day is before the last number's. The series goes on, one day ahead at most.
      const behind = 'Europe/Rome'
      await zoned(behind)
      const second = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
      const answer = await post('warehouse', path(second.id, 'finish'), { boxes: [{ grossWeightKg: '1' }] })
      expect(answer.status, answer.text).toBe(200)
      expect((await notesOf(second.id))[0]!.day).toBe(dayIn(east))
      expect(dayIn(west) <= dayIn(east)).toBe(true)
    } finally {
      await zoned('Europe/Rome')
      await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
    }
  })

  it('made at the packing it says no hour: whoever takes the goods writes it; once they left it is the moment they left', async () => {
    const shipment = await draft([{ colour: 'RED', size: '54', quantity: 1 }])
    const packed = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' } })
    expect(packed.status, packed.text).toBe(200)
    expect(await textOf(packed.body.note.id)).toBeNull()
    await w.force(`UPDATE "Ddt" SET "issuedAt" = "issuedAt" - interval '2 hours', "startAt" = "startAt" - interval '2 hours' WHERE id = $1`, [packed.body.note.id])
    expect((await post('warehouse', `/shipping/shipments/${shipment.id}/ship`, {})).status).toBe(200)
    const [{ left }] = (await w.admin<Json>(`SELECT "shippedAt" AS left FROM "Shipment" WHERE id = $1`, [shipment.id])) as [Json]
    expect(await textOf(packed.body.note.id)).toBe(new Date(left as string).toISOString())
  })

  it('fetched on another day: a new note with the same press, the old one annulled; or the old one goes with it', async () => {
    const packOn = async (): Promise<{ id: string; version: number }> => {
      const shipment = await draft([{ colour: 'BLK', size: '54', quantity: 1 }])
      const packed = await post('warehouse', path(shipment.id, 'finish'), { boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' } })
      expect(packed.status, packed.text).toBe(200)
      expect((await row(shipment.id)).noteDay).toBeNull()
      await w.force(`UPDATE "Ddt" SET "documentDate" = "documentDate" - 2 WHERE id = $1`, [packed.body.note.id])
      return { id: shipment.id, version: packed.body.shipment.version }
    }
    const one = await packOn()
    expect((await row(one.id)).noteDay).toBe(new Date(Date.parse(`${dayIn('Europe/Rome')}T00:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10))
    // Who may not annul a note is told so, and nothing changes.
    const fresh = await post('warehouse', path(one.id, 'finish'), { version: one.version, leaves: true, newNote: true })
    expect(fresh.status, fresh.text).toBe(200)
    expect(fresh.body).toMatchObject({ left: true, note: { state: 'MADE', fileId: expect.any(String) }, shipment: { status: 'SHIPPED' } })
    const notes = await notesOf(one.id)
    expect(notes.map((note) => note.annulled)).toEqual([true, false])
    expect(notes[1]).toMatchObject({ number: fresh.body.note.number, day: dayIn('Europe/Rome') })

    const two = await packOn()
    expect((await post('warehouse', `/shipping/shipments/${two.id}/ship`, {})).status).toBe(200)
    expect((await notesOf(two.id)).map((note) => note.annulled)).toEqual([false])
  })
})

describe('the courier’s own label at the door', () => {
  it('one that cannot be read is refused in both languages and goes at once; the next one is the label', async () => {
    const { id } = await draft([{ colour: 'BLK', size: '50', quantity: 1 }])
    const system = callerFor(w.h.database, systemContext(w.tenantId, 'label-test'))
    const send = async (body: Buffer, contentType: string) => {
      const announced = await post('warehouse', path(id, 'label-file'), { originalName: 'courier-label', contentType, sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') })
      expect(announced.status, announced.text).toBeLessThan(300)
      const fileId = announced.body.fileId as string
      const [row] = await w.admin<{ storeAccountId: string; storageKey: string }>('SELECT "storeAccountId", "storageKey" FROM "StoredFile" WHERE id = $1', [fileId])
      await files.storage.put(system, row!.storeAccountId, { key: row!.storageKey, contentType, body, sha256: createHash('sha256').update(body).digest('hex') })
      const answer = await post('warehouse', path(id, `label-file/${fileId}/complete`))
      const [after] = await w.admin<{ status: string }>('SELECT status::text FROM "StoredFile" WHERE id = $1', [fileId])
      // The page asks once more when the answer did not arrive.
      const again = await post('warehouse', path(id, `label-file/${fileId}/complete`))
      expect([again.status, again.body.error?.issues?.[0]?.path]).toEqual([answer.status, answer.body.error?.issues?.[0]?.path])
      return { answer, status: after!.status, bytes: await files.storage.read(system, row!.storeAccountId, row!.storageKey, 1_000_000) }
    }
    const label = await sharp({ create: { width: 60, height: 90, channels: 3, background: '#ffffff' } }).png().toBuffer()
    for (const [body, type] of [[label.subarray(0, 60), 'image/png'], [Buffer.from('%PDF-1.4 seed'), 'application/pdf']] as const) {
      const bad = await send(Buffer.from(body), type)
      expect(bad.answer.status, bad.answer.text).toBe(409)
      expect(bad.answer.body.error.issues[0]).toMatchObject({ path: 'refusal/LABEL_UNREADABLE', words: { it: expect.stringContaining('non si può leggere') } })
      expect([bad.status, bad.bytes]).toEqual(['DELETED', null])
    }
    const good = await send(label, 'image/png')
    expect(good.answer.status, good.answer.text).toBe(200)
    expect([good.status, good.answer.body.labelFiles.length]).toEqual(['AVAILABLE', 1])
  })
})
