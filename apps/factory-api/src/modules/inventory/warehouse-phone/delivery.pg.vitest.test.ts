import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { A, RACK, warehouseWorld, ZIP, type Json, type WarehouseWorld } from './testing/world'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/** A delivery at the door on a person's own phone: the app's real routes on a throwaway PostgreSQL 17 database, the world of ./testing/world. */

let w: WarehouseWorld
const at = (orderId: string) => `/inventory/warehouse-phone/deliveries/${orderId}`
const read = (orderId: string, session = 'phone') => w.ok(session, 'GET', at(orderId))
const faultsOf = (receiptId: string) => w.admin<{ kind: string; quantity: string; note: string | null; status: string }>(`SELECT kind::text AS kind, quantity::text AS quantity, note, status::text AS status FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1 ORDER BY seq`, [receiptId])
const back = (receiptId: string, session = 'phone', key?: string) => w.call(session, 'POST', `/inventory/warehouse-phone/deliveries/received/${receiptId}/back`, {}, key)
/** "All is here": what the page sends when nobody changed a number. */
const all = (page: Json): Json => ({ version: page.order.version, lines: page.lines.map((line: Json) => (line.tracking === 'HIDE' ? { purchaseOrderLineId: line.id, sum: { area: line.open, hides: line.hides ?? 1 } } : { purchaseOrderLineId: line.id, came: line.open })) })
const statusOf = async (orderId: string) => (await w.admin<{ s: string }>('SELECT status::text AS s FROM "PurchaseOrder" WHERE id = $1', [orderId]))[0]!.s
const lying = async (itemId: string, locationId: string) => Number((await w.admin<{ q: string }>(`SELECT coalesce(sum(CASE WHEN "toLocationId" = $2 THEN "baseQuantity" ELSE 0 END) - sum(CASE WHEN "fromLocationId" = $2 THEN "baseQuantity" ELSE 0 END), 0)::text AS q FROM "StockMove" WHERE "itemId" = $1`, [itemId, locationId]))[0]!.q)
const refusal = (response: { json(): Json }) => ((response.json().error.issues ?? []) as Json[]).map((issue) => issue.path)

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-16T09:00:00.000Z'), shouldAdvanceTime: true })
  w = await warehouseWorld('warehouse_door')
  await w.adjust(RACK, '1')
}, 900_000)

afterAll(async () => {
  await w?.close()
  vi.useRealTimers()
}, 60_000)

