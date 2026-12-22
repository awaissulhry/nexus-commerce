import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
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
import { packagesWorld, type Json, type World } from '../packages/testing/world'

/**
 * The one question where goods leave, at every door, with the real routes on a real database: garments without a label, a box label that is
 * not true any more, a payment and a price are asked in one refusal; each is put right or passed with what it needs. Made-up data.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
const WAREHOUSE = newId()

const post = (url: string, body: Json = {}) => w.office('warehouse', 'POST', url, body)
const asks = (answer: { status: number; body: Json }): string[] => (answer.status === 409 ? answer.body.error.issues.map((issue: Json) => issue.path) : [`status ${answer.status}`])
/** The garments of this size have no label: they were released before it was on them. */
const without = (cellId: string) => w.force(`UPDATE "WorkOrderSize" SET "labelsCountedFrom" = NULL WHERE id = $1`, [cellId])
const lastOf = async (id: string, action: string): Promise<Json> => (await w.admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = $2 ORDER BY at DESC, id DESC LIMIT 1`, [id, action]))[0]!.after

/** Packed, with no delivery note (its invoice travels with it), so the app prints nothing by itself. */
async function packed(way?: { readonly ourWarehouse: true }): Promise<{ id: string; cellId: string }> {
  const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
  const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 2 }], ...(way ? { destination: { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE } } : {}) })
  expect(made.status, made.text).toBe(201)
  const id = made.body.shipment.id as string
  expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
  const done = await post(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, print: false })
  expect(done.status, done.text).toBe(200)
  return { id, cellId }
}

beforeAll(async () => {
  w = await packagesWorld('leaving-door')
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.force(`INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'WH-DOOR', 'name', 'Demo warehouse', 'kind', 'WAREHOUSE', 'address', '{"line1": "Demo Street 1", "postalCode": "20100", "city": "Milano", "province": "MI", "country": "IT"}'::jsonb) FROM "Site" s WHERE s.id = $2))`, [WAREHOUSE, w.siteId])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'leaving-door-'))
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

// Each test begins with garments that have their label, whatever the one before left behind.
beforeEach(() => w.force(`UPDATE "WorkOrderSize" SET "labelsCountedFrom" = '2100-01-01'`))

describe('"It left"', () => {
  it('garments without a label and an open payment stand in one refusal; the labels need a reason, and the history keeps it', async () => {
    const { id, cellId } = await packed()
    await without(cellId)
    const milestone = newId()
    await w.force(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, status) SELECT $1, o."tenantId", o."companyId", o.id, o."partyId", 91, 'BEFORE_SHIPPING', 10000, 'OPEN' FROM "SalesOrder" o WHERE o.id = $2`, [milestone, w.orders.alpha2])
    try {
      const asked = await post(`/shipping/shipments/${id}/ship`)
      expect(asks(asked)).toEqual(['override/GARMENT_LABELS_OWED', 'warning/PAYMENT_DUE_AT_SHIP'])
      expect(asked.body.error.issues[0]).toMatchObject({ message: '2 garments have no label yet.', words: { it: '2 capi non hanno ancora l’etichetta.' } })
      // One of the two is no yes for the other; a reason too short is none.
      expect(asks(await post(`/shipping/shipments/${id}/ship`, { overrides: ['PAYMENT_DUE_AT_SHIP'] }))).toEqual(['override/GARMENT_LABELS_OWED'])
      const reason = 'The customer puts the labels on'
      expect(asks(await post(`/shipping/shipments/${id}/ship`, { override: { reason, codes: ['GARMENT_LABELS_OWED'] } }))).toEqual(['warning/PAYMENT_DUE_AT_SHIP'])
      const gone = await post(`/shipping/shipments/${id}/ship`, { override: { reason, codes: ['GARMENT_LABELS_OWED'] }, overrides: ['PAYMENT_DUE_AT_SHIP'] })
      expect(gone.status, gone.text).toBe(200)
      expect(await lastOf(id, 'shipping.ship')).toMatchObject({ status: 'SHIPPED', passedWarnings: ['PAYMENT_DUE_AT_SHIP'], overridden: { codes: ['GARMENT_LABELS_OWED'], reason } })
    } finally {
      await w.force(`DELETE FROM "SalesOrderMilestone" WHERE id = $1`, [milestone])
    }
  })

  it('a box label printed before the address changed is asked about; printed again it leaves without a word; one nobody printed is not asked', async () => {
    const { id } = await packed()
    const print = () => post(`/shipping/packing/${id}/cartons/marks/pdf`)
    const move = async (line1: string) => {
      const shipToAddressId = newId()
      await w.force(`INSERT INTO "PartyAddress" SELECT * FROM jsonb_populate_record(NULL::"PartyAddress", (SELECT to_jsonb(a) || jsonb_build_object('id', $1::uuid, 'line1', $3::text, 'isDefaultBillTo', false, 'isDefaultShipTo', false) FROM "PartyAddress" a WHERE a."partyId" = $2 AND 'SHIP_TO' = ANY (a.kinds::text[]) LIMIT 1))`, [shipToAddressId, w.alpha, line1])
      const moved = await w.office('warehouse', 'PATCH', `/shipping/shipments/${id}`, { shipToAddressId })
      expect(moved.status, moved.text).toBe(200)
    }
    // Nobody printed a label: a new address asks nothing. The leaving is tried with something that stops it, so nothing goes.
    await w.force(`UPDATE "WorkOrderSize" SET "labelsCountedFrom" = NULL WHERE id = (SELECT "workOrderSizeId" FROM "ShipmentLine" WHERE "shipmentId" = $1 LIMIT 1)`, [id])
    await move('Seed Road 1')
    expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/GARMENT_LABELS_OWED'])
    expect((await print()).status).toBe(200)
    expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/GARMENT_LABELS_OWED'])
    await move('Seed Road 2')
    const asked = await post(`/shipping/shipments/${id}/ship`)
    expect(asks(asked)).toEqual(['override/GARMENT_LABELS_OWED', 'override/BOX_LABEL_AGAIN'])
    expect(asked.body.error.issues[1].message).toMatch(/^The label of box 1 must be printed again/)
    await w.force(`UPDATE "WorkOrderSize" SET "labelsCountedFrom" = '2100-01-01' WHERE id = (SELECT "workOrderSizeId" FROM "ShipmentLine" WHERE "shipmentId" = $1 LIMIT 1)`, [id])
    expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/BOX_LABEL_AGAIN'])
    expect((await print()).status).toBe(200)
    const gone = await post(`/shipping/shipments/${id}/ship`)
    expect(gone.status, gone.text).toBe(200)
  })
})

