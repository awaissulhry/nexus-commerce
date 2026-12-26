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
 *   refused   the way back to a place a person set since the stop began: what comes back is that place from before the stop
 *             (lanesRefused), as with a bid (refused-wish.ts). Refused by Amazon for good without that: asked once more hours later,
 *             then a person is told, and only a later stop's end asks again (lanesRest)
 *   closed    the way back met a closed campaign, a connection that is off or halted ads: nobody said anything about the places.
 *             They wait, and go on by themselves when it is open again; after a day a person is told, once (lanesClosed)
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
import { finalNo } from '../low-bid-memory.js'
import { gateSaysNo } from '../refused-wish.js'
import { fullLanes, lanesWaited, readSavedLanes, savedLanes, stopMemoryOwed, type Placement, type SavedLane } from './stop-recipe.js'
import type { AdsActor } from '../ads-mutation.service.js'

type Lane = Placement & { before?: number }
const plain = (lanes: readonly Lane[]) => lanes.map((l) => ({ placement: l.placement, percentage: l.percentage, ...(l.before == null ? {} : { before: l.before }) })) as Prisma.InputJsonArray
/** Every managed lane (one not listed at 0), with what each was before a person set it, and with what it is now (`left`) where the way back waits. */
const waiting = (saved: readonly Lane[], live: readonly Placement[], more: Pick<SavedLane, 'refused' | 'closed'> = {}) =>
  fullLanes(saved).map((l) => ({ ...plain([{ ...l, before: saved.find((s) => s.placement === l.placement)?.before }])[0] as object, left: live.find((x) => x.placement === l.placement)?.percentage ?? 0, ...more })) as unknown as Prisma.InputJsonArray

/** As long as a bid that Amazon refused for good waits before it is asked again (low-bid-memory.ts), and as often. */
const AFTER_REFUSAL_MS = 6 * 60 * 60_000, MOST_REFUSALS = 2
const refusals = (raw: unknown): NonNullable<SavedLane['refused']> | null => (Array.isArray(raw) ? (raw as SavedLane[]).find((l) => l?.refused)?.refused ?? null : null)
/** Amazon refused these saved lanes for good: 'later', hours have to pass before they are asked for again; 'over', nobody asks by himself any more. */
export function lanesRest(raw: unknown, now: Date = new Date()): 'later' | 'over' | null {
  const no = refusals(raw)
  return !no ? null : now.getTime() - new Date(no.at).getTime() < AFTER_REFUSAL_MS ? 'later' : no.times >= MOST_REFUSALS ? 'over' : null
}

/** Save the lanes live when the stop began, unless a memory is kept already. True: saved now. */
export async function rememberLanes(campaignId: string, lanes: readonly Placement[]): Promise<boolean> {
  const { count } = await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromPlacements: { equals: Prisma.DbNull } }, data: { suppressedFromPlacements: plain(lanes) } })
  if (count) return true
  // A new stop over a give-back that waited for a person's change: what they set meanwhile is what comes back.
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  if (lanesWaited(raw) || refusals(raw)) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: plain(savedLanes(raw, lanes)!) } })
  return false
}

/** A closed campaign is told to a person after this. */
const TELL_CLOSED_MS = 24 * 60 * 60_000
const closedOf = (raw: unknown): SavedLane['closed'] | null => (Array.isArray(raw) ? (raw as SavedLane[]).find((l) => l?.closed)?.closed ?? null : null)
/** The way back met something closed: the lanes wait, since when they did first. */
async function lanesClosed(campaignId: string, raw: unknown, live: readonly Placement[], now: Date): Promise<void> {
  await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: waiting(savedLanes(raw, live)!, live, { closed: closedOf(raw) ?? { since: now.toISOString() } }) } })
}
/**
 * Asked before lanes that met something closed are tried again: is it still closed? The gate is only asked, so a campaign that
 * stays closed costs a question every quarter of an hour, and not a refused write and a line in the log. After a day a person is told.
 */
