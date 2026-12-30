/**
 * What the Budgets page and the page of one budget schedule read, and the two writes they send in one request
 * (routes/advertising-money-pages.routes.ts).
 *
 *   budgetBoard      one read for the page: every campaign with its budget, its own budget while a schedule holds it, its
 *                    start value, 30 days, what its product earns up to and whether Nexus may change it; every budget
 *                    schedule as it is stored, with what stands on each of its campaigns; who moved budgets in 7 days.
 *   runsOut          the campaigns that run out of money: on how many days, when, and a budget that should last the day; and
 *                    who changed the budget in the last days, for then these empty days are of before it (just-moved.ts).
 *   emptyHours       in which hours of the week the money was gone, for some campaigns or for all.
 *   scheduleEffect   the campaigns of one schedule before it began and now.
 *   scheduleHistory  who changed a schedule, and when.
 *   setBudgets, setStartValues   many campaigns in one request: each line through the same function, gates and limits as the
 *                    one-campaign routes (PATCH /advertising/campaigns/:id and …/guardrails), answered line by line.
 */
import { Prisma } from '@prisma/client'
import { settledLagDays } from '@nexus/shared/data-vintage'
import prisma from '../../../db.js'
import type { BSApplied } from '../../../jobs/ad-budget-schedule.job.js'
import { excludeAmsDailySql } from '../../ads-core/ams-daily.js'
import { adsMode } from '../ads-api-client.js'
import { budgetEngineMode } from '../ads-budget-engine-mode.js'
import type { AdsActor } from '../ads-mutation.service.js'
import { budgetDayMoveBounds } from '../ads-write-gate.js'
import { isCampaignOutOfBudget, isOutOfBudget, outOfBudgetWords } from '../delivery-reasons.js'
import type { StopWindow } from '../stop-window.js'
import { beforeAfter, emptyGrid, moverOf, ownBudgetCents, scheduleStates, usualEmptyAt, type EmptyDay, type MoverKind } from './pure.js'
import { justMoved, movedBudget, movedKey } from './just-moved.js'
import { currencyOf, limitAnswer, limitsOf, moverNames, programOf, writeRule } from './shared.js'

const HOME = 'Europe/Rome', DAY = 86_400_000
const n = (v: bigint | number | null | undefined) => Number(v ?? 0)
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100)
type Records = Record<string, BSApplied>
const recordsOf = (v: unknown) => (v ?? {}) as Records
const idsIn = (v: unknown) => (Array.isArray(v) ? (v as Array<{ id?: unknown }>).map((c) => String(c?.id ?? '')).filter(Boolean) : [])

/** Do the schedules set anything now, and if not, why. */
async function engineNow() {
  const m = await budgetEngineMode('budget-schedules')
  return { sets: m.live || m.label === 'Sandbox', state: m.label === 'Stopped' ? 'stopped' as const : m.label === 'Suggest only' ? 'ask' as const : m.label === 'Off' ? 'off' as const : 'on' as const }
}

