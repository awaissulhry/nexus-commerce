/**
 * ONE BRAIN AB-2 — the stop recipe's memory on a campaign the bid brain owns (stop-recipe.ts), kept beside the keywords'
 * own (`AdTarget.suppressedFromBidCents`): the placement % live when a stop began (`Campaign.suppressedFromPlacements`)
 * and the bidding strategy it switched from (`Campaign.suppressedFromBiddingStrategy`).
 *
 *   remember  before the write that zeroes the lanes or switches the strategy (a run cut off between the two leaves the
 *             memory and nothing else); never over an older memory — that one is the campaign before the stop
 *   forget    once the give-back was written (or nothing was left to give back, or the Owner's lock keeps the lever). Also
 *             when the write it was for was refused: nothing was zeroed or switched, and what was saved may be the value of a
 *             person's change that waited and that they stopped
 *   wait      a give-back that gave way to a person's change of a place keeps the whole memory, and what each lane was then:
 *             one the person changed is theirs afterwards (readSavedLanes)
 *
 * And the anti-flap count: the brain's strategy switches of a campaign this UTC day, read from the action log its
 * campaign write leaves (actor automation:bid-brain, AD_BIDDING_STRATEGY_UPDATE).
 *
 * The rollback (giveBackStopMemory): when the brain no longer runs the campaign — op shadow, give-back, op live over an old
 * memory, and every restore of a stop's owner on a campaign the brain does not own (the server switch off, a product that
 * left the brain) — the saved lanes and strategy go back, as the one who hands it back, and the memory is cleared.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { BRAIN_ACTOR } from './live.js'
import { fullLanes, lanesWaited, readSavedLanes, stopMemoryOwed, type Placement } from './stop-recipe.js'
import type { AdsActor } from '../ads-mutation.service.js'

const plain = (lanes: readonly Placement[]) => lanes.map((l) => ({ placement: l.placement, percentage: l.percentage })) as Prisma.InputJsonArray

/** Save the lanes live when the stop began, unless a memory is kept already. True: saved now. */
export async function rememberLanes(campaignId: string, lanes: readonly Placement[]): Promise<boolean> {
  const { count } = await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromPlacements: { equals: Prisma.DbNull } }, data: { suppressedFromPlacements: plain(lanes) } })
  if (count) return true
  // A new stop over a give-back that waited for a person's change: what they set meanwhile is what comes back.
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  if (lanesWaited(raw)) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: plain(readSavedLanes(raw, lanes)!) } })
  return false
}

/** The way back waits for a person's change of a place: the memory stays, with what each lane is now. */
export async function lanesWait(campaignId: string, live: readonly Placement[]): Promise<void> {
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  const saved = readSavedLanes(raw, live)
  if (!saved) return
  const now = (p: string) => live.find((l) => l.placement === p)?.percentage ?? 0
  await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: fullLanes(saved).map((l) => ({ ...l, left: now(l.placement) })) as unknown as Prisma.InputJsonArray } })
}
/**
 * A person set places while a stop holds the campaign's at 0 %, or their wish from before the stop arrived now: it is what comes
 * back after the stop. The next look of the stop sets them to 0 % again. The other places come back as they were. Nothing for a
 * campaign without such a memory.
 */
export async function rememberWish(campaignId: string, wish: readonly Placement[]): Promise<void> {
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  // A way back that waits already takes a place that moved for the person's (readSavedLanes).
  const saved = lanesWaited(raw) || !wish.length ? null : readSavedLanes(raw)
  if (!saved) return
  const next = [...saved.filter((l) => !wish.some((w) => w.placement === l.placement)), ...wish]
  await prisma.campaign.updateMany({ where: { id: campaignId, NOT: { suppressedFromPlacements: { equals: Prisma.DbNull } } }, data: { suppressedFromPlacements: plain(next) } })
}

/** Is a person's change of the bidding strategy on its way? Nexus shows it already, and it may still be stopped: nothing is concluded from it. */
export async function strategyWaitsForPerson(campaignId: string): Promise<boolean> {
  const { personsChangeWaits } = await import('../ads-mutation.service.js')
  return (await personsChangeWaits(prisma, 'CAMPAIGN', campaignId, ['biddingStrategy'])).size > 0
}

/** The lanes are back (or kept by the Owner): the memory goes. */
export async function forgetLanes(campaignId: string): Promise<void> {
  await prisma.campaign.updateMany({ where: { id: campaignId, NOT: { suppressedFromPlacements: { equals: Prisma.DbNull } } }, data: { suppressedFromPlacements: Prisma.DbNull } })
}

/** Save the strategy the stop switches from, unless a memory is kept already. True: saved now. */
export async function rememberStrategy(campaignId: string, strategy: string): Promise<boolean> {
  return (await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromBiddingStrategy: null }, data: { suppressedFromBiddingStrategy: strategy as never } })).count > 0
}

/** The strategy is back (or kept by the Owner, or changed by someone during the stop): the memory goes. */
export async function forgetStrategy(campaignId: string): Promise<void> {
  await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromBiddingStrategy: { not: null } }, data: { suppressedFromBiddingStrategy: null } })
}

const utcMidnight = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/** Each campaign's bidding-strategy switches by the brain since 00:00 UTC of `now` (campaigns with none are absent). */
export async function strategySwitchesToday(campaignIds: readonly string[], now: Date): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!campaignIds.length) return out
  const rows = await prisma.advertisingActionLog.groupBy({
    by: ['entityId'],
    where: { entityType: 'CAMPAIGN', entityId: { in: [...campaignIds] }, actionType: 'AD_BIDDING_STRATEGY_UPDATE', userId: BRAIN_ACTOR, createdAt: { gte: utcMidnight(now) } },
    _count: { _all: true },
  })
  for (const r of rows) out.set(r.entityId, r._count._all)
  return out
}

