/**
 * What the Placements page reads, and the two writes it sends in one request (routes/advertising-money-pages.routes.ts).
 *
 *   placesBoard   one line for each Sponsored Products campaign: what it pays more for the three places, what each place
 *                 brought (the grid read of before, placement-grid.service.ts), who sets it (an hourly plan, the Brain, a rule,
 *                 a person, nobody), a lock, its normal bid in the middle, up to which ACoS its product earns.
 *   placeDays     one campaign day by day.
 *   setPlaces     many campaigns in one request: each through `updatePlacementBidding`, as PATCH /placements/:id/lane, but only
 *                 the places a person changed.
 *   payLess       every bid of a campaign down and the % of its best place up by as much, together. The bids go first: when one
 *                 of them is refused, the % stays, so no click can cost more than before. A bid that a limit would refuse is known
 *                 before (lookLess): then nothing of the campaign goes, or, with a yes of its own, those bids stay at the limit. It counts from the value of now, so it is
 *                 done once: one at a time for a campaign, not while a % of it waits, and only from the numbers the page showed.
 */
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { adsMode } from '../ads-api-client.js'
import type { AdsActor } from '../ads-mutation.service.js'
import { contestedLanesByCampaign } from '../ads-placement-autonomy.js'
import { readLeverHolds } from '../brain/engine-skips.js'
import { normalBidSql } from '../normal-bid.js'
import { NO_LIMITS, strategyBidReader } from '../ads-strategy/bids.js'
import { effectiveBidBounds, withStrategyBand } from '../ads-write-gate.js'
import { lowerWithin, takesBid } from '../today/repair-limits.js'
import { getPlacementGrid } from '../placement-grid.service.js'
import type { StopWindow } from '../stop-window.js'
import { placeStopOf } from '../stop-places.js'
import { lines, type Line } from './budgets.js'
import { keepBest, LANE_OF, lowerBid, moverOf, planRange, PLACE_KEYS, type MoverKind, type PlaceKey, type PlaceRange } from './pure.js'
import { justMoved, movedKey, movedPlace, paidLess, payLessReason } from './just-moved.js'
import { currencyOf, limitAnswer, limitsOf, moverNames, peopleNames, writeRule } from './shared.js'

const DAY = 86_400_000
const NORMAL_BID = Prisma.raw(normalBidSql('t'))
const KEY_OF = { top: 'top', rest: 'rest', product: 'page' } as const
const n = (v: bigint | number | null | undefined) => Number(v ?? 0)

