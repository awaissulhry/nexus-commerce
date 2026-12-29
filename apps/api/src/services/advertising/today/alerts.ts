/**
 * GET /advertising/today/alerts — what goes wrong with the ads now, on Amazon and eBay, one alert for each trouble
 * (`alerts-pure.ts`), with the lines a repair would send. It reads only: each repair goes through the route of its own change.
 *
 *   numbers        the campaigns, complete days against as many days before
 *   month budget   what the plan of a market has left at this pace (ads-budget-manager.service.ts), and the markets that are at their limit while Sponsored
 *                  Brands or Display still cost money: nothing stops those (money-pages/month.ts). And what Nexus paused at a limit and did not get
 *                  on again within a day
 *   empty budgets  the campaigns that used up a day's budget (money-pages/budgets.ts runsOut: the page Budgets reads the same)
 *   stock          campaigns with nothing left to sell, or whose bids stayed low although the stock is back (stock.ts)
 *   eBay           alerts-ebay.ts
 *   compared       when Nexus last compared itself with Amazon
 *
 * A repair asks only for what Nexus can change, and never past a limit that the person set (`repair-limits.ts`).
 * A part that did not answer stands in `unread`: its troubles are not in the list, and nobody says that all is well.
 */
import type { AdsManagerRef } from '@nexus/shared/ads-manager'
import type { AdsTodayAlert, AdsTodayAlertLine, AdsTodayAlerts, AdsTodayChoice } from '@nexus/shared/ads-today'
import { budgetDayStart } from '@nexus/shared/ads-budget-day'
import { adsMonthOf } from '@nexus/shared/ads-month'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { analyzeBudgetManager } from '../ads-budget-manager.service.js'
import { runsOut } from '../money-pages/budgets.js'
import { budgetEnforceMode } from '../ads-budget-enforce.service.js'
import { amazonMonth } from '../money-pages/month.js'
import { read } from '../manager/run.js'
import { ebayAlerts } from './alerts-ebay.js'
import { byWeight, goesOnAlerts, groupsOf, isOn, limitOf, lowerBid, monthEnds, stillPausedAlerts, tooDear, troublesOf, type CampaignDays, type Group, type KeywordDays, type Limits } from './alerts-pure.js'
import { money, percent, word } from './asks-pure.js'
import { limitsNow, marksNow } from './marks.js'
import { placesOf } from './places.js'
import { bidsWithin, higherWithin, inLimits, isOurs, leftOut, lowerWithin, type Band, type Within, takesBid } from './repair-limits.js'
import { justMoved, movedKey, type JustMoved } from '../money-pages/just-moved.js'
import { stockAlerts } from './stock.js'

const DAY = 86_400_000, AMS = `COALESCE(p."reportRunId", '') <> 'ams-stream'`
export const ymd = (d: Date) => d.toISOString().slice(0, 10)
export type Alert = Omit<AdsTodayAlert, 'mark'>
export const line = (id: string, name: string, campaign: AdsManagerRef | null, now: AdsTodayAlertLine['now'], next: AdsTodayAlertLine['next'], more: AdsTodayAlertLine['more'] = null): AdsTodayAlertLine => ({ id, name, campaign, now, next, more })
export const LOOK: AdsTodayChoice = { repair: 'look', more: null, lines: [], held: null }

export async function alertsNow(days: 7 | 14 | 30, now = new Date()): Promise<AdsTodayAlerts> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-today] a part of the alerts could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return none })
  const limits = await or('limits', limitsNow(), new Map() as Limits)
  const [numbers, month, empty, stock, ebay, compared, marks] = await Promise.all([
    or('numbers', numberAlerts(days, limits, now), { alerts: [] as Alert[], campaigns: 0 }), or('month budget', monthAlerts(limits, now), []), or('budgets', emptyAlerts(limits, now), []), or('stock', stockAlerts(limits, now), { alerts: [], products: 0 }),
    or('eBay', ebayAlerts(limits, now), []), or('compared', comparedAlerts(limits, now), []), or('marks', marksNow(now), null),
  ])
  // One product that is sold out has no sale for that reason: the stock says it better.
  const gone = new Set(stock.alerts.filter((a) => a.trouble === 'sold_out' && a.product).map((a) => a.product!.id))
  const all = [...numbers.alerts.filter((a) => !(a.product && gone.has(a.product.id) && (a.trouble === 'no_sale' || a.trouble === 'sales_drop'))), ...month, ...empty, ...stock.alerts, ...ebay, ...compared]
  const list = await or('kinds of ads', oursOnly(all), all)
  return { at: now.toISOString(), days, alerts: list.map((a) => ({ ...a, mark: marks?.of(a.id) ?? null })).sort(byWeight), fixed: marks?.fixed ?? [], quiet: marks?.quiet ?? [], unread, looked: { campaigns: numbers.campaigns, products: stock.products } }
}

