/**
 * The low-bid watch: one look, every 15 minutes, at every stop that lowers bids instead of pausing — whoever set it.
 *
 * Each stop has an owner that gives its bids back (the hourly plan, the budget stop, the stock guard, a rule, a person).
 * What an owner cannot see is a stop that was cut off, a keyword added since, or that the owner itself is gone. So:
 *
 *   being lifted      the bids are asked again until Amazon holds them (restoreCampaignBids), as the one who lifted it
 *   owner gone        a rule deleted, switched off, edited away from the campaign, or past its low hours without "normal
 *                     bids" hours; a stock stop whose products sell again — the bids are given back
 *   in force          every bid above the stop's comes down (a low bid that never landed, a keyword added since)
 *   half done         bids lowered and remembered, but no mark: the mark is put back, as its writer's, and its owner decides
 *   somebody's call   a leftover of an hourly plan on a LIVE campaign (Owner, 2026-10-04: a person gives those back), an
 *                     engine that is switched off while its stops are in force, a give-back that is still refused: told
 *
 * What it never does: raise a bid above the one remembered or past a limit in force today (it is held to both); lift a
 * person's stop; write while ads automation is stopped, except to lower; write to a campaign the bid brain runs. Before it
 * writes to a campaign it asks the write gate, so a lock, a pin or a campaign off the allowlist costs one question, not one
 * refused write per bid. Every step can run again: an interrupted run is finished by the next.
 *
 * NEXUS_ADS_LOW_BID_WATCH: `act` (default), `tell` (looks and tells, writes nothing), `off`.
 */
import { SPONSORED_DISPLAY, SPONSORED_PRODUCTS, adProductOf } from '@nexus/shared/ads-ad-product'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { AdsActor } from './ads-mutation.service.js'
import { finishAdGroupStop, handMarkToStopHold, lowestStopFloor, markStopAgain, newGiveBackOut, normaliseFloorCents, openStopHolds, refloorCampaignBids, restoreAdGroupBids, restoreCampaignBids, retryRefusedBaseBids } from './ads-bid-suppression.service.js'
import { allowChange, engineGuardNote, nothingHeld, openEngineGuard, type ChangeKind, type EngineGuard, type EngineGuardReport } from './ads-engine-guard.js'
import { engineForActor } from './ads-engine-actors.js'
import { brainOwnedCampaignIds } from './bid-brain/live.js'
import { STOP_HOLD_KIND } from './bid-brain/facts.js'
import { STILL_THERE } from './low-bid-memory.js'
import { isHeldLow, isStopped } from './normal-bid.js'
import { floorOwnerWords, isRankOwnedFloor, rankHeldNow, releaseWaitWhy } from './rank-release.service.js'
import { ruleLetGo } from './rule-low-hours.js'

export const LOW_BID_WATCH_ACTOR: AdsActor = 'automation:low-bid-watch'
export type LowBidWatchMode = 'act' | 'tell' | 'off'
export function lowBidWatchMode(env: string | undefined = process.env.NEXUS_ADS_LOW_BID_WATCH): LowBidWatchMode {
  const v = (env ?? '').trim().toLowerCase()
  return v === 'off' || v === 'tell' ? v : 'act'
}

/** A stop younger than this may still be on its way down, or be set by a check that flaps; it is left to its owner. */
const SETTLE_MS = 15 * 60_000
/** As the stock guard's own lift (ads-retail-readiness.service.ts): a product that comes and goes is not followed. */
const STOCK_STOP_MIN_AGE_MS = 2 * 3_600_000
/** A give-back that is still refused after this is told. */
const TELL_REFUSED_AFTER_MS = 3_600_000