describe('out of our own warehouse', () => {
  it('"Send on" and "Send pieces" ask for the labels too, the pieces only for their own; the way to our warehouse asks nothing about money', async () => {
    const { id, cellId } = await packed({ ourWarehouse: true })
    const milestone = newId()
    await w.force(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, status) SELECT $1, o."tenantId", o."companyId", o.id, o."partyId", 92, 'BEFORE_SHIPPING', 10000, 'OPEN' FROM "SalesOrder" o WHERE o.id = $2`, [milestone, w.orders.alpha2])
    try {
      const left = await post(`/shipping/shipments/${id}/ship`)
      expect(left.status, left.text).toBe(200)
      expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
      await without(cellId)
      expect(asks(await post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null }))).toEqual(['override/GARMENT_LABELS_OWED', 'warning/PAYMENT_DUE_AT_SHIP'])
      const [line] = await w.admin<{ id: string }>(`SELECT id::text AS id FROM "ShipmentLine" WHERE "shipmentId" = $1`, [id])
      const piece = { pieces: [{ shipmentLineId: line!.id, quantity: 1 }], to: { name: 'Seed Rider', line1: 'Seed Way 3', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT' }, transportBy: 'SENDER', packages: 1, grossWeightKg: '1' }
      const asked = await post(`/shipping/shipments/${id}/warehouse-parts`, piece)
      expect([asks(asked), asked.body.error.issues[0].message]).toEqual([['override/GARMENT_LABELS_OWED', 'warning/PAYMENT_DUE_AT_SHIP'], '1 garment has no label yet.'])
      const passed = { override: { reason: 'The rider sews it on', codes: ['GARMENT_LABELS_OWED'] }, overrides: ['PAYMENT_DUE_AT_SHIP'] }
      const sent = await post(`/shipping/shipments/${id}/warehouse-parts`, { ...piece, ...passed })
      expect(sent.status, sent.text).toBe(201)
    } finally {
      await w.force(`DELETE FROM "SalesOrderMilestone" WHERE id = $1`, [milestone])
    }
  })
})