export async function lanesStillClosed(c: { id: string; name: string; marketplace: string | null; suppressedFromPlacements: unknown }, actor: AdsActor, now: Date = new Date()): Promise<boolean> {
  const closed = closedOf(c.suppressedFromPlacements)
  if (!closed) return false
  const { checkAdsWriteGate } = await import('../ads-write-gate.js')
  const gate = await checkAdsWriteGate({ marketplace: c.marketplace, campaignId: c.id, payloadValueCents: 0, dimension: 'placement', manual: false, actor })
  if (gate.allowed !== false || gateSaysNo(gate.deniedAt)) return false
  if (!closed.told && now.getTime() - new Date(closed.since).getTime() >= TELL_CLOSED_MS) {
    await prisma.campaign.updateMany({ where: { id: c.id }, data: { suppressedFromPlacements: (c.suppressedFromPlacements as SavedLane[]).map((l) => ({ ...l, closed: { ...closed, told: true } })) as unknown as Prisma.InputJsonArray } })
    const saved = savedLanes(c.suppressedFromPlacements) ?? []
    await tell('ads_places_waiting', 'Placements from before a stop still wait', `${c.name}: ${saved.filter((l) => l.percentage > 0).map((l) => `${wordOf(l)} ${l.percentage} %`).join(', ')} could not come back since ${closed.since.slice(0, 16).replace('T', ' ')} UTC. They come back by themselves when it is open again.\nWhy: ${gate.reason.slice(0, 300)}`, c.id)
  }
  return true
}

/** The same of a campaign, for a writer that does not hold its row. */
export const lanesRestOf = async (campaignId: string): Promise<'later' | 'over' | null> =>
  lanesRest((await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements)

/** The way back waits for a person's change of a place: the memory stays, with what each lane is now. */
export async function lanesWait(campaignId: string, live: readonly Placement[]): Promise<void> {
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  const saved = savedLanes(raw, live)
  if (saved) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: waiting(saved, live) } })
}

/**
 * The way back of the places was refused. Where a person had set one of them since the stop began, that place from before the stop
 * comes back instead. Else, when Amazon refused them for good, they are asked for once more, hours later; then a person is told
 * and nobody asks any more. Both without anybody (`left`: ads-low-bid-watch.service.ts settingsThatGaveWay). A refusal that says
 * nothing of the places (Amazon is busy, ads are halted, the campaign is closed) changes nothing. True: what is asked for, or when, has changed.
 */
