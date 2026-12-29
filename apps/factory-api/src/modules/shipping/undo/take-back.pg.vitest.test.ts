import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Redis } from 'ioredis'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor } from '../../../core/command'
import { createFromShipment } from '../../invoicing/from-shipment/without-ddt'
import { collectionDeliveredHandler } from '../collection/delivered'
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles, type FilesRuntime } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { linkDocuments } from '@nexus/factory-domain/shipping/documents/documents'
import { shipDocumentsHandler } from '../documents/handler'
import { annulledNotesOf, readDocuments, sharedFilesOf } from '../documents/read'
import { readShipment } from '../store'
import { runCloseDays } from '../manifest/close-days'
import { customerNoticeHandler } from '../notices/handler'
import { takenBackNoticeHandler } from '../notices/taken-back'
import { packagesWorld, type Json, type World } from '../packages/testing/world'

/**
 * A wrong shipment taken back on a later day, on a real database (PostgreSQL 17, the runtime login, every guard): the reason, the day's
 * sheet the app closed at night, the open problem of its way, what the customer was told and hears now, the next leaving — and what stops
 * it. The office person has the real rights of the warehouse role. Made-up data.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
let files: FilesRuntime
const DAY = 86_400_000
const silent = { info() {}, warn() {}, error() {} }
const post = (url: string, body: Json = {}) => w.office('warehouse', 'POST', url, body)
const get = (url: string) => w.office('warehouse', 'GET', url)
const reason = 'The wrong box was marked'
const back = (id: string, override: Json | null = { reason, codes: ['SHIP_UNDO'] }) => post(`/shipping/shipments/${id}/undo-shipped`, override ? { override } : {})
const door = async (id: string) => (await get(`/shipping/shipments/${id}/undo`)).body.shipped
const row = async (id: string) => (await w.admin<Json>(`SELECT s.status::text, s."shippedAt", s."manifestId", s.version, (SELECT count(*)::int FROM "StockMove" m JOIN "ShipmentLine" l ON l.id = m."shipmentLineId" WHERE l."shipmentId" = s.id) AS moves FROM "Shipment" s WHERE s.id = $1`, [id]))[0]!
const mails = (template: string) => w.h.ses.mails.filter((mail) => mail.templateKey === template)
const handle = (handler: { handle: (event: never, tools: never) => Promise<void> }, id: string, from: string, to: string) =>
  handler.handle({ eventId: newId(), type: 'shipment.status_changed', version: 1, tenantId: w.tenantId, occurredAt: new Date().toISOString(), payload: { shipmentId: id, number: 'SEED', from, to, partyId: w.alpha } } as never, { caller: w.system, attempt: 1 } as never)

/** A packed box with its paper left with a courier `days` ago. */
async function left(days: number, size = '50'): Promise<string> {
  const cell = await w.release(w.lines.alpha2.BLK, size, 1)
  const made = await post('/shipping/finish', { create: { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] }, boxes: [{ grossWeightKg: '1' }], transport: { kind: 'COURIER', courierName: 'GLS', trackingNumber: `SEED-${newId().slice(-6)}` } })
  expect(made.status, made.text).toBe(201)
  const id = made.body.shipment.id as string
  await w.force(`UPDATE "Shipment" SET "carrierCode" = 'gls' WHERE id = $1`, [id])
  const gone = await post(`/shipping/shipments/${id}/ship`, {})
  expect(gone.status, gone.text).toBe(200)
  if (days > 0) await w.force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" - $2::int * interval '1 day', "packedAt" = "packedAt" - $2::int * interval '1 day' WHERE id = $1`, [id, days])
  return id
}

beforeAll(async () => {
  w = await packagesWorld('take-back')
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'take-back-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: silent })
  files = createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) })
  useFiles(files)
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