export async function budgetBoard(now: Date = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * DAY), dayAgo = new Date(now.getTime() - DAY)
  const [campaigns, money, schedules, moves, mayWrite, currency, engine] = await Promise.all([
    prisma.campaign.findMany({
      where: { status: { not: 'ARCHIVED' } }, orderBy: { name: 'asc' },
      select: { id: true, name: true, marketplace: true, portfolioId: true, status: true, type: true, adProduct: true, targetingType: true, dailyBudget: true, budgetBaselineCents: true, minBudgetCents: true, maxBudgetCents: true, liveBidWritesEnabled: true, pinBudget: true, bidsSuppressedAt: true, deliveryReasons: true },
    }),
    prisma.$queryRaw<Array<{ id: string; cost: bigint; sales: bigint; orders: bigint; clicks: bigint; week: bigint }>>`
      SELECT c.id, SUM(p."costMicros")::bigint AS cost, COALESCE(SUM(p."sales7dCents"), 0)::bigint AS sales, COALESCE(SUM(p."orders7d"), 0)::bigint AS orders, SUM(p.clicks)::bigint AS clicks,
             COALESCE(SUM(p."costMicros") FILTER (WHERE p.date >= CURRENT_DATE - 7), 0)::bigint AS week
        FROM "AmazonAdsDailyPerformance" p JOIN "Campaign" c ON c.id = p."localEntityId" OR (p."localEntityId" IS NULL AND c."externalCampaignId" = p."entityId")
       WHERE p."entityType" = 'CAMPAIGN' AND p.date >= (CURRENT_DATE - 30) AND ${Prisma.raw(excludeAmsDailySql('p'))} GROUP BY c.id`,
    prisma.budgetSchedule.findMany({ where: { kind: 'BUDGET' }, orderBy: [{ enabled: 'desc' }, { name: 'asc' }] }),
    prisma.$queryRaw<Array<{ campaignId: string; actor: string | null; day: string; changes: bigint; today: bigint; landed: bigint; lost: bigint; last: Date }>>`
      SELECT "entityId" AS "campaignId", "userId" AS actor, to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${HOME}, 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS changes,
             COUNT(*) FILTER (WHERE "createdAt" >= ${dayAgo})::bigint AS today,
             COUNT(*) FILTER (WHERE "createdAt" >= ${dayAgo} AND "amazonResponseStatus" = 'SUCCESS')::bigint AS landed,
             COUNT(*) FILTER (WHERE "createdAt" >= ${dayAgo} AND "amazonResponseStatus" IN ('FAILED', 'SKIPPED', 'CANCELLED'))::bigint AS lost, MAX("createdAt") AS last
        FROM "AdvertisingActionLog" WHERE "actionType" = 'AD_BUDGET_UPDATE' AND "entityType" = 'CAMPAIGN' AND "createdAt" >= ${weekAgo} GROUP BY 1, 2, 3`,
    writeRule(), currencyOf(), engineNow(),
  ])
  const queueIds = [...new Set(schedules.flatMap((s) => Object.values(recordsOf(s.lastApplied)).flatMap((r) => (r?.outboundQueueId ? [r.outboundQueueId] : []))))]
  const [queued, limits] = await Promise.all([
    queueIds.length ? prisma.outboundSyncQueue.findMany({ where: { id: { in: queueIds } }, select: { id: true, syncStatus: true, errorMessage: true } }) : Promise.resolve([]),
    limitsOf(campaigns),
  ])
  const queue = new Map(queued.map((r) => [r.id, { syncStatus: String(r.syncStatus), errorMessage: r.errorMessage }]))
  const moneyOf = new Map(money.map((m) => [m.id, m]))
  const holding = new Map<string, BSApplied[]>()
  for (const s of schedules) if (s.enabled) for (const id of idsIn(s.campaigns)) { const r = recordsOf(s.lastApplied)[id]; if (r) holding.set(id, [...(holding.get(id) ?? []), r]) }

  const movers = moves.map((m) => ({ ...m, ...moverOf(m.actor) })), names = await moverNames(movers)
  const byMover = new Map<string, { campaignId: string; day: string; kind: MoverKind; id: string | null; name: string | null; changes: number; today: number; landed: number; lost: number; last: string }>()
  for (const m of movers) {
    const key = [m.campaignId, m.day, m.kind, m.id].join('|'), was = byMover.get(key), last = m.last.toISOString()
    byMover.set(key, { campaignId: m.campaignId, day: m.day, kind: m.kind, id: m.id, name: m.id ? names.get(m.id) ?? null : null, changes: (was?.changes ?? 0) + n(m.changes), today: (was?.today ?? 0) + n(m.today), landed: (was?.landed ?? 0) + n(m.landed), lost: (was?.lost ?? 0) + n(m.lost), last: was && was.last > last ? was.last : last })
  }
  const { dropPct, risePct, riseAbsCents } = budgetDayMoveBounds(0)
  return {
    now: now.toISOString(), test: adsMode() === 'sandbox', engine, dayLimit: { dropPct, risePct, riseAbsCents },
    campaigns: campaigns.map((c) => {
      const m = moneyOf.get(c.id), live = cents(c.dailyBudget), no = mayWrite(c)
      return {
        id: c.id, name: c.name, program: programOf(c), marketplace: c.marketplace, currency: currency(c.marketplace), portfolioId: c.portfolioId, status: String(c.status), targeting: c.targetingType,
        budgetCents: live, ownBudgetCents: ownBudgetCents(live, holding.get(c.id) ?? []), startCents: c.budgetBaselineCents, minCents: c.minBudgetCents, maxCents: c.maxBudgetCents,
        spendCents: Math.round(n(m?.cost) / 10_000), salesCents: n(m?.sales), orders: n(m?.orders), clicks: n(m?.clicks), spent7d: n(m?.week) > 0, ...limitAnswer(limits.get(c.id)),
        noWrite: no, locked: c.pinBudget, lowSince: c.bidsSuppressedAt?.toISOString() ?? null, outNow: isCampaignOutOfBudget(c.deliveryReasons), outWhy: isOutOfBudget(c.deliveryReasons) ? outOfBudgetWords(c.deliveryReasons) : null,
      }
    }),
    schedules: schedules.map((s) => ({
      id: s.id, name: s.name, type: s.type, enabled: s.enabled, timezone: s.timezone, windows: s.windows, campaigns: s.campaigns, chartPrefs: s.chartPrefs, excludeDates: s.excludeDates,
      startDate: s.startDate?.toISOString() ?? null, endDate: s.endDate?.toISOString() ?? null, neverExpire: s.neverExpire, changedAt: s.updatedAt.toISOString(), madeAt: s.createdAt.toISOString(), lastLook: s.lastEvaluatedAt?.toISOString() ?? null,
      states: scheduleStates(s.campaigns, s.lastApplied, queue),
    })),
    moves: [...byMover.values()],
  }
}

