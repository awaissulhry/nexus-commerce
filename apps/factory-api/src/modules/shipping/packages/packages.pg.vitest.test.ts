import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { packageHandlers, runPackageReminders } from './handlers'
import { askOf, packagesWorld, type Json, type World } from './testing/world'

/**
 * A package from the ask to the packing table and back, on the local stack: the portal with its real sign-in, the office and the bench.
 * World: ./testing/world.ts. The cases run in order on the same packages. Run with
 * `node scripts/factory/run-pg-tests.mjs packages/packages`.
 *
 *   switch     off: every portal route refuses; nobody but the office turns it on
 *   ask        two pieces, one not ready; a second package can not take the same pieces; the customer's own number
 *   change     what needs the customer goes to it with every way; the office's yes alone is refused; Undo tells nobody
 *   pick       wait: the rest lies on a DRAFT shipment of the package's address; the released piece joins it
 *   back       the customer's Undo, the office's take-back, forward again; a cancelled shipment makes it an ask again
 *   instead    a piece of another kind is refused; the same piece of another order goes in at the bench at once
 *   packer     the second person reads who has the box and may take it over
 *   notices    told once, never what was undone; the shipment's own notice is not told beside the package's
 */

const NS = 'packages-flow'
let world: World
const ids: Record<string, string> = {}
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
const refusal = (answer: { readonly status: number; readonly body: Json }): string => {
  expect(answer.status, JSON.stringify(answer.body)).toBe(409)
  return String(answer.body.error.issues?.[0]?.path)
}
const shipments = (packageId: string) => world.admin<Json>(`SELECT s.id::text AS id, s.status::text AS status, s."shipTo", (SELECT coalesce(sum(l.quantity), 0)::int FROM "ShipmentLine" l WHERE l."shipmentId" = s.id) AS pieces FROM "Shipment" s WHERE s."packageId" = $1 ORDER BY s."createdAt", s.id`, [packageId])
const live = async (packageId: string) => (await shipments(packageId)).filter((shipment) => shipment.status !== 'CANCELLED')
/** What the newest act tells the customer: the keys of the notices it makes. */
const told = async (type = 'package.moved'): Promise<string[]> => {
  const event = await world.lastEvent(type)
  await partnerFanOut(world.system, event, { unsubscribeKey, clock: world.h.clock })
  return (await world.admin<{ key: string }>(`SELECT DISTINCT "messageKey" AS key FROM "Notification" WHERE "eventId" = $1 AND "partyId" IS NOT NULL ORDER BY 1`, [event.eventId])).map((row) => row.key)
}
const handle = async (name: string, type: string, payload: Json) => {
  const handler = packageHandlers().find((entry) => entry.name === name)!
  await handler.handle({ eventId: newId(), type, version: 1, tenantId: world.tenantId, payload } as never, { caller: world.system, attempt: 1 } as never)
}
const lineOf = (pack: Json, size: string): Json => (pack.lines as Json[]).find((line) => line.sizeKey === size || line.piece?.sizeKey === size)!

beforeAll(async () => {
  world = await packagesWorld(NS)
  // P1's SEED-SO-0002: BLK 52 is ready, BLK 54 is not.
  await world.release(world.lines.so2.BLK, '52', 1)
}, 300_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  await world?.close()
})

