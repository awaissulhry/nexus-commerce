/**
 * The percents of the places while a stop holds a whole Sponsored Products campaign.
 *
 * A stop is a very low bid, and Amazon adds the percent of the place to it: 2 cents with +900 % for the top of the search is a click of up to 20 cents. So a
 * stop also sets every percent above 0 to 0, right after the bids, and gives them back when it has ended.
 *
 *   whose stops   the budget and the month limit, the stock, a closed window of a schedule, a rule, a playbook, a person, Claude; also as the second stop
 *                 beside an hour. Not the hours of an hourly plan (a Min-bid hour, a base bid as low as possible): there a person chose the low bid and the
 *                 percents beside it. Not a campaign that the bid brain runs: it does the same by its own recipe (bid-brain/stop-recipe.ts), but for one
 *                 whose places a person pinned: there the brain says whether a stop is on, and the rest happens here (settlePlaces)
 *   the memory    the one the brain has (Campaign.suppressedFromPlacements, bid-brain/stop-memory.ts): what Amazon had before, saved before the first 0 is
 *                 sent, never over an older one, and gone only when Amazon has said yes to the way back
 *   during it     nothing that raises a percent leaves (updatePlacementBidding asks here). What a person sets waits in the memory, as their bid does
 *   the way back  the number that is right now: a person's own; else the percent of the hour, when the hour changed since the stop began; else the one before
 *
 * What the campaign shows decides, not who calls: `settlePlaces` looks whether a stop is in force and does what is missing. The stop and its end ask it at
 * once, and the low-bid watch every quarter of an hour, so a refusal, a busy Amazon, a server that slept or a stop from before this version is finished there.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { Prisma } from '@prisma/client'
import { SPONSORED_PRODUCTS, adProductOf } from '@nexus/shared/ads-ad-product'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { AdsActor } from './ads-mutation.service.js'
import { BRAIN_ACTOR, brainOwnedCampaignIds } from './bid-brain/live.js'
import { fullLanes, holderOf, lanesTried, lanesWaited, savedLanes, type Holder, type Placement } from './bid-brain/stop-recipe.js'
import { STOP_HOLD_KIND } from './bid-brain/facts.js'
import { finalNo } from './low-bid-memory.js'
import { personsWindow } from './person-window.js'

/** The hours a person painted: their low bid stands beside the percents on purpose. A mark without an owner is one of theirs from an old version. */
const HOURS = ['automation:rank-defend-', 'automation:rank-plan-'] as const
export const stopsPlaces = (by: string | null | undefined): boolean => !!by && !HOURS.some((p) => by.startsWith(p))
export const lanesOf = (dynamicBidding: unknown): Placement[] => {
  const list = ((dynamicBidding ?? {}) as { placementBidding?: unknown }).placementBidding
  return (Array.isArray(list) ? list : []).flatMap((p) => (typeof (p as Placement)?.placement === 'string' && Number.isFinite(Number((p as Placement).percentage)) ? [{ placement: (p as Placement).placement, percentage: Number((p as Placement).percentage) }] : []))
}
const highest = (lanes: readonly Placement[]): number => Math.max(0, ...lanes.map((l) => l.percentage))

/** What a saved place also says here: since when the stop holds it, that Amazon has had the 0 % (`gone`), or that it refused it for good (`no`). An older version reads the place and its percent only. */
type Kept = Placement & { before?: number; since?: string; gone?: string; no?: string; held?: Holder; wish?: true }
const keptOf = (raw: unknown): Kept[] => (Array.isArray(raw) ? (raw as Kept[]).filter((l) => typeof l?.placement === 'string') : [])
/** A stop outside of the bid brain holds these places, or its way back still waits. */
export const heldPlaces = (raw: unknown): boolean => keptOf(raw).some((l) => l.since != null)
/** Amazon has had the 0 % of this stop. */
export const zeroArrived = (raw: unknown): boolean => keptOf(raw).some((l) => l.gone != null)

const SELECT = { id: true, pinPlacement: true, name: true, status: true, type: true, adProduct: true, dynamicBidding: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsGiveBackAt: true, suppressedFromPlacements: true } as const
type Row = Prisma.CampaignGetPayload<{ select: typeof SELECT }>

