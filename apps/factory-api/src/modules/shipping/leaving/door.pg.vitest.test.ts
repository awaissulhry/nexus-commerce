import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Redis } from 'ioredis'
import { newId } from '@nexus/factory-domain/core/ids'
import { LABEL_POINTS } from '@nexus/factory-domain/quality/final/tiles'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor } from '../../../core/command'
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { systemContext } from '../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { createMarket } from '../../compliance/markets/markets'
import { createRequirement } from '../../compliance/requirements/requirements'
import { syncSystemHolds, systemHoldsHandler } from '../holds/system'
import { packageHandlers } from '../packages/handlers'
import { askOf, packagesWorld, type Json, type World } from '../packages/testing/world'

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
/**
 * The check these garments were released from, as it was signed (what it says of the bag and the papers is good), and labels for all of them but
 * `less`, printed `at`. Gives the way back: the tests share one check.
 */
async function checkedAndPrinted(cellId: string, points: readonly Json[], at: string, less = 0): Promise<() => Promise<void>> {
  await without(cellId)
  const [check] = await w.admin<Json>(`SELECT i.id::text AS id, i.checklist FROM "Inspection" i JOIN "QualityRelease" r ON r."inspectionId" = i.id WHERE r."workOrderSizeId" = $1 LIMIT 1`, [cellId])
  await w.force(`UPDATE "Inspection" SET checklist = $2::jsonb WHERE id = $1`, [check!.id, JSON.stringify([...points, ...['HANGTAGS', 'USER_INFORMATION', 'PACKAGING'].map((code) => ({ code, ok: true, note: null }))])])
  const label = newId()
  await w.force(
    `INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "createdAt") SELECT $1, w."tenantId", w."companyId", w."siteId", w.id, c.id, 'PRINT', 'BATCH', (SELECT sum(r.quantity)::int - $4 FROM "QualityRelease" r WHERE r."workOrderSizeId" = c.id), w."batchNumber", $3::timestamptz FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c.id = $2`,
    [label, cellId, at, less],
  )
  return async () => {
    await w.force(`UPDATE "Inspection" SET checklist = $2::jsonb WHERE id = $1`, [check!.id, JSON.stringify(check!.checklist)])
    await w.force(`DELETE FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = $1 AND (id = $2 OR kind = 'LOOKED')`, [cellId, label])
  }
}
const NOW = () => w.h.clock.now().toISOString()
const points = (codes: readonly string[], ok: boolean | null): Json[] => codes.map((code) => ({ code, ok, note: null }))
const card = async (id: string): Promise<Json> => (await w.office('warehouse', 'GET', `/production/serials/owed?shipmentId=${id}`)).body
const looked = async (id: string, cellId: string, quantity: number) => (await post('/production/serials/owed/looked', { workOrderSizeId: cellId, shipmentId: id, quantity })).status
const finish = (id: string, body: Json) => post(`/shipping/packing/${id}/finish`, body)
const forward = (id: string) => post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null })
const lastOf = async (id: string, action: string): Promise<Json> => (await w.admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = $2 ORDER BY at DESC, id DESC LIMIT 1`, [id, action]))[0]!.after

/** Another place it goes to: what a printed label says of it is not true any more. */
const movedTo = async (id: string, line1: string) => {
  const shipToAddressId = newId()
  await w.force(`INSERT INTO "PartyAddress" SELECT * FROM jsonb_populate_record(NULL::"PartyAddress", (SELECT to_jsonb(a) || jsonb_build_object('id', $1::uuid, 'line1', $3::text, 'isDefaultBillTo', false, 'isDefaultShipTo', false) FROM "PartyAddress" a WHERE a."partyId" = $2 AND 'SHIP_TO' = ANY (a.kinds::text[]) LIMIT 1))`, [shipToAddressId, w.alpha, line1])
  const moved = await w.office('warehouse', 'PATCH', `/shipping/shipments/${id}`, { shipToAddressId })
  expect(moved.status, moved.text).toBe(200)
}

/** The label of its boxes, sent to the one label printer of these tests; and what the printer said of the last one. */
const printOn = async (id: string) => {
  const printer = (await w.admin<{ id: string }>(`SELECT id FROM "Printer" WHERE code = 'LBL-DOOR'`))[0]!.id
  const boxes = await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1`, [id])
  expect((await post(`/shipping/packing/${id}/cartons/marks/print`, { printerId: printer, parcelIds: boxes.map((box) => box.id) })).status).toBe(201)
}
const lastPrint = (id: string, status: string) =>
  w.force(`UPDATE "PrintJob" SET status = $2::"PrintJobStatus", "sentAt" = now() WHERE id = (SELECT j.id FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = $1 ORDER BY j."createdAt" DESC LIMIT 1)`, [id, status])

/** Packed, with no delivery note (its invoice travels with it), so the app prints nothing by itself. */
async function packed(way?: { readonly ourWarehouse: true }, line = w.lines.alpha2.BLK): Promise<{ id: string; cellId: string }> {
  const cellId = await w.release(line, '50', 2)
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
  await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 120 WHERE "lineId" = ANY ($1::uuid[])`, [Object.values(w.lines.alpha2)])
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

/** A made-up person of the office with a role. */
async function person(id: string, name: string, roleId: string): Promise<void> {
  await w.admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`, [id, w.tenantId, `seed-${id}@example.com`, name])
  await w.admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), w.tenantId, id, roleId])
}

/**
 * The customer is over the credit limit, and a rule asks a yes for it. Gives the way back, and what was checked and asked of a shipment.
 * `greta`: somebody is there who may say yes; without anybody nobody is asked.
 */
