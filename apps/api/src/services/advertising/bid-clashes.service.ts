/**
 * Bid page — GET /api/advertising/bids/clashes: the keywords two different automatic writers changed within 24 hours in the
 * last 7 days, each with the newest such pair by name. The count of the brain's diff view (bid-brain/read.ts writeStats)
 * says how many a day; this says which ones and who, so a person can put the rules in order. Read only.
 *
 * One read of the action log: two different writers within a day always have two neighbours that differ, so it compares
 * each automatic change with the one before it (a window over the bid's own changes). A write that never landed changed
 * nothing and is left out, as on the bids (bid-rows.service.ts loadChanges). The scope is GET /advertising/bids's, every
 * status; another business's id is not found.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { bidScopeWhere, type BidScopeQuery } from './bid-delivery.js'
import { labelFor } from './bid-grid.service.js'
import { authorOf, type ChangeAuthor } from './bid-owner.js'
import { authorNames, type Ref } from './bid-rows.service.js'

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
export type BidClashesAnswer = { ok: true; rows: BidClash[]; days: number; total: number } | { ok: false; status: 404; error: string }

const DAY = 86_400_000
const DAYS = 7
/** A page lists this many; `total` counts them all. */
const MAX_ROWS = 500

interface PairRow { targetId: string; at: Date; actor: string; from: string | null; to: string | null; firstAt: Date; firstActor: string; firstFrom: string | null; firstTo: string | null }

export async function readBidClashes(q: BidScopeQuery, now: Date = new Date()): Promise<BidClashesAnswer> {
  const scope = await bidScopeWhere({ ...q, status: 'any' })
  if ('error' in scope) return scope
  const since = new Date(now.getTime() - DAYS * DAY)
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
  if (!pairs.length) return { ok: true, rows: [], days: DAYS, total: 0 }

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
  return { ok: true, rows: rows.slice(0, MAX_ROWS), days: DAYS, total: rows.length }
}
