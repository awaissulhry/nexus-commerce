/**
 * An ads account at its month limit, for the tests of what the budget guard pauses there and brings back (services/advertising/limit-pause.service.ts).
 * Amazon is a map: whether each campaign is on, and each bid. The guard, the watch, the write gate, the queue, the worker and the import are the real ones.
 * Time is the test's: every step moves the clock. All names and amounts are made up.
 *
 *   sp   Sponsored Products (bids 40 and 60)         off  Sponsored Brands that Nexus is not let into
 *   sb   Sponsored Brands                            man  Sponsored Brands that a person paused before
 *   sv   Display that pays for views                 old  Sponsored Brands whose last day is over
 *   sc   Display that pays for clicks (80 and 70)    de   Sponsored Brands of another market, which is not at its limit
 *   su   Display, and nobody read yet how it pays
 */
import { vi } from 'vitest'
import { inside } from './low-bid-world.js'

type Db = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
export const EXT = { sp: '101', sb: '201', sv: '301', sc: '401', su: '501', off: '601', man: '701', old: '801', de: '901' } as const
export type Key = keyof typeof EXT
const KEY = new Map<string, Key>(Object.entries(EXT).map(([k, v]) => [v, k as Key]))
const B = { type: 'SB', adProduct: 'SPONSORED_BRANDS', costType: 'cpc' }, D = { type: 'SD', adProduct: 'SPONSORED_DISPLAY' }
const KIND: Record<Key, object> = {
  sp: { type: 'SP', adProduct: 'SPONSORED_PRODUCTS' }, sb: B, sv: { ...D, costType: 'vcpm' }, sc: { ...D, costType: 'cpc' }, su: { ...D, costType: null },
  off: { ...B, liveBidWritesEnabled: false }, man: { ...B, status: 'PAUSED' }, old: B, de: { ...B, marketplace: 'DE' },
}

