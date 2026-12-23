import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { packingWorld, type Json, type Order, type World } from './testing/world'

/**
 * Packing in a factory that was just made: no station anywhere, no box type, no label printer, pieces without a label of their own. A
 * tablet and a phone without a station pack all the same. Run with
 * `node scripts/factory/run-pg-tests.mjs shipping/packing-phone/new-company`.
 */

let w: World
const SLOW = 900_000
let first: Order
let second: Order
let third: Order
const boxes: Json[] = []

beforeAll(async () => {
  w = await packingWorld('packing-new-company')
  // The orders are sewn as in any factory; then everything a new factory does not have goes.
  first = await w.order(2)
  second = await w.order(3, { bundleSize: 2 })
  third = await w.order(1)
  for (const [order, pieces] of [[first, 2], [second, 3], [third, 1]] as const) boxes.push(await w.shipment(order, pieces))
  await w.force('UPDATE "Device" SET "stationId" = NULL')
  await w.force(`UPDATE "Station" SET status = 'ARCHIVED'`)
  await w.force('UPDATE "ShippingSettings" SET "labelPrinterId" = NULL, "documentPrinterId" = NULL')
  await w.force('UPDATE "PackagingDefault" SET active = false')
  await w.force('UPDATE "PackagingType" SET active = false')
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

const scan = (session: 'pia' | 'table', shipmentId: string, body: Json) => w.ok(session, 'POST', `/shipping/packing/${shipmentId}/scan`, body)
const boxOf = (session: 'pia' | 'table', shipmentId: string) => w.ok(session, 'GET', `/floor/packing/${shipmentId}`)
const sizes = () => w.ok('warehouse', 'GET', `/shipping/packaging/typed-sizes?companyId=${w.ids.companyA}`)
const close = (session: 'pia' | 'table', shipmentId: string, boxId: string, body: Json) => w.call(session, 'POST', `/floor/packing/${shipmentId}/boxes/${boxId}/close`, body)

describe('a factory that was just made', () => {
  it('a tablet and a phone without a station read the boxes to pack', async () => {
    for (const session of ['table', 'pia'] as const) {
      const home = await w.ok(session, 'GET', '/floor/packing')
      expect(home.toPack.map((row: Json) => row.shipmentId)).toEqual(expect.arrayContaining(boxes.map((box) => box.id)))
    }
  })

  it('the home of a phone shows them where the factory has no packing department to stand at; with one, it is asked where it stands', { timeout: SLOW }, async () => {
    // It stands nowhere: its first page says how many boxes wait and shows the first three.
    const nowhere = await w.ok('pia', 'GET', '/floor/packing?at=home')
    const all = await w.ok('pia', 'GET', '/floor/packing')
    expect(nowhere).toMatchObject({ here: false, waiting: all.toPack.length, packed: [], more: all.toPack.length > 3 })
    expect(nowhere.toPack.map((row: Json) => row.shipmentId)).toEqual(all.toPack.slice(0, 3).map((row: Json) => row.shipmentId))
    // It stands at sewing: nothing of the packing there.
    await w.force(`UPDATE "Device" SET "stationId" = (SELECT s.id FROM "Station" s JOIN "WorkCentre" c ON c.id = s."workCentreId" WHERE c.kind = 'SEWING' AND s."siteId" = "Device"."siteId" LIMIT 1) WHERE name = 'Phone of Pia'`)
    expect(await w.ok('pia', 'GET', '/floor/packing?at=home')).toMatchObject({ here: false, waiting: 0, toPack: [], packed: [] })
    await w.force(`UPDATE "Device" SET "stationId" = NULL WHERE name = 'Phone of Pia'`)
    const kinds = await w.admin<{ id: string; workCentreKind: string }>(`SELECT id::text AS id, "workCentreKind"::text AS "workCentreKind" FROM "Department" WHERE "workCentreKind" = 'PACKING'`)
    expect(kinds.length).toBeGreaterThan(0)
    await w.force(`UPDATE "Department" SET "workCentreKind" = 'FINISHING' WHERE "workCentreKind" = 'PACKING'`)
    const home = await w.ok('pia', 'GET', '/floor/packing?at=home')
    expect(home.here).toBe(true)
    expect(home.toPack.length).toBeGreaterThanOrEqual(3)
    for (const { id } of kinds) await w.force(`UPDATE "Department" SET "workCentreKind" = 'PACKING' WHERE id = $1`, [id])
  })

  it('the card of the basket puts its pieces in with one scan; the box closes with the weight and the size typed once', { timeout: SLOW }, async () => {
    const box = boxes[0]!
    let boxId = ''
    for (const basket of first.baskets) {
      const answer = await scan('table', box.id, { code: basket.code })
      expect(answer.scan).toMatchObject({ kind: 'BASKET', quantity: 1, cellId: first.cellId })
      boxId = answer.scan.parcelId
    }
    const before = await boxOf('table', box.id)
    expect(before.bench.packagingTypes).toEqual([])
    expect(before.box.typedSizes).toEqual([])
    expect(before.box.contents[0]).toMatchObject({ size: '50', quantity: 2, packed: 2 })
    const answer = await close('table', box.id, boxId, { grossWeightKg: '5.4', size: { lengthCm: '30', widthCm: '40', heightCm: '20' } })
    expect(answer.status, answer.text).toBe(200)
    // No printer: the box is closed and packed all the same, and the page says why no label came.
    expect(answer.body).toMatchObject({ closed: { box: 1, pieces: 2, overweight: false }, label: { printed: false, problem: 'validation_failed' }, baskets: { finished: 2, open: [] }, packed: true, problem: null })
    expect(answer.body.bench.cartons[0]).toMatchObject({ closed: true, packagingType: null, lengthCm: '30.00', widthCm: '40.00', heightCm: '20.00', grossWeightKg: '5.4000' })
    // The label as a PDF for any printer.
    const pdf = await w.call('table', 'POST', `/shipping/packing/${box.id}/cartons/marks/pdf`, { parcelIds: [boxId] })
    expect([200, 201]).toContain(pdf.status)
  })

  it('the next box offers that size with one tap; a wrong size is refused in words', { timeout: SLOW }, async () => {
    const box = boxes[1]!
    // One card holds two pieces: one scan puts both in. The last piece goes in from the list, by its batch and its size: nothing is typed.
    const [two] = second.baskets
    const put = await scan('pia', box.id, { code: two!.code })
    expect(put.scan).toMatchObject({ kind: 'BASKET', quantity: 2 })
    const page = await boxOf('pia', box.id)
    expect(page.box.typedSizes).toEqual([{ lengthCm: '40', widthCm: '30', heightCm: '20' }])
    // The last card is still here, so nothing is without one; once its basket has no card any more, the piece is offered from the list.
    expect(page.box.noCard).toEqual([])
    await w.force(`UPDATE "Bundle" SET status = 'VOID' WHERE id = $1`, [second.baskets[1]!.id])
    const [loose] = (await boxOf('pia', box.id)).box.noCard as Json[]
    expect(loose).toMatchObject({ cellId: second.cellId, quantity: 1 })
    const one = await scan('pia', box.id, { code: loose!.code, cellId: loose!.cellId })
    expect(one.scan).toMatchObject({ kind: 'BATCH', quantity: 1, cellId: second.cellId })
    const boxId = put.scan.parcelId as string
    for (const size of [{ lengthCm: '0', widthCm: '30', heightCm: '20' }, { lengthCm: '4000', widthCm: '30', heightCm: '20' }]) {
      const wrong = await close('pia', box.id, boxId, { grossWeightKg: '6', size })
      expect([wrong.status, wrong.body.error.issues[0].path]).toEqual([400, 'body/size/lengthCm'])
    }
    const answer = await close('pia', box.id, boxId, { grossWeightKg: '6', size: page.box.typedSizes[0] })
    expect(answer.status, answer.text).toBe(200)
    expect(answer.body.packed).toBe(true)
  })

  it('the office is offered to keep the size as a box type, once; then the phone offers the type', async () => {
    expect((await sizes()).sizes).toEqual([expect.objectContaining({ lengthCm: '40', widthCm: '30', heightCm: '20', boxes: 2 })])
    const { type } = await w.ok('warehouse', 'POST', '/shipping/packaging/types', { companyId: w.ids.companyA, kind: 'CARTON', name: 'Seed box 40 × 30 × 20', innerLengthCm: '40', innerWidthCm: '30', innerHeightCm: '20' }, 201)
    expect((await sizes()).sizes).toEqual([])
    const page = await boxOf('pia', boxes[2]!.id)
    expect(page.bench.packagingTypes.map((entry: Json) => entry.id)).toEqual([type.id])
    expect(page.box.typedSizes).toEqual([])
  })

  it('a company with box types still says which one; a box that is none of them says its size', { timeout: SLOW }, async () => {
    const box = boxes[2]!
    const { scan: put } = await scan('pia', box.id, { code: third.baskets[0]!.code })
    await w.refusedFor('pia', 'POST', `/floor/packing/${box.id}/boxes/${put.parcelId}/close`, { grossWeightKg: '3' }, 'PACKAGING_NEEDED')
    const [type] = (await boxOf('pia', box.id)).bench.packagingTypes
    expect((await close('pia', box.id, put.parcelId, { grossWeightKg: '3', packagingTypeId: type.id, size: { lengthCm: '50', widthCm: '30', heightCm: '20' } })).status).toBe(400)
    const answer = await close('pia', box.id, put.parcelId, { grossWeightKg: '3', size: { lengthCm: '50', widthCm: '30', heightCm: '20' } })
    expect(answer.status, answer.text).toBe(200)
    expect(answer.body.bench.cartons[0]).toMatchObject({ packagingType: null, lengthCm: '50.00' })
    // Opened again and put into a box of the list: the size typed for the other one goes.
    await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${put.parcelId}/open-again`, {})
    const again = await close('pia', box.id, put.parcelId, { grossWeightKg: '3', packagingTypeId: type.id })
    expect(again.body.bench.cartons[0]).toMatchObject({ packagingType: { id: type.id }, lengthCm: null })
  })

  it('who may not read the shipping settings reads no sizes', async () => {
    expect((await w.call('docs', 'GET', `/shipping/packaging/typed-sizes?companyId=${w.ids.companyA}`)).status).toBe(403)
    expect((await w.call('pia', 'GET', `/shipping/packaging/typed-sizes?companyId=${w.ids.companyA}`)).status).toBe(403)
  })
})
