import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import type { Json } from '../packages/testing/world'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { warehouseWorld, type WarehouseWorld } from './testing/world'
import { readableText } from '../../../testing/readable'

/**
 * Single pieces of a box in our warehouse, inside a customer's package: the customer asks for one suit of a box of three, the office says
 * yes, the suit leaves with the package's address and courier and its own note, the others stay. With the real routes of both doors on a
 * real database (PostgreSQL 17, the runtime login, every guard).
 */

let w: WarehouseWorld
let box: string
beforeAll(async () => {
  w = await warehouseWorld('package-pieces')
  const opened = await w.office('answerer', 'PUT', '/shipping/package-rules', { companyId: w.companyId, portalOn: true, couriers: ['Seed Courier'], payer: 'FACTORY' })
  expect(opened.status, opened.text).toBe(200)
  box = await w.boxInWarehouse()
}, 600_000)
beforeEach(() => freshGuard(w.h))
afterAll(async () => {
  await w?.close()
}, 60_000)

const TO = { from: 'TYPED', name: 'Made-up Rider', lines: 'Demo Lane 2', postcode: '20121', city: 'Milano', country: 'IT', phone: null }
const askOf = (pieces: Json[], more: Json = {}) => ({ lines: [], boxes: [], boxPieces: pieces, to: TO, courier: { kind: 'COURIER', name: 'Seed Courier' }, whenNotReady: 'ASK', wantedOn: null, word: null, ...more })
const blk = (quantity: number, more: Json = {}) => ({ shipmentId: box, salesOrderLineId: w.lines.alpha2.BLK, size: '50', quantity, ...more })
const refusal = (answer: { body: Json }): string => answer.body.error?.issues?.[0]?.path ?? JSON.stringify(answer.body)
const post = (url: string, body: Json = {}) => w.office('warehouse', 'POST', url, body)
const window = async (): Promise<Json> => (await w.office('warehouse', 'GET', `/shipping/shipments/${box}/warehouse-parts`)).body
const theirs = async (id: string): Promise<Json> => (await w.people.buyer.get(`/portal/packages/${id}`)).body.package
const ours = async (id: string): Promise<Json> => (await w.office('answerer', 'GET', `/shipping/packages/${id}`)).body.package
const boxOf = async (query = ''): Promise<Json> => ((await w.people.buyer.get(`/portal/packages/pieces${query}`)).body.boxes as Json[]).find((row) => row.shipmentId === box)!
const free = (row: Json) => Object.fromEntries((row.shares as Json[]).map((share) => [share.sizeKey, share.free]))
const send = async (pieces: Record<'BLK' | 'RED', number>, packageId: string | null, more: Json = {}) => {
  const { goods } = await window()
  const asks = (goods as Json[]).map((good) => ({ shipmentLineId: good.shipmentLineId, quantity: good.size === '50' ? pieces.BLK : pieces.RED })).filter((ask) => ask.quantity > 0)
  return post(`/shipping/shipments/${box}/warehouse-parts`, { pieces: asks, packageId, to: { name: 'Another name', line1: 'Demo Lane 9', postalCode: '20100', city: 'Demotown', country: 'IT' }, transportBy: 'CARRIER', carrierName: 'Seed Courier', packages: 1, grossWeightKg: '1.5', ...more })
}
/** What the customer is told of the newest event of a type. */
const told = async (type: string): Promise<string[]> => {
  const before = await w.admin<{ id: string }>(`SELECT id FROM "Notification" WHERE "partyId" = $1`, [w.alpha])
  await partnerFanOut(w.system, await w.lastEvent(type), { clock: w.h.clock, unsubscribeKey: unsubscribeKeyOf(w.h.auth.secrets) })
  // Each person of the customer hears it once: here each message counts once.
  return [...new Set((await w.admin<{ key: string }>(`SELECT "messageKey" AS key FROM "Notification" WHERE "partyId" = $1 AND NOT (id = ANY ($2::uuid[]))`, [w.alpha, before.map((row) => row.id)])).map((row) => row.key))]
}

