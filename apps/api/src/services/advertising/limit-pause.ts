/**
 * At its month limit a market is stopped by very low bids (ads-budget-enforce.service.ts). What they cannot stop is paused, and nothing else is: a real pause
 * costs an ad its start (about an hour until it is seen again), so for every other stop, and for every other kind of ad, the rule stays "very low bids, never
 * a pause". What stops what at the limit:
 *
 *   Sponsored Products             2 cents
 *   Display that pays for clicks   2 cents, sent to Display's own endpoint
 *   Display that pays for views    a pause: its lowest bid still buys views
 *   Sponsored Brands               a pause: its lowest bid is 10 to 15 cents
 *   anything else, or a Display campaign whose way to pay nobody read yet   nothing: it goes on, and the page says so
 *
 * This file is the rule and its lock, and imports no engine: what stops what, who may write such a pause, and when the write gate lets it out. The looks are
 * in limit-pause.service.ts.
 */
import { SPONSORED_BRANDS, SPONSORED_DISPLAY, SPONSORED_PRODUCTS, adProductOf, type AdWrite } from '@nexus/shared/ads-ad-product'
import { budgetDayStart } from '@nexus/shared/ads-budget-day'
import { bidCostType } from '@nexus/shared/ads-market-limits'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { adsMarketCode } from './ads-markets.service.js'
import { noLowBidsWhy, type StopSource } from './stop-truth.js'

/** Who pauses at the month limit, and switches on again. It counts as the budget guard everywhere: its dial, its caps, its line in the changes. */
export const LIMIT_PAUSE_ACTOR = 'automation:budget-manager-pause' as const

/** How the month limit stops this campaign: `low` very low bids, `pause` a pause, null not at all. Pure. */
export function limitStopOf(campaign: StopSource | null | undefined): 'low' | 'pause' | null {
  const product = adProductOf(campaign)
  if (product == null || product === SPONSORED_PRODUCTS) return 'low'
  if (product === SPONSORED_BRANDS) return 'pause'
  if (product !== SPONSORED_DISPLAY) return null
  const pays = bidCostType(campaign?.costType)
  return pays === 'VCPM' ? 'pause' : pays === 'CPC' ? 'low' : null
}

// ── the switch, who stays on, and what the limit does with one campaign ────────────────────────────

/** "Pause Brands at the limit", market by market: on, until a person switches it off. */
export async function limitPauseSwitch(): Promise<(market: string | null | undefined) => boolean> {
  const row = await prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: { goOnAtLimitMarkets: true } })
  const off = new Set((row?.goOnAtLimitMarkets ?? []).map((m) => adsMarketCode(m)))
  return (market) => { const code = adsMarketCode(market); return !!code && !off.has(code) }
}

/**
 * The campaigns that somebody switched on again in this month: they stay on until it is over. Also one that a person left off (`stays_paused`): when it is on
 * all the same, somebody switched it on after that. (Asked only for campaigns that are on.)
 */
export async function keptOnIn(month: string): Promise<Map<string, { by: string | null; at: Date }>> {
  const rows = await prisma.adsLimitPause.findMany({ where: { month, OR: [{ endedWhy: { in: ['somebody_on', 'stays_paused'] } }, { backWhy: 'person' }] }, select: { campaignId: true, endedBy: true, endedAt: true, backWhy: true, backBy: true, backAt: true }, orderBy: { pausedAt: 'asc' } })
  return new Map(rows.map((r) => [r.campaignId, { by: r.backWhy === 'person' ? r.backBy : r.endedBy, at: r.endedAt ?? r.backAt! }]))
}

/** The campaigns that Nexus paused at a limit and that are off still because somebody chose that, in Nexus or at Amazon: it does not switch them on again. The oldest first. */
export async function keptOffNow(): Promise<Array<{ id: string; name: string; market: string; since: Date }>> {
  const left = await prisma.adsLimitPause.findMany({ where: { endedWhy: 'stays_paused' }, select: { campaignId: true }, distinct: ['campaignId'] })
  if (!left.length) return []
  const off = await prisma.campaign.findMany({ where: { id: { in: left.map((n) => n.campaignId) }, status: 'PAUSED' }, select: { id: true, name: true, marketplace: true } })
  // Its last note counts: Nexus may have paused it again since.
  const notes = await prisma.adsLimitPause.findMany({ where: { campaignId: { in: off.map((c) => c.id) } }, select: { campaignId: true, pausedAt: true, endedWhy: true }, orderBy: [{ pausedAt: 'asc' }, { id: 'asc' }] }), last = new Map(notes.map((n) => [n.campaignId, n]))
  return off.flatMap((c) => { const n = last.get(c.id)!; return n.endedWhy === 'stays_paused' ? [{ id: c.id, name: c.name, market: adsMarketCode(c.marketplace), since: n.pausedAt }] : [] }).sort((a, b) => a.since.getTime() - b.since.getTime() || a.name.localeCompare(b.name))
}

