/**
 * The month limit of eBay stops only its own market, and the market starts again by itself. The real check, the real rules, the real writes
 * and the real routes on PGlite; eBay is not called. Every name and number is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const notices = vi.hoisted(() => [] as Array<{ type: string; severity: string; title: string; body: string }>)
vi.mock('../advertising/ads-automation-notify.service.js', () => ({ notifyAutomation: async (n: (typeof notices)[number]) => { notices.push(n) } }))

/** Something that happens in the middle of a look: after its moment is taken, before the days are added up. */
const middle = vi.hoisted(() => ({ of: null as null | (() => void) }))
vi.mock('./ebay-ads-read.service.js', async (real) => { const all = await real<typeof import('./ebay-ads-read.service.js')>(); return { ...all, ebayMarketCurrencies: async () => { const of = middle.of; middle.of = null; of?.(); return all.ebayMarketCurrencies() } } })

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work), db = () => database.client
const auto = () => import('./ebay-ads-automation.service.js')
let app: FastifyInstance
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/ebay-ads${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Record<string, any> } }

const at = (iso: string) => vi.setSystemTime(new Date(iso)), day = (d: string) => new Date(`${d}T00:00:00Z`)
/** What a day of a market cost, as its newest report says. */
async function spent(marketplace: string, d: string, cents: number) {
  const key = { marketplace, fundingModel: 'COST_PER_CLICK', entityType: 'CAMPAIGN', entityId: `c-${marketplace}`, date: day(d) }
  await db().ebayAdsDailyPerformance.deleteMany({ where: key }); await db().ebayAdsDailyPerformance.create({ data: { ...key, adFeesCents: cents } })
}
const limit = (marketplace: string, monthlyCapCents: number, more: object = {}) => db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace, monthlyCapCents, ...more } as never })
const look = async () => (await auto()).checkSpendCeilings()
/** The markets that stand still by their limit, as the page reads them. */
const held = async () => (await (await auto()).readSpendCeilings()).filter((c) => c.halted).map((c) => c.marketplace).sort()
/** A person changes a budget there: 200, or 409 with the sentence. */
const change = async (marketplace: string) => { const r = await call('POST', `/campaigns/c-${marketplace}/budget`, { dailyBudgetCents: 900 }); return r.status === 200 ? 'free' : String(r.body.error) }
const person = (halted: boolean, haltReason?: string) => call('POST', '/automation/state', { halted, ...(haltReason ? { haltReason } : {}) })
const switchNow = () => db().marketingAutomationState.findFirstOrThrow({ where: { channel: 'EBAY' } })
const lines = async () => (await db().campaignAction.findMany({ where: { entityType: 'AUTOMATION' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((a) => [a.actionType, a.entityId, (a.payloadAfter as { reason?: string }).reason, a.createdAt.toISOString()])
const ITALY = 'eBay Italy stopped itself: it reached its month limit. Raise the limit in the eBay rules. If you do not, it starts again by itself on the 1st'

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('../../routes/ebay-ads.routes.js')
  app = Fastify(); app.addHook('preHandler', (request, _reply, done) => { (request as { __rbacResolved?: unknown }).__rbacResolved = { isOwner: true, permissions: new Set() }; withWorkspace(business, done) })
  await app.register(routes as never, { prefix: '/api' }); await app.ready()
  await inside(async () => {
    const account = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'S' } as never })
    for (const m of ['EBAY_IT', 'EBAY_DE', 'EBAY_GB']) {
      await db().ebayCampaign.create({ data: { id: `c-${m}`, channelConnectionId: account.id, externalCampaignId: `sandbox-${m}`, name: `Priority ${m}`, marketplace: m, status: 'RUNNING', startDate: day('2030-01-01'), fundingStrategy: 'COST_PER_CLICK', fundingModel: 'COST_PER_CLICK', dailyBudget: 5, budgetCurrency: m === 'EBAY_GB' ? 'GBP' : 'EUR' } as never })
      const g = await db().ebayAdGroup.create({ data: { campaignId: `c-${m}`, externalAdGroupId: `g-${m}`, name: 'G', status: 'ACTIVE' } as never })
      await db().ebayKeyword.create({ data: { id: `k-${m}`, campaignId: `c-${m}`, adGroupId: g.id, externalKeywordId: `sandbox-k-${m}`, text: 'lamp', matchType: 'EXACT', bidCents: 100, status: 'ACTIVE' } as never })
    }
  })
}, 180_000)
afterAll(async () => { vi.useRealTimers(); await app?.close(); await database?.close() }, 60_000)
beforeEach(() => inside(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); at('2031-12-28T10:00:00Z'); notices.length = 0
  for (const model of ['campaignAction', 'marketingSpendCeiling', 'marketingAutomationState', 'ebayAdsDailyPerformance', 'ebayAdsProposal', 'ebayAdsRuleExecution', 'ebayAdsRule'] as const) await (db()[model] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({})
  await db().ebayKeyword.updateMany({ data: { bidCents: 100, status: 'ACTIVE' } }); await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } as never })
}))