/** The first moment of each budget day at which all of the budget was spent, and when there was money again. */
async function emptyDays(from: Date, campaignIds: readonly string[] | null, markets: readonly string[] | null): Promise<{ days: EmptyDay[]; watched: string[]; watchedBy: Map<string, number> }> {
  const some = campaignIds ? Prisma.sql`AND "campaignId" = ANY(${[...campaignIds]}::text[])` : Prisma.empty
  const where = markets ? Prisma.sql`AND marketplace = ANY(${[...markets]}::text[])` : Prisma.empty
  const rows = await prisma.$queryRaw<Array<{ campaignId: string; day: string; from: Date | null; back: Date | null }>>`
    WITH s AS (SELECT "campaignId", "usageUpdatedAt"::date AS d, "usageUpdatedAt" AS at, percent FROM "AdBudgetUsageSample" WHERE "usageUpdatedAt" >= ${from} ${some} ${where}),
         f AS (SELECT "campaignId", d, MIN(at) FILTER (WHERE percent >= 100) AS "from" FROM s GROUP BY 1, 2),
         b AS (SELECT s."campaignId", s.d, MIN(s.at) AS back FROM s JOIN f ON f."campaignId" = s."campaignId" AND f.d = s.d WHERE s.at > f."from" AND s.percent < 100 GROUP BY 1, 2)
    SELECT f."campaignId", to_char(f.d, 'YYYY-MM-DD') AS day, f."from", b.back FROM f LEFT JOIN b ON b."campaignId" = f."campaignId" AND b.d = f.d`
  const watchedBy = new Map<string, number>()
  for (const r of rows) watchedBy.set(r.campaignId, (watchedBy.get(r.campaignId) ?? 0) + 1)
  return { days: rows.flatMap((r) => (r.from ? [{ campaignId: r.campaignId, day: r.day, from: r.from, to: r.back }] : [])), watched: [...new Set(rows.map((r) => r.day))], watchedBy }
}
const startOfDay = (now: Date, days: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - days * DAY)

export async function emptyHours(q: { campaignIds?: readonly string[] | null; markets?: readonly string[] | null; days: number; timezone?: string }, now: Date = new Date()) {
  const from = startOfDay(now, q.days), { days, watched } = await emptyDays(from, q.campaignIds ?? null, q.markets ?? null)
  return { from: from.toISOString().slice(0, 10), asked: q.days, ...emptyGrid(days, watched, q.timezone ?? HOME, now) }
}

/**
 * The campaigns that spent all of a day's budget in the last 14 full days (ads-budget-binding.service.ts: the spend of each
 * day against the budget of that day). When: from Amazon's own readings of today's use, else the last hour with a click.
 * The offered budget is the one that should last the day by the usual clicks of its market, never more than one day allows.
 */
