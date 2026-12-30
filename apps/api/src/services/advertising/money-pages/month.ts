/**
 * The ads money of one month, for the Budget Manager and for every page that says how the month goes (the types and the
 * arithmetic: @nexus/shared/ads-month). Reads only: what is saved for a month goes through the routes that hold it.
 *
 *   monthBoard    one line for each market and channel: what it may cost, what each finished day cost, the month before, the
 *                 plan of the month after, and what the two helpers do. One request, one month of days: nothing here adds up
 *                 weeks or asks campaign by campaign, because the list has to stand at once.
 *   pastMonths    the months before, for one place: what it could cost and what it cost.
 *   nextLook      what "Keep the pace" and "Stop at the limit" would change now, campaign by campaign, and whether the write
 *                 gate would let each change go. The engine's own calculation (computeBudgetEnforcement); nothing is written.
 *   monthLimits   the month limits of products and categories, and what each product cost.
 *
 * Money: Amazon's daily campaign reports in the currency of each market, eBay's ad fees in the currency of each market. The
 * same days and the same rows as the numbers of the places (../places/), so a month and a page of 30 days never disagree.
 */
import {
  adsMonthDays, adsMonthDone, adsMonthKind, adsMonthOf, adsMonthPlus, adsMonthStopAt,
  type AdsMonthAnswer, type AdsMonthDay, type AdsMonthEngine, type AdsMonthLimits, type AdsMonthPlan, type AdsMonthRow, type AdsNextLook, type AdsNextLookLine,
} from '@nexus/shared/ads-month'
import { budgetDayStart } from '@nexus/shared/ads-budget-day'
import { adsMarketName, adsPlaceId, isAdsMarketCode } from '@nexus/shared/ads-places'
import { SPONSORED_PRODUCTS } from '@nexus/shared/ads-ad-product'
import prisma from '../../../db.js'
import { NOT_STOPPED } from '../../ads-core/ad-mutation-state.js'
import { EXCLUDE_AMS_DAILY } from '../../ads-core/ams-daily.js'
import { EBAY_MANAGED_STATUSES } from '../../ads-core/campaign-status.js'
import { adsMode } from '../ads-api-client.js'
import { budgetLogStepOf, budgetScheduleIdOf, GIVE_BACK_LOOKBACK } from '../ads-budget-giveback.js'
import { budgetEnforceMode, computeBudgetEnforcement, type BudgetEnforceMode } from '../ads-budget-enforce.service.js'
import { adsMarketCode } from '../ads-markets.service.js'
import { givesWayFor } from '../ads-mutation.service.js'
import { budgetDayMoveBounds, loggedDayOpeningCents } from '../ads-write-gate.js'
import { openStrategy } from '../ads-strategy/effective.js'
import { loadMarketRows, loadStrategyRows, strategyMarkets } from '../ads-strategy/load.js'
import { productSpendThisMonth, scopeCapsThisMonth } from '../ads-strategy/spend.js'
import { readLeverHolds } from '../brain/engine-skips.js'
import { isStopped } from '../normal-bid.js'
import { LIMIT_SELECT, keptOffNow, limitRule } from '../limit-pause.js'
import { amazonPlaces } from '../places/amazon.js'
import { holdsNow } from '../../marketing/ebay-month-limit.js'
import { ebayMarketCode, ebayPlaces } from '../places/ebay.js'
import type { AdsPlaceSource } from '../places/source.js'
import { daysOf, hundredthsToMinor, type PlaceRow } from '../places/sums.js'
import { AUTO_PACE_WORDS } from './month-pure.js'
import { writeRule } from './shared.js'

const BUDGET_ENGINE = 'automation:budget-', JOB = 'ad-budget-enforce'
const firstOf = (month: string) => `${month}-01`
const dayIn = (month: string, day: number) => `${month}-${String(day).padStart(2, '0')}`
const startOf = (month: string) => new Date(`${firstOf(month)}T00:00:00Z`)
const calendarOf = (v: unknown): AdsMonthDay[] => (Array.isArray(v) ? (v as Array<{ day?: unknown; pct?: unknown }>).flatMap((d) => (Number(d?.day) >= 1 && Number.isFinite(Number(d?.pct)) ? [{ day: Number(d.day), pct: Number(d.pct) }] : [])) : [])
/** The month limit of a row of the ads settings; 0 is none. */
const limitOf = (r: { monthlySpendCapCents?: unknown } | undefined): number | null => (Number(r?.monthlySpendCapCents) > 0 ? Number(r!.monthlySpendCapCents) : null)
const NO_PLAN: AdsMonthPlan = { id: null, budgetCents: null, pace: false, stop: false, calendar: [] }