export type WatchOutcome = 'asked-again' | 'given-back' | 'lowered' | 'mark-repaired' | 'told'
export interface WatchFinding {
  campaignId: string
  name: string
  outcome: WatchOutcome
  /** Why, in words a person reads. */
  why: string
  /** Bids written (0: told only, refused, or waiting for Resume). */
  writes: number
  /** Not done now, and why: ads automation stopped, a cap, the write gate's refusal, or the watch is on `tell`. */
  waits?: string
}
export interface LowBidWatchResult { mode: LowBidWatchMode; stops: number; findings: WatchFinding[]; guard?: EngineGuardReport }

const CAMPAIGN = {
  id: true, name: true, status: true, marketplace: true, type: true, adProduct: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, bidsGiveBackBy: true,
} as const
type StoppedCampaign = Awaited<ReturnType<typeof stoppedCampaigns>>[number]
const stoppedCampaigns = () => prisma.campaign.findMany({ where: { bidsSuppressedAt: { not: null }, status: { not: 'ARCHIVED' } }, select: CAMPAIGN, orderBy: { bidsSuppressedAt: 'asc' } })

/** Which campaigns' bids a stop really lowered: Sponsored Products, and a Sponsored Display one a person stopped (Claude's stop). */
const lowersHere = (c: StoppedCampaign) => {
  const product = adProductOf(c) ?? SPONSORED_PRODUCTS
  return product === SPONSORED_PRODUCTS || (product === SPONSORED_DISPLAY && !!c.bidsSuppressedBy?.startsWith('user:'))
}
/** What a give-back that wrote nothing waits for. */
const refusedWords = (back: { failed: number; refused?: string }) =>
  back.refused ?? (back.failed ? `${back.failed} bid(s) were not accepted (a bid limit in force today, say)` : undefined)

const sinceWords = (at: Date) => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** One run in the business the caller is in. Never throws for one campaign: it is logged, and the next run looks again. */
export async function runLowBidWatch(opts: { now?: Date; mode?: LowBidWatchMode } = {}): Promise<LowBidWatchResult> {
  const now = opts.now ?? new Date()
  const mode = opts.mode ?? lowBidWatchMode()
  const out: LowBidWatchResult = { mode, stops: 0, findings: [] }
  if (mode === 'off') return out
  const guard = mode === 'act' ? await openEngineGuard('low-bid-watch', { now }) : null
  const run = new Run(guard, now, out.findings)

  await run.each('half-done stops', () => repairMarks(run))
  const campaigns = await stoppedCampaigns()
  out.stops = campaigns.length
  const owned = await brainOwnedCampaignIds(campaigns.map((c) => c.id))
  const holds = await openStopHolds(campaigns.map((c) => c.id))
  const rank = await readRank(campaigns)
  for (const c of campaigns) {
    await run.each(c.name, async () => {
      if (owned.has(c.id)) { if (c.bidsGiveBackAt) await run.clearOnOwned(c); return }
      if (c.bidsGiveBackAt) return run.askAgain(c)
      if (now.getTime() - c.bidsSuppressedAt!.getTime() < SETTLE_MS) return
      const gone = await letGo(c, now)
      if (gone) return run.giveBack(c, gone)
      const leftover = rank(c)
      if (leftover) { run.tell(c, leftover); return }
      await run.lower(c, holds.has(c.id))
    })
  }
  await run.each('ad groups stopped on their own', () => ownStops(run, now))
  await run.each('stops with no mark', () => unmarkedHolds(run))
  await run.each('base bids', () => refusedBaseBids(run))
  if (guard) out.guard = guard.report()
  await tellPeople(out.findings, now)
  return out
}

/** What one run writes, under the account dial and its own caps, and what it found. */
class Run {
  constructor(readonly guard: EngineGuard | null, readonly now: Date, readonly findings: WatchFinding[]) {}

  async each(what: string, work: () => Promise<unknown>): Promise<void> {
    try { await work() } catch (e) { logger.warn('[low-bid-watch] skipped — the next run looks again', { what, error: (e as Error).message }) }
  }