describe('only the market that is over stops', { timeout: 60_000 }, () => {
  it('🔴 Italy is over, Germany is not: a person changes Germany, and Italy says why not', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await limit('EBAY_DE', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await spent('EBAY_DE', '2031-12-27', 3_000); await look()
    expect([await held(), (await switchNow()).halted]).toEqual([['EBAY_IT'], false]); expect([await change('EBAY_DE'), await change('EBAY_GB'), await change('EBAY_IT')]).toEqual(['free', 'free', ITALY])
    expect((await call('GET', '/automation/state')).body).toMatchObject({ state: { halted: false }, ceilings: expect.arrayContaining([expect.objectContaining({ marketplace: 'EBAY_IT', halted: true, since: '2031-12-28T10:00:00.000Z' }), expect.objectContaining({ marketplace: 'EBAY_DE', halted: false, since: null })]) })
  }))
  it('two markets are over: both stop, the third goes on; the one that is raised starts alone', () => inside(async () => {
    for (const m of ['EBAY_IT', 'EBAY_DE', 'EBAY_GB']) { await limit(m, 4_000); await spent(m, '2031-12-27', m === 'EBAY_GB' ? 100 : 5_000) }
    await look(); expect(await held()).toEqual(['EBAY_DE', 'EBAY_IT'])
    await call('POST', '/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: 5_100 }); expect(await held()).toEqual(['EBAY_DE']); expect(await change('EBAY_IT')).toBe('free')
  }))
  it.each([['of all markets', null], ['of Italy only', 'EBAY_IT']] as const)('🔴 a rule on Auto %s changes nothing in Italy, and goes on in the others', (_name, marketplace) => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000)
    for (const m of ['EBAY_IT', 'EBAY_DE']) await db().ebayAdsDailyPerformance.create({ data: { marketplace: m, fundingModel: 'COST_PER_CLICK', entityType: 'KEYWORD', entityId: `sandbox-k-${m}`, date: day('2031-12-20'), clicks: 50, impressions: 900, adFeesCents: 700 } })
    await db().ebayAdsRule.create({ data: { name: 'Lower it', marketplace, enabled: true, mode: 'AUTOPILOT', trigger: { scope: 'CPC_KEYWORD', all: [{ metric: 'clicks', windowDays: 30, op: 'gte', threshold: 20 }] }, action: { type: 'bid_down_keyword', bidDeltaPct: -20 }, cooldownHours: 1 } as never })
    const said = await (await auto()).evaluateEbayAdsRules(); expect(said.skippedGlobal).toBe(false)
    const bids = Object.fromEntries((await db().ebayKeyword.findMany()).map((k) => [k.id, k.bidCents])); expect(bids).toEqual({ 'k-EBAY_IT': 100, 'k-EBAY_DE': marketplace ? 100 : 80, 'k-EBAY_GB': 100 })
    expect((await db().ebayAdsProposal.findMany()).map((p) => (p.entityRef as { marketplace: string }).marketplace)).toEqual(marketplace ? [] : ['EBAY_DE'])
  }))
  it('the notice names the market, what goes on, and how it starts again', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await (await auto()).runAnomalyGuard()
    expect(notices.filter((n) => n.type === 'ebay-ads-ceiling')).toEqual([{ type: 'ebay-ads-ceiling', severity: 'danger', title: 'eBay Italy stopped: it reached its month limit', body: '€50.00 of €40.00. The ads go on, and a market under its limit goes on too. It starts again by itself on 1 January, or when you raise the limit', href: '/marketing/ads/ebay/automation' }])
    // It is red once. The hours after it stays yellow, which one person gets only once while it is not read.
    notices.length = 0; at('2031-12-28T11:30:00Z'); await (await auto()).runAnomalyGuard(); expect(notices.map((n) => [n.type, n.severity])).toEqual([['ebay-ads-ceiling', 'warn']])
  }))
})