/** A budget of 0 is no budget: the engine and every page read it so. */
const planOf = (p: { id: string; monthlyBudgetCents: number; autoPacing: boolean; stopOverSpend: boolean; calendar: unknown } | undefined): AdsMonthPlan =>
  (p ? { id: p.id, budgetCents: p.monthlyBudgetCents > 0 ? p.monthlyBudgetCents : null, pace: p.autoPacing, stop: p.stopOverSpend, calendar: calendarOf(p.calendar) } : NO_PLAN)

/** What the days of a month cost at each place. A day whose report came in without a row cost nothing; a day nobody read is null. */
async function spendOf(source: AdsPlaceSource, places: PlaceRow[], from: string, to: string) {
  if (!places.length || from > to) return () => null
  const { rows, readDays } = await source.ads(places, from, to)
  const currency = new Map(places.map((p) => [p.id, p.currency])), sum = new Map<string, bigint>()
  for (const r of rows) if (r.currency === (currency.get(r.place) ?? r.currency)) sum.set(`${r.place}|${r.date}`, (sum.get(`${r.place}|${r.date}`) ?? 0n) + r.costMicros)
  return (place: string, day: string): number | null => {
    const v = sum.get(`${place}|${day}`)
    if (v != null) return hundredthsToMinor(Number(v) / 10_000, currency.get(place) ?? 'EUR')
    return readDays.get(place)?.has(day) ? 0 : null
  }
}
const added = (days: ReadonlyArray<number | null>): number | null => { const read = days.filter((v): v is number => v != null); return read.length ? read.reduce((a, b) => a + b, 0) : null }