const WRITES: ReadonlySet<AdsTodayChoice['repair']> = new Set(['bids_low', 'bids_down', 'give_back', 'budget_more', 'budget_down'])
/** Lines at ads that Nexus cannot change leave every repair; a repair without a line goes too. */
async function oursOnly(alerts: Alert[]): Promise<Alert[]> {
  const mine = (a: Alert, c: AdsTodayChoice) => a.channel === 'amazon' && WRITES.has(c.repair), ids = [...new Set(alerts.flatMap((a) => a.choices.filter((c) => mine(a, c)).flatMap((c) => c.lines.flatMap((l) => l.campaign?.id ?? []))))]
  const other = new Set(ids.length ? (await prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, adProduct: true, type: true } })).filter((c) => !isOurs(c)).map((c) => c.id) : [])
  return alerts.map((a) => {
    if (!a.choices.some((c) => mine(a, c))) return a
    const choices = a.choices.map((c) => { if (!mine(a, c)) return c; const lines = c.lines.filter((l) => !other.has(l.campaign?.id ?? '')); return { ...c, lines, ...leftOut((c.out?.other ?? 0) + c.lines.length - lines.length, c.out?.limit ?? 0, c.out?.lately ?? 0) } }), kept = choices.filter((c) => !mine(a, c) || c.lines.length > 0), more = kept.find((c) => c.repair === 'budget_more')
    // Nothing is left to change: the way on says why.
    const why = kept.some((c) => mine(a, c)) ? undefined : choices.find((c) => c.out)?.out, looks = kept.length ? kept : [LOOK]
    return { ...a, choices: why ? looks.map((c) => (c.repair === 'look' ? { ...c, out: why } : c)) : looks, ...('more' in a.facts ? { facts: { ...a.facts, more: more ? more.lines.reduce((n, l) => n + Number(l.next!.v) - Number(l.now!.v), 0) : 0 } } : {}) }
  })
}

// ── the numbers of the campaigns ────────────────────────────────────────────────────────────────

