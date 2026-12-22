import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { askOf, packagesWorld, type Json, type World } from './testing/world'

/**
 * A package whose pieces lie in boxes, or on more than one shipment, on the local stack. Two orders of the customer with different Incoterms
 * travel apart, so a package with pieces of both has two shipments. World: ./testing/world.ts. Each case makes a package of its own. Run with
 * `node scripts/factory/run-pg-tests.mjs packages/packages.boxes`.
 *
 *   packing table   a first piece lies in the box: its proposal is still taken, also when another box of the package left
 *   undone          the customer never reads an answer the office took back at once
 *   price           what the live shipments charge together is the agreed price: after a box left, a swap, an undo, an emptied shipment, a split, a merge
 */

const NS = 'packages-boxes'
const PRICE = 2400
let world: World

const portal = async (method: 'get' | 'post' | 'put', url: string, body?: unknown, status = 200): Promise<Json> => {
  const answer = method === 'get' ? await world.people.buyer.get(url) : await world.people.buyer[method](url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const office = async (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> => {
  const answer = await world.office('answerer', method, url, body)
  expect(answer.status, answer.text).toBe(status)
  return answer.body
}
const floor = async (method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> => {
  const answer = await world.floor('pia', method, url, body)
  expect(answer.status, answer.text).toBe(status)
  return answer.body
}
const live = (packageId: string) => world.admin<Json>(`SELECT s.id::text AS id, s.version, s.status::text AS status, s."freightCharge" AS charge, s."freightBasis"::text AS basis, (SELECT coalesce(sum(l.quantity), 0)::int FROM "ShipmentLine" l WHERE l."shipmentId" = s.id) AS pieces FROM "Shipment" s WHERE s."packageId" = $1 AND s.status <> 'CANCELLED' ORDER BY s.id`, [packageId])
/** What the customer is billed for the transport: every shipment's freight becomes a line of the invoice. */
const charged = async (packageId: string): Promise<number> => (await live(packageId)).reduce((sum, shipment) => sum + ((shipment.charge as number | null) ?? 0), 0)
const cardOf = async (packageId: string): Promise<Json> => (await office('GET', `/shipping/packages/${packageId}`)).package
const lineOf = (pack: Json, order: string, size = '52'): Json => (pack.lines as Json[]).find((line) => (line.piece?.salesOrderLineId ?? line.salesOrderLineId) === order && (line.piece?.sizeKey ?? line.sizeKey) === size)!
const asInput = (line: Json): Json => ({ lineId: line.lineId, answer: line.answer, keeps: line.keeps, instead: line.instead ? { salesOrderLineId: line.instead.piece.salesOrderLineId, size: line.instead.piece.sizeKey, quantity: line.instead.quantity } : null, waitUntil: line.waitUntil, offers: [] })

/** A package the customer asked for and the office said yes to. */
async function agreed(lines: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]): Promise<string> {
  const { package: pack } = await portal('post', '/portal/packages', askOf(lines, { shownPrice: PRICE }), 201)
  const { package: yes } = await office('POST', `/shipping/packages/${pack.id}/yes`, {})
  expect(yes.state).toBe('CONFIRMED')
  return pack.id as string
}
/** Pieces of a shipment's first loose line lie in a new box. */
async function box(shipmentId: string, pieces: number): Promise<void> {
  const { parcelId } = await office('POST', `/shipping/packing/${shipmentId}/parcels`, {}, 201)
  const [line] = await world.admin<{ id: string }>(`SELECT id::text AS id FROM "ShipmentLine" WHERE "shipmentId" = $1 AND "parcelId" IS NULL ORDER BY id LIMIT 1`, [shipmentId])
  await office('PUT', `/shipping/packing/${shipmentId}/lines/${line!.id}/parcel`, { parcelId, quantity: pieces })
}
const leave = (shipmentId: string) => world.force(`UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now(), "carrierName" = 'Seed Express' WHERE id = $1`, [shipmentId])
let one: string
let two: string
let red: string

beforeAll(async () => {
  world = await packagesWorld(NS)
  one = world.lines.so2.BLK
  two = world.lines.alpha2.BLK
  red = world.lines.so2.RED
  // Enough pieces for every case, and two orders that never travel on one shipment.
  await world.force(`UPDATE "SalesOrderLineSize" SET quantity = 40 WHERE "lineId" = ANY($1::uuid[])`, [[one, two, red]])
  await world.force(`UPDATE "WorkOrderSize" SET quantity = 40 WHERE "salesOrderLineId" = ANY($1::uuid[])`, [[one, two, red]])
  await world.force(`UPDATE "SalesOrder" SET incoterm = 'EXW' WHERE id = $1`, [world.orders.alpha2])
  await world.release(one, '52', 20)
  await world.release(two, '52', 20)
  await world.release(red, '52', 20)
  await office('PUT', '/shipping/package-rules', { companyId: world.companyId, portalOn: true, payer: 'CUSTOMER', transportPrice: PRICE, justTell: true })
}, 300_000)

beforeEach(() => {
  freshGuard(world.h)
})
afterAll(async () => {
  useAbuseGuard(undefined)
  await world?.close()
})

describe('packages in boxes', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the packing table proposes while a first piece lies in the box: the office takes it, Undo, the customer says yes, Undo', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 3 }])
    const [draft] = await live(id)
    await box(draft!.id, 2)
    expect((await cardOf(id)).stage).toBe('PACKING')
    const bench = ((await floor('GET', '/floor/packages')).packages as Json[]).find((entry) => entry.id === id)!
    await floor('POST', `/floor/packages/${id}/propose`, { lineId: bench.lines[0].id, answer: 'REPLACED', quantity: 1, instead: { salesOrderLineId: red, size: '52' }, words: 'It has a stain.' })
    const card = await cardOf(id)
    expect(card.may.change).toBe(true)
    // "Do it so": another colour needs the customer's yes.
    const lines = (card.proposal.lines as Json[]).map(asInput)
    const { package: sent } = await office('POST', `/shipping/packages/${id}/change`, { lines })
    expect(sent.state).toBe('CHANGED')
    const { package: undone } = await office('POST', `/shipping/packages/${id}/undo`, { stepId: sent.steps.at(-1).id })
    expect([undone.state, undone.proposal?.words]).toEqual(['CONFIRMED', 'It has a stain.'])
    await office('POST', `/shipping/packages/${id}/change`, { lines })
    const { package: yes } = await portal('post', `/portal/packages/${id}/answer`, { picks: [] })
    expect(yes.state).toBe('CONFIRMED')
    // The two pieces stay in their box; the third is the other colour now.
    const pieces = await world.admin<Json>(`SELECT l."salesOrderLineId"::text AS line, l."parcelId" IS NOT NULL AS boxed, l.quantity FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId" WHERE s."packageId" = $1 AND s.status <> 'CANCELLED' ORDER BY boxed DESC`, [id])
    expect(pieces).toEqual([{ line: one, boxed: true, quantity: 2 }, { line: red, boxed: false, quantity: 1 }])
    const { package: back } = await portal('post', `/portal/packages/${id}/undo`, { stepId: yes.steps.at(-1).id })
    expect(back.state).toBe('CHANGED')
    // While the customer is asked again its shipment is as both agreed before: three of the first colour.
    expect((await live(id)).map((shipment) => shipment.pieces)).toEqual([3])
    expect(await charged(id)).toBe(PRICE)
  })

  it('one box of the package left: a proposal for the other box is still taken', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 2 }])
    const [first, second] = await live(id)
    expect([first!.pieces, second!.pieces]).toEqual([1, 2])
    await leave(first!.id)
    const bench = ((await floor('GET', '/floor/packages')).packages as Json[]).find((entry) => entry.id === id)!
    const line = lineOf(bench, two)
    await floor('POST', `/floor/packages/${id}/propose`, { lineId: line.id, answer: 'LEFT_OUT', quantity: 1, instead: null, words: null })
    const card = await cardOf(id)
    // "Just tell": to go without one piece needs no yes here.
    const { package: done } = await office('POST', `/shipping/packages/${id}/change`, { lines: (card.proposal.lines as Json[]).map(asInput) })
    expect([done.state, done.proposal]).toEqual(['CONFIRMED', null])
    expect((await live(id)).map((shipment) => shipment.pieces)).toEqual([1, 1])
    // What left has its address and courier: they can not change for it any more.
    const moved = await world.office('answerer', 'POST', `/shipping/packages/${id}/change`, { courier: { kind: 'COLLECTS', name: null } })
    expect([moved.status, moved.body.error?.issues?.[0]?.path]).toEqual([409, 'refusal/LEFT'])
    expect(await charged(id)).toBe(PRICE)
  })

  it('a yes the customer took back at once is no agreement: the price it had said yes to is not taken for agreed', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }])
    const { package: sent } = await office('POST', `/shipping/packages/${id}/change`, { transportPrice: 3000 })
    expect(sent.state).toBe('CHANGED')
    const { package: yes } = await portal('post', `/portal/packages/${id}/answer`, { picks: [] })
    expect([yes.transport.price, await charged(id)]).toEqual([3000, 3000])
    await portal('post', `/portal/packages/${id}/undo`, { stepId: yes.steps.at(-1).id })
    expect(await charged(id)).toBe(PRICE)
    // The office takes its question back: the package is as both agreed before it, never with the price of the undone yes.
    const { package: back } = await office('POST', `/shipping/packages/${id}/take-back`, {})
    expect([back.state, back.transport.price]).toEqual(['CONFIRMED', PRICE])
    expect(await charged(id)).toBe(PRICE)
  })

  it('a No the office took back at once is never read by the customer', async () => {
    const { package: pack } = await portal('post', '/portal/packages', askOf([{ salesOrderLineId: one, size: '52', quantity: 1 }], { shownPrice: PRICE }), 201)
    const { package: no } = await office('POST', `/shipping/packages/${pack.id}/no`, { code: 'NOT_PAID' })
    await office('POST', `/shipping/packages/${pack.id}/undo`, { stepId: no.steps.at(-1).id })
    const read = (await portal('get', `/portal/packages/${pack.id}`)).package
    expect((read.steps as Json[]).map((step) => step.kind)).toEqual(['ASKED'])
    // The office reads all of it.
    expect((await cardOf(pack.id)).steps.map((step: Json) => step.kind)).toEqual(['ASKED', 'NO', 'UNDONE'])
    await portal('post', `/portal/packages/${pack.id}/take-back`, {})
  })
})

