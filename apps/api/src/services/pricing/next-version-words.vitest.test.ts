/**
 * The database is one step ahead of the code for some hours: when a release is taken back, this code reads what the next version
 * wrote. Two of its words stopped whole pages: a refund whose answer nobody knows (`UNKNOWN`), and a price rule without a product.
 * (A photo set for size 48 is the third: packages/shared/media-plan.vitest.test.ts.) The rows are written by hand, as the next
 * version writes them; this code makes none of them.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { runRepricingEvaluatorOnce } from '../../jobs/repricing-evaluator.job.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const write = (sql: string) => state.db.db.exec(sql)
let app: FastifyInstance

beforeAll(async () => {
  await scoped(async () => {
    await prisma.product.create({ data: { id: 'nv-jacket', sku: 'NV-JACKET', name: 'Jacket', basePrice: 10 } })
    const own = { channel: 'AMAZON', marketplace: 'IT', strategy: 'match_buy_box', minPrice: 5, maxPrice: 50 }
    await prisma.repricingRule.create({ data: { id: 'nv-own', productId: 'nv-jacket', ...own } })
    await prisma.repricingRule.create({ data: { id: 'nv-gone', productId: 'nv-jacket', ...own, marketplace: 'DE' } })
    await prisma.return.create({ data: { id: 'nv-return', channel: 'AMAZON', rmaNumber: 'NV-1' } })
    await prisma.refund.create({ data: { id: 'nv-refund', returnId: 'nv-return', amountCents: 1000, channel: 'AMAZON' } })
  })
  await write(`UPDATE "RepricingRule" SET "removedAt" = now() WHERE id = 'nv-gone'`)
  await write(`INSERT INTO "RepricingRule" (id, "workspaceId", channel, strategy, name, enabled, "updatedAt") VALUES ('nv-many', '${LEGACY_WORKSPACE_ID}', 'MANY', 'match_amazon', 'Match Amazon', true, now())`)
  await write(`INSERT INTO "RepricingDecision" (id, "workspaceId", "ruleId", "oldPrice", "newPrice", reason, applied) VALUES ('nv-d1', '${LEGACY_WORKSPACE_ID}', 'nv-many', 10, 9, 'x', false), ('nv-d2', '${LEGACY_WORKSPACE_ID}', 'nv-own', 10, 11, 'x', false)`)
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, done) })
  await app.register((await import('../../routes/pricing.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

describe('rows of the next version', () => {
  it('a refund with the word UNKNOWN is read', async () => {
    await write(`UPDATE "Refund" SET "channelStatus" = 'UNKNOWN' WHERE id = 'nv-refund'`)
    expect(await scoped(() => prisma.refund.findMany({ where: { returnId: 'nv-return' }, select: { id: true, channelStatus: true } }))).toEqual([{ id: 'nv-refund', channelStatus: 'UNKNOWN' }])
  })

  it('the page Repricing gets only rules that have a product: it writes the product\'s name in every row', async () => {
    const decisions = (await app.inject('/api/pricing/repricing-decisions?limit=100')).json().decisions
    expect(decisions.map((d: any) => [d.id, d.rule.product?.name])).toEqual([['nv-d2', 'Jacket']])
    const stats = (await app.inject('/api/pricing/repricing-rule-stats')).json().rules
    expect(stats.map((r: any) => [r.ruleId, r.product?.name])).toEqual([['nv-own', 'Jacket']])
  })

  it('🔴 the price job leaves them alone: a rule without a product, and a rule that a person took away', async () => {
    expect(await scoped(() => runRepricingEvaluatorOnce())).toMatchObject({ enabledRules: 1, errors: 0 })
  })
})
