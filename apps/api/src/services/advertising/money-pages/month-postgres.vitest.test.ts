/**
 * The month and the shared money on a real PostgreSQL (the throwaway server of scripts/run-real-postgres-tests.mjs: row-level
 * policies on, the app as the restricted runtime login, business profiles ON).
 *
 *   the month       a line for each market and channel, the read days alone, a day without a report is null, two businesses apart
 *   the next look   what the write gate would do with each change of "Keep the pace": sent, too far, closed, locked
 *   shared money    a pool over Amazon alone, a pool over two shops, made and changed in one request, one campaign in one pool
 *
 * Values are made up (public repo).
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})

const { monthBoard, monthLimits, nextLook, pastMonths } = await import('./month.js'), { setLimitPause } = await import('../limit-pause.service.js'), { limitPauseSwitch } = await import('../limit-pause.js')
const { poolBoard, poolHistory, poolLook, removePool, savePool, setPoolMode } = await import('./pools.js')

const hex = randomBytes(4).toString('hex'), [ONE, TWO] = [`month_one_${hex}`, `month_two_${hex}`]
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
/** The tenth of a month, in the morning: nine days are over. */
const NOW = new Date('2026-03-10T09:10:00Z'), at = (d: string) => new Date(`${d}T00:00:00Z`)
const ids: Record<string, string> = {}

async function fill(workspaceId: string, times: number) {
  await inside(workspaceId, async () => {
    const c = database.client as any
    for (const channel of ['AMAZON', 'EBAY']) await c.marketplace.create({ data: { channel, code: 'IT', name: `${channel} IT`, region: 'EU', currency: 'EUR', language: 'it' } })
    await c.marketplace.create({ data: { channel: 'AMAZON', code: 'UK', name: 'AMAZON UK', region: 'EU', currency: 'GBP', language: 'en' } })
    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: `seller-${workspaceId}` } })).id
    for (const m of ['IT', 'UK']) await c.amazonAdsConnection.create({ data: { profileId: `P-${m}`, marketplace: m, isActive: true, mode: 'production', writesEnabledAt: at('2026-01-01') } })
    const make = async (name: string, marketplace: string, budget: number, more = {}) => (await c.campaign.create({ data: { name, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace, externalCampaignId: `EXT-${name}`, dailyBudget: String(budget), startDate: at('2026-01-01'), liveBidWritesEnabled: true, ...more } })).id
    const spend = (name: string, marketplace: string, date: string, euros: number, currencyCode = 'EUR') => c.amazonAdsDailyPerformance.create({ data: { profileId: `P-${marketplace}`, marketplace, adProduct: 'SPONSORED_PRODUCTS', date: at(date), entityType: 'CAMPAIGN', entityId: `EXT-${name}`, localEntityId: ids[`${workspaceId}${name}`], impressions: 100, clicks: 10, costMicros: BigInt(Math.round(euros * times * 1_000_000)), sales7dCents: 0, orders7d: 0, currencyCode, reportedAt: NOW, reportRunId: 'run-1' } })
    for (const [name, budget, more] of [['little', 12, { maxBudgetCents: 9000 }], ['far', 200, {}], ['closed', 90, { liveBidWritesEnabled: false }], ['locked', 50, { pinBudget: true }]] as const) ids[`${workspaceId}${name}`] = await make(name, 'IT', budget, more)
    ids[`${workspaceId}uk`] = await make('uk', 'UK', 10)
    // Nine days are over; the 4th was never read. 30 a day for one, 60 a day for the three others together.
    for (let d = 1; d <= 9; d++) if (d !== 4) { const day = `2026-03-0${d}`; await spend('little', 'IT', day, 30); for (const n of ['far', 'closed', 'locked']) await spend(n, 'IT', day, 20) }
    await spend('uk', 'UK', '2026-03-02', 5, 'GBP'); await spend('little', 'IT', '2026-02-10', 100)
    const plan = (marketplace: string, month: string, cents: number, more = {}) => c.adBudgetPlan.create({ data: { marketplace, month, monthlyBudgetCents: cents * times, autoPacing: true, stopOverSpend: true, ...more } })
    await plan('IT', '2026-03', 150_000); await plan('IT', '2026-02', 20_000); await plan('IT', '2026-04', 0, { stopOverSpend: false }); await plan('IT', '2026-03', 5_000, { tag: 'gifts' })
    await c.ebayCampaign.create({ data: { channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: 'E-1', name: 'eBay keywords', fundingStrategy: 'ADVANCED', fundingModel: 'COST_PER_CLICK', dailyBudget: '8.00', status: 'RUNNING', startDate: at('2026-01-01') } }).then((e: { id: string }) => { ids[`${workspaceId}ebay`] = e.id })
    await c.ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_CLICK', entityType: 'CAMPAIGN', entityId: 'E-1', date: at('2026-03-03'), impressions: 1, clicks: 1, adFeesCents: 700 * times, salesCents: 0, soldQty: 0, currency: 'EUR', reportedAt: NOW } })
    await c.marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_IT', monthlyCapCents: 6_000 * times } })
    for (const [channel, externalId, marketplace, name] of [['AMAZON', 'EXT-little', 'IT', 'little'], ['EBAY', 'E-1', 'EBAY_IT', 'eBay keywords']] as const) await c.marketingCampaign.create({ data: { channel, surface: channel === 'AMAZON' ? 'SP' : 'PROMOTED_LISTINGS', name, startDate: at('2026-01-01'), budgetCents: 1200, links: { create: { marketplace, connectionId: connection, externalId } } } })
  })
}