describe('one suit of a box in our warehouse, asked in a package', () => {
  let pack: string
  let part: string

  it('the customer sees what is free, and asks for one: what is asked is free no more, for nobody', async () => {
    expect(await boxOf()).toMatchObject({ whole: true, pieces: 3, inPackage: null })
    expect(free(await boxOf())).toEqual({ 50: 2, 52: 1 })
    const asked = await w.people.buyer.post('/portal/packages', askOf([blk(1)]))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    pack = asked.body.package.id
    expect(asked.body.package).toMatchObject({ pieces: 1, state: 'ASKED', lines: [{ boxId: box, boxPieces: true, quantity: 1 }] })
    expect(await boxOf()).toMatchObject({ whole: false, inPackage: null })
    expect(free(await boxOf())).toEqual({ 50: 1, 52: 1 })
    // The package that is being changed counts its own as free.
    expect(free(await boxOf(`?packageId=${pack}`))).toEqual({ 50: 2, 52: 1 })
    expect(refusal(await w.people.buyer.post('/portal/packages', askOf([blk(2)])))).toBe('refusal/NOT_ENOUGH')
    expect(refusal(await w.people.buyer.post('/portal/packages', askOf([], { boxes: [box] })))).toBe('refusal/NOT_ENOUGH')
  })

  it('another customer can not name it, no more than a box that is not there', async () => {
    const other = await w.people.other.post('/portal/packages', askOf([blk(1)]))
    const unknown = await w.people.other.post('/portal/packages', askOf([blk(1, { shipmentId: '01900000-0000-7000-8000-000000000001' })]))
    expect([other.status, unknown.status]).toEqual([400, 400])
    expect(other.body.error.issues).toEqual(unknown.body.error.issues)
    expect(((await w.people.other.get('/portal/packages/pieces')).body.boxes as Json[]).some((row) => row.shipmentId === box)).toBe(false)
  })

  it('before the yes nobody sends it with the package; after it the window has the pieces, the address and the courier', async () => {
    expect((await window()).packages).toEqual([])
    expect(refusal(await send({ BLK: 1, RED: 0 }, pack))).toBe('refusal/PACKAGE_MOVED')
    const yes = await w.office('answerer', 'POST', `/shipping/packages/${pack}/yes`, {})
    expect(yes.status, yes.text).toBe(200)
    expect(yes.body.package).toMatchObject({ stage: 'CONFIRMED', shipments: [{ shipmentId: box, place: 'OUR_WAREHOUSE', some: true, partId: null, stage: 'WAITS', pieces: 1 }] })
    const { packages, goods } = await window()
    expect(packages).toMatchObject([{ id: pack, pieces: [{ quantity: 1 }], to: { name: 'Made-up Rider', line1: 'Demo Lane 2', city: 'Milano' }, transportBy: 'CARRIER', carrierName: 'Seed Courier', ownLabel: null }])
    expect((goods as Json[]).map((good) => [good.size, good.left, good.free]).sort()).toEqual([['50', 2, 1], ['52', 1, 1]])
  })

  it('nobody else takes it: not the whole box, not two of them, not the package with other pieces', async () => {
    expect(refusal(await post(`/shipping/shipments/${box}/forward`, { carrier: null, trackingNumber: null }))).toBe('refusal/WHOLE_ASKED')
    expect(refusal(await send({ BLK: 2, RED: 0 }, null))).toBe('refusal/PIECES_ASKED')
    expect(refusal(await send({ BLK: 2, RED: 0 }, pack))).toBe('refusal/PACKAGE_MOVED')
    expect(refusal(await send({ BLK: 1, RED: 1 }, pack))).toBe('refusal/PACKAGE_MOVED')
  })

  it('it leaves with the package: its address, its note; the customer hears of the package, once', async () => {
    const sent = await send({ BLK: 1, RED: 0 }, pack)
    expect(sent.status, sent.text).toBe(201)
    part = sent.body.partId
    expect(sent.body).toMatchObject({ pieces: 1, left: 2 })
    const row = (await window()).parts[0]
    expect(row).toMatchObject({ package: { id: pack }, to: { name: 'Made-up Rider', line1: 'Demo Lane 2', city: 'Milano' }, arrivedAt: null })
    expect(await ours(pack)).toMatchObject({ stage: 'ON_THE_WAY', shipments: [{ some: true, partId: part, stage: 'ON_THE_WAY' }] })
    expect(await theirs(pack)).toMatchObject({ stage: 'ON_THE_WAY', shipments: [{ carrierName: 'Seed Courier', pieces: 1, boxes: null }] })
    expect(await told('shipment.part_sent')).toEqual(['portal.package.left'])
    // The others stay, and nobody asks for them.
    expect(free(await boxOf())).toEqual({ 50: 1, 52: 1 })
    expect(await boxOf()).toMatchObject({ whole: false, pieces: 2 })
  })

  it('a mistake: taken back, the package waits for it again, and the customer hears that it did not leave', async () => {
    const back = await post(`/shipping/warehouse-parts/${part}/take-back`, { reason: 'The wrong rider was picked' })
    expect(back.status, back.text).toBe(200)
    expect(await told('shipment.part_taken_back')).toEqual(['portal.package.not_left'])
    expect(await ours(pack)).toMatchObject({ stage: 'CONFIRMED', shipments: [{ partId: null, stage: 'WAITS' }] })
    expect((await window()).packages).toHaveLength(1)
  })

  it('sent again, it arrives: the package is over; said too early, it is on its way again; what arrived is not taken back', async () => {
    part = (await send({ BLK: 1, RED: 0 }, pack)).body.partId
    expect((await w.office('reader', 'POST', `/shipping/warehouse-parts/${part}/arrived`, { arrived: true })).status).toBe(403)
    const came = await post(`/shipping/warehouse-parts/${part}/arrived`, { arrived: true })
    expect(came.status, came.text).toBe(200)
    expect(await theirs(pack)).toMatchObject({ stage: 'ARRIVED' })
    expect((await theirs(pack)).shipments[0].arrivedAt).not.toBeNull()
    expect(await told('shipment.part_arrived')).toEqual(['portal.package.arrived'])
    expect(refusal(await post(`/shipping/warehouse-parts/${part}/arrived`, { arrived: true }))).toBe('refusal/CAME_ALREADY')
    expect(refusal(await post(`/shipping/warehouse-parts/${part}/take-back`, { reason: 'The wrong rider was picked' }))).toBe('refusal/CAME')
    expect((await post(`/shipping/warehouse-parts/${part}/arrived`, { arrived: false })).status).toBe(200)
    expect(await theirs(pack)).toMatchObject({ stage: 'ON_THE_WAY' })
    expect(await told('shipment.part_arrived')).toEqual([])
  })

  it('a package taken back leaves its pieces free again; pieces that nobody asked for leave as pieces of the shipment', async () => {
    const asked = await w.people.buyer.post('/portal/packages', askOf([blk(1), { shipmentId: box, salesOrderLineId: w.lines.alpha2.RED, size: '52', quantity: 1 }]))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const id = asked.body.package.id as string
    // Taken back by the customer: free again, for it and for the office.
    expect((await w.people.buyer.post(`/portal/packages/${id}/take-back`, {})).status).toBe(200)
    expect(free(await boxOf())).toEqual({ 50: 1, 52: 1 })
    // The customer fetches them: never without the name of who takes them.
    const fetch = { transportBy: 'RECIPIENT', carrierName: null }
    expect(refusal(await send({ BLK: 1, RED: 1 }, null, fetch))).toBe('refusal/WHO_TAKES')
    expect((await send({ BLK: 1, RED: 1 }, null, { ...fetch, collectedBy: { name: 'Made-up Driver', plate: '??' } })).status).toBe(400)
    const own = await send({ BLK: 1, RED: 1 }, null, { ...fetch, collectedBy: { name: 'Made-up Driver', plate: 'ab 123 cd' } })
    expect(own.status, own.text).toBe(201)
    expect(own.body.left).toBe(0)
    expect((await window()).parts[0]).toMatchObject({ transportBy: 'RECIPIENT', collectedByName: 'Made-up Driver', package: null })
    // The customer's list: the piece of the package stands in the package alone, the shipment shows its other two.
    const list = (await w.people.buyer.get('/portal/packages?tab=mine')).body
    expect((list.sent as Json[]).find((row) => row.shipmentId === box)).toMatchObject({ pieces: 2 })
    expect((list.packages as Json[]).find((row) => row.id === pack)).toMatchObject({ pieces: 1, stage: 'ON_THE_WAY' })
    // The box is empty: it is offered no more. Nobody asked for these: the customer hears of the shipment.
    expect(await boxOf()).toBeUndefined()
    expect(await told('shipment.part_sent')).toEqual(['portal.shipment.part_sent'])
  })
})

