/**
 * The reads of the Hourly bids page and its plan page (routes/advertising-hourly-plans.routes.ts). Nothing here writes.
 *
 *   board    one read for the list and for the page of one plan: every plan as it is stored, with its level values and when
 *            Nexus looked at it last; every Sponsored Products campaign with its 30 days, its normal bid in the middle,
 *            whether Nexus may change it, what its plan wrote today and what Amazon refused; each plan's special days; the
 *            changes of today by hour; whether plans set anything at all now. Never one request per row.
 *   touch    what a plan would touch, for campaigns that may not be saved in it yet: how many bids, where Nexus may not
 *            write, the normal bids (for "a click costs about"), and what sold in each hour of the last 8 weeks.
 *   hours    the same hours over another number of days, for the bars of the painter.
 *   writes   about how many changes a day an unsaved week sends (rank-write-projection.ts, the engine's own rules).
 *   without  the campaigns no plan holds, with what they spent in the night hours.
 *   versions the saved versions of a plan, newest first, with who saved each.
 *
 * Bids are the NORMAL ones: while a low hour or a ±% hour holds a bid, the bid before it is what the row bids otherwise.
 * Amounts are in the minor unit of the campaign's market; two currencies are never added (the caller gets each currency).
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { NON_CHANGE_ACTION_TYPES } from '../ads-engine-actors.js'
import { adsMode } from '../ads-api-client.js'
import { adsMarketCode, adsMarketLists } from '../ads-markets.service.js'
import { isOutOfBudget, outOfBudgetWords } from '../delivery-reasons.js'
import { excludeAmsDailySql } from '../../ads-core/ams-daily.js'
import { marketCurrencyRows, marketCurrency } from '../../pim/market-currency.js'
import { adProductOf } from '@nexus/shared/ads-ad-product'
import { isSpOrUnknown } from '../ads-create.service.js'
import { keptValues, memberValues, type PlanValues } from './values.js'

/** Money keys of these answers the shared registry does not name. */
export const HOURLY_PLANS_MONEY_KEYS = ['middleBidCents', 'exampleBidCents', 'highestBidCents', 'nightSpendCents'] as const

export const CLOCKS: ReadonlySet<string> = new Set(['Europe/Rome', 'Europe/London', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'America/Los_Angeles', 'America/New_York', 'UTC'])
const HOME = 'Europe/Rome'
const ACTOR = 'automation:rank-defend-'

/** The normal bid of the target row `t`: the bid before an hour's change, else the higher of the bid now and the one a stop remembers. */
const NORMAL_BID = Prisma.sql`COALESCE(t."baseBidFromCents", GREATEST(t."bidCents", COALESCE(t."suppressedFromBidCents", 0)))`
const n = (v: bigint | number | null | undefined) => Number(v ?? 0)

/** In test mode nothing is sent to Amazon from any campaign: said once (`test`), not as a fault of each campaign. */
const testMode = () => adsMode() === 'sandbox'

/** Why Nexus may not change this campaign's bids, in a sentence; null when it may. */
type MayWrite = (c: { marketplace: string | null; liveBidWritesEnabled: boolean }) => string | null
async function writeRule(): Promise<MayWrite> {
  const lists = await adsMarketLists({ currency: false })
  const why = new Map(lists.markets.map((m) => [m.code, m.whyNoWrite]))
  return (c) => {
    const market = adsMarketCode(c.marketplace)
    if (!market) return 'This campaign has no market, so Nexus changes nothing there.'
    const closed = why.has(market) ? why.get(market)! : `No Amazon Ads account of ${market} is connected, so Nexus changes nothing there.`
    return closed ?? (c.liveBidWritesEnabled ? null : 'Nexus is not let into this campaign: bid changes are switched off for it.')
  }
}