  /** Run `write` when this kind of change may be written now; else say what it waits for. */
  async may(market: string | null, kind: ChangeKind, write: () => Promise<number>): Promise<{ writes: number; waits?: string }> {
    if (!this.guard) return { writes: 0, waits: 'the watch only tells (NEXUS_ADS_LOW_BID_WATCH)' }
    const permit = this.guard.permit({ market })
    const held = nothingHeld()
    let writes = 0
    const go = allowChange(true, permit, held, kind)
    try { if (go) writes = await write() } finally { this.guard.settle(permit, writes, held) }
    return go ? { writes } : { writes, waits: permit.capped ? 'today\'s or this run\'s limit of changes is reached' : `ads automation is stopped (${this.guard.report().why})` }
  }

  tell(c: Pick<StoppedCampaign, 'id' | 'name'>, why: string, waits?: string): void {
    this.findings.push({ campaignId: c.id, name: c.name, outcome: 'told', why, writes: 0, ...(waits ? { waits } : {}) })
  }

  async askAgain(c: StoppedCampaign): Promise<void> {
    if (this.now.getTime() - c.bidsGiveBackAt!.getTime() < SETTLE_MS) return // its first try is still on its way
    const back = newGiveBackOut()
    const r = await this.may(c.marketplace, 'restore', () => restoreCampaignBids(c.id, { actor: (c.bidsGiveBackBy ?? LOW_BID_WATCH_ACTOR) as AdsActor, reason: 'low-bid watch: asked again, the bids had not come back', allowSbSd: true, neverAbove: true, out: back }))
    const waits = r.waits ?? refusedWords(back)
    if (!r.writes && !waits) return // on their way, or refused a moment ago
    this.findings.push({ campaignId: c.id, name: c.name, outcome: 'asked-again', why: `the bids were to come back ${sinceWords(c.bidsGiveBackAt!)} and are not back yet`, writes: r.writes, ...(waits ? { waits } : {}) })
  }

  async giveBack(c: StoppedCampaign, why: string): Promise<void> {
    const back = newGiveBackOut()
    const r = await this.may(c.marketplace, 'restore', () => restoreCampaignBids(c.id, { actor: LOW_BID_WATCH_ACTOR, reason: `low-bid watch: ${why} → bids given back`, allowSbSd: true, neverAbove: true, askFirst: true, out: back }))
    const waits = r.waits ?? refusedWords(back)
    this.findings.push({ campaignId: c.id, name: c.name, outcome: 'given-back', why, writes: r.writes, ...(waits ? { waits } : {}) })
  }

  /** A stop in force: every bid above it comes down. A campaign that does not serve is left (its owner writes it once it does). */
  async lower(c: StoppedCampaign, held: boolean): Promise<void> {
    if (String(c.status) !== 'ENABLED' || !lowersHere(c)) return
    const markFloor = normaliseFloorCents(c.bidsSuppressedFloorCents)
    const floor = held ? await lowestStopFloor(c.id, markFloor) : markFloor
    const [groups, targets] = await Promise.all([
      prisma.adGroup.count({ where: { campaignId: c.id, bidsSuppressedAt: null, defaultBidCents: { gt: floor }, ...STILL_THERE } }),
      prisma.adTarget.count({ where: { adGroup: { campaignId: c.id, bidsSuppressedAt: null }, isNegative: false, bidCents: { gt: floor }, ...STILL_THERE } }),
    ])
    if (!groups && !targets) return
    const back = newGiveBackOut()
    const r = await this.may(c.marketplace, 'floor', () => refloorCampaignBids(c.id, { actor: LOW_BID_WATCH_ACTOR, floorCents: markFloor, onlyLower: true, allowSbSd: !!c.bidsSuppressedBy?.startsWith('user:'), reason: `low-bid watch: ${groups + targets} bid(s) above the stop ${floorOwnerWords(c.bidsSuppressedBy)} set → lowered`, out: back }))
    const waits = r.waits ?? back.refused
    if (!r.writes && !waits) return
    this.findings.push({ campaignId: c.id, name: c.name, outcome: 'lowered', why: `${groups + targets} bid(s) were above the stop's ${floor}¢`, writes: r.writes, ...(waits ? { waits } : {}) })
  }

