/**
 * The doors of the small reads of Replenishment: their service, their right (view replenishment, no new one), the words when the
 * service refuses, and that a rule's test hides the cost from who may not see costs.
 */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ draft: vi.fn(), test: vi.fn(), fresh: vi.fn(), jumps: vi.fn(), old: vi.fn() }))
vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../services/replenishment/rule-test.service.js', async (original) => ({ ...(await original<typeof import('../services/replenishment/rule-test.service.js')>()), testRuleOnSku: h.test }))
vi.mock('../services/replenishment/rule-draft-test.service.js', async (original) => ({ ...(await original<typeof import('../services/replenishment/rule-draft-test.service.js')>()), testRuleDraft: h.draft }))
vi.mock('../services/replenishment/new-skus.service.js', () => ({ readNewSkus: h.fresh }))
vi.mock('../services/replenishment/sales-jumps.service.js', () => ({ readSalesJumps: h.jumps }))
vi.mock('../services/replenishment/rules.service.js', async (original) => ({ ...(await original<typeof import('../services/replenishment/rules.service.js')>()), listOldPoints: h.old }))

import { FEATURES } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { draftProblems, RuleDraftError } from '../services/replenishment/rule-draft-test.service.js'
import { RuleTestError } from '../services/replenishment/rule-test.service.js'
import flowRoutes from './replenishment-flow.routes.js'
import rulesRoutes from './replenishment-rules.routes.js'

const R = '/api/fulfillment/replenishment'
const get = (url: string, rights?: string[]) => ask('GET', url, undefined, rights)
async function ask(method: 'GET' | 'POST', url: string, payload?: object, rights: string[] = [FEATURES.replenishmentView]) {
  const before = process.env.NEXUS_RBAC_MODE
  process.env.NEXUS_RBAC_MODE = 'enforce'
  const app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as unknown as { __rbacResolved: unknown }).__rbacResolved = { isOwner: false, permissions: new Set(rights) }; done() })
  await app.register(flowRoutes, { prefix: '/api' })
  await app.register(rulesRoutes, { prefix: '/api' })
  try { return await app.inject({ method, url: `${R}${url}`, ...(payload ? { payload } : {}) }) } finally { await app.close(); if (before === undefined) delete process.env.NEXUS_RBAC_MODE; else process.env.NEXUS_RBAC_MODE = before }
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

describe('🔴 "Test on today\'s data": a rule that is not saved', () => {
  const T = '/automation/rules/try'
  const good = { name: 'Low value', trigger: 'recommendation_generated', conditions: [{ field: 'recommendation.totalCents', op: 'lte', value: 50_000 }], actions: [{ type: 'auto_approve_recommendation' }, { type: 'notify' }], dryRun: true, maxExecutionsPerDay: 5, maxValueCentsEur: null }
  it('needs the right to save rules, not only to look', () => {
    expect(permissionForRoute('POST', `${R}${T}`)).toBe(FEATURES.replenishmentRun)
    expect(permissionForRoute('POST', `${R}${T}`)).toBe(permissionForRoute('POST', `${R}/automation/rules`))
  })
  it('answers what the service says; a wrong field is 400 with its words; another domain is refused; a rule that is gone is 404', async () => {
    h.draft.mockResolvedValue({ fits: 3 })
    expect((await ask('POST', T, good)).json()).toEqual({ fits: 3 })
    expect(h.draft).toHaveBeenLastCalledWith(good)
    h.draft.mockRejectedValue(new RuleDraftError({ maxEuros: 'Whole euros, like 10000.' }))
    const wrong = await ask('POST', T, good)
    expect([wrong.statusCode, wrong.json()]).toEqual([400, { ok: false, code: 'RULE_DRAFT_WRONG', error: 'Whole euros, like 10000.', fields: { maxEuros: 'Whole euros, like 10000.' } }])
    h.draft.mockClear()
    expect((await ask('POST', T, { ...good, domain: 'advertising' })).statusCode).toBe(400)
    expect(h.draft).not.toHaveBeenCalled()
    h.draft.mockRejectedValue(new RuleTestError('RULE_NOT_FOUND', 'This rule is not there any more.'))
    expect((await ask('POST', T, good)).statusCode).toBe(404)
  })
  it('checks every field as strictly as the form does before it saves', () => {
    expect(draftProblems(good)).toEqual({})
    expect(draftProblems({ ...good, conditions: [] })).toEqual({})
    expect(draftProblems({})).toEqual({
      name: 'Give the rule a name.', trigger: 'Pick when the rule runs.', actions: 'Pick what the rule does.', maxPerDay: 'Say how many runs a day at most.', dryRun: 'Say if it is a dry run.',
    })
    const wrong = (over: object) => Object.keys(draftProblems({ ...good, ...over }))
    expect(wrong({ name: 'x'.repeat(121) })).toEqual(['name'])
    expect(wrong({ trigger: 'SCHEDULE' })).toEqual(['trigger'])
    for (const maxExecutionsPerDay of [0, 1001, 1.5, '5']) expect(wrong({ maxExecutionsPerDay }), String(maxExecutionsPerDay)).toEqual(['maxPerDay'])
    for (const maxValueCentsEur of [0, -1, 12.5, '100']) expect(wrong({ maxValueCentsEur }), String(maxValueCentsEur)).toEqual(['maxEuros'])
    for (const type of ['create_po', 'create_po_from_recommendation']) expect(wrong({ actions: [{ type }] }), type).toEqual(['maxEuros'])
    for (const actions of [[], [{ type: 'pause_target' }], [{}], 'x']) expect(wrong({ actions }), JSON.stringify(actions)).toEqual(['actions'])
    const f = 'product.daysOfStockLeft'
    for (const c of [null, {}, { field: f }, { field: f, op: 'near', value: 1 }, { field: f, op: 'lt', value: '5' }, { field: f, op: 'lt' }, { field: f, op: 'in', value: [] }, { field: f, op: 'eq', value: '' }, { field: f, op: 'eq', value: { a: 1 } }]) {
      expect(draftProblems({ ...good, conditions: [good.conditions[0], c] }), JSON.stringify(c)).toEqual({ conditions: 'Condition 2: pick a fact, a test and a value.' })
    }
    expect(wrong({ conditions: [{ field: f, op: 'exists' }, { field: 'supplier.backupAvailable', op: 'eq', value: false }] })).toEqual([])
    expect(wrong({ conditions: { kind: 'and', children: [] } })).toEqual(['conditions'])
  })
})