/** Do the plans set anything now, and if not, why: everything stopped, Amazon on Ask me, or the hourly plans switched off. */
async function engineNow(): Promise<{ sets: boolean; state: 'on' | 'stopped' | 'ask' | 'off'; why: string | null }> {
  const { readEnginePosture } = await import('../ads-engine-guard.js')
  const { engineMode } = await import('../../automation/engine-switch.service.js')
  const { posture, why } = await readEnginePosture()
  if (posture === 'stopped') return { sets: false, state: 'stopped', why }
  if (posture === 'suggest') return { sets: false, state: 'ask', why }
  try {
    if ((await engineMode('rank-defend', 'AUTO')).mode === 'OFF') return { sets: false, state: 'off', why: 'the hourly plans are switched off for this business' }
  } catch { return { sets: false, state: 'off', why: 'whether the hourly plans are switched on could not be read' } }
  return { sets: true, state: 'on', why: null }
}

const currencyOf = async () => {
  const rows = await marketCurrencyRows('AMAZON')
  return (marketplace: string | null): string | null => { try { return marketCurrency('AMAZON', adsMarketCode(marketplace), rows) } catch { return null } }
}

export interface BoardCampaign {
  id: string; name: string; marketplace: string | null; currency: string | null; portfolioId: string | null; status: string
  /** 'AUTO' | 'MANUAL'; null when Amazon did not say it yet. */
  targeting: string | null
  spendCents: number; salesCents: number; orders: number; clicks: number
  /** The normal keyword bid in the middle; null when no keyword or target bids. */
  middleBidCents: number | null
  whyNoWrite: string | null
  outOfBudget: string | null
  today: { changes: number; lastAt: string | null; refusedAt: string | null; refusedWhy: string | null }
}

export interface BoardPlan {
  id: string; name: string; enabled: boolean; timezone: string; marketplace: string | null; windows: unknown; defaultTargetKey: string | null; portfolioId: string | null
  campaignIds: string[]
  /** Its level values as the engine reads them (./values.ts). */
  values: PlanValues
  changedAt: string
  lastLook: string | null
  /** Its campaigns that a plan for a whole product runs instead. */
  elsewhere: string[]
}

