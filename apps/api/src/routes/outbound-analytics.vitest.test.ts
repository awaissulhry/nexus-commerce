/**
 * Outbound T3 (S3 / D6) — GET /api/fulfillment/outbound/analytics tells the truth: cost totals split by where each cost
 * came from (Shipment.costSource), the Sendcloud part marked as an estimate, how many shipped shipments carry a cost,
 * the leaderboard by the signed-in user's name, and a shipment in the bin left out.
 *
 * Real SQL (PGlite with the production schema) and the real route plugin; fake ids only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../lib/queue.js', () => {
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
vi.mock('../services/advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const HOUR = 3_600_000

describe('Outbound T3 — analytics: cost by source, Sendcloud estimated, coverage, names', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      await database.client.userProfile.create({ data: { id: 'test-user-anna', email: 'anna@example.test', displayName: 'Anna Test' } as never })
      await database.client.userProfile.create({ data: { id: 'test-user-noname', email: 'noname@example.test' } as never })
      await database.client.userProfile.create({ data: { id: 'test-user-mailname', email: 'mail@example.test', displayName: 'mail@example.test' } as never })
      await database.client.userProfile.create({ data: { id: 'test-user-blank', email: 'blank@example.test', displayName: '   ' } as never })
      const shipped = new Date(Date.now() - 2 * HOUR)
      const make = async (key: string, data: Record<string, unknown>) => {
        await database.client.order.create({
          data: {
            id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR',
            totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, purchaseDate: new Date(Date.now() - 30 * HOUR),
          } as never,
        })
        await database.client.shipment.create({
          data: { orderId: `test-order-${key}`, status: 'SHIPPED', shippedAt: shipped, currencyCode: 'EUR', ...data } as never,
        })
      }
      await make('bs', { carrierCode: 'AMAZON_BUY_SHIPPING', costCents: 550, costSource: 'BUY_SHIPPING_QUOTE', packedBy: 'test-user-anna', packedAt: shipped })
      await make('sc1', { carrierCode: 'SENDCLOUD', costCents: 490, costSource: 'SENDCLOUD_ESTIMATE', pickedBy: 'test-user-anna' })
      await make('sc2', { carrierCode: 'SENDCLOUD', costCents: 510, costSource: 'SENDCLOUD_ESTIMATE', packedBy: 'legacy free text' })
      await make('old', { carrierCode: 'SENDCLOUD', costCents: 700, costSource: null })
      await make('nn', { carrierCode: 'MANUAL', packedBy: 'test-user-noname' })
      await make('mn', { carrierCode: 'MANUAL', packedBy: 'test-user-mailname' })
      await make('lm', { carrierCode: 'MANUAL', packedBy: 'legacy.packer@example.test' })
      await make('lm2', { carrierCode: 'MANUAL', packedBy: 'legacy.packer@example.test' })
      await make('fw', { carrierCode: 'MANUAL', packedBy: 'wide\uFF20example.test' })
      await make('at', { carrierCode: 'MANUAL', packedBy: 'bracket [at] example.test' })
      await make('bl', { carrierCode: 'MANUAL', packedBy: 'test-user-blank' })
      await make('none', { carrierCode: 'MANUAL' })
      await make('bin', { carrierCode: 'SENDCLOUD', costCents: 9900, costSource: 'SENDCLOUD_ESTIMATE', deletedAt: new Date(), packedBy: 'test-user-anna' })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('splits cost by source, marks the Sendcloud part estimated, counts coverage, leaves the bin out', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })
    expect(response.statusCode).toBe(200)
    const body = JSON.parse(response.body)
    expect(body.totals).toEqual({ shipped: 12, totalCostCents: 2250, avgCostCents: 563 })
    expect(body.cost).toEqual({
      bySource: [
        { source: 'SENDCLOUD_ESTIMATE', count: 2, totalCostCents: 1000, estimated: true },
        { source: 'UNKNOWN', count: 1, totalCostCents: 700, estimated: false },
        { source: 'BUY_SHIPPING_QUOTE', count: 1, totalCostCents: 550, estimated: false },
      ],
      estimatedCostCents: 1000,
      estimated: true,
      coverage: { withCost: 4, total: 12 },
    })
    const carriers = Object.fromEntries(body.byCarrier.map((c: { carrierCode: string }) => [c.carrierCode, c]))
    expect(carriers.SENDCLOUD).toMatchObject({ count: 3, totalCostCents: 1700, estimated: true })
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 1, totalCostCents: 550, estimated: false })
    expect(carriers.MANUAL).toMatchObject({ count: 8, costCount: 0, totalCostCents: 0, avgCostCents: null, estimated: false })
    expect(carriers.SENDCLOUD).toMatchObject({ costCount: 3, avgCostCents: 567 })
  })

  it('the leaderboard names the signed-in user; an old free-text value has no name', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    expect(body.byPicker[0]).toEqual(expect.objectContaining({ operator: 'test-user-anna', displayName: 'Anna Test', known: true, count: 2 }))
    const byOperator = Object.fromEntries(body.byPicker.map((p: { operator: string }) => [p.operator, p]))
    expect(byOperator['legacy free text']).toEqual(expect.objectContaining({ displayName: null, known: false, count: 1 }))
  })

  it('ov2 B1 — never sends an e-mail address or anything worked out from one', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })
    expect(response.statusCode).toBe(200)
    expect(response.body).not.toContain('@')
    expect(response.body).not.toContain('\uFF20')
    expect(response.body.toLowerCase()).not.toContain('[at]')
    const body = JSON.parse(response.body)
    type Row = { operator: string; displayName: string | null; known: boolean; hidden: boolean; name?: unknown; count: number }
    const rows: Row[] = body.byPicker
    const seeded = [
      'anna@example.test', 'noname@example.test', 'mail@example.test', 'blank@example.test',
      'legacy.packer@example.test', 'wide\uFF20example.test', 'bracket [at] example.test',
    ]
    const sha = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 12)
    for (const row of rows) {
      for (const value of [row.operator, row.displayName]) {
        if (value == null) continue
        const v = value.toLowerCase()
        for (const mail of seeded) {
          expect(v).not.toContain(mail.toLowerCase())
          expect(v).not.toContain(mail.split(/@|\uFF20| \[at\] /)[0].toLowerCase() + '@')
          expect(v).not.toContain(sha(mail))
        }
      }
    }
    const byOperator = Object.fromEntries(rows.map((p) => [p.operator, p]))
    expect(byOperator['test-user-anna']).toMatchObject({ displayName: 'Anna Test', known: true, hidden: false })
    // Known, no name (never the e-mail): displayName null; the web says "A teammate".
    expect(byOperator['test-user-noname']).toMatchObject({ displayName: null, known: true, hidden: false })
    // A display name that is itself an e-mail is not a name; a whitespace-only name is none.
    expect(byOperator['test-user-mailname']).toMatchObject({ displayName: null, known: true, hidden: false })
    expect(byOperator['test-user-blank']).toMatchObject({ displayName: null, known: true, hidden: false })
    // Plain old free text: as before, no name and shown as itself.
    expect(byOperator['legacy free text']).toMatchObject({ displayName: null, known: false, hidden: false })
    // E-mail-shaped free text (plain, fullwidth ＠, [at]) → per-answer keys in leaderboard order; the busiest (2) first.
    expect(byOperator['hidden-1']).toEqual(expect.objectContaining({ displayName: null, known: false, hidden: true, count: 2 }))
    const hidden = rows.filter((r) => r.hidden).map((r) => r.operator).sort()
    expect(hidden).toEqual(['hidden-1', 'hidden-2', 'hidden-3'])
    expect(rows).toHaveLength(8)
    // The deprecated `name` alias is gone from every row (the web reads displayName / known / hidden).
    expect(rows.filter((r) => 'name' in r)).toEqual([])
  })
})

type Carrier = { carrierCode: string; count: number; costCount: number; avgCostCents: number | null; lateCount: number; onTimeCount: number; lateRate: number | null }
type Sla = { onTime: number; late: number; lateRate: number | null }
type ChannelSla = { channel: string; lateCount: number; onTimeCount: number; lateRate: number | null }
type MarketSla = { channel: string; marketplace: string | null; lateCount: number; onTimeCount: number; lateRate: number | null }
type Insight = { kind: 'cost' | 'reliability'; message: string; carrierCode?: string }
type Totals = { shipped: number; totalCostCents: number; avgCostCents: number | null }
type CostBlock = {
  bySource: Array<{ source: string; count: number; totalCostCents: number; estimated: boolean }>
  estimatedCostCents: number; estimated: boolean; coverage: { withCost: number; total: number }
}

/**
 * A shipment with no stored cost is unknown, not €0: the per-carrier average is over the shipments that carry a cost,
 * and the cheapest-carrier insight compares only carriers with at least 5 shipments AND at least 5 known costs.
 * Each case gets its own database with 6 shipments per carrier; `cost: null` = no stored cost.
 */