describe('it starts again by itself', { timeout: 60_000 }, () => {
  const over = async () => { await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await look(); expect(await change('EBAY_IT')).toBe(ITALY) }
  it('🔴 at midnight of the 1st, by the clock of the sum, also when no job has looked yet', () => inside(async () => {
    await over(); at('2031-12-31T23:59:59Z'); await look(); expect(await change('EBAY_IT')).toBe(ITALY)
    at('2032-01-01T00:00:00Z'); expect([await held(), await change('EBAY_IT')]).toEqual([[], 'free'])
    at('2032-01-01T00:50:00Z'); await look(); expect(await lines()).toEqual([['limit_stop', 'EBAY_IT', 'used_up', '2031-12-28T10:00:00.000Z'], ['limit_start', 'EBAY_IT', 'new_month', '2032-01-01T00:00:00.000Z']])
  }))
  it('🔴 a look that began in December does not stop January', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); at('2031-12-31T23:59:59.900Z')
    middle.of = () => at('2032-01-01T00:00:01Z'); await look(); expect(new Date().toISOString()).toBe('2032-01-01T00:00:01.000Z'); expect([await held(), await change('EBAY_IT')]).toEqual([[], 'free'])
  }))
  it('🔴 the last days of December come in January: January begins at 0, and December may rise', () => inside(async () => {
    await over(); at('2032-01-02T03:00:00Z'); await spent('EBAY_IT', '2031-12-30', 9_000); await spent('EBAY_IT', '2031-12-31', 9_000); await look()
    expect([(await (await auto()).readSpendCeilings())[0], await change('EBAY_IT')]).toEqual([expect.objectContaining({ mtdCents: 0, halted: false }), 'free'])
    await spent('EBAY_IT', '2032-01-01', 4_100); await look(); expect(await held()).toEqual(['EBAY_IT'])
  }))
  it.each([['raised over the sum', 5_100, 'raised', []], ['raised, but still under the sum', 4_900, undefined, ['EBAY_IT']], ['taken away', 0, 'removed', []]] as const)('🔴 the limit is %s', (_name, monthlyCapCents, reason, still) => inside(async () => {
    await over(); at('2031-12-28T12:00:00Z'); await call('POST', '/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents })
    expect(await held()).toEqual(still); expect((await lines()).at(-1)).toEqual(reason ? ['limit_start', 'EBAY_IT', reason, '2031-12-28T12:00:00.000Z'] : ['limit_stop', 'EBAY_IT', 'used_up', '2031-12-28T10:00:00.000Z'])
  }))
  it('🔴 a corrected report starts it when the sum is clearly under the limit, and a few cents do not make it jump', () => inside(async () => {
    await over(); const seen: string[] = []
    for (const cents of [3_990, 4_010, 3_900, 4_050, 3_810]) { at(new Date(Date.now() + 86_400_000 / 4).toISOString()); await spent('EBAY_IT', '2031-12-27', cents); await look(); seen.push((await held()).join()) }
    expect(seen).toEqual(['EBAY_IT', 'EBAY_IT', 'EBAY_IT', 'EBAY_IT', 'EBAY_IT']); expect(await lines()).toHaveLength(1)
    await spent('EBAY_IT', '2031-12-27', 3_790); await look(); expect(await held()).toEqual([]); // 30 hours after the stop: the next night was read
    expect((await lines()).at(-1)!.slice(0, 3)).toEqual(['limit_start', 'EBAY_IT', 'corrected'])
  }))
  it('🔴 the first report on listings is half empty: the market does not start for one night, also when that report has come', () => inside(async () => {
    // The keywords say €18 for yesterday, so the month is over; 3 minutes later the listings say €3; the next night they are whole.
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-20', 2_500); at('2031-12-28T02:45:00Z'); await spent('EBAY_IT', '2031-12-27', 1_800); await look(); expect(await held()).toEqual(['EBAY_IT'])
    at('2031-12-28T02:48:00Z'); await spent('EBAY_IT', '2031-12-27', 300); await look(); at('2031-12-28T05:45:00Z'); await look(); at('2031-12-29T02:50:00Z'); await look(); expect(await held()).toEqual(['EBAY_IT'])
    at('2031-12-29T02:55:00Z'); await spent('EBAY_IT', '2031-12-27', 1_800); await look(); at('2031-12-30T12:00:00Z'); await look(); expect([await held(), (await lines()).length]).toEqual([['EBAY_IT'], 1])
  }))
  it('🔴 stopped in the last hours of December: the 1st does not wait for a report', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-30', 5_000); at('2031-12-31T23:30:00Z'); await look(); expect(await held()).toEqual(['EBAY_IT']); at('2032-01-01T00:00:00Z'); expect(await change('EBAY_IT')).toBe('free'); await look(); expect(await held()).toEqual([])
  }))
  it('under the limit all the time: nothing is stopped at 96%', () => inside(async () => { await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 3_840); await look(); expect([await held(), await lines()]).toEqual([[], []]) }))
})