export async function placesBoard(q: { days: number }, now: Date = new Date()) {
  const end = new Date(now.getTime() - DAY), start = new Date(end.getTime() - (q.days - 1) * DAY), day = (d: Date) => d.toISOString().slice(0, 10)
  const weekAgo = new Date(now.getTime() - 7 * DAY), monthAgo = new Date(now.getTime() - 30 * DAY)
  const [grid, schedules, contested, bids, moves, newest, mayWrite, currency] = await Promise.all([
    getPlacementGrid({ market: 'all', line: null, portfolio: null, campaign: null, preset: null, start: day(start), end: day(end), lane: 'all', flag: 'all', q: null, sort: null, dir: 'desc' }),
    prisma.adSchedule.findMany({ where: { enabled: true }, select: { id: true, campaignId: true, groupId: true, name: true, timezone: true, windows: true, defaultTargetKey: true, targetOverrides: true, group: { select: { id: true, name: true } } } }),
    contestedLanesByCampaign(null),
    middleBids(null),
    prisma.$queryRaw<Array<{ campaignId: string; actor: string; day: string; week: bigint; month: bigint; last: Date }>>`
      SELECT "campaignId", "changedBy" AS actor, to_char(("changedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Rome', 'YYYY-MM-DD') AS day, COUNT(*) FILTER (WHERE "changedAt" >= ${weekAgo})::bigint AS week, COUNT(*)::bigint AS month, MAX("changedAt") AS last
        FROM "CampaignBidHistory" WHERE field LIKE 'PLACEMENT%' AND "campaignId" IS NOT NULL AND "changedAt" >= ${monthAgo} GROUP BY 1, 2, 3`,
    prisma.$queryRaw<Array<{ campaignId: string; actor: string; at: Date }>>`
      SELECT DISTINCT ON ("campaignId") "campaignId", "changedBy" AS actor, "changedAt" AS at FROM "CampaignBidHistory" WHERE field LIKE 'PLACEMENT%' AND "campaignId" IS NOT NULL ORDER BY "campaignId", "changedAt" DESC`,
    writeRule(), currencyOf(),
  ])
  const rows = grid.rows.filter((r) => (r.adProduct ?? 'SPONSORED_PRODUCTS') === 'SPONSORED_PRODUCTS' && r.status !== 'ARCHIVED'), ids = [...new Set(rows.map((r) => r.campaignId))]
  const [coming, facts, targets, brain, limits, names] = await Promise.all([
    comingPlaces(ids),
    prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, portfolioId: true, liveBidWritesEnabled: true, marketplace: true, targetingType: true, pinPlacement: true, pinBids: true, pinBudget: true, pinnedAt: true, pinnedBy: true, pinNote: true } }),
    prisma.rankTarget.findMany({ select: { key: true, placement: true, biasPct: true, pause: true, lanes: true } }),
    readLeverHolds(ids, { actor: 'automation:placement-rule' }, 'placements-page'),
    limitsOf(rows.filter((r) => r.laneKey === 'top').map((r) => ({ id: r.campaignId, marketplace: r.marketplace }))),
    moverNames([...moves, ...newest].map((m) => moverOf(m.actor))),
  ])
  const halfway = await paidLess(ids, now)
  const pctOf = (r: (typeof rows)[number]) => coming.get(`${r.campaignId}:${KEY_OF[r.laneKey]}`) ?? r.multiplierPct
  const moved = await justMoved('CAMPAIGN', rows.map((r) => ({ id: r.campaignId, field: LANE_OF[KEY_OF[r.laneKey]], now: pctOf(r) })), now)
  const levels = new Map(targets.map((t) => [t.key, t])), factOf = new Map(facts.map((f) => [f.id, f])), bidOf = new Map(bids.map((b) => [b.campaignId, b.middle])), newestOf = new Map(newest.map((m) => [m.campaignId, m]))
  const planOf = new Map<string, { id: string | null; name: string; range: PlaceRange }>()
  for (const s of schedules) {
    const range = planRange(s, levels), sets = new Set(contested.get(s.campaignId) ?? [])
    planOf.set(s.campaignId, { id: s.groupId, name: s.group?.name ?? s.name, range: Object.fromEntries(PLACE_KEYS.filter((k) => sets.has(LANE_OF[k])).map((k) => [k, range[k] ?? { from: 0, to: 0 }])) })
  }
  const people = await peopleNames(facts.map((f) => f.pinnedBy))
  const by = new Map<string, typeof rows>()
  for (const r of rows) by.set(r.campaignId, [...(by.get(r.campaignId) ?? []), r])
  const campaigns = [...by].map(([id, mine]) => {
    const r = mine[0]!, f = factOf.get(id), last = newestOf.get(id), who = last ? moverOf(last.actor) : null, plan = planOf.get(id) ?? null, top = mine.find((x) => x.laneKey === 'top')
    const holder = brain.peek(id, 'placements')
    return {
      id, name: r.name, marketplace: r.marketplace, currency: currency(r.marketplace), portfolioId: f?.portfolioId ?? null, status: r.status, targeting: f?.targetingType ?? null,
      middleBidCents: bidOf.get(id) ?? null, ...limitAnswer(limits.get(id)), noWrite: f ? mayWrite(f) : null, brain: holder ? holder.reason : null,
      lock: f?.pinPlacement || f?.pinBids || f?.pinBudget ? { places: f.pinPlacement, bids: f.pinBids, budget: f.pinBudget, at: f.pinnedAt?.toISOString() ?? null, by: f.pinnedBy ? people.get(f.pinnedBy) ?? null : null, note: f.pinNote } : null,
      plan, last: last ? { kind: who!.kind, id: who!.id, name: who!.id ? names.get(who!.id) ?? null : null, at: last.at.toISOString() } : null,
      ...(halfway.has(id) ? { paidLess: { ...halfway.get(id)!, ...(PLACE_KEYS.some((k) => coming.has(`${id}:${k}`)) ? { coming: true as const } : {}) } } : {}),
      seenPct: top?.topOfSearchIS == null ? null : Math.round(Number(top.topOfSearchIS) * 1000) / 10,
      places: Object.fromEntries(mine.map((x) => [KEY_OF[x.laneKey], { pct: x.multiplierPct, ...(coming.has(`${id}:${KEY_OF[x.laneKey]}`) ? { coming: coming.get(`${id}:${KEY_OF[x.laneKey]}`)! } : {}), spendCents: x.spendCents, salesCents: x.salesCents, clicks: x.clicks, orders: x.orders, views: x.impressions, read: x.hasReportRow, ...(moved.has(movedKey(id, LANE_OF[KEY_OF[x.laneKey]])) ? { moved: movedPlace(moved.get(movedKey(id, LANE_OF[KEY_OF[x.laneKey]])))! } : {}) }])) as Record<PlaceKey, { pct: number; coming?: number; moved?: NonNullable<ReturnType<typeof movedPlace>>; spendCents: number; salesCents: number; clicks: number; orders: number; views: number; read: boolean }>,
    }
  })
  const engine = moves.filter((m) => moverOf(m.actor).kind === 'plan')
  return {
    now: now.toISOString(), test: adsMode() === 'sandbox', days: q.days, from: grid.range.start, to: grid.range.end, dataThrough: grid.dataThrough, campaigns,
    plans: { changes7d: engine.reduce((a, m) => a + n(m.week), 0), lastAt: engine.reduce<string | null>((a, m) => { const at = m.last.toISOString(); return !a || at > a ? at : a }, null) },
    changes: moves.map((m) => ({ campaignId: m.campaignId, day: m.day, kind: moverOf(m.actor).kind as MoverKind, week: n(m.week), month: n(m.month) })).filter((m) => m.kind !== 'plan'),
  }
}
/** So many bids cannot go down by as much as the others, because of a limit of the person. `atCents`: where they end; null: not all at the same. */
export interface LessStay { /** At the lowest bid, or under it: these stay. */ low: { bids: number; atCents?: number | null }; /** Over the highest bid: these go down to it. */ high: { bids: number; atCents?: number | null }; /** A click at the good place costs at most so much more than now. */ moreCents: number }
interface LessBid { id: string; now: number; to: number; /** In the gate's own words: why it does not go down by all of it. */ no?: string }
interface LessPlan { bids: LessBid[]; stay: LessStay | null }
/**
 * The bids of a campaign with so much less, inside the limits of the person, by the write gate's own functions. It only reads: the window shows it
 * before the press, and the press counts it once more. One that stands at 2 cents already does not move, so no limit is asked about it.
 */
