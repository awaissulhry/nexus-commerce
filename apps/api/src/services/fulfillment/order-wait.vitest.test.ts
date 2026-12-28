/**
 * The parcel waits (order-wait.ts): what a wait is, when it ends by itself, and that EVERY way to make a parcel, print a
 * label or ship refuses it, through the real routes on real SQL (PGlite, production schema). Carriers and Amazon are
 * stand-ins that count their calls: nothing leaves the machine. Invented shops, names and numbers only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { doesNotWaitWhere, endOrderWait, heldByPerson, heldByPersonWhere, hiddenUntil, hiddenWhere, notHiddenWhere, setOrderWait, waitOf, waitRefusal, waitsWhere, isHidden, noTimeToHold, openHoldOf, putAsideWhere, stopsParcel, UNTIL_RELEASED, type WaitKind } from './order-wait.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
vi.mock('../advertising/ads-cache.js', () => ({ cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
const carrier = vi.hoisted(() => ({ labels: 0 }))
vi.mock('../sendcloud/index.js', () => ({
  SendcloudError: class extends Error {},
  resolveCredentials: async () => ({ publicKey: 'test', secretKey: 'test' }), resolveServiceMap: async () => null, getSendcloudMode: () => ({ dryRun: true, env: 'test' }), listShippingMethods: async () => [], findParcelsByReference: async () => [],
  createParcel: async () => { carrier.labels++; return { id: 9000 + carrier.labels, tracking_number: `TEST-${carrier.labels}`, tracking_url: null, label: { normal_printer: [`https://label.example.test/${carrier.labels}.pdf`] }, shipment: { name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' } } },
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const HOUR = 3_600_000
const NOW = new Date('2026-04-10T10:00:00.000Z')
const hours = (h: number) => new Date(NOW.getTime() + h * HOUR)
const USER = 'test-user-1'
const db = () => database.client
let n = 0

async function order(over: Record<string, unknown> = {}, parcel?: Record<string, unknown>) {
  const id = `w-${++n}`
  return inside(async () => {
    await db().order.create({ data: {
      id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Prova Persona', customerEmail: `${id}@example.test`, purchaseDate: hours(-5), shipByDate: hours(26),
      shippingAddress: { AddressLine1: 'Via Prova 1', City: 'Provaville', PostalCode: '00100', CountryCode: 'IT' }, items: { create: [{ id: `${id}-line`, sku: 'TEST-JKT-M', productId: 'test-wait-p1', quantity: 1, price: '20.00' }] }, ...over,
    } as never })
    if (parcel) await db().shipment.create({ data: { id: `${id}-s`, orderId: id, warehouseId: 'test-wait-wh', carrierCode: 'SENDCLOUD', status: 'PACKED', weightGrams: 900, items: { create: [{ orderItemId: `${id}-line`, sku: 'TEST-JKT-M', productId: 'test-wait-p1', quantity: 1 }] }, ...parcel } as never })
    return id
  })
}
const wait = (orderId: string, over: Partial<Parameters<typeof setOrderWait>[1]> = {}) => inside(() => db().$transaction((tx) => setOrderWait(tx as never, { orderId, kind: 'SIZE_CHECK', reason: 'We asked the buyer if M is right', runId: 'run-1', actor: USER, now: new Date(), ...over })))
const read = (id: string) => inside(() => db().order.findUniqueOrThrow({ where: { id } }))

describe('the pure rules', () => {
  const row = (over: Record<string, unknown> = {}) => ({ shipByDate: hours(26), shipSnoozedUntil: hours(24), shipSnoozeKind: 'SIZE_CHECK', shipSnoozeReason: null, ...over })
  it('a question or a hold stops the parcel; "hide until" of a person stops nothing', () => {
    for (const kind of ['SIZE_CHECK', 'ADDRESS_CHECK', 'HOLD'] as WaitKind[]) expect(waitOf(row({ shipSnoozeKind: kind }), NOW)?.kind).toBe(kind)
    for (const kind of [null, 'PERSON', 'SOMETHING']) {
      expect(waitOf(row({ shipSnoozeKind: kind }), NOW)).toBeNull()
      expect(waitRefusal(row({ shipSnoozeKind: kind }), NOW)).toBeNull()
      expect(hiddenUntil(row({ shipSnoozeKind: kind }), NOW)).toEqual(hours(24))
    }
  })
  it('it ends by itself at its time, by the time alone', () => {
    expect(waitOf(row(), hours(23.99))).not.toBeNull()
    expect(waitOf(row(), hours(24))).toBeNull()
  })
  it('🔴 the channel moves ship-by forward: the wait still ends 2 hours before it, without any job', () => {
    expect(waitOf(row({ shipByDate: hours(6) }), hours(3.9))?.until).toEqual(hours(4))
    expect(waitOf(row({ shipByDate: hours(6) }), hours(4))).toBeNull()
    // "Hide until" was never tied to ship-by.
    expect(hiddenUntil(row({ shipByDate: hours(6), shipSnoozeKind: null }), hours(5))).toEqual(hours(24))
  })
  it('the refusal says why, until when, and what to do', () => {
    expect(waitRefusal(row({ shipSnoozeReason: 'We asked the buyer if M is right' }), NOW)).toEqual({ status: 409, body: { code: 'ORDER_WAITS', until: hours(24).toISOString(), reason: 'We asked the buyer if M is right', error: 'This parcel waits until Sat 11 Apr, 12:00. We asked the buyer if M is right. Release it first, or let the wait end by itself.' } })
  })
})

describe('on the database', () => {
  let app: FastifyInstance
  const call = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url: `/api${url}`, ...(payload === undefined ? {} : { payload: payload as object }) })
    return { status: res.statusCode, body: JSON.parse(res.body) }
  }
  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    database = await formulaDatabase()
    await inside(async () => {
      await db().warehouse.create({ data: { id: 'test-wait-wh', code: 'TEST-WAIT', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Provaville', postalCode: '00100', country: 'IT' } as never })
      const at = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-WAIT-LOC', name: 'Own warehouse', warehouseId: 'test-wait-wh' } as never })).id
      await db().product.create({ data: { id: 'test-wait-p1', sku: 'TEST-JKT-M', name: 'Test jacket M', basePrice: '20.00', totalStock: 0 } as never })
      await db().stockLevel.create({ data: { id: 'test-wait-sl', locationId: at, productId: 'test-wait-p1', quantity: 500, reserved: 0, available: 500 } })
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: unknown }).authUser = { id: USER }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../routes/orders.routes.js')).ordersRoutes)
    await app.ready()
  }, 180_000)
  beforeEach(() => { vi.setSystemTime(NOW); carrier.labels = 0 })
  afterAll(async () => { vi.useRealTimers(); await app?.close(); await database?.close() })

  describe('setting it', () => {
    it('writes all five columns and a line in the history; never later than 2 hours before ship-by', async () => {
      const id = await order()
      expect(await wait(id, { until: hours(200) })).toEqual({ ok: true, until: hours(24) })
      expect(await read(id)).toMatchObject({ shipSnoozedUntil: hours(24), shipSnoozedBy: USER, shipSnoozeKind: 'SIZE_CHECK', shipSnoozeReason: 'We asked the buyer if M is right', shipSnoozeRunId: 'run-1' })
      expect(await inside(() => db().auditLog.count({ where: { entityId: id, action: 'order.wait' } }))).toBe(1)
    })
    it('never without a ship-by time, never when 2 hours or less are left, never for an order Amazon ships or a closed one', async () => {
      const code = async (over: Record<string, unknown>, parcel?: Record<string, unknown>) => { const out = await wait(await order(over, parcel)); return out.ok === false ? out.code : 'OK' }
      expect(await code({ shipByDate: null })).toBe('NO_SHIP_BY')
      expect(await code({ shipByDate: hours(2) })).toBe('TOO_LATE')
      expect(await code({ shipByDate: hours(-1) })).toBe('TOO_LATE')
      expect(await code({ channel: 'AMAZON', fulfillmentMethod: 'FBA' })).toBe('AMAZON_SHIPS')
      expect(await code({ channel: 'AMAZON', fulfillmentMethod: null })).toBe('AMAZON_SHIPS')
      expect(await code({ status: 'CANCELLED' })).toBe('NOT_OPEN')
      expect(await code({}, { status: 'SHIPPED' })).toBe('HAS_LEFT')
      expect(await code({}, { labelAttemptId: 'a1', labelAttemptAt: NOW })).toBe('LABEL_BUYING')
      expect(await code({}, { status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/x.pdf' })).toBe('HAS_LABEL')
      expect(await code({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })).toBe('OK')
    })
    it('a question never moves what a person decided; two questions keep the later end; a hold never shortens a longer "hide until"', async () => {
      const id = await order({ shipSnoozedUntil: hours(5), shipSnoozedBy: 'somebody', shipSnoozeKind: 'PERSON' })
      expect(await wait(id)).toMatchObject({ ok: false, code: 'PUT_ASIDE' })
      expect(await wait(id, { kind: 'HOLD', runId: null, until: hours(3) })).toMatchObject({ ok: false, code: 'PUT_ASIDE' })
      expect(await wait(id, { kind: 'HOLD', runId: null })).toEqual({ ok: true, until: hours(24) })
      expect(await wait(id)).toMatchObject({ ok: false, code: 'PUT_ASIDE' })
      const two = await order()
      await wait(two, { until: hours(20) })
      expect(await wait(two, { kind: 'ADDRESS_CHECK', runId: 'run-2', until: hours(10) })).toEqual({ ok: true, until: hours(20) })
    })
    it('a person may still hold a parcel with a label: "Mark shipped" is refused then', async () => {
      const id = await order({}, { status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/y.pdf' })
      expect(await wait(id, { kind: 'HOLD', runId: null })).toMatchObject({ ok: true })
      expect((await call('POST', `/fulfillment/shipments/${id}-s/mark-shipped`, {})).body).toMatchObject({ code: 'ORDER_WAITS' })
      expect((await call('POST', `/fulfillment/shipments/${id}-s/reprint-label`, {})).body).toMatchObject({ code: 'ORDER_WAITS' })
    })
    it('ending it by run or kind touches no other wait, and never a "hide until"', async () => {
      const end = (orderId: string, over: object) => inside(() => db().$transaction((tx) => endOrderWait(tx as never, { orderId, actor: USER, ...over })))
      const id = await order()
      await wait(id)
      expect(await end(id, { runId: 'another-run' })).toBe(false)
      expect(await end(id, { kinds: ['HOLD'] })).toBe(false)
      expect(await end(id, { runId: 'run-1' })).toBe(true)
      expect(await read(id)).toMatchObject({ shipSnoozedUntil: null, shipSnoozedBy: null, shipSnoozeKind: null, shipSnoozeReason: null, shipSnoozeRunId: null })
      const hidden = await order({ shipSnoozedUntil: hours(5) })
      expect(await end(hidden, {})).toBe(false)
      expect((await read(hidden)).shipSnoozedUntil).toEqual(hours(5))
    })
    it('the `where`s say exactly what the pure rules say, also with empty columns', async () => {
      const marks: Record<string, unknown>[] = []
      for (const kind of [null, 'PERSON', 'HOLD', 'SIZE_CHECK', 'BLOCKED', UNTIL_RELEASED]) for (const until of [null, hours(-1), hours(3)]) for (const by of [null, hours(1), hours(26)]) for (const [cancelOpen, changeOpen] of [[null, null], ['ASKED', null], ['NOT_SURE', null], [null, 'ASKED'], [null, 'NOT_SURE']]) marks.push({ shipSnoozeKind: kind, shipSnoozedUntil: until, shipByDate: by, cancelOpen, changeOpen })
      const ids: string[] = []
      for (const mark of marks) ids.push(await order(mark))
      const rows = await inside(() => db().order.findMany({ where: { id: { in: ids } } }))
      const hits = async (where: object) => (await inside(() => db().order.findMany({ where: { AND: [{ id: { in: ids } }, where] }, select: { id: true } }))).map((r) => r.id).sort()
      const should = (test: (row: (typeof rows)[number]) => boolean) => rows.filter(test).map((r) => r.id).sort()
      expect(await hits(waitsWhere(NOW))).toEqual(should((r) => stopsParcel(r, NOW)))
      expect(await hits(doesNotWaitWhere(NOW))).toEqual(should((r) => !stopsParcel(r, NOW)))
      expect(await hits(hiddenWhere(NOW))).toEqual(should((r) => isHidden(r, NOW)))
      expect(await hits(notHiddenWhere(NOW))).toEqual(should((r) => !isHidden(r, NOW)))
      // On hold and Snoozed share the hidden orders: each stands in exactly one of the two.
      expect(await hits(heldByPersonWhere(NOW))).toEqual(should((r) => heldByPerson(r, NOW)))
      expect(await hits(putAsideWhere(NOW))).toEqual(should((r) => isHidden(r, NOW) && !heldByPerson(r, NOW)))
      expect(rows.filter((r) => heldByPerson(r, NOW)).every((r) => isHidden(r, NOW))).toBe(true)
      await inside(() => db().order.deleteMany({ where: { id: { in: ids } } }))
    })
  })

  describe('🔴 a cancel that is open at the channel stops the parcel at the same doors, whatever the time says', () => {
    const shipments = (id: string) => inside(() => db().shipment.count({ where: { orderId: id } }))
    const open = (id: string, cancelOpen: string | null = 'ASKED') => inside(() => db().order.update({ where: { id }, data: { cancelOpen } }))
    const no = { status: 409, body: { code: 'CANCEL_OPEN', until: null, error: expect.stringMatching(/Do not ship it/) } }
    it('no parcel, no label, no "shipped", no batch, no Amazon order; the ship-by time does not open it; the answer does', async () => {
      const bare = await order({ status: 'PENDING' })
      const packed = await order({}, {})
      const manual = await order({}, { carrierCode: 'MANUAL', trackingNumber: 'TEST-TRACK' })
      for (const id of [bare, packed, manual]) await open(id)
      const doors = async () => {
        expect(await call('POST', '/fulfillment/shipments', { orderId: bare })).toMatchObject(no)
        expect((await call('POST', '/fulfillment/shipments/bulk-create', { orderIds: [bare] })).body).toMatchObject({ created: 0 })
        expect((await call('POST', '/orders/bulk-mark-shipped', { orderIds: [bare] })).body).toMatchObject({ shipped: 0 })
        expect(await call('POST', `/fulfillment/shipments/${packed}-s/print-label`, {})).toMatchObject(no)
        expect(await call('POST', `/fulfillment/shipments/${manual}-s/mark-shipped`, {})).toMatchObject(no)
        const { claimLabelAttempt } = await import('./label-attempt.js')
        expect(await inside(() => claimLabelAttempt(`${packed}-s`, 'SENDCLOUD'))).toMatchObject({ ok: false, refusal: { code: 'CANCEL_OPEN' } })
      }
      await doors()
      vi.setSystemTime(hours(40)) // long after ship-by: a wait would be over
      await doors()
      expect([await shipments(bare), carrier.labels]).toEqual([0, 0])
      for (const id of [bare, packed]) await open(id, null)
      expect((await call('POST', '/fulfillment/shipments', { orderId: bare })).status).toBe(200)
      const { claimLabelAttempt } = await import('./label-attempt.js')
      expect(await inside(() => claimLabelAttempt(`${packed}-s`, 'SENDCLOUD'))).toMatchObject({ ok: true })
    })
    it('🔴 the same while Shopify is asked for another size: no parcel, no label, no "shipped", no wait; and the queue says why', async () => {
      const [bare, packed] = [await order({ status: 'PENDING', changeOpen: 'NOT_SURE' }), await order({ changeOpen: 'ASKED' }, {})]
      const held = { status: 409, body: { code: 'CHANGE_OPEN', until: null } }
      expect(await call('POST', '/fulfillment/shipments', { orderId: bare })).toMatchObject({ ...held, body: { ...held.body, error: expect.stringContaining('Look again') } })
      expect(await call('POST', `/fulfillment/shipments/${packed}-s/print-label`, {})).toMatchObject(held)
      expect((await call('POST', '/orders/bulk-mark-shipped', { orderIds: [bare] })).body).toMatchObject({ shipped: 0 })
      const { claimLabelAttempt } = await import('./label-attempt.js')
      expect(await inside(() => claimLabelAttempt(`${packed}-s`, 'SENDCLOUD'))).toMatchObject({ ok: false, refusal: { code: 'CHANGE_OPEN' } })
      expect(await wait(await order({ changeOpen: 'ASKED' }))).toMatchObject({ ok: false, code: 'CHANGE_OPEN' })
      const row = (await call('GET', '/fulfillment/outbound/pending-orders?tab=snoozed')).body.items?.find((r: { id: string }) => r.id === bare)
      if (row) expect(row.wait).toMatchObject({ kind: 'CHANGE' })
    })
    it('a carrier\'s scan passes: the parcel is on its way', async () => {
      const id = await order({}, { status: 'LABEL_PRINTED', trackingNumber: 'TEST-SCAN' })
      await open(id)
      const { shipShipment } = await import('./ship-shipment.service.js')
      expect((await inside(() => shipShipment({ id: `${id}-s`, source: 'carrier-scan', to: 'IN_TRANSIT' }))).outcome).toBe('shipped')
    })
    it('Release, Wake, the end of a wait and a "hide until" do not clear it; it takes no wait either', async () => {
      const id = await order({ shipSnoozedUntil: hours(5), shipSnoozeKind: 'HOLD' }, { status: 'ON_HOLD', heldReason: 'Checked by hand' })
      await open(id, 'NOT_SURE')
      await call('POST', '/fulfillment/outbound/orders/release', { orderIds: [id] })
      await call('POST', '/fulfillment/outbound/orders/wake', { orderIds: [id] })
      const { releaseForBuyer } = await import('./ship-queue-actions.service.js')
      await inside(() => releaseForBuyer(id, USER))
      expect((await call('POST', '/fulfillment/outbound/orders/snooze', { orderIds: [id], until: hours(9).toISOString() })).body).toMatchObject({ snoozed: 0, skipped: [{ reason: 'WAITS', detail: expect.stringMatching(/Do not ship it/) }] })
      expect((await read(id)).cancelOpen).toBe('NOT_SURE')
      expect(await wait(await order({ cancelOpen: 'ASKED' }))).toMatchObject({ ok: false, code: 'CANCEL_OPEN' })
      expect(await call('POST', `/fulfillment/shipments/${id}-s/print-label`, {})).toMatchObject(no)
    })
    it('the Ship queue: out of Ready, under Snoozed with the reason and no end time, and not in the badge', async () => {
      const id = await order()
      const { shipQueueToShipCount } = await import('./shipment-read.service.js')
      const before = await inside(() => shipQueueToShipCount(NOW))
      const tab = async (name: string) => (await call('GET', `/fulfillment/outbound/pending-orders?tab=${name}&pageSize=200&search=TEST-${id}`)).body.items as Array<{ id: string; wait?: unknown; snoozedUntil: unknown }>
      expect((await tab('ready')).map((o) => o.id)).toEqual([id])
      await open(id)
      expect(await tab('ready')).toEqual([])
      expect(await tab('snoozed')).toEqual([expect.objectContaining({ id, snoozedUntil: null, wait: { kind: 'CANCEL', reason: expect.stringMatching(/A cancel of this order is asked/) } })])
      expect(await inside(() => shipQueueToShipCount(NOW))).toBe(before - 1)
    })
  })

  describe('🔴 every door refuses while it waits, and opens by itself when the time is up', () => {
    const shipments = (id: string) => inside(() => db().shipment.count({ where: { orderId: id } }))
    it('make a parcel: one, several, "Ship what we have", the Orders page\'s "mark shipped"', async () => {
      const id = await order({ status: 'PENDING' })
      await wait(id)
      expect(await call('POST', '/fulfillment/shipments', { orderId: id })).toMatchObject({ status: 409, body: { code: 'ORDER_WAITS' } })
      expect((await call('POST', '/fulfillment/shipments/bulk-create', { orderIds: [id] })).body).toMatchObject({ created: 0, errors: [{ orderId: id, reason: expect.stringContaining('This parcel waits until') }] })
      expect((await call('POST', '/orders/bulk-mark-shipped', { orderIds: [id] })).body).toMatchObject({ shipped: 0, refused: [{ orderId: id, reason: expect.stringContaining('waits until') }] })
      expect(await shipments(id)).toBe(0)
      vi.setSystemTime(hours(24))
      expect((await call('POST', '/fulfillment/shipments', { orderId: id })).status).toBe(200)
    })
    it('"Ship what we have"', async () => {
      const id = await order({ items: { create: [{ id: `part-${n}-a`, sku: 'TEST-JKT-M', productId: 'test-wait-p1', quantity: 1, price: '20.00' }, { id: `part-${n}-b`, sku: 'TEST-NONE', quantity: 1, price: '20.00' }] } })
      await wait(id)
      expect(await call('POST', `/fulfillment/outbound/orders/${id}/ship-what-we-have`, {})).toMatchObject({ status: 409, body: { code: 'ORDER_WAITS' } })
      expect(await shipments(id)).toBe(0)
    })
    it('print a label: Sendcloud is never called, a manual carrier gets none either; then it works, with no job in between', async () => {
      const id = await order({}, {})
      const manual = await order({}, { carrierCode: 'MANUAL' })
      for (const o of [id, manual]) {
        await wait(o)
        expect(await call('POST', `/fulfillment/shipments/${o}-s/print-label`, {})).toMatchObject({ status: 409, body: { code: 'ORDER_WAITS' } })
      }
      expect(carrier.labels).toBe(0)
      vi.setSystemTime(hours(24))
      for (const o of [id, manual]) expect((await call('POST', `/fulfillment/shipments/${o}-s/print-label`, {})).status).toBe(200)
      expect(carrier.labels).toBe(1)
    })
    it('the claim itself refuses: a wait that began after the page read the order', async () => {
      const id = await order({}, {})
      await wait(id)
      const { claimLabelAttempt } = await import('./label-attempt.js')
      expect(await inside(() => claimLabelAttempt(`${id}-s`, 'SENDCLOUD'))).toMatchObject({ ok: false, refusal: { code: 'ORDER_WAITS' } })
      expect((await inside(() => db().shipment.findUniqueOrThrow({ where: { id: `${id}-s` } }))).labelAttemptId).toBeNull()
    })
    it('mark shipped is refused; a carrier\'s scan passes: the parcel is on its way', async () => {
      const id = await order({}, { carrierCode: 'MANUAL', trackingNumber: 'TEST-TRACK' })
      await wait(id)
      expect(await call('POST', `/fulfillment/shipments/${id}-s/mark-shipped`, {})).toMatchObject({ status: 409, body: { code: 'ORDER_WAITS' } })
      expect((await call('POST', '/fulfillment/shipments/bulk-mark-shipped', { shipmentIds: [`${id}-s`] })).body).toMatchObject({ shipped: 0, refused: [{ id: `${id}-s` }] })
      await inside(() => db().shipment.update({ where: { id: `${id}-s` }, data: { status: 'LABEL_PRINTED' } }))
      const { shipShipment } = await import('./ship-shipment.service.js')
      expect((await inside(() => shipShipment({ id: `${id}-s`, source: 'carrier-scan', to: 'IN_TRANSIT' }))).outcome).toBe('shipped')
    })
    it('Amazon\'s Buy Shipping buys nothing, and Multi-Channel Fulfilment gets no order and holds no stock', async () => {
      const amazon = await order({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })
      await wait(amazon)
      const { purchaseBuyShippingLabel } = await import('../amazon-buy-shipping.service.js')
      await expect(inside(() => purchaseBuyShippingLabel({ orderId: amazon, serviceId: 'x' }))).rejects.toThrow('This parcel waits until')
      expect(await shipments(amazon)).toBe(0)

      const shop = await order()
      await wait(shop)
      await inside(() => db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon' } }))
      const { createMCFShipment } = await import('../amazon-mcf.service.js')
      const createFulfillmentOrder = vi.fn()
      await expect(inside(() => createMCFShipment({ createFulfillmentOrder } as never, { orderId: shop }))).rejects.toThrow('This parcel waits until')
      expect(createFulfillmentOrder).not.toHaveBeenCalled()
      expect(await inside(() => db().stockReservation.count({ where: { orderId: shop } }))).toBe(0)
    })
    it('a pick batch does not take it; the pick list leaves it out and says how many', async () => {
      const id = await order({}, { status: 'DRAFT' })
      const free = await order({}, { status: 'DRAFT' })
      await wait(id)
      const { createPickBatch } = await import('./pick-batch.service.js')
      const make = () => inside(() => createPickBatch({ warehouseId: 'test-wait-wh', shipmentIds: [`${id}-s`], actor: USER }))
      await expect(make()).rejects.toMatchObject({ code: 'NOT_ELIGIBLE', details: { refused: [{ reason: 'WAITS' }] } })
      const list = (await call('GET', '/fulfillment/pick-list')).body
      const listed = list.warehouses.flatMap((w: { shipments: { shipmentId: string }[] }) => w.shipments.map((s) => s.shipmentId))
      expect(listed).toContain(`${free}-s`)
      expect(listed).not.toContain(`${id}-s`)
      expect(list.waiting).toBeGreaterThanOrEqual(1)
    })
  })

  describe('what the pages say', () => {
    it('the Ship queue: out of Ready, in Snoozed with the reason, back by itself; the old answer leaves it out', async () => {
      const id = await order({ marketplace: 'FR' })
      const tab = async (name: string) => (await call('GET', `/fulfillment/outbound/pending-orders?marketplace=FR${name ? `&tab=${name}` : ''}`)).body
      expect((await tab('ready')).items.map((o: { id: string }) => o.id)).toEqual([id])
      await wait(id)
      expect((await tab('ready')).items).toEqual([])
      expect((await tab('')).items).toEqual([])
      expect((await tab('')).counts.tomorrow).toBe(0)
      expect((await tab('snoozed')).items[0]).toMatchObject({ id, snoozedUntil: hours(24).toISOString(), wait: { kind: 'SIZE_CHECK', reason: 'We asked the buyer if M is right' } })
      expect((await tab('snoozed')).items[0]).not.toHaveProperty('shipSnoozeKind')
      vi.setSystemTime(hours(24))
      expect((await tab('ready')).counts.tabs).toMatchObject({ ready: 1, snoozed: 0 })
    })
    it('the parcel, its row and the order window say until when and why; the one next step is Release', async () => {
      const id = await order({ marketplace: 'ES' }, {})
      const said = { until: hours(24).toISOString(), reason: 'We asked the buyer if M is right' }
      await wait(id)
      expect((await call('GET', `/fulfillment/shipments/${id}-s`)).body).toMatchObject({ wait: said })
      const row = (await call('GET', '/fulfillment/shipments?tab=label_to_buy&pageSize=200')).body.items.find((s: { id: string }) => s.id === `${id}-s`)
      expect(row.wait).toEqual(said)
      expect(row.order).not.toHaveProperty('shipSnoozeKind')
      const seen = (await call('GET', `/fulfillment/outbound/orders/${id}`)).body
      expect(seen).toMatchObject({ wait: said, snooze: null, nextAction: { kind: 'end_wait' } })
      expect(seen.blockers[0]).toMatchObject({ kind: 'waits' })
    })
  })

  describe('Hold, Release, Snooze, Wake', () => {
    const act = (name: string, body: object) => call('POST', `/fulfillment/outbound/orders/${name}`, body)
    it('Hold with a reason works without a parcel; without a reason it is refused', async () => {
      const id = await order()
      expect((await act('snooze', { orderIds: [id], hold: true, reason: ' ' })).status).toBe(400)
      expect(await act('snooze', { orderIds: [id], hold: true, reason: 'The buyer may want L' })).toEqual({ status: 200, body: { snoozed: 1, until: hours(24).toISOString(), skipped: [] } })
      expect(await read(id)).toMatchObject({ shipSnoozeKind: 'HOLD', shipSnoozeReason: 'The buyer may want L', shipSnoozedBy: USER })
      const late = await order({ shipByDate: hours(1) })
      expect((await act('snooze', { orderIds: [late], hold: true, reason: 'x' })).body).toMatchObject({ snoozed: 0, until: null, skipped: [{ orderId: late, reason: 'REFUSED', detail: expect.stringContaining('no time left to wait') }] })
    })
    it('Release ends it, with and without a parcel on hold', async () => {
      const id = await order()
      await wait(id)
      expect((await act('release', { orderIds: [id] })).body).toEqual({ released: 1, shipments: 0, skipped: [], undo: [id] })
      expect(waitOf(await read(id))).toBeNull()
      const held = await order({}, { status: 'ON_HOLD', heldReason: 'Address', heldAt: NOW })
      await wait(held)
      expect((await act('release', { orderIds: [held] })).body).toMatchObject({ released: 1, shipments: 1 })
      expect((await act('release', { orderIds: [id] })).body.skipped).toMatchObject([{ reason: 'NO_SHIPMENT' }])
    })
    it('Snooze never takes a wait away without a word; Wake ends both and leaves nothing behind', async () => {
      const id = await order()
      await wait(id)
      expect((await act('snooze', { orderIds: [id], until: hours(3).toISOString() })).body).toMatchObject({ snoozed: 0, skipped: [{ reason: 'WAITS' }] })
      expect((await act('wake', { orderIds: [id] })).body).toEqual({ woken: 1, skipped: [] })
      await act('snooze', { orderIds: [id], until: hours(3).toISOString() })
      expect(await read(id)).toMatchObject({ shipSnoozeKind: 'PERSON', shipSnoozedUntil: hours(3), shipSnoozeRunId: null })
      expect((await call('POST', '/fulfillment/shipments', { orderId: id })).status).toBe(200)
    })
    it('"Release" from a chat leaves a parcel that waits for stock, and one with a paid label nobody wrote down', async () => {
      const { releaseForBuyer } = await import('./ship-queue-actions.service.js')
      for (const [heldReason, after] of [['Waiting for stock', 'ON_HOLD'], ['Label bought at the carrier but not recorded: TEST', 'ON_HOLD'], ['Size question', 'DRAFT']]) {
        const id = await order({}, { status: 'ON_HOLD', heldReason, heldAt: NOW })
        await wait(id)
        expect(await inside(() => releaseForBuyer(id, USER))).toEqual({ ok: true })
        expect(waitOf(await read(id))).toBeNull()
        expect((await inside(() => db().shipment.findUniqueOrThrow({ where: { id: `${id}-s` } }))).status).toBe(after)
      }
    })
  })

  describe('🔴 a late order with no parcel yet: held until a person presses Release', () => {
    const act = (name: string, body: object) => call('POST', `/fulfillment/outbound/orders/${name}`, body)
    const late = (over: Record<string, unknown> = {}, parcel?: Record<string, unknown>) => order({ shipByDate: hours(-30), ...over }, parcel)
    const shipments = (id: string) => inside(() => db().shipment.count({ where: { orderId: id } }))
    const hold = async (over: Record<string, unknown> = {}) => { const id = await late(over); expect((await act('hold', { orderIds: [id], reason: 'Wait for stock' })).body).toEqual({ held: 1, shipments: 0, skipped: [] }); return id }

    it('Hold writes who, why and since when, and no end; a line in the history says it', async () => {
      const id = await hold()
      expect(await read(id)).toMatchObject({ shipSnoozeKind: UNTIL_RELEASED, shipSnoozeReason: 'Wait for stock', shipSnoozedBy: USER, shipSnoozedUntil: null, shipSnoozeRunId: null, shipHeldAt: NOW })
      expect(openHoldOf(await read(id))).toEqual({ reason: 'Wait for stock', since: NOW })
      const [line] = await inside(() => db().auditLog.findMany({ where: { entityId: id } }))
      expect(line).toMatchObject({ action: 'order.wait', userId: USER, after: { until: null, kind: UNTIL_RELEASED, reason: 'Wait for stock' } })
      await act('release', { orderIds: [id] })
      const { orderHistory } = await import('../orders/order-history.js')
      const { changesOf } = await import('../change-history/history-words.js')
      const events = (await inside(() => orderHistory(id, { chats: false })))!.map((e) => [e.words, e.detail])
      expect(events).toEqual(expect.arrayContaining([['Put on hold until somebody releases it', 'Wait for stock'], ['Released', 'Wait for stock']]))
      const lines = await inside(() => db().auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } }))
      expect(lines.map((row) => changesOf(row, true).changes)).toEqual([[{ label: 'Held until it is released', from: null, to: 'Wait for stock', currency: null }], [{ label: 'On hold', from: 'Wait for stock', to: 'released', currency: null }]])
    })
    it('no parcel, no label, no "shipped", not by Amazon, not a week later either; Release opens every door', async () => {
      const id = await hold({ status: 'PENDING' })
      const amazon = await hold({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })
      const no = { status: 409, body: { code: 'ORDER_WAITS', until: null, reason: 'Wait for stock', error: 'Somebody holds this order until it is released. Wait for stock. Press “Release” in the order first.' } }
      const doors = async () => {
        expect(await call('POST', '/fulfillment/shipments', { orderId: id })).toEqual(no)
        expect((await call('POST', '/fulfillment/shipments/bulk-create', { orderIds: [id] })).body).toMatchObject({ created: 0, errors: [{ orderId: id, reason: expect.stringContaining('Somebody holds this order') }] })
        expect((await call('POST', `/fulfillment/outbound/orders/${id}/ship-what-we-have`, {})).status).toBe(409)
        expect((await call('POST', '/orders/bulk-mark-shipped', { orderIds: [id] })).body).toMatchObject({ shipped: 0, refused: [{ orderId: id }] })
        const { purchaseBuyShippingLabel } = await import('../amazon-buy-shipping.service.js')
        await expect(inside(() => purchaseBuyShippingLabel({ orderId: amazon, serviceId: 'x' }))).rejects.toThrow('Somebody holds this order')
      }
      await doors()
      vi.setSystemTime(hours(24 * 7))
      await doors()
      expect([await shipments(id), await shipments(amazon), carrier.labels]).toEqual([0, 0, 0])
      expect((await act('release', { orderIds: [id] })).body).toEqual({ released: 1, shipments: 0, skipped: [], undo: [id] })
      expect(await read(id)).toMatchObject({ shipSnoozeKind: null, shipSnoozeReason: null, shipSnoozedBy: null, shipHeldAt: null })
      expect((await call('POST', '/fulfillment/shipments', { orderId: id })).status).toBe(200)
    })
    it('only for a late order without a parcel: every other wait is as it was', async () => {
      const skipped = async (id: string) => (await act('hold', { orderIds: [id], reason: 'x' })).body.skipped
      expect(await skipped(await order())).toEqual([{ orderId: expect.any(String), reason: 'NO_SHIPMENT', detail: 'It has no shipment yet and is not late: choose until when it waits.' }])
      expect(await skipped(await order({ shipByDate: hours(1) }))).toMatchObject([{ reason: 'NO_SHIPMENT' }])
      expect(await skipped(await order({ shipByDate: null }))).toMatchObject([{ reason: 'NO_SHIPMENT' }])
      expect(await skipped(await late({ channel: 'AMAZON', fulfillmentMethod: 'FBA' }))).toMatchObject([{ reason: 'REFUSED', detail: 'Amazon ships this order: nobody can hold it.' }])
      expect(await skipped(await late({ status: 'CANCELLED' }))).toMatchObject([{ reason: 'NOT_OPEN' }])
      expect(await skipped(await late({ cancelOpen: 'ASKED' }))).toMatchObject([{ reason: 'REFUSED', detail: expect.stringContaining('A cancel of this order is asked') }])
      // A parcel that stands here is held itself, as always.
      const parcel = await late({}, { status: 'DRAFT' })
      expect((await act('hold', { orderIds: [parcel], reason: 'x' })).body).toEqual({ held: 1, shipments: 1, skipped: [] })
      expect((await read(parcel)).shipSnoozeKind).toBeNull()
      // A hold that ends by itself is still refused for it: its end has passed.
      expect((await act('snooze', { orderIds: [await late()], hold: true, reason: 'x' })).body).toMatchObject({ snoozed: 0, skipped: [{ detail: expect.stringContaining('no time left to wait') }] })
      const row = (over: Record<string, unknown> = {}) => ({ shipByDate: hours(-1), shipments: [], ...over })
      expect([noTimeToHold(row(), NOW), noTimeToHold(row({ shipByDate: hours(1) }), NOW), noTimeToHold(row({ shipByDate: null }), NOW), noTimeToHold(row({ shipments: [{ status: 'LABEL_PRINTED' }] }), NOW)]).toEqual([
        null, 'It must ship within 2 hours: there is no time left to wait.', 'This order has no ship-by time, so Nexus does not know when the wait must end.', 'It is late, and its parcel can no longer be held.',
      ])
    })
    it('nothing takes it away without a word: no question to the buyer, no "hide until", no second hold; the channel moves its time, and it stays', async () => {
      const id = await hold()
      expect(await wait(id)).toMatchObject({ ok: false })
      expect((await act('hold', { orderIds: [id], reason: 'Another' })).body).toMatchObject({ held: 0, skipped: [{ reason: 'ALREADY_HELD' }] })
      await inside(() => db().order.update({ where: { id }, data: { shipByDate: hours(26) } }))
      expect(await wait(id)).toMatchObject({ ok: false, code: 'PUT_ASIDE' })
      expect(await wait(id, { kind: 'HOLD', runId: null, until: hours(5) })).toMatchObject({ ok: false, code: 'PUT_ASIDE', words: 'Somebody holds this order until it is released. Release it first.' })
      expect((await act('snooze', { orderIds: [id], until: hours(3).toISOString() })).body).toMatchObject({ snoozed: 0, skipped: [{ reason: 'WAITS', detail: 'Somebody holds it until it is released: release it first.' }] })
      expect(await read(id)).toMatchObject({ shipSnoozeKind: UNTIL_RELEASED, shipSnoozeReason: 'Wait for stock' })
      expect(stopsParcel(await read(id), hours(40))).toBe(true)
    })
    it('🔴 the Ship queue: out of Ready and its number, under On hold with the reason, not under Snoozed; Release there ends it', async () => {
      const { shipQueueToShipCount } = await import('./shipment-read.service.js')
      const id = await late({ marketplace: 'NL' })
      const tab = async (name: string) => (await call('GET', `/fulfillment/outbound/pending-orders?marketplace=NL&tab=${name}`)).body
      const before = await inside(() => shipQueueToShipCount(NOW))
      expect((await tab('ready')).items.map((o: { id: string }) => o.id)).toEqual([id])
      await act('hold', { orderIds: [id], reason: 'Wait for stock' })
      expect((await tab('ready')).items).toEqual([])
      expect((await tab('snoozed')).items).toEqual([])
      // An order that waits for a time a person chose stands there too, with that time; the one that asked the buyer stays under Snoozed.
      const [timed, asked] = [await order({ marketplace: 'NL' }), await order({ marketplace: 'NL' })]
      expect((await act('snooze', { orderIds: [timed], hold: true, reason: 'Check the buyer', until: hours(5).toISOString() })).body).toMatchObject({ snoozed: 1 })
      await wait(asked)
      const held = await tab('held')
      expect(held.items).toEqual([
        expect.objectContaining({ id, hold: null, snoozedUntil: null, wait: { kind: UNTIL_RELEASED, reason: 'Wait for stock' } }),
        expect.objectContaining({ id: timed, hold: null, snoozedUntil: hours(5).toISOString(), wait: { kind: 'HOLD', reason: 'Check the buyer' } }),
      ])
      expect([held.total, held.counts.overdue, held.counts.tabs.held, held.counts.tabs.snoozed]).toEqual([2, 1, 2, 1])
      expect((await tab('snoozed')).items.map((o: { id: string }) => o.id)).toEqual([asked])
      expect(await inside(() => shipQueueToShipCount(NOW))).toBe(before - 1)
      expect((await act('release', { orderIds: [id, timed] })).body).toEqual({ released: 2, shipments: 0, skipped: [], undo: [id, timed] })
      expect((await tab('ready')).items.map((o: { id: string }) => o.id).sort()).toEqual([id, timed].sort())
      expect((await tab('held')).items).toEqual([])
    })
    it('the order window of Outbound says it stands still with no end, and its one step is Release', async () => {
      const id = await hold()
      const seen = (await call('GET', `/fulfillment/outbound/orders/${id}`)).body
      expect(seen).toMatchObject({ wait: { until: null, reason: 'Wait for stock' }, snooze: null, nextAction: { kind: 'end_wait', label: 'Release' } })
      expect(seen.blockers[0]).toMatchObject({ kind: 'waits' })
    })
    it('Undo of the release: the same hold, since the same day, by the same person; not when a parcel is made meanwhile', async () => {
      const id = await hold()
      vi.setSystemTime(hours(50))
      await act('release', { orderIds: [id] })
      expect((await act('release/undo', { orderIds: [id] })).body).toEqual({ held: 1, skipped: [] })
      expect(await read(id)).toMatchObject({ shipSnoozeKind: UNTIL_RELEASED, shipSnoozeReason: 'Wait for stock', shipSnoozedBy: USER, shipHeldAt: NOW })
      await act('release', { orderIds: [id] })
      expect((await call('POST', '/fulfillment/shipments', { orderId: id })).status).toBe(200)
      expect((await act('release/undo', { orderIds: [id] })).body).toMatchObject({ held: 0, skipped: [{ reason: 'REFUSED' }] })
    })
    it('the buyer is blocked and found safe again: the hold is there as it was', async () => {
      const { blockOrder, unblockOrder } = await import('./order-wait.js')
      const id = await hold()
      expect(await inside(() => db().$transaction((tx) => blockOrder(tx as never, { orderId: id, reason: 'This buyer is blocked', actor: 'boss' })))).toBe(true)
      expect((await read(id)).shipSnoozeKind).toBe('BLOCKED')
      expect(await inside(() => db().$transaction((tx) => unblockOrder(tx as never, { orderId: id, actor: 'boss', why: 'safe', goOn: true })))).toBe(true)
      expect(await read(id)).toMatchObject({ shipSnoozeKind: UNTIL_RELEASED, shipSnoozeReason: 'Wait for stock', shipSnoozedBy: USER, shipHeldAt: NOW })
    })
  })
})