export async function hourlyBoard() {
  const [campaigns, money, bids, schedules, events, engine, mayWrite, currency, clock, groups, ruled] = await Promise.all([
    // Only the campaigns a plan can take in (Sponsored Products, or one whose kind nobody said).
    prisma.campaign.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, marketplace: true, portfolioId: true, status: true, liveBidWritesEnabled: true, deliveryReasons: true, adProduct: true, type: true, targetingType: true } })
      .then((all) => all.filter(isSpOrUnknown)),
    prisma.$queryRaw<Array<{ id: string; cost: bigint; sales: bigint; orders: bigint; clicks: bigint }>>`
      SELECT c.id, SUM(p."costMicros")::bigint AS cost, COALESCE(SUM(p."sales7dCents"), 0)::bigint AS sales, COALESCE(SUM(p."orders7d"), 0)::bigint AS orders, SUM(p.clicks)::bigint AS clicks
        FROM "AmazonAdsDailyPerformance" p JOIN "Campaign" c ON c.id = p."localEntityId" OR (p."localEntityId" IS NULL AND c."externalCampaignId" = p."entityId")
       WHERE p."entityType" = 'CAMPAIGN' AND p.date >= (CURRENT_DATE - 30) AND ${Prisma.raw(excludeAmsDailySql('p'))} GROUP BY c.id`,
    prisma.$queryRaw<Array<{ campaignId: string; middle: number; bids: bigint }>>`
      SELECT g."campaignId", PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY ${NORMAL_BID})::int AS middle, COUNT(*)::bigint AS bids
        FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId"
       WHERE NOT t."isNegative" AND t.status::text = 'ENABLED' AND t."bidCents" > 0 GROUP BY g."campaignId"`,
    prisma.adSchedule.findMany({ select: { id: true, campaignId: true, groupId: true, enabled: true, targetOverrides: true, lastEvaluatedAt: true } }),
    prisma.rankScheduleEvent.findMany({ where: { endsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' }, select: { id: true, groupId: true, name: true, startsAt: true, endsAt: true, enabled: true, defaultTargetKey: true } }),
    engineNow(), writeRule(), currencyOf(),
    prisma.$queryRaw<Array<{ now: Date }>>`SELECT now() AS now`,
    prisma.rankScheduleGroup.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, enabled: true, timezone: true, marketplace: true, windows: true, defaultTargetKey: true, portfolioId: true, targetOverrides: true, updatedAt: true } }),
    byProductPlan(),
  ])
  const today = await changesToday(schedules)
  const membersOf = new Map<string, typeof schedules>()
  for (const s of schedules) if (s.groupId) membersOf.set(s.groupId, [...(membersOf.get(s.groupId) ?? []), s])
  const plans: BoardPlan[] = groups.map(({ targetOverrides, updatedAt, ...g }) => {
    const members = membersOf.get(g.id) ?? [], looks = members.map((m) => m.lastEvaluatedAt?.getTime() ?? 0)
    return {
      ...g, campaignIds: members.map((m) => m.campaignId), values: keptValues(targetOverrides as PlanValues, members), changedAt: updatedAt.toISOString(),
      lastLook: Math.max(0, ...looks) ? new Date(Math.max(...looks)).toISOString() : null, elsewhere: members.filter((m) => ruled.has(m.campaignId)).map((m) => m.campaignId),
    }
  })
  // A plan can still hold a campaign the list does not have (archived, or not Sponsored Products): it keeps its name.
  const listed = new Set(campaigns.map((c) => c.id)), away = [...new Set(schedules.filter((s) => s.groupId && !listed.has(s.campaignId)).map((s) => s.campaignId))]
  const strays = away.length ? await prisma.campaign.findMany({ where: { id: { in: away } }, select: { id: true, name: true, marketplace: true, status: true } }) : []
  const moneyOf = new Map(money.map((m) => [m.id, m])), bidOf = new Map(bids.map((b) => [b.campaignId, b.middle]))
  const rows: BoardCampaign[] = campaigns.map((c) => {
    const m = moneyOf.get(c.id), t = today.byCampaign.get(c.id)
    return {
      id: c.id, name: c.name, marketplace: c.marketplace, currency: currency(c.marketplace), portfolioId: c.portfolioId, status: c.status, targeting: c.targetingType,
      spendCents: Math.round(n(m?.cost) / 10_000), salesCents: n(m?.sales), orders: n(m?.orders), clicks: n(m?.clicks),
      middleBidCents: bidOf.get(c.id) ?? null,
      whyNoWrite: mayWrite(c),
      outOfBudget: isOutOfBudget(c.deliveryReasons) ? outOfBudgetWords(c.deliveryReasons) : null,
      today: t ?? { changes: 0, lastAt: null, refusedAt: null, refusedWhy: null },
    }
  })
  return {
    now: (clock[0]?.now ?? new Date()).toISOString(), windowDays: 30, engine, test: testMode(), plans, campaigns: rows, strays,
    /** Level values of campaigns that run without a plan of the list; a plan that takes one in takes them along. */
    own: Object.fromEntries(schedules.filter((s) => !s.groupId && s.targetOverrides && Object.keys(s.targetOverrides).length).map((s) => [s.campaignId, s.targetOverrides])),
    events: events.map((e) => ({ ...e, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt.toISOString() })),
    today: { changes: today.byHour.reduce((a, b) => a + b, 0), byHour: today.byHour },
  }
}

/** Campaigns a plan for a whole product ran at its last look: the engine passes over them in the hourly plans. */
async function byProductPlan(): Promise<Set<string>> {
  const plans = await prisma.productRankPlan.findMany({ where: { enabled: true }, select: { lastSummary: true } })
  return new Set(plans.flatMap((p) => ((p.lastSummary as { decisions?: Array<{ campaignId?: string }> } | null)?.decisions ?? []).flatMap((d) => d?.campaignId ?? [])))
}

