import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { shippingPapersHeld } from '../../brand-privacy/papers'
import { packageHandlers } from './handlers'
import { PACKAGE_NOTICE_RULES } from './notices'
import { askOf, packagesWorld, type Json, type World } from './testing/world'

/**
 * A package whose pieces lie in boxes, or on more than one shipment, on the local stack. Two orders of the customer with different Incoterms
 * travel apart, so a package with pieces of both has two shipments. World: ./testing/world.ts. Each case makes a package of its own. Run with
 * `node scripts/factory/run-pg-tests.mjs packages/packages.boxes`.
 *
 *   packing table   a first piece lies in the box: its proposal is still taken, also when another box of the package left
 *   undone          the customer never reads an answer the office took back at once
 *   price           what the live shipments charge together is the agreed price: after a box left, a swap, an undo, an emptied shipment, a split, a merge
 *   leaving         a change waits for the customer: "Send as last agreed" in one press, only for goods the change is about; no Undo afterwards
 *   cancelled       one of two shipments is cancelled by hand: the package says that less goes, and the office's Undo brings it back
 *   on hold         a released piece quality holds again is not ready; the words of an answer that name a price are held once
 *   papers          the customer's own label waits behind the wall of its addresses
 */

const NS = 'packages-boxes'
const PRICE = 2400
let world: World
const unsubscribeKey = randomBytes(32)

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
const handle = async (name: string, type: string, payload: Json) => {
  const handler = packageHandlers().find((entry) => entry.name === name)!
  await handler.handle({ eventId: newId(), type, version: 1, tenantId: world.tenantId, payload } as never, { caller: world.system, attempt: 1 } as never)
}
/** What the newest act tells the customer: the keys of the notices it makes. */
const told = async (): Promise<string[]> => {
  const event = await world.lastEvent('package.moved')
  await partnerFanOut(world.system, event, { unsubscribeKey, clock: world.h.clock })
  return (await world.admin<{ key: string }>(`SELECT DISTINCT "messageKey" AS key FROM "Notification" WHERE "eventId" = $1 AND "partyId" IS NOT NULL ORDER BY 1`, [event.eventId])).map((row) => row.key)
}
const pathsOf = (body: Json): string[] => ((body.error?.issues ?? []) as Json[]).map((issue) => String(issue.path))
/** Packed as a carrier takes it, without a delivery note. */
const packed = (shipmentId: string) => world.force(`UPDATE "Shipment" SET status = 'PACKED', "packedAt" = now(), "ddtRequired" = false WHERE id = $1`, [shipmentId])
/** Ship with the right papers: the made-up goods have none on file, that is another test's matter. */
const ship = async (shipmentId: string, more: readonly string[] = []) => {
  const codes = [...more, 'PPE_PAPERS_NOT_ON_FILE']
  return world.office('shipper', 'POST', `/shipping/shipments/${shipmentId}/ship`, { override: { reason: 'Made-up goods.', codes, ticked: [...more] } })
}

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