describe('a wrong shipment, found two days later', () => {
  let id: string
  it('the door says when it left, and that nobody was told', async () => {
    id = await left(2)
    expect(await door(id)).toEqual({ offered: true, held: null, leftOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), told: false })
  })

  it('goes off the sheet the app closed at night, its open problem is over, its pieces are in stock again', async () => {
    const run = await runCloseDays({ database: w.h.database, log: silent, files })
    expect(run.failed).toBe(0)
    const before = await row(id)
    expect(before.manifestId).not.toBeNull()
    await w.force(`INSERT INTO "TrackingException" (id, "tenantId", "siteId", "partyId", "shipmentId", kind, "raisedAt", "createdAt", "updatedAt") SELECT $1, "tenantId", "siteId", "partyId", id, 'NO_SCAN', now(), now(), now() FROM "Shipment" WHERE id = $2`, [newId(), id])
    const asked = await back(id, null)
    expect(asked.status).toBe(409)
    expect(asked.body.error.issues[0]).toMatchObject({ path: 'override/SHIP_UNDO', message: expect.stringContaining('it left on ') })
    const done = await back(id)
    expect(done.status, done.text).toBe(200)
    const after = await row(id)
    expect(after).toMatchObject({ status: 'PACKED', shippedAt: null, manifestId: null, moves: before.moves * 2 })
    expect((await w.admin<Json>(`SELECT count(*)::int AS open FROM "TrackingException" WHERE "shipmentId" = $1 AND "resolvedAt" IS NULL`, [id]))[0]!.open).toBe(0)
    const [audit] = await w.admin<Json>(`SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1 AND action = 'shipping.shipUndone'`, [id])
    expect(audit).toMatchObject({ reason, after: { manifestLetGo: before.manifestId, leftOn: expect.any(String) } })
    // The sheet of that night keeps its paper.
    expect((await w.admin<Json>(`SELECT "closedAt", "fileId" FROM "DispatchManifest" WHERE id = $1`, [before.manifestId]))[0]).toMatchObject({ closedAt: expect.anything(), fileId: expect.any(String) })
  })

  it('leaves again with one press, today, with the same paper', async () => {
    const again = await post(`/shipping/shipments/${id}/ship`, {})
    expect(again.status, again.text).toBe(200)
    expect(Date.now() - new Date((await row(id)).shippedAt as string).getTime()).toBeLessThan(DAY / 2)
    expect((await door(id)).leftOn).toBeNull()
  })
})

