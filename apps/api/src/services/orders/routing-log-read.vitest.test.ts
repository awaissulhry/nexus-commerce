/**
 * Outbound v2 (ov2/api-routing-log-names) — the routing log names its rule and warehouse, on real SQL (PGlite, production
 * schema and policies). Invented ids, names and addresses only.
 *
 *   names     a rule decision → ruleName + warehouseCode/Name; a deleted rule → ruleName null, ruleId kept; a decision
 *             with no warehouse → both null
 *   shape     the old keys stay (id, orderId, warehouseId, method, ruleId, scoreSummary, createdAt, order)
 *   filters   newest first; ?method=; limit default 50, at most 200, junk → 50
 *   queries   three findMany per page, whatever the number of rows
 *   route     GET /api/orders/routing-log answers the service's shape; it needs orders.routing.manage
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { permissionForRoute } from '../../lib/auth/permissions-manifest.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const reads = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../db.js', () => ({
  default: new Proxy({}, {
    get: (_target, property) => {
      const model = Reflect.get(database.client, property)
      if (typeof property !== 'string' || !['routingDecision', 'orderRoutingRule', 'warehouse'].includes(property)) return model
      return new Proxy(model, {
        get: (m, key) => {
          const value = Reflect.get(m, key)
          if (key !== 'findMany') return value
          return (...args: unknown[]) => { reads.count++; return value.apply(m, args) }
        },
      })
    },
  }),
}))
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null,
  searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))

import { routingLog } from './routing-log-read.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 9, 14, minutes))

beforeAll(async () => {
  database = await formulaDatabase()
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh-a', code: 'TEST-A', name: 'Test warehouse A', addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
    await db.warehouse.create({ data: { id: 'test-wh-b', code: 'TEST-B', name: 'Test warehouse B', addressLine1: 'Via Prova 2', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
    await db.orderRoutingRule.create({ data: { id: 'test-rule-it', name: 'Italy to A', warehouseId: 'test-wh-a', marketplace: 'IT' } as never })
    for (let n = 1; n <= 4; n++) {
      await db.order.create({ data: {
        id: `test-order-${n}`, channel: 'SHOPIFY', channelOrderId: `TEST-RL-${n}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
        totalPrice: '10.00', customerName: `Test Buyer ${n}`, customerEmail: `buyer${n}@example.test`, shippingAddress: { countryCode: 'IT' },
      } as never })
    }
    await db.routingDecision.create({ data: { id: 'test-rd-rule', orderId: 'test-order-1', warehouseId: 'test-wh-a', method: 'rule', ruleId: 'test-rule-it', createdAt: at(4) } })
    await db.routingDecision.create({ data: { id: 'test-rd-gone', orderId: 'test-order-2', warehouseId: 'test-wh-b', method: 'rule', ruleId: 'test-rule-deleted', createdAt: at(3) } })
    await db.routingDecision.create({ data: { id: 'test-rd-scored', orderId: 'test-order-3', warehouseId: 'test-wh-b', method: 'scored', scoreSummary: { 'test-wh-b': { total: 9 } }, createdAt: at(2) } })
    await db.routingDecision.create({ data: { id: 'test-rd-none', orderId: 'test-order-4', warehouseId: null, method: 'none', createdAt: at(1) } })
  })
}, 180_000)

afterAll(async () => {
  await database?.close()
}, 30_000)

describe('Outbound v2 — the routing log names its rule and warehouse', () => {
  it('names: rule + warehouse; a deleted rule keeps its id; no warehouse → nulls; newest first; the old keys stay', async () => {
    const { decisions } = await inside(() => routingLog())
    expect(decisions.map((d) => d.id)).toEqual(['test-rd-rule', 'test-rd-gone', 'test-rd-scored', 'test-rd-none'])
    expect(decisions[0]).toEqual({
      id: 'test-rd-rule', orderId: 'test-order-1', warehouseId: 'test-wh-a', method: 'rule', ruleId: 'test-rule-it', scoreSummary: null, createdAt: at(4),
      order: { channel: 'SHOPIFY', marketplace: 'IT', channelOrderId: 'TEST-RL-1', customerName: 'Test Buyer 1', shippingAddress: { countryCode: 'IT' } },
      ruleName: 'Italy to A', warehouseCode: 'TEST-A', warehouseName: 'Test warehouse A',
    })
    expect(decisions[1]).toMatchObject({ ruleId: 'test-rule-deleted', ruleName: null, warehouseCode: 'TEST-B', warehouseName: 'Test warehouse B' })
    expect(decisions[2]).toMatchObject({ method: 'scored', ruleId: null, ruleName: null, warehouseCode: 'TEST-B' })
    expect(decisions[3]).toMatchObject({ warehouseId: null, ruleName: null, warehouseCode: null, warehouseName: null })
  })

  it('filters: method; limit default, cap and junk', async () => {
    expect((await inside(() => routingLog({ method: 'scored' }))).decisions.map((d) => d.id)).toEqual(['test-rd-scored'])
    expect((await inside(() => routingLog({ limit: '2' }))).decisions).toHaveLength(2)
    expect((await inside(() => routingLog({ limit: 'junk' }))).decisions).toHaveLength(4)
    expect((await inside(() => routingLog({ limit: '5000' }))).decisions).toHaveLength(4)
  })

  it('three reads per page, whatever the number of rows', async () => {
    reads.count = 0
    await inside(() => routingLog())
    expect(reads.count).toBe(3)
    reads.count = 0
    await inside(() => routingLog({ limit: 1 }))
    expect(reads.count).toBe(3)
  })

  it('route: GET /api/orders/routing-log answers the service shape; it needs orders.routing.manage', async () => {
    expect(permissionForRoute('GET', '/api/orders/routing-log')).toBe('orders.routing.manage')
    const app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => withWorkspace(business, done))
    await app.register((await import('../../routes/orders-routing.routes.js')).default, { prefix: '/api' })
    const response = await app.inject({ method: 'GET', url: '/api/orders/routing-log?method=rule&limit=10' })
    expect(response.statusCode).toBe(200)
    expect(response.json().decisions.map((d: { id: string; ruleName: string | null }) => [d.id, d.ruleName])).toEqual([['test-rd-rule', 'Italy to A'], ['test-rd-gone', null]])
    await app.close()
  })
})
