/**
 * What a stop can stop. A stop is very low bids (ads-bid-suppression.service.ts), so it works where Nexus can take a bid that low, and nowhere else:
 *
 *   Sponsored Products             a bid of 2 cents: stopped
 *   Display that pays for clicks   2 cents too, but only by a writer that sends there (`allowSbSd`: a request a person approved, and the budget guard at the
 *                                 month limit); the other engines do not
 *   Display that pays for views    Amazon's lowest is a whole amount for 1,000 views, which still buys views
 *   Sponsored Brands               Amazon's lowest is 10 to 15 cents for a click, and an ad group's own bid is not sent at all
 *
 * At the month limit the budget guard pauses the last two (limit-pause.ts). Every other stop sets no mark there: it used to, no bid moved, and the campaign read "very low bids" for ever while its ads ran at full bids. The writer hears why.
 * `clearFalseStops` takes the marks of before away.
 */
import { SPONSORED_BRANDS, SPONSORED_DISPLAY, SPONSORED_PRODUCTS, adProductLabel, adProductOf, type AdProductSource } from '@nexus/shared/ads-ad-product'
import { bidCostType } from '@nexus/shared/ads-market-limits'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { STOP_HOLD_KIND } from './bid-brain/facts.js'
import { NO_MARK } from './low-bid-memory.js'

export type StopSource = AdProductSource & { costType?: string | null }
/** The columns `noLowBidsWhy` reads, for a select. */
export const STOP_SOURCE_SELECT = { type: true, adProduct: true, costType: true } as const

/** Why very low bids cannot stop this campaign; null: they can. `allowSbSd`: the writer sends to the endpoints of Brands and Display. Pure. */
export function noLowBidsWhy(campaign: StopSource | null | undefined, allowSbSd = false): string | null {
  const product = adProductOf(campaign)
  if (product == null || product === SPONSORED_PRODUCTS) return null
  if (product === SPONSORED_BRANDS) return 'it is a Sponsored Brands campaign, and its lowest bid at Amazon is too high for a stop'
  if (product !== SPONSORED_DISPLAY) return `it is a ${adProductLabel(product)} campaign, and Nexus only reads it`
  const pays = bidCostType(campaign?.costType)
  if (pays === 'VCPM') return 'it is a Sponsored Display campaign that pays for views, and its lowest bid at Amazon still buys views'
  return allowSbSd && pays === 'CPC' ? null : 'it is a Sponsored Display campaign, and Nexus does not lower its bids by itself'
}

/**
 * What would stop this campaign now and leaves no mark on it, because very low bids do not stop it: the limit of its month, the closed window of its schedule,
 * the low hours of a rule, a rule that stops products that cannot be sold. null: nothing, or a stop can hold it, and its mark says so. For whoever is about to add something
 * that costs money there. No read for Sponsored Products.
 */
export async function stopWantedWhy(c: StopSource & { id: string; marketplace?: string | null }, now = new Date()): Promise<string | null> {
  if (!noLowBidsWhy(c)) return null
  const { atMonthLimit } = await import('./money-pages/month.js')
  if (await atMonthLimit(c.marketplace ?? null, now)) return 'its market is at its month limit'
  const [{ shouldDeliver }, { isGoalMode }, { ruleLetGo, windowsOf }, { levelActs, resolveAutonomy }] = await Promise.all([import('../../jobs/ad-dayparting.job.js'), import('../../jobs/ad-rank-defend.job.js'), import('./rule-low-hours.js'), import('./ads-autonomy.js')])
  const schedules = await prisma.adSchedule.findMany({ where: { campaignId: c.id, enabled: true }, select: { windows: true, timezone: true, defaultTargetKey: true } })
  if (schedules.some((s) => !isGoalMode(s.windows, s.defaultTargetKey) && !shouldDeliver((s.windows as Parameters<typeof shouldDeliver>[0]) ?? [], s.timezone, now))) return 'the window of its schedule is closed'
  const rules = await prisma.automationRule.findMany({ where: { domain: 'advertising', enabled: true }, select: { enabled: true, dryRun: true, autonomyLevel: true, actions: true } })
  const acting = rules.filter((r) => levelActs(resolveAutonomy(r))).map((r) => (Array.isArray(r.actions) ? r.actions : []) as Array<Record<string, unknown>>)
  // Only the hours of a rule: what else it does is no stop with an hour.
  if (acting.some((all) => { const actions = all.filter((a) => a?.type === 'dayparting_apply' && windowsOf(a).length); return actions.length && ruleLetGo({ enabled: true, actions }, c.id, now) == null })) return 'a rule has its low hours now'
  // Only a rule stops for the stock. Without one there is no stop to wait for: an old look at the buy box would hold it for good.
  if (!acting.flat().some((a) => a?.type === 'retail_guard' && (typeof a.marketplace !== 'string' || a.marketplace === c.marketplace))) return null
  const { analyzeRetailReadiness } = await import('./ads-retail-readiness.service.js')
  return (await analyzeRetailReadiness({ campaignId: c.id })).campaigns.some((x) => x.verdict === 'pause') ? 'its products cannot be sold now' : null
}