describe('a stop by a person is never lifted by this', { timeout: 60_000 }, () => {
  it('🔴 “Stop all” stands over the 1st, and over a raised limit', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await look(); await person(true, 'Stopped with Stop all'); await look()
    expect(await switchNow()).toMatchObject({ halted: true, haltReason: 'Stopped with Stop all' }); at('2032-01-01T00:50:00Z'); await look()
    const sentence = 'eBay ads automation was stopped with “Stop all”. Start it again in the Control room first'; expect([await change('EBAY_IT'), await change('EBAY_DE')]).toEqual([sentence, sentence])
    await person(false); expect([await change('EBAY_IT'), await change('EBAY_DE')]).toEqual(['free', 'free'])
  }))
  it('🔴 “Start” lifts the person’s stop, and the market that is over still waits', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await look(); await person(true, 'Fair in town')
    expect((await person(false)).body).toMatchObject({ halted: false }); expect([await change('EBAY_IT'), await change('EBAY_DE')]).toEqual([ITALY, 'free'])
  }))
  it('🔴 a person asks Claude to stop eBay while the limit has it stopped: their stop is written and stays', () => inside(async () => {
    const { applyStop, planStop } = await import('../automation/automation-stop.service.js')
    // As the version before left it, before the first look.
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await db().marketingAutomationState.updateMany({ data: { halted: true, haltedBy: 'auto:spend-ceiling', haltReason: 'spend ceiling breached for EBAY_IT' } })
    expect(await applyStop('stop', 'ebay-ads', undefined, undefined, 'Fair in town', 'u1')).toMatchObject({ ok: true, plan: { changes: { halted: { from: 'stopped by its month limit', to: true } } } })
    await look(); at('2032-01-01T00:50:00Z'); await look(); expect(await switchNow()).toMatchObject({ halted: true, haltReason: 'Fair in town', haltedBy: 'u1' })
    expect(await planStop('stop', 'ebay-ads')).toEqual({ ok: false, error: expect.stringContaining('is already stopped (Fair in town)') }) // a person's stop is told as before
    // And with only the market held, eBay itself runs: a stop is a stop.
    await person(false); at('2031-12-28T12:00:00Z'); await look(); expect(await held()).toEqual(['EBAY_IT']); expect(await applyStop('stop', 'ebay-ads', undefined, undefined, 'Again', 'u1')).toMatchObject({ ok: true }); expect((await switchNow()).halted).toBe(true)
  }))
  it('🔴 a person asks Claude to start eBay while only a market is held: the answer says what holds it, and nothing is written', () => inside(async () => {
    const { applyStop } = await import('../automation/automation-stop.service.js'), before = await switchNow()
    expect(await applyStop('resume', 'ebay-ads', undefined, undefined, undefined, 'u1')).toEqual({ ok: false, error: expect.stringMatching(/is not stopped: nothing to resume\.$/) })
    await limit('EBAY_IT', 4_000); await limit('EBAY_DE', 9_000); await spent('EBAY_IT', '2031-12-27', 5_000); await look()
    expect(await applyStop('resume', 'ebay-ads', undefined, undefined, undefined, 'u1')).toEqual({ ok: false, error: expect.stringMatching(/nothing to resume\. The month limit holds EBAY_IT: raise that limit, or wait for the 1st of the month\.$/) })
    expect([await held(), await switchNow()]).toEqual([['EBAY_IT'], before])
  }))
  it('the market’s own switch stays, whatever the limit does', () => inside(async () => {
    await limit('EBAY_IT', 4_000, { killSwitch: true }); await spent('EBAY_IT', '2031-12-27', 5_000); await look(); at('2032-01-01T00:50:00Z'); await look()
    expect(await change('EBAY_IT')).toBe('All ads of eBay Italy are stopped by the switch of this market')
  }))
})