const STATE: Readonly<Record<string, AdsMonthEngine['state']>> = { Live: 'on', Sandbox: 'test', 'Suggest only': 'ask', Stopped: 'stopped', 'Observe only': 'watch', Off: 'off' }
/** The usual clock of the job is "every n minutes"; any other one has no next look that could be said. */
function nextTick(now: Date): Date | null {
  const every = /^\*\/(\d{1,2}) \* \* \* \*$/.exec((process.env.NEXUS_BUDGET_ENFORCE_SCHEDULE ?? '*/30 * * * *').trim())
  if (!every || !(Number(every[1]) > 0)) return null
  const step = Number(every[1]), at = new Date(now); at.setUTCSeconds(0, 0)
  const m = (Math.floor(at.getUTCMinutes() / step) + 1) * step
  if (m >= 60) at.setUTCHours(at.getUTCHours() + 1, 0); else at.setUTCMinutes(m)
  return at
}
async function engineNow(now: Date): Promise<AdsMonthEngine> {
  const [mode, last] = await Promise.all([
    budgetEnforceMode().catch((): BudgetEnforceMode | null => null),
    prisma.cronRun.findFirst({ where: { jobName: JOB, status: 'SUCCESS' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }).catch(() => null),
  ])
  const state = mode ? STATE[mode.label] ?? 'unknown' : 'unknown'
  return { state, why: mode?.sentence ?? null, lastLookAt: last?.startedAt.toISOString() ?? null, nextLookAt: state === 'off' || state === 'unknown' ? null : nextTick(now)?.toISOString() ?? null }
}

/** The campaigns this helper holds on very low bids now, by market: its own mark, or its stop beside the mark of another. */
async function stoppedNow(): Promise<Map<string, { since: Date; campaigns: Set<string> }>> {
  const { STOP_HOLD_KIND } = await import('../bid-brain/facts.js')
  const [marks, holds] = await Promise.all([
    prisma.campaign.findMany({ where: { bidsSuppressedAt: { not: null }, bidsSuppressedBy: { startsWith: BUDGET_ENGINE } }, select: { id: true, marketplace: true, bidsSuppressedAt: true, bidsGiveBackAt: true } }),
    prisma.bidHold.findMany({ where: { kind: STOP_HOLD_KIND, targetId: null, endedAt: null, by: { startsWith: BUDGET_ENGINE } }, select: { campaignId: true, createdAt: true } }),
  ])
  const held = holds.length ? await prisma.campaign.findMany({ where: { id: { in: holds.map((h) => h.campaignId) } }, select: { id: true, marketplace: true } }) : []
  const marketOf = new Map(held.map((c) => [c.id, c.marketplace])), out = new Map<string, { since: Date; campaigns: Set<string> }>()
  const note = (market: string | null, id: string, since: Date) => {
    const code = adsMarketCode(market); if (!code) return
    const at = out.get(code) ?? { since, campaigns: new Set<string>() }
    at.campaigns.add(id); if (since < at.since) at.since = since
    out.set(code, at)
  }
  for (const c of marks) if (isStopped(c)) note(c.marketplace, c.id, c.bidsSuppressedAt!)
  for (const h of holds) note(marketOf.get(h.campaignId) ?? null, h.campaignId, h.createdAt)
  return out
}

/** The days that say what a campaign costs a day now. */
const LATELY = 7
type Brands = { goesOn: AdsMonthRow['goesOn']; brands: NonNullable<AdsMonthRow['brands']> }
/**
 * Sponsored Brands and Display at the limit, by market (limit-pause.ts): those that go on, and what they cost in the last finished days (`days`: those that were
 * read there); those that would be paused; those that Nexus holds off now; and those that somebody keeps off.
 */
async function brandsNow(month: string, now: Date, places: readonly PlaceRow[], readOf: (market: string, day: string) => boolean): Promise<(market: string) => Brands> {
  const { limitPausesNow } = await import('../limit-pause.service.js'), [rule, held, kept, some] = await Promise.all([
    limitRule(month, now), limitPausesNow(now), keptOffNow(), prisma.campaign.findMany({ where: { status: 'ENABLED', OR: [{ adProduct: { not: SPONSORED_PRODUCTS } }, { type: { not: 'SP' } }] }, select: LIMIT_SELECT }),
  ])
  const stops = new Map(some.map((c) => [c.id, rule.of(c)] as const)), pauses = some.filter((c) => stops.get(c.id)!.how === 'pause'), all = some.filter((c) => stops.get(c.id)!.why)
  const on = await goingOn(now, places, readOf, all), count = (market: string, because: 'kept' | 'closed') => all.filter((c) => adsMarketCode(c.marketplace) === market && stops.get(c.id)!.because === because).length
  return (market) => {
    const mine = held.filter((h) => h.market === market), left = kept.filter((k) => k.market === market), it = on.get(market)
    return {
      goesOn: it ? { ...it, ...(count(market, 'kept') ? { kept: count(market, 'kept') } : {}), ...(count(market, 'closed') ? { closed: count(market, 'closed') } : {}) } : null,
      brands: {
        on: rule.on(market), campaigns: pauses.filter((c) => adsMarketCode(c.marketplace) === market).length,
        paused: mine.length ? { since: mine[0]!.since.toISOString(), backOn: firstOf(adsMonthPlus(month, 1)), campaigns: mine.map((h) => ({ id: h.campaignId, name: h.name, since: h.since.toISOString(), arrived: h.arrived, coming: h.backAt != null, late: h.late, ...(h.asks ? { asks: true as const } : {}) })) } : null,
        ...(left.length ? { keptOff: left.map((k) => ({ id: k.id, name: k.name, since: k.since.toISOString() })) } : {}),
      },
    }
  }
}
async function goingOn(now: Date, places: readonly PlaceRow[], readOf: (market: string, day: string) => boolean, all: ReadonlyArray<{ id: string; marketplace: string | null }>): Promise<Map<string, NonNullable<AdsMonthRow['goesOn']>>> {
  const out = new Map<string, NonNullable<AdsMonthRow['goesOn']>>()
  if (!all.length) return out
  const today = budgetDayStart(now), days = Array.from({ length: LATELY }, (_, i) => new Date(today.getTime() - (i + 1) * 86_400_000).toISOString().slice(0, 10))
  const cost = new Map((await prisma.amazonAdsDailyPerformance.groupBy({ by: ['localEntityId'], where: { entityType: 'CAMPAIGN', localEntityId: { in: all.map((c) => c.id) }, date: { gte: new Date(`${days.at(-1)}T00:00:00Z`), lt: today }, ...EXCLUDE_AMS_DAILY }, _sum: { costMicros: true } })).map((r) => [r.localEntityId, Number(r._sum.costMicros ?? 0) / 10_000]))
  for (const market of new Set(all.map((c) => adsMarketCode(c.marketplace)))) {
    if (!market) continue
    const mine = all.filter((c) => adsMarketCode(c.marketplace) === market), read = days.filter((d) => readOf(market, d)).length
    out.set(market, { campaigns: mine.length, dayCents: read ? hundredthsToMinor(mine.reduce((n, c) => n + (cost.get(c.id) ?? 0), 0) / read, places.find((p) => p.market === market)?.currency ?? 'EUR') : null })
  }
  return out
}

async function amazonRows(month: string, done: number, kind: AdsMonthAnswer['kind'], now: Date): Promise<AdsMonthRow[]> {
  const before = adsMonthPlus(month, -1), after = adsMonthPlus(month, 1)
  const [places, plans, strategy, counts, limits, closed, mayWrite, stopped] = await Promise.all([
    amazonPlaces.places(),
    prisma.adBudgetPlan.findMany({ where: { month: { in: [before, month, after] } }, select: { id: true, marketplace: true, tag: true, month: true, monthlyBudgetCents: true, autoPacing: true, stopOverSpend: true, calendar: true } }),
    loadMarketRows(['monthlySpendCapCents']),
    prisma.campaign.groupBy({ by: ['marketplace'], where: { status: { not: 'ARCHIVED' } }, _count: { _all: true } }),
    prisma.campaign.groupBy({ by: ['marketplace'], where: { status: { not: 'ARCHIVED' }, OR: [{ minBudgetCents: { not: null } }, { maxBudgetCents: { not: null } }] }, _count: { _all: true } }),
    // Of these the page says "they go on": so only those that are on, and not Brands and Display, which `goesOn` counts.
    prisma.campaign.groupBy({ by: ['marketplace'], where: { status: 'ENABLED', liveBidWritesEnabled: false, OR: [{ adProduct: SPONSORED_PRODUCTS }, { adProduct: null, type: 'SP' }] }, _count: { _all: true } }),
    writeRule(), kind === 'now' ? stoppedNow() : Promise.resolve(new Map<string, { since: Date; campaigns: Set<string> }>()),
  ])
  // A market with a plan and no campaign any more keeps its line: its plan would else be hidden and still count.
  const have = new Set(places.map((p) => p.market))
  for (const p of plans) { const m = adsMarketCode(p.marketplace); if (m && !have.has(m)) { have.add(m); places.push({ id: adsPlaceId('AMAZON', m), channel: 'AMAZON', market: m, currency: null, hasAds: false }) } }
  const last = kind === 'next' ? firstOf(month) : dayIn(month, Math.max(1, done))
  const spend = await spendOf(amazonPlaces, places, firstOf(before), done ? last : dayIn(before, adsMonthDays(before)))
  const brands = kind === 'now' ? await brandsNow(month, now, places, (m, day) => spend(adsPlaceId('AMAZON', m), day) != null) : () => ({ goesOn: null, brands: null })
  const count = (rows: typeof counts, m: string) => rows.filter((r) => adsMarketCode(r.marketplace) === m).reduce((n, r) => n + r._count._all, 0)
  const plan = (m: string, at: string, tag: string | null = null) => plans.find((p) => adsMarketCode(p.marketplace) === m && p.month === at && (p.tag ?? null) === tag)
  return places.flatMap((p): AdsMonthRow[] => {
    const m = p.market!, was = plan(m, before), now = plan(m, month), next = plan(m, after), hold = stopped.get(m)
    const noWrite = mayWrite({ marketplace: m, liveBidWritesEnabled: true })?.why ?? null
    const daily = Array.from({ length: done }, (_, i) => spend(p.id, dayIn(month, i + 1)))
    if (!p.hasAds && !was && !now && !next && added(daily) == null) return []
    const row: AdsMonthRow = {
      id: p.id, place: p.id, channel: 'AMAZON', market: m, name: adsMarketName(m), currency: p.currency, tag: null, standing: false,
      plan: planOf(now), next: kind === 'now' ? planOf(next) : null,
      last: { spendCents: added(daysOf(firstOf(before), dayIn(before, adsMonthDays(before))).map((d) => spend(p.id, d))), budgetCents: planOf(was).budgetCents },
      settingsLimitCents: limitOf(strategy.find((s) => adsMarketCode(s.market) === m)),
      spendCents: added(daily), dailySpendCents: daily, campaigns: count(counts, m), withBudget: count(counts, m), withLimit: count(limits, m), closed: noWrite ? 0 : count(closed, m), noWrite,
      stopped: hold ? { since: hold.since.toISOString(), campaigns: hold.campaigns.size } : null, ...brands(m),
    }
    const tags = plans.filter((x) => x.month === month && x.tag && adsMarketCode(x.marketplace) === m)
    return [row, ...tags.map((t): AdsMonthRow => ({
      ...row, id: `${p.id}#${t.tag}`, tag: t.tag, plan: planOf(t), next: kind === 'now' ? planOf(plan(m, after, t.tag)) : null,
      last: { spendCents: null, budgetCents: planOf(plan(m, before, t.tag)).budgetCents }, settingsLimitCents: null, spendCents: null, dailySpendCents: [], withBudget: 0, withLimit: 0, stopped: null, goesOn: null, brands: null,
    }))]
  })
}

/** This month on Amazon, for whoever has to know how it goes without the rest of the page. */
export const amazonMonth = (now: Date = new Date()): Promise<AdsMonthRow[]> => amazonRows(adsMonthOf(now), adsMonthDone(adsMonthOf(now), now), 'now', now)

/** Is this market at the limit where the budget guard stops it, and does the guard work? */
export async function atMonthLimit(marketplace: string | null, now: Date = new Date()): Promise<boolean> {
  const market = adsMarketCode(marketplace), row = market && (await budgetEnforceMode()).live ? (await amazonMonth(now)).find((r) => r.market === market && !r.tag) : null, at = row ? adsMonthStopAt(row) : null
  return at != null && row!.spendCents != null && row!.spendCents >= at
}

async function ebayRows(month: string, done: number, kind: AdsMonthAnswer['kind'], now: Date): Promise<AdsMonthRow[]> {
  const before = adsMonthPlus(month, -1)
  const [places, limits, counts, paid, shop] = await Promise.all([
    ebayPlaces.places(),
    prisma.marketingSpendCeiling.findMany({ where: { channel: 'EBAY' }, select: { id: true, marketplace: true, monthlyCapCents: true, spentAt: true } }),
    prisma.ebayCampaign.groupBy({ by: ['marketplace'], where: { status: { in: [...EBAY_MANAGED_STATUSES] } }, _count: { _all: true } }),
    prisma.ebayCampaign.groupBy({ by: ['marketplace'], where: { status: { in: [...EBAY_MANAGED_STATUSES] }, dailyBudget: { not: null } }, _count: { _all: true } }),
    prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { halted: true } }),
  ])
  const mine = places.filter((p) => p.hasAds || limits.some((l) => ebayMarketCode(l.marketplace) === p.market))
  const [access, spend] = await Promise.all([
    ebayPlaces.access(mine),
    spendOf(ebayPlaces, mine, firstOf(before), done ? dayIn(month, done) : dayIn(before, adsMonthDays(before))),
  ])
  const count = (rows: typeof counts, m: string | null) => rows.filter((c) => ebayMarketCode(c.marketplace) === m).reduce((n, c) => n + c._count._all, 0)
  return mine.map((p): AdsMonthRow => {
    const limit = limits.find((l) => ebayMarketCode(l.marketplace) === p.market)
    const plan: AdsMonthPlan = { id: limit?.id ?? null, budgetCents: limit && limit.monthlyCapCents > 0 ? limit.monthlyCapCents : null, pace: null, stop: !!limit && limit.monthlyCapCents > 0, calendar: [] }
    const daily = Array.from({ length: done }, (_, i) => spend(p.id, dayIn(month, i + 1))), who = access.get(p.id)
    return {
      id: p.id, place: p.id, channel: 'EBAY', market: p.market!, name: adsMarketName(p.market!), currency: p.currency, tag: null, standing: true,
      // One limit stands for every month. What it was in a month that is over is not kept anywhere.
      plan: kind === 'past' ? { ...plan, budgetCents: null, stop: false } : plan, next: kind === 'now' ? plan : null,
      last: { spendCents: added(daysOf(firstOf(before), dayIn(before, adsMonthDays(before))).map((d) => spend(p.id, d))), budgetCents: null },
      settingsLimitCents: null, spendCents: added(daily), dailySpendCents: daily,
      campaigns: count(counts, p.market), withBudget: count(paid, p.market), withLimit: 0, closed: 0,
      // The limit is a number in Nexus: it can be set while changes to eBay are switched off, but not without an account.
      noWrite: who?.whyReadOnly && !/switched off/.test(who.whyReadOnly) ? who.whyReadOnly : null, stopped: null, goesOn: null, heldSince: kind === 'now' && limit && holdsNow(limit, now) ? limit.spentAt!.toISOString() : null, ...(kind === 'now' && limit && holdsNow(limit, now) && shop?.halted ? { shopStopped: true as const } : {}),
    }
  })
}

