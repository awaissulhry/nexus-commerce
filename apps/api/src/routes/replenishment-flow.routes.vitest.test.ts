/**
 * ISR v2 RE-1 — `GET /api/fulfillment/replenishment/flow`: the buying-flow counts. The Prisma client is a stand-in that
 * records each query's `where`; the route and the service run for real. Also: a replenishment VIEW read in the manifest.
 */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const NOW = Date.now()
const day = (n: number) => new Date(NOW + n * 86_400_000)

const s = vi.hoisted(() => ({
  counts: [] as unknown[],
  poWhere: [] as unknown[],
  orders: [] as unknown[],
  received: [] as unknown[],
  fail: false,
  levels: {} as Record<string, string>,
  supplyOff: false,
  supplyFail: false,
  supplyAsked: [] as unknown[],
}))

vi.mock('../services/supply/supply-status.service.js', () => ({
  supplyStatusDisabled: () => s.supplyOff,
  readSupplyStatuses: vi.fn(async (opts: { productIds: string[] }) => {
    s.supplyAsked.push(opts.productIds)
    if (s.supplyFail) throw new Error('supply down')
    return { statuses: Object.entries(s.levels).map(([productId, level]) => ({ productId, level })) }
  }),
}))

vi.mock('../services/replenishment-recommendation.service.js', () => ({
  DISMISS_SNOOZE_DAYS: 14,
  // The last three came back (more urgent, or ordered since): not held any more.
  heldDismissals: vi.fn(async (inputs: Array<{ productId: string }>) => new Map(inputs.slice(0, -3).map((i) => [i.productId, {}]))),
}))

// The orders and their groups are read and tested in services/buying (order-state, order-list): here only what the strip counts.
vi.mock('../services/buying/order-list.js', () => ({ allOrders: vi.fn(async (_now: Date, where: unknown) => { if (s.fail) throw new Error('db down'); s.poWhere.push(where); return s.orders }) }))

vi.mock('../db.js', () => ({
  default: {
    replenishmentRecommendation: {
      // Distinct reads only: products (distinct productId) or suppliers (distinct preferredSupplierId).
      findMany: vi.fn(async ({ where, distinct }: { where: { OR?: unknown[]; status: string }; distinct: string[] }) => {
        if (s.fail) throw new Error('db down')
        if (distinct[0] === 'preferredSupplierId') return [{ preferredSupplierId: 'a' }, { preferredSupplierId: 'b' }]
        s.counts.push(where)
        const n = where.status === 'DISMISSED' ? 11 : where.OR ? 12 : 47
        return Array.from({ length: n }, (_, i) => ({ productId: `p${i}` }))
      }),
    },
    inboundShipment: { findMany: vi.fn(async ({ where }: { where: unknown }) => { s.poWhere.push(where); return s.received }) },
    workOrder: { count: vi.fn(async () => 2) },
  },
}))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { FEATURES } from '@nexus/shared/permissions'
import replenishmentFlowRoutes from './replenishment-flow.routes.js'

async function get() {
  const app = Fastify()
  await app.register(replenishmentFlowRoutes, { prefix: '/api' })
  const res = await app.inject({ method: 'GET', url: '/api/fulfillment/replenishment/flow' })
  await app.close()
  return res
}

const order = (group: string, currencyCode: string, totalCents: number, more: { late?: number; mail?: string; arrives?: Date | null } = {}) =>
  ({ po: { currencyCode, totalCents }, arrives: more.arrives ?? null, facts: { group, mail: { word: more.mail ?? 'ready' }, due: { date: null, lateDays: more.late ?? 0 } } })

beforeEach(() => {
  Object.assign(s, { counts: [], poWhere: [], orders: [], received: [], fail: false, levels: {}, supplyOff: false, supplyFail: false, supplyAsked: [] })
})