describe('goods leave while a change waits for the customer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('"Send as last agreed": asked once, then the goods go as agreed, the change ends, the customer is told, and there is no Undo', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: red, size: '52', quantity: 1 }])
    const [draft] = await live(id)
    const card = await cardOf(id)
    const { package: sent } = await office('POST', `/shipping/packages/${id}/change`, { transportPrice: 3000, lines: [{ lineId: lineOf(card, red).id, answer: 'REPLACED', keeps: 0, instead: { salesOrderLineId: one, size: '52', quantity: 1 }, waitUntil: null }] })
    expect(sent.state).toBe('CHANGED')
    expect(await told()).toEqual(['portal.package.changed'])
    await packed(draft!.id)
    const asked = await ship(draft!.id)
    expect([asked.status, pathsOf(asked.body)]).toEqual([409, ['override/PACKAGE_CHANGE_WAITS']])
    expect((await live(id))[0]!.status).toBe('PACKED')
    const left = await ship(draft!.id, ['PACKAGE_CHANGE_WAITS'])
    expect(left.status, left.text).toBe(200)
    const after = await cardOf(id)
    expect([after.state, after.stage, after.transport.price, lineOf(after, red).answered.instead]).toEqual(['CONFIRMED', 'ON_THE_WAY', PRICE, null])
    expect(await told()).toEqual(['portal.package.as_agreed'])
    // What the customer pays and gets is what it agreed to; nothing waits for its answer any more.
    const read = (await portal('get', `/portal/packages/${id}`)).package
    expect([read.change, read.may.answer, read.pieces, read.transport.price, await charged(id)]).toEqual([null, false, 2, PRICE, PRICE])
    expect((await world.office('answerer', 'POST', `/shipping/packages/${id}/undo`, { stepId: after.steps.at(-1).id })).status).toBe(409)
    const [row] = await world.admin<Json>(`SELECT after -> 'overridden' AS note FROM "AuditLog" WHERE "recordType" = 'Shipment' AND "recordId" = $1 AND after ->> 'status' = 'SHIPPED' ORDER BY id DESC LIMIT 1`, [draft!.id])
    expect(row!.note.codes).toContain('PACKAGE_CHANGE_WAITS')
  })

  it('a change about the other box does not stop this one, and waits on', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 1 }])
    const [first] = await live(id)
    const card = await cardOf(id)
    await office('POST', `/shipping/packages/${id}/change`, { lines: [{ lineId: lineOf(card, two).id, answer: 'REPLACED', keeps: 0, instead: { salesOrderLineId: red, size: '52', quantity: 1 }, waitUntil: null }] })
    await packed(first!.id)
    const left = await ship(first!.id)
    expect(left.status, left.text).toBe(200)
    const { package: yes } = await portal('post', `/portal/packages/${id}/answer`, { picks: [] })
    expect(yes.state).toBe('CONFIRMED')
    expect((await live(id)).map((shipment) => shipment.pieces)).toEqual([1, 1])
    expect(await charged(id)).toBe(PRICE)
  })

  it('a yes of the customer can not be undone when the goods left after it', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }])
    await office('POST', `/shipping/packages/${id}/change`, { transportPrice: 3000 })
    const { package: yes } = await portal('post', `/portal/packages/${id}/answer`, { picks: [] })
    const [draft] = await live(id)
    await world.force(`UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now() + interval '1 day' WHERE id = $1`, [draft!.id])
    const late = await world.people.buyer.post(`/portal/packages/${id}/undo`, { stepId: yes.steps.at(-1).id })
    expect([late.status, pathsOf(late.body as Json)]).toEqual([409, ['refusal/UNDO_LATE']])
  })
})

describe('one of two shipments is cancelled by hand', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the package says that less goes, the price is on what goes, the customer is told; the office\'s Undo brings it back', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 2 }])
    const [first, second] = await live(id)
    const cancel = async (shipmentId: string) => {
      await office('POST', `/shipping/shipments/${shipmentId}/cancel`, { reason: 'Made-up: the box was damaged.' })
      await handle('shipping.packagesFollow', 'shipment.status_changed', { shipmentId, to: 'CANCELLED' })
    }
    expect(second!.charge).toBe(0)
    await cancel(second!.id)
    const card = await cardOf(id)
    expect([card.state, lineOf(card, two).answered.answer, lineOf(card, two).answered.keeps]).toEqual(['CONFIRMED', 'LEFT_OUT', 0])
    expect(await told()).toEqual(['portal.package.told'])
    // The same event again finds nothing to do.
    await handle('shipping.packagesFollow', 'shipment.status_changed', { shipmentId: second!.id, to: 'CANCELLED' })
    expect((await cardOf(id)).steps).toHaveLength(card.steps.length)

    const { package: back } = await office('POST', `/shipping/packages/${id}/undo`, { stepId: card.steps.at(-1).id })
    expect(lineOf(back, two).answered.answer).not.toBe('LEFT_OUT')
    const again = await live(id)
    expect(again.map((shipment) => shipment.pieces)).toEqual([1, 2])
    // The one that carries the price is cancelled: the other one carries it.
    expect(again[0]!.charge).toBe(PRICE)
    await cancel(first!.id)
    expect((await live(id)).map((shipment) => [shipment.id, shipment.pieces, shipment.charge])).toEqual([[again[1]!.id, 2, PRICE]])
    await world.force(`UPDATE "Shipment" SET status = 'DELIVERED', "shippedAt" = now(), "deliveredAt" = now() WHERE id = $1`, [again[1]!.id])
    const read = (await portal('get', `/portal/packages/${id}`)).package
    expect([read.stage, read.pieces, (read.lines as Json[]).find((line) => line.salesOrderLineId === one)!.goes]).toEqual(['ARRIVED', 2, 0])
  })
})

