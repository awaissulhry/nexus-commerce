/**
 * A keyword, a target or an ad group that is made while a stop holds its campaign or its ad group. It went to Amazon with its own bid in the middle of the stop:
 * an engine's stop lowered it at its next run, but under a person's stop it stayed there until the stop ended. Now it starts at the stop's low bid, and its own
 * bid is remembered (`suppressedFromBidCents`), so whoever ends the stop gives it out with all the others.
 *
 * Not on a campaign that the Brain runs: the Brain writes every bid there, lowers this one at its next run and gives it back from its own log. Nor for Sponsored
 * Brands and Display: a stop marks such a campaign, but does not lower its bids and does not give one back, so a new one would stay low for good.
 */
import type { PrismaClient } from '@nexus/database'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { AdsActor } from './ads-mutation.service.js'
import { isStopped } from './normal-bid.js'
import { SPONSORED_PRODUCTS, adProductOf } from '@nexus/shared/ads-ad-product'
import type { BidEntity } from './low-bid-memory.js'

/** What must be read of the campaign and the ad group above it. */
export const STOP_ABOVE = { bidsSuppressedAt: true, bidsSuppressedFloorCents: true, bidsSuppressedBy: true } as const
type Mark = { bidsSuppressedAt?: Date | null; bidsSuppressedFloorCents?: number | null; bidsSuppressedBy?: string | null }
export type CampaignAbove = Mark & { marketplace: string | null; adProduct?: string | null; type?: string | null; costType?: string | null }
const isSbSd = (c: CampaignAbove): boolean => (adProductOf(c) ?? SPONSORED_PRODUCTS) !== SPONSORED_PRODUCTS
/** `cents`: what Amazon gets. `keeps`: its own bid, for the end of the stop; null: that is what it starts with. `stopped`: a stop holds what it goes into. */
export interface Start { cents: number; keeps: number | null; stopped: boolean }

export async function startUnderStop(campaignId: string, campaign: CampaignAbove | null | undefined, group: Mark | null, wantCents: number): Promise<Start> {
  const all = !!campaign && isStopped(campaign), own = !!group && isStopped(group)
  if (!campaign || (!all && !own)) return { cents: wantCents, keeps: null, stopped: false }
  const itself = { cents: wantCents, keeps: null, stopped: true }
  if (isSbSd(campaign)) return itself
  const { brainOwnedCampaignIds } = await import('./bid-brain/live.js')
  if ((await brainOwnedCampaignIds([campaignId])).has(campaignId)) return itself
  const { lowestStopFloor, normaliseFloorCents } = await import('./ads-bid-suppression.service.js'), { amazonMinBidCents } = await import('./ads-mutation.service.js')
  const floors = [...(own ? [normaliseFloorCents(group.bidsSuppressedFloorCents)] : []), ...(all ? [await lowestStopFloor(campaignId, normaliseFloorCents(campaign.bidsSuppressedFloorCents))] : [])]
  // Never under what Amazon takes in this market.
  const low = Math.max(Math.min(...floors), amazonMinBidCents(campaign.marketplace, campaign) ?? 0)
  return wantCents <= low ? itself : { cents: low, keeps: wantCents, stopped: true }
}
/** For the row. */
export const startColumns = (s: Start) => (s.keeps != null ? { suppressedFromBidCents: s.keeps } : {})
/** For the answer, in the words of a bid that waits (ads-mutation.service.ts keptForAfterStop). */
export const keptOf = (s: Start): { keptForAfterStop?: { bidCents: number; nowCents: number } } => (s.keeps != null ? { keptForAfterStop: { bidCents: s.keeps, nowCents: s.cents } } : {})
/** The same before anything is made: a file with new rows, by the campaign or the ad group that each goes into. In the order of `rows`; null: it starts with its own. */
export async function startsOf(db: Pick<PrismaClient, 'campaign' | 'adGroup'>, rows: ReadonlyArray<{ campaignId: string } | { adGroupId: string }>, wantCents: readonly number[]): Promise<Array<{ bidCents: number; nowCents: number } | null>> {
  const ids = (key: 'campaignId' | 'adGroupId') => [...new Set(rows.flatMap((r) => (key in r ? [(r as Record<string, string>)[key]!] : [])))], campaign = { id: true, ...STOP_ABOVE, marketplace: true, adProduct: true, type: true, costType: true, targetingType: true } as const
  const [campaigns, groups] = [ids('campaignId'), ids('adGroupId')], camps = new Map(campaigns.length ? (await db.campaign.findMany({ where: { id: { in: campaigns } }, select: campaign })).map((c) => [c.id, c]) : [])
  const ags = new Map(groups.length ? (await db.adGroup.findMany({ where: { id: { in: groups } }, select: { id: true, ...STOP_ABOVE, campaign: { select: campaign } } })).map((g) => [g.id, g]) : [])
  return Promise.all(rows.map(async (r, i) => {
    const g = 'adGroupId' in r ? ags.get(r.adGroupId) ?? null : null, c = 'campaignId' in r ? camps.get(r.campaignId) : g?.campaign
    return c && !(!g && c.targetingType === 'AUTO') ? keptOf(await startUnderStop(c.id, c, g, wantCents[i]!)).keptForAfterStop ?? null : null
  }))
}

/**
 * The stop can end, or a stop can begin, while Amazon makes it: then it is given its own bid at once, or lowered as the stop had lowered it. Never throws: it is
 * made already. Not landed, it is a bid like every other: the low-bid watch names it.
 */
export async function settleStart(entity: BidEntity, id: string, campaignId: string, start: Start): Promise<void> {
  try {
    const above = { ...STOP_ABOVE, campaign: { select: { ...STOP_ABOVE, marketplace: true, adProduct: true, type: true, costType: true } } } as const
    const g = entity === 'AD_GROUP' ? await prisma.adGroup.findUnique({ where: { id }, select: above }) : (await prisma.adTarget.findUnique({ where: { id }, select: { adGroup: { select: above } } }))?.adGroup
    if (!g?.campaign) return
    const want = start.keeps ?? start.cents, now = await startUnderStop(campaignId, g.campaign, g, want)
    if (now.stopped === start.stopped) return
    const { updateAdGroupWithSync, updateAdTargetWithSync } = await import('./ads-mutation.service.js')
    const write = (cents: number, more: object) => {
      const how = { applyImmediately: true, force: true, allowSbSd: true, ...more } as const
      return entity === 'AD_GROUP' ? updateAdGroupWithSync({ adGroupId: id, patch: { defaultBidCents: cents }, actor: 'automation:low-bid-finish', ...how }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: cents }, actor: 'automation:low-bid-finish', ...how })
    }
    if (start.keeps != null) await write(start.keeps, { lowBid: 'back', reason: 'made while a stop held it: the stop ended', expected: { suppressedFromBidCents: start.keeps } })
    else if (now.keeps != null) await write(now.cents, { actor: ((isStopped(g) ? g : g.campaign).bidsSuppressedBy ?? 'automation:low-bid-finish') as AdsActor, lowBid: 'stop', reason: 'made while a stop began: lowered with the others', remember: { suppressedFromBidCents: now.keeps }, expected: { [entity === 'AD_GROUP' ? 'defaultBidCents' : 'bidCents']: start.cents, suppressedFromBidCents: null } })
  } catch (err) { logger.warn('[start-under-stop] the stop changed while this was made, and its bid could not follow', { entity, id, campaignId, error: err instanceof Error ? err.message : String(err) }) }
}
