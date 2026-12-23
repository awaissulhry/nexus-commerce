import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import type { Json } from '../packages/testing/world'
import { warehouseWorld, type WarehouseWorld } from '../warehouse-parts/testing/world'

/**
 * Goods that go on from our own warehouse get a new box label with the customer's address, in the press that sends them on: from the warehouse's
 * label printer, else as one PDF. The box that has none stands in the list until it is printed; a press that prints none is asked. With the real
 * routes on a real database (PostgreSQL 17, the runtime login, every guard). Made-up data.
 */

let w: WarehouseWorld
const PRINTER = newId()
beforeAll(async () => {
  w = await warehouseWorld('new-labels')
}, 600_000)
beforeEach(() => freshGuard(w.h))
afterAll(async () => {
  await w?.close()
}, 60_000)

const post = (url: string, body: Json = {}) => w.office('warehouse', 'POST', url, body)
const labels = (id: string, body: Json = {}) => post(`/shipping/packing/${id}/cartons/marks/pdf`, body)
const sendOn = (id: string, body: Json = {}) => post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null, ...body })
const legOf = async (id: string, orderId: string = w.orders.alpha2): Promise<Json> => (await w.office('warehouse', 'GET', `/shipping/warehouse-legs?salesOrderId=${orderId}`)).body.legs.find((leg: Json) => leg.shipmentId === id)
const missing = async (id: string): Promise<number[]> => (await w.office('warehouse', 'GET', '/shipping/shipments?status=SHIPPED&limit=100')).body.shipments.find((row: Json) => row.id === id).newLabelsMissing
const refusals = (answer: { status: number; body: Json; text: string }): string[] => (answer.status === 409 ? answer.body.error.issues.map((issue: Json) => issue.path) : [answer.text])
const numberOf = async (id: string): Promise<string> => (await w.admin<{ number: string }>(`SELECT number FROM "Shipment" WHERE id = $1`, [id]))[0]!.number
const printed = (id: string) => w.admin<{ id: string; zpl: string; siteId: string; status: string }>(`SELECT j.id, j.zpl, j."siteId", j.status::text AS status FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = $1 AND j."labelKind" = 'CARTON' ORDER BY j."createdAt", j.id`, [id])
/** The street an order goes to: a word of its own, so that a label with another address is seen. */
const goesTo = (orderId: string, line1: string) => w.force(`UPDATE "SalesOrder" SET "shipTo" = jsonb_build_object('name', 'Made-up Shop', 'line1', $2::text, 'postalCode', '20121', 'city', 'Milano', 'country', 'IT') WHERE id = $1`, [orderId, line1])
/** A box whose label was printed at the factory, with our warehouse's address, and that lies in our warehouse now. */
async function boxWithLabel(): Promise<string> {
  const id = await w.boxInWarehouse(false, false)
  expect((await labels(id)).status).toBe(200)
  expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
  return id
}