describe('the price of the transport is on no shipment', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** What the office hears of the newest act: who sees prices and who does not, both may answer packages. */
  const heard = async (): Promise<Json[]> => {
    const event = await world.lastEvent('package.moved')
    const grant = { permissions: ['home.view', 'shipping.plan'], companies: 'all', sites: 'all', parties: 'all' }
    const actors: Json = { sees: { audience: 'office', tenantId: world.tenantId, grants: [{ ...grant, permissions: [...grant.permissions, 'money.price'] }] }, blind: { audience: 'office', tenantId: world.tenantId, grants: [grant] } }
    return world.system.withClient(async (client) => [...(await PACKAGE_NOTICE_RULES[0]!.drafts({ tx: client, people: async () => Object.keys(actors), reader: async (id: string) => ({ actor: actors[id] }) } as never, event.payload))] as unknown as Json[])
  }

  it('the shipment that carried it is cancelled when the others left: the card says the sum, and who sees prices hears of it', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 1 }])
    const [first, second] = await live(id)
    expect([first!.charge, second!.charge, (await cardOf(id)).unbilled]).toEqual([PRICE, 0, 0])
    await leave(second!.id)
    await office('POST', `/shipping/shipments/${first!.id}/cancel`, { reason: 'Made-up: the box was damaged.' })
    await handle('shipping.packagesFollow', 'shipment.status_changed', { shipmentId: first!.id, to: 'CANCELLED' })
    expect(await charged(id)).toBe(0)
    expect((await cardOf(id)).unbilled).toBe(PRICE)
    expect((await world.office('planner', 'GET', `/shipping/packages/${id}`)).body.package).not.toHaveProperty('unbilled')
    expect((await heard()).map((draft) => [draft.userId, draft.messageKey, draft.params.netAmount])).toEqual([['sees', 'notifications.packages.unbilled', { $money: 'price', value: { minor: PRICE, currency: 'EUR' } }]])
  })

  it('nothing is lost while a shipment is here to take it: nobody hears of money', async () => {
    const id = await agreed([{ salesOrderLineId: one, size: '52', quantity: 1 }, { salesOrderLineId: two, size: '52', quantity: 1 }])
    const [first] = await live(id)
    await office('POST', `/shipping/shipments/${first!.id}/cancel`, { reason: 'Made-up: the box was damaged.' })
    await handle('shipping.packagesFollow', 'shipment.status_changed', { shipmentId: first!.id, to: 'CANCELLED' })
    expect([await charged(id), (await cardOf(id)).unbilled]).toEqual([PRICE, 0])
    expect(await heard()).toEqual([])
  })
})