describe('what the customer hears', () => {
  // This world only has an address for notices; mail goes from here once the company has its own address for talking.
  beforeAll(async () => {
    await w.force(`INSERT INTO "EmailIdentity" SELECT * FROM jsonb_populate_record(NULL::"EmailIdentity", (SELECT to_jsonb(e) || jsonb_build_object('id', $1::uuid, 'kind', 'CONVERSATION', 'fromAddress', 'talk@' || e.domain, 'isDefault', true) FROM "EmailIdentity" e WHERE e."companyId" = $2 LIMIT 1))`, [newId(), w.companyId])
  })

  it('told that it left: hears once that it did not; the next leaving is news again', async () => {
    const id = await left(1, '52')
    await w.admin(`UPDATE "ShippingSettings" SET "customerNoticeOn" = true WHERE id = $1`, [w.siteId])
    const counts = () => [mails('shipping.customer_notice').length, mails('shipping.tracking_link').length, mails('shipping.taken_back').length]
    await handle(customerNoticeHandler(), id, 'PACKED', 'SHIPPED')
    await handle(shipDocumentsHandler({ files: () => files }), id, 'PACKED', 'SHIPPED')
    const [notices, links] = counts() as [number, number, number]
    expect(notices).toBeGreaterThan(0)
    expect(links).toBeGreaterThan(0)
    expect((await door(id)).told).toBe(true)

    expect((await back(id)).status).toBe(200)
    await handle(takenBackNoticeHandler(), id, 'SHIPPED', 'PACKED')
    await handle(takenBackNoticeHandler(), id, 'SHIPPED', 'PACKED')
    // One mail for one address, however it was told.
    expect(counts()).toEqual([notices, links, 1])
    expect(mails('shipping.taken_back')[0]!.raw).not.toMatch(/SH-|The wrong box/)

    expect((await post(`/shipping/shipments/${id}/ship`, {})).status).toBe(200)
    await handle(takenBackNoticeHandler(), id, 'SHIPPED', 'PACKED')
    await handle(customerNoticeHandler(), id, 'PACKED', 'SHIPPED')
    await handle(shipDocumentsHandler({ files: () => files }), id, 'PACKED', 'SHIPPED')
    await handle(shipDocumentsHandler({ files: () => files }), id, 'PACKED', 'SHIPPED')
    expect(counts()).toEqual([notices * 2, links * 2, 1])
  })

  it('the quality contact, told only by the papers’ mail, hears it too; the next leaving brings its papers again, and the old note is marked', async () => {
    const id = await left(1, '54')
    // Only a quality contact: no notice and no link to follow goes to them, the link to the papers does.
    const contact = newId()
    await w.force(`UPDATE "PartyContact" SET status = 'ARCHIVED', "archivedAt" = now() WHERE "partyId" = $1 AND status = 'ACTIVE'`, [w.alpha]).catch(() => w.force(`UPDATE "PartyContact" SET status = 'ARCHIVED' WHERE "partyId" = $1 AND status = 'ACTIVE'`, [w.alpha]))
    await w.force(`INSERT INTO "PartyContact" (id, "tenantId", "partyId", name, email, roles, status) SELECT $1, "tenantId", id, 'Seed Quality', 'quality@seed-racing.example', ARRAY['QUALITY']::"PartyContactRole"[], 'ACTIVE' FROM "Party" WHERE id = $2`, [contact, w.alpha])
    const papers = shipDocumentsHandler({ files: () => files })
    const linksOf = async () => (await w.admin<Json>(`SELECT count(*)::int AS n FROM "OneOffLink" WHERE "recordId" = $1 AND purpose = 'DOCUMENT_VIEW'`, [id]))[0]!.n as number
    const heard = () => mails('shipping.taken_back').filter((mail) => mail.raw.includes('quality@seed-racing.example')).length
    await handle(papers, id, 'PACKED', 'SHIPPED')
    expect(await linksOf()).toBe(1)
    expect((await door(id)).told).toBe(true)
    expect((await back(id)).status).toBe(200)
    await handle(takenBackNoticeHandler(), id, 'SHIPPED', 'PACKED')
    expect(heard()).toBe(1)

    // Its note is annulled and made again; it leaves with the new one.
    expect((await post(`/shipping/packing/${id}/take-back`, {})).status).toBe(200)
    expect((await post(`/shipping/packing/${id}/finish`, {})).status).toBe(200)
    expect((await post(`/shipping/shipments/${id}/ship`, {})).status).toBe(200)
    await handle(papers, id, 'PACKED', 'SHIPPED')
    expect(await linksOf()).toBe(2)
    const shared = await w.system.withClient((client) => sharedFilesOf(client, { id, partyId: w.alpha }))
    const annulled = await w.system.withClient((client) => annulledNotesOf(client, id))
    const listed = linkDocuments(shared, (await w.system.withClient(async (client) => (await readDocuments(client, (await readShipment(client, id))!)).documents.documents)), annulled).filter((document) => document.kind === 'DDT')
    expect(listed.map((document) => document.annulled)).toEqual([false, true])
    expect(listed[1]!.number).toBe(annulled[0]!.number)
    expect(listed[0]!.number).not.toBe(annulled[0]!.number)
  })

  it('an Undo before anybody was told says nothing at all', async () => {
    const id = await left(0, '54')
    const before = w.h.ses.mails.length
    expect((await back(id)).status).toBe(200)
    await handle(customerNoticeHandler(), id, 'PACKED', 'SHIPPED')
    await handle(shipDocumentsHandler({ files: () => files }), id, 'PACKED', 'SHIPPED')
    await handle(takenBackNoticeHandler(), id, 'SHIPPED', 'PACKED')
    expect(w.h.ses.mails.length).toBe(before)
  })
})

