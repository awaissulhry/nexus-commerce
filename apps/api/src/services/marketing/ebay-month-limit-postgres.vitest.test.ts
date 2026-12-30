/**
 * The month limit of an eBay market, looked at by many at once, on a real PostgreSQL with more than one connection (PGlite has one, so
 * nothing can overlap there): the hourly look, a report that comes in, the look before the rules, and a person who saves a limit.
 * Runs with NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs). Made-up names and amounts.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
/** The first look waits here: it has read the limits, and has not added up the days. */
const middle = vi.hoisted(() => ({ of: null as null | (() => Promise<void>) }))
vi.mock('./ebay-ads-read.service.js', () => ({ ebayMarketCurrencies: async () => { const of = middle.of; middle.of = null; await of?.(); return new Map() } }))
const { checkSpendCeilings, readSpendCeilings, saveLimit } = await import('./ebay-month-limit.js')

const ONE = `limit_one_${randomBytes(4).toString('hex')}`, inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: ONE, actorUserId: null, membershipId: null, roleKeys: [] }, work), db = () => database.client
const DAY = 86_400_000, start = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)), many = <T>(n: number, work: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => inside(() => work(i))))
const held = () => inside(async () => (await readSpendCeilings()).filter((c) => c.halted).map((c) => c.marketplace).sort()), lines = () => inside(async () => (await db().campaignAction.findMany({ where: { entityType: 'AUTOMATION' }, orderBy: { createdAt: 'asc' } })).map((a) => `${a.actionType} ${a.entityId}`).sort())
const cost = (marketplace: string, adFeesCents: number) => inside(async () => { const key = { marketplace, fundingModel: 'COST_PER_CLICK', entityType: 'CAMPAIGN', entityId: `c-${marketplace}`, date: start() }; await db().ebayAdsDailyPerformance.deleteMany({ where: key }); await db().ebayAdsDailyPerformance.create({ data: { ...key, adFeesCents } }) })

describe.skipIf(!concurrentDatabaseUrl())('the month limit, many looks at once', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); database = await concurrentDatabase({ maxConnections: 12 })
    await database.pool.query('INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, \'active\', $1, $1, now())', [ONE])
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)
  beforeEach(() => inside(async () => {
    middle.of = null; await db().campaignAction.deleteMany({}); await db().marketingSpendCeiling.deleteMany({}); await db().ebayAdsDailyPerformance.deleteMany({}); await db().marketingAutomationState.deleteMany({})
    for (const marketplace of ['EBAY_IT', 'EBAY_DE']) await db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace, monthlyCapCents: 4_000 } as never })
  }))

  it('eight looks stop a market once, and start it once, with one line in the log each', async () => {
    await cost('EBAY_IT', 5_000); for (let round = 0; round < 5; round++) await many(8, () => checkSpendCeilings())
    expect([await held(), await lines()]).toEqual([['EBAY_IT'], ['limit_stop EBAY_IT']])
    await inside(() => db().marketingSpendCeiling.updateMany({ where: { marketplace: 'EBAY_IT' }, data: { spentAt: new Date(start().getTime() - DAY) } })); await cost('EBAY_IT', 100) // the stop is of the month before
    await many(8, () => checkSpendCeilings()); expect([await held(), await lines()]).toEqual([[], ['limit_start EBAY_IT', 'limit_stop EBAY_IT']])
  })

  it('🔴 a look that still has the old limit does not stop the market that a person has just raised', async () => {
    await cost('EBAY_IT', 5_000); let go = () => {}; const there = new Promise<void>((reached) => { middle.of = () => { reached(); return new Promise<void>((free) => { go = free }) } })
    const old = inside(() => checkSpendCeilings()); await there
    await inside(() => saveLimit({ marketplace: 'EBAY_IT', monthlyCapCents: 5_100 })); go(); await old
    // 5,000 is over 95% of 5,100: a stop written now would stay until the 1st.
    expect([await held(), await lines()]).toEqual([[], []]); await inside(() => checkSpendCeilings()); expect(await held()).toEqual([])
  })

  it('🔴 the first look after the release, six at once: the market that is over is never free in between', async () => {
    await cost('EBAY_IT', 5_000); await inside(() => db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO', halted: true, haltedBy: 'auto:spend-ceiling', haltReason: 'spend ceiling breached for EBAY_IT' } as never }))
    let over = false; const seen = new Set<string>(), watch = (async () => { while (!over) { const { rows } = await database.pool.query('SELECT s.halted, c."spentAt" IS NOT NULL AS held FROM "MarketingAutomationState" s, "MarketingSpendCeiling" c WHERE c.marketplace = \'EBAY_IT\' AND s."workspaceId" = $1 AND c."workspaceId" = $1', [ONE]); seen.add(`${rows[0].halted ? 'all stopped' : 'eBay on'}, Italy ${rows[0].held ? 'held' : 'free'}`) } })()
    await many(6, () => checkSpendCeilings()); over = true; await watch
    expect([...seen]).not.toContain('eBay on, Italy free'); expect([await held(), await lines()]).toEqual([['EBAY_IT'], ['limit_stop EBAY_IT', 'resume_automation ebay-ads']])
  })
})