/** Of these campaigns: those whose places a stop holds at 0 % now, and whose stop it is. */
async function stopsOf(rows: ReadonlyArray<Pick<Row, 'id' | 'type' | 'adProduct' | 'bidsSuppressedAt' | 'bidsSuppressedBy'>>, leaving = false): Promise<Map<string, string>> {
  const out = new Map<string, string>(), marked = rows.filter((c) => c.bidsSuppressedAt && (adProductOf(c) ?? SPONSORED_PRODUCTS) === SPONSORED_PRODUCTS)
  if (!marked.length) return out
  const owned = leaving ? new Set<string>() : await brainOwnedCampaignIds(marked.map((c) => c.id)), hours: string[] = []
  for (const c of marked) if (!owned.has(c.id)) { if (stopsPlaces(c.bidsSuppressedBy)) out.set(c.id, c.bidsSuppressedBy!); else hours.push(c.id) }
  // A stop that came on top of an hour is kept beside it (keepSecondStop).
  if (hours.length) for (const h of await prisma.bidHold.findMany({ where: { campaignId: { in: hours }, targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { campaignId: true, by: true } })) if (stopsPlaces(h.by) && !out.has(h.campaignId)) out.set(h.campaignId, h.by)
  return out
}
/** Whose stop holds the places of this campaign at 0 % now; null: none. `leaving`: a campaign that the bid brain still runs is read as if it had left it. */
export async function placeStopOf(campaignId: string, leaving = false): Promise<string | null> {
  const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true, type: true, adProduct: true, bidsSuppressedAt: true, bidsSuppressedBy: true } })
  return c ? (await stopsOf([c], leaving)).get(campaignId) ?? null : null
}
/** What a person reads where the percents of a campaign wait for the end of a stop. */
export const PLACES_AFTER_STOP = 'a stop is on, so the percents of its places stay at 0 % and come back when the stop ends'
/** What the writer of a higher percent hears while a stop is on. */
export const PLACES_WAIT = 'not sent: a stop is on, and a higher percent for a place goes out only when it has ended'

// ── the memory ─────────────────────────────────────────────────────────────────

const rawOf = async (campaignId: string): Promise<unknown> => (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { suppressedFromPlacements: true } }))?.suppressedFromPlacements
/** The memory as `next` makes it from the one that stands; done again when somebody else saved another one in between. `null`: it stays as it is. */
async function change(campaignId: string, next: (raw: unknown) => Kept[] | null): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const raw = await rawOf(campaignId), lanes = next(raw)
    if (!lanes) return
    const noted = holderOf(raw)
    const data = lanes.map(({ placement, percentage, before, since, gone, no, held = noted ?? undefined, wish }) => ({ placement, percentage, ...(before == null ? {} : { before }), ...(since ? { since } : {}), ...(gone ? { gone } : {}), ...(no ? { no } : {}), ...(held ? { held } : {}), ...(wish ? { wish } : {}) })) as unknown as Prisma.InputJsonArray
    if ((await prisma.campaign.updateMany({ where: { id: campaignId, suppressedFromPlacements: { equals: raw == null ? Prisma.DbNull : (raw as Prisma.InputJsonValue) } }, data: { suppressedFromPlacements: data } })).count) return
  }
  throw new Error('the percents from before the stop could not be saved')
}

/**
 * Before the 0 % is sent: what Amazon has now is saved, unless an older memory stands. Amazon has a percent again although it had the 0 %: somebody set it
 * there during the stop, so it is what comes back, as with a bid (low-bid-memory.ts). A way back that was still waiting joins this stop, and what a Min-bid hour of
 * the brain had saved is this stop's from now on.
 */