describe('the transport is charged once, whatever happens to the shipments', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one of two pieces in the second box is swapped and put back, after the first box left', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 2 }])
    const [first] = await live(id)
    await leave(first!.id)
    const bench = ((await floor('GET', '/floor/packages')).packages as Json[]).find((entry) => entry.id === id)!
    const { package: swapped } = await floor('POST', `/floor/packages/${id}/swap`, { lineId: lineOf(bench, two).id, quantity: 1, salesOrderLineId: one, size: '52' })
    expect(await charged(id)).toBe(PRICE)
    await floor('POST', `/floor/packages/${id}/undo`, { stepId: swapped.lastStep.id })
    expect(await charged(id)).toBe(PRICE)
  })

  it('the only piece of the second box is swapped and put back, after the first box left', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 1 }])
    const [first] = await live(id)
    expect([await charged(id), first!.charge]).toEqual([PRICE, PRICE])
    await leave(first!.id)
    const bench = ((await floor('GET', '/floor/packages')).packages as Json[]).find((entry) => entry.id === id)!
    const { package: swapped } = await floor('POST', `/floor/packages/${id}/swap`, { lineId: lineOf(bench, two).id, salesOrderLineId: one, size: '52' })
    expect(await charged(id)).toBe(PRICE)
    await floor('POST', `/floor/packages/${id}/undo`, { stepId: swapped.lastStep.id })
    expect(await charged(id)).toBe(PRICE)
  })

  it('the shipment that carried the price is emptied: the other one carries it', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 1 }])
    const card = await cardOf(id)
    await office('POST', `/shipping/packages/${id}/change`, { lines: [{ lineId: lineOf(card, one).id, answer: 'LEFT_OUT', keeps: 0, instead: null, waitUntil: null }] })
    const left = await live(id)
    expect(left.map((shipment) => [shipment.pieces, shipment.charge, shipment.basis])).toEqual([[1, PRICE, 'MANUAL']])
  })

  it('split in two and merged back into the new one', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 2 }])
    const [draft] = await live(id)
    const [line] = await world.admin<{ id: string }>(`SELECT id::text AS id FROM "ShipmentLine" WHERE "shipmentId" = $1`, [draft!.id])
    const { shipment } = await office('POST', `/shipping/shipments/${draft!.id}/split`, { reason: 'OTHER', lines: [{ lineId: line!.id, quantity: 1 }] }, 201)
    expect((await live(id)).map((entry) => entry.pieces)).toEqual([1, 1])
    expect(await charged(id)).toBe(PRICE)
    await office('POST', `/shipping/shipments/${draft!.id}/merge`, { intoShipmentId: shipment.id })
    expect((await live(id)).map((entry) => [entry.id, entry.pieces, entry.charge])).toEqual([[shipment.id, 2, PRICE]])
  })
})
