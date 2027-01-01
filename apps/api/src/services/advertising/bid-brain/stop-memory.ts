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
import { fullLanes, holderOf, lanesMemory, lanesTried, lanesWaited, readSavedLanes, savedLanes, stopMemoryOwed, type Holder, type Placement, type SavedLane } from './stop-recipe.js'
import type { AdsActor } from '../ads-mutation.service.js'

type Lane = Placement & { before?: number; wish?: true }
const plain = (lanes: readonly Lane[]) => lanes.map((l) => ({ placement: l.placement, percentage: l.percentage, ...(l.before == null ? {} : { before: l.before }), ...(l.wish ? { wish: l.wish } : {}) })) as Prisma.InputJsonArray
/** Every managed lane (one not listed at 0), with what each was before a person set it, and with what it is now (`left`) where the way back waits. */
const waiting = (saved: readonly Lane[], live: readonly Placement[], more: Pick<SavedLane, 'refused' | 'closed' | 'owed' | 'held'> & { since?: string; gone?: string } = {}) =>
  fullLanes(saved).map((l) => ({ ...plain([{ ...l, before: saved.find((s) => s.placement === l.placement)?.before, wish: saved.find((s) => s.placement === l.placement)?.wish }])[0] as object, left: live.find((x) => x.placement === l.placement)?.percentage ?? 0, ...more })) as unknown as Prisma.InputJsonArray

/** Since when the stop held them, and that Amazon has had its 0 % (stop-places.ts): it stays while the way back waits, for the hour that is right then. */
const sinceOf = (raw: unknown): { since?: string; gone?: string; held?: Holder } => {
  const l = Array.isArray(raw) ? (raw as Array<{ since?: string; gone?: string } | null>).find((x) => typeof x?.since === 'string') : null
  return { ...(l ? { since: l.since!, ...(l.gone ? { gone: l.gone } : {}) } : {}), ...heldBy(raw) }
}
/** The brain's own note of what keeps these lanes at 0, a stop or a Min-bid hour of the plan: where a person pins the places since, only a stop's come back past the pin. */
const heldBy = (raw: unknown): { held?: Holder } => { const held = holderOf(raw); return held ? { held } : {} }
const noted = (lanes: readonly Lane[], by: { held?: Holder }) => plain(lanes).map((l) => ({ ...(l as object), ...by })) as unknown as Prisma.InputJsonArray
/** As long as a bid that Amazon refused for good waits before it is asked again (low-bid-memory.ts), and as often. */
const AFTER_REFUSAL_MS = 6 * 60 * 60_000, MOST_REFUSALS = 2
const refusals = (raw: unknown): NonNullable<SavedLane['refused']> | null => (Array.isArray(raw) ? (raw as SavedLane[]).find((l) => l?.refused)?.refused ?? null : null)
/** Amazon refused these saved lanes for good: 'later', hours have to pass before they are asked for again; 'over', nobody asks by himself any more. */
export function lanesRest(raw: unknown, now: Date = new Date()): 'later' | 'over' | null {
  const no = refusals(raw)
  return !no ? null : now.getTime() - new Date(no.at).getTime() < AFTER_REFUSAL_MS ? 'later' : no.times >= MOST_REFUSALS ? 'over' : null
}

/** Save the lanes live when the stop began, unless a memory is kept already. True: saved now. `held`: what sets them to 0 (holderOf). */
export async function rememberLanes(campaignId: string, lanes: readonly Placement[], held?: Holder): Promise<boolean> {
  const { count } = await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromPlacements: { equals: Prisma.DbNull } }, data: { suppressedFromPlacements: noted(lanes, held ? { held } : {}) } })
  if (count) return true
  // A new stop over a give-back that waited for a person's change: what they set meanwhile is what comes back.
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  if (lanesWaited(raw) || refusals(raw)) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: noted(savedLanes(raw, lanes)!, held ? { held } : heldBy(raw)) } })
  return false
}
/** Another one keeps the lanes at 0 now: a stop that came over a Min-bid hour, or the hour that is left when the stop has ended. */
export async function noteHolder(campaignId: string, held: Holder): Promise<void> {
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  if (!Array.isArray(raw) || holderOf(raw) === held) return
  await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromPlacements: { equals: raw as Prisma.InputJsonValue } }, data: { suppressedFromPlacements: (raw as unknown as SavedLane[]).map((l) => ({ ...l, held })) as unknown as Prisma.InputJsonArray } })
}