/** The month with the first plan, or the first day of ads that Nexus holds. */
async function firstMonth(now: Date): Promise<string> {
  const [plan, amazon, ebay] = await Promise.all([
    prisma.adBudgetPlan.findFirst({ orderBy: { month: 'asc' }, select: { month: true } }),
    prisma.amazonAdsDailyPerformance.findFirst({ where: { entityType: 'CAMPAIGN' }, orderBy: { date: 'asc' }, select: { date: true } }),
    prisma.ebayAdsDailyPerformance.findFirst({ where: { entityType: 'CAMPAIGN' }, orderBy: { date: 'asc' }, select: { date: true } }),
  ])
  return [plan?.month, amazon?.date.toISOString().slice(0, 7), ebay?.date.toISOString().slice(0, 7), adsMonthOf(now)].filter((m): m is string => !!m).sort()[0]!
}

export async function monthBoard(q: { month?: string }, now: Date = new Date()): Promise<AdsMonthAnswer> {
  const month = q.month ?? adsMonthOf(now), kind = adsMonthKind(month, now), days = adsMonthDays(month), done = adsMonthDone(month, now)
  const [amazon, ebay, engine, first] = await Promise.all([amazonRows(month, done, kind, now), ebayRows(month, done, kind, now), engineNow(now), firstMonth(now)])
  // The market that costs most stands first, and a second budget of a market right under it.
  const size = new Map([...amazon, ...ebay].filter((r) => !r.tag).map((r) => [r.place, r.spendCents ?? r.last.spendCents ?? -1])), of = (r: AdsMonthRow) => size.get(r.place) ?? -1
  const rows = [...amazon, ...ebay].sort((a, b) => a.channel.localeCompare(b.channel) || of(b) - of(a) || a.name.localeCompare(b.name) || Number(!!a.tag) - Number(!!b.tag))
  return { month, kind, days, done, firstMonth: first, test: adsMode() === 'sandbox', engine, rows }
}