export const rememberBeforeZero = (campaignId: string, atAmazon: readonly Placement[], now: Date = new Date()): Promise<void> => change(campaignId, (raw) => {
  const next = beforeZero(raw, atAmazon, now)
  return holderOf(raw) === 'hour' ? (next ?? keptOf(raw)).map((l) => ({ ...l, held: 'stop' as const })) : next
})
function beforeZero(raw: unknown, atAmazon: readonly Placement[], now: Date): Kept[] | null {
  const old = keptOf(raw), since = old.find((l) => l.since)?.since ?? now.toISOString(), saved = savedLanes(raw, atAmazon) ?? []
  if (!Array.isArray(raw)) return atAmazon.map((l) => ({ ...l, since }))
  if (lanesWaited(raw)) return saved.map((l) => ({ ...l, since }))
  // Another percent than the one that was saved for this stop, and not 0: somebody set it at Amazon since, whether the 0 % had arrived there or not. An old list, or a
  // way back that arrived without an answer, shows the percent from before once more: that is nobody's wish.
  const theirs = old.some((l) => l.gone) || heldPlaces(raw) || holderOf(raw) === 'stop' ? atAmazon.filter((l) => { const s = saved.find((x) => x.placement === l.placement); return l.percentage > 0 && l.percentage !== (s?.before ?? s?.percentage) }) : []
  if (theirs.length) return merge(saved, theirs).map((l) => ({ ...l, since }))
  return heldPlaces(raw) ? null : old.map((l) => ({ ...l, since }))
}
/** The saved places with these set over them; each says what it was before the stop. */
function merge(saved: ReadonlyArray<Placement & { before?: number }>, wish: readonly Placement[]): Kept[] {
  const was = (p: string) => { const l = saved.find((x) => x.placement === p); return l?.before ?? l?.percentage ?? 0 }
  return [...saved.filter((l) => !wish.some((w) => w.placement === l.placement)), ...wish.map((w) => ({ ...w, before: was(w.placement) }))]
}
/**
 * The way back over what Amazon has now: it had the 0 % of this stop, and nobody in Nexus has asked for more since, so a percent above 0 there was set by hand at
 * Amazon, and stays. Not where a way back was tried already: then it can be that one, whose answer was lost. Nor over what a person set in Nexus in the stop (`wish`).
 */
export const keepByHand = (raw: unknown, back: readonly Placement[], atAmazon: readonly Placement[]): Placement[] =>
  !zeroArrived(raw) || lanesTried(raw) ? [...back] : [
    ...back.map((l) => { const now = pctOf(atAmazon, l.placement); return now > 0 && !keptOf(raw).some((k) => k.placement === l.placement && k.wish) ? { placement: l.placement, percentage: now } : l }),
    ...atAmazon.filter((a) => a.percentage > 0 && !back.some((l) => l.placement === a.placement)),
  ]
/** Amazon said yes to the 0 %. */
export const noteZero = (campaignId: string, now: Date = new Date()): Promise<void> => change(campaignId, (raw) => (keptOf(raw).length ? keptOf(raw).map(({ no: _over, ...l }) => ({ ...l, gone: now.toISOString() })) : null))
/** As long as the way back waits after such an answer (stop-memory.ts). */
const AFTER_NO_MS = 6 * 60 * 60_000
const refusedAt = (raw: unknown): string | null => keptOf(raw).find((l) => l.no)?.no ?? null
const zeroRests = (raw: unknown, now: Date): boolean => { const no = refusedAt(raw); return no != null && now.getTime() - new Date(no).getTime() < AFTER_NO_MS }
/** Amazon refuses the 0 % for good: it is asked again hours later, not every quarter of an hour, and a person is told once: a click can still cost more there. */
async function zeroRefused(c: Pick<Row, 'id' | 'name' | 'dynamicBidding'>, why: string, now: Date = new Date()): Promise<void> {
  const before = refusedAt(await rawOf(c.id))
  await change(c.id, (raw) => (keptOf(raw).length ? keptOf(raw).map((l) => ({ ...l, no: now.toISOString() })) : null))
  if (before) return
  const { tell } = await import('./bid-brain/stop-memory.js')
  await tell('ads_places_refused', 'Amazon refuses 0 % for the places of a stopped campaign', `${c.name}: a stop holds its bids very low, but ${lanesOf(c.dynamicBidding).filter((l) => l.percentage > 0).map((l) => `${WORDS[l.placement] ?? l.placement} ${l.percentage} %`).join(', ')} stay, so a click there can cost more than the low bid. Set them to 0 at Amazon, or pause the campaign.\nAmazon says: ${why.slice(0, 300)}`, c.id)
}
const WORDS: Readonly<Record<string, string>> = { PLACEMENT_TOP: 'top of search', PLACEMENT_REST_OF_SEARCH: 'rest of search', PLACEMENT_PRODUCT_PAGE: 'product pages' }
/** What a person sets while a stop is on: it waits, and comes back when the stop ends. `all`: the whole list (an Undo), not only what moved. Answers with what was kept before and what is kept now. */
export async function keepWish(campaignId: string, wish: readonly Placement[], live: readonly Placement[], all = false): Promise<{ before: Placement[]; after: Placement[] }> {
  const plain = (l: readonly Placement[]) => l.map(({ placement, percentage }) => ({ placement, percentage })); let before: Placement[] = [], after: Placement[] = []
  await change(campaignId, (raw) => {
    const old = keptOf(raw), since = old.length ? old.find((l) => l.since)?.since : new Date().toISOString(), gone = old.find((l) => l.gone)?.gone, saved = savedLanes(raw, live) ?? live.map((l) => ({ ...l }))
    const out = all ? saved.filter((l) => !wish.some((w) => w.placement === l.placement)).map((l) => ({ placement: l.placement, percentage: 0 })) : [], next: Kept[] = merge(saved, [...wish, ...out]).map((l) => (wish.some((w) => w.placement === l.placement) ? { ...l, wish: true as const } : l))
    before = plain(saved); after = plain(next)
    return next.map((l) => ({ ...l, ...(since ? { since } : {}), ...(gone ? { gone } : {}) }))
  })
  return { before, after }
}
/** The places a stop holds, as they come back; null: no memory. For an Undo and for what a person reads. */
export const keptPlaces = (raw: unknown): Placement[] | null => savedLanes(raw)?.map(({ placement, percentage }) => ({ placement, percentage })) ?? null