describe('goods the customer fetches', () => {
  const worker = collectionDeliveredHandler()
  const happened = async (id: string, from: string, to: string, when = new Date()) =>
    worker.handle({ eventId: newId(), type: 'shipment.status_changed', version: 1, tenantId: w.tenantId, occurredAt: when.toISOString(), payload: { shipmentId: id, number: 'SEED', from, to, partyId: w.alpha } } as never, { caller: w.system, attempt: 1 } as never)
  const fetched = async (): Promise<string> => {
    const cell = await w.release(w.lines.alpha2.BLK, '52', 1)
    const made = await post('/shipping/finish', { create: { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] }, boxes: [{ grossWeightKg: '1' }], transport: { kind: 'THEY_COLLECT' } })
    expect(made.status, made.text).toBe(201)
    return made.body.shipment.id as string
  }
  const leave = (id: string) => post(`/shipping/shipments/${id}/ship`, { override: { reason: 'The signature follows', codes: ['COLLECTION_INCOMPLETE'] } })

  it('the arrival waits for the Undo of "It left", and is written once for each leaving', async () => {
    const event = { type: 'shipment.status_changed', occurredAt: new Date().toISOString(), payload: {} }
    expect(worker.delayMs?.(event as never, new Date()) ?? 0).toBeGreaterThan(5_000)

    const id = await fetched()
    expect((await leave(id)).status).toBe(200)
    const first = new Date()
    // Undo in time: the worker comes after it and finds goods that are here.
    expect((await back(id)).status).toBe(200)
    await happened(id, 'PACKED', 'SHIPPED', first)
    expect((await row(id)).status).toBe('PACKED')

    // It leaves again, arrives with it, and comes back once more: also the third leaving is an arrival.
    expect((await leave(id)).status).toBe(200)
    await happened(id, 'PACKED', 'SHIPPED')
    expect((await row(id)).status).toBe('DELIVERED')
    // The page takes both back with one press: the door says nothing keeps them out.
    expect((await get(`/shipping/shipments/${id}/undo`)).body.delivered).toEqual({ offered: true, held: null, here: { stop: null } })
    const undone = await post(`/shipping/shipments/${id}/undo-delivered`, { override: { reason, codes: ['DELIVERY_UNDO'] } })
    expect(undone.status, undone.text).toBe(200)
    // Its own "shipped again" is no new leaving.
    await happened(id, 'DELIVERED', 'SHIPPED')
    expect((await row(id)).status).toBe('SHIPPED')
    expect((await back(id)).status).toBe(200)
    expect((await leave(id)).status).toBe(200)
    await happened(id, 'PACKED', 'SHIPPED')
    expect((await row(id)).status).toBe('DELIVERED')

    // Who took them is of this pick-up: it goes with it, the next one is asked again.
    await w.force(`UPDATE "Shipment" SET "collectedByName" = 'Seed Driver', "vehiclePlate" = 'AB 123' WHERE id = $1`, [id])

    // One press brings both back, or nothing: a stop of the leaving leaves the delivery as it was.
    const both = (codes: string[]) => post(`/shipping/shipments/${id}/undo-delivered`, { here: true, override: { reason, codes } })
    const half = await both(['DELIVERY_UNDO'])
    expect([half.status, half.body.error.issues[0].path]).toEqual([409, 'override/SHIP_UNDO'])
    expect((await row(id)).status).toBe('DELIVERED')
    const whole = await both(['DELIVERY_UNDO', 'SHIP_UNDO'])
    expect([whole.status, whole.body.shipment?.status], whole.text).toEqual([200, 'PACKED'])
    expect((await w.admin<Json>(`SELECT "collectedByName" AS name, "vehiclePlate" AS plate, "collectionSignatureFileId" AS file FROM "Shipment" WHERE id = $1`, [id]))[0]).toEqual({ name: null, plate: null, file: null })
    // A box a courier brought is not here with one press.
    const brought = await left(0, '52')
    const refused = await post(`/shipping/shipments/${brought}/undo-delivered`, { here: true, override: { reason, codes: ['DELIVERY_UNDO', 'SHIP_UNDO'] } })
    expect(refused.status).toBe(409)
    expect((await row(brought)).status).toBe('SHIPPED')
  })
})

