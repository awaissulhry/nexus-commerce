/**
 * Bid page — GET /api/advertising/bids/clashes: the keywords two different automatic writers changed within 24 hours in the
 * last 7 days, each with the newest such pair by name. The count of the brain's diff view (bid-brain/read.ts writeStats)
 * says how many a day; this says which ones and who, so a person can put the rules in order. Read only.
 *
 * One read of the action log: two different writers within a day always have two neighbours that differ, so it compares
 * each automatic change with the one before it (a window over the bid's own changes). A write that never landed changed
 * nothing and is left out, as on the bids (bid-rows.service.ts loadChanges). Beside it, the week of the rules and the Brain:
 * their changes up and down, by day (the rules list's own count, bid-rules/read.ts changedOf). The scope is GET /advertising/bids's, every
 * status; another business's id is not found.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { BRAIN_ACTOR } from './bid-brain/live.js'
import { bidScopeWhere, filterTargetIds, type BidScopeQuery } from './bid-delivery.js'
import { labelFor } from './bid-grid.service.js'
import { authorOf, type ChangeAuthor } from './bid-owner.js'
import { authorNames, type Ref } from './bid-rows.service.js'
import { ARCHIVED_ADS_DOMAIN, isBidRule } from './bid-rules/pure.js'
import { ruleActors } from './bid-rules/read.js'

export interface ClashChange { by: ChangeAuthor; from: number; to: number; at: string }
export interface BidClash {
  targetId: string
  text: string
  match: string
  campaign: Ref
  adGroup: Ref
  market: string | null
  /** The two changes, the older one first. */
  first: ClashChange
  then: ClashChange
}
/** What the bid rules and the Brain changed in the same days: how many bids up and down, and how many each day (oldest first). */
export interface BidWeek { up: number; down: number; byDay: number[] }
export type BidClashesAnswer = { ok: true; rows: BidClash[]; days: number; total: number; week: BidWeek } | { ok: false; status: 404; error: string }

const DAY = 86_400_000
const DAYS = 7
/** A page lists this many; `total` counts them all. */
const MAX_ROWS = 500

interface PairRow { targetId: string; at: Date; actor: string; from: string | null; to: string | null; firstAt: Date; firstActor: string; firstFrom: string | null; firstTo: string | null }

export async function readBidClashes(q: BidScopeQuery, now: Date = new Date()): Promise<BidClashesAnswer> {
  const scope = await bidScopeWhere({ ...q, status: 'any' })
  if ('error' in scope) return scope
  const since = new Date(now.getTime() - DAYS * DAY)
  const week = await weekOf(q, since, now)
  const pairs = await prisma.$queryRaw<PairRow[]>(Prisma.sql`
    SELECT DISTINCT ON (w."targetId") w.* FROM (
      SELECT x."targetId", x.at, x.actor, x."from", x."to",
             lag(x.at) OVER p AS "firstAt", lag(x.actor) OVER p AS "firstActor", lag(x."from") OVER p AS "firstFrom", lag(x."to") OVER p AS "firstTo"
        FROM (
          SELECT l.id, l."entityId" AS "targetId", l."createdAt" AS at, regexp_replace(l."userId", '^(automation:)+', 'automation:') AS actor,
                 l."payloadBefore" ->> 'bidCents' AS "from", l."payloadAfter" ->> 'bidCents' AS "to"
            FROM "AdvertisingActionLog" l
           WHERE l."entityType" = 'AD_TARGET' AND l."actionType" = 'AD_BID_UPDATE' AND l."userId" LIKE 'automation:%'
             AND l."createdAt" >= ${new Date(since.getTime() - DAY)}
             AND COALESCE(l."amazonResponseStatus", '') NOT IN ('FAILED', 'SKIPPED', 'CANCELLED', 'SUPERSEDED')
        ) x
      WINDOW p AS (PARTITION BY x."targetId" ORDER BY x.at, x.id)
    ) w
     WHERE w.at >= ${since} AND w."firstActor" <> w.actor AND w.at - w."firstAt" <= interval '24 hours'
     ORDER BY w."targetId", w.at DESC`)
  if (!pairs.length) return { ok: true, rows: [], days: DAYS, total: 0, week }

  const [targets, names] = await Promise.all([
    prisma.adTarget.findMany({
      where: { AND: [scope.where, { id: { in: pairs.map((p) => p.targetId) } }] },
      select: { id: true, kind: true, expressionType: true, expressionValue: true, adGroup: { select: { id: true, name: true, campaign: { select: { id: true, name: true, marketplace: true } } } } },
    }),
    authorNames(pairs.flatMap((p) => [p.actor, p.firstActor])),
  ])
  const byId = new Map(targets.map((t) => [t.id, t]))
  const cents = (v: string | null) => { const n = Number(v); return v == null || !Number.isFinite(n) ? null : Math.round(n) }
  const href = (...parts: string[]) => `/marketing/ads/${parts.map(encodeURIComponent).join('/')}`
  const rows = pairs.flatMap((p): BidClash[] => {
    const t = byId.get(p.targetId)
    const first = authorOf(p.firstActor, names), then = authorOf(p.actor, names)
    const [a, b, c, d] = [cents(p.firstFrom), cents(p.firstTo), cents(p.from), cents(p.to)]
    // Two parts of one plan are one writer; a change without its numbers cannot be shown.
    if (!t || (first.kind === then.kind && first.id === then.id) || a == null || b == null || c == null || d == null) return []
    const { campaign } = t.adGroup
    const match = t.expressionType || 'UNKNOWN'
    return [{
      targetId: t.id, text: labelFor(t.expressionValue, t.kind || 'UNKNOWN', match).label, match, market: campaign.marketplace ?? null,
      campaign: { id: campaign.id, name: campaign.name, href: href('campaigns', campaign.id) },
      adGroup: { id: t.adGroup.id, name: t.adGroup.name, href: href('campaigns', campaign.id, 'ad-groups', t.adGroup.id) },
      first: { by: first, from: a, to: b, at: p.firstAt.toISOString() }, then: { by: then, from: c, to: d, at: p.at.toISOString() },
    }]
  }).sort((x, y) => y.then.at.localeCompare(x.then.at))
  return { ok: true, rows: rows.slice(0, MAX_ROWS), days: DAYS, total: rows.length, week }
}