async function overLimit(greta = true) {
  const [terms, rule, decider] = [newId(), newId(), newId()]
  const [{ id: role }] = (await w.admin<Json>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND audience = 'OFFICE' ORDER BY key LIMIT 1`, [w.tenantId])) as [Json]
  if (greta) await person(decider, 'Seed Greta', role as string)
  await w.force(`INSERT INTO "PartyCompanyTerms" (id, "tenantId", "companyId", "partyId", "creditLimitAmount", "creditLimitCurrency") VALUES ($1, $2, $3, $4, 1, 'EUR')`, [terms, w.tenantId, w.companyId, w.alpha])
  await w.force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverRoleId", sequence, active, "effectiveFrom") VALUES ($1, $2, $3, 'CREDIT_OVERRIDE', 'Seed limit at the door', '{"combinator":"and","rows":[{"id":"r1","field":"overLimit","operator":"isTrue","value":null}]}'::jsonb, $4, 10, true, now() - interval '1 day')`, [rule, w.tenantId, w.companyId, role])
  return {
    limit: (amount: number) => w.force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = $2 WHERE id = $1`, [terms, amount]),
    checks: async (id: string) => (await w.admin<Json>(`SELECT c.result::text, t.status::text AS asked FROM "CreditCheck" c LEFT JOIN "ApprovalTask" t ON t."recordId" = c.id WHERE c."recordId" = $1 ORDER BY c.id`, [id])).map((row) => `${row.result} ${row.asked}`),
    end: async () => {
      if (greta) await w.force(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [decider])
      await w.force(`UPDATE "ApprovalRule" SET active = false WHERE id = $1`, [rule])
      await w.force(`DELETE FROM "PartyCompanyTerms" WHERE id = $1`, [terms])
    },
  }
}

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

  it('what nobody at the door can answer comes before every question: a line closed short, then the credit limit, whose yes is asked at once', async () => {
    const { id, cellId } = await packed()
    await without(cellId)
    const credit = await overLimit()
    const checks = () => credit.checks(id)
    const shortened = (quantity: number | null) => w.force(`UPDATE "SalesOrderLine" SET "closedShortQuantity" = $2::int, "closedShortAt" = CASE WHEN $2::int IS NULL THEN NULL ELSE now() END, "closeShortReason" = CASE WHEN $2::int IS NULL THEN NULL ELSE 'Season over' END WHERE id = $1`, [w.lines.alpha2.BLK, quantity])
    try {
      // The line comes out of the box first: Finance is not asked about goods that do not go like this.
      await shortened(1)
      const closed = await post(`/shipping/shipments/${id}/ship`)
      expect([closed.status, closed.body.error.message], closed.text).toEqual([409, expect.stringMatching(/closed short/)])
      // The one press of the packing says the same, and asks as little.
      const pressed = await finish(id, { leaves: true, print: false })
      expect([pressed.status, pressed.body.error?.message], pressed.text).toEqual([409, expect.stringMatching(/closed short/)])
      expect(await checks()).toEqual([])
      await shortened(null)
      // Held for credit: not a word about the labels, and the yes is asked. Pressed again it is asked once.
      for (const _press of [1, 2]) expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['credit/ASKED'])
      expect(await checks()).toEqual(['HOLD PENDING'])
      // Within the limit again: now the door asks its own, and the way out writes one check.
      await credit.limit(900000000)
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/GARMENT_LABELS_OWED'])
      const gone = await post(`/shipping/shipments/${id}/ship`, { override: { reason: 'The customer puts the labels on', codes: ['GARMENT_LABELS_OWED'] } })
      expect(gone.status, gone.text).toBe(200)
      expect(await checks()).toEqual(['HOLD WITHDRAWN', 'PASS null'])
    } finally {
      await shortened(null)
      await credit.end()
    }
  })

  it('somebody said no to the yes: "It left" says who and asks nobody; "Ask again" is a press of its own, with a word', async () => {
    const { id } = await packed()
    const second = (await packed()).id
    const credit = await overLimit()
    const [{ id: who }] = (await w.admin<Json>(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'seed-finance-door@example.com', 'Seed Finance', 'ACTIVE') RETURNING id`, [newId(), w.tenantId])) as [Json]
    const again = (note?: string) => post(`/shipping/shipments/${id}/ask-credit`, note === undefined ? {} : { note })
    try {
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['credit/ASKED'])
      await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up: 9,000 is late.' WHERE "recordId" IN (SELECT c.id FROM "CreditCheck" c WHERE c."recordId" = $1)`, [id, who])
      // Pressed twice, by both doors: the same no, and nothing new is asked. The reason names money, and the warehouse sees none.
      for (const press of [() => post(`/shipping/shipments/${id}/ship`), () => post(`/shipping/shipments/${id}/ship`)]) {
        const no = await press()
        expect(asks(no)).toEqual(['credit/NO'])
        expect(no.body.error.issues[0].words).toEqual({ en: 'Held for credit. Seed Finance said no. Ask them why.', it: 'Fermo per il fido. Seed Finance ha detto di no. Chiedi il perché.' })
        expect(no.text).not.toContain('9,000')
      }
      const pressed = await finish(id, { leaves: true, print: false })
      expect(pressed.body, pressed.text).toMatchObject({ left: false, waits: { for: 'CREDIT', asked: false, no: { en: 'Held for credit. Seed Finance said no. Ask them why.' } } })
      expect(await credit.checks(id)).toEqual(['HOLD REJECTED'])
      // The app holds the shipment itself meanwhile: the list says that it waits for this alone, and the press still answers with the no.
      const system = () => syncSystemHolds(callerFor(w.h.database, systemContext(w.tenantId, 'door-credit')), [id, second])
      const row = async (of = id) => (await w.office('warehouse', 'GET', '/shipping/shipments?limit=100')).body.shipments.find((one: Json) => one.id === of)
      expect(await row()).toMatchObject({ held: false, waitsForCredit: false })
      expect(await system()).toEqual({ placed: 2, lifted: 0 })
      expect(await row()).toMatchObject({ held: true, waitsForCredit: true })
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['credit/NO'])
      // Without a word it is no question. With one it is asked, with what is so now; a second one meanwhile waits for the same answer.
      expect((await again()).status).toBe(400)
      expect((await again('They pay on Friday.')).body).toEqual({ answer: 'ASKED' })
      expect((await again('They pay on Friday.')).body).toEqual({ answer: 'WAITS' })
      expect(await credit.checks(id)).toEqual(['HOLD REJECTED', 'HOLD PENDING'])
      const [task] = await w.admin<Json>(`SELECT e.words AS note FROM "ApprovalEvent" e JOIN "ApprovalTask" t ON t.id = e."taskId" JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1 AND t.status = 'PENDING' AND e.action = 'REQUESTED'`, [id])
      expect(task).toEqual({ note: 'They pay on Friday.' })
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['credit/ASKED'])
      // A role that sends no goods asks nobody.
      expect((await w.office('reader', 'POST', `/shipping/shipments/${id}/ask-credit`, { note: 'They pay on Friday.' })).status).toBe(403)
      // Nothing holds them any more, and the app did not look yet: its own hold goes with the press, and with the question that is not needed.
      await credit.limit(900000000)
      expect([(await row()).held, (await row(second)).held]).toEqual([true, true])
      expect((await post(`/shipping/shipments/${second}/ask-credit`, { note: 'They paid.' })).body).toEqual({ answer: 'FREE' })
      expect(await row(second)).toMatchObject({ held: false, status: 'PACKED' })
      const left = await post(`/shipping/shipments/${id}/ship`)
      expect(left.status, left.text).toBe(200)
      expect((await again('They pay on Friday.')).status).toBe(409)
    } finally {
      await credit.end()
    }
  })

  it('the tag, the paper and the bag that nobody looked at are asked of the box that goes, and only an answer about them passes them', async () => {
    const other = await packed()
    const { id, cellId } = await packed()
    expect(other.cellId).toBe(cellId)
    const checks = await w.admin<Json>(`SELECT i.id::text AS id, i.checklist FROM "Inspection" i WHERE i.id IN (SELECT r."inspectionId" FROM "QualityRelease" r WHERE r."workOrderSizeId" = $1)`, [cellId])
    await w.force(`UPDATE "Inspection" SET checklist = $2::jsonb WHERE id = ANY ($1::uuid[])`, [checks.map((check) => check.id), JSON.stringify(points(['ZIPS'], true))])
    try {
      const asked = await post(`/shipping/shipments/${id}/ship`)
      expect(asks(asked)).toEqual(['override/PACK_POINTS_NOT_TICKED'])
      // Two are in this box, though four of the size and more are on their way.
      expect(asked.body.error.issues[0]).toMatchObject({ message: expect.stringMatching(/ of 2 × /), words: { it: expect.stringMatching(/ di 2 × /) } })
      const labels = { reason: 'The customer puts the labels on', codes: ['PACK_POINTS_NOT_TICKED'] }
      expect(asks(await post(`/shipping/shipments/${id}/ship`, { override: labels }))).toEqual(['override/PACK_POINTS_NOT_TICKED'])
      const reason = 'Tag, paper and bag: The customer adds them'
      const gone = await post(`/shipping/shipments/${id}/ship`, { override: { reason, codes: ['PACK_POINTS_SAID'] } })
      expect(gone.status, gone.text).toBe(200)
      expect(await lastOf(id, 'shipping.ship')).toMatchObject({ status: 'SHIPPED', overridden: { codes: ['PACK_POINTS_NOT_TICKED'], reason } })
    } finally {
      for (const check of checks) await w.force(`UPDATE "Inspection" SET checklist = $2::jsonb WHERE id = $1`, [check.id, JSON.stringify(check.checklist)])
    }
  })

  it.each([
    ['the check says that no label was there', points(LABEL_POINTS, null)],
    ['a sampling plan asked nothing of labels', points(['SEAMS'], true)],
    ['the label points were ticked before the label was there', points(LABEL_POINTS, true)],
  ])('a label that came after the check and that nobody looked at stands in the same line; one press, and they leave without a word: %s', async (_case, checklist) => {
    const { id, cellId } = await packed()
    const back = await checkedAndPrinted(cellId, checklist, NOW())
    try {
      const asked = await post(`/shipping/shipments/${id}/ship`)
      expect(asks(asked)).toEqual(['override/GARMENT_LABELS_OWED'])
      expect(asked.body.error.issues[0]).toMatchObject({ message: 'Nobody has looked at the labels of 2 garments yet.', words: { it: 'Nessuno ha ancora guardato le etichette di 2 capi.' } })
      // Who packs has them in the hands, and says it on the card of that window.
      expect(await card(id)).toMatchObject({ total: 0, toLook: 2, lines: [{ workOrderSizeId: cellId, may: { look: true } }] })
      expect(await looked(id, cellId, 2)).toBe(200)
      const gone = await post(`/shipping/shipments/${id}/ship`)
      expect(gone.status, gone.text).toBe(200)
    } finally {
      await back()
    }
  })

  it('one label that is missing does not hide the other one: both are said, and the one that is there can be looked at', async () => {
    // A size of which nothing has left yet: a label that is missing is missing here.
    const { id, cellId } = await packed(undefined, w.lines.alpha2.RED)
    const back = await checkedAndPrinted(cellId, points(LABEL_POINTS, null), NOW(), 1)
    try {
      expect((await post(`/shipping/shipments/${id}/ship`)).body.error.issues[0].message).toBe('1 garment has no label yet. Nobody has looked at the label of 1 garment yet.')
      expect(await card(id)).toMatchObject({ total: 1, toLook: 1 })
      expect(await looked(id, cellId, 1)).toBe(200)
      expect((await post(`/shipping/shipments/${id}/ship`)).body.error.issues[0].message).toBe('1 garment has no label yet.')
    } finally {
      await back()
    }
  })

  it('a box label printed before the address changed is asked about; printed again it leaves without a word; one nobody printed is not asked', async () => {
    const { id } = await packed()
    const print = () => post(`/shipping/packing/${id}/cartons/marks/pdf`)
    const move = (line1: string) => movedTo(id, line1)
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
    // There is a label on the box, the old one: to say so passes nothing.
    const onTheBox = { override: { reason: 'The label is on the box', codes: ['BOX_LABEL_NOT_OUT'] } }
    expect(asks(await post(`/shipping/shipments/${id}/ship`, onTheBox))).toEqual(['override/BOX_LABEL_AGAIN'])
    expect((await print()).status).toBe(200)
    const gone = await post(`/shipping/shipments/${id}/ship`)
    expect(gone.status, gone.text).toBe(200)
  })

  it('a label that never came out of the printer is asked about, in its own words; a PDF answers it', async () => {
    const { id } = await packed()
    const printer = newId()
    await w.admin(`INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") SELECT $1, s."tenantId", s."companyId", s."siteId", 'LBL-DOOR', 'Demo label printer', 'LABEL_ZPL', 'FAKE', 'test-door:9100', 203, 100, 150 FROM "Shipment" s WHERE s.id = $2`, [printer, id])
    const printed = await post(`/shipping/packing/${id}/cartons/marks/print`, { printerId: printer })
    expect(printed.status, printed.text).toBe(201)
    await w.force(`UPDATE "PrintJob" SET status = 'FAILED' WHERE "printerId" = $1`, [printer])
    const asked = await post(`/shipping/shipments/${id}/ship`)
    expect(asks(asked)).toEqual(['override/BOX_LABEL_NOT_OUT'])
    expect(asked.body.error.issues[0]).toMatchObject({ message: 'The label of box 1 did not come out of the printer.', words: { it: 'L’etichetta della scatola 1 non è uscita dalla stampante.' } })
    // The window of the door prints the boxes that are due: this one is.
    expect((await w.office('warehouse', 'GET', `/shipping/shipments/${id}/mark-values`)).body.due).toHaveLength(1)
    // Sent once more to the same dead printer: that is no label on the box, and it is asked about all the same.
    const read = async () => (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/mark-values`)).body
    const again = await post(`/shipping/packing/${id}/cartons/marks/print`, { printerId: printer, parcelIds: (await read()).due.map((box: Json) => box.parcelId) })
    expect(again.status, again.text).toBe(201)
    expect((await read()).prints).toEqual([expect.objectContaining({ state: 'WAITS' })])
    expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/BOX_LABEL_NOT_OUT'])
    expect((await post(`/shipping/packing/${id}/cartons/marks/pdf`, { parcelIds: (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/mark-values`)).body.due.map((box: Json) => box.parcelId) })).status).toBe(200)
    const gone = await post(`/shipping/shipments/${id}/ship`)
    expect(gone.status, gone.text).toBe(200)
  })

  it('a label printed at the second try is one: the printer said so; or the person says it is on the box, and the history keeps that', async () => {
    const printer = (await w.admin<{ id: string }>(`SELECT id FROM "Printer" WHERE code = 'LBL-DOOR'`))[0]!.id
    const print = async (id: string) => expect((await post(`/shipping/packing/${id}/cartons/marks/print`, { printerId: printer, parcelIds: (await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1`, [id])).map((box) => box.id) })).status).toBe(201)
    const last = (id: string, status: string) => w.force(`UPDATE "PrintJob" SET status = $2::"PrintJobStatus" WHERE id = (SELECT j.id FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = $1 ORDER BY j."createdAt" DESC LIMIT 1)`, [id, status])
    const [mine, said] = [(await packed()).id, (await packed()).id]
    for (const id of [mine, said]) {
      await print(id)
      await last(id, 'FAILED')
      await print(id)
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/BOX_LABEL_NOT_OUT'])
    }
    await last(mine, 'PRINTED')
    expect((await post(`/shipping/shipments/${mine}/ship`)).status).toBe(200)
    // The first print, and the printer has it without a word: after a minute it is asked about too, and the window may print that box again.
    const silent = (await packed()).id
    await print(silent)
    const due = async () => (await w.office('warehouse', 'GET', `/shipping/shipments/${silent}/mark-values`)).body.due
    expect(await due()).toEqual([])
    await w.force(`UPDATE "PrintJob" j SET status = 'SENT', "createdAt" = j."createdAt" - interval '2 minutes' FROM "Parcel" p WHERE p.id = j."recordId" AND p."shipmentId" = $1`, [silent])
    await w.force(`UPDATE "Parcel" SET "marksPrintedAt" = "marksPrintedAt" - interval '2 minutes' WHERE "shipmentId" = $1`, [silent])
    expect(asks(await post(`/shipping/shipments/${silent}/ship`))).toEqual(['override/BOX_LABEL_NOT_OUT'])
    expect(await due()).toHaveLength(1)
    const reason = 'The label is on the box'
    expect((await post(`/shipping/shipments/${said}/ship`, { override: { reason, codes: ['BOX_LABEL_NOT_OUT'] } })).status).toBe(200)
    expect(await lastOf(said, 'shipping.ship')).toMatchObject({ overridden: { codes: ['BOX_LABEL_NOT_OUT'], reason } })
  })

  it('an old label on the box and the new one lost in a dead printer: neither "it is on the box" nor a reason about the garments lets it leave', async () => {
    const ship = (id: string, reason?: string, ...codes: string[]) => post(`/shipping/shipments/${id}/ship`, reason ? { override: { reason, codes } } : {})
    const [old, lost] = [['override/BOX_LABEL_AGAIN'], ['override/BOX_LABEL_OLD_ON']]
    const [first, second, third] = [(await packed()).id, (await packed()).id, (await packed()).id]
    for (const id of [first, second, third]) {
      await printOn(id)
      await lastPrint(id, 'PRINTED')
      await movedTo(id, 'Seed Road 7')
      // No new label yet: a reason for something else passes nothing, nor does a new label nobody sent.
      expect(asks(await ship(id, 'The customer puts the labels on', 'GARMENT_LABELS_OWED', 'BOX_LABEL_AGAIN'))).toEqual(old)
      expect(asks(await ship(id, 'The new label is on the box', 'BOX_LABEL_NEW_ON'))).toEqual(old)
      await printOn(id)
      await lastPrint(id, 'SENT')
      // At once, not after some seconds: the old one is on the box.
      const asked = await ship(id)
      expect(asks(asked)).toEqual(lost)
      expect(asked.body.error.issues[0].message).toBe('The new label of box 1 has not come out of the printer. What the old one says is not true any more.')
      expect(asks(await ship(id, 'The label is on the box', 'BOX_LABEL_NOT_OUT'))).toEqual(lost)
      expect(asks(await ship(id, 'The customer puts the labels on', 'GARMENT_LABELS_OWED', 'BOX_LABEL_OLD_ON'))).toEqual(lost)
    }
    // The printer says so; the person says the new one is on it; somebody put the address right by hand.
    await lastPrint(first, 'PRINTED')
    expect((await ship(first)).status).toBe(200)
    expect((await ship(second, 'The new label is on the box', 'BOX_LABEL_NEW_ON', 'BOX_LABEL_NOT_OUT')).status).toBe(200)
    expect(await lastOf(second, 'shipping.ship')).toMatchObject({ overridden: { codes: ['BOX_LABEL_OLD_ON'], reason: 'The new label is on the box' } })
    expect((await ship(third, 'The address was put right by hand', 'BOX_LABEL_BY_HAND')).status).toBe(200)
    expect(await lastOf(third, 'shipping.ship')).toMatchObject({ overridden: { codes: ['BOX_LABEL_OLD_ON'], reason: 'The address was put right by hand' } })
  })

  it('a press that prints the labels by itself asks about one that was sent before: it is not due, so the press prints nothing for it', async () => {
    const says = (reason: string, ...codes: string[]) => ({ override: { reason, codes } })
    const lost = ['override/BOX_LABEL_OLD_ON']
    const evening = async (): Promise<string> => {
      const { id } = await packed()
      await printOn(id)
      await lastPrint(id, 'PRINTED')
      await movedTo(id, 'Seed Road 9')
      await printOn(id)
      await lastPrint(id, 'SENT')
      return id
    }
    // The note of the evening before, made again with the press of the morning.
    const noted = await evening()
    expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${noted}/ddt-required`, { required: true, reason: 'it travels with its note' })).status).toBe(200)
    const made = await finish(noted, { print: false })
    expect(made.status, made.text).toBe(200)
    expect(made.body.note.id).not.toBeNull()
    await w.force(`UPDATE "Ddt" SET "documentDate" = "documentDate" - 1 WHERE id = $1`, [made.body.note.id])
    expect(asks(await finish(noted, { leaves: true, newNote: true }))).toEqual(lost)
    expect(asks(await finish(noted, { leaves: true, newNote: true, ...says('The label is on the box', 'BOX_LABEL_NOT_OUT') }))).toEqual(lost)
    const gone = await finish(noted, { leaves: true, newNote: true, ...says('The new label is on the box', 'BOX_LABEL_NEW_ON') })
    expect(gone.status, gone.text).toBe(200)
    expect(gone.body.left).toBe(true)

    // "Pack… and it leaves now".
    const now = await evening()
    expect(asks(await finish(now, { leaves: true }))).toEqual(lost)
    expect((await finish(now, { leaves: true, ...says('The address was put right by hand', 'BOX_LABEL_BY_HAND') })).body.left).toBe(true)

    // The only label of a box, lost: the press asks too.
    const only = (await packed()).id
    await printOn(only)
    await lastPrint(only, 'FAILED')
    expect(asks(await finish(only, { leaves: true }))).toEqual(['override/BOX_LABEL_NOT_OUT'])
    // An old label on the box, and no new one yet: asked before, for a silent printer would let it go with that one.
    const due = (await packed()).id
    await printOn(due)
    await lastPrint(due, 'PRINTED')
    await movedTo(due, 'Seed Road 10')
    expect(asks(await finish(due, { leaves: true }))).toEqual(['override/BOX_LABEL_AGAIN'])
    await printOn(due)
    await lastPrint(due, 'PRINTED')
    expect((await finish(due, { leaves: true })).body.left).toBe(true)
    // A box that never had a label is printed by the press, and nothing is asked.
    expect((await finish((await packed()).id, { leaves: true })).body.left).toBe(true)
  })

  it('a label that was lost before the press is asked about, also when the press changes the box and makes it due', async () => {
    const [printerId] = (await w.admin<{ id: string }>(`SELECT id FROM "Printer" WHERE code = 'LBL-DOOR'`)).map((row) => row.id)
    const heavier = async (id: string, more: Json = {}) => {
      const [box] = await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1`, [id])
      return finish(id, { leaves: true, printerId, boxes: [{ parcelId: box!.id, grossWeightKg: '3.6' }], ...more })
    }
    // The old address is on the box; the label with the new one was sent to a printer that says nothing.
    const { id: moved } = await packed()
    await printOn(moved)
    await lastPrint(moved, 'PRINTED')
    await movedTo(moved, 'Seed Road 14')
    await printOn(moved)
    await lastPrint(moved, 'SENT')
    expect(asks(await heavier(moved))).toEqual(['override/BOX_LABEL_OLD_ON'])
    // Nothing of the press stayed: the lost one can still be printed, or said to be on the box. Then it leaves, and the label with the new weight prints.
    const gone = await heavier(moved, { override: { reason: 'The new label is on the box', codes: ['BOX_LABEL_NEW_ON'] } })
    expect(gone.status, gone.text).toBe(200)
    expect(gone.body).toMatchObject({ left: true, labels: { due: true, printed: true } })
    // The only label of a box, lost.
    const { id: only } = await packed()
    await printOn(only)
    await lastPrint(only, 'FAILED')
    expect(asks(await heavier(only))).toEqual(['override/BOX_LABEL_NOT_OUT'])
  })

  it('what the press itself changes on the box is no question: it leaves, and its new label goes to the printer', async () => {
    const printerId = (await w.admin<{ id: string }>(`SELECT id FROM "Printer" WHERE code = 'LBL-DOOR'`))[0]!.id
    const boxesOf = async (id: string) => (await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1 ORDER BY seq`, [id])).map((box) => box.id)
    const go = async (id: string, boxes: Json[]) => {
      const gone = await finish(id, { leaves: true, printerId, boxes, ...(boxes.some((box) => box.contents) ? { transport: { kind: 'OUR_DRIVER' } } : {}) })
      expect(gone.status, gone.text).toBe(200)
      return gone.body
    }
    // Another weight, typed with "It leaves now".
    const heavier = (await packed()).id
    await printOn(heavier)
    await lastPrint(heavier, 'PRINTED')
    const [box] = await boxesOf(heavier)
    expect(await go(heavier, [{ parcelId: box, grossWeightKg: '3.4' }])).toMatchObject({ left: true, labels: { due: true, printed: true, boxIds: [box] } })

    // A box with one of two pieces, its label on it; the other piece goes in with the press, or into a second box.
    const begun = async () => {
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
      const { shipment } = (await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 2 }] })).body
      expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${shipment.id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
      const { parcelId } = (await post(`/shipping/packing/${shipment.id}/parcels`, { grossWeightKg: '2' })).body
      const placed = await w.office('warehouse', 'PUT', `/shipping/packing/${shipment.id}/lines/${shipment.lines[0].id}/parcel`, { parcelId, quantity: 1 })
      expect(placed.status, placed.text).toBe(200)
      await printOn(shipment.id)
      await lastPrint(shipment.id, 'PRINTED')
      return { id: shipment.id as string, parcelId: parcelId as string, cellId }
    }
    const fuller = await begun()
    expect(await go(fuller.id, [{ parcelId: fuller.parcelId, contents: [{ cellId: fuller.cellId, quantity: 2 }], grossWeightKg: '3' }])).toMatchObject({ left: true, labels: { printed: true, boxIds: [fuller.parcelId] } })
    const two = await begun()
    const left = await go(two.id, [{ parcelId: two.parcelId, contents: [{ cellId: two.cellId, quantity: 1 }] }, { contents: [{ cellId: two.cellId, quantity: 1 }], grossWeightKg: '2' }])
    expect(left).toMatchObject({ left: true, labels: { printed: true } })
    expect([...left.labels.boxIds].sort()).toEqual((await boxesOf(two.id)).sort())
  })

  it('what somebody said at the door of the label on the box holds for the papers too: none brings a second label', async () => {
    const said = async (print: string | null, moved: string | null, reason: string, code: string) => {
      const { id } = await packed()
      await printOn(id)
      if (print) await lastPrint(id, print)
      if (moved) await movedTo(id, moved)
      const printed = (await w.admin(`SELECT 1 FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = $1`, [id])).length
      const gone = await finish(id, { leaves: true, override: { reason, codes: [code] } })
      expect(gone.status, gone.text).toBe(200)
      expect((await w.admin(`SELECT 1 FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = $1`, [id])).length).toBe(printed)
      return gone.body.labels
    }
    // The printer never said "printed"; the person at the door did.
    expect(await said('FAILED', null, 'The label is on the box', 'BOX_LABEL_NOT_OUT')).toMatchObject({ due: false, there: true, boxIds: [] })
    // An old one, put right by hand: the press prints no new one for a box that is gone.
    expect(await said('PRINTED', 'Seed Road 12', 'The address was put right by hand', 'BOX_LABEL_BY_HAND')).toMatchObject({ due: false, there: true, boxIds: [] })
  })

  it('two boxes, one put right by hand and one made due by the press, its print refused: the papers bring one label', async () => {
    const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
    const { shipment } = (await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 2 }] })).body
    const id = shipment.id as string
    expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
    const one = { contents: [{ cellId, quantity: 1 }], grossWeightKg: '2' }
    expect((await finish(id, { boxes: [one, one], transport: { kind: 'OUR_DRIVER' }, print: false })).status).toBe(200)
    const [first, second] = (await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1 ORDER BY seq`, [id])).map((box) => box.id) as [string, string]
    const said = () => w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now() WHERE "recordId" = ANY ($1::uuid[])`, [[first, second]])
    const printerId = (await w.admin<{ id: string }>(`SELECT id FROM "Printer" WHERE code = 'LBL-DOOR'`))[0]!.id
    await printOn(id)
    await said()
    await movedTo(id, 'Seed Road 21')
    expect((await post(`/shipping/packing/${id}/cartons/marks/print`, { printerId, parcelIds: [second] })).status).toBe(201)
    await said()
    const gone = await finish(id, { leaves: true, printerId: newId(), boxes: [{ parcelId: second, grossWeightKg: '2.7' }], override: { reason: 'The address was put right by hand', codes: ['BOX_LABEL_BY_HAND'] } })
    expect(gone.status, gone.text).toBe(200)
    expect(gone.body).toMatchObject({ left: true, labels: { due: true, printed: false, there: false, toPaper: [second], coming: [] } })
    expect((await post(`/shipping/packing/${id}/papers`, { labelsOf: gone.body.labels.toPaper })).status).toBe(200)
    expect((await lastOf(id, 'shipping.marksPdf')).cartons.map((carton: Json) => carton.parcelId)).toEqual([second])
  })

  it('a label sent just before it leaves is too fresh to ask about: the answer names it, so somebody watches it', async () => {
    const box = async (id: string) => (await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1`, [id]))[0]!.id
    const { id } = await packed()
    await printOn(id)
    expect((await finish(id, { leaves: true })).body).toMatchObject({ left: true, labels: { due: false, printed: false, toPaper: [], coming: [await box(id)] } })
    // Made as a PDF since: nobody waits for the printer any more. The page that watches after "It left" reads the same.
    const { id: paper } = await packed()
    await printOn(paper)
    const states = async () => (await w.office('warehouse', 'GET', `/shipping/shipments/${paper}/mark-values`)).body.prints
    expect(await states()).toEqual([{ parcelId: await box(paper), state: 'WAITS', late: false }])
    expect((await post(`/shipping/packing/${paper}/cartons/marks/pdf`, { parcelIds: [await box(paper)] })).status).toBe(200)
    expect(await states()).toEqual([])
    expect((await finish(paper, { leaves: true })).body).toMatchObject({ left: true, labels: { toPaper: [], coming: [] } })
  })

  it('a delivery note that never came out of the paper printer is asked about; its print, a PDF or an answer about it passes it, no other reason does', async () => {
    const printer = newId()
    await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
    const noted = async () => {
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 1)
      const { shipment } = (await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 1 }] })).body
      if ((await w.admin(`SELECT 1 FROM "Printer" WHERE id = $1`, [printer])).length === 0) {
        await w.admin(`INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget") SELECT $1, s."tenantId", s."companyId", s."siteId", 'A4-DOOR', 'Demo paper printer', 'A4_PDF', 'FAKE', 'test-paper' FROM "Shipment" s WHERE s.id = $2`, [printer, shipment.id])
        await w.force(`UPDATE "ShippingSettings" SET "documentPrinterId" = $1 WHERE id = (SELECT "siteId" FROM "Shipment" WHERE id = $2)`, [printer, shipment.id])
      }
      const done = await finish(shipment.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' } })
      expect(done.body.note, done.text).toMatchObject({ state: 'MADE', printed: true })
      return shipment.id as string
    }
    /** What the printer said of its note, sent half a minute ago. */
    const said = (id: string, status: string) => w.force(`UPDATE "PrintJob" SET status = $2::"PrintJobStatus", "sentAt" = now(), "createdAt" = "createdAt" - interval '30 seconds' WHERE "recordType" = 'Ddt' AND "recordId" IN (SELECT id FROM "Ddt" WHERE "shipmentId" = $1)`, [id, status])
    const state = async (id: string) => (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/mark-values`)).body.note?.state ?? null
    const ship = (id: string, override?: Json) => post(`/shipping/shipments/${id}/ship`, override ? { override } : {})
    try {
      // A printer that never said "printed" of anything may never say it: nobody is asked about what it took.
      const mute = await noted()
      await said(mute, 'SENT')
      expect(await state(mute)).toBeNull()
      expect((await ship(mute)).status).toBe(200)
      // One of its prints came out: the note never changes, so it is on paper whatever became of another copy.
      const twice = await noted()
      await said(twice, 'PRINTED')
      expect((await post(`/shipping/packing/${twice}/documents/print`, { documents: ['DDT'] })).status).toBe(201)
      await w.force(`UPDATE "PrintJob" SET "createdAt" = "createdAt" - interval '25 seconds' WHERE status = 'QUEUED' AND "recordType" = 'Ddt'`)
      expect(await state(twice)).toBe('PRINTED')
      expect((await ship(twice)).status).toBe(200)
      // Sent this moment: too fresh to ask about, and the page that watches it reads that it waits.
      const fresh = await noted()
      expect(await state(fresh)).toBe('WAITS')
      expect((await ship(fresh)).status).toBe(200)
      const lost = await noted()
      await said(lost, 'SENT')
      const asked = await ship(lost)
      expect(asks(asked)).toEqual(['override/NOTE_NOT_OUT'])
      expect(asked.body.error.issues[0].words.en).toMatch(/^Delivery note .+ did not come out of the printer\.$/)
      // Another reason passes it not, also when it names the question itself: only the word that it is with the goods.
      for (const code of ['GARMENT_LABELS_OWED', 'NOTE_NOT_OUT']) expect(asks(await ship(lost, { reason: 'The customer puts the labels on', codes: [code] }))).toEqual(['override/NOTE_NOT_OUT'])
      expect((await ship(lost, { reason: 'The delivery note is with the goods', codes: ['NOTE_WITH_GOODS'] })).status).toBe(200)
      expect(await lastOf(lost, 'shipping.ship')).toMatchObject({ overridden: { codes: ['NOTE_NOT_OUT'], reason: 'The delivery note is with the goods' } })
      // Opened as a PDF since, with the papers or from the shipment's documents: the paper comes from there, and the version on the page stays good.
      const versionOf = async (id: string) => (await w.admin<{ version: number }>(`SELECT version FROM "Shipment" WHERE id = $1`, [id]))[0]!.version
      for (const open of [
        (id: string) => post(`/shipping/packing/${id}/papers`, { labels: false }),
        async (id: string) => w.office('warehouse', 'POST', `/shipping/ddts/${(await w.admin<{ id: string }>(`SELECT id FROM "Ddt" WHERE "shipmentId" = $1`, [id]))[0]!.id}/pdf`, {}),
      ]) {
        const opened = await noted()
        await said(opened, 'FAILED')
        const version = await versionOf(opened)
        expect([await state(opened), asks(await ship(opened))]).toEqual(['FAILED', ['override/NOTE_NOT_OUT']])
        const answer = await open(opened)
        expect(answer.status, answer.text).toBe(200)
        expect([await state(opened), await versionOf(opened)]).toEqual([null, version])
        expect((await post(`/shipping/shipments/${opened}/ship`, { version })).status).toBe(200)
      }
      // A printer that prints from the browser is none: no job goes there, the page opens the PDF, and nothing is asked.
      await w.force(`UPDATE "Printer" SET mode = 'PDF' WHERE id = $1`, [printer])
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 1)
      const { shipment } = (await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 1 }] })).body
      expect((await w.office('warehouse', 'GET', `/shipping/packing/${shipment.id}/finish`)).body.printers).toEqual({ labels: false, papers: false })
      const done = await finish(shipment.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' } })
      expect(done.body.note, done.text).toMatchObject({ state: 'MADE', printed: false, problem: expect.stringContaining('browser') })
      expect(await state(shipment.id)).toBeNull()
      expect((await ship(shipment.id)).status).toBe(200)
    } finally {
      await w.force(`UPDATE "ShippingSettings" SET "documentPrinterId" = NULL WHERE "documentPrinterId" = $1`, [printer])
    }
  })

  it('boxes that go by courier without its label are asked about where a courier is connected, and only there; a number typed by hand, a label somebody gave, or an answer lets them go', async () => {
    const byCourier = async (): Promise<string> => {
      const { id } = await packed()
      await w.force(`UPDATE "Shipment" SET "transportBy" = 'CARRIER', "carrierName" = 'Seed Express', "carrierCode" = 'seed' WHERE id = $1`, [id])
      return id
    }
    const ship = (id: string, body: Json = {}) => post(`/shipping/shipments/${id}/ship`, body)
    const MISSING = 'override/COURIER_LABEL_MISSING'
    // No courier is connected here: nothing is asked.
    expect((await ship(await byCourier())).status).toBe(200)
    const account = newId()
    await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", "companyId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, $3, 'SENDCLOUD', 'sc-door', 'Courier (made-up)', 'FAKE', 6000, 1000)`, [account, w.tenantId, w.companyId])
    const connected = (testMode: boolean, on = true) => w.force(`UPDATE "ShippingSettings" SET "integrationAccountId" = $2, "testMode" = $3 WHERE id = $1`, [w.siteId, on ? account : null, testMode])
    try {
      // In test mode a label reaches no courier: still nothing.
      await connected(true)
      expect((await ship(await byCourier())).status).toBe(200)
      await connected(false)
      const id = await byCourier()
      const asked = await ship(id)
      expect(asks(asked)).toEqual([MISSING])
      expect(asked.body.error.issues[0]).toMatchObject({ message: '1 box has no courier label.', words: { it: '1 scatola non ha l’etichetta del corriere.' } })
      // Our own driver needs none; and "They have their own" is kept in the history.
      expect((await ship((await packed()).id)).status).toBe(200)
      const reason = 'They have their own'
      expect((await ship(id, { override: { reason, codes: ['COURIER_LABEL_MISSING'] } })).status).toBe(200)
      expect(await lastOf(id, 'shipping.ship')).toMatchObject({ overridden: { codes: ['COURIER_LABEL_MISSING'], reason } })
      // The number typed by hand: the label was made elsewhere.
      const typed = await byCourier()
      await w.force(`UPDATE "Shipment" SET "manualTrackingNumber" = 'SEED-1' WHERE id = $1`, [typed])
      expect((await ship(typed)).status).toBe(200)
      const ofBox = await byCourier()
      await w.force(`UPDATE "Parcel" SET "manualTrackingNumber" = 'SEED-2' WHERE "shipmentId" = $1`, [ofBox])
      expect((await ship(ofBox)).status).toBe(200)
      // First to our own warehouse: the label the customer gave is for the way after that.
      const { id: first } = await packed({ ourWarehouse: true })
      await w.force(`UPDATE "Shipment" SET "transportBy" = 'CARRIER', "carrierName" = 'Seed Express', "carrierCode" = 'seed' WHERE id = $1`, [first])
      const theirs = newId()
      await w.force(`INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || jsonb_build_object('id', $2::uuid, 'recordType', 'Shipment', 'recordId', $1::uuid, 'category', 'CUSTOMER_LABEL', 'status', 'AVAILABLE', 'storageKey', $3::text, 'seriesId', NULL, 'supersededAt', NULL) FROM "StoredFile" f WHERE f."tenantId" = $4 LIMIT 1))`, [first, theirs, `made-up/${theirs}`, w.tenantId])
      await w.force(`UPDATE "ShipmentWarehouseLeg" SET "customerLabelFileId" = $2 WHERE "shipmentId" = $1`, [first, theirs])
      expect(await w.admin(`SELECT category FROM "StoredFile" WHERE id = $1`, [theirs])).toEqual([{ category: 'CUSTOMER_LABEL' }])
      expect(asks(await ship(first))).toEqual([MISSING])
      // The account is paused: nothing can be bought, so nothing is asked.
      await w.force(`UPDATE "IntegrationAccount" SET status = 'PAUSED' WHERE id = $1`, [account])
      expect((await ship(await byCourier())).status).toBe(200)
    } finally {
      await connected(true, false)
    }
  })

  it('an order that is ready: "choose how to ship" is its next act only while a piece is on no shipment', async () => {
    const news = async (): Promise<Json> => (await w.office('sales', 'GET', '/sales/orders/sheet?life=all&limit=100')).body.rows.find((row: Json) => row.id === w.orders.alpha2).news
    const [{ status }] = (await w.admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2])) as [{ status: string }]
    await w.force(`UPDATE "SalesOrder" SET status = 'READY' WHERE id = $1`, [w.orders.alpha2])
    try {
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
      expect(await news()).toMatchObject({ next: 'SHIP', shipChosen: false })
      const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 2 }] })
      expect(made.status, made.text).toBe(201)
      expect(await news()).toMatchObject({ next: null, shipChosen: true })
      // The shipment is given up: it is to be chosen again.
      const { shipment } = made.body
      const off = await post(`/shipping/shipments/${shipment.id}/cancel`, { version: shipment.version, reason: 'Made-up: another way' })
      expect(off.status, off.text).toBe(200)
      expect(await news()).toMatchObject({ next: 'SHIP', shipChosen: false })
    } finally {
      await w.force(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [w.orders.alpha2, status])
    }
  })

  it('the old one was a PDF: the same; the new one as a PDF is on paper', async () => {
    const printer = (await w.admin<{ id: string }>(`SELECT id FROM "Printer" WHERE code = 'LBL-DOOR'`))[0]!.id
    const { id } = await packed()
    const pdf = async () => expect((await post(`/shipping/packing/${id}/cartons/marks/pdf`, { parcelIds: (await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1`, [id])).map((box) => box.id) })).status).toBe(200)
    await pdf()
    await movedTo(id, 'Seed Road 8')
    expect((await post(`/shipping/packing/${id}/cartons/marks/print`, { printerId: printer })).status).toBe(201)
    expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/BOX_LABEL_OLD_ON'])
    await pdf()
    expect((await post(`/shipping/shipments/${id}/ship`)).status).toBe(200)
  })
})

describe('a leaving that was taken back', () => {
  it('asks about the money again: a payment somebody passed before is no yes for the next one', async () => {
    const { id } = await packed()
    const milestone = newId()
    await w.force(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, status) SELECT $1, o."tenantId", o."companyId", o.id, o."partyId", 92, 'BEFORE_SHIPPING', 10000, 'OPEN' FROM "SalesOrder" o WHERE o.id = $2`, [milestone, w.orders.alpha2])
    try {
      // Open again and packed in one press that sees the payment: "It left" does not ask what was just seen.
      const back = await post(`/shipping/packing/${id}/take-back`)
      expect(back.status, back.text).toBe(200)
      const again = await post(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, overrides: ['PAYMENT_DUE_AT_SHIP'], print: false })
      expect(again.status, again.text).toBe(200)
      const gone = await post(`/shipping/shipments/${id}/ship`)
      expect(gone.status, gone.text).toBe(200)
      // Who pressed "It left" saw no payment: the history says who did, and when.
      expect(await lastOf(id, 'shipping.ship')).toMatchObject({ seenAtPacking: ['PAYMENT_DUE_AT_SHIP'] })
      expect(await lastOf(id, 'shipping.ship')).not.toHaveProperty('passedWarnings')
      const undone = await post(`/shipping/shipments/${id}/undo-shipped`, { override: { reason: 'The payment did not come', codes: ['SHIP_UNDO'] } })
      expect(undone.status, undone.text).toBe(200)
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['warning/PAYMENT_DUE_AT_SHIP'])
      expect((await post(`/shipping/shipments/${id}/ship`, { overrides: ['PAYMENT_DUE_AT_SHIP'] })).status).toBe(200)
      expect(await lastOf(id, 'shipping.ship')).toMatchObject({ passedWarnings: ['PAYMENT_DUE_AT_SHIP'] })
      expect(await lastOf(id, 'shipping.ship')).not.toHaveProperty('seenAtPacking')
    } finally {
      await w.force(`DELETE FROM "SalesOrderMilestone" WHERE id = $1`, [milestone])
    }
  })
})