async function lessPlan(campaignId: string, lessPct: number, pct: number, next: number): Promise<LessPlan> {
  const [campaign, all] = await Promise.all([
    prisma.campaign.findUnique({ where: { id: campaignId }, select: { marketplace: true, portfolioId: true, minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true } }),
    prisma.$queryRaw<Array<{ id: string; adGroupId: string; cents: number; orphanedAt: Date | null; orphanReason: string | null; kind: string }>>`
      SELECT t.id, g.id AS "adGroupId", (${NORMAL_BID})::int AS cents, t."orphanedAt", t."orphanReason", t.kind::text AS kind FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId"
       WHERE g."campaignId" = ${campaignId} AND NOT t."isNegative" AND t.status::text = 'ENABLED' AND g.status::text = 'ENABLED' AND g."orphanedAt" IS NULL AND t."bidCents" > 0`,
  ])
  // What Amazon does not have any more is refused each time, and the others would go down without the place.
  const rows = all.filter(takesBid)
  if (!campaign || !rows.length) return { bids: [], stay: null }
  const [own, strategy] = await Promise.all([effectiveBidBounds({ campaignId, campaign, strategy: NO_LIMITS }), strategyBidReader().forAdGroups([...new Set(rows.map((w) => w.adGroupId))].map((adGroupId) => ({ adGroupId, marketplace: campaign.marketplace })))])
  const bids = rows.map((b): LessBid => {
    const want = lowerBid(b.cents, lessPct), { max, min } = withStrategyBand(own, strategy.get(b.adGroupId)?.limits ?? NO_LIMITS), over = !!max && want > max.value, under = !!min && want < min.value
    if (want === b.cents || (!over && !under)) return { id: b.id, now: b.cents, to: want }
    const no = over ? `bid ${want}¢ exceeds the ${max!.value}¢ ceiling (${max!.source})` : `bid ${want}¢ is below the ${min!.value}¢ floor (${min!.source})`
    return { id: b.id, now: b.cents, to: lowerWithin(b.cents, want, { min: min?.value ?? null, max: max?.value ?? null }) ?? b.cents, no }
  })
  const held = bids.filter((b) => b.no), low = held.filter((b) => b.to >= lowerBid(b.now, lessPct)), high = held.filter((b) => b.to < lowerBid(b.now, lessPct))
  const side = (of: LessBid[]) => ({ bids: of.length, atCents: new Set(of.map((b) => b.to)).size === 1 ? of[0]!.to : null })
  return { bids, stay: held.length ? { low: side(low), high: side(high), moreCents: Math.max(0, ...held.map((b) => Math.ceil(b.to * (1 + next / 100) - b.now * (1 + pct / 100) - 1e-9))) } : null }
}
/** The % that Nexus holds for a place of a campaign. */
const pctAt = (dynamicBidding: unknown, place: PlaceKey): number => ((dynamicBidding as { placementBidding?: Array<{ placement: string; percentage: number }> } | null)?.placementBidding ?? []).find((p) => p.placement === LANE_OF[place])?.percentage ?? 0
/** "Pay less in the weak places", before the press: which bids of these campaigns a limit holds, and what that costs. */
export async function lookLess(items: ReadonlyArray<{ id: string; best: PlaceKey }>, lessPct: number): Promise<{ lines: Array<{ id: string; of: number; stay: LessStay | null }> }> {
  const rows = new Map((await prisma.campaign.findMany({ where: { id: { in: items.map((i) => i.id) } }, select: { id: true, dynamicBidding: true } })).map((c) => [c.id, c.dynamicBidding]))
  const out: Array<{ id: string; of: number; stay: LessStay | null }> = []
  for (const i of items) { const pct = pctAt(rows.get(i.id), i.best), p = await lessPlan(i.id, lessPct, pct, keepBest(pct, lessPct) ?? pct); out.push({ id: i.id, of: p.bids.length, stay: p.stay }) }
  return { lines: out }
}
/** The normal bid in the middle, by campaign; null: of all. */
const middleBids = (campaignId: string | null) => prisma.$queryRaw<Array<{ campaignId: string; middle: number }>>`
  SELECT g."campaignId", PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY ${NORMAL_BID})::int AS middle
    FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE (${campaignId}::text IS NULL OR g."campaignId" = ${campaignId}) AND NOT t."isNegative" AND t.status::text = 'ENABLED' AND t."bidCents" > 0 GROUP BY g."campaignId"`
