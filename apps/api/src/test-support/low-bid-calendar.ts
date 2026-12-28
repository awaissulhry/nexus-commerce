/**
 * A small advertising account that lives through real days: the clock of the test is the clock of the database too
 * (PGlite asks this process for the time), so an hourly plan changes its hours by the calendar — over midnight, over the
 * change of the summer hour, over New Year. The write gate, the engine lock, the dial, the hourly job with its cron wrapper,
 * the queue, the ads worker and the low-bid watch are the real ones; only Amazon is a map (low-bid-world.ts).
 * All names and amounts are made up.
 *
 * vi.mock is hoisted per file: a test file mocks the modules itself with the factories of low-bid-world.ts — all but the gate.
 */
import { expect, vi } from 'vitest'
import { db, inside, world } from './low-bid-world.js'
import { setEngineLockStoreForTests } from '../services/advertising/ads-engine-lock.js'
import { RELEASE_LEASE, RENEW_LEASE } from '../lib/cron/workspace-lease.js'

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR

/** The lease of an engine in memory: it claims, renews, releases and answers how long it is held, as Redis does. */
export function engineLeases() {
  const keys = new Map<string, { token: string; until: number }>()
  const live = (k: string) => { const e = keys.get(k); if (e && e.until <= Date.now()) { keys.delete(k); return undefined } return e }
  return {
    status: 'ready', keys,
    async eval(script: string, _n: number, key: string | number, token?: string | number, ms?: string | number) {
      const k = String(key), e = live(k)
      if (script.includes("'NX'")) { if (e) return 0; keys.set(k, { token: String(token), until: Date.now() + Number(ms) }); return 1 }
      if (script === RENEW_LEASE) { if (e?.token !== String(token)) return 0; e.until = Date.now() + 90_000; return 1 }
      if (script === RELEASE_LEASE) { if (e?.token !== String(token)) return 0; keys.delete(k); return 1 }
      if (script.includes('pttl')) return e ? e.until - Date.now() : -2
      throw new Error('engineLeases: unknown script')
    },
  }
}

/** The server as the live one is set: ads live, both crons armed, this process the scheduler. */
export function liveServer(): ReturnType<typeof engineLeases> {
  vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live')
  vi.stubEnv('NEXUS_PROCESS_ROLE', 'scheduler')
  vi.stubEnv('NEXUS_ENABLE_AMAZON_ADS_CRON', '1')
  vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1')
  const leases = engineLeases()
  setEngineLockStoreForTests(leases as never)
  return leases
}

/** It is this moment now, here and in the database. */
export function clockAt(at: string | number | Date): void {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(at))
}

export interface Row { id: string; entity: 'AD_GROUP' | 'AD_TARGET'; campaignId: string; external: string }
/** Every bid of the account, and what its person wants it to be. */
export const rows: Row[] = []
export const wish = new Map<string, number>()

const WIPE = ['adPress', 'adMutation', 'outboundSyncQueue', 'advertisingActionLog', 'campaignBidHistory', 'bidHold', 'adWriteRefusal', 'adSchedule', 'rankScheduleEvent', 'rankScheduleVersion', 'rankScheduleGroup', 'rankTarget', 'automationRule', 'adTarget', 'adProductAd', 'adGroup', 'campaign', 'amazonAdsConnection', 'adsAutomationState', 'automationEngineSwitch', 'cronRun'] as const

/** An empty account whose markets are open for writes. */
export async function emptyAccount(markets: readonly string[] = ['IT']): Promise<void> {
  rows.length = 0; wish.clear()
  world.amazon.clear(); world.adGroupsAtAmazon.clear(); world.sent = []; world.calls = []; world.jobs = []; world.lanes.clear(); world.sentLanes = []; world.refuses.clear(); world.fail = null; world.slowMs = 0; world.endsAt = null; world.noTransaction = null; world.slowRead = null
  await inside(async () => {
    for (const table of WIPE) await (db() as unknown as Record<string, { deleteMany?: (a: object) => Promise<unknown> }>)[table]?.deleteMany?.({})
    for (const m of markets) await db().amazonAdsConnection.create({ data: { profileId: `P-${m}`, marketplace: m, region: 'EU', mode: 'production', writesEnabledAt: new Date(), isActive: true } as never })
    await db().adsAutomationState.create({ data: { id: 'singleton', autonomy: 'AUTO' } as never })
  })
}