interface Row { id: string; name: string; market: string | null; currency: string | null; bidding: unknown; cost: bigint; sales: bigint; orders: bigint; clicks: bigint; beforecost: bigint; beforesales: bigint }
/** Nexus' own goal when nobody set one. It is an alert's limit, never a target of a bid. */
const NO_GOAL = 0.5
async function numberAlerts(days: number, limits: Limits, now: Date): Promise<{ alerts: Alert[]; campaigns: number }> {
  const today = budgetDayStart(now), from = new Date(today.getTime() - days * DAY), before = new Date(today.getTime() - 2 * days * DAY)
  const [rows, state] = await Promise.all([
    read<Row>(`SELECT c.id, c.name, c.marketplace AS market, c."dailyBudgetCurrency" AS currency, c."dynamicBidding" AS bidding,
        COALESCE(SUM(p."costMicros") FILTER (WHERE p.date >= $1), 0)::bigint AS cost, COALESCE(SUM(p."sales7dCents") FILTER (WHERE p.date >= $1), 0)::bigint AS sales, COALESCE(SUM(p."orders7d") FILTER (WHERE p.date >= $1), 0)::bigint AS orders,
        COALESCE(SUM(p.clicks) FILTER (WHERE p.date >= $1), 0)::bigint AS clicks, COALESCE(SUM(p."costMicros") FILTER (WHERE p.date < $1), 0)::bigint AS beforecost, COALESCE(SUM(p."sales7dCents") FILTER (WHERE p.date < $1), 0)::bigint AS beforesales
      FROM "Campaign" c LEFT JOIN "AmazonAdsDailyPerformance" p ON p."localEntityId" = c.id AND p."entityType" = 'CAMPAIGN' AND p.date >= $2 AND p.date < $3 AND ${AMS}
      WHERE c.status = 'ENABLED' GROUP BY c.id`, [from, before, today]),
    prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: { defaultTargetAcosPct: true } }),
  ])
  const account = state?.defaultTargetAcosPct ? state.defaultTargetAcosPct / 100 : null, cents = (micros: bigint) => Math.round(Number(micros) / 10_000)
  const facts = rows.map((r): CampaignDays => {
    const own = Number((r.bidding as { targetAcos?: unknown } | null)?.targetAcos), goal = Number.isFinite(own) && own > 0 ? (own > 5 ? own / 100 : own) : null
    return { id: r.id, name: r.name, market: r.market, currency: r.currency, product: null, costCents: cents(r.cost), salesCents: Number(r.sales), orders: Number(r.orders), clicks: Number(r.clicks), beforeCostCents: cents(r.beforecost), beforeSalesCents: Number(r.beforesales), goal: goal ?? account ?? NO_GOAL, goalFrom: goal ? 'campaign' : account ? 'account' : 'nexus' }
  })
  const found = troublesOf(facts, limits), ids = [...new Set(found.map((f) => f.row.id))]
  if (!ids.length) return { alerts: [], campaigns: rows.length }
  const places = await placesOf({ amazon: ids })
  for (const f of facts) f.product = places.amazon(f.id).product
  const groups = groupsOf(found), dear = groups.filter((g) => g.trouble === 'too_expensive'), [series, bids, keywords, settings] = await Promise.all([
    daysOf(ids, new Date(today.getTime() - Math.max(14, days) * DAY), today), bidsOf(ids), dear.length ? keywordsOf([...new Set(dear.flatMap((g) => g.rows.map((r) => r.id)))], new Date(today.getTime() - Math.max(14, days) * DAY), today) : [],
    prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, dailyBudget: true, bidsSuppressedAt: true, minBudgetCents: true, maxBudgetCents: true } }),
  ])
  const set = new Map(settings.map((s) => [s.id, s])), goals = new Map(dear.flatMap((g) => g.rows.map((r) => [r.id, r.goal] as const))), worth = keywords.filter((k) => k.ours && tooDear(k, goals.get(k.campaign.id)!))
  const bidsAt = await bidsWithin(worth.map((k) => ({ id: k.id, adGroupId: k.adGroupId, campaignId: k.campaign.id, now: k.bidCents, next: lowerBid(k.bidCents) }))).catch((e: unknown) => { logger.warn('[ads-today] the limits of the bids could not be read, so the server asks at the send', { error: e instanceof Error ? e.message : String(e) }); return new Map<string, Within>() }), lately = await justMoved('AD_TARGET', worth.map((k) => ({ id: k.id, field: 'bid', now: k.bidCents })), now)
  // A bid or a budget that went down in the last days is not lowered again from the numbers of before it.
  const budgets = await justMoved('CAMPAIGN', settings.map((s) => ({ id: s.id, field: 'dailyBudget', now: Number(s.dailyBudget) })), now)
  return { campaigns: rows.length, alerts: groups.map((g): Alert => ({ ...head(g, days), chart: chartOf(g, series), choices: choicesOf(g, bids, keywords, { at: bidsAt, lately }, (id) => { const s = set.get(id); return { budgetCents: Math.round(Number(s?.dailyBudget ?? 0) * 100), low: !!s?.bidsSuppressedAt, lately: budgets.get(movedKey(id, 'dailyBudget'))?.way === 'down', band: { min: s?.minBudgetCents ?? null, max: s?.maxBudgetCents ?? null } } }) })) }
}
function head(g: Group, days: number): Omit<Alert, 'chart' | 'choices'> {
  const goals = [...new Set(g.rows.map((r) => r.goal))]
  return {
    id: g.key, trouble: g.trouble, serious: g.serious, channel: 'amazon', market: g.market, currency: g.currency, product: g.product, campaigns: g.rows.map((r) => ({ id: r.id, name: r.name })), moneyCents: g.moneyCents, since: null,
    facts: { days, cost: g.sums.cost, sales: g.sums.sales, orders: g.sums.orders, clicks: g.sums.clicks, beforeCost: g.sums.beforeCost, beforeSales: g.sums.beforeSales, goal: goals.length === 1 ? Math.round(goals[0]! * 1000) / 10 : null, goalFrom: goals.length === 1 ? g.rows[0]!.goalFrom : null, markets: new Set(g.rows.map((r) => r.market)).size },
  }
}
type Day = { id: string; day: string; cost: number; sales: number; clicks: number }
async function daysOf(ids: string[], from: Date, to: Date): Promise<Day[]> {
  return (await read<{ id: string; day: Date; cost: bigint; sales: bigint; clicks: bigint }>(`SELECT p."localEntityId" AS id, p.date AS day, SUM(p."costMicros")::bigint AS cost, COALESCE(SUM(p."sales7dCents"), 0)::bigint AS sales, SUM(p.clicks)::bigint AS clicks FROM "AmazonAdsDailyPerformance" p
    WHERE p."entityType" = 'CAMPAIGN' AND p."localEntityId" = ANY($1::text[]) AND p.date >= $2 AND p.date < $3 AND ${AMS} GROUP BY 1, 2`, [ids, from, to])).map((r) => ({ id: r.id, day: ymd(r.day), cost: Number(r.cost) / 10_000, sales: Number(r.sales), clicks: Number(r.clicks) }))
}
const WHAT = { no_sale: 'clicks', too_expensive: 'acos', spend_jump: 'cost', sales_drop: 'sales' } as const
/** The 14 days of its chart; a day without a line is a day nobody spent. */
function chartOf(g: Group, all: readonly Day[]): Alert['chart'] {
  const ids = new Set(g.rows.map((r) => r.id)), mine = all.filter((d) => ids.has(d.id)), days = [...new Set(all.map((d) => d.day))].sort().slice(-14), what = WHAT[g.trouble as keyof typeof WHAT]
  if (!days.length || !what) return null
  const at = (day: string, of: 'cost' | 'sales' | 'clicks') => mine.filter((d) => d.day === day).reduce((n, d) => n + d[of], 0)
  return { what, days, values: days.map((d) => (what === 'acos' ? (at(d, 'sales') > 0 ? Math.round((at(d, 'cost') / at(d, 'sales')) * 1000) / 10 : null) : Math.round(at(d, what)))), limit: what === 'acos' ? Math.round(g.rows[0]!.goal * 1000) / 10 : null }
}
interface Bids { id: string; low: number; high: number }
const bidsOf = async (ids: string[]): Promise<Map<string, Bids>> => new Map((await read<Bids>(`SELECT g."campaignId" AS id, MIN(t."bidCents")::int AS low, MAX(t."bidCents")::int AS high FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId"
  WHERE g."campaignId" = ANY($1::text[]) AND t."isNegative" = false AND t.status = 'ENABLED' AND t."bidCents" > 0 GROUP BY 1`, [ids])).map((b) => [b.id, b]))