describe('the first look after the release', { timeout: 60_000 }, () => {
  const before = (more: object = {}) => db().marketingAutomationState.updateMany({ data: { halted: true, haltedBy: 'auto:spend-ceiling', haltReason: 'spend ceiling breached for EBAY_IT', ...more } })
  it('🔴 all of eBay was stopped by the limit of Italy: now only Italy is', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await limit('EBAY_DE', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await before(); expect(await change('EBAY_DE')).not.toBe('free')
    await look(); expect(await switchNow()).toMatchObject({ halted: false, haltReason: null, haltedBy: null, globalMode: 'AUTO' }); expect([await held(), await change('EBAY_IT'), await change('EBAY_DE')]).toEqual([['EBAY_IT'], ITALY, 'free'])
    expect((await lines()).map((l) => l.slice(0, 3))).toEqual([['limit_stop', 'EBAY_IT', 'used_up'], ['resume_automation', 'ebay-ads', 'limit_by_market']])
  }))
  it('it was stopped in an earlier month and nobody pressed Start: all start', () => inside(async () => { await limit('EBAY_IT', 4_000); await before(); await look(); expect([(await switchNow()).halted, await held()]).toEqual([false, []]) }))
  it('🔴 the limit had written over the stop of a person: that stop comes back, with its reason', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await db().campaignAction.create({ data: { userId: 'u1', channel: 'EBAY', actionType: 'halt_automation', entityType: 'AUTOMATION', entityId: 'ebay-ads', payloadBefore: { halted: false }, payloadAfter: { halted: true, reason: 'Fair in town' }, channelResponseStatus: 'SUCCESS' } as never })
    await before(); await look(); expect(await switchNow()).toMatchObject({ halted: true, haltReason: 'Fair in town', haltedBy: 'u1' }); expect(await held()).toEqual(['EBAY_IT'])
  }))
  it('a person stopped and started it before the limit did: it was the limit alone', () => inside(async () => {
    await person(true, 'Fair in town'); at('2031-12-28T11:00:00Z'); await person(false); await before(); await look(); expect((await switchNow()).halted).toBe(false)
  }))
})

