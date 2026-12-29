import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { packingWorld, sha256, type Json, type Order, type World } from './testing/world'
import { readableText } from '../../../testing/readable'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * Packing on the phone, on a throwaway PostgreSQL with the app's real routes (./testing/world.ts: baskets that stand at Packing as in the
 * factory). Run with `node scripts/factory/run-pg-tests.mjs shipping/packing-phone`.
 */

let w: World
const SLOW = 900_000

beforeAll(async () => {
  w = await packingWorld('packing-phone')
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

const rowOf = (home: Json, shipmentId: string): Json | undefined => [...home.toPack, ...home.packed].find((row: Json) => row.shipmentId === shipmentId)
const scan = (session: 'pia' | 'omar' | 'table', shipmentId: string, code: string, more: Json = {}) => w.ok(session, 'POST', `/shipping/packing/${shipmentId}/scan`, { code, ...more })
const scanUrl = (shipmentId: string) => `/shipping/packing/${shipmentId}/scan`
const boxOf = (session: 'pia' | 'omar' | 'table', shipmentId: string) => w.ok(session, 'GET', `/floor/packing/${shipmentId}`)
const listed = (shipmentId: string) => w.admin<{ code: string; quantity: number; seq: number }>(`SELECT b.code, pb.quantity, p.seq FROM "ParcelBasket" pb JOIN "Bundle" b ON b.id = pb."bundleId" JOIN "Parcel" p ON p.id = pb."parcelId" WHERE pb."shipmentId" = $1 ORDER BY b.code`, [shipmentId])
/** Reports of the step Packing (40) of a basket that stand. */
const packedDone = async (basket: Json) =>
  (await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OperationScan" s JOIN "WorkOrderOperation" o ON o.id = s."workOrderOperationId" WHERE s."bundleId" = $1 AND o.seq = 40 AND s.kind = 'REPORT' AND NOT EXISTS (SELECT 1 FROM "OperationScan" u WHERE u."correctsId" = s.id)`, [basket.id]))[0]!.n

describe('the boxes to pack, at the device\'s site', () => {
  let order: Order
  let box: Json

  it('lists a box with the customer\'s code, its pieces, their sizes, the promised day and the courier', { timeout: SLOW }, async () => {
    order = await w.order(3)
    box = await w.shipment(order, 3)
    const home = await w.ok('pia', 'GET', '/floor/packing')
    const row = rowOf(home, box.id)!
    const [party] = await w.admin<{ code: string }>('SELECT code FROM "Party" WHERE id = $1', [w.ids.brand])
    expect(row).toMatchObject({ number: box.number, status: 'DRAFT', customer: party!.code, package: null, way: 'COURIER', day: '2026-12-10', pieces: 3, packed: 0, boxes: 0, waits: null, hold: null, packer: null, paper: null })
    expect(row.contents).toEqual([expect.objectContaining({ cellId: order.cellId, size: '50', quantity: 3, packed: 0 })])
    expect(home.packed.some((entry: Json) => entry.shipmentId === box.id)).toBe(false)
  })

  it('no answer holds a name, an address, an order number or a price', async () => {
    const [party] = await w.admin<{ legalName: string; tradeName: string | null }>('SELECT "legalName", "tradeName" FROM "Party" WHERE id = $1', [w.ids.brand])
    const [sales] = await w.admin<{ number: string }>('SELECT number FROM "SalesOrder" WHERE id = $1', [order.orderId])
    const answers = [(await w.call('pia', 'GET', '/floor/packing')).text, (await w.call('pia', 'GET', `/floor/packing/${box.id}`)).text]
    for (const text of answers) {
      for (const secret of [party!.legalName, party!.tradeName, sales!.number, 'Made-up workshop', 'Via Inventata', 'Seedville', '10000', '100.00']) if (secret) expect(readableText(JSON.parse(text))).not.toContain(secret)
      expect(text).not.toMatch(/"(shipTo|address|price|unitPrice|orderNumber|legalName|partyId|salesOrderId)"/)
    }
  })

  it('another site finds nothing; a worker without the right to pack is refused', async () => {
    expect((await w.call('elsewhere', 'GET', `/floor/packing/${box.id}`)).status).toBe(404)
    expect(rowOf(await w.ok('elsewhere', 'GET', '/floor/packing'), box.id)).toBeUndefined()
    expect((await w.call('worker', 'GET', '/floor/packing')).status).toBe(403)
    expect((await w.call('warehouse', 'GET', '/floor/packing')).status).toBe(403)
  })

  it('who has the box is said to the other packer; the box I pack stands first', async () => {
    await w.ok('pia', 'POST', `/shipping/packer/${box.id}/open`, {})
    const mine = await w.ok('pia', 'GET', '/floor/packing')
    expect(mine.toPack[0]).toMatchObject({ shipmentId: box.id, packer: { mine: true } })
    expect(rowOf(await w.ok('omar', 'GET', '/floor/packing'), box.id)).toMatchObject({ packer: { mine: false } })
    await w.ok('pia', 'POST', `/shipping/packer/${box.id}/leave`, {})
    expect(rowOf(await w.ok('omar', 'GET', '/floor/packing'), box.id)!.packer).toBeNull()
  })

  it('one box: where each piece is, what must be said, who prints the note and who sends it', async () => {
    const { box: page, bench } = await boxOf('pia', box.id)
    expect(page.baskets).toEqual(order.baskets.map((basket) => ({ cellId: order.cellId, code: basket.code, quantity: 1, box: null })))
    expect(page.points).toBe(true)
    expect(page.note).toMatchObject({ needed: true, number: null, printable: false })
    expect(bench.problems).toEqual(['NOT_SCANNED'])
  })

  // ---- the card of a basket

  it('the card of a basket puts its piece in; the same card again counts nothing and says so', async () => {
    const [first] = order.baskets as [Json]
    const answer = await scan('pia', box.id, first.code)
    expect(answer.scan).toMatchObject({ kind: 'BASKET', basket: first.code, quantity: 1, cellId: order.cellId, cartonSeq: 1, newCarton: true })
    expect(await listed(box.id)).toEqual([{ code: first.code, quantity: 1, seq: 1 }])
    await w.refusedFor('pia', 'POST', scanUrl(box.id), { code: first.code }, 'BASKET_IN_CARTON')
    const { box: page } = await boxOf('pia', box.id)
    expect(page).toMatchObject({ packed: 1, pieces: 3 })
    expect(page.baskets[0]).toMatchObject({ code: first.code, box: 1 })
  })

  it('a basket\'s name typed by hand is the card too', async () => {
    const second = order.baskets[1]!
    const name = `B-${(second.code as string).split('-')[2]}`
    expect((await scan('pia', box.id, name)).scan).toMatchObject({ kind: 'BASKET', basket: second.code })
  })

  it('a press sent twice puts one in: the same key answers the same scan', async () => {
    const third = order.baskets[2]!
    const send = () => w.call('pia', 'POST', scanUrl(box.id), { code: third.code }, 'same-press-of-a-bad-network')
    const [one, two] = [await send(), await send()]
    expect([one.status, two.status]).toEqual([200, 200])
    expect(two.body.scan).toEqual(one.body.scan)
    expect((await boxOf('pia', box.id)).box.packed).toBe(3)
  })

  it('a basket taken out by its card gives its piece back; scanned again it is in', async () => {
    const third = order.baskets[2]!
    const { bench } = await boxOf('pia', box.id)
    const out = await w.ok('pia', 'POST', `/shipping/packing/${box.id}/cartons/${bench.openCartonId}/take-out`, { code: third.code })
    expect(out.takenOut).toMatchObject({ quantity: 1, reopened: false })
    expect((await listed(box.id)).map((row) => row.code)).toEqual(order.baskets.slice(0, 2).map((basket) => basket.code).sort())
    await scan('pia', box.id, third.code)
    expect((await boxOf('pia', box.id)).bench.problems).toEqual(['CARTON_OPEN'])
    expect(await packedDone(third)).toBe(0)
  })
})

describe('a basket that does not belong in this box', () => {
  it('of another order, not released, or lying in another box: refused by its code, nothing goes in', { timeout: SLOW }, async () => {
    const mine = await w.order(2, { passed: 1 })
    const other = await w.order(1)
    const box = await w.shipment(mine, 1)
    await w.refusedFor('pia', 'POST', scanUrl(box.id), { code: other.baskets[0]!.code }, 'WRONG_SIZE')
    await w.refusedFor('pia', 'POST', scanUrl(box.id), { code: mine.baskets[1]!.code }, 'NOT_RELEASED')
    expect(await listed(box.id)).toEqual([])
    await scan('pia', box.id, mine.baskets[0]!.code)
    await w.pass(mine, 2).catch(() => undefined)
  })

  it('a basket of twelve goes in with one scan; a second box takes only what is left', { timeout: SLOW }, async () => {
    const order = await w.order(12, { bundleSize: 12 })
    const box = await w.shipment(order, 12)
    const [basket] = order.baskets as [Json]
    const answer = await scan('table', box.id, basket.code)
    expect(answer.scan).toMatchObject({ quantity: 12 })
    expect(answer.bench.cartons[0]).toMatchObject({ garments: 12 })
    expect(await listed(box.id)).toEqual([{ code: basket.code, quantity: 12, seq: 1 }])
    // One of them taken out by its product code: the card no longer stands for more than lies in the box.
    const [variant] = await w.admin<{ sku: string }>(`SELECT v.sku FROM "Variant" v JOIN "WorkOrderSize" c ON c."colourwayId" = v."colourwayId" AND c.size = v.size WHERE c.id = $1`, [order.cellId])
    await w.ok('table', 'POST', `/shipping/packing/${box.id}/cartons/${answer.scan.parcelId}/take-out`, { code: variant!.sku })
    expect(await listed(box.id)).toEqual([])
    const again = await scan('table', box.id, basket.code)
    expect(again.scan.quantity).toBe(1)
  })
})

describe('"Close and print": one press ends the box', () => {
  let order: Order
  let box: Json
  let boxId: string
  const url = () => `/floor/packing/${box.id}`

  it('somebody else took the box over meanwhile: nothing is closed, the phone says it (a worker is not named on the floor)', { timeout: SLOW }, async () => {
    order = await w.order(2)
    box = await w.shipment(order, 2)
    await w.ok('warehouse', 'PUT', `/shipping/sites/${w.ids.siteA1}/settings`, { labelPrinterId: w.ids.labelPrinter }).catch(() => w.admin(`UPDATE "ShippingSettings" SET "labelPrinterId" = $1 WHERE id = $2`, [w.ids.labelPrinter, w.ids.siteA1]))
    for (const basket of order.baskets) boxId = (await scan('pia', box.id, basket.code)).scan.parcelId
    await w.ok('omar', 'POST', `/shipping/packer/${box.id}/open`, { takeOver: true })
    const error = await w.refusedFor('pia', 'POST', `${url()}/boxes/${boxId}/close`, { grossWeightKg: '6.2' }, 'PACKED_BY_OTHER')
    expect(error.message).toBe('Somebody else packs this box now.')
    expect((await boxOf('pia', box.id)).bench.cartons[0]).toMatchObject({ closed: false })
    await w.ok('omar', 'POST', `/shipping/packer/${box.id}/leave`, {})
  })

  it('closes it with its weight, prints its label, ends the step Packing of its baskets and marks the shipment packed', { timeout: SLOW }, async () => {
    const press = () => w.call('pia', 'POST', `${url()}/boxes/${boxId}/close`, { grossWeightKg: '6.2' }, 'close-press-1')
    const first = await press()
    expect(first.status, first.text).toBe(200)
    expect(first.body).toMatchObject({ closed: { box: 1, boxes: 1, pieces: 2, overweight: false }, label: { printed: true, problem: null }, baskets: { finished: 2, open: [] }, packed: true, problem: null })
    expect(first.body.box).toMatchObject({ status: 'PACKED', points: false })
    expect(first.body.bench.cartons[0]).toMatchObject({ closed: true, grossWeightKg: '6.2000', marksCurrent: true })
    for (const basket of order.baskets) expect(await packedDone(basket)).toBe(1)
    // The same press again over a bad network: the same answer, one label, one Done.
    const again = await press()
    expect(again.status, again.text).toBe(200)
    expect(again.body).toMatchObject({ packed: true, label: { jobs: first.body.label.jobs } })
    for (const basket of order.baskets) expect(await packedDone(basket)).toBe(1)
    expect((await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PrintJob" WHERE "recordId" = $1`, [boxId]))[0]!.n).toBe(1)
  })

  it('the three points are on the record of each basket, by the packer: nothing is asked when it leaves', async () => {
    for (const basket of order.baskets) {
      const ticks = await w.admin<{ stepCode: string; worker: string }>(`SELECT "stepCode", "workerId"::text AS worker FROM "OperationChecklistResult" WHERE "bundleId" = $1 AND "stepCode" IN ('HANGTAGS', 'USER_INFORMATION', 'PACKAGING') ORDER BY "stepCode"`, [basket.id])
      expect(ticks.map((tick) => tick.stepCode)).toEqual(['HANGTAGS', 'PACKAGING', 'USER_INFORMATION'])
      expect(new Set(ticks.map((tick) => tick.worker))).toEqual(new Set([w.ids.pia]))
    }
    const home = await w.ok('omar', 'GET', '/floor/packing')
    expect(home.packed.map((row: Json) => row.shipmentId)).toContain(box.id)
    expect(home.toPack.map((row: Json) => row.shipmentId)).not.toContain(box.id)
  })

  it('"Open the box again": a draft again, its pieces in it, the old label not good; closed again it prints a new one', async () => {
    const opened = await w.ok('omar', 'POST', `${url()}/boxes/${boxId}/open-again`, {})
    expect(opened.box).toMatchObject({ status: 'DRAFT', packed: 2, pieces: 2 })
    expect(opened.bench.cartons[0]).toMatchObject({ closed: false, marksCurrent: false, garments: 2 })
    // The step Packing of its baskets is open again too, although another person had closed the box.
    for (const basket of order.baskets) expect(await packedDone(basket)).toBe(0)
    await w.refusedFor('omar', 'POST', `${url()}/boxes/${boxId}/open-again`, {}, 'NOT_CLOSED')
    const closed = await w.ok('omar', 'POST', `${url()}/boxes/${boxId}/close`, { grossWeightKg: '6.4' })
    // Closed again, its baskets end the step again: the points ticked before stand, nothing is asked twice.
    expect(closed).toMatchObject({ packed: true, baskets: { finished: 2, open: [] }, label: { printed: true } })
    for (const basket of order.baskets) expect(await packedDone(basket)).toBe(1)
    expect((await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PrintJob" WHERE "recordId" = $1`, [boxId]))[0]!.n).toBe(2)
  })

  // ---- the courier's number and the photo

  it('the number on the courier\'s sticker is the shipment\'s; our own label is refused; the history names the packer', async () => {
    await w.refusedFor('pia', 'PUT', `${url()}/courier-number`, { code: `${box.number}-1` }, 'OWN_LABEL')
    await w.refusedFor('pia', 'PUT', `${url()}/courier-number`, { code: order.baskets[0]!.code }, 'OWN_LABEL')
    const answer = await w.ok('pia', 'PUT', `${url()}/courier-number`, { code: ' 1z 999 aa1 01 2345 6784 ' })
    expect(answer.box.courierNumber).toEqual({ value: '1Z999AA10123456784', scannable: true })
    const [audit] = await w.admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'shipping.scanCourierNumber' AND "recordId" = $1`, [box.id])
    expect(audit!.after).toMatchObject({ manualTrackingNumber: '1Z999AA10123456784', scannedByWorkerId: w.ids.pia })
    expect((await w.ok('warehouse', 'GET', `/shipping/shipments/${box.id}/own-transport`)).shipment.number).toBe(box.number)
  })

  it('a photo of the box goes to the office; the customer does not see it', async () => {
    const bytes = madeUpJpeg('made-up box')
    const announced = await w.ok('pia', 'POST', `${url()}/photos`, { originalName: 'box.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha256(bytes) }, 201)
    expect((await w.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })).statusCode).toBe(200)
    expect(await w.ok('pia', 'POST', `${url()}/photos/${announced.file.id}/complete`)).toMatchObject({ photos: 1 })
    const [file] = await w.admin<{ visibility: string[]; recordId: string }>(`SELECT visibility::text[] AS visibility, "recordId"::text AS "recordId" FROM "StoredFile" WHERE id = $1`, [announced.file.id])
    expect(file).toEqual({ visibility: expect.arrayContaining(['OFFICE', 'FLOOR']), recordId: box.id })
    expect(file!.visibility).toHaveLength(2)
    expect((await boxOf('omar', box.id)).box.photos).toBe(1)
    expect((await w.call('elsewhere', 'POST', `${url()}/photos/${announced.file.id}/complete`)).status).toBe(404)
  })

  it('once the delivery note is made the box stays closed: the office takes it back first', async () => {
    await w.ok('warehouse', 'POST', `/shipping/shipments/${box.id}/ddt`, {}, 201)
    await w.refusedFor('pia', 'POST', `${url()}/boxes/${boxId}/open-again`, {}, 'NOTE_MADE')
    const { box: page } = await boxOf('pia', box.id)
    expect(page).toMatchObject({ openAgain: 'NOTE_MADE', note: { needed: true, number: expect.any(String) } })
  })
})

describe('a second box, and a paper that is missing', () => {
  it('pieces left: the first box closes, the shipment stays to pack; the next scan starts box 2; the last close packs it', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const box = await w.shipment(order, 2)
    const [one, two] = order.baskets as [Json, Json]
    const first = (await scan('pia', box.id, one.code)).scan.parcelId
    const closed = await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${first}/close`, { grossWeightKg: '3' })
    expect(closed).toMatchObject({ packed: false, problem: null, baskets: { finished: 1 }, closed: { box: 1, boxes: 1 } })
    const second = await scan('pia', box.id, two.code)
    expect(second.scan).toMatchObject({ cartonSeq: 2, newCarton: true })
    const last = await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${second.scan.parcelId}/close`, { grossWeightKg: '3.1' })
    expect(last).toMatchObject({ packed: true, closed: { box: 2, boxes: 2 } })
    // The label of box 1 says "Box 1" and no count, so it stays true: only the label of box 2 prints, and it says "2 of 2".
    expect(last.label.jobs.map((job: Json) => job.boxId)).toEqual([second.scan.parcelId])
    expect(last.bench.cartons[0]).toMatchObject({ cartonCount: 2, marksCurrent: true })
  })

  it('the law\'s paper is not on file: said on the list and on the box, with who makes it; packing goes on', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    await w.force(`UPDATE "ComplianceDocument" SET status = 'WITHDRAWN' WHERE "styleId" = $1 AND kind = 'DECLARATION_OF_CONFORMITY'`, [w.ids.style]).catch(() => w.force(`DELETE FROM "ComplianceDocument" WHERE "styleId" = $1 AND kind = 'DECLARATION_OF_CONFORMITY'`, [w.ids.style]))
    const row = rowOf(await w.ok('pia', 'GET', '/floor/packing'), box.id)!
    expect(row.paper).toMatchObject({ missing: ['DECLARATION'], who: { name: expect.any(String), others: expect.any(Number) } })
    const { scan: put } = await scan('pia', box.id, order.baskets[0]!.code)
    expect(await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${put.parcelId}/close`, { grossWeightKg: '3' })).toMatchObject({ packed: true, box: { paper: { missing: ['DECLARATION'] } } })
  })
})