/** Campaign.dynamicBidding.placementBidding as stored. */
const lanesOf = (dynamicBidding: unknown): Placement[] => {
  const list = ((dynamicBidding ?? {}) as { placementBidding?: unknown }).placementBidding
  return (Array.isArray(list) ? list : []).flatMap((p) => (typeof (p as Placement)?.placement === 'string' && Number.isFinite(Number((p as Placement).percentage)) ? [{ placement: (p as Placement).placement, percentage: Number((p as Placement).percentage) }] : []))
}

/**
 * AB-2 — the rollback: put back what a stop's memory still owes the campaign — the saved lanes (one placement write) and
 * the saved strategy (the campaign write, while the campaign still runs on the stop's down only) — as `write.actor`, and
 * clear each memory once it is back (or owes nothing: settled, or changed by someone since). A refused write keeps its
 * memory, so the next restore tries again. `lanes`: false — a give-back put the LIVE-time placements back itself, so the
 * saved lanes are only cleared; 'keep' — that give-back's placement write was refused, so they stay (owed) for the next
 * try. Answers what was sent (`given`, in words) and refused, and whether anything is still owed.
 */
export async function giveBackStopMemory(campaignId: string, write: { actor: AdsActor; reason: string; changeSetId?: string | null; manual?: boolean; confirmOwnLimits?: boolean; lanes?: boolean | 'keep' }): Promise<{ sent: number; given: string[]; refused: string[]; owed: boolean }> {
  const c = await prisma.campaign.findFirst({ where: { id: campaignId }, select: { dynamicBidding: true, biddingStrategy: true, suppressedFromPlacements: true, suppressedFromBiddingStrategy: true } })
  const out = { sent: 0, given: [] as string[], refused: [] as string[], owed: false }
  if (!c) return out
  const live = lanesOf(c.dynamicBidding), savedPlacements = readSavedLanes(c.suppressedFromPlacements, live)
  const savedStrategy = c.suppressedFromBiddingStrategy ? String(c.suppressedFromBiddingStrategy) : null
  if (!savedPlacements && !savedStrategy) return out
  const owed = stopMemoryOwed({ placements: live, biddingStrategy: String(c.biddingStrategy), savedPlacements, savedStrategy })
  const reason = `${write.reason} — the stop recipe's saved settings back`.slice(0, 480)
  if (savedPlacements) {
    if (write.lanes === 'keep') out.owed ||= owed.lanes
    else if (!owed.lanes || write.lanes === false) await forgetLanes(campaignId)
    else {
      const { PERSONS_CHANGE, updatePlacementBidding } = await import('../ads-create.service.js')
      const r = await updatePlacementBidding({ campaignId, adjustments: fullLanes(savedPlacements), actor: write.actor, reason, changeSetId: write.changeSetId ?? null, manual: write.manual }) as { mode?: string; reason?: string; deniedAt?: string }
      if (r.deniedAt === PERSONS_CHANGE) await lanesWait(campaignId, live)
      // Refused by a limit now: no longer one that only waits, so the next restore asks, not every quarter of an hour.
      else if (r.mode === 'blocked' && lanesWaited(c.suppressedFromPlacements)) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: plain(savedPlacements) } })
      if (r.mode !== 'blocked') { out.sent++; out.given.push('the placements it set to 0 %'); await forgetLanes(campaignId) } else { out.refused.push(r.reason ?? 'placements refused'); out.owed = true }
    }
  }
  if (savedStrategy) {
    if (!owed.strategy && (await strategyWaitsForPerson(campaignId))) out.owed = true
    else if (!owed.strategy) await forgetStrategy(campaignId)
    else {
      // The gate asked before Nexus's copy changes (as live-writer.ts asks it): a refusal changes nothing and keeps the memory.
      const { updateCampaignWithSync } = await import('../ads-mutation.service.js')
      const r = await updateCampaignWithSync({ campaignId, patch: { biddingStrategy: savedStrategy as 'LEGACY_FOR_SALES' | 'AUTO_FOR_SALES' | 'MANUAL' }, actor: write.actor, reason, changeSetId: write.changeSetId ?? null, manual: write.manual, confirmOwnLimits: write.confirmOwnLimits, applyImmediately: true, askGate: true })
      if (r.ok) { out.sent += r.outboundQueueId ? 1 : 0; out.given.push(`the bidding strategy (${savedStrategy === 'AUTO_FOR_SALES' ? 'up and down' : savedStrategy})`); await forgetStrategy(campaignId) } else { out.refused.push(r.error ?? 'bidding strategy refused'); out.owed = true }
    }
  }
  return out
}

/** AB-2 — a stop's memory on a campaign that is not given back yet: what it still owes, in words (null: nothing owed). */
export function owedWords(owed: { lanes: boolean; strategy: boolean }, savedStrategy: string | null): string | null {
  const parts = [owed.lanes ? 'the placements it set to 0 %' : '', owed.strategy ? `the bidding strategy it switched to down only (${savedStrategy === 'AUTO_FOR_SALES' ? 'up and down' : savedStrategy} saved)` : ''].filter(Boolean)
  return parts.length ? `a stop's saved settings are still owed: ${parts.join(' and ')}` : null
}