async function weekOf(q: BidScopeQuery, since: Date, now: Date): Promise<BidWeek> {
  const rules = await prisma.automationRule.findMany({ where: { domain: { in: ['advertising', ARCHIVED_ADS_DOMAIN] } }, select: { id: true, actions: true } })
  const actors = [BRAIN_ACTOR, ...rules.filter((r) => isBidRule(r.actions)).flatMap((r) => ruleActors(r.id))]
  const inLists = await filterTargetIds(q)
  const ids = 'error' in inLists ? [] : inLists.ids
  const markets = [...new Set([q.market, ...(q.markets ?? [])].filter((m): m is string => !!m).map((m) => m.toUpperCase()))]
  const place = markets.length ? Prisma.sql`JOIN "AdTarget" t ON t.id = l."entityId" JOIN "AdGroup" g ON g.id = t."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" AND c.marketplace = ANY(${markets}::text[])` : Prisma.empty
  const rows = await prisma.$queryRaw<Array<{ day: string; up: number; down: number }>>(Prisma.sql`
    SELECT x.day, sum(CASE WHEN x.after > x.before THEN 1 ELSE 0 END)::int AS up, sum(CASE WHEN x.after < x.before THEN 1 ELSE 0 END)::int AS down
      FROM (
        SELECT to_char(l."createdAt", 'YYYY-MM-DD') AS day, (l."payloadBefore" ->> 'bidCents')::numeric AS before, (l."payloadAfter" ->> 'bidCents')::numeric AS after
          FROM "AdvertisingActionLog" l ${place}
         WHERE l."entityType" = 'AD_TARGET' AND l."actionType" = 'AD_BID_UPDATE' AND l."userId" = ANY(${actors}::text[]) AND l."createdAt" >= ${since}
           AND COALESCE(l."amazonResponseStatus", '') NOT IN ('FAILED', 'SKIPPED', 'CANCELLED', 'SUPERSEDED') AND l."rolledBackAt" IS NULL
           ${ids ? Prisma.sql`AND l."entityId" = ANY(${ids}::text[])` : Prisma.empty}
      ) x GROUP BY x.day`)
  const byDay = new Map(rows.map((r) => [r.day, r.up + r.down]))
  return {
    up: rows.reduce((n, r) => n + r.up, 0), down: rows.reduce((n, r) => n + r.down, 0),
    byDay: Array.from({ length: DAYS }, (_, i) => byDay.get(new Date(now.getTime() - (DAYS - 1 - i) * DAY).toISOString().slice(0, 10)) ?? 0),
  }
}