type Word = KeywordDays & { adGroupId: string; /** Nexus can change its bid. */ ours: boolean }
async function keywordsOf(ids: string[], from: Date, to: Date): Promise<Word[]> {
  const rows = await read<{ id: string; name: string; gid: string; cid: string; cname: string; product: string | null; type: string | null; bid: number; cost: bigint; sales: bigint; clicks: bigint; orphanedAt: Date | null; orphanReason: string | null; kind: string }>(`SELECT t.id, t."orphanedAt", t."orphanReason", t.kind::text AS kind, t."expressionValue" AS name, g.id AS gid, c.id AS cid, c.name AS cname, c."adProduct" AS product, c.type::text AS type, t."bidCents" AS bid, SUM(p."costMicros")::bigint AS cost, COALESCE(SUM(p."sales7dCents"), 0)::bigint AS sales, SUM(p.clicks)::bigint AS clicks
    FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" JOIN "AmazonAdsDailyPerformance" p ON p."entityType" = 'AD_TARGET' AND p."entityId" = t."externalTargetId" AND p.date >= $2 AND p.date < $3 AND ${AMS}
    WHERE c.id = ANY($1::text[]) AND t."isNegative" = false AND t.status = 'ENABLED' AND t."suppressedFromBidCents" IS NULL GROUP BY t.id, g.id, c.id`, [ids, from, to])
  // What Amazon does not have any more takes no bid, so the repair does not name it.
  return rows.filter(takesBid).map((r) => ({ id: r.id, name: r.name, campaign: { id: r.cid, name: r.cname }, adGroupId: r.gid, ours: isOurs({ adProduct: r.product, type: r.type }), bidCents: r.bid, costCents: Math.round(Number(r.cost) / 10_000), salesCents: Number(r.sales), clicks: Number(r.clicks) }))
}
/** The lowest bid a stop puts (ads-bid-suppression.service.ts): the ad stays on and costs almost nothing. */
export const VERY_LOW = 2
function choicesOf(g: Group, bids: ReadonlyMap<string, Bids>, keywords: readonly Word[], may: { at: ReadonlyMap<string, Within>; lately: ReadonlyMap<string, JustMoved> }, set: (id: string) => { budgetCents: number; low: boolean; lately: boolean; band: Band }): AdsTodayChoice[] {
  const low: AdsTodayChoice = { repair: 'bids_low', more: 'cost', held: null, lines: g.rows.filter((r) => !set(r.id).low).map((r) => { const b = bids.get(r.id); return line(r.id, r.name, { id: r.id, name: r.name }, b ? money(b.low, b.high) : null, money(VERY_LOW), money(r.costCents)) }) }
  // Which searches are waste is judged by the page Negative targeting: its lines are read when the window asks for them.
  const block: AdsTodayChoice = { repair: 'block', more: 'cost', lines: [], held: null }
  if (g.trouble === 'no_sale') return [low, block]
  if (g.trouble === 'too_expensive') {
    const goal = new Map(g.rows.map((r) => [r.id, r.goal])), dear = keywords.filter((k) => goal.has(k.campaign.id) && tooDear(k, goal.get(k.campaign.id)!)), own = dear.filter((k) => k.ours), free = own.filter((k) => may.lately.get(movedKey(k.id, 'bid'))?.way !== 'down')
    const { lines, limit } = inLimits(free, (k) => { const at = may.at.get(k.id); return at ? at.next : lowerBid(k.bidCents) }), list = lines.sort((a, b) => b.l.costCents - a.l.costCents).slice(0, 200)
    // Every keyword that costs too much is lowered already, or is at a limit: then "very low" for the whole campaign is no next step.
    const out = leftOut(dear.length - own.length, limit, own.length - free.length)
    return [...(list.length ? [{ repair: 'bids_down' as const, more: 'acos' as const, held: null, lines: list.map(({ l: k, next }) => line(k.id, k.name, k.campaign, money(k.bidCents), money(next), k.salesCents ? percent(Math.round((k.costCents / k.salesCents) * 1000) / 10) : word('no_sale'))), ...out }] : own.length ? [{ ...LOOK, ...out }] : []), block, ...(own.length ? [] : [low])]
  }
  if (g.trouble === 'spend_jump') {
    const rows = g.rows.filter((r) => set(r.id).budgetCents > 100), free = rows.filter((r) => !set(r.id).lately), { lines, limit } = inLimits(free, (r) => { const { budgetCents: b, band } = set(r.id); return lowerWithin(b, Math.max(100, Math.round(b * 0.7)), band) })
    return [{ repair: 'budget_down', more: 'cost', held: null, lines: lines.map(({ l: r, next }) => line(r.id, r.name, { id: r.id, name: r.name }, money(set(r.id).budgetCents), money(next), money(r.costCents))), ...leftOut(0, limit, rows.length - free.length) }, LOOK]
  }
  return [LOOK]
}