describe('a warehouse without a label printer', () => {
  it('"Send on" says which box has no new label; the PDF makes it good; before, a press that prints none is asked', async () => {
    await goesTo(w.orders.alpha2, 'Alphaway 1')
    const id = await boxWithLabel()
    expect((await legOf(id)).newLabel).toMatchObject({ boxes: 1, missing: [{ seq: 1 }], prints: false })
    // The label on the box says our warehouse: who does not print a new one is asked, by the one question of the door.
    expect(refusals(await sendOn(id))).toEqual(['override/BOX_LABEL_AGAIN'])
    // Its window prints this box, though it left the factory with a number.
    expect((await w.office('warehouse', 'GET', `/shipping/shipments/${id}/mark-values`)).body.due).toEqual([expect.objectContaining({ number: 1 })])
    const gone = await sendOn(id, { printsLabels: true })
    expect(gone.status, gone.text).toBe(200)
    expect(gone.body.newLabels).toMatchObject({ boxes: 1, missing: [{ seq: 1 }], problem: expect.stringContaining('printer'), why: 'PRINTER' })
    // It is on its way all the same, and stands in the list until the label is on paper.
    expect(await missing(id)).toEqual([1])
    expect((await labels(id)).status).toBe(200)
    expect(await missing(id)).toEqual([])
    expect((await legOf(id)).newLabel).toMatchObject({ boxes: 1, missing: [] })
  })

  it('nothing stands in red that nobody can label any more: once it arrived, or sent on before there was such a label', async () => {
    await goesTo(w.orders.alpha2, 'Alphaway 1')
    const [gone, old] = [await boxWithLabel(), await boxWithLabel()]
    for (const id of [gone, old]) expect((await sendOn(id, { printsLabels: true })).status).toBe(200)
    // Sent on before this rule: no address was kept. There is nothing to measure a paper against.
    await w.force(`UPDATE "ShipmentWarehouseLeg" SET "sentTo" = NULL WHERE "shipmentId" = $1`, [old])
    expect([await missing(gone), await missing(old)]).toEqual([[1], []])
    expect([(await legOf(gone)).newLabel.missing.length, (await legOf(old)).newLabel]).toEqual([1, null])
    await w.force(`UPDATE "Shipment" SET status = 'DELIVERED', "deliveredAt" = now() WHERE id = $1`, [gone])
    expect((await legOf(gone)).newLabel).toBeNull()
  })

  it('on the road the address is the one it was sent on to, whatever the order says since', async () => {
    await goesTo(w.orders.alpha2, 'Alphaway 1')
    const id = await boxWithLabel()
    expect((await sendOn(id, { printsLabels: true })).status).toBe(200)
    expect((await labels(id)).status).toBe(200)
    await goesTo(w.orders.alpha2, 'Alphaway 9')
    expect(await missing(id)).toEqual([])
    expect((await legOf(id)).newLabel).toMatchObject({ missing: [] })
  })

  it('printed before the press it is not asked about; for another address since, it is', async () => {
    const id = await boxWithLabel()
    expect((await labels(id)).status).toBe(200)
    expect((await legOf(id)).newLabel.missing).toEqual([])
    await goesTo(w.orders.alpha2, 'Alphaway 2')
    // The label on the box says the old place: that it is there passes nothing.
    expect(refusals(await sendOn(id, { override: { reason: 'The label is on the box', codes: ['BOX_LABEL_NOT_OUT'] } }))).toEqual(['override/BOX_LABEL_AGAIN'])
    expect((await labels(id)).status).toBe(200)
    expect((await sendOn(id)).status).toBe(200)
  })

  it('a delivery note made for another address stops "Send on": the paper in the van and the label say the same place', async () => {
    await goesTo(w.orders.alpha2, 'Alphaway 6')
    const id = await w.boxInWarehouse()
    const note = await post(`/shipping/shipments/${id}/ddt`)
    expect(note.status, note.text).toBe(201)
    await goesTo(w.orders.alpha2, 'Alphaway 7')
    expect(refusals(await sendOn(id, { printsLabels: true }))).toEqual(['refusal/NOTE_ELSEWHERE'])
    await goesTo(w.orders.alpha2, 'alphaway  6')
    const gone = await sendOn(id, { printsLabels: true })
    expect(gone.status, gone.text).toBe(200)
  })

  it('the customer’s own label wins: none of ours is made, none is asked about', async () => {
    const id = await boxWithLabel()
    const file = newId()
    await w.force(`INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || jsonb_build_object('id', $1::uuid, 'recordType', 'Shipment', 'recordId', $2::uuid, 'storageKey', f."storageKey" || $1::text, 'category', 'CUSTOMER_LABEL') FROM "StoredFile" f WHERE f.status = 'AVAILABLE' LIMIT 1))`, [file, id])
    await w.force(`UPDATE "ShipmentWarehouseLeg" SET "customerLabelFileId" = $2, "customerLabelAt" = now(), "customerLabelById" = "arrivedById" WHERE "shipmentId" = $1`, [id, file])
    expect((await legOf(id)).newLabel).toBeNull()
    const gone = await sendOn(id)
    expect(gone.status, gone.text).toBe(200)
    expect(await missing(id)).toEqual([])
  })
})