describe.skipIf(!concurrentDatabaseUrl())('the money of a month, on PostgreSQL', () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live')
    database = await concurrentDatabase()
    for (const w of [ONE, TWO]) await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now())', [w])
    await fill(ONE, 1); await fill(TWO, 3)
  }, 180_000)
  afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 60_000)

  it('one line for each market and channel, with the read days alone; the budget of a day that nobody read is not zero', async () => {
    const m = await inside(ONE, () => monthBoard({}, NOW))
    expect(m).toMatchObject({ month: '2026-03', kind: 'now', days: 31, done: 9, firstMonth: '2026-02' })
    expect(m.rows.map((r) => r.id)).toEqual(['amazon-IT', 'amazon-IT#gifts', 'amazon-UK', 'ebay-IT'])
    const it_ = m.rows[0]!
    expect(it_).toMatchObject({ currency: 'EUR', spendCents: 72_000, plan: { budgetCents: 150_000, pace: true, stop: true }, last: { spendCents: 10_000, budgetCents: 20_000 }, campaigns: 4, withBudget: 4, withLimit: 1, closed: 1 })
    expect(it_.dailySpendCents).toEqual([9000, 9000, 9000, null, 9000, 9000, 9000, 9000, 9000])
    // A budget of 0 is no budget: April is not guarded, whatever its switch says.
    expect(it_.next).toMatchObject({ budgetCents: null, pace: true, stop: false })
    expect(m.rows[1]).toMatchObject({ tag: 'gifts', spendCents: null, plan: { budgetCents: 5_000 } })
    expect(m.rows[2]).toMatchObject({ currency: 'GBP', spendCents: 500, plan: { id: null, budgetCents: null } })
    expect(m.rows[3]).toMatchObject({ channel: 'EBAY', standing: true, spendCents: 700, plan: { budgetCents: 6_000, pace: null, stop: true }, next: { budgetCents: 6_000 }, campaigns: 1, withBudget: 1 })
  })
  it('a month that is over, a month to come, and the months before of one place', async () => {
    const [feb, april, past] = await inside(ONE, () => Promise.all([monthBoard({ month: '2026-02' }, NOW), monthBoard({ month: '2026-04' }, NOW), pastMonths('amazon-IT', NOW)]))
    expect(feb).toMatchObject({ kind: 'past', done: 28 }); expect(feb.rows[0]).toMatchObject({ spendCents: 10_000, next: null, plan: { budgetCents: 20_000 } }); expect(feb.rows.find((r) => r.channel === 'EBAY')!.plan).toMatchObject({ budgetCents: null, stop: false })
    expect(april).toMatchObject({ kind: 'next', done: 0 }); expect(april.rows[0]).toMatchObject({ spendCents: null, dailySpendCents: [], plan: { budgetCents: null } })
    expect(past!.items).toEqual([{ month: '2026-02', budgetCents: 20_000, stop: true, spendCents: 10_000, readDays: 1, days: 28 }])
    expect(await inside(ONE, () => pastMonths('amazon-FR', NOW))).toBeNull()
  })
  it('two businesses asked at the same moment read their own', async () => {
    const [a, b] = await Promise.all([inside(ONE, () => monthBoard({}, NOW)), inside(TWO, () => monthBoard({}, NOW))])
    expect([a.rows[0]!.spendCents, b.rows[0]!.spendCents]).toEqual([72_000, 216_000])
  })
  it('the next look: what is sent, what goes too far for one day, and what Nexus may not touch', async () => {
    // The engine asks the clock itself: "now" is this day for it, and every other date stays a real one.
    const Real = Date
    vi.stubGlobal('Date', class extends Real { constructor(...a: unknown[]) { super(...(a.length ? a : [NOW.getTime()]) as [number]) } })
    const look = await inside(ONE, () => nextLook(NOW)).finally(() => vi.unstubAllGlobals()), it_ = look.markets.find((m) => m.place === 'amazon-IT')!
    // 720 of 1,500 spent: the line ends far over, 780 are left for 22 days.
    expect(it_).toMatchObject({ acts: true, paceOn: true, leftCents: 78_000, daysLeft: 22, todayCents: 3_545 })
    const does = Object.fromEntries(it_.lines.map((l) => [l.name, l.does]))
    expect(does).toEqual({ little: 'down', far: 'refused', closed: 'closed', locked: 'closed' })
    expect(it_.lines.find((l) => l.name === 'little')).toMatchObject({ budgetCents: 1_200, nextCents: 1_182, spendCents: 24_000 })
    expect(it_.lines.find((l) => l.name === 'far')!.why).toMatch(/−30%/)
  })
  it('limits by product read nothing where nothing is set', async () => {
    expect(await inside(ONE, () => monthLimits(NOW))).toMatchObject({ month: '2026-03', items: [] })
  })

  it('shared money of Amazon alone: made, looked at, changed, switched, gone; the budgets stay', async () => {
    const [little, far, locked] = ['little', 'far', 'locked'].map((n) => ids[`${ONE}${n}`]!), part = (id: string, sharePct = 50) => ({ id, channel: 'AMAZON', sharePct, leastCents: 300, mostCents: null })
    const body = { name: 'Test pool', currency: 'EUR', dayCents: 21_200, how: 'fixed' as const, mode: 'WATCH' as const, restMinutes: 60, mostPct: 100, campaigns: [part(little!), part(far!)] }
    const made = await inside(ONE, () => savePool(body, 'user:u')); expect(made).toMatchObject({ ok: true, key: expect.stringMatching(/^a:/) }); const key = (made as { key: string }).key
    const board = (await inside(ONE, () => poolBoard(NOW))).pools; expect(board).toHaveLength(1); expect(board[0]).toMatchObject({ key, system: 'amazon', mode: 'WATCH', how: 'fixed', dayCents: 21_200 }); expect(board[0]!.campaigns.map((c) => c.name).sort()).toEqual(['far', 'little'])
    expect((await inside(ONE, () => poolLook(key)))!.parts.map((p) => p.nextCents).sort()).toEqual([10_600, 10_600])
    // The same campaign in a second one: refused whole, nothing is left behind.
    expect(await inside(ONE, () => savePool({ ...body, name: 'Second', campaigns: [part(little!), part(locked!)] }, 'user:u'))).toEqual({ ok: false, error: expect.stringMatching(/another shared money/) })
    expect((await inside(ONE, () => poolBoard(NOW))).pools).toHaveLength(1)
    expect(await inside(ONE, () => savePool({ ...body, key, dayCents: 12_000, campaigns: [part(far!, 70), part(locked!, 30)] }, 'user:u'))).toEqual({ ok: true, key })
    expect((await inside(ONE, () => poolBoard(NOW))).pools[0]!.campaigns.map((c) => [c.name, c.sharePct]).sort()).toEqual([['far', 70], ['locked', 30]])
    expect(await inside(ONE, () => setPoolMode(key, 'HAND'))).toMatchObject({ ok: false }); expect(await inside(ONE, () => setPoolMode(key, 'OFF'))).toEqual({ ok: true, key })
    expect(await inside(ONE, () => poolLook(key))).toEqual({ dead: 'off', parts: [] })
    expect(await inside(TWO, () => removePool(key))).toBeNull()
    expect(await inside(ONE, () => removePool(key))).toEqual({ ok: true })
    const c = await inside(ONE, () => (database.client as any).campaign.findUnique({ where: { id: far }, select: { dailyBudget: true } })); expect(Number(c.dailyBudget)).toBe(200)
  })
  it('shared money over two shops moves only when a person presses', async () => {
    const campaigns = [{ id: ids[`${ONE}little`]!, channel: 'AMAZON', sharePct: 50, leastCents: 100, mostCents: null }, { id: ids[`${ONE}ebay`]!, channel: 'EBAY', sharePct: 50, leastCents: 100, mostCents: null }]
    const body = { name: 'Two shops', currency: 'EUR', dayCents: 2_000, how: 'sell' as const, restMinutes: 60, mostPct: 20, campaigns }
    expect(await inside(ONE, () => savePool({ ...body, mode: 'AUTO' }, 'user:u'))).toMatchObject({ ok: false, error: expect.stringMatching(/does not move money alone/) })
    const made = await inside(ONE, () => savePool({ ...body, mode: 'WATCH' }, 'user:u')) as { ok: true; key: string }; expect(made.key).toMatch(/^x:/)
    const [pool] = (await inside(ONE, () => poolBoard(NOW))).pools; expect(pool!.campaigns.map((c) => [c.channel, c.name, c.budgetCents, c.campaignId])).toEqual(expect.arrayContaining([['AMAZON', 'little', 1200, campaigns[0]!.id], ['EBAY', 'eBay keywords', 800, campaigns[1]!.id]]))
    expect((await inside(ONE, () => poolLook(made.key)))!.dead).toBeNull(); expect(await inside(ONE, () => poolHistory(made.key))).toEqual({ items: [] })
    // Nexus has no copy of the second campaign: nothing is saved, and it says so.
    expect(await inside(ONE, () => savePool({ ...body, mode: 'OFF', campaigns: [campaigns[1]!, { ...campaigns[0]!, id: ids[`${ONE}far`]! }], key: made.key }, 'user:u'))).toMatchObject({ ok: false, error: expect.stringMatching(/not copied yet/) })
    expect((await inside(ONE, () => poolBoard(NOW))).pools[0]!.campaigns).toHaveLength(2)
  })
  it('Brands and Display go on at the limit: how many are on, and what they cost a day in the last seven finished days that were read', async () => {
    expect((await inside(ONE, () => monthBoard({}, NOW))).rows.map((r) => r.goesOn)).toEqual([null, null, null, null])
    await inside(ONE, async () => {
      const c = database.client as any
      const make = (name: string, more: object) => c.campaign.create({ data: { name, marketplace: 'IT', externalCampaignId: `EXT-${name}`, dailyBudget: '10', startDate: at('2026-01-01'), liveBidWritesEnabled: true, ...more } })
      const [brand, views] = [await make('brand', { type: 'SB', adProduct: 'SPONSORED_BRANDS', costType: 'cpc', liveBidWritesEnabled: false }), await make('views', { type: 'SD', adProduct: 'SPONSORED_DISPLAY', costType: 'vcpm' })]; await make('off', { type: 'SB', adProduct: 'SPONSORED_BRANDS', status: 'PAUSED' })
      await make('rests', { type: 'SP', adProduct: 'SPONSORED_PRODUCTS', status: 'PAUSED', liveBidWritesEnabled: false })
      const cost = (id: string, ext: string, day: string, euros: number, run = 'run-1') => c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_BRANDS', date: at(day), entityType: 'CAMPAIGN', entityId: ext, localEntityId: id, impressions: 1, clicks: 1, costMicros: BigInt(euros * 1_000_000), sales7dCents: 0, orders7d: 0, currencyCode: 'EUR', reportedAt: NOW, reportRunId: run } })
      // Six of the seven days were read: 12 + 6 euros. The day before them, today, and the numbers of the live stream do not count.
      await cost(brand.id, 'EXT-brand', '2026-03-05', 12); await cost(views.id, 'EXT-views', '2026-03-09', 6); await cost(brand.id, 'EXT-brand', '2026-03-02', 500); await cost(brand.id, 'EXT-brand', '2026-03-10', 500); await cost(brand.id, 'EXT-brand', '2026-03-08', 500, 'ams-stream')
    })
    // "Pause Brands at the limit" is on: the one that Nexus may change would be paused, and costs nothing more; the other one is closed for Nexus, and goes on.
    const on = await inside(ONE, () => monthBoard({}, NOW)); expect(Object.fromEntries(on.rows.map((r) => [r.id, [r.goesOn, r.brands]]))).toEqual({ 'amazon-IT': [{ campaigns: 1, dayCents: 200, closed: 1 }, { on: true, campaigns: 1, paused: null }], 'amazon-IT#gifts': [null, null], 'amazon-UK': [null, { on: true, campaigns: 0, paused: null }], 'ebay-IT': [null, undefined] })
    expect(await inside(ONE, () => setLimitPause('IT', false, 'user:u'))).toEqual({ market: 'IT', on: false, changed: true }); expect(await inside(ONE, () => setLimitPause('IT', false, 'user:u'))).toMatchObject({ changed: false })
    expect((await inside(TWO, () => limitPauseSwitch()))('IT')).toBe(true) // of this business alone
    const m = await inside(ONE, () => monthBoard({}, NOW)); expect(Object.fromEntries(m.rows.map((r) => [r.id, r.goesOn]))).toEqual({ 'amazon-IT': { campaigns: 2, dayCents: 300 }, 'amazon-IT#gifts': null, 'amazon-UK': null, 'ebay-IT': null })
    // "N campaigns are closed for Nexus: they go on" counts neither one that is paused nor one that is said here already.
    expect(m.rows.find((r) => r.id === 'amazon-IT')!.closed).toBe(1)
    expect((await inside(ONE, () => monthBoard({ month: '2026-02' }, NOW))).rows.every((r) => r.goesOn === null)).toBe(true); expect((await inside(TWO, () => monthBoard({}, NOW))).rows.every((r) => r.goesOn === null)).toBe(true)
  })
})
