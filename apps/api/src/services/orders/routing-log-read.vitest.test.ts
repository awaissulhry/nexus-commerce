/**
 * Outbound v2 (ov2/api-routing-log-names) — the routing log names its rule and warehouse, on real SQL (PGlite, production
 * schema and policies). Invented ids, names and addresses only.
 *
 *   names     a rule decision → ruleName + warehouseCode/Name; a deleted rule → ruleName null, ruleId kept; a decision
 *             with no warehouse → both null
 *   shape     id, orderId, warehouseId, method, ruleId, scoreSummary, createdAt, order
 *   privacy   the order carries channel, market, number, buyer name and the ship-to country (shipsTo, the edited address
 *             first) — never the address itself, its street, postal code, phone or e-mail
 *   scores    `warehouses` names every warehouse a decision mentions, the scored ones included
 *   filters   newest first; ?method= &channel= &warehouseId= &from= &to= over the whole log; limit default 50, at most 200, junk → 50
 *   queries   three reads per page, whatever the number of rows; a fourth for the total when there are older ones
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
          if (key !== 'findMany' && key !== 'count') return value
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
        totalPrice: '10.00', customerName: `Test Buyer ${n}`, customerEmail: `buyer${n}@example.test`,
        shippingAddress: { countryCode: 'IT', addressLine1: 'Via Prova 9', postalCode: '98765', phone: '+39 000 0000000', email: `ship${n}@example.test` },
        ...(n === 2 ? { shippingAddressOverride: { name: 'Test Buyer 2', countryCode: 'FR', addressLine1: 'Rue Test 1' } } : {}),
      } as never })
    }
    await db.routingDecision.create({ data: { id: 'test-rd-rule', orderId: 'test-order-1', warehouseId: 'test-wh-a', method: 'rule', ruleId: 'test-rule-it', createdAt: at(4) } })
    await db.routingDecision.create({ data: { id: 'test-rd-gone', orderId: 'test-order-2', warehouseId: 'test-wh-b', method: 'rule', ruleId: 'test-rule-deleted', createdAt: at(3) } })
    await db.routingDecision.create({ data: { id: 'test-rd-scored', orderId: 'test-order-3', warehouseId: 'test-wh-b', method: 'scored', scoreSummary: { 'test-wh-b': { total: 9 }, 'test-wh-a': { total: 1 } }, createdAt: at(2) } })
    await db.routingDecision.create({ data: { id: 'test-rd-none', orderId: 'test-order-4', warehouseId: null, method: 'none', createdAt: at(1) } })
    await db.order.create({ data: { id: 'test-order-5', channel: 'EBAY', channelOrderId: 'TEST-RL-5', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Test Buyer 5', customerEmail: '', shippingAddress: { countryCode: 'IT' } } as never })
    await db.routingDecision.create({ data: { id: 'test-rd-old', orderId: 'test-order-5', warehouseId: null, method: 'none', createdAt: new Date('2026-11-30T23:30:00Z') } })
  })
}, 180_000)

afterAll(async () => {
  await database?.close()
}, 30_000)

describe('Outbound v2 — the routing log names its rule and warehouse', () => {
  it('names: rule + warehouse; a deleted rule keeps its id; no warehouse → nulls; newest first; the old keys stay', async () => {
    const { decisions } = await inside(() => routingLog())
    expect(decisions.map((d) => d.id)).toEqual(['test-rd-rule', 'test-rd-gone', 'test-rd-scored', 'test-rd-none', 'test-rd-old'])
    expect(decisions[0]).toEqual({
      id: 'test-rd-rule', orderId: 'test-order-1', warehouseId: 'test-wh-a', method: 'rule', ruleId: 'test-rule-it', scoreSummary: null, createdAt: at(4),
      order: { channel: 'SHOPIFY', marketplace: 'IT', channelOrderId: 'TEST-RL-1', customerName: 'Test Buyer 1', shipsTo: 'IT' },
      ruleName: 'Italy to A', warehouseCode: 'TEST-A', warehouseName: 'Test warehouse A',
    })
    expect(decisions[1]).toMatchObject({ ruleId: 'test-rule-deleted', ruleName: null, warehouseCode: 'TEST-B', warehouseName: 'Test warehouse B' })
    expect(decisions[2]).toMatchObject({ method: 'scored', ruleId: null, ruleName: null, warehouseCode: 'TEST-B' })
    expect(decisions[3]).toMatchObject({ warehouseId: null, ruleName: null, warehouseCode: null, warehouseName: null })
  })

  it('privacy: no address, street, postal code, phone or e-mail anywhere in the answer; the edited ship-to country wins', async () => {
    const answer = await inside(() => routingLog())
    for (const d of answer.decisions) expect(Object.keys(d.order ?? {}).sort()).toEqual(['channel', 'channelOrderId', 'customerName', 'marketplace', 'shipsTo'])
    const json = JSON.stringify(answer)
    for (const word of ['shippingAddress', 'Via Prova 9', 'Rue Test 1', '98765', '+39', '@example.test', 'email', 'phone']) expect(json).not.toContain(word)
    expect(answer.decisions.find((d) => d.id === 'test-rd-gone')?.order?.shipsTo).toBe('FR')
  })

  it('scores: every warehouse a decision mentions is named, the scored ones included', async () => {
    const { warehouses } = await inside(() => routingLog({ method: 'scored' }))
    expect([...warehouses].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'test-wh-a', code: 'TEST-A', name: 'Test warehouse A' },
      { id: 'test-wh-b', code: 'TEST-B', name: 'Test warehouse B' },
    ])
  })

  it('filters: method; limit default, cap and junk', async () => {
    expect((await inside(() => routingLog({ method: 'scored' }))).decisions.map((d) => d.id)).toEqual(['test-rd-scored'])
    expect((await inside(() => routingLog({ limit: '2' }))).decisions).toHaveLength(2)
    expect((await inside(() => routingLog({ limit: 'junk' }))).decisions).toHaveLength(5)
    expect((await inside(() => routingLog({ limit: '5000' }))).decisions).toHaveLength(5)
  })

  it('🔴 filters by channel, warehouse and days over the WHOLE log, not over the newest rows; total says how many there are', async () => {
    const ids = async (q: Parameters<typeof routingLog>[0]) => { const a = await inside(() => routingLog(q)); return [a.decisions.map((d) => d.id), a.total] }
    // The newest one alone would hold no decision for warehouse B, and none of that day.
    expect(await ids({ limit: 1, warehouseId: 'test-wh-b' })).toEqual([['test-rd-gone'], 2])
    expect(await ids({ limit: 1, channel: 'EBAY' })).toEqual([['test-rd-old'], 1])
    expect(await ids({ limit: 1 })).toEqual([['test-rd-rule'], 5])
    // Days of the business: 23:30 UTC on 30 November is already 1 December in Rome.
    expect(await ids({ from: '2026-12-01', to: '2026-12-01' })).toEqual([['test-rd-old'], 1])
    expect(await ids({ to: '2026-11-30' })).toEqual([[], 0])
    expect(await ids({ from: '2026-12-09', method: 'rule', warehouseId: 'test-wh-a', channel: 'SHOPIFY' })).toEqual([['test-rd-rule'], 1])
  })
  it('a day that is no day and a channel that does not exist are refused, never read as "everything"', async () => {
    for (const q of [{ from: '2026-02-30' }, { to: 'yesterday' }, { channel: 'toString' }, { channel: 'BOL' }]) await expect(inside(() => routingLog(q))).rejects.toMatchObject({ statusCode: 400 })
  })

  it('three reads per page, whatever the number of rows; one more for the total when there are older ones', async () => {
    reads.count = 0
    await inside(() => routingLog())
    expect(reads.count).toBe(3)
    reads.count = 0
    await inside(() => routingLog({ limit: 1 }))
    expect(reads.count).toBe(4)
  })

  it.runIf(process.env.NEXUS_WORKSPACES_ENABLED === '1')('🔴 another business reads none of it', async () => {
    const answer = await withWorkspace({ ...business, workspaceId: 'test-other-business' }, () => routingLog())
    expect(answer).toEqual({ decisions: [], warehouses: [], total: 0 })
  })

  it('route: GET /api/orders/routing-log answers the service shape; it needs orders.routing.manage', async () => {
    expect(permissionForRoute('GET', '/api/orders/routing-log')).toBe('orders.routing.manage')
    const app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => withWorkspace(business, done))
    await app.register((await import('../../routes/orders-routing.routes.js')).default, { prefix: '/api' })
    const response = await app.inject({ method: 'GET', url: '/api/orders/routing-log?method=rule&limit=10' })
    expect(response.statusCode).toBe(200)
    expect(response.json().decisions.map((d: { id: string; ruleName: string | null }) => [d.id, d.ruleName])).toEqual([['test-rd-rule', 'Italy to A'], ['test-rd-gone', null]])
    expect((await app.inject({ method: 'GET', url: '/api/orders/routing-log?channel=EBAY&from=2026-12-01&to=2026-12-01' })).json()).toMatchObject({ total: 1, decisions: [{ id: 'test-rd-old' }] })
    const bad = await app.inject({ method: 'GET', url: '/api/orders/routing-log?from=2026-02-30' })
    expect([bad.statusCode, bad.json()]).toEqual([400, { error: 'Give a day as YYYY-MM-DD.' }])
    await app.close()
  })
})