// ── the month of a market ───────────────────────────────────────────────────────────────────────

/** How many campaigns are paused at the limit of this market ("Pause Brands at the limit"). */
const willPause = (months: Awaited<ReturnType<typeof amazonMonth>>, market: string): number => { const b = months.find((m) => m.market === market && !m.tag)?.brands; return b?.on ? b.campaigns : 0 }
async function monthAlerts(limits: Limits, now: Date): Promise<Alert[]> {
  const months = isOn(limits, 'month_budget') || isOn(limits, 'month_goes_on') || isOn(limits, 'still_paused') ? await amazonMonth(now) : [], paused = isOn(limits, 'still_paused') ? stillPausedAlerts(months) : []
  // Whether the budget guard works is asked only when there is something to say: that question makes the row of the ads switches when none is there yet.
  const atLimit = isOn(limits, 'month_goes_on') ? goesOnAlerts(months, adsMonthOf(now), now, true) : [], goesOn = atLimit.length && (await budgetEnforceMode()).live ? atLimit : []
  if (!isOn(limits, 'month_budget')) return [...paused, ...goesOn]
  const bm = await analyzeBudgetManager({ now }), out: Alert[] = [...paused, ...goesOn]
  for (const r of bm.rows) {
    if (r.spendCents == null || r.tag || !r.monthlyBudgetCents) continue
    const daily = r.daily.slice(0, bm.elapsedDays), done = daily.reduce((n, v) => n + v, 0), ends = monthEnds({ budgetCents: r.monthlyBudgetCents, daily, daysInMonth: bm.daysInMonth, overPct: limitOf(limits, 'month_budget') })
    if (!ends) continue
    const campaigns = await prisma.campaign.findMany({ where: { marketplace: r.marketplace, status: 'ENABLED', liveBidWritesEnabled: true, dailyBudget: { gt: 1 } }, select: { id: true, name: true, dailyBudget: true, minBudgetCents: true, maxBudgetCents: true, dailyBudgetCurrency: true }, orderBy: { dailyBudget: 'desc' }, take: 300 })
    const cents = (c: { dailyBudget: unknown }) => Math.round(Number(c.dailyBudget) * 100), { lines, limit } = inLimits(campaigns, (c) => lowerWithin(cents(c), Math.max(100, Math.round(cents(c) * 0.7)), { min: c.minBudgetCents, max: c.maxBudgetCents })), down = lines.map(({ l: c, next }) => line(c.id, c.name, { id: c.id, name: c.name }, money(cents(c)), money(next))), need = Math.ceil((r.monthlyBudgetCents + ends.missingCents) / 100) * 100
    out.push({
      id: `month_budget|${r.marketplace}|${bm.month}`, trouble: 'month_budget', serious: ends.day <= bm.daysInMonth - 2, channel: 'amazon', market: r.marketplace, currency: campaigns[0]?.dailyBudgetCurrency ?? 'EUR', product: null, campaigns: [], moneyCents: ends.missingCents, since: null,
      facts: { spent: done, budget: r.monthlyBudgetCents, perDay: ends.perDayCents, endDay: ends.day, month: bm.month, days: bm.daysInMonth, paced: r.autoPacing ? 1 : 0, stops: r.stopOverSpend ? 1 : 0, goesOn: months.find((m) => m.market === r.marketplace && !m.tag)?.goesOn?.campaigns ?? 0, ...(willPause(months, r.marketplace) ? { pauses: willPause(months, r.marketplace) } : {}), planId: r.id }, chart: { what: 'cost', days: r.daily.slice(0, bm.elapsedDays).map((_, i) => `${bm.month}-${String(i + 1).padStart(2, '0')}`), values: r.daily.slice(0, bm.elapsedDays).reduce<number[]>((a, v) => [...a, (a.at(-1) ?? 0) + v], []), limit: r.monthlyBudgetCents },
      choices: [{ repair: 'budget_down', more: null, held: null, lines: down, ...leftOut(0, limit) }, { repair: 'month_more', more: null, held: null, lines: [line(r.marketplace, r.marketplace, null, money(r.monthlyBudgetCents), money(need))] }],
    })
  }
  return out
}