/**
 * The percents a person sent that are not at Amazon yet: a change of the places waits as a whole, and Nexus keeps the old
 * percent until it is sent, so without this the page would show the old number as if nothing had happened. The newest wins.
 */
async function comingPlaces(ids: readonly string[]): Promise<Map<string, number>> {
  const rows = await prisma.adMutation.findMany({ where: { entityType: 'CAMPAIGN', entityId: { in: [...ids] }, field: { in: Object.values(LANE_OF) }, state: { in: ['PENDING', 'IN_FLIGHT'] } }, select: { entityId: true, field: true, intendedValue: true }, orderBy: { createdAt: 'asc' } })
  const out = new Map<string, number>()
  for (const r of rows) { const key = PLACE_KEYS.find((k) => LANE_OF[k] === r.field), pct = Number(r.intendedValue); if (key && r.intendedValue != null && Number.isFinite(pct)) out.set(`${r.entityId}:${key}`, Math.round(pct)) }
  return out
}

export async function placeDays(campaignId: string, days: number, now: Date = new Date()) {
  const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { externalCampaignId: true } })
  if (!c) return null
  const { REPORT_TO_BID_KEY } = await import('../placement-grid.service.js')
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - days * DAY)
  const rows = c.externalCampaignId ? await prisma.amazonAdsPlacementReport.groupBy({ by: ['date', 'placement'], where: { campaignId: c.externalCampaignId, date: { gte: since } }, _sum: { costMicros: true, sales7dCents: true } }) : []
  const out = new Map<string, { day: string; spend: Record<PlaceKey, { spendCents: number }>; salesCents: number }>()
  for (const r of rows) {
    const key = PLACE_KEYS.find((k) => LANE_OF[k] === REPORT_TO_BID_KEY[r.placement]), day = r.date.toISOString().slice(0, 10)
    const d = out.get(day) ?? { day, spend: { top: { spendCents: 0 }, rest: { spendCents: 0 }, page: { spendCents: 0 } }, salesCents: 0 }
    if (key) d.spend[key].spendCents += Math.round(n(r._sum.costMicros) / 10_000)
    d.salesCents += n(r._sum.sales7dCents)
    out.set(day, d)
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day))
}