  /** The brain took the campaign over while a stop was being lifted: the mark goes, and the brain puts the bids back. */
  async clearOnOwned(c: StoppedCampaign): Promise<void> {
    if (this.guard) await restoreCampaignBids(c.id, { actor: LOW_BID_WATCH_ACTOR, reason: 'low-bid watch: lifted before the bid brain took the campaign' })
  }
}

// ── Whose stop is it, and is it still wanted? ────────────────────────────────────────────────────────────────────────

/** How the stock guard writes its reason (ads-retail-readiness.service.ts): it stops as a rule, an engine or a person's approval. */
const STOCK_REASON = 'Retail-readiness guard'

/** Was this stop set because the products could not be sold? Its engine's name says so, else the reason on its bids. */
async function isStockStop(campaignId: string, by: string | null, at: Date): Promise<boolean> {
  if (by?.startsWith('automation:retail-guard')) return true
  if (!by) return false
  // Kept beside another stop first (a STOP hold): it moved no bid, so its reason is on the hold.
  if (await prisma.bidHold.findFirst({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, by, createdAt: at, reason: { startsWith: STOCK_REASON } }, select: { id: true } })) return true
  const around = { gte: new Date(at.getTime() - 30 * 60_000), lte: new Date(at.getTime() + 30 * 60_000) }
  return !!(await prisma.campaignBidHistory.findFirst({ where: { campaignId, changedBy: by, changedAt: around, reason: { startsWith: STOCK_REASON } }, select: { id: true } }))
}

/** The products sell again: every one that was the reason is known, and the guard would not stop the campaign now. */
async function sellsAgain(campaignId: string): Promise<boolean> {
  const { analyzeRetailReadiness } = await import('./ads-retail-readiness.service.js')
  const c = (await analyzeRetailReadiness({ campaignId })).campaigns[0]
  return !!c && c.products > 0 && c.verdict !== 'pause'
}

/** Why nobody holds this stop any more, in words; null while its owner does (or cannot be asked). */
async function letGo(c: StoppedCampaign, now: Date): Promise<string | null> {
  const by = c.bidsSuppressedBy
  if (isRankOwnedFloor(by)) return null // the hourly plans' own: readRank
  if (await isStockStop(c.id, by, c.bidsSuppressedAt!)) {
    if (now.getTime() - c.bidsSuppressedAt!.getTime() < STOCK_STOP_MIN_AGE_MS) return null
    return (await sellsAgain(c.id)) ? 'it was stopped because its products could not be sold, and they sell again' : null
  }
  if (!by!.startsWith('automation:') || engineForActor(by)) return null // a person's, or an engine that looks after its own
  const id = by!.slice('automation:'.length).replace(/^rule-/, '')
  const rule = await prisma.automationRule.findUnique({ where: { id }, select: { enabled: true, actions: true } })
  // Only a rule's id says "deleted" by being absent; any other unknown name stays as it is.
  if (!rule && !/^(c[a-z0-9]{20,}|[0-9a-f-]{36})$/.test(id)) return null
  return ruleLetGo(rule, c.id, now)
}

/**
 * The hourly plans' stops. While a plan or schedule holds the campaign, its next run gives the bids back. One nobody holds
 * any more is a leftover: on a live campaign a person gives it back (rank-release.service.ts, the Owner's rule), on a paused
 * one the plans' own sweep does. And while the plans are switched off, their stops stay as they are.
 */