export async function lanesRefused(campaignId: string, live: readonly Placement[], answer: { mode?: string; ok?: boolean; deniedAt?: string; reason?: string; error?: string }, now: Date = new Date()): Promise<boolean> {
  const byAmazon = answer.mode !== 'blocked' && answer.ok === false && finalNo(answer.error)
  if (!byAmazon && !(answer.mode === 'blocked' && gateSaysNo(answer.deniedAt))) return false
  const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { name: true, suppressedFromPlacements: true } })
  const saved = savedLanes(c?.suppressedFromPlacements, live), theirs = saved?.filter((l) => l.before != null && l.before !== l.percentage) ?? []
  if (!saved || !(theirs.length || byAmazon)) return false
  const save = (data: Prisma.InputJsonArray) => prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: data } }), why = (answer.reason ?? answer.error ?? 'refused').slice(0, 300)
  if (theirs.length) {
    await save(waiting(saved.map((l) => ({ placement: l.placement, percentage: l.before ?? l.percentage })), live))
    await tell('ads_wish_refused', 'A placement set during a stop was refused: the one from before the stop comes back', `${theirs.map((l) => `${c!.name} · ${wordOf(l)}: ${l.percentage} % refused, ${l.before} % comes back`).join('\n')}\nWhy: ${why}`, campaignId)
    return true
  }
  const refused = { times: (refusals(c!.suppressedFromPlacements)?.times ?? 0) + 1, at: now.toISOString() }
  if (refused.times < MOST_REFUSALS) { await save(waiting(saved, live, { refused })); return true }
  await save(plain(saved).map((l) => ({ ...(l as object), refused })) as unknown as Prisma.InputJsonArray)
  if (refused.times === MOST_REFUSALS) {
    await tell('ads_places_refused', 'Amazon refuses the placements from before a stop: they stay as they are', `${c!.name}: ${saved.filter((l) => l.percentage > 0).map((l) => `${wordOf(l)} ${l.percentage} %`).join(', ')} did not come back; now ${saved.map((l) => `${wordOf(l)} ${live.find((x) => x.placement === l.placement)?.percentage ?? 0} %`).join(', ')}. Set them by hand on the page of the campaign.\nAmazon says: ${why}`, campaignId)
  }
  return true
}
async function tell(type: string, title: string, body: string, campaignId: string): Promise<void> {
  const { notifyAutomation } = await import('../ads-automation-notify.service.js')
  await notifyAutomation({ type, severity: 'warn', title, body, href: '/marketing/ads/campaigns', meta: { campaignIds: [campaignId] } }).catch(() => 0)
}
const wordOf = (l: Placement): string => WORDS[l.placement] ?? l.placement
const WORDS: Readonly<Record<string, string>> = { PLACEMENT_TOP: 'top of search', PLACEMENT_REST_OF_SEARCH: 'rest of search', PLACEMENT_PRODUCT_PAGE: 'product pages' }
/**
 * A person set places while a stop holds the campaign's at 0 %, or their wish from before the stop arrived now: it is what comes
 * back after the stop. The next look of the stop sets them to 0 % again. The other places come back as they were. Nothing for a
 * campaign without such a memory.
 */
export async function rememberWish(campaignId: string, wish: readonly Placement[]): Promise<void> {
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  // A way back that waits already takes a place that moved for the person's (readSavedLanes).
  const saved = lanesWaited(raw) || !wish.length ? null : savedLanes(raw)
  if (!saved) return
  const was = (p: string) => { const l = saved.find((x) => x.placement === p); return l?.before ?? l?.percentage ?? 0 }
  const next = [...saved.filter((l) => !wish.some((w) => w.placement === l.placement)), ...wish.map((w) => ({ ...w, before: was(w.placement) }))]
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
    if (write.lanes === 'keep' || (owed.lanes && lanesRest(c.suppressedFromPlacements) === 'later')) out.owed ||= owed.lanes
    else if (!owed.lanes || write.lanes === false) await forgetLanes(campaignId)
    else {
      const { PERSONS_CHANGE, updatePlacementBidding } = await import('../ads-create.service.js')
      const r = await updatePlacementBidding({ campaignId, adjustments: fullLanes(savedPlacements), actor: write.actor, reason, changeSetId: write.changeSetId ?? null, manual: write.manual }) as { ok?: boolean; mode?: string; reason?: string; deniedAt?: string; error?: string }
      // Amazon's last word: nothing went back, so the memory stays. (Busy, it is sent again by the sweep of failed writes.)
      const no = r.mode !== 'blocked' && r.ok === false && finalNo(r.error)
      if (r.deniedAt === PERSONS_CHANGE) await lanesWait(campaignId, live)
      else if (await lanesRefused(campaignId, live, r)) { /* asked for again by the quarter-hourly finish, or over */ }
      else if (r.mode === 'blocked' && r.deniedAt && !gateSaysNo(r.deniedAt)) await lanesClosed(campaignId, c.suppressedFromPlacements, live, new Date())
      // Refused by a limit now: no longer one that only waits, so the next restore asks, not every quarter of an hour.
      else if (r.mode === 'blocked' && lanesWaited(c.suppressedFromPlacements)) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: plain(savedLanes(c.suppressedFromPlacements, live)!) } })
      if (r.mode !== 'blocked' && !no) { out.sent++; out.given.push('the placements it set to 0 %'); await forgetLanes(campaignId) } else { out.refused.push(r.reason ?? r.error ?? 'placements refused'); out.owed = true }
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
