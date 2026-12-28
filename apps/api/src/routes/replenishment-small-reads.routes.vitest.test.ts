/**
 * The doors of the small reads of Replenishment: their service, their right (view replenishment, no new one), the words when the
 * service refuses, and that a rule's test hides the cost from who may not see costs.
 */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ test: vi.fn(), fresh: vi.fn(), jumps: vi.fn(), old: vi.fn() }))
vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../services/replenishment/rule-test.service.js', async (original) => ({ ...(await original<typeof import('../services/replenishment/rule-test.service.js')>()), testRuleOnSku: h.test }))
vi.mock('../services/replenishment/new-skus.service.js', () => ({ readNewSkus: h.fresh }))
vi.mock('../services/replenishment/sales-jumps.service.js', () => ({ readSalesJumps: h.jumps }))
vi.mock('../services/replenishment/rules.service.js', async (original) => ({ ...(await original<typeof import('../services/replenishment/rules.service.js')>()), listOldPoints: h.old }))

import { FEATURES } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { RuleTestError } from '../services/replenishment/rule-test.service.js'
import flowRoutes from './replenishment-flow.routes.js'
import rulesRoutes from './replenishment-rules.routes.js'

const R = '/api/fulfillment/replenishment'
async function get(url: string, rights: string[] = [FEATURES.replenishmentView]) {
  const before = process.env.NEXUS_RBAC_MODE
  process.env.NEXUS_RBAC_MODE = 'enforce'
  const app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as unknown as { __rbacResolved: unknown }).__rbacResolved = { isOwner: false, permissions: new Set(rights) }; done() })
  await app.register(flowRoutes, { prefix: '/api' })
  await app.register(rulesRoutes, { prefix: '/api' })
  try { return await app.inject({ method: 'GET', url: `${R}${url}` }) } finally { await app.close(); if (before === undefined) delete process.env.NEXUS_RBAC_MODE; else process.env.NEXUS_RBAC_MODE = before }
}
beforeEach(() => { vi.clearAllMocks() })

describe('the small reads', () => {
  it('each needs only "View replenishment"', () => {
    for (const path of ['/new-skus', '/sales-jumps', '/old-reorder-points', '/automation/rules/:id/on-sku']) expect(permissionForRoute('GET', `${R}${path}`), path).toBe(FEATURES.replenishmentView)
  })
  it('answer what their service says; the old points are no product of /rules/:productId', async () => {
    h.fresh.mockResolvedValue({ days: 30, since: 'x', products: [] }); h.jumps.mockResolvedValue({ total: 0, jumps: [] }); h.old.mockResolvedValue({ items: [] })
    expect((await get('/new-skus')).json()).toMatchObject({ days: 30 })
    expect((await get('/sales-jumps')).json()).toEqual({ total: 0, jumps: [] })
    expect((await get('/old-reorder-points')).json()).toEqual({ items: [] })
    h.fresh.mockRejectedValue(new Error('no answer from the database'))
    expect((await get('/new-skus')).statusCode).toBe(500)
  })
  it('a rule on a SKU: who may not see costs is told so to the service; a rule that is gone is 404; no SKU is 400', async () => {
    h.test.mockResolvedValue({ sku: 'A' })
    await get('/automation/rules/r1/on-sku?productId=p1')
    expect(h.test).toHaveBeenLastCalledWith('r1', 'p1', false)
    await get('/automation/rules/r1/on-sku?productId=p1', [FEATURES.replenishmentView, 'financials.costs.view'])
    expect(h.test).toHaveBeenLastCalledWith('r1', 'p1', true)
    h.test.mockRejectedValue(new RuleTestError('RULE_NOT_FOUND', 'This rule is not there any more.'))
    const gone = await get('/automation/rules/r1/on-sku?productId=p1')
    expect([gone.statusCode, gone.json().error]).toEqual([404, 'This rule is not there any more.'])
    expect((await get('/automation/rules/r1/on-sku')).statusCode).toBe(400)
  })
})