export type PlaceChange = { id: string; reason?: string } & Partial<Record<PlaceKey, number>>
type SetPlacement = typeof import('../ads-create.service.js')['updatePlacementBidding']
/** In the words of the campaigns page (campaigns/_manager/send.ts). */
const AFTER_STOP = 'It waits: the shop gets it when the stop ends'
async function setOne(updatePlacementBidding: SetPlacement, c: PlaceChange, o: { actor: AdsActor; reason: string; stopWindow?: StopWindow }, changeSetId?: string): Promise<Line> {
  const adjustments = PLACE_KEYS.flatMap((k) => (typeof c[k] === 'number' ? [{ placement: LANE_OF[k], percentage: c[k]! }] : []))
  if (!adjustments.length) return { id: c.id, ok: false, error: 'No place was given.' }
  const from = new Date(Date.now() - 2_000), r = await updatePlacementBidding({ campaignId: c.id, adjustments, partial: true, actor: o.actor, reason: o.reason, manual: true, stopWindow: o.stopWindow, ...(changeSetId ? { changeSetId } : {}) })
  // The line of this write in the log, so that the page can take it back. Not found, or not read: the write went all the same.
  const log = r.ok ? await prisma.advertisingActionLog.findFirst({ where: { entityId: c.id, actionType: 'update_placement_bidding', userId: o.actor, createdAt: { gte: from } }, orderBy: { createdAt: 'desc' }, select: { id: true } }).catch(() => null) : null
  return r.ok ? { id: c.id, ok: true, actionLogId: log?.id ?? null, ...(r.outboundQueueId ? { queueId: r.outboundQueueId } : {}), ...(r.stopUntil ? { stopUntil: r.stopUntil } : {}), ...(r.keptForAfterStop ? { note: AFTER_STOP } : {}) } : { id: c.id, ok: false, error: r.reason ?? r.error ?? 'Amazon did not take it.' }
}
export async function setPlaces(items: readonly PlaceChange[], o: { actor: AdsActor; reason: string; stopWindow?: StopWindow }): Promise<Line[]> {
  const { updatePlacementBidding } = await import('../ads-create.service.js')
  return lines(items, (c) => setOne(updatePlacementBidding, c, o))
}

