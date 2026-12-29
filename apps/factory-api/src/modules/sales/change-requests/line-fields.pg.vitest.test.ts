import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { urgencyWorld, type UrgencyWorld } from '../../production/testing/urgency-world'

/**
 * s2-lines-tabs (session 2 PR 3 of the Owner round 2026-12-17, plan item 8; reviews 8 and 17), through the real app
 * (../../production/testing/urgency-world.ts: brand A, brand B, one-line orders of the harness's jacket, 50 × 2 and 52 × 2):
 *
 *   ask      a change asks a line's note, its material in words and its own address; they are one row of the line with no size; the
 *            database refuses them on any other row
 *   added    a change asked while one waits is added to it: one request waits, it holds everything asked, the older one is withdrawn and
 *            names it; a counter-offer is answered first
 *   accept   the note, material and address are written on the line, with no amendment when nothing else changes; the history says it
 *   office   an office change of a line with an open ask is a warning ("Save anyway"); the ask's "before" is the line as it is now
 *   status   the Status column of each line on both doors: confirmed, change asked (the values beside), refused with its reason
 *   wall     brand B finds nothing of it; a Designer reads but never asks
 *
 * Every name, address and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/change-requests`.
 */

let world: UrgencyWorld
const NS = 's2-line-fields'
type Json = Record<string, any>
type Office = Awaited<ReturnType<UrgencyWorld['officePerson']>>
type Portal = Awaited<ReturnType<UrgencyWorld['portalPerson']>>
let sales: Office
let salesB: Office
let priceHolder: Office
let buyerA: Portal
let buyerB: Portal
let designerA: Portal
const orders = {} as Record<'fields' | 'added' | 'office' | 'details' | 'status' | 'out' | 'whole', { orderId: string; number: string; lineId: string }>
const RIDER = { name: 'Rider 7', line1: 'Via Inventata 7', postalCode: '20100', city: 'Milano', country: 'IT' }

const admin = <R = Json>(sql: string, values: unknown[] = []) => world.admin<R>(sql, values)
const key = () => ({ headers: { 'idempotency-key': `s2-fields-${newId()}` } })
async function send(person: Office | Portal, method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const answer = method === 'GET' ? await person.browser.send('GET', url) : await person.browser.send('POST', url, body, key())
  return { status: answer.status, body: answer.body as Json }
}
const asks = (order: { orderId: string }) => `/portal/sales-orders/${order.orderId}/change-requests`
const lineOf = (lineId: string) => admin('SELECT "customerNote", "materialText", "shipTo", version FROM "SalesOrderLine" WHERE id = $1', [lineId]).then((rows) => rows[0]!)
const amendments = (orderId: string) => admin('SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1', [orderId]).then((rows) => rows.length)
const versionOf = (orderId: string) => admin<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId]).then((rows) => rows[0]!.version)

beforeAll(async () => {
  world = await urgencyWorld('s2_line_fields', NS)
  for (const name of ['fields', 'added', 'office', 'details', 'status', 'out', 'whole'] as const) orders[name] = await world.addOrder(world.ids.a, `LF-${name.toUpperCase()}`, '2027-03-01')
  sales = await world.officePerson('sonia.sales@s2-fields-office.example.com', 'sales')
  salesB = await world.officePerson('saul.sales@s2-fields-office.example.com', 'sales', [world.ids.b])
  // Sales sees no prices (roles/templates B-CP-011): a price is typed by a person who holds the price grain.
  priceHolder = await world.officePerson('olga.owner@s2-fields-office.example.com', 'owner')
  buyerA = await world.portalPerson('ada.buyer@s2-fields-alpha.example.com', world.ids.a, ['customer-buyer'])
  designerA = await world.portalPerson('dan.design@s2-fields-alpha.example.com', world.ids.a, ['customer-designer'])
  buyerB = await world.portalPerson('bea.buyer@s2-fields-beta.example.com', world.ids.b, ['customer-buyer'])
}, 600_000)
beforeEach(() => freshGuard(world.h))
afterAll(async () => {
  await world?.close()
})