describe('goods the customer fetches, and a floor device', () => {
  it('"Pack… and it leaves" with goods the customer fetches and garments without a label: all is asked once, and they never leave without the name', async () => {
    const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
    await without(cellId)
    const create = { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 2 }], destination: { kind: 'CUSTOMER' } }
    const body = { create, boxes: [{ grossWeightKg: '3' }], transport: { kind: 'THEY_COLLECT' }, leaves: true, print: false }
    const asked = await post('/shipping/finish', body)
    expect(asks(asked)).toEqual(['override/GARMENT_LABELS_OWED', 'override/COLLECTION_INCOMPLETE'])
    const override = { reason: 'They sew them on; the signed note comes later', codes: ['GARMENT_LABELS_OWED', 'COLLECTION_INCOMPLETE'] }
    // A name nobody can keep stops it: nothing is packed, nothing leaves.
    const before = (await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Shipment" WHERE "tenantId" = $1`, [w.tenantId]))[0]!.n
    expect((await post('/shipping/finish', { ...body, override, collectedBy: { name: 'Made-up Driver', plate: '??' } })).status).toBe(400)
    expect((await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Shipment" WHERE "tenantId" = $1`, [w.tenantId]))[0]!.n).toBe(before)
    const left = await post('/shipping/finish', { ...body, override, collectedBy: { name: ' Made-up Driver ', plate: 'ab 123 cd' } })
    expect(left.status, left.text).toBe(201)
    const [row] = await w.admin<Json>(`SELECT status::text AS status, "collectedByName", "vehiclePlate" FROM "Shipment" WHERE id = $1`, [left.body.shipment.id])
    expect(row).toEqual({ status: 'SHIPPED', collectedByName: 'Made-up Driver', vehiclePlate: 'AB 123 CD' })
  })

  it('what a floor device says of a price is no yes: "It left" asks the office', async () => {
    const cellId = await w.release(w.lines.alpha2.BLK, '50', 1)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 1 }] })
    const id = made.body.shipment.id as string
    const packedThere = await w.floorKeyed('pia', 'POST', `/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '2' }], allIn: true, overrides: ['PRICE_TO_FOLLOW'], print: false }, newId())
    expect(packedThere.status, packedThere.text).toBe(200)
    expect(await lastOf(id, 'shipping.finishBox')).not.toHaveProperty('seen')
  })
})

describe('out of our own warehouse', () => {
  it('"Send on" to a country with a rule of its own is refused there, before anything is asked; the way to our warehouse was not', async () => {
    const office = callerFor(w.h.database, { audience: 'office', tenantId: w.tenantId, actorId: newId(), requestId: newId(), grants: [{ permissions: ['compliance.requirements.manage', 'compliance.rules.manage'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] } as never)
    const [order] = await w.admin<Json>(`SELECT "shipTo" FROM "SalesOrder" WHERE id = $1`, [w.orders.alpha2])
    await createMarket(office, { code: 'FR', name: 'France (made up)', docLanguages: ['fr'] } as never, null)
    const { requirement } = await createRequirement(office, { code: 'DOC-FR', kind: 'DOC_LANGUAGE', name: 'The declaration is in French for France (made up)', legalReference: 'Made-up rule 1', marketCode: 'FR', blocks: ['SHIPMENT'], overrideRoleKeys: [], overrideMaxDays: 3, seq: 5 } as never, null)
    const { id, cellId } = await packed({ ourWarehouse: true })
    const direct = await packed()
    try {
      await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, JSON.stringify({ name: 'Seed Shop', line1: 'Seed Way 1', postalCode: '69001', city: 'Lyon', country: 'FR' })])
      // Straight to that country, over the credit limit too: the rule is said, by both doors, and nobody is asked for a yes about goods that stay.
      await w.force(`UPDATE "Shipment" SET "shipTo" = o."shipTo" FROM "SalesOrder" o WHERE "Shipment".id = $1 AND o.id = $2`, [direct.id, w.orders.alpha2])
      const credit = await overLimit()
      try {
        for (const no of [await post(`/shipping/shipments/${direct.id}/ship`), await finish(direct.id, { leaves: true, print: false }), await post(`/shipping/shipments/${direct.id}/ask-credit`, { note: 'They pay on Friday.' })]) expect([no.status, asks(no)[0]], no.text).toEqual([409, 'gate/DOC-FR'])
        expect(await credit.checks(direct.id)).toEqual([])
      } finally {
        await credit.end()
      }
      const left = await post(`/shipping/shipments/${id}/ship`)
      expect(left.status, left.text).toBe(200)
      expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
      await without(cellId)
      // One no, and it is the hard one: nobody writes a reason about labels for nothing.
      const on = await post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null })
      expect([on.status, asks(on)[0], asks(on).filter((path) => !path.startsWith('gate/DOC-FR'))]).toEqual([409, 'gate/DOC-FR', []])
      await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, JSON.stringify(order!.shipTo)])
      expect(asks(await post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null }))).toEqual(['override/GARMENT_LABELS_OWED'])
    } finally {
      await w.force(`UPDATE "SalesOrder" SET "shipTo" = $2::jsonb WHERE id = $1`, [w.orders.alpha2, JSON.stringify(order!.shipTo)])
      await w.force(`UPDATE "ComplianceRequirement" SET status = 'ARCHIVED' WHERE id = $1`, [(requirement as { id: string }).id])
    }
  })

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

  it('who said that the customer puts the labels on is not asked the same again in our warehouse; any other answer is asked again', async () => {
    for (const [reason, again] of [['The customer puts the labels on', false], ['We sew them on in Milan', true]] as const) {
      const { id, cellId } = await packed({ ourWarehouse: true })
      await without(cellId)
      expect(asks(await post(`/shipping/shipments/${id}/ship`))).toEqual(['override/GARMENT_LABELS_OWED'])
      expect((await post(`/shipping/shipments/${id}/ship`, { override: { reason, codes: ['GARMENT_LABELS_OWED'] } })).status).toBe(200)
      expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
      const on = await forward(id)
      if (again) expect(asks(on)).toEqual(['override/GARMENT_LABELS_OWED'])
      else expect(on.status, on.text).toBe(200)
    }
  })

  it('"Send on" of a box without a basket\'s name asks nothing of others of that size that wait in the factory, and nobody signs those', async () => {
    const { id, cellId } = await packed({ ourWarehouse: true })
    for (const way of ['ship', 'arrived']) expect((await post(`/shipping/shipments/${id}/${way}`)).status).toBe(200)
    // Every one of these was looked at with its check: its label was there before.
    const back = await checkedAndPrinted(cellId, points(LABEL_POINTS, true), '2026-01-01T08:00:00Z')
    const [check, release, label] = [newId(), newId(), newId()]
    try {
      // Three more of that size, checked by themselves, and their labels printed with it.
      await w.force(`INSERT INTO "Inspection" SELECT * FROM jsonb_populate_record(NULL::"Inspection", (SELECT to_jsonb(i) || jsonb_build_object('id', $1::uuid, 'number', 'SEED-INS-LATER', 'checklist', $3::jsonb) FROM "Inspection" i JOIN "QualityRelease" r ON r."inspectionId" = i.id WHERE r."workOrderSizeId" = $2 LIMIT 1))`, [check, cellId, JSON.stringify(points(LABEL_POINTS, null))])
      await w.force(`INSERT INTO "QualityRelease" SELECT * FROM jsonb_populate_record(NULL::"QualityRelease", (SELECT to_jsonb(r) || jsonb_build_object('id', $1::uuid, 'number', 'SEED-REL-LATER', 'quantity', 3, 'inspectionId', $3::uuid, 'releasedAt', $4::text) FROM "QualityRelease" r WHERE r."workOrderSizeId" = $2 LIMIT 1))`, [release, cellId, check, NOW()])
      await w.force(`INSERT INTO "GarmentLabelPrint" SELECT * FROM jsonb_populate_record(NULL::"GarmentLabelPrint", (SELECT to_jsonb(g) || jsonb_build_object('id', $1::uuid, 'quantity', 3, 'createdAt', $3::text) FROM "GarmentLabelPrint" g WHERE g."workOrderSizeId" = $2 AND g.kind = 'PRINT' LIMIT 1))`, [label, cellId, NOW()])
      expect(await card(id)).toMatchObject({ total: 0, toLook: 0 })
      expect(await looked(id, cellId, 3)).toBe(409)
      const on = await forward(id)
      expect(on.status, on.text).toBe(200)
    } finally {
      await back()
      await w.force(`DELETE FROM "GarmentLabelPrint" WHERE id = $1`, [label])
      await w.force(`DELETE FROM "QualityRelease" WHERE id = $1`, [release])
      await w.force(`DELETE FROM "Inspection" WHERE id = $1`, [check])
    }
  })

  it('garments that came bare to our warehouse and get their labels there are looked at there, before they go on', async () => {
    const { id, cellId } = await packed({ ourWarehouse: true })
    await without(cellId)
    const left = await post(`/shipping/shipments/${id}/ship`, { override: { reason: 'We sew them in at our warehouse', codes: ['GARMENT_LABELS_OWED'] } })
    expect(left.status, left.text).toBe(200)
    expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
    expect(asks(await forward(id))).toEqual(['override/GARMENT_LABELS_OWED'])
    const back = await checkedAndPrinted(cellId, points(LABEL_POINTS, null), NOW())
    try {
      const asked = await forward(id)
      expect([asks(asked), asked.body.error.issues[0].message]).toEqual([['override/GARMENT_LABELS_OWED'], 'Nobody has looked at the labels of 2 garments yet.'])
      expect(await card(id)).toMatchObject({ total: 0, toLook: 2 })
      expect(await looked(id, cellId, 2)).toBe(200)
      const on = await forward(id)
      expect(on.status, on.text).toBe(200)
    } finally {
      await back()
    }
  })
})

describe('goods that the app holds for the customer’s credit', () => {
  /** A planned shipment, held by the app; who may say yes to it, and who planned it. */
  const FINANCE: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.holds.manage', 'shipping.holds.release', 'approvals.view', 'approvals.decide', 'sales.credit.view', 'money.price' as Permission]
  let finance: ReturnType<World['sit']>
  let financeId: string
  let credit: Awaited<ReturnType<typeof overLimit>>
  const system = () => callerFor(w.h.database, systemContext(w.tenantId, `credit-yes-${newId()}`))
  const plan = async (): Promise<{ id: string; hold: string }> => {
    const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 2 }] })
    expect(made.status, made.text).toBe(201)
    const id = made.body.shipment.id as string
    expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
    expect(await syncSystemHolds(system(), [id])).toEqual({ placed: 1, lifted: 0 })
    const [hold] = await w.admin<Json>(`SELECT id::text AS id FROM "ShipmentHold" WHERE "shipmentId" = $1 AND "releasedAt" IS NULL`, [id])
    return { id, hold: hold!.id }
  }
  const holdsFor = async (as: ReturnType<World['sit']>, id: string): Promise<Json> => (await as('GET', `/shipping/shipments/${id}/holds`)).body.holds
  const warehouse: ReturnType<World['sit']> = (method, url, body) => w.office('warehouse', method, url, body)
  // The press sends back what the page showed; `seen` left out: the page was read just now.
  const seenBy = async (as: ReturnType<World['sit']>, id: string): Promise<string> => ((await holdsFor(as, id)).holds as Json[]).find((hold) => hold.yes)?.yes.seen ?? ''
  const letGo = async (as: ReturnType<World['sit']>, at: { id: string; hold: string }, note?: string, seen?: string) => as('POST', `/shipping/shipments/${at.id}/holds/${at.hold}/let-go`, { seen: seen ?? (await seenBy(as, at.id)), ...(note ? { note } : {}) })
  const requests = (id: string) => w.admin<Json>(`SELECT t.status::text, t."requestedById"::text AS asked, t."createdById"::text AS written, t."decidedById"::text AS decided, t.comment FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1 ORDER BY t."requestedAt", t.id`, [id])

  beforeAll(async () => {
    credit = await overLimit(false)
    await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 900 WHERE "lineId" = ANY ($1::uuid[])`, [Object.values(w.lines.alpha2)])
    financeId = newId()
    await w.admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, 'seed-yes@example.com', 'Seed Fiona', 'ACTIVE', 'OFFICE')`, [financeId, w.tenantId])
    await w.admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") SELECT $1, $2, $3, r."approverRoleId", true, '{}'::uuid[], now() - interval '30 days' FROM "ApprovalRule" r WHERE r.active AND r.kind = 'CREDIT_OVERRIDE' LIMIT 1`, [newId(), w.tenantId, financeId])
    finance = w.sit(financeId, FINANCE)
  }, 60_000)
  afterAll(() => credit?.end())

  it('one press of the person who may say yes lets a planned shipment go: it is packed and leaves, and nobody is asked again', async () => {
    const at = await plan()
    const [{ planner }] = (await w.admin<Json>(`SELECT "createdById"::text AS planner FROM "Shipment" WHERE id = $1`, [at.id])) as [Json]
    // Nobody asked: the page names who may, and only they have the press.
    expect((await holdsFor(warehouse, at.id)).holds[0]).toMatchObject({ inForce: true, bySystem: true, mayRelease: false, yes: { why: null, asked: null, no: null, may: false, own: false, people: [expect.any(String)], money: null } })
    const seen = (await holdsFor(finance, at.id)).holds[0]
    expect(seen).toMatchObject({ mayRelease: false, yes: { why: 'OVER_LIMIT', asked: null, no: null, may: true, own: false } })
    expect(seen.yes.people).toContain('Seed Fiona')
    // How much is open, and since when, stands before the yes: for who may see prices, and for nobody else.
    expect(seen.yes.money).toMatchObject({ currency: 'EUR', limit: 1, open: expect.any(Number), overBy: seen.yes.money.open - 1 })
    expect(seen.yes.money.since === null).toBe(seen.yes.money.notPaid === 0)
    // Held it is not packed, and nobody releases it by hand beside the yes.
    expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)
    const released = await finance('POST', `/shipping/shipments/${at.id}/holds/${at.hold}/release`, { words: 'They pay on Friday.' })
    expect([released.status, asks(released)]).toEqual([409, ['refusal/NEEDS_A_YES']])
    expect((await letGo(warehouse, at)).status).toBe(403)
    const yes = await letGo(finance, at)
    expect(yes.status, yes.text).toBe(200)
    expect(yes.body.holds).toMatchObject({ held: false, holds: [{ id: at.hold, inForce: false, releasedBySystem: true, releaseWords: 'Seed Fiona said yes.', yes: null }] })
    // Two people stand behind it: the app asked in the name of who planned the goods.
    expect(await requests(at.id)).toEqual([{ status: 'APPROVED', asked: planner, written: null, decided: financeId, comment: null }])
    expect((await letGo(finance, at)).status).toBe(200)
    expect(await requests(at.id)).toHaveLength(1)
    expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
    const gone = await finish(at.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })
    expect(gone.status, gone.text).toBe(200)
    expect(gone.body).toMatchObject({ left: true, waits: null })
    expect(await requests(at.id)).toHaveLength(1)
  })

  it('the yes is taken back by who said it, while the goods are here: held again, and a new yes is a new press', async () => {
    const at = await plan()
    expect((await letGo(finance, at)).body.holds.held).toBe(false)
    const undo = (as: ReturnType<World['sit']>) => as('POST', `/shipping/shipments/${at.id}/holds/${at.hold}/let-go/undo`)
    const other = w.sit(newId(), FINANCE)
    expect(asks(await undo(other))).toEqual(['refusal/NO_YES_TO_TAKE_BACK'])
    const back = await undo(finance)
    expect(back.status, back.text).toBe(200)
    expect(back.body.holds).toMatchObject({ held: true })
    expect(back.body.holds.holds[0]).toMatchObject({ inForce: true, bySystem: true, yes: { asked: null, no: null, may: true } })
    expect(asks(await undo(finance))).toEqual(['refusal/NO_YES_TO_TAKE_BACK'])
    expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)
    const again = back.body.holds.holds[0].id as string
    expect((await letGo(finance, { id: at.id, hold: again })).body.holds.held).toBe(false)
    expect((await requests(at.id)).map((row) => row.status)).toEqual(['APPROVED', 'APPROVED'])
    // Gone, there is nothing to take back.
    expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })).body.left).toBe(true)
    expect(asks(await w.sit(financeId, FINANCE)('POST', `/shipping/shipments/${at.id}/holds/${again}/let-go/undo`))).toEqual(['refusal/NOT_OPEN'])
  })

  it('who plans the goods asks with one press and no word; the yes answers that request, with a word when there is one', async () => {
    const at = await plan()
    expect((await post(`/shipping/shipments/${at.id}/ask-credit`)).body).toEqual({ answer: 'ASKED' })
    expect((await post(`/shipping/shipments/${at.id}/ask-credit`)).body).toEqual({ answer: 'WAITS' })
    expect((await holdsFor(finance, at.id)).holds[0].yes).toMatchObject({ asked: { at: expect.any(String) }, may: true, own: false })
    expect((await holdsFor(warehouse, at.id)).holds[0].yes).toMatchObject({ asked: { at: expect.any(String) }, may: false, own: false })
    expect((await letGo(finance, at, 'They pay on Friday.')).body.holds.held).toBe(false)
    expect(await requests(at.id)).toEqual([expect.objectContaining({ status: 'APPROVED', decided: financeId, comment: 'They pay on Friday.' })])
  })

  it('a yes from Home › Approvals takes the hold with it as well', async () => {
    const at = await plan()
    await post(`/shipping/shipments/${at.id}/ask-credit`)
    const [task] = await w.admin<Json>(`SELECT t.id::text AS id, t.version FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1`, [at.id])
    const yes = await finance('POST', `/approvals/tasks/${task!.id}/approve`, { version: task!.version, comment: null })
    expect(yes.status, yes.text).toBe(200)
    await systemHoldsHandler().handle((await w.lastEvent('credit_check.recorded')) as never, { caller: system() } as never)
    expect(await holdsFor(warehouse, at.id)).toMatchObject({ held: false, holds: [{ releaseWords: 'Seed Fiona said yes.' }] })
  })

  it('a no stands with who said it; who said no may say yes with one press; asked again it needs a word', async () => {
    const at = await plan()
    await post(`/shipping/shipments/${at.id}/ask-credit`)
    const [task] = await w.admin<Json>(`SELECT t.id::text AS id, t.version FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1`, [at.id])
    await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up: 9,000 is late.' WHERE id = $1`, [task!.id, financeId])
    expect((await post(`/shipping/shipments/${at.id}/ask-credit`)).status).toBe(400)
    const theirs = (await holdsFor(warehouse, at.id)).holds[0].yes
    expect(theirs).toMatchObject({ asked: null, may: false, no: { en: 'Held for credit. Seed Fiona said no. Ask them why.' } })
    expect(JSON.stringify(theirs)).not.toContain('9,000')
    expect((await holdsFor(finance, at.id)).holds[0].yes).toMatchObject({ asked: null, may: true, no: { en: expect.stringContaining('9,000 is late') } })
    // Asked again with a word: who decides reads it where the hold stands, and nobody else there.
    expect((await post(`/shipping/shipments/${at.id}/ask-credit`, { note: 'They pay on Friday.' })).body).toEqual({ answer: 'ASKED' })
    expect((await holdsFor(finance, at.id)).holds[0].yes).toMatchObject({ asked: { note: 'They pay on Friday.' }, no: null, may: true })
    expect((await holdsFor(warehouse, at.id)).holds[0].yes).toMatchObject({ asked: { note: null }, no: null, may: false })
    expect((await letGo(finance, at)).body.holds.held).toBe(false)
    expect((await requests(at.id)).map((row) => row.status)).toEqual(['REJECTED', 'APPROVED'])
  })

  it('nobody says yes to goods they planned alone: the page says so, and nothing is asked', async () => {
    const at = await plan()
    await w.force(`UPDATE "Shipment" SET "createdById" = $2 WHERE id = $1`, [at.id, financeId])
    expect((await holdsFor(finance, at.id)).holds[0].yes).toMatchObject({ may: false, own: true })
    const no = await letGo(finance, at)
    expect([no.status, no.body.error.issues[0].path]).toEqual([403, 'refusal/NOT_YOUR_YES'])
    expect(await requests(at.id)).toEqual([])
    // A hold that a person placed is released, never let go by the credit's yes.
    const placed = await finance('POST', `/shipping/shipments/${at.id}/holds`, { reason: 'QUALITY', words: 'Look at the zip.' })
    expect(asks(await letGo(finance, { id: at.id, hold: placed.body.holdId }))).toEqual(['refusal/NOT_FOR_A_YES'])
    // Goods that are not here wait for nothing: no press, and nobody is asked.
    await w.force(`UPDATE "Shipment" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up.' WHERE id = $1`, [at.id])
    expect((await holdsFor(finance, at.id)).holds.find((hold: Json) => hold.id === at.hold)).toMatchObject({ mayRelease: false, yes: null })
    expect(asks(await letGo(finance, at))).toEqual(['refusal/NOT_OPEN'])
    expect(await requests(at.id)).toEqual([])
  })

  it('who asked and got a no answers nothing themself, also not in the name of who planned the goods; who said no may', async () => {
    const at = await plan()
    // They send goods and may say yes as well.
    const [both, role] = [newId(), (await w.admin<Json>(`SELECT "approverRoleId"::text AS id FROM "ApprovalRule" WHERE active AND kind = 'CREDIT_OVERRIDE' LIMIT 1`))[0]!.id]
    await w.admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, 'Seed Rosa', 'ACTIVE', 'OFFICE')`, [both, w.tenantId, `seed-rosa-${both.slice(0, 8)}@example.com`])
    await w.admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), w.tenantId, both, role])
    const rosa = w.sit(both, FINANCE)
    expect((await holdsFor(rosa, at.id)).holds[0].yes).toMatchObject({ may: true, own: false })
    expect((await rosa('POST', `/shipping/shipments/${at.id}/ask-credit`, {})).body).toEqual({ answer: 'ASKED' })
    await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up.' WHERE "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [at.id, financeId])
    expect((await holdsFor(rosa, at.id)).holds[0].yes).toMatchObject({ may: false, own: true, no: { en: expect.stringContaining('Seed Fiona said no') } })
    const no = await letGo(rosa, at)
    expect([no.status, no.body.error.issues[0].path]).toEqual([403, 'refusal/NOT_YOUR_YES'])
    expect((await requests(at.id)).map((row) => row.status)).toEqual(['REJECTED'])
    const yes = await letGo(finance, at)
    expect(yes.body, yes.text).toMatchObject({ holds: { held: false }, said: { by: 'Seed Fiona', mine: true } })
  })

  it('two who may say yes press in the same moment: one yes, and the other reads whose it is; nobody’s question is thrown away', async () => {
    const at = await plan()
    const [other, role] = [newId(), (await w.admin<Json>(`SELECT "approverRoleId"::text AS id FROM "ApprovalRule" WHERE active AND kind = 'CREDIT_OVERRIDE' LIMIT 1`))[0]!.id]
    await w.admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, 'Seed Otto', 'ACTIVE', 'OFFICE')`, [other, w.tenantId, `seed-otto-${other.slice(0, 8)}@example.com`])
    await w.admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), w.tenantId, other, role])
    const answers = await Promise.all([letGo(finance, at), letGo(w.sit(other, FINANCE), at)])
    expect(answers.map((answer) => [answer.status, answer.body.holds?.held]), answers.map((answer) => answer.text).join()).toEqual([[200, false], [200, false]])
    const [asked] = await requests(at.id)
    expect((await requests(at.id)).map((row) => row.status)).toEqual(['APPROVED'])
    const by = asked!.decided === financeId ? 'Seed Fiona' : 'Seed Otto'
    expect(answers.map((answer) => answer.body.said)).toEqual([{ by, mine: by === 'Seed Fiona' }, { by, mine: by === 'Seed Otto' }])

    // The narrow moment itself: the yes is written, its hold is not lifted yet. The second press reads whose yes it is, never a no.
    await w.force(`UPDATE "ShipmentHold" SET "releasedAt" = NULL, "releasedById" = NULL, "releaseWords" = NULL WHERE id = $1`, [at.hold])
    const late = await letGo(by === 'Seed Fiona' ? w.sit(other, FINANCE) : finance, at)
    expect([late.status, late.body.holds?.held, late.body.said], late.text).toEqual([200, false, { by, mine: false }])
  })

  it('goods that nobody known planned: who may say yes reads that somebody asks first, and is named to the others', async () => {
    const at = await plan()
    await w.force(`UPDATE "Shipment" SET "createdById" = NULL WHERE id = $1`, [at.id])
    await w.force(`UPDATE "ShipmentLine" SET "createdById" = NULL WHERE "shipmentId" = $1`, [at.id])
    const yes = (await holdsFor(finance, at.id)).holds[0].yes
    expect(yes).toMatchObject({ may: false, own: false, askFirst: true })
    expect(yes.people).toContain('Seed Fiona')
    expect((await letGo(finance, at)).status).toBe(403)
    await post(`/shipping/shipments/${at.id}/ask-credit`)
    expect((await letGo(finance, at)).body.holds.held).toBe(false)
  })

  it('one person alone: nothing is held while no rule asks for a yes; with one, nobody is said to be asked, and the ways out are said; a higher limit lets the goods go', async () => {
    const roleId = (await w.admin<Json>(`SELECT "approverRoleId"::text AS id FROM "ApprovalRule" WHERE active AND kind = 'CREDIT_OVERRIDE' LIMIT 1`))[0]!.id as string
    const aloneId = newId()
    const others = (await w.admin<Json>(`SELECT DISTINCT u.id::text AS id FROM "User" u JOIN "RoleAssignment" r ON r."userId" = u.id WHERE r."roleId" = $1 AND u.status = 'ACTIVE'`, [roleId])).map((row) => row.id as string)
    await w.force(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = ANY ($1::uuid[])`, [others])
    await person(aloneId, 'Seed Olivia', roleId)
    const olivia = w.sit(aloneId, [...FINANCE, 'shipping.plan', 'shipping.pack', 'shipping.ship', 'sales.credit.limits'])
    const own = async (): Promise<string> => {
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 1)
      const made = await olivia('POST', '/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cellId, quantity: 1 }] })
      expect(made.status, made.text).toBe(201)
      expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${made.body.shipment.id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
      return made.body.shipment.id as string
    }
    const goes = (id: string) => olivia('POST', `/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })
    try {
      // No rule asks for a yes: over the limit is only a warning.
      await w.force(`UPDATE "ApprovalRule" SET active = false WHERE kind = 'CREDIT_OVERRIDE'`)
      const first = await own()
      expect(await syncSystemHolds(system(), [first])).toEqual({ placed: 0, lifted: 0 })
      const gone = await goes(first)
      expect(gone.body, gone.text).toMatchObject({ left: true, waits: null })
      // The rule is on.
      await w.force(`UPDATE "ApprovalRule" SET active = true WHERE kind = 'CREDIT_OVERRIDE' AND "approverRoleId" = $1`, [roleId])
      const id = await own()
      expect(await syncSystemHolds(system(), [id])).toEqual({ placed: 1, lifted: 0 })
      const [hold] = (await holdsFor(olivia, id)).holds
      expect(hold.yes).toMatchObject({ may: false, own: true, alone: true, raiseLimitOf: w.alpha, asked: null, people: [] })
      const no = await letGo(olivia, { id, hold: hold.id })
      expect([no.status, no.body.error.issues[0].path]).toEqual([403, 'refusal/NOT_YOUR_YES'])
      // Asking asks nobody, and says so; nothing is written down that waits for ever.
      const ask = await olivia('POST', `/shipping/shipments/${id}/ask-credit`, {})
      expect([ask.status, ask.body.error.issues[0].path]).toEqual([409, 'credit/NOBODY'])
      expect((await goes(id)).status).toBe(409)
      expect(await requests(id)).toEqual([])
      // The way out is theirs: a higher limit, with who and why in the history of the limit.
      await credit.limit(2_000_000_00)
      await systemHoldsHandler().handle({ eventId: newId(), type: 'credit_limit.changed', payload: { partyId: w.alpha } } as never, { caller: system(), attempt: 1 } as never)
      const left = await goes(id)
      expect(left.body, left.text).toMatchObject({ left: true, waits: null })
    } finally {
      await credit.limit(1)
      await w.force(`UPDATE "ApprovalRule" SET active = true WHERE kind = 'CREDIT_OVERRIDE' AND "approverRoleId" = $1`, [roleId])
      await w.force(`UPDATE "User" SET status = 'ACTIVE' WHERE id = ANY ($1::uuid[])`, [others])
      await w.force(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [aloneId])
    }
  })

  describe('a yes covers what was there when it was said', () => {
    const pieces = async (id: string): Promise<{ id: string; quantity: number }[]> => w.admin(`SELECT id::text AS id, quantity FROM "ShipmentLine" WHERE "shipmentId" = $1 ORDER BY id`, [id])
    const version = async (id: string): Promise<number> => (await w.admin<Json>(`SELECT version FROM "Shipment" WHERE id = $1`, [id]))[0]!.version
    const live = async (id: string): Promise<Json | undefined> => (await holdsFor(finance, id)).holds.find((hold: Json) => hold.inForce)
    const said = async (): Promise<{ id: string; hold: string }> => {
      const at = await plan()
      expect((await letGo(finance, at)).body.holds.held).toBe(false)
      return at
    }
    const add = async (id: string, quantity: number) => {
      const cellId = await w.release(w.lines.alpha2.BLK, '50', quantity)
      const more = await post(`/shipping/shipments/${id}/lines`, { version: await version(id), lines: [{ workOrderSizeId: cellId, quantity }] })
      expect(more.status, more.text).toBe(200)
    }

    it('pieces a person adds need a new one, and the page counts them; taken off again, the first yes stands and nobody is asked', async () => {
      const at = await said()
      await add(at.id, 3)
      expect((await live(at.id))?.yes).toMatchObject({ added: 3, asked: null, may: true })
      await add(at.id, 2)
      expect((await live(at.id))?.yes).toMatchObject({ added: 5 })
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
      expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)
      // Asked about the five, and then they come off: the question goes too.
      expect((await post(`/shipping/shipments/${at.id}/ask-credit`)).body).toEqual({ answer: 'ASKED' })
      const [line] = await pieces(at.id)
      expect(line!.quantity).toBe(7)
      const fewer = async (quantity: number) => expect((await w.office('warehouse', 'PATCH', `/shipping/shipments/${at.id}/lines/${line!.id}`, { version: await version(at.id), quantity })).status).toBe(200)
      await fewer(4)
      expect((await live(at.id))?.yes).toMatchObject({ added: 2 })
      await fewer(2)
      expect(await live(at.id)).toBeUndefined()
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
      expect((await requests(at.id)).map((row) => row.status)).toEqual(['APPROVED', 'WITHDRAWN'])
      const gone = await finish(at.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })
      expect(gone.body, gone.text).toMatchObject({ left: true, waits: null })
    })

    it('WHICH pieces, not how many: old ones that go off, by hand, with their order or in a split, never free new ones', async () => {
      const add = async (at: { id: string }, line: string, quantity: number) => {
        const cellId = await w.release(line, '50', quantity)
        const more = await post(`/shipping/shipments/${at.id}/lines`, { version: await version(at.id), lines: [{ workOrderSizeId: cellId, quantity }], override: { reason: 'Made-up.', codes: ['SHIP_OVER_ORDERED'] } })
        expect(more.status, more.text).toBe(200)
      }
      const lineOf = async (at: { id: string }, salesOrderLineId: string) => (await w.admin<Json>(`SELECT id::text AS id FROM "ShipmentLine" WHERE "shipmentId" = $1 AND "salesOrderLineId" = $2`, [at.id, salesOrderLineId]))[0]!.id as string
      for (const way of ['by hand', 'the order', 'split'] as const) {
        const at = await said()
        // The yes was for two of the one order; two of another come on, and the first two go.
        await add(at, w.lines.so2.BLK, 2)
        expect((await live(at.id))?.yes, way).toMatchObject({ added: 2 })
        if (way === 'by hand') {
          const off = await w.office('warehouse', 'PATCH', `/shipping/shipments/${at.id}/lines/${await lineOf(at, w.lines.alpha2.BLK)}`, { version: await version(at.id), quantity: 1 })
          expect(off.status, off.text).toBe(200)
        } else if (way === 'the order') {
          // Made for the other order: here the covered pieces are the ones that can go with their order.
          await w.force(`UPDATE "Shipment" SET "salesOrderId" = $2 WHERE id = $1`, [at.id, w.orders.so2])
          const off = await post(`/shipping/shipments/${at.id}/orders/${w.orders.alpha2}/take-off`, { version: await version(at.id), reason: 'Made-up.' })
          expect(off.status, off.text).toBe(200)
        } else {
          const split = await post(`/shipping/shipments/${at.id}/split`, { version: await version(at.id), reason: 'OTHER', lines: [{ lineId: await lineOf(at, w.lines.alpha2.BLK), quantity: 2 }] })
          expect([200, 201], split.text).toContain(split.status)
        }
        expect((await live(at.id))?.yes, way).toMatchObject({ added: 2, may: true })
        expect(await syncSystemHolds(system(), [at.id]), way).toEqual({ placed: 0, lifted: 0 })
        expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status, way).toBe(409)
        const parts = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [at.id])
        await syncSystemHolds(system(), parts.map((part) => part.id))
        for (const part of parts) expect((await holdsFor(warehouse, part.id)).held).toBe(false)
      }
    })

    it('new pieces that are split off wait in their own shipment, and the old ones go', async () => {
      const at = await said()
      await add(at.id, 3)
      const [line] = await pieces(at.id)
      const split = await post(`/shipping/shipments/${at.id}/split`, { version: await version(at.id), reason: 'OTHER', lines: [{ lineId: line!.id, quantity: 3 }] })
      expect([200, 201], split.text).toContain(split.status)
      const [part] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [at.id])
      expect(await live(at.id)).toBeUndefined()
      expect((await live(part!.id))?.yes).toMatchObject({ added: 3, may: true })
      expect(await syncSystemHolds(system(), [at.id, part!.id])).toEqual({ placed: 0, lifted: 0 })
    })

    it('whoever put pieces there says no yes to them: added, raised, or merged in; and nobody else is said to have asked', async () => {
      const roleId = (await w.admin<Json>(`SELECT "approverRoleId"::text AS id FROM "ApprovalRule" WHERE active AND kind = 'CREDIT_OVERRIDE' LIMIT 1`))[0]!.id as string
      const rosaId = newId()
      await person(rosaId, 'Seed Rosalia', roleId)
      const rosa = w.sit(rosaId, [...FINANCE, 'shipping.plan'])
      const notHers = async (at: { id: string; hold: string }, hold: string) => {
        expect((await holdsFor(rosa, at.id)).holds.find((entry: Json) => entry.inForce).yes).toMatchObject({ may: false, own: true, asked: null })
        const no = await letGo(rosa, { id: at.id, hold })
        expect([no.status, no.body.error?.issues[0].path], no.text).toEqual([403, 'refusal/NOT_YOUR_YES'])
        const yes = await letGo(finance, { id: at.id, hold })
        expect(yes.body, yes.text).toMatchObject({ holds: { held: false }, said: { by: 'Seed Fiona', mine: true } })
        // The request says who really stands behind it.
        expect((await requests(at.id)).at(-1)).toMatchObject({ asked: rosaId, decided: financeId, status: 'APPROVED' })
      }
      // Before any yes: the planner planned two, and Rosalia raises the number.
      const first = await plan()
      const [line] = await pieces(first.id)
      await w.release(w.lines.alpha2.BLK, '50', 5)
      const more = await rosa('PATCH', `/shipping/shipments/${first.id}/lines/${line!.id}`, { version: await version(first.id), quantity: 7 })
      expect(more.status, more.text).toBe(200)
      await notHers(first, first.hold)
      // After a yes: she adds two.
      const second = await said()
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
      expect((await rosa('POST', `/shipping/shipments/${second.id}/lines`, { version: await version(second.id), lines: [{ workOrderSizeId: cellId, quantity: 2 }] })).status).toBe(200)
      await notHers(second, (await live(second.id))!.id)
      // Her own shipment, merged into the planner's.
      const [hers, theirs] = [await plan(), await plan()]
      await w.force(`UPDATE "Shipment" SET "createdById" = $2 WHERE id = $1`, [hers.id, rosaId])
      await w.force(`UPDATE "ShipmentLine" SET "createdById" = $2 WHERE "shipmentId" = $1`, [hers.id, rosaId])
      expect((await rosa('POST', `/shipping/shipments/${hers.id}/merge`, { version: await version(hers.id), intoShipmentId: theirs.id, intoVersion: await version(theirs.id), words: null })).status).toBe(200)
      await notHers(theirs, theirs.hold)
      await w.force(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [rosaId])
    })

    it('more goods come while a question waits: it is asked anew about all of them, by who put them there, and the old one can not be answered', async () => {
      const at = await plan()
      expect((await post(`/shipping/shipments/${at.id}/ask-credit`)).body).toEqual({ answer: 'ASKED' })
      const adderId = newId()
      const adder = w.sit(adderId, ['shipping.view', 'shipping.plan'])
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 4)
      expect((await adder('POST', `/shipping/shipments/${at.id}/lines`, { version: await version(at.id), lines: [{ workOrderSizeId: cellId, quantity: 4 }] })).status).toBe(200)
      expect((await requests(at.id)).map((row) => [row.status, row.asked === adderId])).toEqual([['WITHDRAWN', false], ['PENDING', true]])
      expect((await letGo(finance, at)).body).toMatchObject({ holds: { held: false }, said: { mine: true } })
    })

    it('who asked, and the no, go along with the pieces: split off or moved, they are no way around it; nor is Approvals, for who asked or added', async () => {
      const roleId = (await w.admin<Json>(`SELECT "approverRoleId"::text AS id FROM "ApprovalRule" WHERE active AND kind = 'CREDIT_OVERRIDE' LIMIT 1`))[0]!.id as string
      const rosaId = newId()
      await person(rosaId, 'Seed Rosetta', roleId)
      const rosa = w.sit(rosaId, [...FINANCE, 'shipping.plan'])
      const saidNo = (id: string) => w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up.' WHERE status = 'PENDING' AND "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [id, financeId])
      const taskOf = async (id: string) => (await w.admin<Json>(`SELECT t.id::text AS id, t.version FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1 AND t.status = 'PENDING'`, [id]))[0]!
      const approve = async (as: ReturnType<World['sit']>, id: string) => {
        const task = await taskOf(id)
        return as('POST', `/approvals/tasks/${task.id}/approve`, { version: task.version, comment: null })
      }
      const notHers = async (id: string) => {
        const hold = (await holdsFor(rosa, id)).holds.find((entry: Json) => entry.inForce)
        expect(hold.yes).toMatchObject({ may: false, own: true, no: { en: expect.stringContaining('Seed Fiona said no') } })
        const press = await letGo(rosa, { id, hold: hold.id })
        expect([press.status, press.body.error?.issues[0].path], press.text).toEqual([403, 'refusal/NOT_YOUR_YES'])
      }
      // Rosetta asks, and gets a no; she splits one off.
      const at = await plan()
      expect((await rosa('POST', `/shipping/shipments/${at.id}/ask-credit`, {})).body).toEqual({ answer: 'ASKED' })
      await saidNo(at.id)
      const [line] = await pieces(at.id)
      expect([200, 201]).toContain((await post(`/shipping/shipments/${at.id}/split`, { version: await version(at.id), reason: 'OTHER', lines: [{ lineId: line!.id, quantity: 1 }] })).status)
      const [part] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [at.id])
      await syncSystemHolds(system(), [part!.id])
      await notHers(part!.id)
      // "It left" says who said no, and asks nobody by itself; asked again it needs a word.
      expect((await post(`/shipping/shipments/${part!.id}/ask-credit`)).status).toBe(400)
      expect(await requests(part!.id)).toEqual([])
      // Moved onto goods that nobody was asked about.
      const onto = await plan()
      expect((await post(`/shipping/shipments/${part!.id}/merge`, { version: await version(part!.id), intoShipmentId: onto.id, intoVersion: await version(onto.id), words: null })).status).toBe(200)
      await notHers(onto.id)
      // A colleague asks again: in Approvals it is not hers either, and Fiona's yes counts.
      expect((await post(`/shipping/shipments/${at.id}/ask-credit`, { note: 'They pay on Friday.' })).body).toEqual({ answer: 'ASKED' })
      const hers = await approve(rosa, at.id)
      expect([hers.status, hers.body.error?.issues[0].path], hers.text).toEqual([403, 'refusal/NOT_YOUR_YES'])
      expect((await approve(finance, at.id)).status).toBe(200)
      // Nor is it for who added pieces before a colleague asked.
      const more = await plan()
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
      expect((await rosa('POST', `/shipping/shipments/${more.id}/lines`, { version: await version(more.id), lines: [{ workOrderSizeId: cellId, quantity: 2 }] })).status).toBe(200)
      await post(`/shipping/shipments/${more.id}/ask-credit`)
      const added = await approve(rosa, more.id)
      expect([added.status, added.body.error?.issues[0].path], added.text).toEqual([403, 'refusal/NOT_YOUR_YES'])
      await w.force(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [rosaId])
    })

    it('a no that came along with goods is past when the credit lets them go: over the limit again, nobody has said no', async () => {
      const at = await plan()
      await post(`/shipping/shipments/${at.id}/ask-credit`)
      await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up.' WHERE "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [at.id, financeId])
      const [line] = await pieces(at.id)
      await post(`/shipping/shipments/${at.id}/split`, { version: await version(at.id), reason: 'OTHER', lines: [{ lineId: line!.id, quantity: 1 }] })
      const [part] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [at.id])
      expect((await live(part!.id))?.yes.no).toMatchObject({ en: expect.stringContaining('Seed Fiona said no') })
      try {
        await credit.limit(2_000_000_00)
        await syncSystemHolds(system(), [at.id, part!.id])
        expect(await live(part!.id)).toBeUndefined()
      } finally {
        await credit.limit(1)
      }
      await syncSystemHolds(system(), [at.id, part!.id])
      for (const id of [at.id, part!.id]) expect((await live(id))?.yes, id).toMatchObject({ no: null, may: true })
      expect((await post(`/shipping/shipments/${part!.id}/ask-credit`)).body).toEqual({ answer: 'ASKED' })
    })

    it('Undo counts on a server whose clock is behind: the yes is gone, and the goods stay', async () => {
      const at = await said()
      const now = w.h.clock.now()
      w.h.clock.set(new Date(now.getTime() - 2_000))
      try {
        const back = await finance('POST', `/shipping/shipments/${at.id}/holds/${at.hold}/let-go/undo`, {})
        expect(back.body, back.text).toMatchObject({ holds: { held: true } })
      } finally {
        w.h.clock.set(now)
      }
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
      expect((await holdsFor(finance, at.id)).held).toBe(true)
      expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)
    })

    it('a yes and more pieces in the same moment: whoever comes second waits for the first, and no piece goes that nobody said yes to', async () => {
      const met = new Set<string>()
      const [first, second] = [() => [...met].some((both) => both.startsWith('200')), () => [...met].some((both) => !both.startsWith('200'))]
      for (let round = 0; round < 12 || (round < 40 && !(first() && second())); round++) {
        const at = await plan()
        // Asked already, so that both reach for the same question too.
        if (round % 2 === 1) await post(`/shipping/shipments/${at.id}/ask-credit`)
        const cellId = await w.release(w.lines.alpha2.BLK, '50', 3)
        const seen = await seenBy(finance, at.id)
        const lines = { version: await version(at.id), lines: [{ workOrderSizeId: cellId, quantity: 3 }] }
        // Each round the pieces come a little later: before the yes, in the middle of it, and after it.
        const later = async () => {
          await new Promise((done) => setTimeout(done, round * 12))
          return post(`/shipping/shipments/${at.id}/lines`, lines)
        }
        const [yes, more] = await Promise.all([letGo(finance, at, undefined, seen), later()])
        met.add(`${yes.status} ${more.status}`)
        // 409: changed since. Never a fault, never "busy" because the two block each other, and never half of it.
        expect([200, 409], yes.text).toContain(yes.status)
        expect([200, 409], more.text).toContain(more.status)
        await syncSystemHolds(system(), [at.id])
        const all = (await pieces(at.id)).reduce((sum, line) => sum + line.quantity, 0)
        const state = (await w.admin<Json>(`SELECT "creditCovers" AS state FROM "Shipment" WHERE id = $1`, [at.id]))[0]!.state as Json | null
        const covered = state?.yes ? Object.values(state.pieces as Record<string, number>).reduce((sum, many) => sum + many, 0) : 0
        // The yes was given to the two that the page showed, or not at all.
        expect([0, 2], JSON.stringify(state)).toContain(covered)
        expect((await holdsFor(finance, at.id)).held).toBe(covered < all)
      }
      // Both orders were met, else this proves nothing.
      expect([first(), second()], [...met].join()).toEqual([true, true])
    })

    it('the database holds it too: no yes of who put the goods there, no yes that is none, and what it covers is never forgotten', async () => {
      const at = await plan()
      const write = (state: Json | null) => w.admin(`UPDATE "Shipment" SET "creditCovers" = $2::jsonb WHERE id = $1`, [at.id, state === null ? null : JSON.stringify(state)])
      const state = (yes: Json | null, since: string[] = []) => ({ yes, pieces: {}, since, before: [], putAt: null, no: null })
      await letGo(finance, at)
      const [check] = await w.admin<Json>(`SELECT id::text AS id, "overridesCheckId"::text AS held FROM "CreditCheck" WHERE "recordId" = $1 AND "overridesCheckId" IS NOT NULL`, [at.id])
      await write(state(null, [financeId]))
      await expect(write(state({ by: financeId, checkId: check!.id }))).rejects.toThrow(/said by another person/)
      await expect(write(state({ by: newId(), checkId: check!.held }))).rejects.toThrow(/no yes to a shipment/)
      await expect(write(null)).rejects.toThrow(/never forgotten/)
      await expect(write({ yes: null })).rejects.toThrow(/Shipment_credit_covers_check/)
    })

    it('a yes never covers what nobody saw: pieces that came after the page was read are shown first', async () => {
      const at = await plan()
      const seen = await seenBy(finance, at.id)
      await add(at.id, 5)
      const late = await letGo(finance, at, undefined, seen)
      expect([late.status, late.body.error.issues[0].path]).toEqual([409, 'refusal/CHANGED'])
      expect((await holdsFor(finance, at.id)).held).toBe(true)
      expect((await letGo(finance, at)).body.holds.held).toBe(false)
      // The same with a yes before: the page still shows the hold that was counted again since.
      const [other] = [await said()]
      await add(other.id, 1)
      const page = { id: other.id, hold: (await live(other.id))!.id as string }
      const before = await seenBy(finance, other.id)
      await add(other.id, 2)
      const again = await letGo(finance, page, undefined, before)
      expect([again.status, again.body.error.issues[0].path]).toEqual([409, 'refusal/CHANGED'])
    })

    it('a yes from Home › Approvals counts at once: a piece added in the same moment is new to it, and nothing breaks', async () => {
      const at = await plan()
      await post(`/shipping/shipments/${at.id}/ask-credit`)
      const [task] = await w.admin<Json>(`SELECT t.id::text AS id, t.version FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1`, [at.id])
      const yes = await finance('POST', `/approvals/tasks/${task!.id}/approve`, { version: task!.version, comment: null })
      expect(yes.status, yes.text).toBe(200)
      // The app has not lifted its hold yet.
      expect((await holdsFor(finance, at.id)).held).toBe(true)
      await add(at.id, 1)
      expect((await live(at.id))?.yes).toMatchObject({ added: 1, may: true })
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
    })

    it('a person’s own hold for credit after the yes: pieces still come on, and wait for a yes when it is released', async () => {
      const at = await said()
      const hold = await finance('POST', `/shipping/shipments/${at.id}/holds`, { reason: 'CREDIT', words: 'Wait for me.' })
      expect(hold.status, hold.text).toBe(201)
      await add(at.id, 3)
      expect((await holdsFor(finance, at.id)).holds.filter((entry: Json) => entry.inForce)).toHaveLength(1)
      const free = await finance('POST', `/shipping/shipments/${at.id}/holds/${hold.body.holdId}/release`, { words: 'Go on.' })
      expect(free.status, free.text).toBe(200)
      expect((await live(at.id))?.yes).toMatchObject({ added: 3 })
      expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)
    })

    it('Undo takes back one yes for all of it: the parts that were split off too, also while added pieces wait; and it says how many left', async () => {
      const at = await said()
      const [line] = await pieces(at.id)
      expect([200, 201]).toContain((await post(`/shipping/shipments/${at.id}/split`, { version: await version(at.id), reason: 'OTHER', lines: [{ lineId: line!.id, quantity: 1 }] })).status)
      const [part] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [at.id])
      await syncSystemHolds(system(), [at.id, part!.id])
      await add(at.id, 2)
      const back = await finance('POST', `/shipping/shipments/${at.id}/holds/${at.hold}/let-go/undo`, {})
      expect(back.body, back.text).toMatchObject({ holds: { held: true }, left: 0 })
      expect((await live(at.id))?.yes).toMatchObject({ added: null })
      expect((await live(part!.id))?.yes).toMatchObject({ added: null, may: true })
      // The added ones come off: there is no yes any more that could stand again.
      const [whole] = await pieces(at.id)
      expect((await w.office('warehouse', 'PATCH', `/shipping/shipments/${at.id}/lines/${whole!.id}`, { version: await version(at.id), quantity: 1 })).status).toBe(200)
      expect((await holdsFor(finance, at.id)).held).toBe(true)
      // From the part, with the first one gone already.
      const two = await said()
      const [mine] = await pieces(two.id)
      await post(`/shipping/shipments/${two.id}/split`, { version: await version(two.id), reason: 'OTHER', lines: [{ lineId: mine!.id, quantity: 1 }] })
      const [rest] = await w.admin<Json>(`SELECT s.id::text AS id, h.id::text AS hold FROM "Shipment" s JOIN "ShipmentHold" h ON h."shipmentId" = s.id WHERE s."splitFromId" = $1`, [two.id])
      await w.force(`UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now() WHERE id = $1`, [two.id])
      const other = await finance('POST', `/shipping/shipments/${rest!.id}/holds/${rest!.hold}/let-go/undo`, {})
      expect(other.body, other.text).toMatchObject({ holds: { held: true }, left: 1 })
    })

    it('the customer’s credit page counts no shipment whose yes stands again', async () => {
      const held = async (): Promise<number> => {
        const answer = await finance('GET', `/sales/credit/limits?limit=50`)
        return (answer.body.rows as Json[]).find((row) => row.party.id === w.alpha)?.held?.shipments ?? Number.NaN
      }
      const at = await said()
      const before = await held()
      expect(before).not.toBeNaN()
      await add(at.id, 1)
      await post(`/shipping/shipments/${at.id}/ask-credit`)
      expect(await held()).toBe(before + 1)
      const [line] = await pieces(at.id)
      await w.office('warehouse', 'PATCH', `/shipping/shipments/${at.id}/lines/${line!.id}`, { version: await version(at.id), quantity: 2 })
      expect(await held()).toBe(before)
    })

    it('a customer’s package: what it was waiting for goes along with the yes; a piece the office sends after all needs a new one', async () => {
      const office = async (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> => {
        const answer = await w.office('answerer', method, url, body)
        expect(answer.status, answer.text).toBe(status)
        return answer.body
      }
      await w.force(`UPDATE "WorkOrderSize" SET quantity = 900 WHERE "salesOrderLineId" = $1`, [w.lines.alpha2.BLK])
      await office('PUT', '/shipping/package-rules', { companyId: w.companyId, portalOn: true, payer: 'FACTORY', transportPrice: null, justTell: true })
      await w.release(w.lines.alpha2.BLK, '50', 9)
      const { package: pack } = await office('POST', '/shipping/packages', { companyId: w.companyId, partyId: w.alpha, ...askOf([{ salesOrderLineId: w.lines.alpha2.BLK, size: '50', quantity: 3 }], { courier: { kind: 'COURIER', name: 'Seed Express' } }) }, 201)
      const lineId = (await office('GET', `/shipping/packages/${pack.id}`)).package.lines[0].id as string
      const { package: fewer } = await office('POST', `/shipping/packages/${pack.id}/change`, { lines: [{ lineId, answer: 'LEFT_OUT', keeps: 2, instead: null, waitUntil: null }] })
      expect(fewer.state).toBe('CONFIRMED')
      const [box] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "packageId" = $1 AND status = 'DRAFT'`, [pack.id])
      await syncSystemHolds(system(), [box!.id])
      const at = { id: box!.id as string, hold: (await live(box!.id))!.id as string }
      expect((await letGo(finance, at)).body.holds.held).toBe(false)
      // The office sends the third one after all: its change is taken back.
      await office('POST', `/shipping/packages/${pack.id}/undo`, { stepId: fewer.steps.at(-1).id })
      expect((await pieces(at.id)).reduce((sum, line) => sum + line.quantity, 0)).toBe(3)
      expect((await live(at.id))?.yes).toMatchObject({ added: 1 })
      // It waits for two more when the yes is said: they come out of quality after it, and the app puts them in.
      await w.force(`UPDATE "PackageLine" SET quantity = 5, answer = 'WAIT_UNTIL', keeps = 3, "waitUntil" = now() + interval '3 days' WHERE id = $1`, [lineId])
      expect((await letGo(finance, { id: at.id, hold: (await live(at.id))!.id })).body.holds.held).toBe(false)
      const cellId = await w.release(w.lines.alpha2.BLK, '50', 2)
      const joins = packageHandlers().find((entry) => entry.name === 'shipping.packagesJoin')!
      await joins.handle({ eventId: newId(), type: 'quality.garments_released', version: 1, tenantId: w.tenantId, payload: { workOrderSizeId: cellId } } as never, { caller: system(), attempt: 1 } as never)
      expect((await pieces(at.id)).reduce((sum, line) => sum + line.quantity, 0)).toBe(5)
      expect(await live(at.id)).toBeUndefined()
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
    })

    it('a customer’s package: other goods in the place of some need a new yes, the same goods do not; a customer’s pick never asks in the customer’s name', async () => {
      const office = async (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> => {
        const answer = await w.office('answerer', method, url, body)
        expect(answer.status, answer.text).toBe(status)
        return answer.body
      }
      const [shirt, coat, sameCoat, sameShirt] = [w.lines.alpha2.BLK, w.lines.alpha2.RED, w.lines.so2.RED, w.lines.so2.BLK]
      await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 900 WHERE "lineId" = ANY ($1::uuid[])`, [[shirt, coat, sameCoat, sameShirt]])
      await w.force(`UPDATE "WorkOrderSize" SET quantity = 900 WHERE "salesOrderLineId" = ANY ($1::uuid[])`, [[shirt, coat, sameCoat, sameShirt]])
      await office('PUT', '/shipping/package-rules', { companyId: w.companyId, portalOn: true, payer: 'FACTORY', transportPrice: null, justTell: true })
      for (const line of [shirt, coat, sameCoat, sameShirt]) await w.release(line, '50', 12)
      const make = async (lines: readonly { salesOrderLineId: string; quantity: number }[]) => {
        const { package: pack } = await office('POST', '/shipping/packages', { companyId: w.companyId, partyId: w.alpha, ...askOf(lines.map((line) => ({ ...line, size: '50' })), { courier: { kind: 'COURIER', name: 'Seed Express' } }) }, 201)
        const rows = (await office('GET', `/shipping/packages/${pack.id}`)).package.lines as Json[]
        return { id: pack.id as string, lineOf: (order: string) => rows.find((row) => (row.piece?.salesOrderLineId ?? row.salesOrderLineId) === order)!.id as string }
      }
      const boxOf = async (packageId: string) => {
        const [box] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "packageId" = $1 AND status = 'DRAFT'`, [packageId])
        await syncSystemHolds(system(), [box!.id])
        return { id: box!.id as string, hold: (await live(box!.id))!.id as string }
      }
      const line = (lineId: string, answer: string, keeps: number, instead: Json | null = null) => ({ lineId, answer, keeps, instead, waitUntil: null })

      // Three shirts have the yes. Two of them stay here after all, and two coats go that were left out before: as many, and other goods.
      const pack = await make([{ salesOrderLineId: shirt, quantity: 3 }, { salesOrderLineId: coat, quantity: 2 }])
      await office('POST', `/shipping/packages/${pack.id}/change`, { lines: [line(pack.lineOf(coat), 'LEFT_OUT', 0)] })
      const at = await boxOf(pack.id)
      expect((await letGo(finance, at)).body.holds.held).toBe(false)
      await office('POST', `/shipping/packages/${pack.id}/change`, { lines: [line(pack.lineOf(shirt), 'LEFT_OUT', 1), line(pack.lineOf(coat), 'SAME_PIECE', 0, { salesOrderLineId: sameCoat, size: '50', quantity: 2 })] })
      expect((await live(at.id))?.yes).toMatchObject({ added: 2 })

      // The same shirt of another order in the place of one is the same goods, and so is the first one when it comes back.
      const swap = await make([{ salesOrderLineId: shirt, quantity: 3 }])
      const two = await boxOf(swap.id)
      expect((await letGo(finance, two)).body.holds.held).toBe(false)
      const { package: swapped } = await office('POST', `/shipping/packages/${swap.id}/change`, { lines: [line(swap.lineOf(shirt), 'SAME_PIECE', 2, { salesOrderLineId: sameShirt, size: '50', quantity: 1 })] })
      expect(await w.admin(`SELECT "salesOrderLineId"::text AS line, sum(quantity)::int AS many FROM "ShipmentLine" WHERE "shipmentId" = $1 GROUP BY 1 ORDER BY 2`, [two.id])).toEqual([{ line: sameShirt, many: 1 }, { line: shirt, many: 2 }])
      expect(await live(two.id)).toBeUndefined()
      await office('POST', `/shipping/packages/${swap.id}/undo`, { stepId: swapped.steps.at(-1).id })
      expect(await live(two.id)).toBeUndefined()
      expect(await syncSystemHolds(system(), [two.id])).toEqual({ placed: 0, lifted: 0 })

      // Coats that were sent after the yes and wait for a new one: the same coat of another order in their place waits as they did.
      const late = await make([{ salesOrderLineId: shirt, quantity: 3 }, { salesOrderLineId: coat, quantity: 2 }])
      const { package: without } = await office('POST', `/shipping/packages/${late.id}/change`, { lines: [line(late.lineOf(coat), 'LEFT_OUT', 0)] })
      const four = await boxOf(late.id)
      expect((await letGo(finance, four)).body.holds.held).toBe(false)
      await office('POST', `/shipping/packages/${late.id}/undo`, { stepId: without.steps.at(-1).id })
      expect((await live(four.id))?.yes).toMatchObject({ added: 2 })
      await office('POST', `/shipping/packages/${late.id}/change`, { lines: [line(late.lineOf(coat), 'SAME_PIECE', 0, { salesOrderLineId: sameCoat, size: '50', quantity: 2 })] })
      expect((await live(four.id))?.yes).toMatchObject({ added: 2 })
      expect((await finish(four.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)

      // Said after the yes that it waits for two coats: they come by themselves, and are new to it.
      const five = await make([{ salesOrderLineId: shirt, quantity: 3 }, { salesOrderLineId: coat, quantity: 2 }])
      await office('POST', `/shipping/packages/${five.id}/change`, { lines: [line(five.lineOf(coat), 'LEFT_OUT', 0)] })
      const box = await boxOf(five.id)
      expect((await letGo(finance, box)).body.holds.held).toBe(false)
      await w.force(`UPDATE "PackageLine" SET answer = 'WAIT_UNTIL', keeps = 0, "waitUntil" = now() + interval '3 days' WHERE id = $1`, [five.lineOf(coat)])
      const joins = packageHandlers().find((entry) => entry.name === 'shipping.packagesJoin')!
      await joins.handle({ eventId: newId(), type: 'quality.garments_released', version: 1, tenantId: w.tenantId, payload: { workOrderSizeId: await w.release(coat, '50', 2) } } as never, { caller: system(), attempt: 1 } as never)
      expect((await pieces(box.id)).reduce((sum, row) => sum + row.quantity, 0)).toBe(5)
      expect((await live(box.id))?.yes).toMatchObject({ added: 2, may: true, askFirst: false })

      // One package, two shipments: a yes to the shirts, a no to the coats. The same coats of another order take their place, on the only draft that
      // is left: they bring the no along, and never go on the yes to the shirts.
      const both = await make([{ salesOrderLineId: shirt, quantity: 3 }, { salesOrderLineId: coat, quantity: 2 }])
      const shirts = await boxOf(both.id)
      const [coats] = await w.admin<Json>(`SELECT id::text AS id FROM "ShipmentLine" WHERE "shipmentId" = $1 AND "salesOrderLineId" = $2`, [shirts.id, coat])
      expect([200, 201]).toContain((await post(`/shipping/shipments/${shirts.id}/split`, { version: await version(shirts.id), reason: 'OTHER', lines: [{ lineId: coats!.id, quantity: 2 }] })).status)
      const [other] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [shirts.id])
      await syncSystemHolds(system(), [shirts.id, other!.id])
      expect((await letGo(finance, shirts)).body.holds.held).toBe(false)
      await post(`/shipping/shipments/${other!.id}/ask-credit`)
      await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up.' WHERE "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [other!.id, financeId])
      await office('POST', `/shipping/packages/${both.id}/change`, { lines: [line(both.lineOf(coat), 'SAME_PIECE', 0, { salesOrderLineId: sameCoat, size: '50', quantity: 2 })] })
      expect((await w.admin<Json>(`SELECT status::text FROM "Shipment" WHERE id = $1`, [other!.id]))[0]!.status).toBe('CANCELLED')
      expect((await pieces(shirts.id)).reduce((sum, row) => sum + row.quantity, 0)).toBe(5)
      expect((await live(shirts.id))?.yes).toMatchObject({ added: 2, may: true, no: { en: expect.stringContaining('Seed Fiona said no') } })
      expect((await finish(shirts.id, { boxes: [{ grossWeightKg: '3' }], print: false })).status).toBe(409)

      // The same one step earlier: the question about the shirts still waits when the coats with the no land beside them. It is asked anew, about all.
      const early = await make([{ salesOrderLineId: shirt, quantity: 3 }, { salesOrderLineId: coat, quantity: 2 }])
      const waits = await boxOf(early.id)
      const [apart] = await w.admin<Json>(`SELECT id::text AS id FROM "ShipmentLine" WHERE "shipmentId" = $1 AND "salesOrderLineId" = $2`, [waits.id, coat])
      await post(`/shipping/shipments/${waits.id}/split`, { version: await version(waits.id), reason: 'OTHER', lines: [{ lineId: apart!.id, quantity: 2 }] })
      const [refused] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [waits.id])
      await syncSystemHolds(system(), [waits.id, refused!.id])
      const askerId = newId()
      const asker = w.sit(askerId, [...FINANCE])
      expect((await asker('POST', `/shipping/shipments/${refused!.id}/ask-credit`, {})).body).toEqual({ answer: 'ASKED' })
      const saidNo = (id: string) => w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up.' WHERE status = 'PENDING' AND "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [id, financeId])
      await saidNo(refused!.id)
      await post(`/shipping/shipments/${waits.id}/ask-credit`)
      const [first] = await w.admin<Json>(`SELECT t.id::text AS id, t.version FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE c."recordId" = $1 AND t.status = 'PENDING'`, [waits.id])
      await office('POST', `/shipping/packages/${early.id}/change`, { lines: [line(early.lineOf(coat), 'SAME_PIECE', 0, { salesOrderLineId: sameCoat, size: '50', quantity: 2 })] })
      expect((await pieces(waits.id)).reduce((sum, row) => sum + row.quantity, 0)).toBe(5)
      expect((await requests(waits.id)).map((row) => row.status)).toEqual(['WITHDRAWN', 'PENDING'])
      expect((await finance('POST', `/approvals/tasks/${first!.id}/approve`, { version: first!.version, comment: null })).status).toBe(409)
      const sides = async (id: string) => (await w.admin<Json>(`SELECT "creditCovers"->'since' AS since, "creditCovers"->>'no' IS NOT NULL AS no FROM "Shipment" WHERE id = $1`, [id]))[0]!
      expect(await sides(waits.id)).toMatchObject({ no: true, since: expect.arrayContaining([askerId]) })

      // And when no draft is left: the new shipment has the no, and who asked.
      const lone = await make([{ salesOrderLineId: coat, quantity: 2 }])
      const old = await boxOf(lone.id)
      expect((await asker('POST', `/shipping/shipments/${old.id}/ask-credit`, {})).body).toEqual({ answer: 'ASKED' })
      await saidNo(old.id)
      await office('POST', `/shipping/packages/${lone.id}/change`, { lines: [line(lone.lineOf(coat), 'SAME_PIECE', 0, { salesOrderLineId: sameCoat, size: '50', quantity: 2 })] })
      const fresh = await boxOf(lone.id)
      expect(fresh.id).not.toBe(old.id)
      expect((await live(fresh.id))?.yes).toMatchObject({ asked: null, no: { en: expect.stringContaining('Seed Fiona said no') } })
      expect(await sides(fresh.id)).toMatchObject({ no: true, since: expect.arrayContaining([askerId]) })

      // A question waits; the customer takes a coat for one of the shirts: asked anew, in the name of who had asked.
      const third = await make([{ salesOrderLineId: shirt, quantity: 3 }])
      const three = await boxOf(third.id)
      await post(`/shipping/shipments/${three.id}/ask-credit`)
      const { package: offered } = await office('POST', `/shipping/packages/${third.id}/change`, { lines: [line(third.lineOf(shirt), 'REPLACED', 2, { salesOrderLineId: coat, size: '50', quantity: 1 })] })
      expect(offered.state).toBe('CHANGED')
      const picked = await w.people.buyer.post(`/portal/packages/${third.id}/answer`, { picks: [] })
      expect(picked.status, JSON.stringify(picked.body)).toBe(200)
      const asked = await requests(three.id)
      expect(asked.map((row) => row.status)).toEqual(['WITHDRAWN', 'PENDING'])
      expect(asked[1]!.asked).toBe(asked[0]!.asked)
      // The customer's side of this made-up world runs on a clock ahead of the database's.
      await w.force(`UPDATE "ApprovalTask" SET "requestedAt" = now() - interval '1 second' WHERE status = 'PENDING' AND "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [three.id])
      await w.force(`UPDATE "CreditCheck" SET "checkedAt" = now() - interval '1 second' WHERE "recordId" = $1 AND "checkedAt" > now()`, [three.id])
      expect((await letGo(finance, three)).body).toMatchObject({ holds: { held: false }, said: { mine: true } })
    })

    it('another order that was put on it and taken off again leaves the yes as it was', async () => {
      const at = await said()
      const cellId = await w.release(w.lines.so2.BLK, '50', 2)
      const more = await post(`/shipping/shipments/${at.id}/lines`, { version: await version(at.id), lines: [{ workOrderSizeId: cellId, quantity: 2 }], override: { reason: 'Made-up.', codes: ['SHIP_OVER_ORDERED'] } })
      expect(more.status, more.text).toBe(200)
      expect((await live(at.id))?.yes).toMatchObject({ added: 2 })
      const off = await post(`/shipping/shipments/${at.id}/orders/${w.orders.so2}/take-off`, { version: await version(at.id), reason: 'Made-up.' })
      expect(off.status, off.text).toBe(200)
      expect(await live(at.id)).toBeUndefined()
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
    })

    it('a new yes covers the added ones too', async () => {
      const at = await said()
      await add(at.id, 1)
      const hold = await live(at.id)
      expect((await letGo(finance, { id: at.id, hold: hold!.id })).body).toMatchObject({ holds: { held: false }, said: { mine: true } })
      expect(await syncSystemHolds(system(), [at.id])).toEqual({ placed: 0, lifted: 0 })
      expect((await finish(at.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })).body).toMatchObject({ left: true, waits: null })
    })

    it('goods with a no never leave on the yes of another shipment, merged into it or moved onto it', async () => {
      for (const way of ['merge', 'move'] as const) {
        const [yes, no] = [await said(), await plan()]
        await post(`/shipping/shipments/${no.id}/ask-credit`)
        await w.force(`UPDATE "ApprovalTask" SET status = 'REJECTED', "decidedAt" = now(), "decidedById" = $2, "rejectReasonCode" = 'OVER_BUDGET', "rejectReason" = 'Made-up.' WHERE "recordId" IN (SELECT id FROM "CreditCheck" WHERE "recordId" = $1)`, [no.id, financeId])
        const [line] = await pieces(no.id)
        const joined =
          way === 'merge'
            ? await post(`/shipping/shipments/${no.id}/merge`, { version: await version(no.id), intoShipmentId: yes.id, intoVersion: await version(yes.id), words: null })
            : await post(`/shipping/shipments/${no.id}/move`, { version: await version(no.id), toShipmentId: yes.id, toVersion: await version(yes.id), lines: [{ lineId: line!.id, quantity: 1 }], reason: 'OTHER', words: null })
        expect(joined.status, joined.text).toBe(200)
        expect((await live(yes.id))?.yes, way).toMatchObject({ added: way === 'merge' ? 2 : 1, may: true, no: { en: expect.stringContaining('Seed Fiona said no') } })
        // Asked again it wants a word: the no came along.
        expect((await post(`/shipping/shipments/${yes.id}/ask-credit`)).status, way).toBe(400)
        expect(await syncSystemHolds(system(), [yes.id])).toEqual({ placed: 0, lifted: 0 })
        const leaves = await finish(yes.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })
        expect([leaves.status, (await w.admin<Json>(`SELECT status::text FROM "Shipment" WHERE id = $1`, [yes.id]))[0]!.status], leaves.text).toEqual([409, 'DRAFT'])
      }
    })

    it('goods with a yes of their own bring it along: merged with others that have one, and split off', async () => {
      const [one, two] = [await said(), await said()]
      expect((await post(`/shipping/shipments/${two.id}/merge`, { version: await version(two.id), intoShipmentId: one.id, intoVersion: await version(one.id), words: null })).status).toBe(200)
      expect(await live(one.id)).toBeUndefined()
      const [line] = await pieces(one.id)
      const split = await post(`/shipping/shipments/${one.id}/split`, { version: await version(one.id), reason: 'OTHER', lines: [{ lineId: line!.id, quantity: 1 }] })
      expect([200, 201], split.text).toContain(split.status)
      const [part] = await w.admin<Json>(`SELECT id::text AS id FROM "Shipment" WHERE "splitFromId" = $1`, [one.id])
      expect(await syncSystemHolds(system(), [one.id, part!.id])).toEqual({ placed: 0, lifted: 0 })
      expect((await holdsFor(warehouse, part!.id)).held).toBe(false)
      expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${part!.id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
      const gone = await finish(part!.id, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, print: false })
      expect(gone.body, gone.text).toMatchObject({ left: true, waits: null })
      expect(await requests(part!.id)).toEqual([])
    })
  })

  it('a payment lets planned goods go at once, and the yes that was asked is asked no more; taken back, they are held again', async () => {
    const at = await plan()
    await post(`/shipping/shipments/${at.id}/ask-credit`)
    const [check] = await w.admin<Json>(`SELECT "exposureAmount" AS used FROM "CreditCheck" WHERE "recordId" = $1`, [at.id])
    // One cent over the limit; the customer pays a deposit of the order.
    await credit.limit(check!.used - 1)
    const [payment, deposit] = [newId(), newId()]
    const pays = (type: string) => systemHoldsHandler().handle({ eventId: newId(), type, payload: { paymentId: payment, allocationId: newId(), target: 'DEPOSIT_REQUEST', targetId: deposit, partyId: w.alpha } } as never, { caller: system() } as never)
    try {
      await pays('payment.allocated')
      expect((await holdsFor(warehouse, at.id)).held).toBe(true)
      await w.force(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status, "paidAt") VALUES ($1, $2, $3, $4, $5, (enum_range(NULL::"DepositKind"))[1], 'EUR', 100, now()::date, (enum_range(NULL::"DepositFiscalDocument"))[1], 'Made-up.', 'PAID', now())`, [deposit, w.tenantId, w.companyId, w.alpha, w.orders.alpha2])
      await pays('payment.allocated')
      expect(await holdsFor(warehouse, at.id)).toMatchObject({ held: false, holds: [{ releasedBySystem: true, releaseWords: expect.stringContaining('credit allows') }] })
      expect((await requests(at.id)).map((row) => row.status)).toEqual(['WITHDRAWN'])
      expect(await credit.checks(at.id)).toEqual(['HOLD WITHDRAWN', expect.stringMatching(/^(PASS|WARN) null$/)])
      await w.force(`UPDATE "DepositRequest" SET status = 'OPEN', "paidAt" = NULL WHERE id = $1`, [deposit])
      await pays('payment.allocation_reversed')
      expect((await holdsFor(warehouse, at.id)).held).toBe(true)
    } finally {
      await w.force(`DELETE FROM "DepositRequest" WHERE id = $1`, [deposit])
      await credit.limit(1)
    }
  })
})