/** A closed campaign is told to a person after this. */
const TELL_CLOSED_MS = 24 * 60 * 60_000
const closedOf = (raw: unknown): SavedLane['closed'] | null => (Array.isArray(raw) ? (raw as SavedLane[]).find((l) => l?.closed)?.closed ?? null : null)
/** The way back met something closed: the lanes wait, since when they did first. */
async function lanesClosed(campaignId: string, raw: unknown, live: readonly Placement[], now: Date): Promise<void> {
  await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: waiting(savedLanes(raw, live)!, live, { ...sinceOf(raw), closed: closedOf(raw) ?? { since: now.toISOString() } }) } })
}
/**
 * Asked before lanes that met something closed are tried again: is it still closed? The gate is only asked, so a campaign that
 * stays closed costs a question every quarter of an hour, and not a refused write and a line in the log. After a day a person is told.
 */
export async function lanesStillClosed(c: { id: string; name: string; marketplace: string | null; suppressedFromPlacements: unknown }, actor: AdsActor, now: Date = new Date()): Promise<boolean> {
  const closed = closedOf(c.suppressedFromPlacements)
  if (!closed) return false
  const { checkAdsWriteGate } = await import('../ads-write-gate.js')
  const gate = await checkAdsWriteGate({ marketplace: c.marketplace, campaignId: c.id, payloadValueCents: 0, dimension: 'placement', manual: false, actor, givesBack: true })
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

/** The way back waits for a person's change of a place: the memory stays, with what each lane is now. `owed`: nobody has asked Amazon for it yet. */
export async function lanesWait(campaignId: string, live: readonly Placement[], owed = false): Promise<void> {
  const raw = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
  const saved = savedLanes(raw, live)
  if (saved) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: waiting(saved, live, { ...sinceOf(raw), ...(owed ? { owed: true } : {}) }) } })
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
  const held = { held: lanesMemory(c!.suppressedFromPlacements)!.of }
  if (theirs.length) {
    await save(waiting(saved.map((l) => ({ placement: l.placement, percentage: l.before ?? l.percentage })), live, { ...sinceOf(c!.suppressedFromPlacements), ...held }))
    await tell('ads_wish_refused', 'A placement set during a stop was refused: the one from before the stop comes back', `${theirs.map((l) => `${c!.name} · ${wordOf(l)}: ${l.percentage} % refused, ${l.before} % comes back`).join('\n')}\nWhy: ${why}`, campaignId)
    return true
  }
  const refused = { times: (refusals(c!.suppressedFromPlacements)?.times ?? 0) + 1, at: now.toISOString() }
  if (refused.times < MOST_REFUSALS) { await save(waiting(saved, live, { ...sinceOf(c!.suppressedFromPlacements), refused, ...held })); return true }
  await save(plain(saved).map((l) => ({ ...(l as object), ...sinceOf(c!.suppressedFromPlacements), refused })) as unknown as Prisma.InputJsonArray)
  if (refused.times === MOST_REFUSALS) {
    await tell('ads_places_refused', 'Amazon refuses the placements from before a stop: they stay as they are', `${c!.name}: ${saved.filter((l) => l.percentage > 0).map((l) => `${wordOf(l)} ${l.percentage} %`).join(', ')} did not come back; now ${saved.map((l) => `${wordOf(l)} ${live.find((x) => x.placement === l.placement)?.percentage ?? 0} %`).join(', ')}. Set them by hand on the page of the campaign.\nAmazon says: ${why}`, campaignId)
  }
  return true
}
export async function tell(type: string, title: string, body: string, campaignId: string): Promise<void> {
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
  const next = [...saved.filter((l) => !wish.some((w) => w.placement === l.placement)), ...wish.map((w) => ({ ...w, before: was(w.placement), wish: true as const }))]
  await prisma.campaign.updateMany({ where: { id: campaignId, NOT: { suppressedFromPlacements: { equals: Prisma.DbNull } } }, data: { suppressedFromPlacements: noted(next, heldBy(raw)) } })
}

/** Is a person's change of the bidding strategy on its way? Nexus shows it already, and it may still be stopped: nothing is concluded from it. */
export async function strategyWaitsForPerson(campaignId: string): Promise<boolean> {
  const { personsChangeWaits } = await import('../ads-mutation.service.js')
  return (await personsChangeWaits(prisma, 'CAMPAIGN', campaignId, ['biddingStrategy'])).size > 0
}