/** The six months before this one, the newest first; a month nobody read a day of is left out. */
export async function pastMonths(place: string, now: Date = new Date()): Promise<{ items: Array<{ month: string; budgetCents: number | null; stop: boolean; spendCents: number; readDays: number; days: number }> } | null> {
  const [source, every] = place.startsWith('amazon-') ? [amazonPlaces, await amazonPlaces.places()] as const : place.startsWith('ebay-') ? [ebayPlaces, await ebayPlaces.places()] as const : [null, []] as const
  const at = every.find((p) => p.id === place)
  if (!source || !at) return null
  const this_ = adsMonthOf(now), months = Array.from({ length: 6 }, (_, i) => adsMonthPlus(this_, -1 - i)), last = months[0]!
  const [spend, plans] = await Promise.all([
    spendOf(source, [at], firstOf(months.at(-1)!), dayIn(last, adsMonthDays(last))),
    source === amazonPlaces ? prisma.adBudgetPlan.findMany({ where: { month: { in: months }, tag: null }, select: { marketplace: true, month: true, monthlyBudgetCents: true, stopOverSpend: true } }) : [],
  ])
  return { items: months.flatMap((month) => {
    const days = Array.from({ length: adsMonthDays(month) }, (_, i) => spend(place, dayIn(month, i + 1))), spendCents = added(days), plan = plans.find((p) => p.month === month && adsMarketCode(p.marketplace) === at.market)
    return spendCents == null ? [] : [{ month, budgetCents: plan && plan.monthlyBudgetCents > 0 ? plan.monthlyBudgetCents : null, stop: plan?.stopOverSpend ?? false, spendCents, readDays: days.filter((d) => d != null).length, days: days.length }]
  }) }
}

