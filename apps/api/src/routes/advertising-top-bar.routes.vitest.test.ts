/**
 * One read for the bar on top of the advertising pages (services/advertising/top-bar/): is Nexus on for each channel and why not,
 * changes of today, alerts, questions, what did not arrive, test mode. The real route on PGlite with the production schema.
 * Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const asked = { broken: null as string | null }
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => { if (p === asked.broken) throw new Error('no answer'); return Reflect.get(database.client, p) } }) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
let app: FastifyInstance, sees: string[] = []
const read = async () => { const r = await app.inject({ method: 'GET', url: '/api/advertising/top-bar' }); expect(r.statusCode).toBe(200); expect(r.headers['cache-control']).toBe('no-store'); return r.json() as AdsTopBar }
const log = (status: string, at: Date) => db().advertisingActionLog.create({ data: { userId: 'user:u-1', actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 't', payloadBefore: {}, payloadAfter: {}, amazonResponseStatus: status, createdAt: at } as never })
const queued = (more: object) => db().outboundSyncQueue.create({ data: { targetChannel: 'AMAZON', syncType: 'AD_BID_UPDATE', syncStatus: 'PENDING', payload: {}, ...more } as never })
const { romeMidnight } = await import('../services/advertising/top-bar/top-bar.service.js')

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./advertising-top-bar.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { request.__rbacResolved = { isOwner: false, permissions: new Set(sees) } as never; void inside(async () => done()) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(() => inside(async () => {
  for (const t of [db().adsAutomationState, db().marketingAutomationState, db().advertisingActionLog, db().outboundSyncQueue, db().campaignAction, db().adsRuleSuggestion, db().ebayAdsProposal, db().autopilotPlan] as Array<{ deleteMany: (a: object) => Promise<unknown> }>) await t.deleteMany({})
  asked.broken = null; sees = ['ads.view', 'financials.adspend.view']
}))
afterEach(() => vi.unstubAllEnvs())

describe('GET /advertising/top-bar', () => {
  it('asks for ads.view', () => { expect(permissionForRoute('GET', '/api/advertising/top-bar')).toBe('ads.view') })

  it('both channels: how Nexus works there, what changed today, what is on its way and what never arrived', async () => {
    vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live')
    const today = new Date(), old = new Date(Date.now() - 2 * 86_400_000)
    await inside(async () => {
      await db().adsAutomationState.create({ data: { id: 'singleton', autonomy: 'AUTO', halted: false } as never })
      await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'SUGGEST' } as never })
      await log('SUCCESS', today); await log('PENDING', today); await log('SKIPPED', today); await log('SUCCESS', old)
      await queued({}); await queued({ syncStatus: 'IN_PROGRESS' }); await queued({ isDead: true, syncStatus: 'FAILED' }); await queued({ createdAt: old }); await queued({ syncType: 'PRICE_UPDATE' })
      for (const channelResponseStatus of ['SUCCESS', 'SUCCESS', 'FAILED']) await db().campaignAction.create({ data: { channel: 'EBAY', actionType: 'set_campaign_budget', entityType: 'CAMPAIGN', entityId: 'e', payloadBefore: {}, payloadAfter: {}, channelResponseStatus } as never })
      for (const [id, type] of [['s1', 'bid_apply'], ['s2', 'bid_apply'], ['s3', 'budget_apply']] as const) await db().adsRuleSuggestion.create({ data: { id, ruleId: 'r', entityType: 'AD_TARGET', entityId: id, proposedAction: { type }, proposedKey: `${type}:x` } as never })
    })
    expect(await read()).toMatchObject({
      channels: {
        amazon: { channel: 'amazon', nexus: 'auto', why: null, testMode: false, changesToday: 2, onTheirWay: 2, notArrived: 2 },
        ebay: { channel: 'ebay', nexus: 'asks', why: null, testMode: true, changesToday: 2, onTheirWay: 0, notArrived: 1 },
      }, alertsOpen: 0, questions: { pending: 3, kinds: { bids: 2, budget: 1 }, ideas: null }, unread: [],
    })
  })

  it('questions: the rules of both shops and the goals, as the page Suggestions counts them; answered ones and copies are not in it', async () => {
    await inside(async () => {
      await db().adsRuleSuggestion.create({ data: { id: 's1', ruleId: 'r', entityType: 'AD_TARGET', entityId: 't', proposedAction: { type: 'bid_apply' }, proposedKey: 'bid_apply:x' } as never })
      for (const [i, status] of ['PENDING', 'PENDING', 'REJECTED'].entries()) await db().ebayAdsProposal.create({ data: { kind: 'adjust_ad_rate', status, entityRef: {}, proposedAction: {}, reasoning: {}, proposedKey: `k${i}` } as never })
      await db().autopilotPlan.create({ data: { id: 'g', name: 'Lamps', marketplace: 'IT', decisions: { create: [{ cycle: 'slow', module: 'bid', action: 'BID_RAISE', reason: 'x', status: 'PROPOSED', source: 'autopilot' }, { cycle: 'slow', module: 'bid', action: 'BID_RAISE', reason: 'x', status: 'PROPOSED', source: 'rule-setting' }] } } as never })
    })
    // There is no idea here: none is counted (0), or they are still being counted (null). Both leave the four as they are.
    const { ideas, ...waits } = (await read()).questions; expect(waits).toEqual({ pending: 4, kinds: { bids: 1 } }); expect([0, null]).toContain(ideas)
  })

  it('🔴 the number of questions does not fall while the ideas are counted again: the last number stands until the new one is there', async () => {
    const { questionsWaiting } = await import('../services/advertising/today/asks.js'), real = Date.now.bind(Date), later = vi.spyOn(Date, 'now')
    const look = (hours: number, count: () => Promise<number>) => { later.mockImplementation(() => real() + hours * 3_600_000); return inside(() => questionsWaiting(count)) }
    try {
      await look(2, async () => 23); await vi.waitFor(async () => expect((await look(2, async () => 99)).ideas).toBe(23))
      let done = (_: number) => {}
      const slow = new Promise<number>((r) => { done = r })
      expect(await look(4, () => slow)).toMatchObject({ pending: 23, ideas: 23 }); expect(await look(4, async () => 1)).toMatchObject({ pending: 23, ideas: 23 })
      done(20); await vi.waitFor(async () => expect(await look(4, async () => 99)).toMatchObject({ pending: 20, ideas: 20 }))
      // A count that fails takes nothing away either.
      expect(await look(6, async () => { throw new Error('no answer') })).toMatchObject({ pending: 20, ideas: 20 })
    } finally { later.mockRestore() }
  })

  it('stopped: by whom, since when; the words, which can name money, only for who may see the ad spend', async () => {
    const at = new Date('2026-12-20T09:00:00Z')
    await inside(async () => {
      await db().adsAutomationState.create({ data: { id: 'singleton', autonomy: 'AUTO', halted: true, haltedAt: at, haltedBy: 'user:u-1', haltReason: 'Christmas' } as never })
      await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO', halted: true, haltedBy: 'auto:spend-ceiling', haltReason: 'limit €40.00' } as never })
    })
    expect((await read()).channels).toMatchObject({ amazon: { nexus: 'stopped', testMode: true, why: { cause: 'person', since: at.toISOString(), words: 'Christmas' } }, ebay: { nexus: 'stopped', why: { cause: 'month_limit', words: 'limit €40.00' } } })
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); sees = ['ads.view']
    const hidden = await read(); expect(hidden.channels.ebay?.why).toMatchObject({ cause: 'month_limit', words: null }); expect(JSON.stringify(hidden)).not.toMatch(/€|Christmas/)
    vi.stubEnv('NEXUS_ADS_AUTOMATION_KILL', '1'); expect((await read()).channels.amazon?.why).toEqual({ cause: 'server', since: null, words: null })
  })

  it('nothing is set up yet: Amazon asks first, eBay is off; and the read makes no row', async () => {
    expect((await read()).channels).toMatchObject({ amazon: { nexus: 'asks' }, ebay: { nexus: 'off' } })
    expect(await inside(async () => [await db().adsAutomationState.count(), await db().marketingAutomationState.count()])).toEqual([0, 0])
  })

  it('a part that cannot be read is said to be unread, and the rest still comes', async () => {
    asked.broken = 'campaignAction'
    expect(await read()).toMatchObject({ channels: { amazon: { nexus: 'asks' }, ebay: null }, unread: ['ebay'] })
  })

  it('today begins at midnight in Rome, also on the days the clock changes', () => {
    for (const [now, midnight] of [['2026-12-25T10:00:00Z', '2026-12-24T23:00:00.000Z'], ['2026-07-01T21:59:59Z', '2026-06-30T22:00:00.000Z'], ['2026-07-01T22:00:01Z', '2026-07-01T22:00:00.000Z'], ['2026-03-29T10:00:00Z', '2026-03-28T23:00:00.000Z'], ['2026-10-25T10:00:00Z', '2026-10-24T22:00:00.000Z']]) expect(romeMidnight(new Date(now!)).toISOString(), now).toBe(midnight)
  })
})
