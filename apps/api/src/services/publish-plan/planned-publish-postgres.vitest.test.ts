import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Publish on a day under real concurrency (real PostgreSQL, many connections, the runtime role and row security): never twice.
 *
 *   - Two servers look at the same plans at the same moment: each plan is handed over once.
 *   - A server whose lease ended in the middle of its check, and the server that took the plan over, both come to the hand-over: one batch.
 *   - A person takes a plan back, or moves it, at the moment of the hand-over: either it went, or it did not. Never both, never neither.
 *   - Two windows plan the same place at once: one plan.
 * And Shopify's mark of a product (`shopifyMark`): what moves it and what does not.
 */
const state = vi.hoisted(() => ({ db: null as any, queued: [] as string[] }))
vi.mock('@nexus/database', () => ({
  default: new Proxy({}, { get: (_target, property) => {
    const client = state.db?.client
    if (!client) throw new Error(`planned-publish-postgres: no database (needs NEXUS_TEST_CONCURRENT_PG_URL); read "${String(property)}"`)
    const value = client[property]
    return typeof value === 'function' ? value.bind(client) : value
  } }),
}))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(),
  publicationBatchQueue: { add: async (_name: string, data: { batchId: string }) => { state.queued.push(data.batchId) } } }))
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => {} }))
vi.mock('../pim/channel-specs/shopify.js', async original => ({ ...await original<object>(), readShopifyMappingSchema: async () => ({ locales: [{ locale: 'en', primary: true, published: true }] }) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { openShop, shopAsBefore, shopFamily, shopIds as ids, shopPreview, shopSelect } from '../../test-support/planned-publish.js'
import { shopifyMark } from './actions.js'
import { movePlans, planPublish, takeBackPlans, type PlanView } from './plans.service.js'
import { LEASE_MS, runPlannedPublishTick } from './run.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const WHEN = { day: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(Date.now() + 3 * 86_400_000)), time: '08:00', zone: 'Europe/Rome' }
const ebayIT = () => ({ channel: 'EBAY', marketplace: 'IT', accountId: ids.ebay })
const ROUNDS = 5

async function body(productId: string) {
  const review = await shopPreview(productId, ebayIT(), ids.anna)
  const { token } = await shopSelect(productId, review.id, review.changes.filter((change: any) => change.selectable).map((change: any) => change.id))
  return { ...WHEN, plan: { productId, destinations: [{ scope: ebayIT(), reviewId: review.id, selectionToken: token }], lifecycle: [] } }
}
const planned = async (productId: string) => (await planPublish(await body(productId), ids.anna)).plans[0]
const at = (plan: PlanView, ms = 0) => new Date(Date.parse(plan.goesAt) + ms)
const look = (server: string, now: Date, preview: typeof shopPreview = shopPreview) => runPlannedPublishTick({ server, now: () => now, preview, select: shopSelect })
const batchCount = (familyId: string) => prisma.bulkOperation.count({ where: { kind: 'publication-batch', productId: familyId } })
/** How long one plain look takes here: a person's press is laid over the whole of it, from before its start to after its end. */
async function lookTakes() {
  const plan = await planned((await shopFamily()).root), started = performance.now()
  await look('a', at(plan))
  return performance.now() - started
}
const press = <T>(ms: number, work: () => Promise<T>) => new Promise(resolve => setTimeout(resolve, ms)).then(work)
const rowOf = async (id: string) => (await prisma.plannedPublish.findUnique({ where: { id } }))!

describe.skipIf(!concurrentDatabaseUrl())(`publish on a day under real concurrency (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => { state.db = await concurrentDatabase({ maxConnections: 12 }); await scoped(openShop); process.env.ENABLE_QUEUE_WORKERS = '1' }, 120_000)
  beforeEach(async () => { shopAsBefore(); state.queued.length = 0; await scoped(async () => { await prisma.plannedPublish.deleteMany({}) }) })
  afterAll(async () => { delete process.env.ENABLE_QUEUE_WORKERS; await state.db?.close() }, 60_000)

  it('three servers look at once: each plan is handed over once, to one batch', () => scoped(async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const families = [await shopFamily(), await shopFamily(), await shopFamily()], plans: PlanView[] = []
      for (const f of families) plans.push(await planned(f.root))
      const ticks = await Promise.all(['a', 'b', 'c'].map(server => look(server, at(plans[0]))))
      expect(ticks.reduce((sum, tick) => sum + tick.sent, 0)).toBe(3)
      expect(ticks.reduce((sum, tick) => sum + tick.asked + tick.again, 0)).toBe(0)
      for (const [i, f] of families.entries()) {
        expect(await batchCount(f.root)).toBe(1)
        expect((await rowOf(plans[i].id)).status).toBe('SENT')
      }
    }
    expect(new Set(state.queued).size).toBe(state.queued.length)
  }))

  it('a lease that ended in the middle of a check: both servers come to the hand-over, one batch is made', () => scoped(async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const f = await shopFamily(), plan = await planned(f.root)
      // The first server hangs in its review until the second one has the plan; then both go on at the same moment.
      let secondHasIt = () => {}
      const taken = new Promise<void>(resolve => { secondHasIt = resolve })
      const slow = look('slow', at(plan), async (...args) => { await taken; return shopPreview(...args) })
      while ((await rowOf(plan.id)).status !== 'CHECKING') await new Promise(resolve => setTimeout(resolve, 5))
      const quick = look('quick', at(plan, LEASE_MS), async (...args) => { secondHasIt(); return shopPreview(...args) })
      const [a, b] = await Promise.all([slow, quick])
      expect([a.sent, b.sent]).toEqual([0, 1])
      expect(await batchCount(f.root)).toBe(1)
      expect(await rowOf(plan.id)).toMatchObject({ status: 'SENT', tries: 1 })
    }
  }))

  it('taken back at the moment of the hand-over: it went and the person is told so, or it did not go', () => scoped(async () => {
    const ends = new Set<string>(), takes = await lookTakes(), rounds = ROUNDS * 4
    for (let round = 0; round < rounds; round += 1) {
      const f = await shopFamily(), plan = await planned(f.root)
      const [tick, back] = await Promise.allSettled([look('a', at(plan)), press(takes * 1.5 * round / rounds, () => takeBackPlans({ plans: [{ id: plan.id, version: plan.version }] }, ids.bruno))])
      expect(tick.status).toBe('fulfilled')
      const { status } = await rowOf(plan.id), made = await batchCount(f.root)
      ends.add(status)
      if (back.status === 'fulfilled') expect([status, made]).toEqual(['TAKEN_BACK', 0])
      else { expect([status, made]).toEqual(['SENT', 1]); expect(back.reason).toMatchObject({ statusCode: 409, message: 'It went out already. Look in the publish history.' }) }
    }
    // Both ends really happened, or this test shows nothing.
    expect([...ends].sort()).toEqual(['SENT', 'TAKEN_BACK'])
  }), 120_000)

  it('moved at the moment of the hand-over: it goes once, now or at its new hour', () => scoped(async () => {
    const takes = await lookTakes(), rounds = ROUNDS * 2
    for (let round = 0; round < rounds; round += 1) {
      const f = await shopFamily(), plan = await planned(f.root)
      const [, moved] = await Promise.allSettled([look('a', at(plan)), press(takes * 1.5 * round / rounds, () => movePlans({ ...WHEN, time: '09:00', plans: [{ id: plan.id, version: plan.version }] }, ids.bruno))])
      expect(await batchCount(f.root)).toBe(moved.status === 'fulfilled' ? 0 : 1)
      await look('a', at(plan, 60 * 60_000))
      expect(await batchCount(f.root)).toBe(1)
      expect((await rowOf(plan.id)).status).toBe('SENT')
    }
  }), 120_000)

  it('two windows plan the same place at once: one plan, the other is told', () => scoped(async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const f = await shopFamily(), [one, two] = [await body(f.root), await body(f.root)]
      const outcomes = await Promise.allSettled([planPublish(one, ids.anna), planPublish(two, ids.anna)])
      expect(outcomes.filter(o => o.status === 'fulfilled')).toHaveLength(1)
      expect((outcomes.find(o => o.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409, code: 'planned_already' })
      expect(await prisma.plannedPublish.count({ where: { familyId: f.root } })).toBe(1)
    }
  }))

  // Here, because Shopify's own read needs a second connection inside its transaction (PGlite has one).
  it('the mark of the product moves with its words, its price and its photos, never with a sold piece or a sync', () => scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
    const accountId = (await prisma.channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: 's', displayName: 'Store', isActive: true, isPrimary: true, authStatus: 'connected' } as never })).id
    const f = await shopFamily(), scope = { channel: 'SHOPIFY', marketplace: 'GLOBAL', accountId }, mark = () => shopifyMark(f.root, scope)
    const first = await mark()
    await prisma.product.updateMany({ where: { parentId: f.root }, data: { totalStock: 3 } })
    await prisma.product.update({ where: { id: f.root }, data: { totalStock: 6 } })
    expect(await mark()).toBe(first)
    const seen = new Set([first])
    for (const change of [() => prisma.product.update({ where: { id: f.kids.S }, data: { basePrice: 12 } }), () => prisma.product.update({ where: { id: f.root }, data: { name: 'Another name' } }),
      () => prisma.product.update({ where: { id: f.root }, data: { description: 'Warm' } }), () => prisma.productImage.create({ data: { productId: f.root, url: 'https://nexus.test/1.jpg', type: 'MAIN', sortOrder: 0 } as never }),
      () => prisma.product.create({ data: { sku: `${f.sku}-L`, name: 'L', basePrice: 10, parentId: f.root } as never })]) {
      await change()
      const now = await mark()
      expect(seen.has(now), change.toString()).toBe(false)
      seen.add(now)
    }
  }))
})