/** The lanes are back (or kept by the Owner): the memory goes. */
export async function forgetLanes(campaignId: string, known?: unknown): Promise<void> {
  await prisma.campaign.updateMany({ where: { id: campaignId, ...(known == null ? { NOT: { suppressedFromPlacements: { equals: Prisma.DbNull } } } : { suppressedFromPlacements: { equals: known as Prisma.InputJsonValue } }) }, data: { suppressedFromPlacements: Prisma.DbNull } })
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
export async function giveBackStopMemory(campaignId: string, write: { actor: AdsActor; reason: string; changeSetId?: string | null; manual?: boolean; confirmOwnLimits?: boolean; lanes?: boolean | 'keep'; /** The places alone: the brain gives the bidding strategy back itself. */ placesOnly?: boolean }): Promise<{ sent: number; given: string[]; refused: string[]; owed: boolean; /** Amazon was busy, or gave no answer. */ busy?: boolean; /** A stop still holds the campaign: its places come back when it ends (stop-places.ts). */ waits?: boolean }> {
  const c = await prisma.campaign.findFirst({ where: { id: campaignId }, select: { dynamicBidding: true, biddingStrategy: true, suppressedFromPlacements: true, suppressedFromBiddingStrategy: true } })
  const out: Awaited<ReturnType<typeof giveBackStopMemory>> = { sent: 0, given: [], refused: [], owed: false }
  if (!c) return out
  const live = lanesOf(c.dynamicBidding), savedPlacements = readSavedLanes(c.suppressedFromPlacements, live)
  const savedStrategy = c.suppressedFromBiddingStrategy && !write.placesOnly ? String(c.suppressedFromBiddingStrategy) : null
  if (!savedPlacements && !savedStrategy) return out
  const owed = stopMemoryOwed({ placements: live, biddingStrategy: String(c.biddingStrategy), savedPlacements, savedStrategy })
  // Outside of the brain: never while another stop still holds the campaign, and the number that is right now (stop-places.ts).
  const { allPlaces, placeStopOf, placesRightNow, rememberBeforeZero } = await import('../stop-places.js')
  const held = savedPlacements != null && (await placeStopOf(campaignId)) != null
  const target = savedPlacements ? allPlaces(await placesRightNow(campaignId, c.suppressedFromPlacements, live)) : []
  // A stop outside of the brain sets every place to 0 that Amazon names, so all of them count; the brain's sets its own three.
  // Whether Amazon took the 0 % is not known where no yes came: Nexus still shows the percents from before, and Amazon may have the 0. Then all are sent.
  const outside = sinceOf(c.suppressedFromPlacements), unsure = outside.since != null && (outside.gone == null || lanesTried(c.suppressedFromPlacements))
  if (savedPlacements && outside.since) owed.lanes = outside.gone == null || target.some((l) => l.percentage !== (live.find((x) => x.placement === l.placement)?.percentage ?? 0))
  const reason = `${write.reason} — ${outside.since ? 'the percents of the places from before the stop are back' : 'the stop recipe\'s saved settings back'}`.slice(0, 480)
  if (savedPlacements) {
    // The brain has just left it: from now on this stop holds the places as of any other campaign (stop-places.ts), so what waits is read as such at once, not at the next look.
    if (held) { out.owed = true; out.waits = true; if (!outside.since) await rememberBeforeZero(campaignId, live) }
    else if (write.lanes === 'keep' || (owed.lanes && lanesRest(c.suppressedFromPlacements) === 'later')) out.owed ||= owed.lanes
    else if (!owed.lanes || write.lanes === false) await forgetLanes(campaignId, c.suppressedFromPlacements)
    else {
      const { PERSONS_CHANGE, updatePlacementBidding } = await import('../ads-create.service.js')
      const r = await updatePlacementBidding({ campaignId, adjustments: target, placesOf: 'back', resend: unsure, actor: write.actor, reason, changeSetId: write.changeSetId ?? null, manual: write.manual }) as { ok?: boolean; mode?: string; reason?: string; deniedAt?: string; error?: string }
      // Nothing went back: the memory stays until Amazon has said yes. Busy, or without an answer, it waits, and the quarter-hourly finish asks again.
      const no = r.mode !== 'blocked' && r.ok === false
      // The write read what Amazon has, and Nexus's copy says that since: the wait is counted from there, not from the copy before it.
      const now = lanesOf((await prisma.campaign.findUnique({ where: { id: campaignId }, select: { dynamicBidding: true } }))?.dynamicBidding)
      if (no && !finalNo(r.error)) out.busy = true
      if (r.deniedAt === PERSONS_CHANGE) await lanesWait(campaignId, now)
      else if (await lanesRefused(campaignId, now, r)) { /* asked for again by the quarter-hourly finish, or over */ }
      else if (r.mode === 'blocked' && r.deniedAt && !gateSaysNo(r.deniedAt)) await lanesClosed(campaignId, c.suppressedFromPlacements, now, new Date())
      // Refused by a limit now: no longer one that only waits, so the next restore asks, not every quarter of an hour.
      else if (no) await lanesWait(campaignId, now)
      else if (r.mode === 'blocked' && lanesWaited(c.suppressedFromPlacements)) await prisma.campaign.updateMany({ where: { id: campaignId }, data: { suppressedFromPlacements: plain(savedLanes(c.suppressedFromPlacements, now)!).map((l) => ({ ...(l as object), ...outside })) as unknown as Prisma.InputJsonArray } })
      if (r.mode !== 'blocked' && !no) { out.sent++; out.given.push('the placements it set to 0 %'); await forgetLanes(campaignId, c.suppressedFromPlacements) } else { out.refused.push(r.reason ?? r.error ?? 'placements refused'); out.owed = true }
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
