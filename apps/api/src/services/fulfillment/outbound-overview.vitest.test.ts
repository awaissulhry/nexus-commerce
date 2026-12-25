/**
 * Outbound v2 visual pass (B1 + B2) — the pipeline and today count reads, and the Shipments `stage=` / `reason=` chips,
 * on real SQL (PGlite with the production schema and policies). Fake ids and names only.
 *
 *   pipeline: every node from a known set of parcels; the nodes add up to the tabs; Σ reasons = the Exceptions tab;
 *             a binned / cancelled parcel counts nowhere; TOO_LARGE when the readiness read refuses
 *   today:    the Rome day at 23:30 UTC on a winter night and on the March clock-change day; one part per due order;
 *             an Amazon-shipped order is never due; per hour by the Rome clock
 *   chips:    stage narrows Label to buy; each reason's rows are exactly the rows `exceptionReasonOf` names
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
const readinessMode = vi.hoisted(() => ({ tooLarge: false }))
vi.mock('./ship-readiness.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./ship-readiness.js')>()
  return {
    ...real,
    loadShipReadiness: async (...args: Parameters<typeof real.loadShipReadiness>) => {
      if (readinessMode.tooLarge) throw new real.ShipQueueTooLargeError()
      return real.loadShipReadiness(...args)
    },
  }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const HOUR = 3_600_000
const at = (iso: string) => new Date(iso)

async function seedOrder(key: string, data: Record<string, unknown> = {}) {
  await (database.client as any).order.create({
    data: {
      id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
      totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, purchaseDate: at('2026-12-01T10:00:00Z'),
      ...data,
    },
  })
}
async function seedShipment(key: string, data: Record<string, unknown>) {
  await (database.client as any).shipment.create({ data: { id: `test-ship-${key}`, orderId: `test-order-${key}`, currencyCode: 'EUR', ...data } })
}

// ── pipeline ───────────────────────────────────────────────────────────────────────────────────────────────────────

describe('GET /fulfillment/outbound/pipeline — outboundPipeline', () => {
  const P = at('2026-12-11T12:00:00Z')
  const ago = (h: number) => new Date(P.getTime() - h * HOUR)

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      // The Ship queue: one late, one not, one snoozed; an order Amazon ships is never in it.
      await seedOrder('q1', { shipByDate: ago(1) })
      await seedOrder('q2', { status: 'PENDING', shipByDate: ago(-48) })
      await seedOrder('q3', { shipByDate: ago(-5), shipSnoozedUntil: ago(-24) })
      await seedOrder('amz', { channel: 'AMAZON', shipByDate: ago(1) })
      // Parcels, one per order.
      const parcel = async (key: string, shipBy: Date, data: Record<string, unknown>, order: Record<string, unknown> = {}) => {
        await seedOrder(key, { shipByDate: shipBy, ...order })
        await seedShipment(key, data)
      }
      await parcel('hold', ago(2), { status: 'ON_HOLD' })
      // R-V7: a held parcel whose order left the queue (cancelled) is a hold of its own; 'hold' above is one hold, not two.
      await parcel('hold-alone', ago(-24), { status: 'ON_HOLD' }, { status: 'CANCELLED' })
      await parcel('draft', ago(1), { status: 'DRAFT' })
      await parcel('picked', ago(-24), { status: 'PICKED', pickedAt: ago(1) })
      await parcel('packed', ago(3), { status: 'PACKED', packedAt: ago(1) })
      await parcel('lbl-old', ago(-1), { status: 'LABEL_PRINTED', labelPrintedAt: ago(50) })
      await parcel('lbl-new', ago(-1), { status: 'LABEL_PRINTED', labelPrintedAt: ago(1) })
      await parcel('transit', ago(30), { status: 'IN_TRANSIT', shippedAt: ago(24), lastTrackingCode: 'EXCEPTION', lastTrackingAt: ago(2) }, { status: 'SHIPPED' })
      await parcel('noscan', ago(90), { status: 'SHIPPED', carrierCode: 'SENDCLOUD', shippedAt: ago(80) }, { status: 'SHIPPED' })
      await parcel('upload', ago(30), { status: 'SHIPPED', carrierCode: 'MANUAL', shippedAt: ago(10), trackingPushError: 'refused' }, { status: 'SHIPPED' })
      await parcel('deliv-new', ago(60), { status: 'DELIVERED', shippedAt: ago(70), deliveredAt: ago(48) }, { status: 'DELIVERED' })
      await parcel('deliv-old', ago(300), { status: 'DELIVERED', shippedAt: ago(290), deliveredAt: ago(240) }, { status: 'DELIVERED' })
      await parcel('returned', ago(300), { status: 'RETURNED', shippedAt: ago(290) }, { status: 'RETURNED' })
      await parcel('bin', ago(1), { status: 'DRAFT', deletedAt: ago(1) }, { status: 'SHIPPED' })
      await parcel('cancel', ago(1), { status: 'CANCELLED' }, { status: 'CANCELLED' })
      // Tracking uploads: failed, dead, waiting > 24 h, and a fresh pending one (not waiting yet).
      const log = (shipmentKey: string, status: string, createdAt?: Date) => (database.client as any).trackingMessageLog.create({
        data: { shipmentId: `test-ship-${shipmentKey}`, channel: 'EBAY', status, requestPayload: {}, ...(createdAt ? { createdAt } : {}) },
      })
      await log('upload', 'FAILED')
      await log('noscan', 'DEAD_LETTER')
      await log('transit', 'PENDING', ago(30))
      await log('deliv-new', 'PENDING', ago(1))
    })
  }, 180_000)

  afterAll(async () => { await database?.close() })

  it('one number per node, late from the order ship-by, branches beside them', async () => {
    const { outboundPipeline } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundPipeline(P))
    expect(answer.generatedAt).toBe(P.toISOString())
    expect(answer.nodes).toEqual({
      queue: { count: 2, late: 1 },
      toPick: { count: 1, late: 1 },
      toPack: { count: 1, late: 0 },
      packedNoLabel: { count: 1, late: 1 },
      // R-V7: 'lbl-old' (printed 50 h ago, no pickup) is an exception, so it counts there only.
      labelPrinted: { count: 1, late: 0 },
      // R-V7: both parcels on the way are exceptions (scan EXCEPTION, 80 h without a scan), so they count there only.
      onTheWay: { count: 0, late: null },
      delivered: { count: 1, late: null, since: '2026-12-04T23:00:00.000Z', days: 7 },
      exceptions: { count: 5, late: null },
      // R-V7: 'hold' counts once (on its order, = Pack's Problem shelf); only 'hold-alone' counts as a parcel.
      onHold: { orders: 1, parcels: 1 },
      tracking: { failed: 2, waiting: 1 },
    })
    expect(answer.queue).toMatchObject({ toShip: 2, late: 1, held: 1, snoozed: 1, readiness: 'OK' })
    expect((answer.queue.ready ?? 0) + (answer.queue.waiting ?? 0)).toBe(answer.queue.toShip)
  })

  it('parcels per status leave the bin and CANCELLED out; the main nodes add up to the tabs', async () => {
    const { outboundPipeline } = await import('./outbound-overview.service.js')
    // 'hold' and 'hold-alone' are both ON_HOLD parcels; the On hold node counts 'hold' once, on its order.
    const answer = await inside(() => outboundPipeline(P))
    expect(answer.parcels).toEqual({
      draft: 1, readyToPick: 0, picked: 1, packed: 1, onHold: 2, labelPrinted: 2, shipped: 2, inTransit: 1, delivered: 2, returned: 1,
    })
    expect(answer.parcelsLate).toEqual({ draft: 1, readyToPick: 0, picked: 0, packed: 1, onHold: 1, labelPrinted: 0 })
    expect(answer.tabs).toEqual({ labelToBuy: 3, labelPrinted: 1, inTransit: 0, delivered: 2, exceptions: 5 })
    expect(answer.nodes.labelPrinted.count).toBe(answer.tabs.labelPrinted)
    const n = answer.nodes
    expect(n.toPick.count + n.toPack.count + n.packedNoLabel.count).toBe(answer.tabs.labelToBuy)
  })

  it('exception reasons: one each, Σ = the Exceptions tab', async () => {
    const { outboundPipeline } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundPipeline(P))
    expect(answer.exceptions.byReason).toEqual({
      EXCEPTION: 1, DELIVERY_ATTEMPTED: 0, RETURNED_TO_SENDER: 0, RETURNED: 1, LABEL_STILL_PAID: 0, LABEL_OUTDATED: 0, UPLOAD_FAILED: 1, NO_PICKUP_48H: 1, NO_SCAN_72H: 1,
    })
    const sum = Object.values(answer.exceptions.byReason!).reduce((a, b) => a + b, 0)
    expect(sum).toBe(answer.exceptions.total)
    expect(answer.exceptions.total).toBe(answer.tabs.exceptions)
  })

  it('tracking = the Tracking screen counts; carrier scans by last code', async () => {
    const { outboundPipeline } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundPipeline(P))
    // Missing: 'deliv-old' left without a number, and its channel was told nothing (06-7).
    expect(answer.tracking).toMatchObject({ pending: 2, inFlight: 0, failed: 1, dead: 1, sent: 0, missing: 1, waiting: 1 })
    expect(answer.carrierScan).toEqual({ byCode: { EXCEPTION: 1 }, noScan: 2 })
  })

  it('a queue too large to split by stock: ready / waiting null, TOO_LARGE, every other count still there', async () => {
    const { outboundPipeline } = await import('./outbound-overview.service.js')
    readinessMode.tooLarge = true
    try {
      const answer = await inside(() => outboundPipeline(P))
      expect(answer.queue).toEqual({ toShip: 2, late: 1, held: 1, snoozed: 1, ready: null, waiting: null, readiness: 'TOO_LARGE' })
      expect(answer.nodes.queue).toEqual({ count: 2, late: 1 })
    } finally {
      readinessMode.tooLarge = false
    }
  })

  it('Shipments `stage=`: narrows Label to buy rows and total; the tab counts stay the tabs\' own', async () => {
    const { shipmentsTab } = await import('./shipment-read.service.js')
    const packed = await inside(() => shipmentsTab({ stage: 'packed' }, 'label_to_buy'))
    expect(packed.total).toBe(1)
    expect(packed.items.map((s: any) => s.status)).toEqual(['PACKED'])
    expect(packed.counts.tabs.labelToBuy).toBe(3)
    const early = await inside(() => shipmentsTab({ stage: 'DRAFT,ready-to-pick' }, 'label_to_buy'))
    expect(early.items.map((s: any) => s.id)).toEqual(['test-ship-draft'])
    const unknown = await inside(() => shipmentsTab({ stage: 'nonsense' }, 'label_to_buy'))
    expect(unknown.total).toBe(3)
  })

  it('Shipments `reason=`: each reason\'s rows are exactly the rows exceptionReasonOf names; Σ = the tab', async () => {
    const { shipmentsTab, EXCEPTION_REASONS } = await import('./shipment-read.service.js')
    const all = await inside(() => shipmentsTab({ pageSize: 200 }, 'exceptions'))
    let sum = 0
    for (const reason of EXCEPTION_REASONS) {
      const page = await inside(() => shipmentsTab({ reason: reason.toLowerCase().replace(/_/g, '-'), pageSize: 200 }, 'exceptions'))
      sum += page.total
      expect(page.items.every((s: any) => s.exceptionReason === reason)).toBe(true)
      expect(page.items.map((s: any) => s.id).sort()).toEqual(all.items.filter((s: any) => s.exceptionReason === reason).map((s: any) => s.id).sort())
    }
    expect(sum).toBe(all.total)
    const two = await inside(() => shipmentsTab({ reason: 'RETURNED,UPLOAD_FAILED' }, 'exceptions'))
    expect(two.items.map((s: any) => s.id).sort()).toEqual(['test-ship-returned', 'test-ship-upload'])
  })
})

// ── today ──────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('GET /fulfillment/outbound/today — outboundToday', () => {
  // 23:30 UTC on Thu 10 Dec 2026 = 00:30 on Fri 11 Dec in Rome: "today" is 11 Dec.
  const NOW = at('2026-12-10T23:30:00Z')

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      // Due today (Rome 11 Dec), one per part.
      await seedOrder('a', { shipByDate: at('2026-12-11T10:00:00Z') })                       // no parcel, 11:00 Rome
      await seedOrder('g', { shipByDate: at('2026-12-11T15:00:00Z') })                       // its only parcel binned → no parcel, 16:00
      await seedShipment('g', { status: 'DRAFT', packedAt: at('2026-12-10T23:10:00Z'), deletedAt: at('2026-12-10T23:12:00Z') })
      await seedOrder('b', { shipByDate: at('2026-12-11T22:30:00Z') })                       // labelled, 23:30 Rome
      await seedShipment('b', { status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', serviceName: 'GLS Standard', labelPrintedAt: at('2026-12-10T23:10:00Z') })
      await seedOrder('c', { status: 'SHIPPED', shipByDate: at('2026-12-10T23:15:00Z') })    // shipped late, 00:15 Rome
      await seedShipment('c', { status: 'SHIPPED', shippedAt: at('2026-12-10T23:20:00Z'), labelPrintedAt: at('2026-12-10T23:05:00Z'), carrierCode: 'SENDCLOUD', serviceName: 'GLS Standard' })
      await seedOrder('d', { shipByDate: at('2026-12-11T12:00:00Z') })                       // in progress, 13:00 Rome
      await seedShipment('d', { status: 'PACKED', packedAt: at('2026-12-10T23:05:00Z') })
      // Not due today: yesterday in Rome (overdue, still in the queue), Amazon ships it, cancelled, tomorrow.
      await seedOrder('e', { shipByDate: at('2026-12-10T22:30:00Z') })
      await seedOrder('amz', { channel: 'AMAZON', shipByDate: at('2026-12-11T10:00:00Z') })
      await seedOrder('x', { status: 'CANCELLED', shipByDate: at('2026-12-11T10:00:00Z') })
      await seedOrder('t', { shipByDate: at('2026-12-11T23:00:00Z') })
      // The March clock-change day (CEST from 02:00): 21:45 UTC = 23:45 Rome on 29 Mar; 22:10 UTC is already 30 Mar.
      await seedOrder('dst-in', { shipByDate: at('2026-03-29T21:45:00Z') })
      await seedOrder('dst-out', { shipByDate: at('2026-03-29T22:10:00Z') })
    })
  }, 180_000)

  afterAll(async () => { await database?.close() })

  it('the Rome day at 23:30 UTC in winter; one part per due order; Amazon, cancelled, yesterday and tomorrow left out', async () => {
    const { outboundToday } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundToday(NOW))
    expect(answer).toMatchObject({
      generatedAt: NOW.toISOString(), zone: 'Europe/Rome', day: '2026-12-11',
      dayStart: '2026-12-10T23:00:00.000Z', dayEnd: '2026-12-11T23:00:00.000Z',
      // overdueOpen: 'e' (yesterday in Rome) and the two March orders, all still in the queue.
      due: { total: 5, shipped: 1, labelled: 1, inProgress: 1, noParcel: 2, overdueOpen: 3 },
      byHourCapped: false,
    })
  })

  it('done today: a binned parcel counts nowhere; shipped after the ship-by is late', async () => {
    const { outboundToday } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundToday(NOW))
    expect(answer.done).toEqual({ picked: 0, packed: 1, labelled: 2, shipped: 1, shippedLate: 1 })
    expect(answer.labels).toEqual([{ carrierCode: 'SENDCLOUD', serviceName: 'GLS Standard', count: 2 }])
  })

  it('per Rome hour of the ship-by: open vs done', async () => {
    const { outboundToday } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundToday(NOW))
    const busy = answer.byHour!.filter((h) => h.open || h.done)
    expect(busy).toEqual([
      { hour: 0, open: 0, done: 1 }, { hour: 11, open: 1, done: 0 }, { hour: 13, open: 1, done: 0 },
      { hour: 16, open: 1, done: 0 }, { hour: 23, open: 1, done: 0 },
    ])
    expect(answer.byHour).toHaveLength(24)
  })

  it('the March clock-change day: a 23-hour Rome day, 23:45 is today and 00:10 is tomorrow', async () => {
    const { outboundToday } = await import('./outbound-overview.service.js')
    const answer = await inside(() => outboundToday(at('2026-03-29T21:30:00Z')))
    expect(answer).toMatchObject({ day: '2026-03-29', dayStart: '2026-03-28T23:00:00.000Z', dayEnd: '2026-03-29T22:00:00.000Z' })
    expect(answer.due).toMatchObject({ total: 1, noParcel: 1 })
    expect(answer.byHour!.filter((h) => h.open)).toEqual([{ hour: 23, open: 1, done: 0 }])
  })
})