/** What the page showed for a campaign: its middle bid and the % of its best place. */
export interface LessSaw { middleBidCents?: number | null; pct: number }
type LessLine = Line & { bids: number; bidsRefused: number; /** Another one now than the page showed: nothing was sent. */ changed?: LessSaw }
const BUSY = 'Somebody is just changing the bids or the places of this campaign. Nothing was changed. Look again in a minute.'
const sameStay = (a: LessStay, b: LessStay) => a.low.bids === b.low.bids && a.low.atCents === b.low.atCents && a.high.bids === b.high.bids && a.high.atCents === b.high.atCents && a.moreCents === b.moreCents
export async function payLess(items: ReadonlyArray<{ id: string; best: PlaceKey; saw?: LessSaw; /** The person said yes to these bids that a limit holds, as the page showed them. */ keep?: LessStay }>, o: { lessPct: number; actor: AdsActor; stopWindow?: StopWindow }): Promise<LessLine[]> {
  const { bulkUpdateAdTargetBids } = await import('../ads-mutation.service.js')
  const { updatePlacementBidding } = await import('../ads-create.service.js')
  const { takeTurn } = await import('../press-record.js')
  const words = payLessReason(o.lessPct)
  const one = async (item: (typeof items)[number]): Promise<LessLine> => {
    const [c, coming, middle] = await Promise.all([prisma.campaign.findUnique({ where: { id: item.id }, select: { dynamicBidding: true } }), comingPlaces([item.id]), middleBids(item.id)])
    if (!c) return { id: item.id, ok: false, error: 'This campaign is not there any more.', bids: 0, bidsRefused: 0 }
    // Its places are at 0 % now, so the % that keeps the price of the best one cannot be counted from them (stop-places.ts).
    if (await placeStopOf(item.id)) return { id: item.id, ok: false, error: 'A stop is on: its places are at 0% until it ends. Nothing was changed. Do it after the stop.', bids: 0, bidsRefused: 0 }
    const now = pctAt(c.dynamicBidding, item.best)
    // The % of a press before this one waits its 20 seconds: Nexus holds the old one, and the bids are lower already.
    if (PLACE_KEYS.some((k) => coming.has(`${item.id}:${k}`))) return { id: item.id, ok: false, error: BUSY, bids: 0, bidsRefused: 0 }
    const middleBidCents = middle[0]?.middle ?? null
    if (item.saw && ((item.saw.middleBidCents ?? null) !== middleBidCents || item.saw.pct !== now)) return { id: item.id, ok: false, error: 'The middle bid or the % of the best place is another one now. Nothing was changed. Look again.', changed: { middleBidCents, pct: now }, bids: 0, bidsRefused: 0 }
    const next = keepBest(now, o.lessPct)
    if (next == null) return { id: item.id, ok: false, error: `The best place would need more than +900%, the most Amazon takes. Nothing was changed.`, bids: 0, bidsRefused: 0 }
    const plan = await lessPlan(item.id, o.lessPct, now, next), no = plan.bids.filter((b) => b.no)
    if (!plan.bids.length) return { id: item.id, ok: false, error: 'No keyword of it has a bid of its own, so there is nothing to lower.', bids: 0, bidsRefused: 0 }
    // All of it or nothing: with only a part of its bids lower and the old %, its good place would get less money too. Bids that a limit holds stay where
    // they are only with a yes of their own, and only while they are the ones that the page showed.
    if (no.length && !item.keep) return { id: item.id, ok: false, error: `${no.length} of ${plan.bids.length} bids would be refused (${no[0]!.no}), so nothing of this campaign was changed.`, bids: 0, bidsRefused: no.length }
    if (no.length && !sameStay(item.keep!, plan.stay!)) return { id: item.id, ok: false, error: 'Your limits hold other bids now than the page showed. Nothing was changed. Look again.', bids: 0, bidsRefused: no.length }
    const bids = plan.bids.filter((b) => b.to !== b.now)
    if (!bids.length) return { id: item.id, ok: false, error: 'No bid of it can go lower, so nothing was changed.', bids: 0, bidsRefused: no.length }
    // One set: "Take back" puts the bids and the % back together. They leave together too, at once or after the wait of the
    // press: bids that wait behind a % that is up already would make the best place dearer.
    const changeSetId = `pay-less:${randomUUID()}`
    const r = await bulkUpdateAdTargetBids({ entries: bids.map((b) => ({ adTargetId: b.id, bidCents: b.to })), actor: o.actor, reason: words, applyImmediately: !o.stopWindow, stopWindow: o.stopWindow, changeSetId, manual: true, askGate: true, confirmOwnLimits: false })
    const bad = r.outcomes.filter((x) => !x.ok), done = bids.length - bad.length, actionLogId = r.outcomes.find((x) => x.ok && x.actionLogId)?.actionLogId ?? null
    if (bad.length) return { id: item.id, ok: false, actionLogId, bids: done, bidsRefused: bad.length, error: `${bad.length} of ${bids.length} bids were refused (${bad[0]!.error ?? bad[0]!.needsConfirmation?.limits[0]?.reason ?? 'no reason'}), so the % of the best place stays as it was.${done ? ` ${done === 1 ? '1 bid is' : `${done} bids are`} lower now: the change log takes ${done === 1 ? 'it' : 'them'} back.` : ''}` }
    const placed = await setOne(updatePlacementBidding, { id: item.id, [item.best]: next }, { actor: o.actor, reason: `${words}: the best place keeps its price`, stopWindow: o.stopWindow }, changeSetId)
    return placed.ok ? { ...placed, actionLogId: actionLogId ?? placed.actionLogId, bids: done, bidsRefused: 0 } : { ...placed, actionLogId, bids: done, bidsRefused: 0, error: `The ${done} bids are lower now, but the % of the best place was refused: ${placed.error}` }
  }
  const out = await lines(items, async (item): Promise<LessLine> => {
    const giveBack = await takeTurn(`pay-less:${item.id}`, o.actor)
    if (!giveBack) return { id: item.id, ok: false, error: BUSY, bids: 0, bidsRefused: 0 }
    try { return await one(item) } finally { await giveBack() }
  })
  return out.map((l) => ({ bids: 0, bidsRefused: 0, ...l }))
}
