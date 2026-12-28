/**
 * Replenishment › Plan on a REAL PostgreSQL, two businesses with the same SKUs, business profiles ON, through the doors of the page:
 * the weeks of a what-if, "If …" beside Cash flow, the 12-month plan, the buying budgets and "Ask an admin".
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }),
}))

const MINE = 'nexus_legacy_workspace', OTHER = 'plan-other', DAY = 86_400_000
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as unknown as import('@prisma/client').PrismaClient
const ahead = (days: number) => new Date(Math.floor(Date.now() / DAY) * DAY + days * DAY)

const ALL = new Set<string>([F.replenishmentView, F.replenishmentRun, FIELDS.financialsCostsView])
let app: FastifyInstance, who = { ws: MINE, user: 'anna', rights: ALL }
async function call(method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) {
  const res = await app.inject({ method, url: `/api/fulfillment/replenishment${url}`, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: res.statusCode, body: res.json() }
}
const as = async <T>(next: Partial<typeof who>, work: () => Promise<T>): Promise<T> => { const before = who; who = { ...who, ...next }; try { return await work() } finally { who = before } }

const ids: Record<string, string> = {}
const month = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7)

async function suggestion(ws: string, sku: string, over: Record<string, unknown> = {}) {
  const product = await db().product.create({ data: { sku, name: `Jacket ${sku}`, basePrice: 100, status: 'ACTIVE' } as never })
  ids[`${ws}:${sku}`] = product.id
  const rec = await db().replenishmentRecommendation.create({ data: {
    productId: product.id, sku, velocity: 2, velocitySource: 'FORECAST', leadTimeDays: 14, leadTimeSource: 'SUPPLIER_DEFAULT', safetyDays: 7, safetyStockUnits: 14, eoqUnits: 50, totalAvailable: 0, inboundWithinLeadTime: 0, effectiveStock: 0,
    reorderPoint: 42, reorderQuantity: 50, urgency: 'HIGH', needsReorder: true, unitCostCents: 1000, unitCostCurrency: 'EUR', status: 'ACTIVE', ...over,
  } as never })
  ids[`rec:${ws}:${sku}`] = rec.id
  return product.id
}

describe.skipIf(!concurrentDatabaseUrl())(`Replenishment › Plan (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 6 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, 'Second business', 'active', 'test', $1, now())`, [OTHER])
    const person = async (ws: string, id: string, permissions: string[], key = `R-${id}`) => {
      await database.pool.query(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ($1::text, $1::text || '@example.test', initcap($1::text), 'active', now()) ON CONFLICT DO NOTHING`, [id])
      await inside(ws, async () => {
        const there = (await database.pool.query<{ id: string }>('SELECT id FROM "Role" WHERE key = $1', [key])).rows[0]
        const role = there ?? await db().role.create({ data: { key, name: key, permissions } as never })
        await db().workspaceMembership.create({ data: { workspaceId: ws, userId: id, status: 'active', roles: { create: { roleId: role.id } } } as never })
      })
    }
    await person(MINE, 'anna', [], 'OWNER')
    await person(MINE, 'marco', [F.replenishmentView, F.replenishmentRun])
    await person(MINE, 'paolo', [F.replenishmentView])
    await person(OTHER, 'olga', [], 'OWNER')
    await inside(MINE, async () => {
      const late = await db().supplier.create({ data: { name: 'Late factory', country: 'IT', paymentTerms: 'Net 30', leadTimeDays: 14 } })
      const cheap = await db().supplier.create({ data: { name: 'Cheap factory', country: 'PL', paymentTerms: 'Net 60', leadTimeDays: 21, defaultCurrency: 'USD' } })
      Object.assign(ids, { late: late.id, cheap: cheap.id })
      await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.25, asOf: ahead(-1), source: 'manual' } as never })
      await suggestion(MINE, 'JKT-1', { preferredSupplierId: late.id })
      // 1500 US cents at 1.25 = 1200 euro cents. The suggestion still names nobody; the reorder setting was given a supplier since.
      const second = await suggestion(MINE, 'JKT-2', { unitCostCents: 1500, unitCostCurrency: 'USD', fxRateUsed: 1.25, reorderQuantity: 10 })
      await db().replenishmentRule.create({ data: { productId: second, preferredSupplierId: late.id } })
      await suggestion(MINE, 'JKT-3', { unitCostCents: null, reorderQuantity: 7 })
      await suggestion(MINE, 'FULL-1', { needsReorder: false, reorderQuantity: 50, velocity: 0 })
      await db().supplierProduct.create({ data: { supplierId: cheap.id, productId: ids[`${MINE}:JKT-1`], costCents: 1000, currencyCode: 'USD' } })
      const made = (over: Record<string, unknown>, items: Array<Record<string, unknown>>) => db().purchaseOrder.create({ data: { poNumber: `PO-${Math.random()}`, supplierId: late.id, currencyCode: 'EUR', totalCents: 0, items: { create: items }, ...over } as never })
      ids.open = (await made({ status: 'SUBMITTED', expectedDeliveryDate: ahead(6) }, [{ sku: 'JKT-1', productId: ids[`${MINE}:JKT-1`], quantityOrdered: 9, quantityCancelled: 1, unitCostCents: 1000 }])).id
      await made({ status: 'CANCELLED' }, [{ sku: 'JKT-1', quantityOrdered: 99, unitCostCents: 1000 }])
      await made({ status: 'DRAFT', currencyCode: 'USD' }, [{ sku: 'OTHER-SKU', quantityOrdered: 5, unitCostCents: 1250 }])
      await made({ status: 'SUBMITTED', currencyCode: 'CHF' }, [{ sku: 'OTHER-SKU', quantityOrdered: 5, unitCostCents: 1250 }])
      const scenario = (name: string, kind: string, params: object) => db().scenario.create({ data: { name, kind, params, horizonDays: 90, isSaved: true } as never })
      ids.more = (await scenario('More sales', 'PROMOTIONAL_UPLIFT', { upliftPct: 100 })).id
      ids.delay = (await scenario('Late goods', 'LEAD_TIME_DISRUPTION', { extraDays: 21, supplierId: late.id })).id
      ids.swap = (await scenario('Cheaper', 'SUPPLIER_SWAP', { targetSupplierId: cheap.id, skuFilter: ['JKT-1'] })).id
      await db().dailySalesAggregate.create({ data: { sku: 'JKT-1', channel: 'AMAZON', marketplace: 'IT', day: ahead(-3), unitsSold: 30 } })
    })
    await inside(OTHER, async () => { await suggestion(OTHER, 'JKT-1', { reorderQuantity: 999, unitCostCents: 7777 }) })

    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      Object.assign(request, { authUser: { id: who.user }, __rbacResolved: { isOwner: false, permissions: who.rights } })
      withWorkspace({ workspaceId: who.ws, actorUserId: null, membershipId: null, roleKeys: [] }, done)
    })
    app.addHook('preSerialization', (await import('../../../lib/auth/field-filter.js')).financialFilterHook)
    await app.register((await import('../../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../../routes/replenishment-plan.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)
  beforeEach(() => { who = { ws: MINE, user: 'anna', rights: ALL } })

  it('🔴 a run keeps its weeks, and they add up to its own totals; a price in dollars counts as euros of that night', async () => {
    const run = await call('POST', `/scenarios/${ids.more}/run`)
    expect(run.body, JSON.stringify(run.body).slice(0, 400)).toMatchObject({ status: 'SUCCESS' })
    const { body } = await call('GET', `/scenarios/${ids.more}/runs/${run.body.runId}`), { byWeek, recommendations, summary, warnings } = body.run.output
    expect(recommendations.map((r: any) => [r.sku, r.baselineQty, r.scenarioQty, r.baselineCostCents]).sort()).toEqual([['JKT-1', 50, 84, 50_000], ['JKT-2', 10, 84, 12_000], ['JKT-3', 7, 84, null]])
    expect(byWeek.weeks).toHaveLength(13)
    const sum = (of: (w: any) => number) => byWeek.weeks.reduce((n: number, w: any) => n + of(w), 0)
    expect(sum((w) => w.scenario.newOrder - w.base.newOrder) + byWeek.later.scenario - byWeek.later.base).toBe(summary.totalUnitsDelta)
    expect(sum((w) => w.scenarioCostCents - w.baselineCostCents) + byWeek.later.scenarioCostCents - byWeek.later.baselineCostCents).toBe(summary.totalCostDeltaCents)
    expect(body.run.totalUnitsDelta).toBe(summary.totalUnitsDelta)
    // The open order of 8 pieces comes in 6 days.
    expect(sum((w) => w.base.openOrders)).toBe(8)
    expect(warnings).toEqual(['The cost of 1 SKU is not known, so it is not in the cost of this what-if.'])
    // Without the right to see costs: the pieces stay, no cost is there, neither of a row nor of a week.
    const blind = await as({ rights: new Set([F.replenishmentView]) }, () => call('GET', `/scenarios/${ids.more}/runs/${run.body.runId}`))
    expect(blind.body.run.output.byWeek.weeks[0].base).toEqual(byWeek.weeks[0].base)
    expect(JSON.stringify(blind.body)).not.toContain('Cents')
  }, 60_000)

  it('🔴 "If …" stands beside today\'s plan of Cash flow and changes nothing: the pieces, the price and the payment terms of the what-if', async () => {
    const state = () => inside(MINE, async () => ({ recs: await db().replenishmentRecommendation.findMany({ orderBy: { id: 'asc' } }), orders: await db().purchaseOrder.findMany({ orderBy: { id: 'asc' } }), runs: await db().scenarioRun.count() }))
    const before = await state(), plain = (await call('GET', '/cash-flow/projection?horizonWeeks=26')).body
    const planned = (buckets: any[]) => buckets.flatMap((b, week) => b.items.filter((i: any) => i.kind === 'REC_DUE').map((i: any) => ({ week, sku: i.label.split(' ')[0], cents: i.cents }))).sort((a, b) => a.sku.localeCompare(b.sku))
    const open = (buckets: any[]) => buckets.findIndex((b) => b.items.some((i: any) => i.refId === ids.open))
    const income = (buckets: any[]) => buckets.map((b) => b.inflowCents)
    expect(plain).not.toHaveProperty('scenario')
    expect(planned(plain.buckets).map((p) => [p.sku, p.cents])).toEqual([['JKT-1', -50_000], ['JKT-2', -12_000]])

    const more = (await call('GET', `/cash-flow/projection?horizonWeeks=26&scenarioId=${ids.more}`)).body
    expect(more.buckets).toEqual(plain.buckets)
    expect(more.scenario).toMatchObject({ name: 'More sales', ordersChanged: 3, openOrdersLater: 0, salesChanged: true, costNotKnown: 1 })
    expect(planned(more.scenario.buckets).map((p) => p.cents)).toEqual([-84_000, -100_800])
    // 30 sold × €100 in 30 days = €100 a day; with the double €200. Of this week only the days that are left.
    expect([income(plain.buckets)[1], income(more.scenario.buckets)[1]]).toEqual([70_000, 140_000])
    expect(income(more.scenario.buckets)[0]).toBeGreaterThan(70_000)

    const delay = (await call('GET', `/cash-flow/projection?horizonWeeks=26&scenarioId=${ids.delay}`)).body
    expect(delay.scenario).toMatchObject({ openOrdersLater: 1, salesChanged: false })
    expect(open(delay.scenario.buckets) - open(plain.buckets)).toBe(3)
    expect(income(delay.scenario.buckets)).toEqual(income(plain.buckets))

    const swap = (await call('GET', `/cash-flow/projection?horizonWeeks=26&scenarioId=${ids.swap}`)).body, [mine] = planned(swap.scenario.buckets)
    // $10 = €8 for 50 pieces, paid after 60 days and not after 30.
    expect(mine.cents).toBe(-40_000)
    expect(mine.week - planned(plain.buckets)[0].week).toBeGreaterThanOrEqual(4)

    expect((await call('GET', '/cash-flow/projection?scenarioId=gone')).body.scenario).toBeNull()
    expect(await state()).toEqual(before)
    const other = await as({ ws: OTHER, user: 'olga' }, () => call('GET', `/cash-flow/projection?scenarioId=${ids.more}`))
    expect([other.body.scenario, planned(other.body.buckets).map((p) => p.cents)]).toEqual([null, [-999 * 7777]])
  }, 60_000)

  it('the 12-month plan and Open-to-buy: the first month plans what Cash flow plans; ordered, drafts, budget and left; over the budget = at risk', async () => {
    const now = month()
    expect((await call('PUT', '/buying-budget', { months: [{ month: now, amountCents: 100_000, was: null }] })).body).toEqual({ saved: 1 })
    const plan = (await call('GET', '/year-plan')).body, first = plan.months[0]
    expect([plan.months.length, first.month, plan.noYear, plan.notConverted]).toEqual([12, now, 3, 1])
    const today = first.lines.filter((l: any) => l.sku !== 'FULL-1')
    expect(today.map((l: any) => l.sku).sort()).toEqual(['JKT-1', 'JKT-2', 'JKT-3'])
    // 9 ordered, 1 cancelled, at €10. The cancelled order is nothing; the order in francs has no rate and is in no sum. The draft: $62.50 = €50.
    expect([first.ordered, first.drafts, first.budget]).toEqual([{ valueCents: 8_000, orders: 1 }, { valueCents: 5_000, orders: 1 }, { amountCents: 100_000 }])
    expect(first.left.cents).toBe(100_000 - 8_000 - 5_000 - first.toOrder.totalCostCents)
    expect([first.toOrder.costNotKnown, plan.months[1].budget, plan.months[1].left]).toEqual([1, null, null])
    // Nothing is here and the goods need 14 days: sold out before they come.
    expect(first.state).toBe('AT_RISK')
    expect(first.reasons[0]).toMatchObject({ kind: 'LEAD_TIME' })
    expect(first.reasons.some((r: any) => r.kind === 'BUDGET')).toBe(first.left.cents < 0)
    await call('PUT', '/buying-budget', { months: [{ month: now, amountCents: 100, was: 100_000 }] })
    expect((await call('GET', '/year-plan')).body.months[0].reasons.map((r: any) => r.kind)).toEqual(['LEAD_TIME', 'BUDGET'])

    const swapped = (await call('GET', `/year-plan?scenarioId=${ids.swap}`)).body
    expect([swapped.scenario.name, swapped.months[0].lines.find((l: any) => l.sku === 'JKT-1').supplierName]).toEqual(['Cheaper', 'Cheap factory'])
    expect((await call('GET', '/year-plan?scenarioId=gone')).body).toMatchObject({ gone: true, scenario: null })

    const blind = await as({ rights: new Set([F.replenishmentView, F.replenishmentRun]) }, () => call('GET', '/year-plan'))
    expect(blind.body.months[0].toOrder.units).toBe(first.toOrder.units)
    expect(blind.body.months[0].reasons.map((r: any) => r.kind)).toEqual(['LEAD_TIME'])
    expect(JSON.stringify(blind.body)).not.toMatch(/Cents|budget|"ordered"|"left"/)
    const other = await as({ ws: OTHER, user: 'olga' }, () => call('GET', '/year-plan'))
    expect([other.body.months[0].budget, other.body.months[0].ordered, other.body.months[0].lines.map((l: any) => l.sku)]).toEqual([null, { valueCents: 0, orders: 0 }, ['JKT-1']])
  }, 60_000)

  it('🔴 pieces on a draft somebody made by hand are planned once: on Cash flow as in the 12-month plan', async () => {
    const jkt2 = (buckets: any[]) => buckets.flatMap((b) => b.items).filter((i: any) => i.kind === 'REC_DUE' && i.label.startsWith('JKT-2')).map((i: any) => i.cents)
    const draft = await inside(MINE, () => db().purchaseOrder.create({ data: { poNumber: 'PO-HAND', supplierId: ids.late, status: 'DRAFT', currencyCode: 'EUR', totalCents: 4800, items: { create: [{ sku: 'JKT-2', productId: ids[`${MINE}:JKT-2`], quantityOrdered: 4, unitCostCents: 1200 }] } } as never }))
    try {
      // 10 are needed, 4 stand on the draft: 6 × €12 are planned.
      expect(jkt2((await call('GET', '/cash-flow/projection?horizonWeeks=26')).body.buckets)).toEqual([-7_200])
      expect((await call('GET', '/year-plan')).body.months[0].lines.find((l: any) => l.sku === 'JKT-2').units % 50).toBe(6)
      // The what-if puts 74 on top.
      expect(jkt2((await call('GET', `/cash-flow/projection?horizonWeeks=26&scenarioId=${ids.more}`)).body.scenario.buckets)).toEqual([-(6 + 74) * 1200])
    } finally { await inside(MINE, () => db().purchaseOrder.delete({ where: { id: draft.id } })) }
  }, 60_000)

  it('a what-if whose dates cannot be read: both pages say why and still show the plan of today', async () => {
    const broken = await inside(MINE, () => db().scenario.create({ data: { name: 'Broken', kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 5, fromDate: '2027-02-01', toDate: '2027-01-01' } } }))
    const cash = await call('GET', `/cash-flow/projection?scenarioId=${broken.id}`), year = await call('GET', `/year-plan?scenarioId=${broken.id}`)
    expect([cash.status, cash.body.scenario, cash.body.scenarioWhy, cash.body.buckets.length]).toEqual([200, null, 'toDate is before fromDate', 13])
    expect([year.status, year.body.scenario, year.body.why, year.body.gone, year.body.months.length]).toEqual([200, null, 'toDate is before fromDate', false, 12])
  }, 60_000)

  it('🔴 a budget: a page that is hours old is refused, the same press twice is one save, each business has its own, only for who may see costs', async () => {
    const save = (months: unknown[]) => call('PUT', '/buying-budget', { months }), stored = (ws = MINE) => inside(ws, () => db().buyingBudget.findMany({ where: { month: { in: ['2031-01', '2031-02'] } }, orderBy: { month: 'asc' }, select: { month: true, amountCents: true } }))
    expect(await Promise.all([1, 2, 3].map(async () => (await save([{ month: '2031-01', amountCents: 500_000, was: null }, { month: '2031-02', amountCents: 200_000, was: null }])).status))).toEqual([200, 200, 200])
    expect(await stored()).toEqual([{ month: '2031-01', amountCents: 500_000 }, { month: '2031-02', amountCents: 200_000 }])
    expect((await inside(MINE, () => db().auditLog.findMany({ where: { entityType: 'BuyingBudget', entityId: '2031-01' } }))).length).toBe(1)
    // The page still shows "no budget" for January: nothing of it is saved, not even February.
    const old = await save([{ month: '2031-01', amountCents: 1, was: null }, { month: '2031-02', amountCents: 2, was: 200_000 }])
    expect([old.status, old.body.code, old.body.now]).toEqual([409, 'STALE_BUDGET', [{ month: '2031-01', amountCents: 500_000 }]])
    expect(old.body.error).toContain('January 2031')
    expect(await stored()).toHaveLength(2)
    expect((await save([{ month: '2031-02', amountCents: null, was: 200_000 }])).status).toBe(200)
    expect(await stored()).toEqual([{ month: '2031-01', amountCents: 500_000 }])
    expect(await stored(OTHER)).toEqual([])
    await as({ ws: OTHER, user: 'olga' }, () => save([{ month: '2031-01', amountCents: 7, was: null }]))
    expect([await stored(), await stored(OTHER)]).toEqual([[{ month: '2031-01', amountCents: 500_000 }], [{ month: '2031-01', amountCents: 7 }]])
    expect((await as({ rights: new Set([F.replenishmentView, F.replenishmentRun]) }, () => save([{ month: '2031-01', amountCents: 9, was: 500_000 }]))).status).toBe(403)
    for (const bad of [[], [{ month: '2031-13', amountCents: 1, was: null }], [{ month: '2031-01', amountCents: -1, was: null }], [{ month: '2031-01', amountCents: 1.5, was: null }], [{ month: '2031-01', amountCents: 1 }]]) expect((await save(bad)).status).toBe(400)
  }, 60_000)

  it('🔴 "Ask an admin": one notice for each person who may order, however often it is pressed; again when the what-if changed; no amount in it', async () => {
    const notices = (ws = MINE) => inside(ws, () => db().notification.findMany({ where: { type: 'scenario-asked' }, orderBy: { userId: 'asc' } }))
    const paolo = <T>(work: () => Promise<T>) => as({ user: 'paolo', rights: new Set([F.replenishmentView]) }, work)
    expect((await paolo(() => call('GET', `/scenarios/${ids.more}/ask`))).body).toEqual({ askedAt: null, who: ['Anna', 'Marco'] })
    const presses = await paolo(() => Promise.all([1, 2, 3, 4].map(() => call('POST', `/scenarios/${ids.more}/ask`))))
    expect(presses.map((p) => p.status)).toEqual([200, 200, 200, 200])
    const [anna, marco, ...rest] = await notices()
    expect([anna.userId, marco.userId, rest.length]).toEqual(['anna', 'marco', 0])
    expect(anna).toMatchObject({ title: 'Paolo asks you to look at a what-if', href: `/fulfillment/replenishment/plan?scenario=${ids.more}` })
    expect(anna.body).toContain('“More sales”')
    expect(anna.body).not.toMatch(/€|EUR/)
    const again = (await paolo(() => call('POST', `/scenarios/${ids.more}/ask`))).body
    expect([again.sent, again.askedAt]).toEqual([false, anna.createdAt.toISOString()])
    await inside(MINE, () => db().scenario.update({ where: { id: ids.more }, data: { name: 'Many more sales' } }))
    expect((await paolo(() => call('GET', `/scenarios/${ids.more}/ask`))).body.askedAt).toBeNull()
    expect((await paolo(() => call('POST', `/scenarios/${ids.more}/ask`))).body.sent).toBe(true)
    expect(await notices()).toHaveLength(4)
    expect(await notices(OTHER)).toEqual([])
    expect((await as({ ws: OTHER, user: 'olga' }, () => call('POST', `/scenarios/${ids.more}/ask`))).status).toBe(404)
  }, 60_000)

  it('the doors: a plan is read by who may look, a budget saved by who may run Replenishment, "Ask an admin" needs no more than to look', async () => {
    const { permissionForRoute } = await import('../../../lib/auth/permissions-manifest.js'), at = (method: string, path: string) => permissionForRoute(method, `/api/fulfillment/replenishment${path}`)
    expect([at('GET', '/year-plan'), at('PUT', '/buying-budget'), at('GET', '/scenarios/:id/ask'), at('POST', '/scenarios/:id/ask'), at('POST', '/scenarios/:id/run')]).toEqual([F.replenishmentView, F.replenishmentRun, F.replenishmentView, F.replenishmentView, F.replenishmentRun])
  })

  it('🔴 a what-if for a brand: its own SKUs and those of its families, in every place that counts it; a product that moves goes with it', async () => {
    const product = (sku: string, data: object) => inside(MINE, () => db().product.update({ where: { id: ids[`${MINE}:${sku}`] }, data: data as never }))
    const family = await inside(MINE, () => db().product.create({ data: { sku: 'JKT-FAMILY', name: 'Jackets', basePrice: 100, status: 'ACTIVE', isParent: true, brand: 'GALE' } as never }))
    await product('JKT-1', { brand: 'Gale ' })
    await product('JKT-2', { parentId: family.id })
    await inside(OTHER, () => db().product.update({ where: { id: ids[`${OTHER}:JKT-1`] }, data: { brand: 'Foreign' } as never }))
    // One brand in two ways to write is one; the family itself is no SKU; the other business's brand is not here.
    expect((await call('GET', '/scenario-brands')).body).toEqual({ brands: [{ name: 'Gale', skus: 2 }, { name: '', skus: 2 }] })

    const made = await call('POST', '/scenarios', { name: 'Gale sells more', kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, brandFilter: ['Gale'] }, horizonDays: 90, isSaved: true })
    expect(made.body.scenario.params).toEqual({ upliftPct: 100, brandFilter: ['Gale'] })
    const id = made.body.scenario.id as string
    const skus = async () => { const run = (await call('POST', `/scenarios/${id}/run`)).body; const { output, inputs } = (await call('GET', `/scenarios/${id}/runs/${run.runId}`)).body.run; expect(inputs.params).not.toHaveProperty('brandSkus'); return output.recommendations.map((r: any) => r.sku).sort() }
    expect(await skus()).toEqual(['JKT-1', 'JKT-2'])
    const cash = (await call('GET', `/cash-flow/projection?horizonWeeks=26&scenarioId=${id}`)).body.scenario
    expect(cash).toMatchObject({ ordersChanged: 2, salesChanged: true })
    await product('JKT-1', { brand: 'Alpine' })
    expect(await skus()).toEqual(['JKT-2'])
    // The sales of JKT-1 are no longer the brand's: the money in does not change.
    expect((await call('GET', `/cash-flow/projection?horizonWeeks=26&scenarioId=${id}`)).body.scenario).toMatchObject({ ordersChanged: 1, salesChanged: false })

    const patch = (params: object) => inside(MINE, () => db().scenario.update({ where: { id }, data: { params: { upliftPct: 100, ...params } } }))
    await patch({ brandFilter: [''] })
    expect(await skus()).toEqual(['JKT-3'])
    await patch({ brandFilter: ['Alpine', 'GALE'], skuFilter: ['JKT-1', 'JKT-3'] })
    expect(await skus()).toEqual(['JKT-1'])
    await patch({ brandFilter: ['A brand nobody has'] })
    expect(await skus()).toEqual([])
  }, 60_000)
})