describe('what the customer is offered and reads', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a released piece that quality holds again is not ready, for the customer and for the yes', async () => {
    const holdId = newId()
    const [made] = await world.admin<{ id: string }>(`SELECT "workOrderId"::text AS id FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 AND "workOrderId" <> $2 LIMIT 1`, [two, world.seed.quality.production.workOrderId])
    const pieceOf = async (order: string) => ((await portal('get', '/portal/packages/pieces')).rows as Json[]).find((row) => row.salesOrderLineId === order && row.sizeKey === '52')!
    expect((await pieceOf(two)).state).toBe('READY')
    await world.force(`INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", number, "subjectType", "subjectIds", "reasonCode", "placedAt") VALUES ($1, $2, $3, $4, 'HLD-SEED-9', 'WorkOrder', ARRAY[$5::uuid], 'SEED', now())`, [holdId, world.tenantId, world.companyId, world.siteId, made!.id])
    expect((await pieceOf(two)).state).not.toBe('READY')
    expect((await pieceOf(one)).state).toBe('READY')
    const { package: pack } = await portal('post', '/portal/packages', askOf([{ salesOrderLineId: two, size: '52', quantity: 1 }], { shownPrice: PRICE }), 201)
    expect(lineOf(await cardOf(pack.id), two).ready).toBe(0)
    await world.force(`DELETE FROM "QualityHold" WHERE id = $1`, [holdId])
    expect(lineOf(await cardOf(pack.id), two).ready).toBe(1)
    await portal('post', `/portal/packages/${pack.id}/take-back`, {})
  })

  it('a promised day that is over is no day: the piece is still offered, without it', async () => {
    const soon = async () => ((await portal('get', '/portal/packages/pieces')).rows as Json[]).find((row) => row.salesOrderLineId === red && row.sizeKey === '52' && row.state === 'SOON')
    for (const [day, says] of [['2099-01-15', '2099-01-15'], ['2026-12-01', null]] as const) {
      await world.force(`UPDATE "SalesOrderLine" SET "promiseDate" = $2::date WHERE id = $1`, [red, day])
      expect((await soon())?.readyOn, day).toBe(says)
    }
  })

  it('words that name a price are held once, without repeating them; a day and a count are not', async () => {
    const { package: pack } = await portal('post', '/portal/packages', askOf([{ salesOrderLineId: one, size: '52', quantity: 1 }], { shownPrice: PRICE }), 201)
    const words = 'The courier costs 50 € more.'
    for (const [act, body] of [['no', { code: 'OTHER' }], ['change', {}]] as const) {
      const held = await world.office('answerer', 'POST', `/shipping/packages/${pack.id}/${act}`, { ...body, words })
      expect([held.status, pathsOf(held.body)], act).toEqual([409, ['refusal/NAMES_A_PRICE']])
      // The words of the answer; its request id is a random one and may hold any digits.
      expect(JSON.stringify({ ...held.body.error, requestId: null })).not.toContain('50')
    }
    const { package: no } = await office('POST', `/shipping/packages/${pack.id}/no`, { code: 'OTHER', words, pricesInWordsOk: true })
    expect(no.refusal.words).toBe(words)
    await office('POST', `/shipping/packages/${pack.id}/undo`, { stepId: no.steps.at(-1).id })
    const { package: change } = await office('POST', `/shipping/packages/${pack.id}/change`, { words: 'It leaves on 22 January, 1 piece.' })
    expect(change.answer.words).toBe('It leaves on 22 January, 1 piece.')
  })

  it('the brand\'s designer opens the customer\'s own label only when the addresses are shared, always or on an order of the package', async () => {
    const { package: pack } = await portal('post', '/portal/packages', askOf([{ salesOrderLineId: one, size: '52', quantity: 1 }], { shownPrice: PRICE }), 201)
    const fileId = newId()
    await world.force(`INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", "partyId") SELECT $1, $2, $3, 'Package', $4, (enum_range(NULL::"FileKind"))[1], 'seed-label.pdf', 'application/pdf', 10, repeat('a', 64), $5, $6, $7`, [fileId, world.tenantId, world.companyId, pack.id, newId(), `seed/${fileId}`, world.alpha])
    const designer = { audience: 'partner', tenantId: world.tenantId, partyId: world.alpha, grants: [] } as never
    const held = () => world.system.withClient(async (client) => [...(await shippingPapersHeld(client, { actor: designer, partyId: world.alpha }, [fileId]))])
    const share = async (orderId: string | null) => {
      const id = newId()
      await world.force(`INSERT INTO "DesignerShare" (id, "tenantId", "partyId", what, "recordType", "recordId", "createdById") VALUES ($1, $2, $3, 'ADDRESS', $4, $5, $6)`, [id, world.tenantId, world.alpha, orderId === null ? null : 'SalesOrder', orderId, newId()])
      return () => world.force(`DELETE FROM "DesignerShare" WHERE id = $1`, [id])
    }
    expect(await held()).toEqual([fileId])
    // In the factory: who plans or packs shipments. A designer reads files too, and not this one, also with its id.
    await world.force(`UPDATE "StoredFile" SET status = 'AVAILABLE', "availableAt" = now() WHERE id = $1`, [fileId])
    const reads = async (session: 'designer' | 'fileReader') => {
      const list = await world.office(session, 'GET', `/files?recordType=Package&recordId=${pack.id}`)
      return [(list.body.files as Json[] | undefined)?.length ?? list.status, (await world.office(session, 'GET', `/files/${fileId}`)).status]
    }
    expect(await reads('designer')).toEqual([0, 404])
    expect(await reads('fileReader')).toEqual([1, 200])
    for (const [order, open] of [[world.orders.alpha2, false], [world.orders.so2, true], [null, true]] as const) {
      const end = await share(order)
      expect(await held(), String(order)).toEqual(open ? [] : [fileId])
      await end()
    }
    await portal('post', `/portal/packages/${pack.id}/take-back`, {})
  })
})