async function readRank(campaigns: readonly StoppedCampaign[]): Promise<(c: StoppedCampaign) => string | null> {
  const mine = campaigns.filter((c) => isRankOwnedFloor(c.bidsSuppressedBy) && !c.bidsGiveBackAt && String(c.status) === 'ENABLED')
  if (!mine.length) return () => null
  const { held, unknown } = await rankHeldNow()
  const off = await releaseWaitWhy('rank-defend')
  return (c) => {
    if (!mine.includes(c)) return null
    if (!unknown && !held.has(c.id)) return `an hourly plan lowered its bids ${sinceWords(c.bidsSuppressedAt!)} and no plan or schedule holds it any more: give its bids back on the Hourly Bids page`
    return off && !/^ads automation is stopped/.test(off) ? `an hourly plan lowered its bids, and ${off}: they stay low until it is on again` : null
  }
}

// ── Stops that were cut off ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Bids lowered and remembered with no mark above them (a run cut off before it marked its campaign; every stop marks first
 * now). The mark comes back as the writer's own, at the bid it wrote, so its owner's next run gives the bids back — or a
 * person sees whose stop it is. Only for bids a write lowered: a bid born low (a build that waits for its start) has none.
 */
async function repairMarks(run: Run): Promise<void> {
  const free = { bidsSuppressedAt: null, campaign: { bidsSuppressedAt: null, status: { not: 'ARCHIVED' as const } } }
  const [groups, targets] = await Promise.all([
    prisma.adGroup.findMany({ where: { suppressedFromBidCents: { not: null }, ...STILL_THERE, ...free }, select: { id: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true } }),
    prisma.adTarget.findMany({ where: { suppressedFromBidCents: { not: null }, isNegative: false, ...STILL_THERE, adGroup: free }, select: { id: true, bidCents: true, suppressedFromBidCents: true, adGroup: { select: { campaignId: true } } } }),
  ])
  const low = new Map<string, Array<{ entityType: string; field: string; id: string; bid: number }>>()
  const add = (campaignId: string, r: { entityType: string; field: string; id: string; bid: number }) => low.set(campaignId, [...(low.get(campaignId) ?? []), r])
  for (const g of groups) if (isHeldLow({ bidCents: g.defaultBidCents, suppressedFromBidCents: g.suppressedFromBidCents })) add(g.campaignId, { entityType: 'AD_GROUP', field: 'defaultBid', id: g.id, bid: g.defaultBidCents })
  for (const t of targets) if (isHeldLow(t)) add(t.adGroup.campaignId, { entityType: 'AD_TARGET', field: 'bid', id: t.id, bid: t.bidCents })
  if (!low.size) return
  const owned = await brainOwnedCampaignIds([...low.keys()])
  for (const [campaignId, bids] of low) {
    if (owned.has(campaignId)) continue
    let wrote: { actor: string; createdAt: Date; intendedValue: string | null } | null = null
    for (const b of bids.slice(0, 5)) {
      wrote = await prisma.adMutation.findFirst({ where: { entityType: b.entityType, entityId: b.id, field: b.field, intendedValue: String(b.bid), state: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' }, select: { actor: true, createdAt: true, intendedValue: true } })
      if (wrote) break
    }
    if (!wrote || run.now.getTime() - wrote.createdAt.getTime() < SETTLE_MS) continue
    const name = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { name: true } }))?.name ?? campaignId
    const marked = run.guard ? await markStopAgain(campaignId, { by: wrote.actor, floorCents: Number(wrote.intendedValue), since: wrote.createdAt }) : false
    run.findings.push({ campaignId, name, outcome: 'mark-repaired', why: `${bids.length} bid(s) ${floorOwnerWords(wrote.actor)} lowered ${sinceWords(wrote.createdAt)} were remembered, but the campaign did not say it is stopped`, writes: 0, ...(marked ? {} : { waits: 'the watch only tells, or the campaign changed meanwhile' }) })
  }
}

