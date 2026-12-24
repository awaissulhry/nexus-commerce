/**
 * A price rule never writes a price (24 December 2026: automatic pricing only suggests).
 *
 * 🔴 WHAT THIS GUARDS. `RepricingEngineService.evaluate(..., { applyToProduct: true })` and, with NEXUS_REPRICER_LIVE=1, the
 * evaluator cron pinned a rule's price on its listing by themselves. Now `evaluate` answers what the rule would pick and
 * says that it only suggests, and the cron writes suggestions (`pricing/auto/auto-pricing.vitest.test.ts`).
 *
 * Real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('./outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('./product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { RepricingEngineService } from './repricing-engine.service.js'
import { runRepricingEvaluatorOnce } from '../jobs/repricing-evaluator.job.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const accounts: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'UK', name: 'United Kingdom', currency: 'GBP', region: 'EU', language: 'en', languages: ['en'] } })
  for (const channel of ['AMAZON', 'EBAY']) accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: `repricer-${channel}`, isActive: true } })).id
}), 120_000)
afterEach(() => { vi.unstubAllEnvs() })
afterAll(async () => { await state.db?.close() }, 60_000)

/** A product at master 10 following on one live listing, and a match-the-Buy-Box rule (5–50) for it. */
async function seed(id: string, opts: { channel?: 'AMAZON' | 'EBAY'; marketplace?: string; product?: Record<string, unknown> } = {}) {
  const channel = opts.channel ?? 'AMAZON'
  const marketplace = opts.marketplace ?? 'IT'
  await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, ...opts.product } as never })
  const listing = await prisma.channelListing.create({ data: { productId: id, channel, channelConnectionId: accounts[channel], channelMarket: `${channel}_${marketplace}`,
    marketplace, region: 'EU', listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${id}`, price: 10, masterPrice: 10, followMasterPrice: true } })
  const rule = await prisma.repricingRule.create({ data: { productId: id, channel, marketplace, strategy: 'match_buy_box', minPrice: 5, maxPrice: 50 } })
  return { listing, rule }
}
const market = { currentPrice: 10, buyBoxPrice: 12, lowestCompPrice: null, competitorCount: null }
const pending = (channelListingId: string) => prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'PENDING' } })

describe('a rule never writes a price', () => {
  it('🔴 asked to apply, it says that it only suggests; the listing and the queue stay as they were', () => scoped(async () => {
    const { listing, rule } = await seed('rp-applied')
    const result = await new RepricingEngineService(prisma as never).evaluate(rule.id, market, { applyToProduct: true })
    expect(result).toMatchObject({ changed: true, price: 12, applied: false, notApplied: expect.stringContaining('only suggests') })
    expect(await prisma.channelListing.findUniqueOrThrow({ where: { id: listing.id } })).toMatchObject({ followMasterPrice: true, priceOverride: null })
    expect(await pending(listing.id)).toEqual([])
    expect(await prisma.repricingDecision.findFirstOrThrow({ where: { ruleId: rule.id } })).toMatchObject({ applied: false, state: null })
  }))

  it('🔴 the cron, live: a suggestion waits, nothing is sent; the ceiling of the product holds it', () => scoped(async () => {
    const { listing, rule } = await seed('rp-cron', { product: { maxPrice: 11 } })
    await prisma.buyBoxHistory.create({ data: { productId: 'rp-cron', channel: 'AMAZON', marketplace: 'IT', buyBoxPrice: 12, lowestCompetitorPrice: 11.5 } })
    vi.stubEnv('NEXUS_REPRICER_LIVE', '1')
    await runRepricingEvaluatorOnce()
    expect(await prisma.outboundSyncQueue.count({ where: { channelListingId: listing.id } })).toBe(0)
    expect(Number((await prisma.channelListing.findUniqueOrThrow({ where: { id: listing.id } })).price)).toBe(10)
    const [waits] = await prisma.repricingDecision.findMany({ where: { ruleId: rule.id, state: 'WAITS' } })
    expect(Number(waits.newPrice)).toBe(11)
  }))
})