/** `answered`: Amazon said yes or no to it. */
export interface Sent { at: Date; key: Key; to: string; took: boolean; answered: boolean }
export const shop = {
  /** Whether Amazon has the campaign on, and what it was before, the oldest first: an old list of Amazon says how it was then. */
  state: new Map<Key, string>(), was: [] as Array<{ at: number; key: Key; to: string; by: 'nexus' | 'person' }>,
  bids: new Map<string, number>(),
  /** Every write of a state that reached Amazon, taken or not. */
  sent: [] as Sent[],
  /** ok · busy: it does not take the write · lost: it takes the write, and the answer never comes · gone: it does not take it, and no answer comes · no: it never takes it · deaf: nobody can read it either. */
  mode: 'ok' as 'ok' | 'busy' | 'lost' | 'gone' | 'no' | 'deaf', lists: 0,
  /** When Nexus could read which campaigns are on. */
  reads: [] as Array<{ at: number; keys: Key[] }>,
  /** The last day of `old`. */
  over: new Date(0),
}
export const set = (key: Key, to: string, by: 'nexus' | 'person') => { shop.state.set(key, to); shop.was.push({ at: Date.now(), key, to, by }) }
const answer = (does: () => void) => {
  if (shop.mode === 'no') return { ok: false, mode: 'live', rawResponse: null, error: 'HTTP 400 INVALID_ARGUMENT' }
  if (shop.mode !== 'busy' && shop.mode !== 'deaf' && shop.mode !== 'gone') does()
  return shop.mode === 'ok' ? { ok: true, mode: 'live', rawResponse: {}, error: null } : { ok: false, mode: 'live', rawResponse: null, error: shop.mode === 'lost' || shop.mode === 'gone' ? 'Amazon Ads did not answer (campaigns.update): timed out' : 'HTTP 429 Too Many Requests' }
}
const list = async (_ctx: unknown, q: { externalCampaignIds?: string[] }) => {
  shop.lists++
  if (shop.mode === 'busy' || shop.mode === 'deaf') throw new Error('HTTP 429 Too Many Requests')
  shop.reads.push({ at: Date.now(), keys: (q.externalCampaignIds ?? []).flatMap((id) => KEY.get(id) ?? []) })
  return (q.externalCampaignIds ?? []).flatMap((id) => { const key = KEY.get(id); return key ? [{ campaignId: id, name: key, state: shop.state.get(key)! }] : [] })
}
export const amazonMock = async (original: () => Promise<object>) => {
  const bid = async (_ctx: unknown, id: string, patch: { bid?: number; defaultBid?: number }) => answer(() => { const eur = patch.bid ?? patch.defaultBid; if (eur != null) shop.bids.set(id, Math.round(eur * 100)) })
  return {
    ...(await original()), adsMode: () => 'live', updateTarget: bid, updateAdGroup: bid, updateCampaign: async () => answer(() => undefined), listSbCampaigns: list, listSdCampaigns: list,
    listCampaignsV3: async () => [], listAdGroupsV3: async () => [], liveCall: async () => ({}),
    sendSbSdUpdate: async (_ctx: unknown, request: unknown) => {
      const said = JSON.stringify(request), id = /"(?:adGroupId|targetId|keywordId)":"?(\d+)/.exec(said)?.[1], eur = /"(?:bid|defaultBid)":"?([\d.]+)/.exec(said)?.[1], state = /"state":"(\w+)"/.exec(said)?.[1]?.toUpperCase(), key = KEY.get(/"campaignId":"?(\d+)/.exec(said)?.[1] ?? '')
      if (id && eur) return answer(() => { shop.bids.set(id, Math.round(Number(eur) * 100)) })
      if (!key || !state) throw new Error(`not expected at Amazon: ${said}`)
      // What is archived stays archived, also at Amazon.
      if (shop.state.get(key) === 'ARCHIVED') { shop.sent.push({ at: new Date(), key, to: state, took: false, answered: true }); return { ok: false, mode: 'live', rawResponse: null, error: 'HTTP 400 INVALID_ARGUMENT archived' } }
      const out = answer(() => { if (shop.state.get(key) !== state) set(key, state, 'nexus') }); shop.sent.push({ at: new Date(), key, to: state, took: out.ok, answered: shop.mode !== 'lost' && shop.mode !== 'gone' })
      return out
    },
  }
}

export const at = (iso: string) => new Date(iso)
export const clock = (when: Date | string) => { vi.setSystemTime(new Date(when)) }
export const pass = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)) }
const day = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T00:00:00Z`)

/** The account as it stands at `now`: every campaign that is not `man` is on. No limit yet. */
export async function openAccount(d: Db, now: string): Promise<void> {
  clock(now)
  Object.assign(shop, { sent: [], was: [], reads: [], mode: 'ok', lists: 0, over: new Date(day(new Date()).getTime() - 3 * DAY) }); shop.state.clear(); shop.bids.clear()
  await inside(async () => {
    for (const t of ['adsLimitPause', 'adPress', 'adMutation', 'outboundSyncQueue', 'advertisingActionLog', 'campaignBidHistory', 'bidHold', 'adSchedule', 'adBudgetPlan', 'amazonAdsDailyPerformance', 'cronRun', 'automationRule', 'automationSwitch', 'adTarget', 'adProductAd', 'adGroup', 'campaign', 'amazonAdsConnection', 'adsStrategy', 'notification']) await d[t]?.deleteMany({})
    await d.adsAutomationState.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', autonomy: 'AUTO' }, update: { autonomy: 'AUTO', halted: false, haltReason: null, goOnAtLimitMarkets: [] } })
    for (const [code, market] of [['IT', 'IT'], ['DE', 'DE']] as const) {
      await d.marketplace.upsert({ where: { channel_code: { channel: 'AMAZON', code } }, create: { channel: 'AMAZON', code, name: 'Amazon', region: 'EU', currency: 'EUR', language: 'en' }, update: {} })
      await d.amazonAdsConnection.create({ data: { profileId: `P-${market}`, marketplace: market, region: 'EU', mode: 'production', writesEnabledAt: new Date(), isActive: true } })
    }
    for (const key of Object.keys(EXT) as Key[]) await d.campaign.create({ data: { id: key, name: `Test ${key}`, marketplace: 'IT', status: 'ENABLED', externalCampaignId: EXT[key], dailyBudget: '20.00', startDate: at('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true, ...(key === 'old' ? { endDate: shop.over } : {}), ...KIND[key] } })
    for (const [key, group, bids] of [['sp', 40, 60], ['sc', 80, 70]] as const) {
      const e = Number(EXT[key]); await d.adGroup.create({ data: { id: `${key}-g`, campaignId: key, name: 'Test group', externalAdGroupId: String(e + 1), defaultBidCents: group } }); shop.bids.set(String(e + 1), group)
      await d.adTarget.create({ data: { id: `${key}-t`, adGroupId: `${key}-g`, kind: key === 'sp' ? 'KEYWORD' : 'PRODUCT', expressionType: key === 'sp' ? 'EXACT' : 'asinSameAs', expressionValue: 'test', externalTargetId: String(e + 2), bidCents: bids } }); shop.bids.set(String(e + 2), bids)
    }
  })
  for (const key of Object.keys(EXT) as Key[]) set(key, key === 'man' ? 'PAUSED' : 'ENABLED', 'person')
}
/** The month's limit of a market, in euros; null: none. */
export const limitOf = (d: Db, month: string, euros: number | null, marketplace = 'IT') => inside(async () => {
  await d.adBudgetPlan.deleteMany({ where: { marketplace, month } }); if (euros != null) await d.adBudgetPlan.create({ data: { marketplace, month, monthlyBudgetCents: euros * 100, stopOverSpend: true, autoPacing: false } })
})
/** What the market cost on a day, as Amazon's report says it. */
export const cost = (d: Db, when: Date | string, euros: number, key: Key = 'sp') => inside(async () => {
  const date = day(new Date(when)), where = { entityId: EXT[key], date }
  await d.amazonAdsDailyPerformance.deleteMany({ where }); await d.amazonAdsDailyPerformance.create({ data: { ...where, profileId: key === 'de' ? 'P-DE' : 'P-IT', marketplace: key === 'de' ? 'DE' : 'IT', entityType: 'CAMPAIGN', adProduct: (KIND[key] as { adProduct: string }).adProduct, localEntityId: key, costMicros: BigInt(Math.round(euros * 1_000_000)), currencyCode: 'EUR', reportedAt: new Date(), reportRunId: 'run-1' } })
})
/** The list of all campaigns as Amazon had them `old` ago, as the import reads it. */
export const listAsOf = (old = 0) => (Object.keys(EXT) as Key[]).filter((k) => k !== 'de').map((key) => {
  const then = shop.was.filter((w) => w.key === key && w.at <= Date.now() - old).at(-1)?.to ?? shop.was.find((w) => w.key === key)!.to
  return { campaignId: EXT[key], name: `Test ${key}`, adProduct: (KIND[key] as { adProduct: string }).adProduct, state: then, ...(key === 'old' ? { endDate: shop.over.toISOString() } : {}) }
})
export const states = (...keys: Key[]) => keys.map((k) => shop.state.get(k))
export const bidsOf = (key: 'sp' | 'sc') => [1, 2].map((n) => shop.bids.get(String(Number(EXT[key]) + n)))
export const askedOf = (key: Key) => shop.sent.filter((s) => s.key === key).map((s) => s.to)