/** The columns `LimitRule.of` reads, for a select. */
export const LIMIT_SELECT = { id: true, type: true, adProduct: true, costType: true, marketplace: true, externalCampaignId: true, liveBidWritesEnabled: true, endDate: true } as const
type LimitCampaign = StopSource & { id: string; marketplace: string | null; externalCampaignId: string | null; liveBidWritesEnabled: boolean; endDate: Date | null }
/** `why`: why it goes on at the limit; null: it costs nothing any more, or Nexus holds it off already. `kept`: somebody switched it on again; `closed`: Nexus may not change it. */
export type LimitStop = { how: 'low' | 'pause'; why: null; because?: undefined } | { how: null; why: string | null; because?: 'kept' | 'closed' }
export interface LimitRule { on: (market: string | null | undefined) => boolean; of: (c: LimitCampaign) => LimitStop }

/**
 * What the month limit does with each campaign that is on, in this month. One read for all of them; the guard and the pages ask the same. When it cannot be
 * read, nothing new is paused, and Sponsored Products are stopped as ever: the guard never waits for it.
 */
export async function limitRule(month: string, now: Date = new Date()): Promise<LimitRule> {
  return readRule(month, now).catch((error: unknown): LimitRule => {
    logger.error('[limit-pause] nobody could read what may be paused at the month limit — the next look reads it again', { error: error instanceof Error ? error.message : String(error) })
    return { on: () => false, of: (c) => (limitStopOf(c) === 'low' && adProductOf(c) !== SPONSORED_DISPLAY ? { how: 'low', why: null } : { how: null, why: 'Nexus could not read now whether it may stop it: it looks again in 30 minutes' }) }
  })
}
async function readRule(month: string, now: Date): Promise<LimitRule> {
  const { writeRule } = await import('./money-pages/shared.js')
  const [on, kept, open, mayWrite] = await Promise.all([limitPauseSwitch(), keptOnIn(month), prisma.adsLimitPause.findMany({ where: { endedAt: null }, select: { campaignId: true } }), writeRule()])
  const held = new Set(open.map((n) => n.campaignId)), today = budgetDayStart(now), no = (why: string | null, because?: 'kept' | 'closed'): LimitStop => ({ how: null, why, ...(because ? { because } : {}) })
  return {
    on,
    of: (c) => {
      const how = limitStopOf(c)
      // Sponsored Products: as ever. The write gate says no where Nexus may not write.
      if (how === 'low' && adProductOf(c) !== SPONSORED_DISPLAY) return { how, why: null }
      if (!on(c.marketplace)) return no(noLowBidsWhy(c))
      if (!how) return no(adProductOf(c) === SPONSORED_DISPLAY ? 'it is a Sponsored Display campaign, and Nexus has not read yet whether it pays for clicks or for views' : noLowBidsWhy(c, true))
      if (!c.externalCampaignId || (c.endDate && c.endDate < today) || held.has(c.id)) return no(null)
      const closed = mayWrite(c)?.why
      if (closed) return no(closed, 'closed')
      if (how === 'pause' && kept.has(c.id)) return no('somebody switched it on again, so it stays on until the month is over', 'kept')
      return { how, why: null }
    },
  }
}

// ── what became of an ask ────────────────────────────────────────────────────────────────

/**
 * Amazon does not say who switched a campaign off. So Nexus knows its own pause only by the answer to it, and asks nothing twice without a look in between:
 * the queue sends each of these writes once (EnqueueArgs.oneTry), and not at all when it waited longer than this. The next look reads Amazon and asks anew.
 */