/** What the plans changed since midnight (Rome), by hour and by campaign, and what Amazon refused in the last 24 hours. */
async function changesToday(schedules: ReadonlyArray<{ id: string; campaignId: string }>) {
  const campaignOf = new Map(schedules.map((s) => [`${ACTOR}${s.id}`, s.campaignId]))
  const byHour = Array.from({ length: 24 }, () => 0)
  const byCampaign = new Map<string, BoardCampaign['today']>()
  const of = (actor: string | null) => {
    const id = campaignOf.get(actor ?? '')
    if (!id) return null
    const row = byCampaign.get(id) ?? { changes: 0, lastAt: null, refusedAt: null, refusedWhy: null }
    byCampaign.set(id, row)
    return row
  }
  const midnight = Prisma.sql`((date_trunc('day', now() AT TIME ZONE ${HOME}) AT TIME ZONE ${HOME}) AT TIME ZONE 'UTC')`
  const actors = [...campaignOf.keys()]
  const [made, refused, queued] = await Promise.all([
    prisma.$queryRaw<Array<{ actor: string; hour: number; changes: bigint; last: Date }>>`
      SELECT a."userId" AS actor, EXTRACT(HOUR FROM a."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${HOME})::int AS hour, COUNT(*)::bigint AS changes, MAX(a."createdAt") AS last
        FROM "AdvertisingActionLog" a
       WHERE a."userId" LIKE ${`${ACTOR}%`} AND a."createdAt" >= ${midnight} AND COALESCE(a."amazonResponseStatus", '') <> 'FAILED'
         AND a."actionType" NOT IN (${Prisma.join([...NON_CHANGE_ACTION_TYPES, 'custom_event'])}) GROUP BY 1, 2`,
    actors.length ? prisma.advertisingActionLog.groupBy({ by: ['userId'], where: { userId: { in: actors }, amazonResponseStatus: 'FAILED', createdAt: { gte: new Date(Date.now() - 86_400_000) } }, _max: { createdAt: true } }) : [],
    actors.length ? prisma.adMutation.findMany({ where: { actor: { in: actors }, state: 'FAILED', updatedAt: { gte: new Date(Date.now() - 86_400_000) } }, orderBy: { updatedAt: 'desc' }, take: 500, select: { actor: true, updatedAt: true, lastError: true } }) : [],
  ])
  for (const r of made) {
    byHour[r.hour] = (byHour[r.hour] ?? 0) + n(r.changes)
    const row = of(r.actor)
    if (!row) continue
    row.changes += n(r.changes)
    const at = r.last.toISOString()
    if (!row.lastAt || at > row.lastAt) row.lastAt = at
  }
  const refuse = (actor: string | null, at: Date | null, why: string | null) => {
    const row = of(actor)
    if (!row || !at) return
    if (!row.refusedAt || at.toISOString() > row.refusedAt) { row.refusedAt = at.toISOString(); row.refusedWhy = why ?? row.refusedWhy }
  }
  for (const r of refused) refuse(r.userId, r._max.createdAt, null)
  for (const r of queued) refuse(r.actor, r.updatedAt, r.lastError)
  return { byHour, byCampaign }
}