describe('a warehouse with a label printer', () => {
  beforeAll(async () => {
    await w.admin(`INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES ($1, $2, $3, $4, 'LBL-WH', 'Demo label printer', 'LABEL_ZPL', 'FAKE', 'test-wh:9100', 203, 100, 150)`, [PRINTER, w.tenantId, w.companyId, w.warehouseId])
    await w.force(`INSERT INTO "ShippingSettings" SELECT * FROM jsonb_populate_record(NULL::"ShippingSettings", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'labelPrinterId', $2::uuid) FROM "ShippingSettings" s WHERE s.id = $3))`, [w.warehouseId, PRINTER, w.siteId])
  })

  it('two boxes to two customers: each gets its own address, there, in the same press; and its code opens for its own customer only', async () => {
    await goesTo(w.orders.alpha2, 'Alphaway 3')
    await goesTo(w.orders.beta1, 'Betastreet 7')
    const mine = await boxWithLabel()
    const cell = await w.release(w.lines.beta1.BLK, '54', 1)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.beta1, lines: [{ workOrderSizeId: cell, quantity: 1 }], destination: { kind: 'OUR_WAREHOUSE', siteId: w.warehouseId } })
    expect(made.status, made.text).toBe(201)
    const theirs = made.body.shipment.id as string
    expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${theirs}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
    expect((await post(`/shipping/packing/${theirs}/finish`, { boxes: [{ grossWeightKg: '3' }], transport: { kind: 'OUR_DRIVER' }, leaves: true })).status).toBe(200)
    expect((await post(`/shipping/shipments/${theirs}/arrived`)).status).toBe(200)
    expect((await legOf(mine)).newLabel).toMatchObject({ prints: true, missing: [{ seq: 1 }] })
    for (const [id, own, other] of [[mine, 'Alphaway 3', 'Betastreet 7'], [theirs, 'Betastreet 7', 'Alphaway 3']] as const) {
      const gone = await sendOn(id, { printsLabels: true })
      expect(gone.status, gone.text).toBe(200)
      const [box] = await w.admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1`, [id])
      expect(gone.body.newLabels).toEqual({ boxes: 1, missing: [], sent: [box!.id], problem: null, why: null })
      const [job] = (await printed(id)).slice(-1)
      expect(job!.siteId).toBe(w.warehouseId)
      expect(job!.zpl).toContain(own)
      expect(job!.zpl).not.toContain(other)
      expect(await missing(id)).toEqual([])
    }
    const code = async (id: string) => encodeURIComponent(`${await numberOf(id)}-1`)
    const opens = async (who: 'buyer' | 'other', id: string) => (await w.people[who].get(`/portal/boxes/by-code?code=${await code(id)}`)).status
    expect([await opens('buyer', mine), await opens('other', mine), await opens('buyer', theirs), await opens('other', theirs)]).toEqual([200, 404, 404, 200])
  })

  it('printed late, it says where the box went, not where the order goes since', async () => {
    await goesTo(w.orders.alpha2, 'Alphaway 4')
    const id = await boxWithLabel()
    expect((await sendOn(id, { printsLabels: true })).status).toBe(200)
    await w.force(`UPDATE "PrintJob" SET status = 'FAILED' WHERE id = $1`, [(await printed(id)).at(-1)!.id])
    await goesTo(w.orders.alpha2, 'Alphaway 5')
    expect(await missing(id)).toEqual([1])
    expect((await post(`/shipping/packing/${id}/cartons/marks/print`)).status).toBe(201)
    const zpl = (await printed(id)).at(-1)!.zpl
    expect([zpl.includes('Alphaway 4'), zpl.includes('Alphaway 5')]).toEqual([true, false])
    // Sent once more is no label on the box: it is when the printer says so.
    expect(await missing(id)).toEqual([1])
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED' WHERE id = $1`, [(await printed(id)).at(-1)!.id])
    expect(await missing(id)).toEqual([])
    // The shipment's page says where it goes now: where it was sent, not our warehouse and not the order's newer address.
    expect(await legOf(id)).toMatchObject({ state: 'SENT_ON', goesTo: { name: 'Made-up Shop', line1: 'Alphaway 4', city: 'Milano', country: 'IT' } })
    await expect(w.admin(`UPDATE "ShipmentWarehouseLeg" SET "sentTo" = '{"line1":"Elsewhere"}', version = version + 1 WHERE "shipmentId" = $1`, [id])).rejects.toThrow(/never changes/)
  })

  it('the new label lost in a dead printer: the one on the box says our warehouse, so "it is on the box" does not let it go', async () => {
    const id = await boxWithLabel()
    const before = (await printed(id)).length
    expect((await post(`/shipping/packing/${id}/cartons/marks/print`)).status).toBe(201)
    const says = (reason: string, code: string) => sendOn(id, { override: { reason, codes: [code] } })
    expect(refusals(await sendOn(id))).toEqual(['override/BOX_LABEL_OLD_ON'])
    expect(refusals(await says('The label is on the box', 'BOX_LABEL_NOT_OUT'))).toEqual(['override/BOX_LABEL_OLD_ON'])
    // Also the press that prints new labels by itself: this one was sent already, so it prints none for it.
    expect(refusals(await sendOn(id, { printsLabels: true }))).toEqual(['override/BOX_LABEL_OLD_ON'])
    const gone = await sendOn(id, { printsLabels: true, override: { reason: 'The new label is on the box', codes: ['BOX_LABEL_NEW_ON'] } })
    expect(gone.status, gone.text).toBe(200)
    // Somebody just said that it is on: no second one is printed, and nothing stands in red, however long the printer is silent.
    expect(gone.body.newLabels).toMatchObject({ missing: [], sent: [] })
    expect((await printed(id)).length).toBe(before + 1)
    await w.force(`UPDATE "PrintJob" SET "createdAt" = "createdAt" - interval '30 seconds' WHERE id = $1`, [(await printed(id)).at(-1)!.id])
    expect(await missing(id)).toEqual([])
  })

  it('a label the printer never made stands in the list again', async () => {
    const id = await boxWithLabel()
    expect((await sendOn(id, { printsLabels: true })).body.newLabels).toMatchObject({ missing: [] })
    await w.force(`UPDATE "PrintJob" SET status = 'FAILED' WHERE id = $1`, [(await printed(id)).at(-1)!.id])
    expect(await missing(id)).toEqual([1])
    // Without a name it prints what is due, at the warehouse.
    const again = await post(`/shipping/packing/${id}/cartons/marks/print`)
    expect(again.status, again.text).toBe(201)
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED' WHERE id = $1`, [(await printed(id)).at(-1)!.id])
    expect(await missing(id)).toEqual([])
  })

  it('a printer that takes the job and stays silent: twenty seconds later the box stands in the list, until its PDF is made', async () => {
    const id = await boxWithLabel()
    expect((await sendOn(id, { printsLabels: true })).body.newLabels).toMatchObject({ missing: [] })
    const job = (await printed(id)).at(-1)!.id
    await w.force(`UPDATE "PrintJob" SET status = 'SENT', "sentAt" = now() WHERE id = $1`, [job])
    expect(await missing(id)).toEqual([])
    await w.force(`UPDATE "PrintJob" SET "createdAt" = "createdAt" - interval '21 seconds' WHERE id = $1`, [job])
    await w.force(`UPDATE "AuditLog" SET at = at - interval '21 seconds' WHERE "recordId" = $1 AND action = 'shipping.printMarks'`, [id])
    expect(await missing(id)).toEqual([1])
    expect((await labels(id)).status).toBe(200)
    expect(await missing(id)).toEqual([])
  })
})