describe('GET /api/fulfillment/replenishment/flow', () => {
  it('counts each step of the buying flow', async () => {
    s.orders = [
      order('to-send', 'EUR', 1_000_00), order('to-send', 'EUR', 824_000, { mail: 'no_address' }), order('to-send', 'USD', 50_000, { mail: 'failed' }),
      order('with-supplier', 'EUR', 6_130_000, { late: 2 }), order('with-supplier', 'EUR', 0, { mail: 'not_opened' }), order('with-supplier', 'eur', 1),
      order('on-the-way', 'EUR', 5, { arrives: day(4) }), order('on-the-way', 'EUR', 5, { arrives: day(2) }), order('on-the-way', 'EUR', 5, { arrives: day(-3), late: 3 }),
    ]
    s.received = [{ purchaseOrderId: 'p9', items: [{ quantityReceived: 4 }] }, { purchaseOrderId: 'p9', items: [{ quantityReceived: 6 }] }, { purchaseOrderId: 'p8', items: [] }]
    const res = await get()
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.toDecide).toEqual({ count: 47, critical: 12, suppliers: 2 })
    expect(body.drafts).toEqual({ count: 3, eurCents: 924_000, foreignCount: 1, notSent: 2 })
    expect(body.sent).toEqual({ count: 3, eurCents: 6_130_001, foreignCount: 0, late: 1, notOpened: 1 })
    expect(body.onTheWay).toMatchObject({ count: 3, late: 1 })
    // A long-overdue ETA is not "next": the earliest one from yesterday on.
    expect(body.onTheWay.nextExpectedAt).toBe(day(2).toISOString())
    expect(body.received7d).toEqual({ count: 2, pieces: 10 })
    expect(body.workOrders).toEqual({ count: 2 })
    // 11 dismissed in the last 14 days, 8 still held.
    expect(body.dismissed14d).toEqual({ count: 8 })
  })

  it('critical = Out + Critical from the supply status (X09), over the products to decide only', async () => {
    // p0–p11 are CRITICAL by urgency; p0–p9 get a lower level, p20 and p21 are at risk by the supply status alone.
    s.levels = { ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, 'LOW'])), p10: 'OUT', p20: 'OUT', p21: 'CRITICAL', other: 'OUT' }
    // p10, p20, p21, and p11 (no status: keeps its own CRITICAL).
    expect((await get()).json().toDecide).toEqual({ count: 47, critical: 4, suppliers: 2 })
    expect(s.supplyAsked[0]).toHaveLength(47)
  })

  it('the supply status off or failed: the suggestions\' own CRITICAL, never an error', async () => {
    s.supplyFail = true
    expect((await get()).json().toDecide.critical).toBe(12)
    Object.assign(s, { supplyFail: false, supplyOff: true, supplyAsked: [], levels: { p0: 'LOW' } })
    expect((await get()).json().toDecide.critical).toBe(12)
    expect(s.supplyAsked).toEqual([])
    // The set the pages show without a status: the suggestion's own Critical, or Out with nothing in stock.
    expect(s.counts).toContainEqual({ status: 'ACTIVE', needsReorder: true, OR: [{ urgency: 'CRITICAL' }, { product: { totalStock: { lte: 0 } } }] })
  })

  it('counts products, never suggestion rows (one product may hold a row per channel)', async () => {
    await get()
    expect(s.counts).toHaveLength(3)
  })

  it('reads orders that are not in the bin, and deliveries of such orders', async () => {
    await get()
    expect(s.poWhere).toHaveLength(2)
    expect(s.poWhere.find((w) => 'arrivedAt' in (w as object))).toMatchObject({ deletedAt: null, purchaseOrder: { deletedAt: null } })
    expect(s.poWhere.find((w) => 'OR' in (w as object))).toMatchObject({ deletedAt: null })
  })

  it('no ETA on the way → next is null', async () => {
    s.orders = [order('on-the-way', 'EUR', 1)]
    expect((await get()).json().onTheWay).toEqual({ count: 1, late: 0, nextExpectedAt: null })
  })

  it('a failed read is a 500 with a code, never zeros', async () => {
    s.fail = true
    const res = await get()
    expect(res.statusCode).toBe(500)
    expect(res.json().code).toBe('replenishment_flow_failed')
  })

  it('is a replenishment view read', () => {
    expect(permissionForRoute('GET', '/api/fulfillment/replenishment/flow')).toBe(FEATURES.replenishmentView)
  })
})