/** A second stop left without the campaign's mark (cut off between the two): it takes the mark, and the next run lowers. */
async function unmarkedHolds(run: Run): Promise<void> {
  const holds = await prisma.bidHold.findMany({ where: { targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { campaignId: true } })
  const ids = [...new Set(holds.map((h) => h.campaignId))]
  if (!ids.length || !run.guard) return
  const bare = await prisma.campaign.findMany({ where: { id: { in: ids }, bidsSuppressedAt: null, status: { not: 'ARCHIVED' } }, select: { id: true, name: true } })
  const owned = await brainOwnedCampaignIds(bare.map((c) => c.id))
  for (const c of bare) {
    if (owned.has(c.id) || !(await handMarkToStopHold(c.id, LOW_BID_WATCH_ACTOR))) continue
    run.findings.push({ campaignId: c.id, name: c.name, outcome: 'mark-repaired', why: 'a stop kept beside another one had lost the campaign\'s mark', writes: 0 })
  }
}

/** Ad groups stopped on their own (a product over its cap, a stock floor): asked again while lifted, finished while in force. */
async function ownStops(run: Run, now: Date): Promise<void> {
  const groups = await prisma.adGroup.findMany({
    where: { bidsSuppressedAt: { not: null }, ...STILL_THERE, campaign: { status: { not: 'ARCHIVED' } } },
    select: { id: true, name: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, bidsGiveBackBy: true, campaign: { select: CAMPAIGN } },
  })
  const owned = await brainOwnedCampaignIds([...new Set(groups.map((g) => g.campaign.id))])
  for (const g of groups) {
    if (owned.has(g.campaign.id)) continue
    const at = { id: g.campaign.id, name: `${g.campaign.name} / ${g.name}` }
    if (g.bidsGiveBackAt) {
      if (now.getTime() - g.bidsGiveBackAt.getTime() < SETTLE_MS) continue
      const back = newGiveBackOut()
      const r = await run.may(g.campaign.marketplace, 'restore', () => restoreAdGroupBids(g.id, { actor: (g.bidsGiveBackBy ?? LOW_BID_WATCH_ACTOR) as AdsActor, reason: 'low-bid watch: asked again, the ad group\'s bids had not come back', neverAbove: true, out: back }))
      const waits = r.waits ?? refusedWords(back)
      if (r.writes || waits) run.findings.push({ campaignId: at.id, name: at.name, outcome: 'asked-again', why: `the ad group's bids were to come back ${sinceWords(g.bidsGiveBackAt)} and are not back yet`, writes: r.writes, ...(waits ? { waits } : {}) })
      continue
    }
    if (isStopped(g.campaign) || String(g.campaign.status) !== 'ENABLED' || now.getTime() - g.bidsSuppressedAt!.getTime() < SETTLE_MS) continue
    const above = await prisma.adTarget.count({ where: { adGroupId: g.id, isNegative: false, bidCents: { gt: normaliseFloorCents(g.bidsSuppressedFloorCents) }, ...STILL_THERE } })
    if (!above) continue
    const r = await run.may(g.campaign.marketplace, 'floor', () => finishAdGroupStop(g.id, { actor: LOW_BID_WATCH_ACTOR, reason: `low-bid watch: ${above} bid(s) above the stop ${floorOwnerWords(g.bidsSuppressedBy)} set on this ad group → lowered` }))
    if (r.writes || r.waits) run.findings.push({ campaignId: at.id, name: at.name, outcome: 'lowered', why: `${above} bid(s) were above the ad group's own stop`, writes: r.writes, ...(r.waits ? { waits: r.waits } : {}) })
  }
}

/** An hour's base bid whose way back was asked and did not land, on a campaign no plan looks at every quarter of an hour. */
async function refusedBaseBids(run: Run): Promise<void> {
  const [groups, targets] = await Promise.all([
    prisma.adGroup.findMany({ where: { baseBidFromCents: { not: null }, ...STILL_THERE }, select: { campaignId: true }, distinct: ['campaignId'] }),
    prisma.adTarget.findMany({ where: { baseBidFromCents: { not: null }, ...STILL_THERE }, select: { adGroup: { select: { campaignId: true } } } }),
  ])
  const ids = [...new Set([...groups.map((g) => g.campaignId), ...targets.map((t) => t.adGroup.campaignId)])]
  if (!ids.length) return
  const { held, unknown } = await rankHeldNow()
  if (unknown) return
  const free = await prisma.campaign.findMany({ where: { id: { in: ids.filter((id) => !held.has(id)) }, status: { not: 'ARCHIVED' } }, select: CAMPAIGN })
  const owned = await brainOwnedCampaignIds(free.map((c) => c.id))
  for (const c of free) {
    if (owned.has(c.id) || isStopped(c)) continue
    const r = await run.may(c.marketplace, 'restore', () => retryRefusedBaseBids(c.id, { actor: LOW_BID_WATCH_ACTOR, reason: 'low-bid watch: asked again, an hour\'s base bid had not gone back' }))
    if (r.writes) run.findings.push({ campaignId: c.id, name: c.name, outcome: 'asked-again', why: 'an hour\'s base bid had not gone back', writes: r.writes })
  }
}

// ── Telling ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const listed = (f: readonly WatchFinding[]) => f.slice(0, 5).map((x) => `${x.name}: ${x.why}${x.waits ? ` — waits: ${x.waits}` : ''}`).join('\n') + (f.length > 5 ? `\nand ${f.length - 5} more` : '')

/** One notice for what a person decides or should know. The notice service drops a repeat of the same text for six hours. */
async function tellPeople(findings: readonly WatchFinding[], now: Date): Promise<void> {
  const waitsLong = async (f: WatchFinding): Promise<boolean> => {
    if (f.outcome !== 'asked-again') return true
    const c = await prisma.campaign.findUnique({ where: { id: f.campaignId }, select: { bidsGiveBackAt: true } })
    return !c?.bidsGiveBackAt || now.getTime() - c.bidsGiveBackAt.getTime() >= TELL_REFUSED_AFTER_MS
  }
  const stuck: WatchFinding[] = []
  for (const f of findings) if ((f.outcome === 'told' || f.waits) && f.outcome !== 'lowered' && (await waitsLong(f))) stuck.push(f)
  const above = findings.filter((f) => f.outcome === 'lowered' && f.waits)
  const back = findings.filter((f) => f.outcome === 'given-back' && f.writes > 0)
  const { notifyAutomation } = await import('./ads-automation-notify.service.js')
  const send = (type: string, severity: 'info' | 'warn', title: string, list: readonly WatchFinding[]) =>
    notifyAutomation({ type, severity, title, body: listed(list), href: '/marketing/ads/rules-automation/control-room', meta: { campaignIds: list.map((f) => f.campaignId).slice(0, 50) } }).catch(() => 0)
  if (stuck.length) await send('ads_low_bids_stuck', 'warn', `${plural(stuck.length, 'campaign')} still at low bids`, stuck)
  if (above.length) await send('ads_low_bids_not_low', 'warn', `${plural(above.length, 'stopped campaign')} with bids above the stop`, above)
  if (back.length) await send('ads_low_bids_back', 'info', `Bids given back on ${plural(back.length, 'campaign')}`, back)
}

/** The run in one line, for the job log. */
export function lowBidWatchLine(r: LowBidWatchResult): string {
  if (r.mode === 'off') return 'skipped: NEXUS_ADS_LOW_BID_WATCH is off'
  const n = (o: WatchOutcome) => r.findings.filter((f) => f.outcome === o).length
  const writes = r.findings.reduce((s, f) => s + f.writes, 0)
  const waiting = r.findings.filter((f) => f.waits).length
  return `stops=${r.stops} asked-again=${n('asked-again')} given-back=${n('given-back')} lowered=${n('lowered')} marks-repaired=${n('mark-repaired')} told=${n('told')} bids=${writes}${waiting ? ` waiting=${waiting}` : ''}${r.mode === 'tell' ? ' (tells only, nothing written)' : ''}${engineGuardNote(r.guard)}`
}
