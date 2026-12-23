import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { callerFor, command } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { settleShipments } from '../packages/settle'
import { packingWorld, type Json, type Order, type World } from './testing/world'

/**
 * A customer's package at the packing table, as the phone asks it: the same piece of another order goes in at once, anything else waits for
 * the office's answer, a piece that joins later keeps the shipment open; and a scan kept on the phone counts once, whatever the network
 * did. World: ./testing/world.ts. Run with `node scripts/factory/run-pg-tests.mjs shipping/packing-phone/packing-phone-package`.
 */

let w: World
const SLOW = 900_000

beforeAll(async () => {
  w = await packingWorld('packing-package')
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

const packageOf = async (order: Order, quantity: number, more: Json = {}): Promise<Json> => {
  const { package: pack } = await w.ok(
    'warehouse',
    'POST',
    '/shipping/packages',
    {
      companyId: w.ids.companyA,
      partyId: w.ids.brand,
      lines: [{ salesOrderLineId: order.lineId, size: '50', quantity }],
      boxes: [],
      to: { from: 'TYPED', name: 'Seed Shop', lines: '1 Seed Street', postcode: '10001', city: 'Seedtown', country: 'IT', phone: null },
      courier: { kind: 'COURIER', name: 'Seed Express' },
      whenNotReady: 'ASK',
      wantedOn: null,
      word: null,
      ...more,
    },
    201,
  )
  return pack
}
const row = async (packageId: string): Promise<Json> => (await w.ok('pia', 'GET', '/floor/packing')).toPack.find((entry: Json) => entry.package?.id === packageId)
const bench = async (packageId: string): Promise<Json> => (await w.ok('pia', 'GET', '/floor/packages')).packages.find((entry: Json) => entry.id === packageId)
const box = async (shipmentId: string): Promise<Json> => (await w.ok('pia', 'GET', `/floor/packing/${shipmentId}`)).box
const scan = (shipmentId: string, code: string, key?: string) => w.call('pia', 'POST', `/shipping/packing/${shipmentId}/scan`, { code }, key)

// First of all: later the customer has free pieces of other orders, and one of them would go in the place of what is not ready.
describe('a piece that joins later', () => {
  it('a piece that is not ready: the box takes what is there, is closed, and is not packed before the piece came', { timeout: SLOW }, async () => {
    const order = await w.order(2, { passed: 1 })
    const pack = await packageOf(order, 2, { whenNotReady: 'WAIT' })
    // The office's yes: the ready piece goes into the box, the other one is waited for.
    const line = pack.lines[0]
    if (pack.state !== 'CONFIRMED') await w.ok('warehouse', 'POST', `/shipping/packages/${pack.id}/yes`, { lines: [{ lineId: line.id, answer: 'WAIT', keeps: 1, instead: null, waitUntil: '2027-01-20', offers: [] }] })
    const shown = await row(pack.id)
    expect(shown).toMatchObject({ pieces: 1, waits: { quantity: 1 } })
    expect((await scan(shown.shipmentId, order.baskets[0]!.code)).status).toBe(200)
    const { bench: now } = await w.ok('pia', 'GET', `/floor/packing/${shown.shipmentId}`)
    const closed = await w.ok('pia', 'POST', `/floor/packing/${shown.shipmentId}/boxes/${now.openCartonId}/close`, { grossWeightKg: '2' })
    expect(closed).toMatchObject({ packed: false, box: { status: 'DRAFT', waits: { quantity: 1 } } })
  })
})

describe('another piece at the packing table', () => {
  let mine: Order
  let spare: Order
  let pack: Json
  let shipmentId: string

  it('the package is on the list with its number and the courier it was asked with', { timeout: SLOW }, async () => {
    mine = await w.order(2)
    spare = await w.order(1)
    pack = await packageOf(mine, 2)
    const shown = await row(pack.id)
    expect(shown).toMatchObject({ package: { id: pack.id, seq: pack.seq }, courier: 'Seed Express', pieces: 2, packed: 0, waits: null })
    shipmentId = shown.shipmentId
  })

  it('the card of another order is not for this box; it is the same piece, and one press puts it in its place', async () => {
    expect((await scan(shipmentId, mine.baskets[0]!.code)).status).toBe(200)
    const wrong = await scan(shipmentId, spare.baskets[0]!.code)
    expect([wrong.status, String(wrong.body.error.issues[0].path)]).toEqual([409, expect.stringMatching(/^refusal\//)])
    const hand = await w.ok('pia', 'GET', `/floor/packages/${pack.id}/piece?code=${spare.baskets[0]!.code}`)
    expect(hand).toMatchObject({ fits: 'SAME', piece: { salesOrderLineId: spare.lineId } })

    const url = `/floor/packages/${pack.id}/swap`
    const body = { lineId: hand.lineId, salesOrderLineId: hand.piece.salesOrderLineId, size: hand.piece.sizeKey, quantity: 1 }
    const swapped = await w.call('pia', 'POST', url, body, 'one-press')
    expect(swapped.status, swapped.text).toBe(200)
    // The same press again (its answer was lost): still one piece of the other order.
    expect((await w.call('pia', 'POST', url, body, 'one-press')).status).toBe(200)
    const now = await box(shipmentId)
    expect([now.pieces, now.packed]).toEqual([2, 1])
    expect((await scan(shipmentId, spare.baskets[0]!.code)).status).toBe(200)
    expect(await box(shipmentId)).toMatchObject({ pieces: 2, packed: 2, baskets: expect.arrayContaining([expect.objectContaining({ code: spare.baskets[0]!.code, box: 1 })]) })
  })

  it('one press closes it: the package is packed, and the piece that stayed out is free again', { timeout: SLOW }, async () => {
    const { bench: now } = await w.ok('pia', 'GET', `/floor/packing/${shipmentId}`)
    const closed = await w.ok('pia', 'POST', `/floor/packing/${shipmentId}/boxes/${now.openCartonId}/close`, { grossWeightKg: '3.4' })
    expect(closed).toMatchObject({ packed: true, problem: null, baskets: { finished: 2, open: [] } })
    expect(await row(pack.id)).toBeUndefined()
    const second = await packageOf(mine, 1)
    expect(await row(second.id)).toMatchObject({ pieces: 1 })
    await w.ok('warehouse', 'POST', `/shipping/packages/${second.id}/undo`, { stepId: second.steps.at(-1).id })
  })
})

describe('what only the office may say', () => {
  it('"Send without it" goes to the office; its answer is on the phone; nothing changed before it', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const pack = await packageOf(order, 2)
    const { shipmentId } = await row(pack.id)
    expect((await scan(shipmentId, order.baskets[0]!.code)).status).toBe(200)
    const [line] = (await bench(pack.id)).lines
    expect(line.other).toMatchObject({ canLeaveOut: true })
    const asked = await w.ok('pia', 'POST', `/floor/packages/${pack.id}/propose`, { lineId: line.id, answer: 'LEFT_OUT', quantity: 1, instead: null, words: null })
    expect(asked.package.asked).toBe('OFFICE')
    expect(await box(shipmentId)).toMatchObject({ pieces: 2, packed: 1 })
    await w.ok('warehouse', 'POST', `/shipping/packages/${pack.id}/keep`, {})
    expect((await bench(pack.id)).asked).toBeNull()
  })
})

describe('a scan kept on the phone', () => {
  it('sent when the network is back counts once: also when the first try had arrived, and when it is sent twice', { timeout: SLOW }, async () => {
    const order = await w.order(2)
    const shipment = await w.shipment(order, 2)
    const [first, second] = order.baskets
    const event = (clientEventId: string, seq: number, code: string) => ({ clientEventId, seq, kind: 'shipping.carton.scan', occurredAt: new Date(Date.now() - 30_000).toISOString(), payload: { shipmentId: shipment.id, code } })
    // The first try arrived, its answer did not: the phone keeps it under the same id.
    const { id: deviceId } = (await w.admin<{ id: string }>(`SELECT id::text AS id FROM "Device" WHERE name = 'Phone of Pia'`))[0]!
    expect((await scan(shipment.id, first!.code, `${deviceId}.kept-scan-1`)).status).toBe(200)
    const sent = [event('kept-scan-1', 1, first!.code), event('kept-scan-2', 2, second!.code)]
    const answer = await w.ok('pia', 'POST', '/floor/sync', { events: sent })
    expect(answer.events.map((entry: Json) => entry.status)).toEqual(['accepted', 'accepted'])
    expect((await w.ok('pia', 'POST', '/floor/sync', { events: sent })).events.map((entry: Json) => entry.status)).toEqual(['duplicate', 'duplicate'])
    expect(await box(shipment.id)).toMatchObject({ pieces: 2, packed: 2 })
  })
})

describe('the package gets another address after its box was closed', () => {
  it('the printed label is due again on the phone and in the office, and the new one says the new address', { timeout: SLOW }, async () => {
    await w.force('UPDATE "ShippingSettings" SET "labelPrinterId" = $1 WHERE "siteId" = $2', [w.ids.labelPrinter, w.ids.siteA1])
    await w.force(`UPDATE "ShippingMarkTemplate" SET rows = NULL, fields = ARRAY['SHIP_TO', 'SIZES']::"ShippingMarkField"[] WHERE "partyId" = $1`, [w.ids.brand])
    const order = await w.order(1)
    const pack = await packageOf(order, 1)
    if (pack.state !== 'CONFIRMED') await w.ok('warehouse', 'POST', `/shipping/packages/${pack.id}/yes`, {})
    const { shipmentId } = await row(pack.id)
    expect((await scan(shipmentId, order.baskets[0]!.code)).status).toBe(200)
    const { bench: now } = await w.ok('pia', 'GET', `/floor/packing/${shipmentId}`)
    expect(await w.ok('pia', 'POST', `/floor/packing/${shipmentId}/boxes/${now.openCartonId}/close`, { grossWeightKg: '2' })).toMatchObject({ packed: true, label: { printed: true } })
    const label = async () => (await w.ok('pia', 'GET', `/floor/packing/${shipmentId}`)).bench.cartons[0]
    expect(await label()).toMatchObject({ closed: true, marksCurrent: true })
    const settle = () => command(callerFor(w.h.database, systemContext(w.ids.tenant, 'another-address')), { name: 'shipping.packageAddress', input: { packageId: pack.id } }, async (tools) => {
      await settleShipments(tools, pack.id, { strict: false, align: true })
      tools.audit({ action: 'shipping.packageAddress', recordType: 'Package', recordId: pack.id, companyId: w.ids.companyA, after: {} })
      return null
    })
    // Followed again with nothing changed, the label stays good.
    await settle()
    expect(await label()).toMatchObject({ marksCurrent: true })
    await w.force(`UPDATE "Package" SET "toLines" = '77 Seed Harbour Road' WHERE id = $1`, [pack.id])
    await settle()
    expect(await label()).toMatchObject({ closed: true, marksCurrent: false, marksPrintedBefore: true })
    // The list says it too: a packed box that nobody opens would leave with the old address.
    const due = async () => (await w.ok('pia', 'GET', '/floor/packing')).packed.find((entry: Json) => entry.shipmentId === shipmentId).labelsDue
    expect(await due()).toEqual([1])
    const { jobs } = await w.ok('pia', 'POST', `/shipping/packing/${shipmentId}/cartons/marks/print`, {}, 201)
    expect((await w.admin<{ zpl: string }>('SELECT zpl FROM "PrintJob" WHERE id = $1', [jobs[0].jobId]))[0]!.zpl).toContain('77 Seed Harbour Road')
    expect(await label()).toMatchObject({ marksCurrent: true })
    expect(await due()).toEqual([])
  })
})