describe('goods that travel with their invoice', () => {
  const finance = () => callerFor(w.h.database, { audience: 'office', tenantId: w.tenantId, actorId: newId(), requestId: newId(), grants: [{ permissions: ['invoices.view', 'invoices.manage', 'money.price'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })
  async function packedWithInvoice(size: string): Promise<{ id: string; invoiceId: string }> {
    const cell = await w.release(w.lines.alpha2.RED, size, 1)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] })
    expect(made.status, made.text).toBe(201)
    const id = made.body.shipment.id as string
    await w.force(`UPDATE "Shipment" SET "ddtRequired" = false WHERE id = $1`, [id])
    const packed = await post(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' } })
    expect(packed.status, packed.text).toBe(200)
    expect(packed.body.note.state).toBe('NOT_NEEDED')
    const { invoice } = await createFromShipment(finance(), { shipmentId: id })
    return { id, invoiceId: invoice.id }
  }

  it.each([[0, '50'], [3, '52']])('are not taken back while the invoice stands, %i days after they left', async (days, size) => {
    const { id, invoiceId } = await packedWithInvoice(size)
    await w.force(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now() WHERE id = $1`, [invoiceId, `SEED/${days}`])
    // Not even the packing is undone with the shipment: the invoice would name goods nobody sends.
    const whole = await post(`/shipping/packing/${id}/take-back`, { withShipment: true })
    expect([whole.status, whole.body.error?.issues?.[0]?.path], whole.text).toEqual([409, 'refusal/INVOICED'])
    expect((await post(`/shipping/shipments/${id}/ship`, {})).status).toBe(200)
    // Said before the press: in the list and on the shipment.
    expect(((await get(`/shipping/shipments?limit=100`)).body.shipments as Json[]).find((entry) => entry.id === id)!.invoiceTravels).toBe(true)
    expect((await get(`/shipping/shipments/${id}`)).body.shipment.invoiceTravels).toBe(true)
    if (days > 0) await w.force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" - $2::int * interval '1 day', "packedAt" = "packedAt" - $2::int * interval '1 day' WHERE id = $1`, [id, days])
    expect(await door(id)).toMatchObject({ held: expect.stringMatching(/invoice/), stop: 'TRAVELS_WITH_INVOICE' })
    const stopped = await back(id)
    expect(stopped.status).toBe(409)
    expect(stopped.body.error.message).toMatch(/credit/i)
    expect((await row(id)).status).toBe('SHIPPED')
  })

  it('two boxes of one order line: the invoice stops the box it was made for, not the one that left before it', async () => {
    const plain = async () => {
      const cell = await w.release(w.lines.alpha2.BLK, '54', 1)
      const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] })
      expect(made.status, made.text).toBe(201)
      const id = made.body.shipment.id as string
      await w.force(`UPDATE "Shipment" SET "ddtRequired" = false WHERE id = $1`, [id])
      expect((await post(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' }, leaves: true })).status).toBe(200)
      return id
    }
    const monday = await plain()
    await w.force(`UPDATE "Shipment" SET "shippedAt" = "shippedAt" - interval '1 day', "packedAt" = "packedAt" - interval '1 day' WHERE id = $1`, [monday])
    const tuesday = await plain()
    const { invoice } = await createFromShipment(finance(), { shipmentId: tuesday })
    await w.force(`UPDATE "Invoice" SET status = 'ISSUED', number = 'SEED/T', "issuedAt" = now() WHERE id = $1`, [invoice.id])
    expect(await door(tuesday)).toMatchObject({ stop: 'TRAVELS_WITH_INVOICE' })
    expect((await back(tuesday)).status).toBe(409)
    expect((await row(tuesday)).status).toBe('SHIPPED')
    expect(await door(monday)).toMatchObject({ held: null })
    // More pieces typed on it than its box carried: the rest is of another box of this line and size, so that one stays gone too.
    await w.force(`UPDATE "InvoiceLine" SET quantity = 2 WHERE "invoiceId" = $1 AND kind = 'GOODS'`, [invoice.id])
    expect(await door(monday)).toMatchObject({ stop: 'TRAVELS_WITH_INVOICE' })
    await w.force(`UPDATE "InvoiceLine" SET quantity = 1 WHERE "invoiceId" = $1 AND kind = 'GOODS'`, [invoice.id])
    expect(await door(monday)).toMatchObject({ held: null })
    // An invoice nobody made from a shipment may stand for either: both stay gone.
    await w.force(`UPDATE "AuditLog" SET action = 'invoices.create' WHERE "recordType" = 'Invoice' AND "recordId" = $1 AND action = 'invoices.fromShipment'`, [invoice.id])
    expect(await door(monday)).toMatchObject({ stop: 'TRAVELS_WITH_INVOICE' })
    expect((await back(monday)).status).toBe(409)
  })
})

describe('what stops it, on any day', () => {
  it('says the export number that customs have already, before the press; it still comes back', async () => {
    const id = await left(0, '52')
    expect(await door(id)).not.toHaveProperty('filed')
    await w.force(`INSERT INTO "CustomsDeclaration" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", status, mrn, "updatedAt") SELECT $1, s."tenantId", s."companyId", s."siteId", s."partyId", s.id, 'FILED', '26IT00000000000001', now() FROM "Shipment" s WHERE s.id = $2`, [newId(), id])
    expect(await door(id)).toMatchObject({ held: null, filed: '26IT00000000000001' })
    const undone = await back(id)
    expect(undone.status, undone.text).toBe(200)
  })

  it('a sheet a person closed with the driver; a scan of the carrier; the right', async () => {
    const id = await left(1, '50')
    expect((await w.office('planner', 'POST', `/shipping/shipments/${id}/undo-shipped`, { override: { reason, codes: ['SHIP_UNDO'] } })).status).toBe(403)
    await runCloseDays({ database: w.h.database, log: silent, files })
    const { manifestId } = await row(id)
    const [person] = await w.admin<Json>(`SELECT id FROM "User" WHERE "tenantId" = $1 LIMIT 1`, [w.tenantId])
    await w.force(`UPDATE "DispatchManifest" SET "closedById" = $1 WHERE id = $2`, [person!.id, manifestId])
    const signed = await back(id)
    expect(signed.status).toBe(409)
    expect(signed.body.error.message).toMatch(/sheet the driver signed/)
    // The database holds it too, whoever asks.
    await expect(w.admin(`WITH pass AS (SELECT "factory_override_allow"(ARRAY['SHIP_UNDO']::text[], 'made-up database case') AS ok) UPDATE "Shipment" SET status = 'PACKED', "shippedAt" = NULL, "manifestId" = NULL, version = version + 1 FROM pass WHERE id = $1`, [id])).rejects.toThrow(/sheet .* is closed/)
    await w.force(`UPDATE "DispatchManifest" SET "closedById" = NULL WHERE id = $1`, [manifestId])

    await w.force(`INSERT INTO "TrackingEvent" (id, "tenantId", "siteId", "partyId", "shipmentId", "parcelId", status, "occurredAt", "recordedAt", source) SELECT $1, s."tenantId", s."siteId", s."partyId", s.id, p.id, 'IN_TRANSIT', now(), now(), 'WEBHOOK' FROM "Shipment" s JOIN "Parcel" p ON p."shipmentId" = s.id WHERE s.id = $2`, [newId(), id])
    expect((await back(id)).body.error.message).toMatch(/The carrier has parcel 1/)
    expect((await door(id)).held).toMatch(/The carrier has parcel 1/)
    expect((await row(id)).status).toBe('SHIPPED')
  })
})