const ENGINE = 'automation:'
/** A stop writes its bids one after the other: after this time they are low, or none ever was. */
const SETTLED_MS = 10 * 60_000
/** The actor of the clean-up, in the log of changes. */
export const FALSE_STOP_ACTOR = 'automation:low-bid-watch'
export const FALSE_STOP_NOTE = 'It read "very low bids", but it was never stopped: no bid had been lowered. The wrong sign is gone. Nothing was sent to Amazon'
type Row = { cents: number; suppressedFromBidCents: number | null }
export interface FalseStops { cleared: Array<{ campaignId: string; adGroupId: string | null; by: string }>; left: Array<{ campaignId: string; adGroupId: string | null; why: 'a person' | 'no owner' | 'low bid' | 'remembered bid' }> }

/** What a mark holds. Nothing: every bid is over the bid of the stop, and remembers itself at most. (0: no bid of its own, as an ad group of Brands.) */
const holds = (rows: readonly Row[], floorCents: number | null): 'low bid' | 'remembered bid' | null =>
  rows.some((r) => r.cents > 0 && r.cents <= (floorCents ?? 2)) ? 'low bid' : rows.some((r) => r.suppressedFromBidCents != null && r.suppressedFromBidCents !== r.cents) ? 'remembered bid' : null

/**
 * The marks that a stop of before left on a campaign, or on an ad group, whose bids it never lowered. Only a mark of an engine goes, only where no bid stands
 * at the low bid of the stop and none remembers another bid than its own; a mark of a person stays, and so does one with a person's stop beside it. Nexus only:
 * nothing is sent. A mark younger than `SETTLED_MS` waits for a later look: its stop may still be lowering the first bid. Each one that goes is a line in the changes of its campaign. New ones cannot come, so a second run finds nothing.
 */