describe('a package of a box from the factory and one suit from our warehouse', () => {
  it('while the box is on the road, a suit sent by mistake and taken back in the first seconds is no news; one the customer heard of is, and of that box only', async () => {
    const id = await w.boxInWarehouse(true, false)
    const asked = await w.people.buyer.post('/portal/packages', askOf([{ shipmentId: id, salesOrderLineId: w.lines.alpha2.BLK, size: '50', quantity: 1 }]))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const pack = asked.body.package.id as string
    expect((await w.office('answerer', 'POST', `/shipping/packages/${pack}/yes`, {})).status).toBe(200)
    // Its box from the factory left on Monday, and the customer heard of it.
    const cell = await w.release(w.lines.alpha2.BLK, '50', 1)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] })
    expect(made.status, made.text).toBe(201)
    await w.force(`UPDATE "Shipment" SET "packageId" = $2, status = 'SHIPPED', "packedAt" = now() - interval '1 day', "shippedAt" = now() - interval '1 day' WHERE id = $1`, [made.body.shipment.id, pack])
    await w.force(`INSERT INTO "Notification" SELECT (jsonb_populate_record(n, jsonb_build_object('id', gen_random_uuid(), 'recordId', $1::uuid, 'messageKey', 'portal.package.box_left', 'eventId', gen_random_uuid(), 'createdAt', now() - interval '1 day'))).* FROM "Notification" n WHERE n."recordType" = 'Package' AND n."partyId" = $2 LIMIT 1`, [pack, w.alpha])
    const suit = async (): Promise<string> => {
      const { goods } = (await w.office('warehouse', 'GET', `/shipping/shipments/${id}/warehouse-parts`)).body
      const sent = await post(`/shipping/shipments/${id}/warehouse-parts`, { pieces: [{ shipmentLineId: (goods as Json[]).find((good) => good.size === '50')!.shipmentLineId, quantity: 1 }], packageId: pack, to: { name: 'x', line1: 'x', postalCode: '1', city: 'x', country: 'IT' }, transportBy: 'SENDER', carrierName: null, packages: 1, grossWeightKg: '2' })
      expect(sent.status, sent.text).toBe(201)
      return sent.body.partId as string
    }
    const back = async (part: string) => expect((await post(`/shipping/warehouse-parts/${part}/take-back`, { reason: 'The wrong suit' })).status).toBe(200)
    // The package was agreed with a courier: what the page sends does not change it.
    const first = await suit()
    expect((await w.admin<Json>(`SELECT "transportBy"::text AS by, "carrierName" AS name FROM "ShipmentWarehousePart" WHERE id = $1`, [first]))[0]).toEqual({ by: 'CARRIER', name: 'Seed Courier' })
    await back(first)
    expect(await told('shipment.part_taken_back')).toEqual([])
    const second = await suit()
    expect(await told('shipment.part_sent')).toEqual(['portal.package.left'])
    await back(second)
    expect(await told('shipment.part_taken_back')).toEqual(['portal.package.box_not_left'])
  })
})