/** The 0 % of a stop, or its way back, in the changes: the percents go with the bids, so nobody takes one of them back alone. */
export const isPlacesOfStop = (log: { actionType: string; payloadAfter: unknown }): boolean => log.actionType === 'update_placement_bidding' && (log.payloadAfter as { placesOf?: unknown } | null)?.placesOf != null
/** The percents that somebody set: those of now; under a stop, and while its way back waits, the ones that come back. `stopOn`: a stop holds the campaign now (placeStopOf), also where the bid brain wrote the memory. */
export const setPlaces = (dynamicBidding: unknown, raw: unknown, stopOn = false): Placement[] => (stopOn || heldPlaces(raw) ? keptPlaces(raw) : null) ?? lanesOf(dynamicBidding)

// ── the number that is right now ──────────────────────────────────────────────────────

/**
 * What comes back: the saved places, and over them, hour after hour, the percents that the hourly plan would have set since the stop began, as the engine sets
 * them: under the plan's highest click price. Only of a plan that may write now (planWrites). An hour with a bid of its own (a Min-bid hour, a base bid)
 * chose its percent for that bid, and the normal bids come back first: it may lower a percent here, and the engine raises it at its next run, after its own low
 * bid. The same when the stop began in such an hour and ends in one that sets the place. A place that a person set during the stop stays theirs.
 */
