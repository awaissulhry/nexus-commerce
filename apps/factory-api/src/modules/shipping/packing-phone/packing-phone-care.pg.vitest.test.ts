import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
// The whole app first: product/styles and sales read each other while they load, and only its order works.
import { packingWorld, sha256, type Json, type World } from './testing/world'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../core/command'
import { processFiles, useFiles } from '../../../platform/files/service'
import { smallKeyOf } from '../../../platform/files/thumbs/small'
import { makeStrippedCopy } from '../../../platform/files/thumbs/strip-copy'
import { systemContext } from '../../../platform/outbox/system'
import { dispatchJob } from '../../../platform/print/jobs'
import { purgeBoxPhotosOf } from './photo-term'

/**
 * Packing on the phone where a real day is not straight: a basket that leaves in two shipments, a box emptied again, the barcode of a hang
 * tag, a colleague who took the box over, a basket Quality sent back, three boxes. Run with
 * `node scripts/factory/run-pg-tests.mjs shipping/packing-phone/packing-phone-care`.
 */

let w: World
const SLOW = 900_000

beforeAll(async () => {
  w = await packingWorld('packing-care')
  await w.admin(`UPDATE "ShippingSettings" SET "labelPrinterId" = $1 WHERE id = $2`, [w.ids.labelPrinter, w.ids.siteA1])
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

type Who = 'pia' | 'omar' | 'table'
const scan = (session: Who, shipmentId: string, code: string, more: Json = {}) => w.ok(session, 'POST', `/shipping/packing/${shipmentId}/scan`, { code, ...more })
const close = (session: Who, shipmentId: string, boxId: string, kg = '3') => w.ok(session, 'POST', `/floor/packing/${shipmentId}/boxes/${boxId}/close`, { grossWeightKg: kg })
const takeOut = (session: Who, shipmentId: string, boxId: string, code: string) => w.ok(session, 'POST', `/shipping/packing/${shipmentId}/cartons/${boxId}/take-out`, { code })
const boxOf = (session: Who, shipmentId: string) => w.ok(session, 'GET', `/floor/packing/${shipmentId}`)
const packedDone = async (basket: Json) =>
  (await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OperationScan" s JOIN "WorkOrderOperation" o ON o.id = s."workOrderOperationId" WHERE s."bundleId" = $1 AND o.seq = 40 AND s.kind = 'REPORT' AND NOT EXISTS (SELECT 1 FROM "OperationScan" u WHERE u."correctsId" = s.id)`, [basket.id]))[0]!.n
const labels = async (boxId: string): Promise<string[]> => (await w.admin<{ zpl: string }>(`SELECT zpl FROM "PrintJob" WHERE "recordId" = $1 ORDER BY "createdAt"`, [boxId])).map((row) => row.zpl)

describe('a basket whose pieces leave in two shipments', () => {
  it('ends its step Packing with the box that holds its last piece; its points are on record from then on', { timeout: SLOW }, async () => {
    const order = await w.order(4, { bundleSize: 4 })
    const [basket] = order.baskets as [Json]
    const [today, later] = [await w.shipment(order, 2), await w.shipment(order, 2)]
    const first = (await scan('pia', today.id, basket.code)).scan
    expect(first).toMatchObject({ kind: 'BASKET', quantity: 2 })
    expect(await close('pia', today.id, first.parcelId)).toMatchObject({ packed: true, baskets: { finished: 0, open: [] } })
    expect(await packedDone(basket)).toBe(0)
    const second = (await scan('omar', later.id, basket.code)).scan
    expect(second.quantity).toBe(2)
    expect(await close('omar', later.id, second.parcelId)).toMatchObject({ packed: true, baskets: { finished: 1, open: [] } })
    expect(await packedDone(basket)).toBe(1)
  })
})

describe('the number on a basket\'s card, typed without its "B-"', () => {
  it('is the card: in, and out again, in small letters and in capitals; a number of no basket is refused', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const box = await w.shipment(order, 2)
    const [one, two] = order.baskets as [Json, Json]
    const numberOf = (basket: Json): string => basket.code.split('-')[2]
    const put = (await scan('pia', box.id, numberOf(one).toLowerCase())).scan
    expect(put).toMatchObject({ kind: 'BASKET', quantity: 1 })
    expect((await scan('pia', box.id, `b-${numberOf(two).toLowerCase()}`)).scan).toMatchObject({ kind: 'BASKET', quantity: 1, parcelId: put.parcelId })
    await takeOut('pia', box.id, put.parcelId, numberOf(one).toUpperCase())
    expect((await boxOf('pia', box.id)).box.contents.reduce((sum: number, piece: Json) => sum + piece.packed, 0)).toBe(1)
    const none = await w.call('pia', 'POST', `/shipping/packing/${box.id}/scan`, { code: '9999ZZ' })
    expect(none.status).toBe(409)
    expect(JSON.stringify(none.body)).toContain('refusal/UNKNOWN_CODE')
  })

  it('a batch with that very number wins: the typed text is what is printed on the label', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const number: string = order.baskets[0]!.code.split('-')[2]
    const [row] = await w.admin<{ id: string; batchNumber: string | null }>('SELECT o.id, o."batchNumber" FROM "Bundle" b JOIN "WorkOrder" o ON o.id = b."workOrderId" WHERE b.code = $1', [order.baskets[0]!.code])
    await w.force('UPDATE "WorkOrder" SET "batchNumber" = $1 WHERE id = $2', [number, row!.id])
    try {
      expect((await scan('pia', box.id, number)).scan.kind).toBe('BATCH')
    } finally {
      await w.force('UPDATE "WorkOrder" SET "batchNumber" = $1 WHERE id = $2', [row!.batchNumber, row!.id])
    }
  })
})

describe('two open boxes, and one emptied again', () => {
  it('a scan goes into the box it names; an emptied box goes away by itself and the packing ends without it', { timeout: SLOW }, async () => {
    const order = await w.order(3)
    const box = await w.shipment(order, 3)
    const [a, b, c] = order.baskets as [Json, Json, Json]
    const one = (await scan('pia', box.id, a.code)).scan.parcelId as string
    await close('pia', box.id, one)
    const two = (await scan('pia', box.id, b.code)).scan.parcelId as string
    // Box 1 opened again while box 2 is open: the scan says which one it is for.
    await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${one}/open-again`, {})
    expect((await scan('pia', box.id, c.code, { parcelId: one })).scan).toMatchObject({ parcelId: one, cartonSeq: 1 })
    // The only piece of box 2 comes out: there is no box 2 any more.
    const out = await takeOut('pia', box.id, two, b.code)
    expect(out.bench.cartons.map((carton: Json) => carton.id)).toEqual([one])
    expect((await scan('pia', box.id, b.code, { parcelId: one })).scan.parcelId).toBe(one)
    expect(await close('pia', box.id, one, '5')).toMatchObject({ packed: true, closed: { box: 1, boxes: 1, pieces: 3 }, problem: null })
  })

  it('the only box stays when its last piece comes out: the next scan goes into it', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    expect((await takeOut('pia', box.id, id, order.baskets[0]!.code)).bench.cartons.map((carton: Json) => carton.id)).toEqual([id])
    expect((await scan('pia', box.id, order.baskets[0]!.code)).scan).toMatchObject({ parcelId: id, newCarton: false })
  })
})

describe('the barcode of a hang tag', () => {
  it('is no piece on the phone: it names the product, not this garment, and would count it twice; at the office\'s table it counts as before', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const box = await w.shipment(order, 2)
    const [variant] = await w.admin<{ sku: string }>(`SELECT v.sku FROM "Variant" v JOIN "WorkOrderSize" c ON c."colourwayId" = v."colourwayId" AND c.size = v.size WHERE c.id = $1`, [order.cellId])
    await w.refusedFor('pia', 'POST', `/shipping/packing/${box.id}/scan`, { code: variant!.sku }, 'CARD_NEEDED')
    expect((await boxOf('pia', box.id)).box.packed).toBe(0)
    const counted = await w.ok('warehouse', 'POST', `/shipping/packing/${box.id}/scan`, { code: variant!.sku })
    expect(counted.scan).toMatchObject({ kind: 'SKU', quantity: 1 })
  })
})

describe('"Open the box again" after a colleague took the box over', () => {
  it('asks who packs, as closing does: nothing opens, nothing is taken back', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const box = await w.shipment(order, 2)
    await w.ok('pia', 'POST', `/shipping/packer/${box.id}/open`, {})
    const one = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    await close('pia', box.id, one)
    await w.ok('omar', 'POST', `/shipping/packer/${box.id}/open`, { takeOver: true })
    await w.refusedFor('pia', 'POST', `/floor/packing/${box.id}/boxes/${one}/open-again`, {}, 'PACKED_BY_OTHER')
    expect((await boxOf('omar', box.id)).bench.cartons[0]).toMatchObject({ closed: true })
    expect((await boxOf('omar', box.id)).box.packer).toMatchObject({ mine: true })
    expect(await packedDone(order.baskets[0]!)).toBe(1)
    await w.ok('omar', 'POST', `/floor/packing/${box.id}/boxes/${one}/open-again`, {})
  })
})

describe('a packed box opened again by a colleague', () => {
  it('is theirs at once: the one who packed it is not the packer any more', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    await w.ok('pia', 'POST', `/shipping/packer/${box.id}/open`, {})
    const one = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    expect(await close('pia', box.id, one)).toMatchObject({ packed: true })
    const opened = await w.ok('omar', 'POST', `/floor/packing/${box.id}/boxes/${one}/open-again`, {})
    expect(opened.box).toMatchObject({ status: 'DRAFT', packer: { mine: true } })
    expect((await boxOf('pia', box.id)).box.packer).toMatchObject({ mine: false })
  })
})

describe('many packed boxes that wait for a driver', () => {
  it('never hide what waits to be packed: the count and the first boxes are right on every page', { timeout: SLOW }, async () => {
    const box = await w.shipment(await w.order(1), 1)
    const before = (await w.ok('pia', 'GET', '/floor/packing?at=home')).waiting as number
    expect(before).toBeGreaterThan(0)
    // 45 packed ones, all older than every box to pack.
    await w.force(
      `WITH made AS (SELECT gen_random_uuid() AS id, n FROM generate_series(1, 45) n),
            ships AS (INSERT INTO "Shipment" SELECT (jsonb_populate_record(NULL::"Shipment", to_jsonb(s) || jsonb_build_object('id', m.id, 'number', 'SEED-SH-8' || lpad(m.n::text, 4, '0'), 'status', 'PACKED', 'createdAt', now() - interval '400 days'))).* FROM "Shipment" s, made m WHERE s.id = $1 RETURNING id)
       INSERT INTO "ShipmentLine" SELECT (jsonb_populate_record(NULL::"ShipmentLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'shipmentId', m.id))).* FROM "ShipmentLine" l, made m WHERE l."shipmentId" = $1`,
      [box.id],
    )
    try {
      const home = await w.ok('pia', 'GET', '/floor/packing?at=home')
      expect(home.waiting).toBe(before)
      expect(home.toPack).toHaveLength(Math.min(3, before))
      const page = await w.ok('pia', 'GET', '/floor/packing')
      expect(page).toMatchObject({ waiting: before, more: true })
      expect(page.toPack.some((row: Json) => row.shipmentId === box.id)).toBe(true)
      expect(page.toPack.slice(0, 3).map((row: Json) => row.shipmentId)).toEqual(home.toPack.map((row: Json) => row.shipmentId))
    } finally {
      await w.force(`DELETE FROM "ShipmentLine" WHERE "shipmentId" IN (SELECT id FROM "Shipment" WHERE number LIKE 'SEED-SH-8____')`)
      await w.force(`DELETE FROM "Shipment" WHERE number LIKE 'SEED-SH-8____'`)
    }
  })
})

describe('a basket Quality found bad', () => {
  it('does not go in by its card, although the rest of the lot was released; it is not named as one to look for', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const box = await w.shipment(order, 1)
    const [good, bad] = order.baskets as [Json, Json]
    // The releases name the whole lot, not a basket, and the check of the second basket counted its garment as bad.
    await w.force(`UPDATE "QualityRelease" SET "bundleId" = NULL WHERE "workOrderSizeId" = $1`, [order.cellId])
    await w.force(`UPDATE "OperationScan" s SET "goodQuantity" = 0, "reworkQuantity" = 1 FROM "WorkOrderOperation" o WHERE o.id = s."workOrderOperationId" AND o.seq = 30 AND s."bundleId" = $1`, [bad.id])
    expect((await boxOf('pia', box.id)).box.baskets.map((basket: Json) => basket.code)).toEqual([good.code])
    await w.refusedFor('pia', 'POST', `/shipping/packing/${box.id}/scan`, { code: bad.code }, 'NOT_RELEASED')
    expect((await scan('pia', box.id, good.code)).scan.quantity).toBe(1)
  })
})

describe('three boxes, three labels', () => {
  it('each label says its box, the last one says how many there are; none prints twice', { timeout: SLOW }, async () => {
    const order = await w.order(3)
    const box = await w.shipment(order, 3)
    const ids: string[] = []
    let last: Json = {}
    for (const [index, basket] of order.baskets.entries()) {
      const id = (await scan('pia', box.id, basket.code)).scan.parcelId as string
      ids.push(id)
      last = await close('pia', box.id, id)
      expect(last.label.jobs.map((job: Json) => job.boxId), `box ${index + 1}`).toEqual([id])
    }
    expect(last).toMatchObject({ packed: true, closed: { box: 3, boxes: 3 } })
    expect(last.bench.cartons.map((carton: Json) => carton.marksCurrent)).toEqual([true, true, true])
    expect(last.bench.problems).toEqual([])
    const said = await Promise.all(ids.map(labels))
    expect(said.map((jobs) => jobs.length)).toEqual([1, 1, 1])
    for (const zpl of [said[0]![0]!, said[1]![0]!]) expect(zpl).not.toMatch(/\b[12] (?:of|di|\/) [123]\b/)
    expect(said[2]![0]!).toMatch(/3 (?:of|di|\/) 3/)
    // A fourth box after all: only the label that said "3 of 3" is not true any more.
    await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${ids[2]}/open-again`, {})
    const again = await close('pia', box.id, ids[2]!)
    expect(again.label.jobs.map((job: Json) => job.boxId)).toEqual([ids[2]])
  })

  it('the office makes the paper of three boxes that the phone packed: their weights, never what is in them', { timeout: SLOW }, async () => {
    const pack = async () => {
      const order = await w.order(3)
      const box = await w.shipment(order, 3)
      for (const basket of order.baskets) await close('pia', box.id, (await scan('pia', box.id, basket.code)).scan.parcelId as string, '1.5')
      return box
    }
    const finish = (id: string) => `/shipping/packing/${id}/finish`
    // The window reads the boxes with what is in them, and sends their weights back.
    const [paper, leaves] = [await pack(), await pack()]
    const look = await w.ok('warehouse', 'GET', finish(paper.id))
    expect(look.boxes.map((box: Json) => [box.grossWeightKg, box.contents.length, box.contents[0]?.quantity])).toEqual([['1.5000', 1, 1], ['1.5000', 1, 1], ['1.5000', 1, 1]])
    const weights = (facts: Json) => facts.boxes.map((box: Json) => ({ parcelId: box.parcelId, grossWeightKg: '1.5' }))
    const body = (facts: Json, boxes: Json[]) => ({ version: facts.shipment.version, boxes, transport: { kind: 'OUR_DRIVER' } })
    // Another content is refused, and nothing is moved; the same one passes, as an older window sends it.
    const moved = look.boxes.map((box: Json, index: number) => ({ parcelId: box.parcelId, contents: [{ cellId: box.contents[0].cellId, quantity: index === 0 ? 2 : 1 }] }))
    await w.refusedFor('warehouse', 'POST', finish(paper.id), body(look, moved), 'PACKED_ALREADY')
    const same = look.boxes.map((box: Json) => ({ parcelId: box.parcelId, contents: box.contents, grossWeightKg: '1.5' }))
    expect(await w.ok('warehouse', 'POST', finish(paper.id), body(look, same))).toMatchObject({ shipment: { status: 'PACKED' }, note: { state: 'MADE' }, labels: { due: false, there: false } })
    expect((await w.ok('warehouse', 'GET', finish(paper.id))).boxes.map((box: Json) => box.contents)).toEqual(look.boxes.map((box: Json) => box.contents))
    // "Make paper, and it leaves"; and the printer said "printed" of all three labels: no paper brings them again. Above it said nothing yet.
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" IN (SELECT id FROM "Parcel" WHERE "shipmentId" = $1)`, [leaves.id])
    const last = await w.ok('warehouse', 'GET', finish(leaves.id))
    const gone = await w.ok('warehouse', 'POST', finish(leaves.id), { ...body(last, weights(last)), leaves: true, override: { reason: 'Looked at.', codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_SAID'] } })
    expect(gone).toMatchObject({ shipment: { status: 'SHIPPED' }, note: { state: 'MADE' }, labels: { due: false, there: true } })
    // One label a box all the while: the weight did not change.
    expect((await w.admin<Json>(`SELECT count(*)::int AS n FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = ANY ($1::uuid[]) GROUP BY p.id`, [[paper.id, leaves.id]])).map((row) => row.n)).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('the papers of the office bring a box label again only when nobody called it printed, or when it says something else by now', { timeout: SLOW }, async () => {
    const pack = async (printed: boolean) => {
      const order = await w.order(1)
      const box = await w.shipment(order, 1)
      const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
      await close('pia', box.id, id, '1.5')
      if (printed) await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" = $1`, [id])
      return { id: box.id as string, orderId: order.orderId }
    }
    const labels = async (id: string, more: Json = {}) => {
      const answer = await w.ok('warehouse', 'POST', `/shipping/packing/${id}/finish`, { transport: { kind: 'OUR_DRIVER' }, ...more })
      return [answer.left ? 'left' : 'here', ...(['due', 'there'] as const).filter((word) => answer.labels[word]), ...answer.labels.over.map((box: number) => `over the old one on box ${box}`)]
    }
    expect(await labels((await pack(false)).id)).toEqual(['here'])
    expect(await labels((await pack(true)).id)).toEqual(['here', 'there'])
    // Printed again with a reason: a copy of the same label, and the printer called it printed.
    const copied = await pack(true)
    const [first] = await w.admin<Json>(`SELECT j.id FROM "PrintJob" j JOIN "Parcel" p ON p.id = j."recordId" WHERE p."shipmentId" = $1`, [copied.id])
    await w.ok('warehouse', 'POST', `/shipping/shipments/${copied.id}/label-jobs/reprint`, { jobIds: [first!.id], reason: 'The first one tore.' }, 201)
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "reprintOfId" = $1`, [first!.id])
    expect(await labels(copied.id)).toEqual(['here', 'there'])
    // Something on the label is another word by now, and nothing made it due: the press brings the new one, here and with goods that leave.
    const later = [await pack(true), await pack(true)] as const
    await w.force(`UPDATE "SalesOrder" SET "customerRef" = 'SEED-PO-NEW' WHERE id = ANY ($1::uuid[])`, [later.map((box) => box.orderId)])
    expect(await labels(later[0].id)).toEqual(['here', 'due', 'over the old one on box 1'])
    const leaves = { leaves: true, override: { reason: 'Looked at.', codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_SAID'] } }
    expect(await labels(later[1].id, leaves)).toEqual(['left', 'due', 'over the old one on box 1'])
    // It left with a label nobody called printed: the door asked, and somebody answered.
    expect(await labels((await pack(false)).id, { ...leaves, override: { ...leaves.override, codes: [...leaves.override.codes, 'BOX_LABEL_NOT_OUT'] } })).toEqual(['left', 'there'])
  })

  it('the office types the customer’s own order number after the print: the label is due again, for the packer and at the door', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    await close('pia', box.id, id, '1.5')
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" = $1`, [id])
    const due = async () => (await boxOf('pia', box.id)).box.labelsDue.length
    expect(await due()).toBe(0)
    const change = async (body: Json) => {
      const [now] = await w.admin<Json>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.orderId])
      return w.ok('sales', 'POST', `/sales/orders/${order.orderId}/amendments`, { version: now!.version, reason: 'The customer sent their number.', ...body }, 201)
    }
    await change({ customerRef: 'SEED-PO-AFTER' })
    expect(await due()).toBe(1)
    const answer = await w.ok('warehouse', 'POST', `/shipping/packing/${box.id}/finish`, { transport: { kind: 'OUR_DRIVER' } })
    expect(answer.labels).toMatchObject({ due: true, there: false, over: [1] })
    expect((await labels(id)).at(-1)).toContain('SEED-PO-AFTER')
  })

  it('a box that was opened again after its label was made is packed by the office and stays, until the new label is on it', { timeout: SLOW }, async () => {
    const override = { reason: 'Looked at.', codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_SAID'] }
    const press = async (again: boolean) => {
      const order = await w.order(1)
      const box = await w.shipment(order, 1)
      const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
      if (again) {
        await close('pia', box.id, id, '1.5')
        await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" = $1`, [id])
        await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${id}/open-again`, {})
      }
      const look = await w.ok('warehouse', 'GET', `/shipping/packing/${box.id}/finish`)
      const done = await w.ok('warehouse', 'POST', `/shipping/packing/${box.id}/finish`, { version: look.shipment.version, takeOver: true, boxes: [{ parcelId: id, grossWeightKg: '1.6' }], transport: { kind: 'OUR_DRIVER' }, leaves: true, override })
      return { id: box.id as string, boxId: id, done }
    }
    const { id, boxId, done } = await press(true)
    // Its note is made and its new label goes to the printer: all but the leaving.
    expect(done).toMatchObject({ left: false, shipment: { status: 'PACKED' }, note: { state: 'MADE' }, waits: { for: 'LABEL', asked: false }, labels: { due: true, printed: true, boxIds: [boxId] } })
    expect((await labels(boxId)).length).toBe(2)
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" = $1`, [boxId])
    expect((await w.ok('warehouse', 'POST', `/shipping/shipments/${id}/ship`, { version: done.shipment.version, override })).shipment.status).toBe('SHIPPED')
    // A box that never had a label leaves with the one press, as ever.
    expect((await press(false)).done).toMatchObject({ left: true, waits: null, shipment: { status: 'SHIPPED' } })
  })

  it('the phone began the box, the office packed it, took it back and packs it again: its label is still true, so nothing waits', { timeout: SLOW }, async () => {
    const [order, other] = [await w.order(1), await w.order(1)]
    const box = (await w.ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: order.orderId, salesOrderIds: [order.orderId, other.orderId], lines: [order, other].map((one) => ({ workOrderSizeId: one.cellId, quantity: 1 })) }, 201)).shipment
    await w.ok('warehouse', 'PUT', `/shipping/shipments/${box.id}/ddt-required`, { required: false, reason: 'An invoice travels with it.' })
    const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    const press = async (more: Json) => {
      const look = await w.ok('warehouse', 'GET', `/shipping/packing/${box.id}/finish`)
      return w.ok('warehouse', 'POST', `/shipping/packing/${box.id}/finish`, { version: look.shipment.version, takeOver: true, boxes: [{ parcelId: id, grossWeightKg: '1.6' }], transport: { kind: 'OUR_DRIVER' }, ...more })
    }
    expect(await press({})).toMatchObject({ left: false, labels: { due: true, printed: true } })
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" = $1`, [id])
    await w.ok('warehouse', 'POST', `/shipping/packing/${box.id}/take-back`, { reason: 'A piece looked wrong' })
    expect(await press({ leaves: true, override: { reason: 'Looked at.', codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_SAID'] } })).toMatchObject({ left: true, waits: null, labels: { due: false } })
    expect((await labels(id)).length).toBe(1)
  })

  it('the phone scanned one of two pieces of a size: the office reads how far it is and the way out, and nothing is moved', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const box = await w.shipment(order, 2)
    const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    const look = await w.ok('warehouse', 'GET', `/shipping/packing/${box.id}/finish`)
    const refused = await w.refusedFor('warehouse', 'POST', `/shipping/packing/${box.id}/finish`, { version: look.shipment.version, takeOver: true, boxes: [{ parcelId: id, grossWeightKg: '1.6' }], transport: { kind: 'OUR_DRIVER' } }, 'PHONE_BEGAN')
    expect(JSON.stringify(refused)).toContain('box 1: 1 of 2 scanned. Finish it on the phone, or empty the box there.')
    expect(await w.admin<Json>(`SELECT s.status, (SELECT count(*)::int FROM "ShipmentLine" l WHERE l."shipmentId" = s.id AND l."parcelId" IS NULL) AS loose FROM "Shipment" s WHERE id = $1`, [box.id])).toEqual([{ status: 'DRAFT', loose: 1 }])
    // Finished on the phone, it is packed as ever.
    await scan('pia', box.id, order.baskets[1]!.code)
    expect((await close('pia', box.id, id, '1.6')).packed).toBe(true)
  })

  it('who fetches the goods is kept with the press also when they wait for the new label: nobody types it twice', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    await close('pia', box.id, id, '1.5')
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE "recordId" = $1`, [id])
    await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${id}/open-again`, {})
    const look = await w.ok('warehouse', 'GET', `/shipping/packing/${box.id}/finish`)
    const done = await w.ok('warehouse', 'POST', `/shipping/packing/${box.id}/finish`, { version: look.shipment.version, takeOver: true, boxes: [{ parcelId: id, grossWeightKg: '1.9' }], transport: { kind: 'THEY_COLLECT' }, collectedBy: { name: 'Seed Fetcher', plate: 'AB 123 CD' }, leaves: true, override: { reason: 'Looked at.', codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_SAID', 'COLLECTION_INCOMPLETE'] } })
    expect(done).toMatchObject({ left: false, waits: { for: 'LABEL' } })
    expect(await w.admin<Json>(`SELECT status, "collectedByName" FROM "Shipment" WHERE id = $1`, [box.id])).toEqual([{ status: 'PACKED', collectedByName: 'Seed Fetcher' }])
  })

  it('one box says "1 of 1"', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const id = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId as string
    await close('pia', box.id, id)
    expect((await labels(id))[0]!).toMatch(/1 (?:of|di|\/) 1/)
  })
})

describe('a photo of the box that shows too much', () => {
  /** A real picture, so its copies are made as in the factory. */
  const picture = () => sharp({ create: { width: 900, height: 700, channels: 3, background: { r: 200, g: 180, b: 150 } } }).jpeg().toBuffer()
  const photoOf = async (shipmentId: string): Promise<string> => {
    const bytes = await picture()
    const announced = await w.ok('pia', 'POST', `/floor/packing/${shipmentId}/photos`, { originalName: 'box.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha256(bytes) }, 201)
    await w.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    await w.ok('pia', 'POST', `/floor/packing/${shipmentId}/photos/${announced.file.id}/complete`)
    return announced.file.id as string
  }
  const system = () => callerFor(w.h.database, systemContext(w.ids.tenant, 'purge-test'))
  const standing = async (photos: Record<string, string>) => {
    const rows = await w.admin<{ id: string }>(`SELECT id::text AS id FROM "StoredFile" WHERE id = ANY($1::uuid[]) AND status = 'AVAILABLE'`, [Object.values(photos)])
    return Object.keys(photos).filter((name) => rows.some((row) => row.id === photos[name])).sort()
  }
  const age = (ids: readonly string[], months = 13) => w.force(`UPDATE "StoredFile" SET "createdAt" = now() - make_interval(months => $2), "availableAt" = now() - make_interval(months => $2) WHERE id = ANY($1::uuid[])`, [ids, months])
  /** What of a photo the store still holds: the original, the copy without its data, the copy's small preview. */
  const inStore = async (fileId: string) => {
    const [row] = await w.admin<{ account: string; key: string; copy: string | null }>(`SELECT "storeAccountId"::text AS account, "storageKey" AS key, "thumbnailKey" AS copy FROM "StoredFile" WHERE id = $1`, [fileId])
    const keys = [row!.key, ...(row!.copy ? [row!.copy, smallKeyOf(row!.copy)] : [])]
    return (await Promise.all(keys.map((key) => processFiles().storage.head(system(), row!.account, key)))).filter((found) => found !== null).length
  }

  it('its maker takes it back within the hour; nobody else, and not later', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const make = () => photoOf(box.id)
    const photo = await make()
    expect((await boxOf('pia', box.id)).box).toMatchObject({ photos: 1, lastPhoto: { id: photo } })
    expect((await boxOf('omar', box.id)).box.lastPhoto).toBeNull()
    await w.refusedFor('omar', 'DELETE', `/floor/packing/${box.id}/photos/${photo}`, undefined, 'NOT_YOURS')
    expect(await w.ok('pia', 'DELETE', `/floor/packing/${box.id}/photos/${photo}`)).toMatchObject({ photos: 0 })
    const old = await make()
    await w.force(`UPDATE "StoredFile" SET "availableAt" = now() - interval '61 minutes', "createdAt" = now() - interval '61 minutes' WHERE id = $1`, [old])
    await w.refusedFor('pia', 'DELETE', `/floor/packing/${box.id}/photos/${old}`, undefined, 'TOO_LATE')
    expect((await boxOf('pia', box.id)).box).toMatchObject({ photos: 1, lastPhoto: null })
    // One the office gave to the customer, or put down as the proof of delivery, is the office's: also within the hour, also for its maker.
    const [given, proof] = [await make(), await make()]
    await w.force(`UPDATE "StoredFile" SET "partyId" = $2, visibility = '{OFFICE,FLOOR,PARTNER}' WHERE id = $1`, [given, w.ids.brand])
    await w.force(`UPDATE "Shipment" SET "podFileId" = $1 WHERE id = $2`, [proof, box.id])
    for (const fileId of [given, proof]) await w.refusedFor('pia', 'DELETE', `/floor/packing/${box.id}/photos/${fileId}`, undefined, 'OFFICE_USES')
    expect((await boxOf('pia', box.id)).box.lastPhoto).toBeNull()
  })

  it('taken back, nothing of it is left in the store: not the picture, not its copies', { timeout: SLOW }, async () => {
    const box = await w.shipment(await w.order(1), 1)
    const photo = await photoOf(box.id)
    expect((await makeStrippedCopy(processFiles(), system(), photo)).outcome).toBe('made')
    expect(await inStore(photo)).toBe(3)
    await w.ok('pia', 'DELETE', `/floor/packing/${box.id}/photos/${photo}`)
    expect(await inStore(photo)).toBe(0)
  })

  it('a store that is down keeps it for an hour: the job tries again until all of it is gone', { timeout: SLOW }, async () => {
    const box = await w.shipment(await w.order(1), 1)
    const photo = await photoOf(box.id)
    await makeStrippedCopy(processFiles(), system(), photo)
    const files = processFiles()
    const asked = vi.fn(files.storage.remove)
    asked.mockRejectedValue(new Error('the store is down'))
    useFiles({ ...files, storage: { ...files.storage, remove: asked } })
    await w.ok('pia', 'DELETE', `/floor/packing/${box.id}/photos/${photo}`)
    expect(await standing({ photo })).toEqual([])
    expect(await purgeBoxPhotosOf(system(), new Date())).toMatchObject({ inStore: 1 })
    asked.mockImplementation(files.storage.remove)
    expect(await inStore(photo)).toBe(3)
    expect(await purgeBoxPhotosOf(system(), new Date())).toMatchObject({ inStore: 0 })
    expect(await inStore(photo)).toBe(0)
    // Done is done: the next hour asks the store for nothing.
    asked.mockClear()
    await purgeBoxPhotosOf(system(), new Date())
    expect(asked).not.toHaveBeenCalled()
    useFiles(files)
  })

  it('is deleted a year after it was made; never while somebody argues about the shipment nor in the 30 days after, never one the office uses, never a picture no packer took', { timeout: SLOW }, async () => {
    const boxes = { quiet: await w.shipment(await w.order(1), 1), argued: await w.shipment(await w.order(1), 1), other: await w.shipment(await w.order(1), 1) }
    const photos = { quiet: await photoOf(boxes.quiet.id), argued: await photoOf(boxes.argued.id), shared: await photoOf(boxes.other.id), proof: await photoOf(boxes.other.id), office: await photoOf(boxes.quiet.id), young: await photoOf(boxes.quiet.id) }
    await age([photos.quiet, photos.argued, photos.shared, photos.proof, photos.office])
    await w.force(`UPDATE "StoredFile" SET "partyId" = $2, visibility = '{OFFICE,FLOOR,PARTNER}' WHERE id = $1`, [photos.shared, w.ids.brand])
    await w.force(`UPDATE "Shipment" SET "podFileId" = $1 WHERE id = $2`, [photos.proof, boxes.other.id])
    // The same kind of file at the same site, given to the floor by the office: the history names no packer for it.
    await w.force(`DELETE FROM "AuditLog" WHERE action = 'shipping.boxPhoto' AND after->>'fileId' = $1`, [photos.office])
    const complaint = newId()
    await w.force(`INSERT INTO "Complaint" (id, "tenantId", "companyId", "partyId", number, channel, "receivedAt", description, "shipmentId", status, "updatedAt") VALUES ($1, $2, $3, $4, 'SEED-CMP-BOX', (enum_range(NULL::"ComplaintChannel"))[1], now(), 'Made-up: one piece was not in the box', $5, 'NEW', now())`, [complaint, w.ids.tenant, w.ids.companyA, w.ids.brand, boxes.argued.id])
    expect(await purgeBoxPhotosOf(system(), new Date())).toMatchObject({ deleted: 1, kept: 1 })
    expect(await standing(photos)).toEqual(['argued', 'office', 'proof', 'shared', 'young'])
    // The complaint is closed: it may be opened again, so the photo stays 30 days more.
    await w.force(`UPDATE "Complaint" SET status = 'CLOSED', "closedAt" = now() - interval '29 days' WHERE id = $1`, [complaint])
    expect(await purgeBoxPhotosOf(system(), new Date())).toMatchObject({ deleted: 0, kept: 1 })
    await w.force(`UPDATE "Complaint" SET "closedAt" = now() - interval '31 days' WHERE id = $1`, [complaint])
    expect(await purgeBoxPhotosOf(system(), new Date())).toMatchObject({ deleted: 1, kept: 0 })
    expect(await standing(photos)).toEqual(['office', 'proof', 'shared', 'young'])
  })
})

describe('the label says what the printer said, and a full box that waits for its paper stands last', () => {
  it('sent is not printed: the box reads its print job, on every phone; a PDF and an old label have none', { timeout: SLOW }, async () => {
    const order = await w.order(1)
    const box = await w.shipment(order, 1)
    const put = (await scan('pia', box.id, order.baskets[0]!.code)).scan
    const closed = await close('pia', box.id, put.parcelId)
    const jobId: string = closed.label.jobs[0].jobId
    const seen = async (session: Who) => (await boxOf(session, box.id)).bench.cartons[0].marksJob
    expect(closed.bench.cartons[0].marksJob).toMatchObject({ id: jobId, status: 'QUEUED' })
    expect(await seen('omar')).toMatchObject({ id: jobId, status: 'QUEUED' })
    await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "sentAt" = now(), "printedAt" = now() WHERE id = $1`, [jobId])
    expect(await seen('omar')).toMatchObject({ id: jobId, status: 'PRINTED' })
    const pdf = await w.call('pia', 'POST', `/shipping/packing/${box.id}/cartons/marks/pdf`, { parcelIds: [put.parcelId] })
    expect(pdf.status).toBe(200)
    expect(await seen('pia')).toBeNull()
    await w.ok('pia', 'POST', `/floor/packing/${box.id}/boxes/${put.parcelId}/open-again`, {})
    expect(await seen('pia')).toBeNull()
  })

  describe('one box, one label', () => {
    interface Job {
      readonly id: string
      readonly status: string
      readonly lastError: string | null
      readonly version: number
    }
    const jobsOf = (boxId: string) => w.admin<Job>(`SELECT id, status::text AS status, "lastError", version FROM "PrintJob" WHERE "recordId" = $1 ORDER BY "createdAt", id`, [boxId])
    const states = async (boxId: string) => (await jobsOf(boxId)).map((job) => job.status)
    const again = (shipmentId: string, boxId: string) => w.ok('pia', 'POST', `/floor/packing/${shipmentId}/boxes/${boxId}/open-again`, {})
    const full = async () => {
      const order = await w.order(1)
      const box = await w.shipment(order, 1)
      const boxId: string = (await scan('pia', box.id, order.baskets[0]!.code)).scan.parcelId
      return { box, boxId }
    }

    it('the printer is off: opened again, the waiting label is taken back for good, and nobody is told to throw one away', { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId, '3.2')
      const opened = await again(box.id, boxId)
      const [old] = await jobsOf(boxId)
      expect(old).toMatchObject({ status: 'FAILED', lastError: expect.stringMatching(/^Taken back/) })
      expect(opened.bench.cartons[0]).toMatchObject({ closed: false, marksPrintedBefore: false, oldLabelMayCome: false })
      const retried = await w.call('warehouse', 'POST', `/print/jobs/${old!.id}/retry`, { version: old!.version })
      expect(retried.status, retried.text).toBe(409)
      await close('pia', box.id, boxId, '2.4')
      expect(await states(boxId)).toEqual(['FAILED', 'QUEUED'])
      // Printed once more, and then as a PDF: what still waits never comes out beside it.
      await w.ok('pia', 'POST', `/shipping/packing/${box.id}/cartons/marks/print`, { parcelIds: [boxId] }, 201)
      expect(await states(boxId)).toEqual(['FAILED', 'FAILED', 'QUEUED'])
      expect((await w.call('pia', 'POST', `/shipping/packing/${box.id}/cartons/marks/pdf`, { parcelIds: [boxId] })).status).toBe(200)
      expect(await states(boxId)).toEqual(['FAILED', 'FAILED', 'FAILED'])
      expect((await boxOf('omar', box.id)).bench.cartons[0]).toMatchObject({ marksCurrent: true, marksJob: null })
    })

    it('one the printer has already can not be called back: the page is told that it may still come out', { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId)
      await w.force(`UPDATE "PrintJob" SET status = 'SENT', "sentAt" = now(), "relayJobId" = 'relay-1' WHERE "recordId" = $1`, [boxId])
      expect((await again(box.id, boxId)).bench.cartons[0]).toMatchObject({ marksPrintedBefore: true, oldLabelMayCome: true })
      expect(await states(boxId)).toEqual(['SENT'])
      await w.force(`UPDATE "PrintJob" SET status = 'PRINTED', "printedAt" = now() WHERE "recordId" = $1`, [boxId])
      expect((await boxOf('omar', box.id)).bench.cartons[0]).toMatchObject({ marksPrintedBefore: true, oldLabelMayCome: false })
    })

    it('sent, failed and sent again by hand: it waits once more, so it can be taken back whole', { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId)
      await w.force(`UPDATE "PrintJob" SET status = 'FAILED', "sentAt" = now(), "relayJobId" = 'relay-3', "failedAt" = now(), "lastError" = 'No paper.' WHERE "recordId" = $1`, [boxId])
      const [job] = await jobsOf(boxId)
      const retried = await w.call('warehouse', 'POST', `/print/jobs/${job!.id}/retry`, { version: job!.version })
      expect(retried.status, retried.text).toBe(200)
      expect((await again(box.id, boxId)).bench.cartons[0]).toMatchObject({ marksPrintedBefore: false, oldLabelMayCome: false })
    })

    it("the courier's label is another label: it says nothing of ours, and stays at the printer", { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId)
      const [ours] = await jobsOf(boxId)
      const courier = newId()
      await w.force(
        `INSERT INTO "PrintJob" (id, "tenantId", "companyId", "siteId", "printerId", "recordType", "recordId", "payloadKind", "labelKind", "scanId", zpl, copies, status, "createdAt", "updatedAt")
         SELECT $1, "tenantId", "companyId", "siteId", "printerId", "recordType", "recordId", "payloadKind", "labelKind", 'SEED-TRACK-1', zpl, 1, 'PRINTED', now() + interval '1 minute', now() FROM "PrintJob" WHERE id = $2`,
        [courier, ours!.id],
      )
      expect((await boxOf('omar', box.id)).bench.cartons[0].marksJob).toMatchObject({ id: ours!.id, status: 'QUEUED' })
      await w.force(`UPDATE "PrintJob" SET status = 'QUEUED' WHERE id = $1`, [courier])
      await again(box.id, boxId)
      const after = new Map((await jobsOf(boxId)).map((job) => [job.id, job.status]))
      expect([after.get(ours!.id), after.get(courier)]).toEqual(['FAILED', 'QUEUED'])
    })

    const dueIn = async (shipmentId: string) => (await w.ok('omar', 'GET', '/floor/packing')).packed.find((row: Json) => row.shipmentId === shipmentId).labelsDue
    it('a label that never came is red in the list: failed, or a minute in a printer that is off', { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId)
      const job = (set: string) => w.force(`UPDATE "PrintJob" SET ${set} WHERE "recordId" = $1`, [boxId])
      expect(await dueIn(box.id)).toEqual([])
      await w.force(`UPDATE "Parcel" SET "marksPrintedAt" = "marksPrintedAt" - interval '3 minutes' WHERE id = $1`, [boxId])
      await job(`"createdAt" = "createdAt" - interval '2 minutes'`)
      expect(await dueIn(box.id)).toEqual([1])
      await job(`status = 'SENT', "sentAt" = now()`)
      expect(await dueIn(box.id)).toEqual([])
      await job(`status = 'FAILED', "failedAt" = now(), "lastError" = 'The printer is off.'`)
      expect(await dueIn(box.id)).toEqual([1])
      expect((await w.call('pia', 'POST', `/shipping/packing/${box.id}/cartons/marks/pdf`, { parcelIds: [boxId] })).status).toBe(200)
      expect(await dueIn(box.id)).toEqual([])
    })

    it('taken back while the worker hands it over: it never comes back to life; what the relay has may still come', { timeout: SLOW }, async () => {
      const handOver = (jobId: string, submit: () => Promise<{ relayJobId: string }>) =>
        dispatchJob({ relays: { relayFor: () => ({ kind: 'FAKE', submit }) } as never, files: (() => undefined) as never }, callerFor(w.h.database, systemContext(w.ids.tenant, 'dispatch-test')), jobId)
      const lost = await full()
      await close('pia', lost.box.id, lost.boxId, '3.2')
      const [first] = await jobsOf(lost.boxId)
      expect(await handOver(first!.id, async () => (await again(lost.box.id, lost.boxId), Promise.reject(new Error('The relay is down.'))))).toBe('skipped')
      expect((await jobsOf(lost.boxId))[0]).toMatchObject({ status: 'FAILED', lastError: expect.stringMatching(/^Taken back/) })
      expect((await boxOf('pia', lost.box.id)).bench.cartons[0]).toMatchObject({ marksPrintedBefore: false, oldLabelMayCome: false })

      const had = await full()
      await close('pia', had.box.id, had.boxId, '3.2')
      const [second] = await jobsOf(had.boxId)
      expect(await handOver(second!.id, async () => (await again(had.box.id, had.boxId), { relayJobId: 'relay-had-it' }))).toBe('skipped')
      expect((await jobsOf(had.boxId))[0]).toMatchObject({ status: 'FAILED', lastError: expect.stringMatching(/^Taken back/) })
      expect((await boxOf('pia', had.box.id)).bench.cartons[0]).toMatchObject({ marksPrintedBefore: true, oldLabelMayCome: true })
      // Closed with another weight: two come out, and the page says so.
      await close('pia', had.box.id, had.boxId, '2.4')
      const says = async () => (({ closed, oldLabelMayCome, oldLabelFirst }) => [closed, oldLabelMayCome, oldLabelFirst])((await boxOf('pia', had.box.id)).bench.cartons[0])
      expect(await says()).toEqual([true, true, true])
      // The new one is at another printer, or it did not print: "the last one is right" would be wrong.
      const [good] = await jobsOf(had.boxId)
      await w.force(`UPDATE "PrintJob" SET "printerId" = $2 WHERE id = $1`, [good!.id, newId()])
      expect(await says()).toEqual([true, true, false])
      await w.force(`UPDATE "PrintJob" SET "printerId" = (SELECT "printerId" FROM "PrintJob" WHERE id = $2), status = 'FAILED' WHERE id = $1`, [good!.id, second!.id])
      expect(await says()).toEqual([true, true, false])
    })

    it('two labels are said only when they differ, and a press that is sent again later takes nothing newer', { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId, '3')
      await w.force(`UPDATE "PrintJob" SET status = 'SENT', "sentAt" = now(), "relayJobId" = 'relay-2' WHERE "recordId" = $1`, [boxId])
      await w.ok('pia', 'POST', `/shipping/packing/${box.id}/cartons/marks/print`, { parcelIds: [boxId] }, 201)
      expect((await boxOf('pia', box.id)).bench.cartons[0]).toMatchObject({ marksCurrent: true, oldLabelMayCome: false })

      const open = () => w.call('pia', 'POST', `/floor/packing/${box.id}/boxes/${boxId}/open-again`, {}, 'open-again-once')
      expect((await open()).status).toBe(200)
      await close('pia', box.id, boxId, '2.4')
      await open()
      expect((await states(boxId)).at(-1)).toBe('QUEUED')
    })

    it('how old a job is comes from the server, never from the clock of a phone', { timeout: SLOW }, async () => {
      const { box, boxId } = await full()
      await close('pia', box.id, boxId)
      await w.force(`UPDATE "Parcel" SET "marksPrintedAt" = "marksPrintedAt" - interval '1 hour' WHERE id = $1`, [boxId])
      await w.force(`UPDATE "PrintJob" SET "createdAt" = "createdAt" - interval '10 minutes' WHERE "recordId" = $1`, [boxId])
      const { ageMs } = (await boxOf('omar', box.id)).bench.cartons[0].marksJob
      expect(ageMs).toBeGreaterThanOrEqual(600_000)
    })
  })

  it('nothing is left to do for a packer there: the boxes that need hands come first, also when it is mine', { timeout: SLOW }, async () => {
    const [full, begun] = [await w.order(1), await w.order(2)]
    const [waits, hands] = [await w.shipment(full, 1), await w.shipment(begun, 2)]
    await scan('pia', waits.id, full.baskets[0]!.code)
    const places = async () => {
      const list = (await w.ok('pia', 'GET', '/floor/packing')).toPack.map((row: Json) => row.shipmentId) as string[]
      return [list.indexOf(waits.id), list.indexOf(hands.id)] as const
    }
    const leaves = (day: string) => w.force(`UPDATE "SalesOrderLine" SET "promiseDate" = ${day} WHERE id = ANY($1::uuid[])`, [[full.lineId, begun.lineId]])
    await leaves('current_date + 3')
    const [before, other] = await places()
    expect(before).toBeLessThan(other)
    await w.force(`UPDATE "ComplianceDocument" SET "styleId" = $2 WHERE "styleId" = $1`, [w.ids.style, begun.workOrder.id])
    try {
      const [last, first] = await places()
      expect(first).toBeLessThan(last)
      // It leaves today: it does not sink, somebody has to ask for its paper now.
      await leaves('current_date')
      const [today, next] = await places()
      expect(today).toBeLessThan(next)
    } finally {
      await w.force(`UPDATE "ComplianceDocument" SET "styleId" = $1 WHERE "styleId" = $2`, [w.ids.style, begun.workOrder.id])
    }
  })
})