export async function planTouch(input: { campaignIds: readonly string[]; timezone?: string }) {
  const ids = [...new Set(input.campaignIds)]
  const tz = CLOCKS.has(input.timezone ?? '') ? input.timezone! : HOME
  const none = { campaigns: 0, adGroups: 0, bids: 0, markets: [] as string[], currencies: [] as string[], middleBidCents: null as number | null, exampleBidCents: [] as number[], closed: [] as Array<{ id: string; name: string; why: string }>, archived: 0, test: testMode(), hours: { weeks: 8, daysWithData: 0, cells: [] as unknown[] } }
  if (!ids.length) return none
  const { hourlyCells } = await import('../ads-hourly.service.js')
  const [camps, groups, bids, mayWrite, currency, hours] = await Promise.all([
    prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, marketplace: true, status: true, liveBidWritesEnabled: true }, orderBy: { name: 'asc' } }),
    prisma.adGroup.count({ where: { campaignId: { in: ids } } }),
    prisma.$queryRaw<Array<{ middle: number | null; spread: number[] | null; bids: bigint }>>`
      SELECT PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY ${NORMAL_BID}) FILTER (WHERE t.status::text = 'ENABLED' AND t."bidCents" > 0)::int AS middle,
             PERCENTILE_DISC(ARRAY[0.5, 0.95, 0.15]) WITHIN GROUP (ORDER BY ${NORMAL_BID}) FILTER (WHERE t.status::text = 'ENABLED' AND t."bidCents" > 0)::int[] AS spread, COUNT(*)::bigint AS bids
        FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE NOT t."isNegative" AND g."campaignId" IN (${Prisma.join(ids)})`,
    writeRule(), currencyOf(),
    hourlyCells({ campaignIds: ids, windowDays: 56, tz }),
  ])
  return {
    campaigns: camps.length, adGroups: groups, bids: n(bids[0]?.bids),
    markets: [...new Set(camps.map((c) => adsMarketCode(c.marketplace)).filter(Boolean))].sort(),
    currencies: [...new Set(camps.map((c) => currency(c.marketplace)).filter((x): x is string => !!x))].sort(),
    middleBidCents: bids[0]?.middle ?? null,
    /** Three real normal bids, as an example of what is kept while the hours are low. */
    exampleBidCents: [...new Set((bids[0]?.spread ?? []).filter((x) => x != null))],
    closed: camps.flatMap((c) => { const why = mayWrite(c); return why && c.status !== 'ARCHIVED' ? [{ id: c.id, name: c.name, why }] : [] }),
    archived: camps.filter((c) => c.status === 'ARCHIVED').length,
    test: testMode(),
    hours: { weeks: 8, daysWithData: n(hours.meta?.days), cells: hours.cells },
  }
}

/** What the ads of these campaigns did in each hour of the week, over whole weeks that end yesterday. */
export async function planHours(input: { campaignIds: readonly string[]; timezone?: string; days: number }) {
  const { hourlyCells } = await import('../ads-hourly.service.js')
  const windowDays = Math.max(7, Math.floor(input.days / 7) * 7), tz = CLOCKS.has(input.timezone ?? '') ? input.timezone! : HOME
  if (!input.campaignIds.length) return { windowDays, daysWithData: 0, cells: [] }
  const { cells, meta } = await hourlyCells({ campaignIds: [...new Set(input.campaignIds)], windowDays, tz })
  return { windowDays, daysWithData: n(meta?.days), cells }
}

export async function planWrites(input: { campaignIds: readonly string[]; windows: unknown[]; defaultTargetKey: string | null; values?: PlanValues | null }) {
  const ids = [...new Set(input.campaignIds)]
  const { projectRankWrites, addProjection, emptyProjection } = await import('../rank-write-projection.js')
  const total = emptyProjection()
  if (!ids.length) return total
  const { toSpec, applyTargetOverrides } = await import('../../../jobs/ad-rank-defend.job.js')
  const [targets, counts] = await Promise.all([
    prisma.rankTarget.findMany(),
    prisma.$queryRaw<Array<{ id: string; adGroups: bigint; targets: bigint }>>`
      SELECT g."campaignId" AS id, COUNT(DISTINCT g.id)::bigint AS "adGroups", COUNT(t.id)::bigint AS targets
        FROM "AdGroup" g LEFT JOIN "AdTarget" t ON t."adGroupId" = g.id AND NOT t."isNegative" WHERE g."campaignId" IN (${Prisma.join(ids)}) GROUP BY 1`,
  ])
  const spec = new Map(targets.map((t) => [t.key, toSpec(t as never)])), size = new Map(counts.map((c) => [c.id, c]))
  for (const id of ids) {
    const own = memberValues(input.values, id) as Parameters<typeof applyTargetOverrides>[1]
    const c = size.get(id)
    addProjection(total, projectRankWrites({
      windows: input.windows as never, defaultTargetKey: input.defaultTargetKey,
      specFor: (k) => { const s = spec.get(k); return s ? applyTargetOverrides(s, own) : null },
      campaign: { adGroups: n(c?.adGroups), targets: n(c?.targets) },
    }))
  }
  return total
}