describe('three suits, sent one by one', () => {
  const statusOf = async (id: string) => (await w.admin<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [id]))[0]!.status
  const arrived = (part: string, came: boolean, who: 'warehouse' | 'answerer' = 'warehouse') => w.office(who, 'POST', `/shipping/warehouse-parts/${part}/arrived`, { arrived: came })

  it('the last one that arrives delivers the shipment; one that did not arrive after all puts it on its way again', async () => {
    const id = await w.boxInWarehouse(true, false)
    const at = `/shipping/shipments/${id}/warehouse-parts`
    const parts: string[] = []
    for (const quantity of [1, 1, 1]) {
      const { goods } = (await w.office('warehouse', 'GET', at)).body
      const sent = await post(at, { pieces: [{ shipmentLineId: goods[0].shipmentLineId, quantity }], packageId: null, to: { name: 'Made-up Rider', line1: 'Demo Lane 2', postalCode: '20121', city: 'Milano', country: 'IT' }, transportBy: 'SENDER', packages: 1, grossWeightKg: '2' })
      expect(sent.status, sent.text).toBe(201)
      parts.push(sent.body.partId)
    }
    expect((await arrived(parts[0]!, true)).status).toBe(200)
    // One came, two are on their way: "delivered" of the whole is asked, and the list and the page say that its pieces go by themselves.
    const all = await post(`/shipping/shipments/${id}/own-transport/events`, { status: 'DELIVERED' })
    expect([all.status, all.body.error.issues.map((issue: Json) => issue.path)]).toEqual([409, ['override/PIECES_NOT_ARRIVED']])
    expect(all.body.error.message).toMatch(/^2 packages of its pieces/)
    expect((await w.office('warehouse', 'GET', '/shipping/shipments?status=SHIPPED&limit=100')).body.shipments.find((row: Json) => row.id === id).leg).toMatchObject({ state: 'SENT_ON', apart: true })
    const legs = (await w.office('warehouse', 'GET', `/shipping/warehouse-legs?salesOrderId=${w.orders.alpha2}`)).body.legs as Json[]
    expect(legs.find((leg) => leg.shipmentId === id)).toMatchObject({ gone: 3, goesTo: null })
    expect((await arrived(parts[1]!, true)).status).toBe(200)
    expect(await statusOf(id)).toBe('SHIPPED')
    expect((await arrived(parts[2]!, true)).status).toBe(200)
    expect(await statusOf(id)).toBe('DELIVERED')
    // Said too early: the delivery the app wrote goes back with it.
    const wrong = await arrived(parts[1]!, false)
    expect(wrong.status, wrong.text).toBe(200)
    expect(await statusOf(id)).toBe('SHIPPED')
    expect((await arrived(parts[1]!, true)).status).toBe(200)
    expect(await statusOf(id)).toBe('DELIVERED')
    // Later, only who may take a delivery back; and a delivery somebody said in another way is not taken back from here.
    await w.force(`UPDATE "TrackingEvent" SET "recordedAt" = "recordedAt" - interval '1 hour' WHERE "shipmentId" = $1`, [id])
    expect(refusal(await arrived(parts[1]!, false, 'answerer'))).toBe('refusal/ASK_BACK')
    await w.force(`UPDATE "TrackingEvent" SET "carrierStatusCode" = NULL WHERE "shipmentId" = $1`, [id])
    expect(refusal(await arrived(parts[1]!, false))).toBe('refusal/OVER')
    expect(await statusOf(id)).toBe('DELIVERED')
  })
})

