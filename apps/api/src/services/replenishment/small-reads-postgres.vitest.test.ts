/**
 * The small reads of Replenishment on a REAL PostgreSQL, two businesses with the same SKUs, business profiles ON: which SKUs are
 * new, which sell much faster, which old Stock reorder points differ, and one automation rule on one SKU (nothing is written).
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))

const MINE = 'nexus_legacy_workspace'
const OTHER = 'small-reads-other'
const DAY = 86_400_000
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const today = new Date()
today.setUTCHours(0, 0, 0, 0)
const day = (ago: number) => new Date(today.getTime() - ago * DAY)

describe.skipIf(!concurrentDatabaseUrl())(`small reads of Replenishment (needs ${CONCURRENT_PG_ENV})`, () => {
  const ids = new Map<string, string>()
  const id = (sku: string, ws = MINE) => ids.get(`${ws}:${sku}`)!
  const db = () => database.client as unknown as import('@prisma/client').PrismaClient

  /** `sold`: pieces per day, by days ago. */
  async function product(ws: string, sku: string, o: { made?: number; sold?: Record<number, number>; parent?: boolean; status?: string; deleted?: boolean } = {}) {
    const p = await db().product.create({ data: { sku, name: `Jacket ${sku}`, basePrice: 100, isParent: o.parent ?? false, status: o.status ?? 'ACTIVE', deletedAt: o.deleted ? new Date() : null, createdAt: day(o.made ?? 400) } })
    ids.set(`${ws}:${sku}`, p.id)
    for (const [ago, unitsSold] of Object.entries(o.sold ?? {})) await db().dailySalesAggregate.create({ data: { sku, channel: 'AMAZON', marketplace: 'IT', day: day(Number(ago)), unitsSold } })
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, 'Second business', 'active', 'test', $1, now())`, [OTHER])
    await inside(MINE, async () => {
      await product(MINE, 'OLD', { sold: { 200: 3, 10: 1 } })
      await product(MINE, 'FIRST-30', { sold: { 30: 1, 2: 1 } })
      await product(MINE, 'FIRST-31', { sold: { 31: 1, 2: 1 } })
      await product(MINE, 'ZERO-ROW', { sold: { 90: 0, 5: 2 } })
      await product(MINE, 'ADDED-NOT-SOLD', { made: 4 })
      await product(MINE, 'OLD-NOT-SOLD', { made: 300 })
      await product(MINE, 'PARENT', { made: 2, parent: true })
      await product(MINE, 'BIN', { made: 2, deleted: true })
      await product(MINE, 'OFF', { made: 2, status: 'INACTIVE' })
      // 4 a day in the last week, nothing before: 28 / 30 = 0.93 a day before → ×4.3.
      await product(MINE, 'JUMP', { sold: { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 100: 1 } })
      const main = await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main' } })
      const amazon = await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMZ', name: 'Amazon' } })
      const level = (sku: string, locationId: string, reorderThreshold: number | null) => db().stockLevel.create({ data: { productId: id(sku), locationId, quantity: 3, available: 3, reorderThreshold } })
      await level('OLD', main.id, 12)
      await level('FIRST-30', main.id, 7)
      await level('FIRST-31', main.id, null)
      await level('ZERO-ROW', amazon.id, 9)
      await db().replenishmentRule.create({ data: { productId: id('FIRST-30'), reorderPoint: 7 } })
    })
    await inside(OTHER, async () => {
      await product(OTHER, 'OLD', { sold: { 3: 1 } })
      await product(OTHER, 'OTHER-ONLY', { made: 3 })
    })
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  })

  it('new SKUs: first sold in the last 30 days, or added in them and not sold; each business only its own', async () => {
    const { readNewSkus } = await import('./new-skus.service.js')
    const mine = await inside(MINE, () => readNewSkus())
    const skuOf = new Map([...ids].map(([k, v]) => [v, k]))
    expect(mine.products.map((p) => [skuOf.get(p.productId), p.firstSoldOn])).toEqual([
      [`${MINE}:ADDED-NOT-SOLD`, null],
      [`${MINE}:FIRST-30`, day(30).toISOString().slice(0, 10)],
      [`${MINE}:ZERO-ROW`, day(5).toISOString().slice(0, 10)],
    ])
    // The same SKU, sold for years here, is new there.
    const other = await inside(OTHER, () => readNewSkus())
    expect(other.products.map((p) => skuOf.get(p.productId))).toEqual([`${OTHER}:OLD`, `${OTHER}:OTHER-ONLY`])
  }, 60_000)

  it('sales jumps: the finder of the rules, with the product; none in the other business', async () => {
    const { readSalesJumps } = await import('./sales-jumps.service.js')
    expect(await inside(MINE, () => readSalesJumps())).toEqual({ total: 1, jumps: [expect.objectContaining({ productId: id('JUMP'), sku: 'JUMP', name: 'Jacket JUMP', channel: 'AMAZON', marketplace: 'IT', perDayNow: 4 })] })
    expect(await inside(OTHER, () => readSalesJumps())).toEqual({ total: 0, jumps: [] })
  }, 60_000)

  it('old Stock points: only own warehouses, only what differs from the reorder settings', async () => {
    const { listOldPoints } = await import('./rules.service.js')
    expect(await inside(MINE, () => listOldPoints())).toEqual({ items: [{ productId: id('OLD'), sku: 'OLD', name: 'Jacket OLD', places: [{ code: 'IT-MAIN', point: 12 }] }] })
    expect(await inside(OTHER, () => listOldPoints())).toEqual({ items: [] })
  }, 60_000)

  describe('one rule on one SKU', () => {
    const rule = (trigger: string, conditions: object[], actions: object[] = [{ type: 'auto_approve_recommendation' }]) =>
      db().automationRule.create({ data: { name: `T-${trigger}-${conditions.length}`, domain: 'replenishment', trigger, conditions, actions, enabled: false, dryRun: false } as never })
    const suggestion = (sku: string, daysOfStockLeft: number) => db().replenishmentRecommendation.create({
      data: { productId: id(sku), sku, status: 'ACTIVE', velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 14, leadTimeSource: 'FALLBACK', safetyDays: 7, totalAvailable: 5, inboundWithinLeadTime: 0, effectiveStock: 5, reorderPoint: 20, reorderQuantity: 10, urgency: 'CRITICAL', needsReorder: true, daysOfStockLeft, unitCostCents: 2500 } as never,
    })
    const counts = () => inside(MINE, async () => ({
      runs: await db().automationRuleExecution.count(), rules: (await db().automationRule.findMany({ select: { evaluationCount: true, matchCount: true, executionCount: true } })).map((r) => Object.values(r)),
      recs: (await db().replenishmentRecommendation.findMany({ select: { status: true }, orderBy: { id: 'asc' } })).map((r) => r.status), bells: await db().notification.count(),
    }))

    it('says what fits and what not, beside the SKU\'s own value, also for a rule that is off; a cost only for who may see it; and writes nothing', async () => {
      const { testRuleOnSku } = await import('./rule-test.service.js')
      const made = await inside(MINE, async () => {
        await suggestion('OLD', 2)
        await suggestion('JUMP', 9)
        return {
          both: (await rule('recommendation_generated', [{ field: 'recommendation.totalCents', op: 'lte', value: 50_000 }, { field: 'product.daysOfStockLeft', op: 'lt', value: 5 }])).id,
          class: (await rule('recommendation_generated', [{ field: 'product.abcClass', op: 'eq', value: 'A' }])).id,
          near: (await rule('stockout_imminent', [])).id,
        }
      })
      const before = await counts()
      const test = (rid: string, sku: string, costs = true) => inside(MINE, () => testRuleOnSku(rid, id(sku), costs))

      expect(await test(made.both, 'OLD')).toEqual({
        sku: 'OLD', trigger: 'FIRES', matched: true, actions: [{ type: 'auto_approve_recommendation', ok: true }],
        conditions: [
          { field: 'recommendation.totalCents', op: 'lte', value: 50_000, actual: 25_000, ok: true },
          { field: 'product.daysOfStockLeft', op: 'lt', value: 5, actual: 2, ok: true },
        ],
      })
      const far = await test(made.both, 'JUMP', false)
      expect(far).toMatchObject({ matched: false, actions: [], conditions: [{ hidden: true, ok: true }, { actual: 9, ok: false }] })
      expect(JSON.stringify(far)).not.toContain('25000')
      expect((await test(made.class, 'OLD')).conditions).toEqual([{ field: 'product.abcClass', op: 'eq', value: 'A', actual: undefined, ok: false }])
      expect(await test(made.near, 'OLD')).toMatchObject({ trigger: 'FIRES', matched: true })
      expect(await test(made.near, 'JUMP')).toMatchObject({ trigger: 'NOT_NOW', matched: true })
      expect(await test(made.both, 'OLD-NOT-SOLD')).toEqual({ sku: 'OLD-NOT-SOLD', trigger: 'NOTHING', matched: false, conditions: [], actions: [] })

      expect(await counts(), 'a look: no run, no counter, no notice, no suggestion changed').toEqual(before)
      await expect(inside(OTHER, () => testRuleOnSku(made.both, id('OLD', OTHER), true))).rejects.toMatchObject({ code: 'RULE_NOT_FOUND' })
      await expect(inside(MINE, () => testRuleOnSku(made.both, id('OTHER-ONLY', OTHER), true))).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' })
    }, 60_000)

    it('🔴 a rule that is not saved: every SKU of now, what its actions would do, the limit of a day; nothing is written; the other business sees none of it', async () => {
      const { testRuleDraft } = await import('./rule-draft-test.service.js')
      const { stored, supplier } = await inside(MINE, async () => {
        const supplier = await db().supplier.create({ data: { name: 'Test supplier', defaultCurrency: 'EUR' } as never })
        await db().supplierProduct.create({ data: { supplierId: supplier.id, productId: id('OLD'), costCents: 2500, currencyCode: 'EUR' } as never })
        await db().replenishmentRule.create({ data: { productId: id('OLD'), preferredSupplierId: supplier.id } })
        const stored = await rule('recommendation_generated', [], [{ type: 'log_only' }])
        for (let n = 0; n < 2; n++) await db().automationRuleExecution.create({ data: { ruleId: stored.id, triggerData: {}, actionResults: [], status: 'DRY_RUN', dryRun: true } as never })
        return { stored: stored.id, supplier: supplier.id }
      })
      expect(supplier).toBeTruthy()
      const all = async () => ({ ...(await counts()), ...(await inside(MINE, async () => ({
        orders: await db().purchaseOrder.count(), held: (await db().replenishmentRule.findMany({ select: { autoTriggerEnabled: true } })).map((r) => r.autoTriggerEnabled), stored: await db().automationRule.findUnique({ where: { id: stored } }),
        lines: await db().auditLog.count(),
      }))) })
      const before = await all()
      const draft = (over: object = {}, ws = MINE) => inside(ws, () => testRuleDraft({
        name: 'Not saved', trigger: 'recommendation_generated', conditions: [{ field: 'product.daysOfStockLeft', op: 'lt', value: 5 }], actions: [{ type: 'create_po', supplierStrategy: 'preferred' }, { type: 'notify' }],
        dryRun: false, maxExecutionsPerDay: 5, maxValueCentsEur: 1_000_000, ...over,
      }))

      expect(await draft()).toEqual({
        never: false, seen: 2, more: false, fits: 1, runs: 1, usedToday: 0, conditions: [1], tried: 1, not: [],
        named: [{ sku: 'OLD', actions: [{ type: 'create_po', ok: true, pieces: 10, supplier: 'preferred supplier' }, { type: 'notify', ok: true }] }],
      })
      // One order may cost €100, and it costs €250; the other SKU has no supplier.
      expect(await draft({ conditions: [], maxValueCentsEur: 10_000 })).toMatchObject({ seen: 2, fits: 2, tried: 2, not: expect.arrayContaining([{ type: 'create_po', why: 'VALUE_CAP_EXCEEDED', runs: 1 }, { type: 'create_po', why: expect.stringContaining('No supplier'), runs: 1 }]) })
      expect(await draft({ conditions: [{ field: 'product.abcClass', op: 'eq', value: 'Z' }] })).toMatchObject({ seen: 2, fits: 0, conditions: [0], tried: 0, named: [] })
      expect(await draft({ actions: [{ type: 'hold_auto_reorder' }, { type: 'auto_approve_recommendation' }], maxValueCentsEur: null, ruleId: stored })).toMatchObject({ fits: 1, usedToday: 2, not: [] })
      expect(await draft({ trigger: 'recommendation_approved' })).toMatchObject({ never: true, seen: 0 })
      expect(await draft({ trigger: 'cron_tick', conditions: [] })).toMatchObject({ never: false, tried: expect.any(Number) })
      await expect(draft({ maxExecutionsPerDay: 0 })).rejects.toMatchObject({ code: 'RULE_DRAFT_WRONG', fields: { maxPerDay: 'A whole number from 1 to 1,000.' } })

      expect(await all(), 'a look: no rule, no run, no counter, no order, no hold, no notice, no line in the history').toEqual(before)
      // Another business: none of these suggestions, and not this rule.
      expect(await draft({ conditions: [] }, OTHER)).toMatchObject({ seen: 0, fits: 0, named: [] })
      await expect(draft({ ruleId: stored }, OTHER)).rejects.toMatchObject({ code: 'RULE_NOT_FOUND' })
    }, 60_000)
  })
})