/** The campaigns a plan could take in and none holds, the biggest spenders first, with what they spent from 01:00 to 06:00. */
export async function campaignsWithoutPlan(input: { days: number; markets?: readonly string[] | null; limit: number }) {
  const [board, held, away] = await Promise.all([
    hourlyBoard(),
    import('../ads-census.service.js').then((m) => m.rankCensus()),
    prisma.campaign.groupBy({ by: ['marketplace', 'status', 'adProduct', 'type'], _count: { _all: true } }),
  ])
  const here = (m: string | null) => !input.markets?.length || input.markets.includes(adsMarketCode(m))
  const { bySchedule, byPlan, switchedOff } = held.campaigns
  const mine = board.campaigns.filter((c) => here(c.marketplace))
  const free = mine.filter((c) => !bySchedule.has(c.id) && !byPlan.has(c.id) && !switchedOff.has(c.id)).sort((a, b) => b.spendCents - a.spendCents || a.name.localeCompare(b.name))
  const shown = free.slice(0, input.limit)
  const night = shown.length ? await prisma.$queryRaw<Array<{ id: string; cost: bigint; orders: bigint }>>`
    SELECT c.id, SUM(h."costMicros")::bigint AS cost, COALESCE(SUM(h."orders7d"), 0)::bigint AS orders
      FROM "AmazonAdsHourlyPerformance" h JOIN "Campaign" c ON c.id = h."localEntityId" OR (h."localEntityId" IS NULL AND c."externalCampaignId" = h."entityId")
     WHERE h."entityType" = 'CAMPAIGN' AND h.date >= (CURRENT_DATE - ${input.days}::int) AND c.id IN (${Prisma.join(shown.map((c) => c.id))})
       AND EXTRACT(HOUR FROM (h.date + (h.hour::text || ' hours')::interval) AT TIME ZONE 'UTC' AT TIME ZONE ${HOME}) BETWEEN 1 AND 5 GROUP BY c.id` : []
  const nightOf = new Map(night.map((x) => [x.id, x]))
  const many = (f: (x: (typeof away)[number]) => boolean) => away.filter((x) => here(x.marketplace) && f(x)).reduce((a, x) => a + x._count._all, 0)
  const kind = (k: string) => many((x) => x.status !== 'ARCHIVED' && adProductOf(x) === k)
  return {
    windowDays: board.windowDays, total: free.length, more: free.length - shown.length,
    spendCents: free.reduce((a, c) => a + c.spendCents, 0), currencies: [...new Set(free.map((c) => c.currency).filter(Boolean))],
    items: shown.map((c) => { const x = nightOf.get(c.id); return { id: c.id, name: c.name, marketplace: c.marketplace, currency: c.currency, status: c.status, spendCents: c.spendCents, salesCents: c.salesCents, nightSpendCents: x ? Math.round(n(x.cost) / 10_000) : null, nightOrders: x ? n(x.orders) : null } }),
    /** Every other campaign of these markets stands in exactly one of these. */
    beside: {
      withPlan: mine.filter((c) => bySchedule.has(c.id) || byPlan.has(c.id)).length, planOff: mine.filter((c) => switchedOff.has(c.id)).length,
      brands: kind('SPONSORED_BRANDS'), display: kind('SPONSORED_DISPLAY'), archived: many((x) => x.status === 'ARCHIVED'),
    },
  }
}

export async function planVersions(groupId: string, limit: number) {
  const rows = await prisma.rankScheduleVersion.findMany({ where: { groupId }, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, name: true, windows: true, defaultTargetKey: true, campaignCount: true, enabled: true, changedBy: true, createdAt: true } })
  const { actorNames } = await import('../waste/hold.js')
  const names = await actorNames(rows.map((r) => r.changedBy))
  return { items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), who: r.changedBy ? names.get(r.changedBy) ?? null : null })) }
}