describe('pieces that leave on their own', () => {
  it('have a label with their own address in their papers; until it is printed the page says so', async () => {
    const id = await w.boxInWarehouse(true, false)
    const at = `/shipping/shipments/${id}/warehouse-parts`
    const { goods } = (await w.office('warehouse', 'GET', at)).body
    const sent = await post(at, { pieces: [{ shipmentLineId: goods[0].shipmentLineId, quantity: 1 }], packageId: null, to: { name: 'Made-up Rider', line1: 'Riderlane 5', postalCode: '20121', city: 'Milano', country: 'IT' }, transportBy: 'CARRIER', carrierName: 'Seed Courier', packages: 1, grossWeightKg: '1.2' })
    expect(sent.status, sent.text).toBe(201)
    const part = async () => (await w.office('warehouse', 'GET', at)).body.parts[0] as Json
    expect(await part()).toMatchObject({ labelMissing: true, note: null })
    // No note travels with these goods: the label alone is their paper.
    const papers = await post(`/shipping/warehouse-parts/${sent.body.partId}/papers`)
    expect(papers.status, papers.text.slice(0, 300)).toBe(200)
    expect(papers.text.slice(0, 5)).toBe('%PDF-')
    expect(await part()).toMatchObject({ labelMissing: false })
  })
})