const ASK_MS = 10 * 60_000
export const askedTooLongAgo = (asked: Date, now: Date = new Date()): boolean => now.getTime() - asked.getTime() > ASK_MS
export const ASKED_TOO_LONG_AGO = 'it waited in the queue for more than 10 minutes, so it is not sent: Nexus reads first at Amazon whether the campaign is on, and asks again'

/** Amazon said no (a 4xx, "too busy" too, or a no for this campaign), or nothing left Nexus: the quota, the sign-in, a lock of Nexus. */
const SAID_NO = /(?:→|\bHTTP) 4(?!08)\d\d\b/
const NEVER_LEFT = /nothing was sent|never sent|quota (?:exhausted|store unavailable)|forbidden by nexus|no_active_ads_connection|writes are paused until the operator|holds the refresh lease|^refresh for |^token (?:refresh|endpoint)|refresh token|^invalid (?:token|access-token)|has no credentials|^channelconnection |^connection \S+ is env-managed|select one connected advertising account|^ambiguous /i
const ITS_SERVER = /internal.?(?:server.?)?error|temporar|unavailable|time.?out/i
/**
 * Did a write that failed surely change nothing at Amazon? No answer at all (a time-out, a lost line, a fault of its server, a process that ended) is no
 * "no": it may be there. So is a text that nobody knows here. Pure.
 */
export function surelyNotTaken(error: string | null | undefined): boolean {
  if (!error) return false
  if (/^amazon_rejected/i.test(error)) return !ITS_SERVER.test(error)
  return SAID_NO.test(error.slice(0, 200)) || NEVER_LEFT.test(error)
}
/** `backWhy` of a note that waits for a person: it is off, and nobody knows who did it. Nexus does nothing with it by itself. */
export const NOT_SURE = 'not_sure' as const

// ── the lock ─────────────────────────────────────────────────────────────────────────

/**
 * The second named exception to "no automation pauses a campaign" (ads-mutation.service.ts isAutomatedPause): this writer, asking the write gate before
 * anything is written, the state of a campaign that very low bids cannot stop, and nothing else. Its note is checked by the gate (limitPauseRefusal).
 */
export function isLimitPause(args: { actor: string; askGate?: boolean; patch: object }, campaign: StopSource | null | undefined): boolean {
  return args.actor === LIMIT_PAUSE_ACTOR && args.askGate === true && limitPausePatchRefusal(args.actor, args.patch) == null && limitStopOf(campaign) === 'pause'
}

/** What this writer may ask of a campaign: on or off. Never an archive, never another field. Null: allowed, or somebody else writes. */
export function limitPausePatchRefusal(actor: string, patch: object): string | null {
  if (actor !== LIMIT_PAUSE_ACTOR) return null
  const fields = Object.entries(patch).filter(([, v]) => v !== undefined)
  return fields.length === 1 && fields[0]![0] === 'status' && (fields[0]![1] === 'PAUSED' || fields[0]![1] === 'ENABLED') ? null : 'limit_pause_writes_on_or_off_only'
}

/**
 * Asked by the write gate as the write is queued, and again as it leaves: the note decides. A pause goes out only while its note says "off": one that waited
 * in the queue over the 1st stays here. A switch-on goes out only for a campaign with a note of its own that says "back": when a look has read since that somebody
 * else switched it, the note is over, and a person's "bring back" that still waits stays here too. Null: it may go.
 */
export async function limitPauseRefusal(campaignId: string, write: AdWrite | null | undefined): Promise<string | null> {
  const to = String(write?.toStatus ?? '').toUpperCase(), fields = (write?.fields ?? []).filter(Boolean)
  if (write?.entity !== 'CAMPAIGN' || fields.length !== 1 || fields[0] !== 'status' || (to !== 'PAUSED' && to !== 'ENABLED')) return `${LIMIT_PAUSE_ACTOR} switches a campaign off or on, and writes nothing else`
  const note = await prisma.adsLimitPause.findFirst({ where: { campaignId, endedAt: null }, select: { backAt: true, backWhy: true } })
  if (!note) return 'Nexus has no note any more that it paused this campaign at the month limit, so it does not touch it'
  if (note.backWhy === NOT_SURE) return 'nobody knows who switched this campaign off, so it waits for a person'
  if (to === 'PAUSED' && note.backAt) return 'the month limit does not hold this campaign any more, so it is not paused'
  if (to === 'ENABLED' && !note.backAt) return 'the month limit still holds this campaign, so it stays off'
  return null
}