/** One live campaign: an ad group and its keywords, with these bids, in Nexus and at Amazon. */
export async function campaign(id: string, market: string, groupBid: number, bids: readonly number[], over: object = {}): Promise<void> {
  await inside(async () => {
    await db().campaign.create({ data: { id, name: `Test ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: market, status: 'ENABLED', externalCampaignId: `X-${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true, ...over } as never })
    await db().adGroup.create({ data: { id: `${id}-g`, campaignId: id, name: `Test ad group ${id}`, externalAdGroupId: `X-${id}-g`, defaultBidCents: groupBid } as never })
  })
  world.adGroupsAtAmazon.set(`X-${id}-g`, { campaignId: `X-${id}` })
  known({ id: `${id}-g`, entity: 'AD_GROUP', campaignId: id, external: `X-${id}-g` }, groupBid)
  for (const [i, bid] of bids.entries()) await keyword(id, `${id}-k${i + 1}`, bid)
}
function known(row: Row, bid: number): void { rows.push(row); wish.set(row.id, bid); world.amazon.set(row.external, bid) }

/** A keyword that is there from now on, at this bid. */
export async function keyword(campaignId: string, id: string, bidCents: number): Promise<void> {
  await inside(() => db().adTarget.create({ data: { id, adGroupId: `${campaignId}-g`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `kw ${id}`, externalTargetId: `X-${id}`, bidCents } as never }))
  known({ id, entity: 'AD_TARGET', campaignId, external: `X-${id}` }, bidCents)
}

/** What stands at Amazon, by our own ids; only these campaigns. */
export const standsAtAmazon = (...campaignIds: string[]): Record<string, number | undefined> =>
  Object.fromEntries(rows.filter((r) => !campaignIds.length || campaignIds.includes(r.campaignId)).map((r) => [r.id, world.amazon.get(r.external)]))
export const wanted = (...campaignIds: string[]): Record<string, number | undefined> =>
  Object.fromEntries(rows.filter((r) => !campaignIds.length || campaignIds.includes(r.campaignId)).map((r) => [r.id, wish.get(r.id)]))

/** What Nexus holds of every bid: the bid, and what it remembers. */
export async function standsInNexus(): Promise<Record<string, { bid: number; stop: number | null; hour: number | null }>> {
  return inside(async () => {
    const out: Record<string, { bid: number; stop: number | null; hour: number | null }> = {}
    for (const g of await db().adGroup.findMany()) out[g.id] = { bid: g.defaultBidCents, stop: g.suppressedFromBidCents, hour: g.baseBidFromCents }
    for (const t of await db().adTarget.findMany()) out[t.id] = { bid: t.bidCents, stop: t.suppressedFromBidCents, hour: t.baseBidFromCents }
    return out
  })
}

/** Nothing is remembered any more and no stop is left: the account is as if nothing had ever held it. */
export async function nothingLeft(when: string): Promise<void> {
  const nexus = await standsInNexus()
  for (const [id, r] of Object.entries(nexus)) expect({ when, id, stop: r.stop, hour: r.hour }).toEqual({ when, id, stop: null, hour: null })
  const held = await inside(() => db().campaign.findMany({ where: { OR: [{ bidsSuppressedAt: { not: null } }, { bidsGiveBackAt: { not: null } }] }, select: { id: true, bidsSuppressedBy: true, bidsGiveBackBy: true } }))
  expect({ when, held }).toEqual({ when, held: [] })
}