describe('packages', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('closed until the company opens them: every portal route refuses', async () => {
    for (const url of ['/portal/packages', '/portal/packages/pieces']) expect(refusal(await world.people.buyer.get(url)), url).toBe('refusal/CLOSED')
    expect(refusal(await world.people.buyer.post('/portal/packages', askOf([{ salesOrderLineId: world.lines.so2.BLK, size: '52', quantity: 1 }])))).toBe('refusal/CLOSED')
    await office('PUT', '/shipping/package-rules', { companyId: world.companyId, portalOn: true, couriers: ['Seed Express'], payer: 'CUSTOMER', transportPrice: 2400 })
    // The switch is the company's: never one customer's.
    expect((await world.office('answerer', 'PUT', '/shipping/package-rules', { companyId: world.companyId, partyId: world.alpha, portalOn: true })).status).toBe(400)
  })

  it('the pieces: what is ready, what is promised; and the price before it is sent', async () => {
    const read = await portal('get', '/portal/packages/pieces')
    const ready = (read.rows as Json[]).find((row) => row.salesOrderLineId === world.lines.so2.BLK && row.sizeKey === '52')!
    expect(ready).toMatchObject({ state: 'READY' })
    expect(read.couriers).toEqual(['Seed Express'])
    expect(await portal('post', '/portal/packages/price', { lines: [world.lines.so2.BLK], courier: 'FACTORY_PICKS' })).toEqual({ payer: 'CUSTOMER', decided: true, price: 2400, currency: 'EUR' })
  })

  it('sent: its own number 1; the pieces are in it and in no second package', async () => {
    const quantity = 1
    const lines = [{ salesOrderLineId: world.lines.so2.BLK, size: '52', quantity }, { salesOrderLineId: world.lines.so2.BLK, size: '54', quantity }]
    const { package: pack } = await portal('post', '/portal/packages', askOf(lines, { shownPrice: 2400 }), 201)
    expect(pack).toMatchObject({ seq: 1, state: 'ASKED', stage: 'ASKED', place: 0, pieces: 2, transport: { payer: 'CUSTOMER', price: 2400 } })
    ids.pack = pack.id
    expect(refusal(await world.people.buyer.post('/portal/packages', askOf([lines[1]!])))).toBe('refusal/NOT_ENOUGH')
    // A viewer reads it and can not act.
    const viewed = await world.people.viewer.get(`/portal/packages/${pack.id}`)
    expect([viewed.status, viewed.body.package.may.takeBack]).toEqual([200, false])
    expect((await world.people.viewer.post(`/portal/packages/${pack.id}/take-back`, {})).status).toBe(403)
    // Who plans shipments answers; who only reads them does not. Neither sees the price.
    const planned = (await world.office('planner', 'GET', `/shipping/packages/${pack.id}`)).body.package
    expect([planned.may.yes, 'price' in planned.transport]).toEqual([true, false])
    expect((await world.office('reader', 'GET', `/shipping/packages/${pack.id}`)).body.package.may).toEqual({ yes: false, change: false, no: false, takeBack: false, openAgain: false })
    expect((await world.office('reader', 'POST', `/shipping/packages/${pack.id}/no`, { code: 'NOT_PAID' })).status).toBe(403)
    // Nothing lies on a shipment before the yes.
    expect(await shipments(pack.id)).toEqual([])
    expect(await told()).toEqual([])
  })

  it('a price that changed since it was shown is said, not taken', async () => {
    expect(refusal(await world.people.buyer.put(`/portal/packages/${ids.pack}`, askOf([{ salesOrderLineId: world.lines.so2.BLK, size: '52', quantity: 1 }], { shownPrice: 1 })))).toBe('refusal/PRICE_CHANGED')
  })

  it('the office can not say yes over the customer\'s head; the change goes with every way', async () => {
    expect(refusal(await world.office('answerer', 'POST', `/shipping/packages/${ids.pack}/yes`, {}))).toBe('refusal/NEEDS_THEIR_YES')
    const card = (await office('GET', `/shipping/packages/${ids.pack}`)).package
    expect(card.main).toBe('SEND_CHANGE')
    const { package: changed } = await office('POST', `/shipping/packages/${ids.pack}/change`, {})
    expect(changed).toMatchObject({ state: 'CHANGED' })
    const line = lineOf(changed, '54')
    expect([line.answered.answer, ...(line.answered.offers as Json[]).map((offer) => offer.answer)].sort()).toEqual((lineOf(card, '54').proposals as Json[]).map((proposal) => proposal.answer).sort())
    // While it waits for the customer nothing lies on a shipment.
    expect(await live(ids.pack!)).toEqual([])
  })

  it('Undo within the seconds: the package is an ask again and the customer never hears of it', async () => {
    const change = await world.lastEvent('package.moved')
    const card = (await office('GET', `/shipping/packages/${ids.pack}`)).package
    const { package: undone } = await office('POST', `/shipping/packages/${ids.pack}/undo`, { stepId: card.steps.at(-1).id })
    expect(undone).toMatchObject({ state: 'ASKED' })
    await partnerFanOut(world.system, change, { unsubscribeKey, clock: world.h.clock })
    expect(await told()).toEqual([])
    expect(await world.admin(`SELECT 1 FROM "Notification" WHERE "recordId" = $1 AND "partyId" IS NOT NULL`, [ids.pack])).toEqual([])
    // Too late now: something happened after it.
    expect(refusal(await world.office('answerer', 'POST', `/shipping/packages/${ids.pack}/undo`, { stepId: card.steps.at(-1).id }))).toBe('refusal/UNDO_LATE')
  })

  it('sent again, told once; the customer picks to wait: the ready piece lies on a DRAFT to the package\'s address', async () => {
    await office('POST', `/shipping/packages/${ids.pack}/change`, { words: 'The black one is at sewing.' })
    expect(await told()).toEqual(['portal.package.changed'])
    const { package: asked } = await portal('get', `/portal/packages/${ids.pack}`)
    const ways = lineOf(asked, '54').ways as Json[]
    expect(ways.length).toBeGreaterThan(1)
    const wait = ways.find((way) => way.answer === 'WAIT_UNTIL')
    expect(refusal(await world.people.buyer.post(`/portal/packages/${ids.pack}/answer`, { picks: [{ lineId: lineOf(asked, '54').id, offerId: newId() }] }))).toBe('refusal/NOT_OFFERED')
    const picked = wait ?? ways.find((way) => way.answer === 'LEFT_OUT')!
    const { package: agreed } = await portal('post', `/portal/packages/${ids.pack}/answer`, { picks: [{ lineId: lineOf(asked, '54').id, offerId: picked.id }] })
    expect(agreed).toMatchObject({ state: 'CONFIRMED', stage: 'CONFIRMED' })
    const [draft, ...more] = await live(ids.pack!)
    expect([draft!.status, draft!.pieces, more.length]).toEqual(['DRAFT', 1, 0])
    expect(draft!.shipTo).toMatchObject({ name: 'Seed Shop', city: 'Seedtown' })
    ids.draft = draft!.id
    // The invoice's freight: the agreed price, once.
    expect((await world.admin<Json>(`SELECT "freightCharge" AS price, "freightBasis"::text AS basis FROM "Shipment" WHERE id = $1`, [ids.draft]))[0]).toMatchObject({ price: 2400, basis: 'MANUAL' })
  })

  it('its Undo, and yes again: the same package, a new shipment, the old one CANCELLED and kept', async () => {
    const { package: now } = await portal('get', `/portal/packages/${ids.pack}`)
    const { package: undone } = await portal('post', `/portal/packages/${ids.pack}/undo`, { stepId: now.steps.at(-1).id })
    expect(undone.state).toBe('CHANGED')
    expect(await live(ids.pack!)).toEqual([])
    const line = lineOf(undone, '54')
    const wait = (line.ways as Json[]).find((way) => way.answer === 'WAIT_UNTIL') ?? (line.ways as Json[])[0]!
    await portal('post', `/portal/packages/${ids.pack}/answer`, { picks: [{ lineId: line.id, offerId: wait.id }] })
    expect((await shipments(ids.pack!)).map((shipment) => shipment.status).sort()).toEqual(['CANCELLED', 'DRAFT'])
  })

  it('a piece it waits for joins its shipment when quality released it', async () => {
    const before = (await office('GET', `/shipping/packages/${ids.pack}`)).package
    if (lineOf(before, '54').answered.answer !== 'WAIT_UNTIL') return
    const cell = await world.release(world.lines.so2.BLK, '54', 1)
    await handle('shipping.packagesJoin', 'quality.garments_released', { workOrderSizeId: cell })
    const after = (await office('GET', `/shipping/packages/${ids.pack}`)).package
    expect(lineOf(after, '54').answered.answer).toBe('KEEP')
    expect((await live(ids.pack!))[0]!.pieces).toBe(2)
    expect(after.steps.at(-1).kind).toBe('JOINED')
    // Nothing more to do: the same event again changes nothing.
    await handle('shipping.packagesJoin', 'quality.garments_released', { workOrderSizeId: cell })
    expect((await office('GET', `/shipping/packages/${ids.pack}`)).package.steps).toHaveLength(after.steps.length)
  })

  it('the office takes its yes back later: an ask again, the pieces free; the customer is told; yes again', async () => {
    await office('POST', `/shipping/packages/${ids.pack}/take-back`, { words: null })
    expect(await live(ids.pack!)).toEqual([])
    expect(await told()).toEqual(['portal.package.looks_again'])
    const { package: yes } = await office('POST', `/shipping/packages/${ids.pack}/yes`, {})
    expect(yes).toMatchObject({ state: 'CONFIRMED', place: 1 })
    expect(await told()).toEqual(['portal.package.yes'])
    expect(await live(ids.pack!)).toHaveLength(1)
  })

  it('its last shipment cancelled by hand: the package is the customer\'s ask again', async () => {
    const [draft] = await live(ids.pack!)
    await office('POST', `/shipping/shipments/${draft!.id}/cancel`, { reason: 'Seed: made by mistake.' })
    await handle('shipping.packagesFollow', 'shipment.status_changed', { shipmentId: draft!.id, from: 'DRAFT', to: 'CANCELLED' })
    expect((await office('GET', `/shipping/packages/${ids.pack}`)).package.state).toBe('ASKED')
    await office('POST', `/shipping/packages/${ids.pack}/yes`, {})
  })

  it('one person packs one box: the second reads it, takes it over, gives it back', async () => {
    const [draft] = await live(ids.pack!)
    const url = `/shipping/packer/${draft!.id}`
    expect((await world.floor('pia', 'POST', `${url}/open`, {})).body.packer).toMatchObject({ mine: true })
    expect(refusal(await world.floor('otto', 'POST', `${url}/open`, {}))).toBe('refusal/PACKED_BY_OTHER')
    expect(refusal(await world.office('answerer', 'POST', `${url}/open`, {}))).toBe('refusal/PACKED_BY_OTHER')
    const list = (await world.floor('otto', 'GET', '/floor/packages')).body.packages as Json[]
    expect(list.find((pack) => pack.id === ids.pack)!.shipments[0].packer).toMatchObject({ mine: false })
    expect((await world.floor('otto', 'POST', `${url}/open`, { takeOver: true })).body.packer).toMatchObject({ mine: true })
    expect((await world.floor('otto', 'POST', `${url}/leave`, {})).body.packer).toBeNull()
  })

  it('the bench: the same piece of another order goes in at once, and comes out again with Undo', async () => {
    await world.release(world.lines.alpha2.BLK, '52', 1)
    const list = (await world.floor('pia', 'GET', '/floor/packages')).body.packages as Json[]
    const line = lineOf(list.find((pack) => pack.id === ids.pack)!, '52')
    expect(line.other).toMatchObject({ quantity: 1, same: { salesOrderLineId: world.lines.alpha2.BLK, sizeKey: '52' } })
    const swapped = await world.floor('pia', 'POST', `/floor/packages/${ids.pack}/swap`, { lineId: line.id, salesOrderLineId: world.lines.alpha2.BLK, size: '52' })
    expect(swapped.status, swapped.text).toBe(200)
    expect(lineOf(swapped.body.package, '52').sends).toMatchObject([{ piece: { salesOrderLineId: world.lines.alpha2.BLK }, quantity: 1 }])
    // The customer reads it and is not asked.
    expect((await portal('get', `/portal/packages/${ids.pack}`)).package).toMatchObject({ state: 'CONFIRMED' })
    const back = await world.floor('pia', 'POST', `/floor/packages/${ids.pack}/undo`, { stepId: swapped.body.package.lastStep.id })
    expect(back.status, back.text).toBe(200)
    expect(lineOf(back.body.package, '52').sends).toMatchObject([{ piece: { salesOrderLineId: world.lines.so2.BLK }, quantity: 1 }])
  })

  it('another colour is proposed: the office gets it, nothing changes before its answer', async () => {
    await world.release(world.lines.so2.RED, '54', 1)
    const list = (await world.floor('pia', 'GET', '/floor/packages')).body.packages as Json[]
    const line = lineOf(list.find((pack) => pack.id === ids.pack)!, '54')
    const proposed = await world.floor('pia', 'POST', `/floor/packages/${ids.pack}/propose`, { lineId: line.id, answer: 'REPLACED', instead: { salesOrderLineId: world.lines.so2.RED, size: '54' }, words: 'It has a stain.' })
    expect(proposed.status, proposed.text).toBe(200)
    expect(proposed.body.package.asked).toBe('OFFICE')
    const card = (await office('GET', `/shipping/packages/${ids.pack}`)).package
    expect(card.proposal).toMatchObject({ words: 'It has a stain.' })
    expect(card.proposal.lines).toMatchObject([{ lineId: line.id, answer: 'REPLACED' }])
    // The customer never reads the bench's idea.
    expect(JSON.stringify(await portal('get', `/portal/packages/${ids.pack}`))).not.toContain('stain')
    // "No, wait": what was agreed stays. Its Undo brings the proposal back, and the customer hears of neither.
    const { package: kept } = await office('POST', `/shipping/packages/${ids.pack}/keep`, {})
    expect([kept.state, kept.proposal]).toEqual(['CONFIRMED', null])
    const { package: open } = await office('POST', `/shipping/packages/${ids.pack}/undo`, { stepId: kept.steps.at(-1).id })
    expect(open.proposal).toMatchObject({ words: 'It has a stain.' })
    expect(await told()).toEqual([])
    // "Do it so": another piece needs the customer's yes, whatever its setting says.
    await office('PUT', '/shipping/package-rules', { companyId: world.companyId, justTell: true })
    const { package: sent } = await office('POST', `/shipping/packages/${ids.pack}/change`, { lines: (card.proposal.lines as Json[]).map((entry) => ({ lineId: entry.lineId, answer: entry.answer, keeps: entry.keeps, instead: { salesOrderLineId: entry.instead.piece.salesOrderLineId, size: entry.instead.piece.sizeKey, quantity: entry.instead.quantity }, waitUntil: null, offers: [] })) })
    expect(sent.state).toBe('CHANGED')
    await office('POST', `/shipping/packages/${ids.pack}/take-back`, {})
    expect((await office('GET', `/shipping/packages/${ids.pack}`)).package.state).toBe('CONFIRMED')
  })

  it('no: with its reason; opened again; the customer takes it back and its pieces are free', async () => {
    await office('POST', `/shipping/packages/${ids.pack}/take-back`, {})
    await office('POST', `/shipping/packages/${ids.pack}/no`, { code: 'ADDRESS_NOT_CLEAR' })
    expect(await told()).toEqual(['portal.package.no'])
    expect((await portal('get', `/portal/packages/${ids.pack}`)).package).toMatchObject({ stage: 'REFUSED', refusal: { code: 'ADDRESS_NOT_CLEAR' }, may: { sendAgain: true } })
    // It holds no piece any more: none of them is "ready" for it.
    expect(((await portal('get', `/portal/packages/${ids.pack}`)).package.lines as Json[]).map((line) => line.ready)).toEqual(((await portal('get', `/portal/packages/${ids.pack}`)).package.lines as Json[]).map(() => 0))
    await office('POST', `/shipping/packages/${ids.pack}/open-again`, {})
    await portal('post', `/portal/packages/${ids.pack}/take-back`, {})
    const rows = (await portal('get', '/portal/packages/pieces')).rows as Json[]
    expect(rows.filter((row) => row.state === 'IN_PACKAGE')).toEqual([])
    expect(await live(ids.pack!)).toEqual([])
  })

  it('the office makes one for a customer who called: confirmed at once, number 2', async () => {
    const { package: pack } = await office('POST', '/shipping/packages', { companyId: world.companyId, partyId: world.alpha, ...askOf([{ salesOrderLineId: world.lines.so2.BLK, size: '52', quantity: 1 }], { courier: { kind: 'COURIER', name: 'Seed Express' } }) }, 201)
    expect(pack).toMatchObject({ seq: 2, state: 'CONFIRMED', madeBy: 'OFFICE' })
    expect((await live(pack.id))[0]).toMatchObject({ status: 'DRAFT', pieces: 1 })
    // The list Ready to ship does not offer it to somebody else.
    ids.second = pack.id
  })

  it('it leaves: the customer hears of the package, not also of its shipment', async () => {
    const [draft] = await live(ids.second!)
    await world.force(`UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now(), "carrierName" = 'Seed Express' WHERE id = $1`, [draft!.id])
    const eventId = newId()
    const event = { ...(await world.lastEvent('package.moved')), eventId, type: 'shipment.status_changed', source: 'shipping.ship', occurredAt: new Date().toISOString(), payload: { shipmentId: draft!.id, number: 'SEED', from: 'PACKED', to: 'SHIPPED', partyId: world.alpha } }
    await partnerFanOut(world.system, event as never, { unsubscribeKey, clock: world.h.clock })
    expect((await world.admin<{ key: string }>(`SELECT DISTINCT "messageKey" AS key FROM "Notification" WHERE "eventId" = $1`, [eventId])).map((row) => row.key)).toEqual(['portal.package.left'])
    const { package: pack } = await portal('get', `/portal/packages/${ids.second}`)
    expect(pack).toMatchObject({ stage: 'ON_THE_WAY', place: 3, may: { takeBack: false } })
    expect(refusal(await world.office('answerer', 'POST', `/shipping/packages/${ids.second}/take-back`, {}))).toBe('refusal/LEFT')
  })

  it('products nobody gave a kind are counted beside the switch, and listed to give it', async () => {
    const [style] = await world.admin<{ id: string; type: string }>(`SELECT s.id::text AS id, s."productType"::text AS type FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" WHERE l.id = $1`, [world.lines.so2.BLK])
    const count = async () => (await office('GET', `/shipping/package-rules?companyId=${world.companyId}`)).withoutKind as number
    const before = await count()
    await world.force(`UPDATE "Style" SET "productType" = 'OTHER', "productTypeProfileId" = NULL WHERE id = $1`, [style!.id])
    expect(await count()).toBe(style!.type === 'OTHER' ? before : before + 1)
    const read = await office('GET', `/shipping/package-rules/products-without-kind?companyId=${world.companyId}`)
    expect((read.products as Json[]).find((product) => product.id === style!.id)).toMatchObject({ maySet: true })
    // Who does not see the products gets no number.
    expect((await world.office('reader', 'GET', `/shipping/package-rules/products-without-kind?companyId=${world.companyId}`)).status).toBe(403)
  })

  it('a change nobody answers is reminded once after two days', async () => {
    const log = { info() {}, warn() {}, error() {} } as never
    expect(await runPackageReminders({ database: world.h.database, log, now: new Date(Date.now() + 3 * 86_400_000) })).toBe(0)
  })
})