export async function clearFalseStops(now = new Date()): Promise<FalseStops> {
  const out: FalseStops = { cleared: [], left: [] }, before = new Date(now.getTime() - SETTLED_MS), settled = (m: { bidsSuppressedAt: Date | null }) => m.bidsSuppressedAt != null && m.bidsSuppressedAt < before
  const notProducts = { OR: [{ adProduct: { in: [SPONSORED_BRANDS, SPONSORED_DISPLAY] } }, { adProduct: null, type: { in: ['SB', 'SD'] } }] } as Prisma.CampaignWhereInput
  const group = { id: true, defaultBidCents: true, suppressedFromBidCents: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, targets: { where: { isNegative: false }, select: { id: true, bidCents: true, suppressedFromBidCents: true } } } as const
  const campaigns = await prisma.campaign.findMany({
    where: { AND: [notProducts, { OR: [{ bidsSuppressedAt: { lt: before } }, { adGroups: { some: { bidsSuppressedAt: { lt: before } } } }] }] },
    select: { id: true, ...STOP_SOURCE_SELECT, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, adGroups: { select: group } }, orderBy: { id: 'asc' },
  })
  if (!campaigns.length) return out
  const beside = await prisma.bidHold.findMany({ where: { campaignId: { in: campaigns.map((c) => c.id) }, targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { campaignId: true, by: true } })
  const rowsOf = (g: (typeof campaigns)[number]['adGroups'][number]): Row[] => [{ cents: g.defaultBidCents, suppressedFromBidCents: g.suppressedFromBidCents }, ...g.targets.map((t) => ({ cents: t.bidCents, suppressedFromBidCents: t.suppressedFromBidCents }))]
  for (const c of campaigns) {
    if (!noLowBidsWhy(c)) continue
    // A writer that sends to Display really lowers there: such a stop is no wrong mark, whoever made it.
    const sent = !noLowBidsWhy(c, true), real = (rows: readonly Row[], floorCents: number | null) => sent && rows.some((r) => r.cents <= (floorCents ?? 2) && r.suppressedFromBidCents != null && r.cents < r.suppressedFromBidCents)
    const marks = [...(settled(c) ? [{ adGroupId: null as string | null, m: c, rows: c.adGroups.flatMap(rowsOf) }] : []), ...c.adGroups.filter(settled).map((g) => ({ adGroupId: g.id as string | null, m: g, rows: rowsOf(g) }))]
    for (const { adGroupId, m, rows } of marks) {
      if (real(rows, m.bidsSuppressedFloorCents) || (sent && (await sentLow(c.adGroups.filter((g) => !adGroupId || g.id === adGroupId), m)))) continue
      const why = m.bidsSuppressedBy == null ? 'no owner' as const : !m.bidsSuppressedBy.startsWith(ENGINE) || (!adGroupId && beside.some((h) => h.campaignId === c.id && !h.by.startsWith(ENGINE))) ? 'a person' as const : holds(rows, m.bidsSuppressedFloorCents)
      if (why) { out.left.push({ campaignId: c.id, adGroupId, why }); continue }
      if (await clear(c.id, adGroupId, m)) out.cleared.push({ campaignId: c.id, adGroupId, by: m.bidsSuppressedBy! })
    }
  }
  if (out.cleared.length || out.left.length) logger.info('[stop-truth] marks of a stop on campaigns that no stop can lower', { cleared: out.cleared, left: out.left })
  return out
}

/**
 * Has this stop asked Amazon for a low bid here? Then its mark is no wrong one, also when no bid reads low: the answer may be lost, and Amazon has the low bid.
 * Its owner asks again, and gives every bid back.
 */
async function sentLow(groups: ReadonlyArray<{ id: string; targets: ReadonlyArray<{ id: string }> }>, m: { bidsSuppressedAt: Date | null; bidsSuppressedBy: string | null; bidsSuppressedFloorCents: number | null }): Promise<boolean> {
  const rows = await prisma.adMutation.findMany({
    where: { entityId: { in: groups.flatMap((g) => [g.id, ...g.targets.map((t) => t.id)]) }, field: { in: ['bid', 'defaultBid'] }, actor: m.bidsSuppressedBy, createdAt: { gte: new Date(m.bidsSuppressedAt!.getTime() - 60_000) } }, select: { intendedValue: true, state: true, attempts: true },
  })
  // On its way, or tried at Amazon. What the write gate held back on its only try never left.
  return rows.some((r) => Number(r.intendedValue) <= (m.bidsSuppressedFloorCents ?? 2) && (r.state === 'PENDING' || r.state === 'IN_FLIGHT' || r.attempts > (r.state === 'CANCELLED' ? 1 : 0)))
}

/** One mark, as it was read: a stop that came since keeps its own. With it go the memories that name the very bid of their row. */
async function clear(campaignId: string, adGroupId: string | null, m: { bidsSuppressedAt: Date | null; bidsSuppressedBy: string | null; bidsSuppressedFloorCents: number | null }): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const as = { bidsSuppressedAt: m.bidsSuppressedAt, bidsSuppressedBy: m.bidsSuppressedBy }
    const { count } = adGroupId ? await tx.adGroup.updateMany({ where: { id: adGroupId, ...as }, data: NO_MARK }) : await tx.campaign.updateMany({ where: { id: campaignId, ...as }, data: NO_MARK })
    if (!count) return false
    // An ad group that is stopped alone keeps its own memories.
    const groups = await tx.adGroup.findMany({ where: { campaignId, ...(adGroupId ? { id: adGroupId } : { bidsSuppressedAt: null }) }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true, targets: { where: { suppressedFromBidCents: { not: null } }, select: { id: true, bidCents: true, suppressedFromBidCents: true } } } })
    for (const g of groups) {
      if (g.suppressedFromBidCents === g.defaultBidCents) await tx.adGroup.updateMany({ where: { id: g.id, defaultBidCents: g.defaultBidCents, suppressedFromBidCents: g.defaultBidCents }, data: { suppressedFromBidCents: null } })
      for (const t of g.targets) if (t.suppressedFromBidCents === t.bidCents) await tx.adTarget.updateMany({ where: { id: t.id, bidCents: t.bidCents, suppressedFromBidCents: t.bidCents }, data: { suppressedFromBidCents: null } })
    }
    if (!adGroupId) await tx.bidHold.updateMany({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, endedAt: null, by: { startsWith: ENGINE } }, data: { endedAt: new Date(), endedBy: FALSE_STOP_ACTOR } })
    await tx.advertisingActionLog.create({
      data: {
        actionType: 'custom_event', entityType: 'CAMPAIGN', entityId: campaignId, userId: FALSE_STOP_ACTOR, amazonResponseStatus: 'SUCCESS',
        payloadBefore: { stoppedBy: m.bidsSuppressedBy, since: m.bidsSuppressedAt?.toISOString() ?? null, floorCents: m.bidsSuppressedFloorCents, ...(adGroupId ? { adGroupId } : {}) }, payloadAfter: { note: FALSE_STOP_NOTE },
      },
    })
    return true
  })
}

/** For the line of the job; '' when there was none. */
export const falseStopsLine = (r: FalseStops): string => [r.cleared.length && `false stops cleared: ${r.cleared.length}`, r.left.length && `false stops left: ${r.left.length} (${[...new Set(r.left.map((l) => l.why))].join(', ')})`].filter(Boolean).join('; ')