function carrierSet(
  title: string,
  rows: Array<{ carrier: string; cost: number | null; source?: string; late?: boolean; noShipBy?: boolean; onTheDot?: boolean }>,
  check: (body: {
    byCarrier: Carrier[]; insights: Insight[]; sla: Sla; byChannelSLA: ChannelSla[]; byMarketplaceSLA: MarketSla[]
    totals: Totals; cost: CostBlock
  }) => void,
) {
  describe(title, () => {
    let app: FastifyInstance

    beforeAll(async () => {
      database = await formulaDatabase()
      await inside(async () => {
        const shipped = new Date(Date.now() - 2 * HOUR)
        let n = 0
        for (const row of rows) {
          n++
          await database.client.order.create({
            data: {
              id: `test-order-set-${n}`, channel: 'EBAY', channelOrderId: `TEST-SET-${n}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR',
              totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {},
              purchaseDate: new Date(Date.now() - 30 * HOUR),
              shipByDate: row.noShipBy ? null : new Date(shipped.getTime() + (row.onTheDot ? 0 : row.late ? -HOUR : HOUR)),
            } as never,
          })
          await database.client.shipment.create({
            data: {
              orderId: `test-order-set-${n}`, status: 'SHIPPED', shippedAt: shipped, currencyCode: 'EUR', carrierCode: row.carrier,
              ...(row.cost != null ? { costCents: row.cost, costSource: row.source ?? 'BUY_SHIPPING_QUOTE' } : {}),
            } as never,
          })
        }
      })
      app = Fastify()
      app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
      const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
      await app.register(fulfillmentRoutes, { prefix: '/api' })
      await app.ready()
    }, 180_000)

    afterAll(async () => {
      await app?.close()
      await database?.close()
    })

    it('per-carrier average over known costs; insights compare only costed carriers', async () => {
      const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })
      expect(response.statusCode).toBe(200)
      check(JSON.parse(response.body))
    })
  })
}

const six = (carrier: string, cost: (i: number) => number | null, late = false) =>
  Array.from({ length: 6 }, (_, i) => ({ carrier, cost: cost(i), late }))

carrierSet(
  'Outbound analytics — MANUAL with no costs is never cheapest; reliability still fires for it',
  [
    ...six('MANUAL', () => null, true),
    ...six('SENDCLOUD', (i) => (i < 5 ? 450 : null)),
    ...six('AMAZON_BUY_SHIPPING', () => 700),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    expect(carriers.MANUAL).toMatchObject({ count: 6, costCount: 0, avgCostCents: null })
    // Partly costed: 5 of 6 carry a cost → average over the 5 (450), not over all 6 (375).
    expect(carriers.SENDCLOUD).toMatchObject({ count: 6, costCount: 5, avgCostCents: 450 })
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 6, costCount: 6, avgCostCents: 700 })
    const cost = body.insights.filter((i) => i.kind === 'cost')
    expect(cost).toHaveLength(1)
    expect(cost[0]).toMatchObject({ carrierCode: 'AMAZON_BUY_SHIPPING' })
    expect(cost[0].message).toContain('AMAZON_BUY_SHIPPING → SENDCLOUD')
    expect(cost.some((i) => i.message.includes('MANUAL'))).toBe(false)
    expect(body.insights.filter((i) => i.kind === 'reliability')).toEqual([
      expect.objectContaining({ carrierCode: 'MANUAL' }),
    ])
  },
)

carrierSet(
  'Outbound analytics — a carrier with fewer than 5 known costs is not compared, however cheap',
  [
    ...six('MANUAL', (i) => (i < 4 ? 100 : null)),
    ...six('SENDCLOUD', () => 450),
    ...six('AMAZON_BUY_SHIPPING', () => 700),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    expect(carriers.MANUAL).toMatchObject({ count: 6, costCount: 4, avgCostCents: 100 })
    const cost = body.insights.filter((i) => i.kind === 'cost')
    expect(cost).toHaveLength(1)
    expect(cost[0].message).toContain('AMAZON_BUY_SHIPPING → SENDCLOUD')
    expect(cost.some((i) => i.message.includes('MANUAL'))).toBe(false)
  },
)

const rowsOf = (carrier: string, n: number, extra: { late?: boolean; noShipBy?: boolean; onTheDot?: boolean } = {}) =>
  Array.from({ length: n }, () => ({ carrier, cost: null, ...extra }))

carrierSet(
  'ov2 B2 — carrier late rate counts only shipments with a ship-by, the same set as the tile',
  [
    ...rowsOf('MANUAL', 6, { noShipBy: true }),
    ...rowsOf('SENDCLOUD', 2, { late: true }),
    ...rowsOf('SENDCLOUD', 3),
    ...rowsOf('SENDCLOUD', 4, { noShipBy: true }),
    ...rowsOf('AMAZON_BUY_SHIPPING', 1),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    // Only no-ship-by shipments: no late rate at all (was 0.0%).
    expect(carriers.MANUAL).toMatchObject({ count: 6, lateCount: 0, onTimeCount: 0, lateRate: null })
    // Mixed: 2 late ÷ (2 late + 3 on time); the 4 without a ship-by are left out (was 2 ÷ 9).
    expect(carriers.SENDCLOUD).toMatchObject({ count: 9, lateCount: 2, onTimeCount: 3, lateRate: 0.4 })
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 1, lateCount: 0, onTimeCount: 1, lateRate: 0 })
    // Carriers add up to the tile, and the tile to the channel table (every shipment here is one channel).
    const late = body.byCarrier.reduce((sum, c) => sum + c.lateCount, 0)
    const onTime = body.byCarrier.reduce((sum, c) => sum + c.onTimeCount, 0)
    expect({ late, onTime }).toEqual({ late: body.sla.late, onTime: body.sla.onTime })
    expect(body.sla).toEqual({ late: 2, onTime: 4, lateRate: 2 / 6 })
    expect(body.byChannelSLA).toEqual([expect.objectContaining({ channel: 'EBAY', lateCount: 2, onTimeCount: 4, lateRate: 2 / 6 })])
    // MANUAL has volume but no rate: never flagged as unreliable.
    expect(body.insights.filter((i) => i.kind === 'reliability' && i.carrierCode === 'MANUAL')).toEqual([])
  },
)

carrierSet(
  'ov2 B2 — reliability needs 5 shipments with a ship-by; shipped exactly at the ship-by is on time',
  [
    // 6 shipments, only 1 with a ship-by (late): 100% of one is not a trend, so no reliability warning.
    ...rowsOf('MANUAL', 1, { late: true }),
    ...rowsOf('MANUAL', 5, { noShipBy: true }),
    ...rowsOf('SENDCLOUD', 6),
    ...rowsOf('AMAZON_BUY_SHIPPING', 5),
    // Boundary: shippedAt === shipByDate.
    ...rowsOf('AMAZON_BUY_SHIPPING', 1, { onTheDot: true }),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    expect(carriers.MANUAL).toMatchObject({ count: 6, lateCount: 1, onTimeCount: 0, lateRate: 1 })
    expect(body.insights.filter((i) => i.kind === 'reliability')).toEqual([])
    // On the dot = on time, in every table that reads the verdict.
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 6, lateCount: 0, onTimeCount: 6, lateRate: 0 })
    expect(body.sla).toEqual({ late: 1, onTime: 12, lateRate: 1 / 13 })
    expect(body.byChannelSLA).toEqual([expect.objectContaining({ channel: 'EBAY', lateCount: 1, onTimeCount: 12 })])
    expect(body.byMarketplaceSLA).toEqual([expect.objectContaining({ channel: 'EBAY', marketplace: 'IT', lateCount: 1, onTimeCount: 12 })])
  },
)

carrierSet(
  'ov2 R12 — a stored cost of 0 (a manual label) is no cost: out of the totals, the average, the sources and the coverage',
  [
    // The local seed's shape: a manual label stores 0 under a cost source (here the Sendcloud estimate).
    ...Array.from({ length: 2 }, () => ({ carrier: 'MANUAL', cost: 0, source: 'SENDCLOUD_ESTIMATE' })),
    ...Array.from({ length: 6 }, () => ({ carrier: 'SENDCLOUD', cost: 450, source: 'SENDCLOUD_ESTIMATE' })),
    ...Array.from({ length: 3 }, () => ({ carrier: 'AMAZON_BUY_SHIPPING', cost: 700, source: 'BUY_SHIPPING_QUOTE' })),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    // "— / No cost stored" on the screen: no known cost, no average, never €0.00, never estimated.
    expect(carriers.MANUAL).toMatchObject({ count: 2, costCount: 0, totalCostCents: 0, avgCostCents: null, estimated: false })
    expect(carriers.SENDCLOUD).toMatchObject({ count: 6, costCount: 6, avgCostCents: 450, estimated: true })
    // The average leaves the manual labels out: (6 × 450 + 3 × 700) ÷ 9 = 533, not ÷ 11 = 436.
    expect(body.totals).toEqual({ shipped: 11, totalCostCents: 4800, avgCostCents: 533 })
    expect(body.cost.coverage).toEqual({ withCost: 9, total: 11 })
    // "Label cost by source" counts the Sendcloud price for the 6 Sendcloud shipments, as "Carriers" does (not 8).
    expect(body.cost.bySource).toEqual([
      { source: 'SENDCLOUD_ESTIMATE', count: 6, totalCostCents: 2700, estimated: true },
      { source: 'BUY_SHIPPING_QUOTE', count: 3, totalCostCents: 2100, estimated: false },
    ])
    // The two cards and the coverage count the same shipments.
    const sourced = body.cost.bySource.reduce((sum, r) => sum + r.count, 0)
    const costed = body.byCarrier.reduce((sum, c) => sum + c.costCount, 0)
    expect({ sourced, costed }).toEqual({ sourced: body.cost.coverage.withCost, costed: body.cost.coverage.withCost })
    expect(body.cost.estimatedCostCents).toBe(2700)
  },
)

describe('Outbound v2 visual pass (B2) — the trend in Rome days; Σ trend = the totals; the time-to-ship spread', () => {
  let app: FastifyInstance
  let romeKey = ''
  let utcKey = ''

  beforeAll(async () => {
    database = await formulaDatabase()
    const { romeDayStart, romeDayKey } = await import('../services/fulfillment/ship-by-urgency.js')
    const now = new Date()
    // 00:30 Rome two days ago = 23:30 (winter) / 22:30 (summer) UTC the day before: the UTC day and the Rome day differ.
    // Two days back, so the other rows (now − 1 h, now − 2 h) never share its Rome day, whatever the clock says.
    const lateNight = new Date(romeDayStart(now, -2).getTime() + 30 * 60_000)
    romeKey = romeDayKey(lateNight)
    utcKey = lateNight.toISOString().slice(0, 10)
    await inside(async () => {
      const make = async (key: string, shippedAt: Date, order: Record<string, unknown>, shipment: Record<string, unknown> = {}) => {
        await database.client.order.create({
          data: {
            id: `test-order-tr-${key}`, channel: 'EBAY', channelOrderId: `TEST-TR-${key}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR',
            totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, ...order,
          } as never,
        })
        await database.client.shipment.create({
          data: { orderId: `test-order-tr-${key}`, status: 'SHIPPED', shippedAt, currencyCode: 'EUR', carrierCode: 'SENDCLOUD', ...shipment } as never,
        })
      }
      await make('late', lateNight, { purchaseDate: new Date(lateNight.getTime() - 10 * HOUR), shipByDate: new Date(lateNight.getTime() - HOUR) },
        { costCents: 500, costSource: 'BUY_SHIPPING_QUOTE' })
      await make('ontime', new Date(now.getTime() - HOUR), { purchaseDate: new Date(now.getTime() - 30 * HOUR), shipByDate: new Date(now.getTime() + HOUR) })
      await make('noshipby', new Date(now.getTime() - 2 * HOUR), { purchaseDate: new Date(now.getTime() - 80 * HOUR) },
        { costCents: 300, costSource: 'BUY_SHIPPING_QUOTE' })
      // W4 — the window before days=7 (Rome days 7–13 back): noon 10 days back, one late with a cost, one on time; and one
      // 20 days back, in neither window. A shipment in the bin there does not count either.
      const before = new Date(romeDayStart(now, -10).getTime() + 12 * HOUR)
      await make('prev-late', before, { purchaseDate: new Date(before.getTime() - 20 * HOUR), shipByDate: new Date(before.getTime() - HOUR) },
        { costCents: 400, costSource: 'BUY_SHIPPING_QUOTE' })
      await make('prev-ontime', before, { purchaseDate: new Date(before.getTime() - 30 * HOUR), shipByDate: new Date(before.getTime() + HOUR) })
      await make('prev-bin', before, { purchaseDate: new Date(before.getTime() - 5 * HOUR) }, { costCents: 900, deletedAt: new Date() })
      const older = new Date(romeDayStart(now, -20).getTime() + 12 * HOUR)
      await make('older', older, { purchaseDate: new Date(older.getTime() - 2 * HOUR) }, { costCents: 100 })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('a shipment at 00:30 Rome counts on its Rome day, never on the UTC day before', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    expect(body.trendZone).toBe('Europe/Rome')
    expect(body.trend).toHaveLength(7)
    const { romeDayKey } = await import('../services/fulfillment/ship-by-urgency.js')
    expect(body.trend[6].date).toBe(romeDayKey(new Date()))
    const point = (date: string) => body.trend.find((p: { date: string }) => p.date === date)
    expect(point(romeKey)).toMatchObject({ late: 1, costCents: 500, costCount: 1, medianHours: 10 })
    expect(point(utcKey)?.late ?? 0).toBe(0)
  })

  it('Σ over the trend = the totals: ships, late, on time, cost; a cost-less shipment is in ships, not costCount', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    const sum = (k: string) => body.trend.reduce((s: number, p: Record<string, number>) => s + p[k], 0)
    expect(sum('ships')).toBe(body.totals.shipped)
    expect(sum('ships')).toBe(3)
    expect({ late: sum('late'), onTime: sum('onTime') }).toEqual({ late: body.sla.late, onTime: body.sla.onTime })
    expect(sum('costCount')).toBe(body.cost.coverage.withCost)
    expect(sum('costCount')).toBe(2)
    expect(sum('costCents')).toBe(body.totals.totalCostCents)
  })

  it('timeToShipBuckets: the spread behind the percentiles, Σ = the samples', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    expect(body.timeToShipBuckets.map((b: { key: string; count: number }) => [b.key, b.count])).toEqual([
      ['LT_12H', 1], ['H12_24', 0], ['H24_48', 1], ['H48_72', 0], ['GT_72H', 1],
    ])
    expect(body.timeToShipBuckets.reduce((s: number, b: { count: number }) => s + b.count, 0)).toBe(body.timeToShipHours.count)
  })

  it('W4 — previous: the window before, by the same rules (totals, late / on time, known cost, median); the bin and older rows out', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    expect(body.totals.shipped).toBe(3)
    // Median of [20 h, 30 h] by the totals' percentile rule (the value at floor(n × 0.5)).
    expect(body.previous).toEqual({ days: 7, shipped: 2, late: 1, onTime: 1, totalCostCents: 400, costCount: 1, medianTimeToShipHours: 30 })
  })
})