// ── what the helpers do at their next look ──────────────────────────────────────────

/** The budget each campaign opened today with: the write gate measures a day's change from there. */
async function openedWith(ids: readonly string[], now: Date): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const history = { actionType: 'AD_BUDGET_UPDATE', entityType: 'CAMPAIGN', entityId: { in: [...ids] }, rolledBackAt: null, AND: [NOT_STOPPED] }, select = { entityId: true, userId: true, payloadBefore: true, payloadAfter: true } as const
  const today = await prisma.advertisingActionLog.findMany({ where: { ...history, createdAt: { gte: budgetDayStart(now) } }, orderBy: { createdAt: 'asc' }, select })
  const by = new Map<string, typeof today>()
  for (const r of today) by.set(r.entityId, [...(by.get(r.entityId) ?? []), r])
  const out = new Map<string, number>()
  for (const [id, rows] of by) {
    // Only a day that opened on a schedule needs the days before, and there are few of them.
    const before = budgetScheduleIdOf(rows[0]!.userId) ? await prisma.advertisingActionLog.findMany({ where: { ...history, entityId: id, createdAt: { lt: budgetDayStart(now) } }, orderBy: { createdAt: 'desc' }, take: GIVE_BACK_LOOKBACK, select }) : []
    const cents = loggedDayOpeningCents(rows.map(budgetLogStepOf), before.map(budgetLogStepOf))
    if (cents != null) out.set(id, cents)
  }
  return out
}