export async function placesRightNow(campaignId: string, raw: unknown, live: readonly Placement[], now: Date = new Date()): Promise<Placement[]> {
  const saved = savedLanes(raw, live) ?? [], since = keptOf(raw).find((l) => l.since)?.since
  let lanes: Placement[] = saved.map(({ placement, percentage }) => ({ placement, percentage }))
  if (!since) return lanes
  const { loadPlanHoursAt } = await import('./bid-brain/plans.js'), begun = Math.max(new Date(since).getTime(), now.getTime() - 7 * 24 * HOUR_MS), moments: Date[] = []
  for (let t = now.getTime(); t > begun; t -= HOUR_MS) moments.push(new Date(t))
  const hours = (await loadPlanHoursAt([campaignId], [...moments, new Date(begun)])).map((m) => m.get(campaignId)).reverse(), same = (a: typeof hours[number], b: typeof hours[number]) => a?.scheduleId === b?.scheduleId && a?.key === b?.key && a?.event === b?.event
  const passed = hours.flatMap((h, i) => (h?.spec && (i === 0 || !same(h, hours[i - 1])) ? [h.spec] : []))
  if (!passed.length || !(await planWrites(campaignId, hours.at(-1)?.scheduleId ?? hours.find((h) => h?.scheduleId)?.scheduleId ?? '')) ) return lanes
  const [{ buildBlendedAdjustments, buildSearchPlacementAdjustments }, { resolveMaxBaseBidByCampaign }, { cpcCapPct, strategyHeadroom }] = await Promise.all([import('./ads-top-of-search.service.js'), import('./ads-placement-manual.js'), import('./rank-controller.js')])
  const type = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { biddingStrategy: true } }))?.biddingStrategy, highestBid = (await resolveMaxBaseBidByCampaign([campaignId])).get(campaignId)
  const ownBid = (spec: typeof passed[number]): boolean => spec.pause === true || (spec.bidMode != null && spec.bidMode !== 'hold')
  // As the engine reads them (ad-rank-defend.job.ts): in a Min-bid hour a percent that is left blank changes nothing, and there is one place only; in every other hour a blank one is 0 %.
  const sets = (spec: typeof passed[number]): Placement[] => (spec.pause ? (spec.biasPct == null ? [] : [{ placement: spec.placement, percentage: spec.biasPct }]) : spec.lanes?.length ? spec.lanes.map((l) => ({ placement: l.placement, percentage: l.biasPct ?? 0 })) : [{ placement: spec.placement, percentage: spec.biasPct ?? 0 }])
  // It began in an hour with a bid of its own: these percents were chosen for that bid.
  const forLow = new Set(ownBid(passed[0]!) ? sets(passed[0]!).map((l) => l.placement) : [])
  for (const spec of passed) {
    const was = lanes, own = ownBid(spec), cap = cpcCapPct(spec.maxCpcCents, highestBid, strategyHeadroom(type))?.capPct ?? Infinity
    const hour = sets(spec).map((l) => ({ placement: l.placement, percentage: Math.min(l.percentage, cap, own ? pctOf(was, l.placement) : Infinity) }))
    if (!hour.length) continue
    if (!own) for (const l of hour) forLow.delete(l.placement)
    lanes = !spec.pause && spec.lanes?.length ? buildBlendedAdjustments(was, hour) : buildSearchPlacementAdjustments(was, hour[0]!.placement, hour[0]!.percentage)
  }
  // Only where the hour of now sets the place itself, so that the engine raises it again.
  const now0 = ownBid(passed.at(-1)!) ? sets(passed.at(-1)!).map((l) => l.placement).filter((p) => forLow.has(p)) : []
  lanes = lanes.map((l) => (now0.includes(l.placement) ? { ...l, percentage: 0 } : l))
  return lanes.map((l) => { const theirs = saved.find((x) => x.placement === l.placement && x.before != null && x.before !== x.percentage); return theirs ? { placement: theirs.placement, percentage: theirs.percentage } : l })
}
const HOUR_MS = 60 * 60_000
/**
 * May the hourly plan set the percents of this campaign itself now? Its switch or the dial is off, a pin or the Owner's lock holds the places, the campaign is not
 * on the list of live ones: then it changed nothing before the stop and changes nothing after it, and nobody would ever take back a percent that came from it.
 */
async function planWrites(campaignId: string, scheduleId: string): Promise<boolean> {
  try {
    const [{ liveRunRefusal }, { readEnginePosture }, { readLeverHolds }, { RANK_BRAIN_LEVERS }, { checkAdsWriteGate }] = await Promise.all([import('./ads-engine-lock.js'), import('./ads-engine-guard.js'), import('./brain/engine-skips.js'), import('../../jobs/ad-rank-defend.job.js'), import('./ads-write-gate.js')])
    if ((await liveRunRefusal('rank-defend')) || (await readEnginePosture()).posture !== 'auto') return false
    const holds = await readLeverHolds([campaignId], { actor: 'automation:rank-defend' }, 'stop-places')
    if (RANK_BRAIN_LEVERS.some((lever) => holds.skip(campaignId, lever))) return false
    // A product rank plan goes before an hourly plan: the engine then leaves the hourly one alone. Its last run says which campaigns are its own.
    const plans = await prisma.productRankPlan.findMany({ where: { enabled: true }, select: { lastSummary: true } })
    if (plans.some((p) => ((p.lastSummary as { decisions?: Array<{ campaignId?: string }> } | null)?.decisions ?? []).some((d) => d?.campaignId === campaignId))) return false
    const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { marketplace: true } })
    return (await checkAdsWriteGate({ marketplace: c?.marketplace ?? null, campaignId, payloadValueCents: 0, dimension: 'placement', manual: false, actor: `automation:rank-defend-${scheduleId}` })).allowed
  } catch (error) {
    logger.warn('[stop-places] whether the hourly plan may write could not be read — the percents from before the stop come back', { campaignId, error: error instanceof Error ? error.message : String(error) })
    return false
  }
}
const pctOf = (lanes: readonly Placement[], placement: string): number => lanes.find((l) => l.placement === placement)?.percentage ?? 0

// ── what is missing is done ──────────────────────────────────────────────────────────

export interface PlacesReport { zeroed: number; back: number; waiting: number; refused: string[] }
type Who = { actor: AdsActor; reason?: string; changeSetId?: string | null; manual?: boolean }
const collecting = new AsyncLocalStorage<Map<string, Who>>()