// ── budgets that are empty before the evening ───────────────────────────────────────────────────

async function emptyAlerts(limits: Limits, now: Date): Promise<Alert[]> {
  if (!isOn(limits, 'out_of_budget')) return []
  const { rows, days } = await runsOut({ days: 14 }, now), most = rows.filter((r) => r.days >= limitOf(limits, 'out_of_budget')), ids = most.map((r) => r.campaignId)
  if (!ids.length) return []
  const [campaigns, sold] = await Promise.all([
    prisma.campaign.findMany({ where: { id: { in: ids }, status: 'ENABLED' }, select: { id: true, name: true, marketplace: true, dailyBudget: true, maxBudgetCents: true, dailyBudgetCurrency: true } }),
    read<{ id: string; orders: number }>(`SELECT p."localEntityId" AS id, COALESCE(SUM(p."orders7d"), 0)::int AS orders FROM "AmazonAdsDailyPerformance" p WHERE p."entityType" = 'CAMPAIGN' AND p."localEntityId" = ANY($1::text[]) AND p.date >= $2 AND ${AMS} GROUP BY 1`, [ids, new Date(budgetDayStart(now).getTime() - 14 * DAY)]),
  ])
  // Only campaigns that sell: more money for one that does not is no repair.
  const sells = new Set(sold.filter((s) => s.orders > 0).map((s) => s.id)), by = new Map<string, Array<(typeof campaigns)[number]>>()
  for (const c of campaigns) if (sells.has(c.id)) { const k = `${c.marketplace}|${c.dailyBudgetCurrency}`; by.set(k, [...(by.get(k) ?? []), c]) }
  return [...by.values()].map((list): Alert => {
    const cents = (x: { dailyBudget: unknown }) => Math.round(Number(x.dailyBudget) * 100), of = (x: { id: string }) => most.find((r) => r.campaignId === x.id)!, free = list.filter((x) => of(x).moved?.way !== 'up'), can = inLimits(free, (x) => higherWithin(cents(x), of(x).nextCents, { min: null, max: x.maxBudgetCents }))
    const lines = can.lines.map(({ l: c, next }) => { const r = of(c); return { days: r.days, minute: r.minute, l: line(c.id, c.name, { id: c.id, name: c.name }, money(cents(c)), money(next), r.minute == null ? null : word(`${String(Math.floor(r.minute / 60)).padStart(2, '0')}:${String(r.minute % 60).padStart(2, '0')}`)) } }).sort((a, b) => (a.minute ?? 1440) - (b.minute ?? 1440))
    const c = list[0]!, times = list.flatMap((x) => of(x).minute ?? [])
    return {
      id: `out_of_budget|${c.marketplace}`, trouble: 'out_of_budget', serious: false, channel: 'amazon', market: c.marketplace, currency: c.dailyBudgetCurrency, product: null, campaigns: list.map((x) => ({ id: x.id, name: x.name })), moneyCents: null, since: null, chart: null,
      facts: { n: list.length, of: days, most: Math.max(...list.map((x) => of(x).days)), first: times.length ? Math.min(...times) : null, last: times.length ? Math.max(...times) : null, more: lines.reduce((n, x) => n + Number(x.l.next!.v) - Number(x.l.now!.v), 0) }, choices: [{ repair: 'budget_more', more: 'empty_at', held: null, lines: lines.map((x) => x.l), ...leftOut(0, can.limit, list.length - free.length) }],
    }
  })
}

// ── is Nexus the same as Amazon? ────────────────────────────────────────────────────────────────

async function comparedAlerts(limits: Limits, now: Date): Promise<Alert[]> {
  if (!isOn(limits, 'not_compared') || !(await prisma.campaign.count({ where: { externalCampaignId: { not: null }, status: 'ENABLED' }, take: 1 }))) return []
  const last = await prisma.cronRun.findFirst({ where: { jobName: 'ads-structural-reconcile', status: 'SUCCESS' }, orderBy: { startedAt: 'desc' }, select: { finishedAt: true, startedAt: true } }), at = last?.finishedAt ?? last?.startedAt ?? null, hours = at ? (now.getTime() - at.getTime()) / 3_600_000 : null
  if (hours !== null && hours <= limitOf(limits, 'not_compared')) return []
  return [{ id: 'not_compared|amazon', trouble: 'not_compared', serious: hours === null || hours > 48, channel: 'amazon', market: null, currency: null, product: null, campaigns: [], moneyCents: null, since: at?.toISOString() ?? null, facts: { hours: hours === null ? null : Math.floor(hours) }, chart: null, choices: [LOOK] }]
}