export async function nextLook(now: Date = new Date()): Promise<AdsNextLook> {
  const month = adsMonthOf(now), done = adsMonthDone(month, now)
  const [{ plans }, places, saved] = await Promise.all([
    computeBudgetEnforcement({ month }), amazonPlaces.places(),
    prisma.adBudgetPlan.findMany({ where: { month, tag: null }, select: { marketplace: true, autoPacing: true } }),
  ])
  const moving = plans.flatMap((p) => p.campaigns.filter((c) => c.targetDailyCents != null && c.deltaCents !== 0)), ids = moving.map((c) => c.id)
  const [opened, theirs, holds, mayWrite, campaigns, spent] = await Promise.all([
    openedWith(ids, now), givesWayFor({ actor: 'automation:budget-manager' }, 'CAMPAIGN', ids, 'dailyBudget'),
    readLeverHolds(ids, { actor: 'automation:budget-pacing' }, 'budget-manager page'), writeRule(),
    prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, marketplace: true, liveBidWritesEnabled: true, pinBudget: true } }),
    prisma.amazonAdsDailyPerformance.groupBy({ by: ['localEntityId'], where: { entityType: 'CAMPAIGN', localEntityId: { in: plans.flatMap((p) => (p.todayTargetCents == null ? [] : p.campaigns.map((c) => c.id))) }, date: { gte: startOf(month) }, ...EXCLUDE_AMS_DAILY }, _sum: { costMicros: true } }),
  ])
  const byId = new Map(campaigns.map((c) => [c.id, c] as const)), cost = new Map(spent.map((s) => [s.localEntityId, Math.round(Number(s._sum.costMicros ?? 0) / 10_000)]))
  return {
    markets: plans.filter((p) => isAdsMarketCode(adsMarketCode(p.marketplace) || '')).map((p) => {
      const code = adsMarketCode(p.marketplace) || p.marketplace, noWrite = mayWrite({ marketplace: p.marketplace, liveBidWritesEnabled: true })?.why ?? null
      // The engine splits one amount: while a cut waits for a person's change, it raises nothing.
      const waits = p.campaigns.some((c) => c.deltaCents < 0 && theirs.has(c.id))
      const lines = p.campaigns.filter((c) => c.targetDailyCents != null).map((c): AdsNextLookLine => {
        const line = (does: AdsNextLookLine['does'], why: string): AdsNextLookLine => ({ id: c.id, name: c.name, spendCents: done ? cost.get(c.id) ?? 0 : null, budgetCents: c.currentDailyCents, nextCents: c.targetDailyCents, does, why })
        const own = byId.get(c.id), no = own ? mayWrite(own) : null, held = holds.skip(c.id, 'budgets')
        if (c.deltaCents === 0) return line('same', AUTO_PACE_WORDS.same)
        if (no) return line('closed', no.why)
        if (own?.pinBudget) return line('closed', AUTO_PACE_WORDS.locked)
        if (held) return line('brain', held.reason)
        if (theirs.has(c.id)) return line('person', AUTO_PACE_WORDS.person)
        if (waits && c.deltaCents > 0) return line('person', AUTO_PACE_WORDS.waits)
        const { floorCents, ceilCents, dropPct, risePct } = budgetDayMoveBounds(opened.get(c.id) ?? c.currentDailyCents)
        if (c.targetDailyCents! < floorCents) return line('refused', AUTO_PACE_WORDS.tooFar('down', dropPct))
        if (c.targetDailyCents! > ceilCents) return line('refused', AUTO_PACE_WORDS.tooFar('up', risePct))
        return c.deltaCents < 0 ? line('down', c.clamp ? AUTO_PACE_WORDS[c.clamp] : AUTO_PACE_WORDS.down) : line('up', c.clamp ? AUTO_PACE_WORDS[c.clamp] : AUTO_PACE_WORDS.up)
      })
      return {
        place: adsPlaceId('AMAZON', code), name: adsMarketName(code), currency: places.find((x) => x.market === code)?.currency ?? null,
        acts: lines.length > 0, paceOn: saved.some((x) => x.autoPacing && adsMarketCode(x.marketplace) === code), todayCents: p.todayTargetCents, leftCents: p.capCents > 0 ? p.remainingBudgetCents : null, daysLeft: p.remainingDays,
        stops: p.campaigns.filter((c) => c.suppress).length, pauses: p.campaigns.filter((c) => c.pause).length, pausing: p.campaigns.filter((c) => c.pause).map((c) => c.name), givesBack: p.campaigns.filter((c) => c.restore).length, noWrite, lines,
      }
    }),
  }
}

// ── limits by product ─────────────────────────────────────────────────────────