describe('the whole box beside packages', () => {
  it('waits for the answer to a package that asks for a piece of it; no note for the whole meanwhile', async () => {
    const id = await w.boxInWarehouse()
    const asked = await w.people.buyer.post('/portal/packages', askOf([{ shipmentId: id, salesOrderLineId: w.lines.alpha2.BLK, size: '50', quantity: 1 }]))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    expect(refusal(await post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null }))).toBe('refusal/ANSWER_FIRST')
    expect(refusal(await post(`/shipping/shipments/${id}/ddt`, {}))).toBe('refusal/ANSWER_FIRST')
    expect((await w.office('answerer', 'POST', `/shipping/packages/${asked.body.package.id}/yes`, {})).status).toBe(200)
    expect(refusal(await post(`/shipping/shipments/${id}/ddt`, {}))).toBe('refusal/WHOLE_ASKED')
  })

  it('a whole box the customer fetches there: who takes it is asked at the door and stands on the shipment; the history says only that a name was kept', async () => {
    const id = await w.boxInWarehouse(true, false)
    const asked = await w.people.buyer.post('/portal/packages', askOf([], { boxes: [id], courier: { kind: 'COLLECTS', name: null } }))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    expect((await w.office('answerer', 'POST', `/shipping/packages/${asked.body.package.id}/yes`, {})).status).toBe(200)
    const forward = (more: Json = {}) => post(`/shipping/shipments/${id}/forward`, { carrier: null, trackingNumber: null, printsLabels: true, ...more })
    expect(refusal(await forward())).toBe('override/COLLECTION_INCOMPLETE')
    const wrong = await forward({ collectedBy: { name: 'Made-up Driver', plate: '??' } })
    expect([wrong.status, wrong.body.error.issues[0].path]).toEqual([400, 'body/collectedBy/plate'])
    const gone = await forward({ collectedBy: { name: ' Made-up Driver ', plate: 'ab 123 cd' } })
    expect(gone.status, gone.text).toBe(200)
    const [row] = await w.admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'shipping.warehouseLeg.forwarded'`, [id])
    expect(row!.after).toMatchObject({ collectedByName: true, vehiclePlate: true })
    expect(readableText(row!.after)).not.toMatch(/Driver|123/)
    const { legs } = (await w.office('warehouse', 'GET', `/shipping/warehouse-legs?salesOrderId=${w.orders.alpha2}`)).body
    expect(legs.find((leg: Json) => leg.shipmentId === id).takenBy).toEqual({ name: 'Made-up Driver', plate: 'AB 123 CD' })
    // Written with the press that sent it on: nobody writes another one over it.
    await expect(w.admin(`UPDATE "ShipmentWarehouseLeg" SET "collectedByName" = 'Somebody else', version = version + 1 WHERE "shipmentId" = $1`, [id])).rejects.toThrow(/never changes/)
  })
})