describe('what the pages and Claude read', { timeout: 60_000 }, () => {
  it('🔴 the Control room, the top bar, the month board, “who sets it”, the catalog of helpers and the Change log say the same', () => inside(async () => {
    await limit('EBAY_IT', 4_000); await limit('EBAY_GB', 4_000); await spent('EBAY_IT', '2031-12-27', 5_000); await spent('EBAY_GB', '2031-12-27', 5_000)
    const rule = (name: string, marketplace: string | null) => db().ebayAdsRule.create({ data: { name, marketplace, enabled: true, mode: 'AUTOPILOT', trigger: { scope: 'CPC_KEYWORD', all: [{ metric: 'clicks', windowDays: 30, op: 'gte', threshold: 20 }] }, action: { type: 'bid_down_keyword', bidDeltaPct: -20 }, cooldownHours: 1 } as never })
    await rule('Of Italy', 'EBAY_IT'); await rule('Of all', null); await look()
    const [{ roomNow }, { adsTopBar }, { monthBoard }, { setByOfCampaigns }, { E1 }, { listControlChanges }, { ebayChanges }, { planStop }] = await Promise.all([import('../advertising/room/helpers.js'), import('../advertising/top-bar/top-bar.service.js'), import('../advertising/money-pages/month.js'), import('../advertising/manager/setters.js'), import('./ebay-automation-adapters.js'), import('../advertising/ads-control-changes.service.js'), import('../advertising/one/history.js'), import('../automation/automation-stop.service.js')])
    const since = '2031-12-28T10:00:00.000Z', room = await roomNow()
    expect(room.ebay).toMatchObject({ stopped: false, step: 'AUTO', markets: expect.arrayContaining([{ market: 'IT', since }, { market: 'UK', since }]) })
    expect((await adsTopBar({ money: true })).channels.ebay).toMatchObject({ nexus: 'auto', why: null, marketsStopped: ['IT', 'UK'], changesToday: 0 })
    expect((await monthBoard({})).rows.filter((r) => r.channel === 'EBAY').map((r) => [r.market, r.heldSince ?? null]).sort()).toEqual([['DE', null], ['IT', since], ['UK', since]])
    const by = await setByOfCampaigns({ amazon: [], ebay: ['c-EBAY_IT', 'c-EBAY_DE'] }); expect([by.get('c-EBAY_IT')?.kind, by.get('c-EBAY_DE')?.kind]).toEqual(['nobody', 'rule'])
    const helper = await E1.state(); expect(helper.level).toBe('AUTO'); expect(helper.reason).toContain('Stopped by its month limit: EBAY_GB, EBAY_IT'); expect(helper.caps).toMatchObject({ spendCeilings: expect.arrayContaining([expect.objectContaining({ marketplace: 'EBAY_IT', stoppedByLimitSince: since })]) })
    expect(await planStop('resume', 'ebay-ads')).toEqual({ ok: false, error: expect.stringContaining('The month limit holds EBAY_GB, EBAY_IT: raise that limit, or wait for the 1st of the month.') })
    at('2032-01-01T00:50:00Z'); await look()
    expect((await listControlChanges({ days: 30 })).rows.filter((r) => r.what.startsWith('eBay Italy')).map((r) => [r.at, r.by, r.kind, r.what, r.from, r.to])).toEqual([['2032-01-01T00:00:00.000Z', 'Nexus', 'start', 'eBay Italy: new month', 'Stopped', 'Running'], [since, 'Nexus', 'stop', 'eBay Italy: limit reached', 'Running', 'Stopped']])
    expect((await ebayChanges({ from: day('2031-12-01'), to: day('2032-01-31'), limit: 50 }, null, false)).changes.filter((c) => c.about?.startsWith('eBay Italy')).map((c) => [c.what, c.about, c.before, c.after])).toEqual([['stop_start', 'eBay Italy: new month', 'Stopped', 'Runs'], ['stop_start', 'eBay Italy: limit reached', 'Runs', 'Stopped']])
    expect([(await roomNow()).ebay?.markets, (await adsTopBar({ money: true })).channels.ebay?.marketsStopped]).toEqual([undefined, undefined])
  }))
})