/** Every product family that cost something this month or has a limit, one line for each market, and the limits of categories. */
export async function monthLimits(now: Date = new Date()): Promise<AdsMonthLimits> {
  const month = adsMonthOf(now), start = startOf(month), end = startOf(adsMonthPlus(month, 1))
  const [places, extra, mayWrite] = await Promise.all([amazonPlaces.places(), strategyMarkets(), writeRule()])
  const markets = [...new Set([...places.filter((p) => p.hasAds).map((p) => p.market!), ...extra.filter(isAdsMarketCode)])]
  const read = await Promise.all(markets.map(async (market) => {
    const [spend, rows] = await Promise.all([productSpendThisMonth(market, start, end), loadStrategyRows(market)])
    // Where a limit is set, the spend it is measured by is the engine's own count.
    const capped = rows.some((x) => x.level !== 'MARKET' && limitOf(x) != null) ? await scopeCapsThisMonth(await openStrategy(market), start, end) : null
    return { market, spend, rows, counted: new Map(capped?.caps.map((c) => [c.strategyId, c.spendCents])) }
  }))
  const named = [...new Set(read.flatMap((r) => [...r.spend.byProduct.keys(), ...r.rows.filter((x) => x.level === 'PRODUCT').map((x) => x.scopeId)]))]
  const products = await prisma.product.findMany({ where: { id: { in: named } }, select: { id: true, name: true, sku: true, parentId: true, parent: { select: { id: true, name: true, sku: true } } } })
  const familyOf = new Map(products.map((p) => [p.id, p.parent ?? { id: p.id, name: p.name, sku: p.sku }] as const))
  const nameOf = new Map([...products, ...familyOf.values()].map((p) => [p.id, { name: p.name, sku: p.sku }] as const)), families = [...new Set([...familyOf.values()].map((f) => f.id))]
  const [pictures, together] = await Promise.all([
    prisma.productImage.findMany({ where: { productId: { in: families } }, orderBy: [{ productId: 'asc' }, { sortOrder: 'asc' }], distinct: ['productId'], select: { productId: true, url: true } }),
    familiesTogether(),
  ])
  const picture = new Map(pictures.map((p) => [p.productId, p.url] as const))
  return {
    month, days: adsMonthDays(month), done: adsMonthDone(month, now),
    unattributed: read.flatMap((r) => { const currency = places.find((p) => p.market === r.market)?.currency; return currency && r.spend.unattributedCents > 0 ? [{ currency, spendCents: r.spend.unattributedCents }] : [] }),
    items: read.flatMap((r) => {
      const place = adsPlaceId('AMAZON', r.market), currency = places.find((p) => p.market === r.market)?.currency ?? null, noWrite = mayWrite({ marketplace: r.market, liveBidWritesEnabled: true })?.why ?? null
      const cost = new Map<string, number>()
      for (const [id, cents] of r.spend.byProduct) { const f = familyOf.get(id)?.id ?? id; cost.set(f, (cost.get(f) ?? 0) + cents) }
      const base = { place, market: r.market, currency, noWrite }
      const own = r.rows.filter((x) => x.level === 'PRODUCT'), lines = new Set([...cost.keys(), ...own.filter((x) => limitOf(x) != null).map((x) => x.scopeId)])
      return [
        ...[...lines].map((id) => {
          const row = own.find((x) => x.scopeId === id), f = nameOf.get(id)
          const spendCents = (row && r.counted.get(row.id)) ?? cost.get(id) ?? r.spend.byProduct.get(id) ?? 0
          return { ...base, key: `${place}|${id}`, level: 'product' as const, scopeId: id, name: f?.name ?? row?.label ?? 'A product that is gone', sku: f?.sku ?? null, imageUrl: picture.get(id) ?? null,
            limitCents: limitOf(row), spendCents, also: [...(together.get(`${r.market}|${id}`) ?? [])].map((x) => nameOf.get(x)?.name ?? '').filter(Boolean).sort(), version: row?.version ?? 0 }
        }),
        ...r.rows.filter((x) => x.level === 'CATEGORY' && limitOf(x) != null).map((x) => ({ ...base, key: `${place}|${x.scopeId}`, level: 'category' as const, scopeId: x.scopeId, name: x.label, sku: null, imageUrl: null, limitCents: limitOf(x), spendCents: r.counted.get(x.id) ?? 0, also: [], version: x.version })),
      ]
    }).sort((a, b) => Number(a.level === 'category') - Number(b.level === 'category') || b.spendCents - a.spendCents || a.name.localeCompare(b.name)),
  }
}

/** Which product families stand in one ad group: when one is at its limit, the ad group's bids go low for all of them. */
async function familiesTogether(): Promise<Map<string, Set<string>>> {
  const rows = await prisma.$queryRaw<Array<{ market: string | null; families: string[] }>>`
    SELECT c.marketplace AS market, array_agg(DISTINCT COALESCE(p."parentId", p.id)) AS families
      FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" JOIN "Product" p ON p.id = a."productId"
     WHERE c.status = 'ENABLED' AND g.status = 'ENABLED' GROUP BY g.id, c.marketplace HAVING COUNT(DISTINCT COALESCE(p."parentId", p.id)) > 1`
  const out = new Map<string, Set<string>>()
  for (const r of rows) for (const f of r.families) for (const o of r.families) if (o !== f) { const k = `${adsMarketCode(r.market)}|${f}`; out.set(k, (out.get(k) ?? new Set()).add(o)) }
  return out
}