/** The bids of all campaigns first, then their percents, the highest first: whoever stops or starts many campaigns in one run asks once at its end, also when the run fails halfway. */
export async function placesAfter<T>(work: () => Promise<T>): Promise<T> {
  if (collecting.getStore()) return work()
  const asked = new Map<string, Who>()
  try { return await collecting.run(asked, work) } finally { if (asked.size) await settlePlaces([...asked.keys()], asked) }
}
/** A stop began or ended here: its percents follow, now, or at the end of the run that collects. Never throws: the bids are done, and the watch looks again. */
export async function placesFollow(campaignId: string, who: Who): Promise<void> {
  // The yes to a question that stops or gives back: its bids wait 20 seconds and can be stopped, so the percents wait for the watch.
  if (personsWindow()?.act) return
  const list = collecting.getStore()
  if (list) {
    list.set(campaignId, who)
    // The way back is owed from now on, also when the server ends before the run does, or an older version takes over: its watch asks for what waits.
    try { await wayBackOwed(campaignId) } catch (error) { logger.warn('[stop-places] the way back could not be noted — the run asks for it at its end', { campaignId, error: error instanceof Error ? error.message : String(error) }) }
    return
  }
  await settlePlaces([campaignId], new Map([[campaignId, who]]))
}
async function wayBackOwed(campaignId: string): Promise<void> {
  const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: SELECT })
  if (!c || !heldPlaces(c.suppressedFromPlacements) || lanesWaited(c.suppressedFromPlacements) || (await stopsOf([c])).has(campaignId)) return
  await (await import('./bid-brain/stop-memory.js')).lanesWait(campaignId, lanesOf(c.dynamicBidding), true)
}

/** The run that asks holds a lock, and the watch looks again in a quarter of an hour. */
const LONGEST_MS = 8 * 60_000
const WATCH: Who = { actor: 'automation:low-bid-watch' as AdsActor }
/**
 * Looks at these campaigns and does what is missing: 0 % under a stop, the way back without one. `brain`: campaigns that the bid brain runs, whose places a person
 * pinned, and whether the brain sees a stop there now; every other campaign of the brain is left to the brain.
 */