describe('s2-lines-tabs: what a change asks of a line as a whole', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('asked, read by its own customer and the office only, accepted with no amendment; the line and the history say it', async () => {
    const { orderId, lineId } = orders.fields
    const body = { kind: 'CHANGE', lineFields: [{ lineId, note: 'Name on the back', materialText: 'Kangaroo', shipTo: RIDER }] }
    expect((await send(buyerB, 'POST', asks(orders.fields), body)).status).toBe(404)
    expect((await send(designerA, 'POST', asks(orders.fields), body)).status).toBe(403)
    const asked = await send(buyerA, 'POST', asks(orders.fields), body)
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const request = asked.body.request as Json
    expect(request).toMatchObject({ cells: [], addsToId: null, addedTo: null, lineFields: [{ lineId, note: { now: null, asked: 'Name on the back' }, materialText: { now: null, asked: 'Kangaroo' }, shipTo: { now: null, asked: RIDER, addressId: null } }] })
    expect((await send(designerA, 'GET', asks(orders.fields))).body.items).toHaveLength(1)
    expect((await send(buyerB, 'GET', asks(orders.fields))).status).toBe(404)
    expect((await send(salesB, 'GET', `/sales/change-requests/${request.id}`)).status).toBe(404)
    // The database: one row of the line with no size, its pieces as they are; never beside pieces.
    expect(await admin('SELECT size, "quantityBefore", quantity, note FROM "OrderChangeRequestLine" WHERE "requestId" = $1', [request.id])).toEqual([{ size: null, quantityBefore: 4, quantity: 4, note: 'Name on the back' }])
    await expect(admin('UPDATE "OrderChangeRequestLine" SET note = $2 WHERE "requestId" = $1', [request.id, 'other'])).rejects.toThrow()
    const record = await send(sales, 'GET', `/sales/change-requests/${request.id}`)
    expect(record.body.preview).toMatchObject({ ok: true, amendment: null })
    const before = await amendments(orderId)
    const accepted = await send(sales, 'POST', `/sales/change-requests/${request.id}/accept`, { version: request.version })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    expect(await lineOf(lineId)).toMatchObject({ customerNote: 'Name on the back', materialText: 'Kangaroo', shipTo: RIDER })
    expect(await amendments(orderId)).toBe(before)
    expect((await admin(`SELECT after FROM "AuditLog" WHERE action = 'orders.changeLineDetails' AND "recordId" = $1`, [orderId]))[0]!.after).toEqual({ lineId, seq: expect.any(Number), customerNote: 'Name on the back', materialText: 'Kangaroo', requestId: request.id })
    expect((await admin(`SELECT after FROM "AuditLog" WHERE action = 'orders.changeLineShipTo' AND "recordId" = $1`, [orderId]))[0]!.after).toMatchObject({ lineId, shipTo: RIDER, requestId: request.id })
    // The same again asks nothing: refused in words.
    expect((await send(buyerA, 'POST', asks(orders.fields), body)).status).toBe(400)
  })

  it('an address typed for the WHOLE order: one ask, read by its own brand only; the yes writes it on the order itself, and in no address book', async () => {
    const order = orders.whole
    const shipToOf = () => admin<{ shipTo: Json }>('SELECT "shipTo" FROM "SalesOrder" WHERE id = $1', [order.orderId]).then((rows) => rows[0]!.shipTo)
    const book = () => admin('SELECT id FROM "PartyAddress" WHERE "partyId" = $1', [world.ids.a]).then((rows) => rows.length)
    const [before, addresses] = [await shipToOf(), await book()]
    // A picked and a typed one together are refused in words.
    expect((await send(buyerA, 'POST', asks(order), { kind: 'CHANGE', shipTo: RIDER, shipToAddressId: newId() })).status).toBe(400)
    const asked = await send(buyerA, 'POST', asks(order), { kind: 'CHANGE', shipTo: RIDER })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    expect(asked.body.request).toMatchObject({ kind: 'CHANGE', status: 'OPEN', shipTo: { id: null, label: 'Rider 7, Via Inventata 7, 20100 Milano (IT)' }, lineFields: [] })
    const id = asked.body.request.id as string
    // Another change added to it keeps the address (one request waits).
    const more = await send(buyerA, 'POST', asks(order), { kind: 'CHANGE', lineFields: [{ lineId: order.lineId, note: 'Made-up: please ring first.' }] })
    expect(more.status, JSON.stringify(more.body)).toBe(201)
    expect(more.body.request).toMatchObject({ addsToId: id, shipTo: { id: null } })
    expect(more.body.request.shipTo.label).toContain('Rider 7')
    const open = more.body.request.id as string
    // The brand wall, and the office's own read.
    const other = await send(buyerB, 'GET', asks(order))
    expect(other.status).toBe(404)
    expect(JSON.stringify(other.body)).not.toContain('Inventata')
    const office = await send(sales, 'GET', `/sales/change-requests/${open}`)
    expect(office.body.request).toMatchObject({ shipTo: { id: null }, leftAlready: 0 })
    expect(await shipToOf()).toEqual(before)
    const accepted = await send(sales, 'POST', `/sales/change-requests/${open}/accept`, { version: office.body.request.version })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    expect(await shipToOf()).toEqual(RIDER)
    expect(await lineOf(order.lineId)).toMatchObject({ shipTo: null, customerNote: 'Made-up: please ring first.' })
    expect(await book()).toBe(addresses)
    expect(await amendments(order.orderId)).toBe(0)
    // The database: only on a change, never beside a picked address, never changed once written.
    await expect(admin('UPDATE "OrderChangeRequest" SET "shipToTyped" = NULL WHERE id = $1', [open])).rejects.toThrow()
  })

  it('a change asked while one waits is added to it: one waits, it holds both, the older one is withdrawn and names it', async () => {
    const { lineId } = orders.added
    const first = await send(buyerA, 'POST', asks(orders.added), { kind: 'CHANGE', cells: [{ lineId, size: '50', quantity: 5 }], lineFields: [{ lineId, note: 'First words' }], note: 'One.' })
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    const rules = await send(buyerA, 'GET', `${asks(orders.added)}/rules`)
    expect(rules.body).toMatchObject({ change: { possible: true }, cancel: { possible: false, code: 'OPEN_REQUEST' }, addsTo: { requestId: first.body.request.id } })
    const second = await send(buyerA, 'POST', asks(orders.added), { kind: 'CHANGE', cells: [{ lineId, size: '52', quantity: 3 }], lineFields: [{ lineId, note: 'Newer words', materialText: 'Kangaroo' }], note: 'Two.' })
    expect(second.status, JSON.stringify(second.body)).toBe(201)
    const both = second.body.request as Json
    expect(both).toMatchObject({ status: 'OPEN', addsToId: first.body.request.id, note: 'One.\nTwo.', lineFields: [{ note: { asked: 'Newer words' }, materialText: { asked: 'Kangaroo' } }] })
    expect((both.cells as Json[]).map((cell) => [cell.size, cell.before, cell.asked])).toEqual([['50', 2, 5], ['52', 2, 3]])
    const listed = (await send(buyerA, 'GET', asks(orders.added))).body.items as Json[]
    expect(listed.map((row) => [row.id, row.status, row.addedTo?.requestId ?? null])).toEqual([[both.id, 'OPEN', null], [first.body.request.id, 'WITHDRAWN', both.id]])
    // The withdrawn one is frozen, and no second change takes it in.
    await expect(admin(`UPDATE "OrderChangeRequest" SET status = 'OPEN', "withdrawnAt" = NULL WHERE id = $1`, [first.body.request.id])).rejects.toThrow()
    // A cancel is refused while the change waits, as before.
    expect((await send(buyerA, 'POST', asks(orders.added), { kind: 'CANCEL', reasonCode: 'LEAD_TIME' })).status).toBe(409)
    // Accepted as one: an amendment for the pieces, the words on the line.
    const accepted = await send(sales, 'POST', `/sales/change-requests/${both.id}/accept`, { version: both.version })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    expect(await admin('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size', [lineId])).toEqual([{ size: '50', quantity: 5 }, { size: '52', quantity: 3 }])
    expect(await lineOf(lineId)).toMatchObject({ customerNote: 'Newer words', materialText: 'Kangaroo' })
  })

  it('an office change of the line is a warning while the ask waits; saved anyway, the ask reads the line as it is now', async () => {
    const { orderId, lineId } = orders.office
    const asked = await send(buyerA, 'POST', asks(orders.office), { kind: 'CHANGE', cells: [{ lineId, size: '50', quantity: 6 }] })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const change = { version: await versionOf(orderId), reason: 'Made up: one more.', lines: [{ id: lineId, sizes: [{ size: '50', quantity: 3 }, { size: '52', quantity: 2 }] }] }
    const warned = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, change)
    expect(warned.status).toBe(409)
    expect(warned.body.error.issues).toEqual([{ path: 'override/LINE_HAS_OPEN_ASK', message: expect.stringContaining('the customer asked a change'), words: { en: expect.stringContaining('the customer asked a change'), it: expect.stringContaining('client') } }])
    const saved = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, { ...change, override: { reason: 'Agreed on the phone (made up).', codes: ['LINE_HAS_OPEN_ASK'] } })
    expect(saved.status, JSON.stringify(saved.body)).toBe(201)
    const waiting = ((await send(buyerA, 'GET', asks(orders.office))).body.items as Json[])[0]!
    expect(waiting).toMatchObject({ id: asked.body.request.id, status: 'OPEN', cells: [{ size: '50', before: 3, asked: 6 }] })
    // A price alone moves nothing the customer asked about: no warning.
    const priced = { version: await versionOf(orderId), reason: 'Made up: the price.', lines: [{ id: lineId, unitPrice: '199.00' }] }
    expect((await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, priced)).status).toBe(403)
    const price = await send(priceHolder, 'POST', `/sales/orders/${orderId}/amendments`, priced)
    expect(price.status, JSON.stringify(price.body)).toBe(201)
    // Typed in the grid: the office's hand price, as the Prices sheet says it (never a stale "agreed").
    expect(await admin('SELECT "unitPrice"::text AS price, "priceSource"::text AS source FROM "SalesOrderLine" WHERE id = $1', [lineId])).toEqual([{ price: expect.stringMatching(/^199/), source: 'HAND' }])
  })

  it('the Status column: each line\'s state for both doors with the values asked; refused keeps its reason; a Designer reads it, brand B nothing', async () => {
    const { orderId, lineId } = orders.status
    const office = async () => ((await send(sales, 'GET', `/sales/orders/${orderId}`)).body.order.lines as Json[]).find((line) => line.id === lineId)!
    const portal = async (person: Portal) => ((await send(person, 'GET', `/portal/sales-orders/${orderId}`)).body.lines as Json[]).find((line) => line.id === lineId)!
    expect((await office()).status).toMatchObject({ code: 'CONFIRMED', request: null, asked: null })
    const asked = await send(buyerA, 'POST', asks(orders.status), { kind: 'CHANGE', cells: [{ lineId, size: '50', quantity: 3 }], lineFields: [{ lineId, note: 'Zip on the left', shipTo: RIDER }] })
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const waits = { code: 'CHANGE_ASKED', request: { id: asked.body.request.id, kind: 'CHANGE', status: 'OPEN' }, reason: null, asked: { cancel: false, sizes: [{ size: '50', now: 2, asked: 3 }], colourway: null, note: { asked: 'Zip on the left' }, materialText: null, shipTo: { asked: RIDER, addressId: null } } }
    expect((await office()).status).toMatchObject(waits)
    expect((await portal(buyerA)).status).toMatchObject(waits)
    const designer = await portal(designerA)
    expect(designer.status).toMatchObject({ code: 'CHANGE_ASKED' })
    expect(designer).not.toHaveProperty('unitPrice')
    expect((await send(buyerB, 'GET', `/portal/sales-orders/${orderId}`)).status).toBe(404)
    const refused = await send(sales, 'POST', `/sales/change-requests/${asked.body.request.id}/refuse`, { version: asked.body.request.version, answer: 'The zips are sewn already (made up).' })
    expect(refused.status, JSON.stringify(refused.body)).toBe(200)
    expect((await portal(buyerA)).status).toMatchObject({ code: 'REFUSED', reason: 'The zips are sewn already (made up).', asked: null })
  })

  it('R6: a line an office change takes out counts in nothing the customer or Shipping reads; brand B finds nothing of it', async () => {
    const { orderId, number, lineId } = orders.out
    const extra = newId()
    // A second line as the first (made up, 4 pieces), as the order had it before.
    await world.replica([
      { sql: `INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(l, jsonb_build_object('id', $2::text, 'seq', 20))).* FROM "SalesOrderLine" l WHERE l.id = $1::uuid`, values: [lineId, extra] },
      { sql: `INSERT INTO "SalesOrderLineSize" SELECT (jsonb_populate_record(s, jsonb_build_object('id', gen_random_uuid()::text, 'lineId', $2::text))).* FROM "SalesOrderLineSize" s WHERE s."lineId" = $1::uuid`, values: [lineId, extra] },
      { sql: `UPDATE "SalesOrder" SET "netAmount" = 80000, "vatAmount" = 17600, "grossAmount" = 97600 WHERE id = $1`, values: [orderId] },
    ])
    const read = async () => {
      const record = (await send(buyerA, 'GET', `/portal/sales-orders/${orderId}`)).body
      const row = ((await send(buyerA, 'GET', '/portal/sales-orders')).body.items as Json[]).find((entry) => entry.id === orderId)!
      const check = (await send(buyerA, 'GET', `/portal/sales-orders/${orderId}/price-check`)).body
      const backorder = (await world.officeApp.inject({ method: 'GET', url: `/shipping/orders/${orderId}/backorder`, headers: { 'x-test-session': 'office.all' } })).json() as Json
      return { record, net: record.order.netAmount, gross: record.order.grossAmount, pieces: record.pieces.ordered, listed: row.pieces.ordered, listedNet: row.netAmount, checked: (check.lines as Json[]).length, toShip: (backorder.lines as Json[]).map((line) => line.lineId) }
    }
    expect(await read()).toMatchObject({ net: 80_000, pieces: 8, listed: 8, listedNet: 80_000, checked: 2, toShip: [lineId, extra] })
    const taken = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, { version: await versionOf(orderId), reason: 'Made up: four less.', lines: [{ id: lineId }] })
    expect(taken.status, JSON.stringify(taken.body)).toBe(201)
    const now = await read()
    expect(now).toMatchObject({ net: 40_000, gross: 48_800, pieces: 4, listed: 4, listedNet: 40_000, checked: 1, toShip: [lineId] })
    // Shown still, with its mark and no money.
    expect((now.record.lines as Json[]).find((line) => line.id === extra)).toMatchObject({ takenOut: true, netAmount: 0, closedShort: { quantity: 4 } })
    expect(((await send(sales, 'GET', `/sales/orders?q=${number}`)).body.orders as Json[])[0]).toMatchObject({ lineCount: 1, units: 4 })
    // No new work order makes it: as unknown as a deleted line.
    const made = await world.officeApp.inject({ method: 'POST', url: '/production/work-orders', headers: { 'x-test-session': 'office.all', 'idempotency-key': newId() }, payload: { lines: [{ salesOrderLineId: extra }] } })
    expect(made.statusCode, made.body).toBe(404)
    expect((await send(buyerB, 'GET', `/portal/sales-orders/${orderId}`)).status).toBe(404)
    const back = await send(sales, 'POST', `/sales/orders/${orderId}/reopen-lines`, { version: await versionOf(orderId), lineIds: [extra] })
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(await read()).toMatchObject({ net: 80_000, gross: 97_600, pieces: 8, listed: 8, checked: 2 })
  })

  it('the office writes a line\'s note and address with no amendment; another customer\'s address is not found', async () => {
    const { orderId, lineId } = orders.details
    const before = await amendments(orderId)
    const saved = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, { version: await versionOf(orderId), lineDetails: [{ lineId, customerNote: 'Said on the phone', shipTo: RIDER }] })
    expect(saved.status, JSON.stringify(saved.body)).toBe(201)
    expect(saved.body.amendment).toBeNull()
    expect(await lineOf(lineId)).toMatchObject({ customerNote: 'Said on the phone', shipTo: RIDER })
    // The same once more changes nothing: said in words (the review and the save), nothing written.
    const same = { version: await versionOf(orderId), lineDetails: [{ lineId, customerNote: ' Said on the phone ', shipTo: RIDER }] }
    const twice = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, same)
    expect(twice.status).toBe(400)
    expect(twice.body.error.issues).toMatchObject([{ path: 'body/lineDetails', message: 'Nothing changes: the order already looks like this.' }])
    expect(await versionOf(orderId)).toBe(same.version)
    // The shipping step reads where the line goes (no shipment is split by it).
    const backorder = await world.officeApp.inject({ method: 'GET', url: `/shipping/orders/${orderId}/backorder`, headers: { 'x-test-session': 'office.all' } })
    expect(backorder.statusCode, backorder.body).toBe(200)
    expect((backorder.json().lines as Json[]).find((line) => line.lineId === lineId)!.shipTo).toEqual(RIDER)
    const cleared = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, { version: await versionOf(orderId), lineDetails: [{ lineId, shipTo: null }] })
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(201)
    expect(await lineOf(lineId)).toMatchObject({ customerNote: 'Said on the phone', shipTo: null })
    expect(await amendments(orderId)).toBe(before)
    const other = await admin<{ id: string }>(`SELECT id::text AS id FROM "PartyAddress" WHERE "partyId" = $1 LIMIT 1`, [world.ids.b])
    const refused = await send(sales, 'POST', `/sales/orders/${orderId}/amendments`, { version: await versionOf(orderId), lineDetails: [{ lineId, shipToAddressId: other[0]?.id ?? newId() }] })
    expect(refused.status).toBe(400)
    expect(refused.body.error.issues[0]).toMatchObject({ path: 'body/lineDetails/0/shipToAddressId', message: 'Not an active delivery address of this customer.' })
  })
})