export async function runsOut(q: { days: number }, now: Date = new Date()) {
  const { computeBudgetBinding } = await import('../ads-budget-binding.service.js')
  const from = startOfDay(now, q.days)
  const [bound, empty, clicks] = await Promise.all([
    computeBudgetBinding({ weeks: q.days / 7 }), emptyDays(from, null, null),
    prisma.$queryRaw<Array<{ market: string; hour: number; clicks: bigint }>>`
      SELECT marketplace AS market, hour, SUM(clicks)::bigint AS clicks FROM "AmazonAdsHourlyPerformance" WHERE "entityType" = 'CAMPAIGN' AND date >= ${from} GROUP BY 1, 2`,
  ])
  const dayOf = new Map<string, number[]>()
  for (const r of clicks) { const row = dayOf.get(r.market) ?? Array(24).fill(0) as number[]; row[r.hour] = n(r.clicks); dayOf.set(r.market, row) }
  const emptyBy = new Map<string, EmptyDay[]>()
  for (const d of empty.days) emptyBy.set(d.campaignId, [...(emptyBy.get(d.campaignId) ?? []), d])
  const today = now.toISOString().slice(0, 10)
  const dry = bound.campaigns.filter((c) => c.daysBinding > 0), moved = await justMoved('CAMPAIGN', dry.map((c) => ({ id: c.id, field: 'dailyBudget', now: c.currentBudgetCents / 100 })), now)
  const rows = dry.map((c) => {
    const mine = emptyBy.get(c.id) ?? [], minute = usualEmptyAt(mine, HOME) ?? (c.lastDeliveringHour == null ? null : Math.min(23 * 60 + 59, (c.lastDeliveringHour + 1) * 60))
    const day = dayOf.get(c.marketplace ?? '') ?? [], all = day.reduce((a, b) => a + b, 0), usual = usualUtcHour(mine)
    const share = all > 0 && usual != null ? day.slice(0, usual).reduce((a, b) => a + b, 0) / all : null
    const lasts = share ? c.currentBudgetCents / Math.max(0.3, share) : c.currentBudgetCents * Math.max(1.2, Math.min(1.5, c.maxRatio))
    const most = budgetDayMoveBounds(c.currentBudgetCents).ceilCents
    const last = mine.find((d) => d.day === today)
    return {
      campaignId: c.id, days: c.daysBinding, of: Math.max(c.daysWithSpend, c.daysBinding), topPct: Math.round(c.maxRatio * 100), guessed: c.approximate, minute, exact: mine.length > 0,
      emptySince: last && !last.to ? last.from.toISOString() : null, nextCents: Math.max(c.currentBudgetCents + 100, Math.floor(Math.min(most, lasts) / 100) * 100), moved: movedBudget(moved.get(movedKey(c.id, 'dailyBudget'))),
    }
  })
  return { days: q.days, from: bound.coverage.from, to: bound.coverage.to, usable: bound.coverage.daysUsable, rows }
}
/** The usual hour of the budget day (UTC) at which the money was gone. */
const usualUtcHour = (days: readonly EmptyDay[]): number | null => {
  if (!days.length) return null
  const at = days.map((d) => (d.from.getTime() - Date.parse(`${d.day}T00:00:00Z`)) / 3_600_000).sort((a, b) => a - b)
  return Math.max(1, Math.round(at[Math.floor((at.length - 1) / 2)]!))
}