describe('random months over the 1st', { timeout: 300_000 }, () => {
  const MARKETS = ['EBAY_IT', 'EBAY_DE', 'EBAY_GB']
  /** The rules on paper, without a database: what must stand after each step. */
  it('🔴 each market stands still exactly when its own limit says so, or a person', () => inside(async () => {
    let seed = 20311228; const random = () => { seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) | 0; let t = seed ^ (seed >>> 14); t = Math.imul(t ^ (t >>> 7), 61 | t) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }, below = (n: number) => Math.floor(random() * n), seen = { stops: 0, starts: 0, overThe1st: 0, late: 0, both: 0, person: 0 }
    for (let story = 0; story < 24; story++) {
      await db().campaignAction.deleteMany({}); await db().marketingSpendCeiling.deleteMany({}); await db().ebayAdsDailyPerformance.deleteMany({}); await db().marketingAutomationState.updateMany({ data: { halted: false, haltReason: null, haltedBy: null } })
      const caps = new Map<string, number>(), costs = new Map<string, number>(), holds = new Map<string, number>(); let stoppedByPerson = false, now = Date.parse('2031-12-24T03:00:00Z') + below(5) * 86_400_000
      for (const m of MARKETS) if (random() < 0.95) { caps.set(m, 1_000 + below(2_200)); at(new Date(now).toISOString()); await limit(m, caps.get(m)!) }
      const month = () => new Date(now).toISOString().slice(0, 7), sumOf = (m: string) => [...costs].filter(([k]) => k.startsWith(`${m}|${month()}`)).reduce((n, [, c]) => n + c, 0)
      const judge = (raised?: string) => { for (const m of MARKETS) { const cap = caps.get(m) ?? 0, sum = sumOf(m), since = holds.get(m), was = since !== undefined && new Date(since).toISOString().slice(0, 7) === month(), is = cap > 0 && (sum >= cap || (was && raised !== m && (sum >= cap * 0.95 || now - since! < 30 * 3_600_000))); if (is && !was) seen.stops++; if (!is && was) seen.starts++; if (is && !was) holds.set(m, now); else if (!is) holds.delete(m) } }
      const stands = (m: string) => { const since = holds.get(m); return since !== undefined && new Date(since).toISOString().slice(0, 7) === month() }
      for (let step = 0; step < 26; step++) {
        const before = month(); now += below(20) * 3_600_000; at(new Date(now).toISOString()); if (month() !== before && holds.size) seen.overThe1st++
        const what = random(), m = MARKETS[below(3)]!
        if (what < 0.6) { // a report: yesterday, or a late or corrected day, also of the month before
          const back = 1 + below(5), d = new Date(now - back * 86_400_000).toISOString().slice(0, 10), key = `${m}|${d}`, known = costs.get(key), cents = known !== undefined && random() < 0.8 ? (random() < 0.4 ? Math.round(known * random()) : Math.max(0, known + below(400) - 250)) : below(1_800); if (d.slice(0, 7) !== month()) seen.late++
          costs.set(key, cents); await spent(m, d, cents); await look(); judge()
        } else if (what < 0.75) { const old = caps.get(m) ?? 0, cap = holds.has(m) && random() < 0.6 ? sumOf(m) + 1 + below(800) : random() < 0.15 ? 0 : Math.max(500, old + below(3_000) - 1_000); caps.set(m, cap); await call('POST', '/automation/ceilings', { marketplace: m, monthlyCapCents: cap }); judge(cap > old || cap === 0 ? m : undefined)
        } else if (what < 0.85) { stoppedByPerson = !stoppedByPerson; seen.person++; await person(stoppedByPerson, stoppedByPerson ? 'Fair in town' : undefined); if (!stoppedByPerson) judge()
        } else { await look(); judge() }
        const want = MARKETS.filter(stands); if (want.length > 1) seen.both++
        expect([story, step, await held(), (await switchNow()).halted]).toEqual([story, step, [...want].sort(), stoppedByPerson])
        const one = MARKETS[below(3)]!; expect([story, step, one, (await change(one)) === 'free']).toEqual([story, step, one, !stoppedByPerson && !want.includes(one)])
      }
    }
    for (const [what, n] of Object.entries(seen)) expect(n, `${what}: ${JSON.stringify(seen)}`).toBeGreaterThan(what === 'both' ? 2 : 5) // the stories really held each of these
  }))
})