describe('a delivery at the door', { timeout: 120_000 }, () => {
  it('stands on the list today or late, not one of another day; the page has the numbers of the order and no price', async () => {
    const today = await w.makeOrder([{ itemId: ZIP, quantity: '200', uom: 'PCS' }])
    const late = await w.makeOrder([{ itemId: ZIP, quantity: '5', uom: 'PCS' }], '2026-11-12')
    const before = (await w.home()).comesIn.later as number
    await w.makeOrder([{ itemId: ZIP, quantity: '7', uom: 'PCS' }], '2026-12-24')
    const { comesIn } = await w.home()
    expect(comesIn.rows.find((row: Json) => row.id === today.id)).toMatchObject({ number: today.number, late: false, things: 1 })
    expect(comesIn.rows.find((row: Json) => row.id === late.id)).toMatchObject({ late: true })
    expect(comesIn.later).toBe(before + 1)
    const page = await read(today.id)
    expect(page).toMatchObject({ closed: false, lines: [{ name: 'Seed zip black, 60 cm', open: '200.0000', uom: 'PCS' }] })
    expect(JSON.stringify(page)).not.toMatch(/price|cost|amount|currency/i)
  })

  it('"All is here": in stock, what has no label at its usual place, the rest at the door; sent twice under one key it came once', async () => {
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '200', uom: 'PCS' }, { itemId: A.lining, colourId: A.liningGRY, quantity: '40', uom: 'M' }])
    const page = await read(order.id)
    const [rack, dock] = [await lying(ZIP, RACK), await lying(A.lining, A.dock)]
    const first = await w.ok('phone', 'POST', at(order.id), all(page), 201, 'all-here')
    expect(first).toMatchObject({ things: 2, atDoor: 1, waiting: null, onHold: [], missing: [] })
    // Where the books say it lies is where the person puts it; what gets no label has a number to write on it.
    const code = async (id: string) => (await w.admin<{ code: string }>('SELECT code FROM "Location" WHERE id = $1', [id]))[0]!.code
    expect(first.placed).toEqual([{ name: 'Seed zip black, 60 cm', quantity: '200.0000', uom: 'PCS', place: await code(RACK) }])
    const [lot] = await w.admin<{ code: string }>(`SELECT l.code FROM "Lot" l JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE r."receiptId" = $1`, [first.receiptId])
    expect(first.toMark).toEqual([{ name: expect.stringContaining('Seed mesh lining'), code: lot!.code, place: await code(A.dock) }])
    const again = await w.ok('phone', 'POST', at(order.id), all(page), 201, 'all-here')
    expect(again.receiptId).toBe(first.receiptId)
    expect([await lying(ZIP, RACK), await lying(A.lining, A.dock)]).toEqual([rack + 200, dock + 40])
    expect(await statusOf(order.id)).toBe('RECEIVED')
    expect((await w.home()).comesIn.rows.some((row: Json) => row.id === order.id)).toBe(false)
    expect((await read(order.id)).closed).toBe(true)
  })

  it('less came, and a part is bad: the order stays open for the rest, the bad part is on hold and nobody can give it', async () => {
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '10', uom: 'PCS' }, { itemId: A.lining, colourId: A.liningGRY, quantity: '30', uom: 'M' }])
    const page = await read(order.id)
    const [zip, lining] = page.lines as Json[]
    const holdBefore = await lying(ZIP, A.hold)
    const answer = await w.ok('phone', 'POST', at(order.id), { version: page.order.version, lines: [{ purchaseOrderLineId: zip!.id, came: '7', notGood: { fault: 'BROKEN', quantity: '2' } }, { purchaseOrderLineId: lining!.id, came: '30', notGood: { fault: 'WRONG_COLOUR', quantity: '10', word: 'too dark' } }] })
    expect(answer.missing).toEqual([expect.objectContaining({ quantity: '3.0000', uom: 'PCS' })])
    expect(answer.onHold.map((part: Json) => part.quantity)).toEqual(['2.0000', '10.0000'])
    expect(answer.placed).toEqual([expect.objectContaining({ quantity: '5.0000' })])
    expect(answer.toMark).toHaveLength(2)
    expect(await lying(ZIP, A.hold)).toBe(holdBefore + 2)
    expect(await statusOf(order.id)).toBe('PARTLY_RECEIVED')
    expect((await read(order.id)).lines).toEqual([expect.objectContaining({ id: zip!.id, open: '3.0000' })])
    const lots = await w.admin<{ status: string; note: string | null }>(`SELECT l."qualityStatus"::text AS status, l."qualityNote" AS note FROM "Lot" l JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE r."receiptId" = $1 ORDER BY l.code`, [answer.receiptId])
    expect(lots.filter((lot) => lot.status === 'QUARANTINE' && lot.note?.includes('too dark'))).toHaveLength(1)
    // What is wrong stands on the receipt with its fault: the office's Deliveries page reads it there.
    expect(answer.faultsWritten).toBe(true)
    expect(await faultsOf(answer.receiptId)).toEqual([{ kind: 'DAMAGED', quantity: '2.0000', note: null, status: 'OPEN' }, { kind: 'WRONG_COLOUR', quantity: '10.0000', note: 'too dark', status: 'OPEN' }])
    // Taken back: nothing about goods that are not here stays open.
    expect((await back(answer.receiptId)).statusCode).toBe(200)
    expect((await faultsOf(answer.receiptId)).map((row) => row.status)).toEqual(['CLOSED', 'CLOSED'])
  })

  it('what is not good stands on the receipt itself, so Deliveries shows it also when the fault was not written apart', async () => {
    const broken = async () => {
      const order = await w.makeOrder([{ itemId: ZIP, quantity: '12', uom: 'PCS' }])
      const page = await read(order.id)
      return (await w.ok('phone', 'POST', at(order.id), { version: page.order.version, lines: [{ purchaseOrderLineId: page.lines[0].id, came: '12', notGood: { fault: 'BROKEN', quantity: '3', word: 'teeth missing' } }] })).receiptId as string
    }
    const inOffice = async (receiptId: string) => ((await w.ok('office', 'GET', '/inventory/deliveries')).came as Json[]).find((row) => row.receiptId === receiptId)
    // The server stopped between the two steps: the receipt alone says it.
    const alone = await broken()
    await w.admin(`DELETE FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [alone])
    expect(await inOffice(alone)).toMatchObject({ state: 'NOT_GOOD', notGood: 1 })
    const [line] = await w.admin<{ note: string }>(`SELECT note FROM "GoodsReceiptLine" WHERE "receiptId" = $1`, [alone])
    expect(line!.note).toMatch(/teeth missing \((3 pcs|3 pz)\)$/)
    // Only the app's own mark counts, never words: a note a person typed on a line says nothing.
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '5', uom: 'PCS' }])
    const good = (await w.ok('phone', 'POST', at(order.id), all(await read(order.id)))).receiptId as string
    expect(await inOffice(good)).toMatchObject({ state: 'IN_STOCK', notGood: 0 })
    expect(await w.admin(`SELECT "reasonCode" AS mark FROM "StockMove" m JOIN "GoodsReceiptLine" r ON r.id = m."receiptLineId" WHERE r."receiptId" = $1 ORDER BY 1`, [alone])).toEqual([{ mark: 'DELIVERY_NOT_GOOD' }, { mark: null }])
    // The floor reads no note of a line.
    expect(JSON.stringify(await w.home())).not.toContain('teeth missing')
    // Written apart and settled by the office: it is not shown as open again because of the note.
    const settled = await broken()
    expect(await inOffice(settled)).toMatchObject({ state: 'NOT_GOOD', notGood: 1 })
    await w.admin(`UPDATE "ReceiptDiscrepancy" SET status = 'CLOSED', "closedAt" = now(), "resolutionNote" = 'Made-up: a credit note' WHERE "receiptId" = $1`, [settled])
    expect(await inOffice(settled)).toMatchObject({ state: 'IN_STOCK', notGood: 0 })
    // Written by mistake and deleted by the office: nothing is wrong any more, although the mark stays on the move.
    const mistaken = await broken()
    const [fault] = await w.admin<{ id: string; version: number }>(`SELECT id, version FROM "ReceiptDiscrepancy" WHERE "receiptId" = $1`, [mistaken])
    await w.ok('settler', 'DELETE', `/inventory/receipts/${mistaken}/discrepancies/${fault!.id}?version=${fault!.version}`)
    expect(await inOffice(mistaken)).toMatchObject({ state: 'IN_STOCK', notGood: 0 })
  })

  it('more came than was ordered: nothing is taken in, and the answer says why by its code', async () => {
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '10', uom: 'PCS' }])
    const page = await read(order.id)
    const before = await lying(ZIP, RACK)
    const more = await w.call('phone', 'POST', at(order.id), { version: page.order.version, lines: [{ purchaseOrderLineId: page.lines[0].id, came: '14' }] })
    expect([more.statusCode, refusal(more)]).toEqual([409, ['refusal/MORE']])
    expect(await lying(ZIP, RACK)).toBe(before)
    // The order is as it was: what was ordered goes in with the same page.
    expect((await w.ok('phone', 'POST', at(order.id), all(page))).things).toBe(1)
  })

  it('leather: so many hides and the area of all; each hide has its own tag and says that it was not measured', async () => {
    const order = await w.makeOrder([{ itemId: A.leather, colourId: A.leatherBLK, quantity: '200', uom: 'FT2', estimatedHides: 4, crVi: true }])
    const page = await read(order.id)
    expect(page.lines[0]).toMatchObject({ tracking: 'HIDE', open: '200.0000', hides: 4 })
    const answer = await w.ok('phone', 'POST', at(order.id), all(page))
    // It waits for its test: it is at the hold place by itself, and nothing of it is said to lie at the door.
    expect(answer).toMatchObject({ atDoor: 0, waiting: { things: 1, place: expect.any(String) } })
    const places = await w.admin<{ kind: string }>(`SELECT DISTINCT p.kind::text AS kind FROM "StockMove" m JOIN "Location" p ON p.id = m."toLocationId" JOIN "GoodsReceiptLine" r ON r.id = m."receiptLineId" WHERE r."receiptId" = $1`, [answer.receiptId])
    expect(places).toEqual([{ kind: 'QUARANTINE' }])
    const hides = await w.admin<{ area: string; defects: string | null }>(`SELECT h.area::text AS area, h.defects FROM "Hide" h JOIN "Lot" l ON l.id = h."lotId" JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE r."receiptId" = $1`, [answer.receiptId])
    expect(hides).toHaveLength(4)
    expect(hides.every((hide) => hide.defects !== null)).toBe(true)
    // Who brought it in knows it is here: the list says that it waits for Quality, not that it is missing.
    const needs = (await w.home()).give.rows.flatMap((row: Json) => row.missing as Json[])
    const leather = needs.filter((thing: Json) => thing.itemId === A.leather && thing.colour === 'Black')
    expect(leather.length).toBeGreaterThan(0)
    expect(leather.every((thing: Json) => thing.waitsForQuality)).toBe(true)
  })

  it('a roll gets its label at the door, once, with the number its scan is asked for; then nobody writes it by hand', async () => {
    await w.admin(
      `INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES (gen_random_uuid(), $1, $2, $3, 'LBL-W', 'Made-up tag printer', 'LABEL_ZPL', 'FAKE', 'made-up-printer:9100', 203, 100, 100)`,
      [A.tenant, A.companyA, A.siteA1],
    )
    try {
      const order = await w.makeOrder([{ itemId: ZIP, quantity: '3', uom: 'PCS' }, { itemId: A.lining, colourId: A.liningGRY, quantity: '7.5', uom: 'M' }])
      const page = await read(order.id)
      const answer = await w.ok('printing', 'POST', at(order.id), all(page), 201, 'with-label')
      expect(answer).toMatchObject({ labels: 1, toMark: [] })
      await w.ok('printing', 'POST', at(order.id), all(page), 201, 'with-label')
      const jobs = await w.admin<{ scan: string; code: string; zpl: string }>(`SELECT j."scanId" AS scan, l.code, j.zpl FROM "PrintJob" j JOIN "Lot" l ON l.id = j."recordId" JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE r."receiptId" = $1`, [answer.receiptId])
      expect(jobs).toHaveLength(1)
      expect(jobs[0]!.scan).toBe(jobs[0]!.code)
      for (const said of [jobs[0]!.code, 'Seed mesh lining', '7,5 m']) expect(jobs[0]!.zpl).toContain(said)
    } finally {
      await w.admin(`UPDATE "Printer" SET status = 'ARCHIVED' WHERE code = 'LBL-W'`)
    }
  })

  it('two people press at the same moment: one takes it in, the other reads that it changed', async () => {
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '50', uom: 'PCS' }])
    const page = await read(order.id)
    const rack = await lying(ZIP, RACK)
    const both = await Promise.all(['phone', 'second'].map((who) => w.call(who, 'POST', at(order.id), all(page))))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([201, 409])
    expect(await lying(ZIP, RACK)).toBe(rack + 50)
  })

  it('never more than the order allows', async () => {
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '10', uom: 'PCS' }])
    const page = await read(order.id)
    expect((await w.call('phone', 'POST', at(order.id), { version: page.order.version, lines: [{ purchaseOrderLineId: page.lines[0].id, came: '25' }] })).statusCode).toBe(409)
    expect(await statusOf(order.id)).toBe('CONFIRMED')
  })

  it('REFUSED: another site, another company, a person who receives nothing, the office', async () => {
    const order = await w.makeOrder([{ itemId: ZIP, quantity: '10', uom: 'PCS' }])
    const page = await read(order.id)
    for (const [who, status] of [['otherSite', 404], ['otherTenant', 404], ['sewer', 403], ['office', 403]] as const) {
      expect((await w.call(who, 'GET', at(order.id))).statusCode, who).toBe(status)
      expect((await w.call(who, 'POST', at(order.id), all(page))).statusCode, who).toBe(status)
    }
  })
})

describe('Undo of a delivery', { timeout: 120_000 }, () => {
  const taken = async (lines: Parameters<WarehouseWorld['makeOrder']>[0]) => {
    const order = await w.makeOrder(lines)
    return { order, answer: await w.ok('phone', 'POST', at(order.id), all(await read(order.id))) }
  }

  it('who took it in takes it back: nothing of it is in stock, the order waits again; pressed twice it goes back once', async () => {
    const rack = await lying(ZIP, RACK)
    const { order, answer } = await taken([{ itemId: ZIP, quantity: '20', uom: 'PCS' }, { itemId: A.lining, colourId: A.liningGRY, quantity: '12', uom: 'M' }])
    expect((await back(answer.receiptId, 'phone', 'undo-press-1')).statusCode).toBe(200)
    expect((await back(answer.receiptId, 'phone', 'undo-press-1')).statusCode).toBe(200)
    expect(await lying(ZIP, RACK)).toBe(rack)
    expect(await statusOf(order.id)).toBe('CONFIRMED')
    // Another press after it: said in words, and nothing moves.
    const more = await back(answer.receiptId)
    expect([more.statusCode, refusal(more)]).toEqual([409, ['refusal/CHANGED']])
    // Forward again.
    const page = await read(order.id)
    await w.ok('phone', 'POST', at(order.id), all(page))
    expect(await lying(ZIP, RACK)).toBe(rack + 20)
  })

  it('never by somebody else, never by another site, and not when the minutes are over', async () => {
    const { answer } = await taken([{ itemId: ZIP, quantity: '4', uom: 'PCS' }])
    const other = await back(answer.receiptId, 'second')
    expect([other.statusCode, refusal(other)]).toEqual([409, ['refusal/NOT_YOURS']])
    expect((await back(answer.receiptId, 'otherSite')).statusCode).toBe(404)
    vi.setSystemTime(new Date(Date.now() + 6 * 60_000))
    const late = await back(answer.receiptId)
    expect([late.statusCode, refusal(late)]).toEqual([409, ['refusal/TOO_LATE']])
  })

  it('a part was moved already: nothing goes back, and the answer names the part and where it is', async () => {
    const { order, answer } = await taken([{ itemId: A.lining, colourId: A.liningGRY, quantity: '15', uom: 'M' }])
    const [lot] = await w.admin<{ code: string }>(`SELECT l.code FROM "Lot" l JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE r."receiptId" = $1`, [answer.receiptId])
    await w.ok('phone', 'POST', '/inventory/putaway', { code: lot!.code, placeCode: 'A3-2', quantity: '15' })
    const response = await back(answer.receiptId)
    expect(response.statusCode).toBe(409)
    const issues = response.json().error.issues as Json[]
    expect(issues.map((issue) => issue.path)).toEqual(['refusal/USED', 'facts/things'])
    expect(issues[1]!.message).toContain(lot!.code)
    expect(issues[1]!.message).toContain('A3-2')
    expect(await statusOf(order.id)).toBe('RECEIVED')
  })
})