export async function settlePlaces(campaignIds: readonly string[], who?: ReadonlyMap<string, Who>, brain: ReadonlyMap<string, boolean> = new Map()): Promise<PlacesReport> {
  const out: PlacesReport = { zeroed: 0, back: 0, waiting: 0, refused: [] }
  try {
    const rows = await prisma.campaign.findMany({ where: { id: { in: [...campaignIds] }, status: { not: 'ARCHIVED' } }, select: SELECT }), stops = await stopsOf(rows), owned = new Set(await brainOwnedCampaignIds(rows.map((c) => c.id)))
    for (const [id, on] of brain) if (owned.delete(id) && on) stops.set(id, BRAIN_ACTOR)
    // Also where a way back was tried in between and its answer was lost: Amazon may have the percents again, while Nexus still shows 0.
    const zero = rows.filter((c) => stops.has(c.id) && c.status === 'ENABLED' && !zeroRests(c.suppressedFromPlacements, new Date()) && (highest(lanesOf(c.dynamicBidding)) > 0 || (keptOf(c.suppressedFromPlacements).length > 0 && (!zeroArrived(c.suppressedFromPlacements) || lanesTried(c.suppressedFromPlacements))))).sort((a, b) => highest(lanesOf(b.dynamicBidding)) - highest(lanesOf(a.dynamicBidding)))
    // What a Min-bid hour of the brain had saved before a person pinned the places stays behind the pin, also when the brain has left the campaign.
    const back = rows.filter((c) => !stops.has(c.id) && !owned.has(c.id) && c.suppressedFromPlacements != null && !(c.pinPlacement && holderOf(c.suppressedFromPlacements) === 'hour')).sort((a, b) => highest(keptPlaces(b.suppressedFromPlacements) ?? []) - highest(keptPlaces(a.suppressedFromPlacements) ?? []))
    if (!zero.length && !back.length) return out
    const { updatePlacementBidding } = await import('./ads-create.service.js'), { giveBackStopMemory } = await import('./bid-brain/stop-memory.js')
    // One campaign after the other, one read and one write each. Amazon is busy three times in a row, or it takes long: the rest waits for the next look.
    let busy = 0; const until = Date.now() + LONGEST_MS, enough = () => busy >= 3 || Date.now() > until, said = (r: { mode?: string; ok?: boolean; error?: string }) => { busy = r.mode !== 'blocked' && r.ok === false && !finalNo(r.error) ? busy + 1 : 0 }
    for (const c of zero) if (enough()) out.waiting++; else await one(c.id, async () => {
      // A Min-bid hour of the brain had set them to 0, and the brain is away: from now on this stop keeps them there.
      if (!c.pinPlacement && holderOf(c.suppressedFromPlacements) === 'hour') await (await import('./bid-brain/stop-memory.js')).noteHolder(c.id, 'stop')
      const w = who?.get(c.id), r = await updatePlacementBidding({ campaignId: c.id, adjustments: [], placesOf: 'stop', actor: w?.actor ?? stops.get(c.id)!, reason: ZERO_WORDS, changeSetId: w?.changeSetId ?? null, manual: w?.manual, ...(brain.get(c.id) && stops.get(c.id) === BRAIN_ACTOR ? { brainStop: true } : {}) })
      said(r); if (r.mode !== 'blocked' && r.ok === false && finalNo(r.error)) await zeroRefused(c, r.error!)
      if (r.ok) out.zeroed++; else { out.waiting++; out.refused.push(r.reason ?? r.error ?? 'refused') }
    })
    for (const c of back) if (enough()) out.waiting++; else await one(c.id, async () => {
      const w = who?.get(c.id) ?? WATCH, r = await giveBackStopMemory(c.id, { actor: w.actor, reason: w.reason ?? 'the stop has ended', changeSetId: w.changeSetId ?? null, manual: w.manual, ...(brain.has(c.id) ? { placesOnly: true } : {}) })
      busy = r.busy ? busy + 1 : 0; out.back += r.sent; if (r.owed) out.waiting++; out.refused.push(...r.refused)
    })
  } catch (error) { logger.warn('[stop-places] the percents could not be looked at — the watch looks again', { error: error instanceof Error ? error.message : String(error) }) }
  if (out.zeroed || out.back || out.waiting) logger.info('[stop-places] percents of the places', { zeroed: out.zeroed, back: out.back, waiting: out.waiting, why: [...new Set(out.refused)].slice(0, 3) })
  return out
  async function one(campaignId: string, work: () => Promise<void>): Promise<void> {
    try { await work() } catch (error) { out.waiting++; logger.warn('[stop-places] the percents of one campaign could not be settled — the watch asks again', { campaignId, error: error instanceof Error ? error.message : String(error) }) }
  }
}
/** The line in the changes of the campaign. */
export const ZERO_WORDS = 'a stop holds this campaign: every place goes to 0 %, so that a click costs no more than the low bid. The percents from before come back when the stop ends'

/** The quarter-hourly look: every campaign with a memory, and every stopped one that still has a percent. Also those that were stopped before this version. */
export async function finishPlaces(now: Date = new Date()): Promise<PlacesReport | null> {
  const rows = await prisma.campaign.findMany({ where: { status: { not: 'ARCHIVED' }, OR: [{ suppressedFromPlacements: { not: Prisma.DbNull } }, { bidsSuppressedAt: { not: null } }] }, select: { ...SELECT, marketplace: true } })
  if (!rows.length) return null
  const { lanesRest, lanesStillClosed } = await import('./bid-brain/stop-memory.js'), stops = await stopsOf(rows), ids: string[] = []
  for (const c of rows) {
    if (stops.has(c.id)) { ids.push(c.id); continue }
    if (c.suppressedFromPlacements == null || lanesRest(c.suppressedFromPlacements, now)) continue
    // Asked a moment ago, in the same run (ads-low-bid-watch.service.ts settingsThatGaveWay).
    if (lanesWaited(c.suppressedFromPlacements) && !c.bidsSuppressedAt && !c.bidsGiveBackAt && c.status === 'ENABLED') continue
    if (!(await lanesStillClosed(c, WATCH.actor, now))) ids.push(c.id)
  }
  return ids.length ? settlePlaces(ids) : null
}
export const placesLine = (r: PlacesReport | null): string => (r && (r.zeroed || r.back || r.waiting) ? `places: to-0=${r.zeroed} back=${r.back} waiting=${r.waiting}` : '')
/** The saved places as one full list to give back. */
export const allPlaces = (lanes: readonly Placement[]): Placement[] => fullLanes(lanes)