/** "Did it help?": its campaigns, as many days before its first change as after it (14 at most), on settled days only. */
export async function scheduleEffect(id: string, now: Date = new Date()) {
  const s = await prisma.budgetSchedule.findFirst({ where: { id, kind: 'BUDGET' }, select: { id: true, campaigns: true } })
  if (!s) return null
  const ids = idsIn(s.campaigns)
  const first = await prisma.advertisingActionLog.findFirst({ where: { userId: `automation:budget-schedule-${id}`, actionType: 'AD_BUDGET_UPDATE' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
  const settled = new Date(startOfDay(now, 0).getTime() - settledLagDays('SPONSORED_PRODUCTS') * DAY)
  const span = first && ids.length ? beforeAfter(first.createdAt, settled) : null
  if (!span) return { first: first?.createdAt.toISOString() ?? null, ready: first ? new Date(first.createdAt.getTime() + (3 + settledLagDays('SPONSORED_PRODUCTS')) * DAY).toISOString() : null, days: null }
  const sums = async ([a, b]: [Date, Date]) => {
    const [r, empty] = await Promise.all([
      prisma.amazonAdsDailyPerformance.groupBy({ by: ['currencyCode'], where: { entityType: 'CAMPAIGN', localEntityId: { in: ids }, date: { gte: a, lte: b } }, _sum: { costMicros: true, sales7dCents: true, orders7d: true } }),
      emptyDays(a, ids, null),
    ])
    const inside = empty.days.filter((d) => d.day >= a.toISOString().slice(0, 10) && d.day <= b.toISOString().slice(0, 10)), watched = empty.watched.filter((d) => d <= b.toISOString().slice(0, 10))
    const grid = emptyGrid(inside, watched, HOME, new Date(b.getTime() + DAY)), one = r.length === 1 ? r[0]! : null
    return {
      watched: watched.length, emptyByHour: grid.campaigns, currency: one?.currencyCode ?? null, orders: r.reduce((x, y) => x + n(y._sum.orders7d), 0),
      ...(one ? { spendCents: Math.round(n(one._sum.costMicros) / 10_000 / span.days), salesCents: Math.round(n(one._sum.sales7dCents) / span.days), acosPct: n(one._sum.sales7dCents) ? Math.round((n(one._sum.costMicros) / 10_000 / n(one._sum.sales7dCents)) * 1000) / 10 : null } : {}),
    }
  }
  const [before, after] = await Promise.all([sums(span.before), sums(span.after)])
  return { first: first!.createdAt.toISOString(), ready: null, days: span.days, before, after }
}

/** Who changed a schedule, newest first. Only the names of the changed fields are kept, not the old values. */
export async function scheduleHistory(id: string) {
  const rows = await prisma.advertisingActionLog.findMany({ where: { entityType: 'BUDGET_SCHEDULE', entityId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, createdAt: true, userId: true, actionType: true, payloadAfter: true } })
  const users = [...new Set(rows.flatMap((r) => (r.userId?.startsWith('user:') ? [r.userId.slice(5)] : [])))]
  const people = users.length ? await prisma.userProfile.findMany({ where: { id: { in: users } }, select: { id: true, displayName: true } }).catch(() => []) : []
  const name = new Map(people.map((p) => [p.id, p.displayName]))
  return rows.map((r) => {
    const after = (r.payloadAfter ?? {}) as { fields?: unknown; enabled?: unknown }
    return { id: r.id, at: r.createdAt.toISOString(), by: moverOf(r.userId).kind, name: r.userId ? name.get(r.userId.slice(5)) ?? null : null, what: r.actionType === 'budget_schedule_create' ? 'made' as const : 'changed' as const, fields: Array.isArray(after.fields) ? after.fields.map(String) : [], on: typeof after.enabled === 'boolean' ? after.enabled : null }
  })
}

// ── the writes ──────────────────────────────────────────────────────────────────────────────────

export interface Line { id: string; ok: boolean; /** Nothing to change: it has this value. */ same?: true; error?: string; /** Past one of the person's own limits: goes with "Send it anyway". */ asks?: string[]; changedSince?: true; actionLogId?: string | null; /** The write while it waits: DELETE /mutations/:id stops it. */ queueId?: string | null; /** Until when, as the write path says it; absent: its normal waiting time. */ stopUntil?: string; /** What the page says of it in place of "sent". */ note?: string }
/** Runs `one` for each item, three at a time, in order; a throw is that line's own refusal. */
export async function lines<T extends { id: string }>(items: readonly T[], one: (item: T) => Promise<Line>): Promise<Line[]> {
  const out: Line[] = Array(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (next < items.length) { const i = next++; try { out[i] = await one(items[i]!) } catch (e) { out[i] = { id: items[i]!.id, ok: false, error: (e as Error).message } } }
  }))
  return out
}

/** Many daily budgets, each as a person's own edit: `updateCampaignWithSync` with the gate asked first, as PATCH /campaigns/:id. */
export async function setBudgets(items: ReadonlyArray<{ id: string; budget: number; saw: number }>, o: { actor: AdsActor; reason: string; confirmOwnLimits: boolean; stopWindow?: StopWindow }): Promise<Line[]> {
  const { updateCampaignWithSync } = await import('../ads-mutation.service.js')
  return lines(items, async (c) => {
    const r = await updateCampaignWithSync({ campaignId: c.id, patch: { dailyBudget: c.budget }, actor: o.actor, reason: o.reason, applyImmediately: false, manual: true, askGate: true, confirmOwnLimits: o.confirmOwnLimits, expected: { dailyBudget: c.saw }, stopWindow: o.stopWindow })
    if (r.ok) return { id: c.id, ok: true, actionLogId: r.actionLogId, queueId: r.outboundQueueId, ...(r.stopUntil ? { stopUntil: r.stopUntil } : {}), ...(r.error === 'no_changes' ? { same: true as const } : {}) }
    return { id: c.id, ok: false, error: r.error ?? 'Nexus did not take it.', ...(r.needsConfirmation ? { asks: r.needsConfirmation.limits.map((l) => l.reason) } : {}), ...(r.changedSince ? { changedSince: true as const } : {}) }
  })
}

/** Many start values (`null` takes one away). They stay in Nexus: rules count their % from them, nothing goes to Amazon. */
export async function setStartValues(items: ReadonlyArray<{ id: string; cents: number | null }>, actor: AdsActor): Promise<Line[]> {
  const { setCampaignGuardrails } = await import('../campaign-guardrail.service.js')
  const { isRefused } = await import('../../automation/service-outcome.js')
  return lines(items, async (c) => {
    const r = await setCampaignGuardrails(c.id, { budgetBaselineCents: c.cents }, actor)
    return isRefused(r) ? { id: c.id, ok: false, error: String((r.body as { error?: unknown }).error ?? 'refused') } : { id: c.id, ok: true }
  })
}
