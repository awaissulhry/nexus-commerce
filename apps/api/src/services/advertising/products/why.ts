/**
 * GET /advertising/products/why?id= — why a product sells more or less than before: the last 7 days that Nexus has against the 14 before,
 * in pieces on Amazon, and everything Nexus can see on these days: price, stock by size, photos, bids, buy box, how often the ads were
 * shown, the same weeks a year ago. It only reads, and what it could not read is said.
 */
import type { AdsProductWhy } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { productIds, sellable } from '../manager/products.js'
import { read } from '../manager/run.js'
import { familyOf, parts } from './plan.js'
import { causesOf } from './why-pure.js'

const MS = 86_400_000, NOW = 7, BEFORE = 14, FEW = 10
const iso = (d: Date): string => d.toISOString().slice(0, 10), plus = (day: string, n: number): string => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * MS)), yearAgo = (day: string): string => plus(day, -364)
const SOLD = '"ProductProfitDaily" WHERE "productId" = ANY($1::text[]) AND date BETWEEN $2::date AND $3::date'
interface Two { now: number | null; before: number | null }
const both = (v: Two | undefined): { now: number; before: number } | null => (v?.now == null || v.before == null ? null : { now: v.now, before: v.before })
/** One number a day of the days of now, and of those before. */
const spans = (what: string) => `SUM(${what}) FILTER (WHERE date >= $4::date)::float8 / ${NOW} AS now, SUM(${what}) FILTER (WHERE date < $4::date)::float8 / ${BEFORE} AS before`

export async function productWhy(id: string, today = new Date()): Promise<AdsProductWhy | null> {
  const f = await familyOf(id); if (!f) return null
  const own = sellable(f), all = [...new Set([f.id, ...own])], or = parts([])
  // The newest day the shop has numbers of. Today is never one: it is not over.
  const [last] = await read<{ day: string | null }>(`SELECT MAX(date)::text AS day FROM "ProductProfitDaily" WHERE date < $1::date`, [iso(today)]), to = last?.day ?? plus(iso(today), -1), from = plus(to, 1 - NOW), was = plus(from, -BEFORE), split = plus(from, -1)
  const sold = await read<{ day: string; units: number }>(`SELECT date::text AS day, SUM("unitsSold")::float8 AS units FROM ${SOLD} GROUP BY 1`, [own, was, to]), by = new Map(sold.map((s) => [s.day, s.units])), sum = (a: string, b: string) => sold.reduce((n, s) => n + (s.day >= a && s.day <= b ? s.units : 0), 0), now = sum(from, to), before = sum(was, split)
  const changePct = before > 0 ? (now / NOW / (before / BEFORE) - 1) * 100 : null, few = before + now < FEW, days = Array.from({ length: NOW + BEFORE }, (_, i) => ({ date: plus(was, i), units: by.get(plus(was, i)) ?? 0 }))
  const about = { id: f.id, name: f.name, now: { from, to, perDay: now / NOW }, before: { from: was, to: split, perDay: before / BEFORE }, changePct, few, days }
  if (changePct === null || few) return { ...about, causes: [] }
  // A thing that happened up to three days before may be what the first of these days shows.
  const begin = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T23:59:59.999Z`), early = new Date(begin.getTime() - 3 * MS), start = new Date(`${was}T00:00:00Z`), { campaigns } = await productIds([f.id])
  const [prices, stock, photos, bids, buybox, views, season] = await Promise.all([
    or('price', prisma.priceChangeEvent.findMany({ where: { productId: { in: own }, channel: 'AMAZON', changedAt: { gte: early, lte: end } }, select: { changedAt: true, oldPrice: true, newPrice: true, currency: true }, orderBy: { changedAt: 'asc' }, take: 500 }).then((r) => r.map((p) => ({ at: p.changedAt.toISOString(), before: p.oldPrice === null ? null : Number(p.oldPrice), after: p.newPrice === null ? null : Number(p.newPrice), currency: p.currency })))),
    or('stock', Promise.all([prisma.stockoutEvent.findMany({ where: { productId: { in: own }, startedAt: { lte: end }, OR: [{ endedAt: null }, { endedAt: { gte: early } }] }, select: { productId: true, sku: true, startedAt: true, endedAt: true } }), read<{ id: string; units: number }>(`SELECT "productId" AS id, SUM("unitsSold")::float8 AS units FROM ${SOLD} GROUP BY 1`, [own, plus(was, -365), plus(was, -1)])]).then(([out, year]) => {
      const total = year.reduce((n, y) => n + y.units, 0), part = (list: typeof out) => { const ids = new Set(list.map((o) => o.productId)); return total > 0 ? (year.reduce((n, y) => n + (ids.has(y.id) ? y.units : 0), 0) / total) * 100 : 0 }
      const gone = out.filter((o) => o.startedAt >= early && (!o.endedAt || o.endedAt > end)), back = out.filter((o) => o.startedAt < early && o.endedAt && o.endedAt <= end)
      return { gonePct: part(gone), names: [...new Set(gone.map((o) => o.sku))], since: gone.map((o) => o.startedAt.toISOString()).sort()[0] ?? null, backPct: part(back) }
    })),
    or('photos', prisma.productEvent.findMany({ where: { aggregateId: { in: all }, aggregateType: 'Product', eventType: 'IMAGES_UPDATED', createdAt: { gte: early, lte: end } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 50 }).then((r) => r.map((p) => ({ at: p.createdAt.toISOString() })))),
    or('bids', Promise.all([prisma.campaign.findMany({ where: { id: { in: campaigns }, status: 'ENABLED' }, select: { bidsSuppressedAt: true } }), read<{ up: number; down: number }>(`SELECT COUNT(*) FILTER (WHERE v.a > v.b)::int AS up, COUNT(*) FILTER (WHERE v.a < v.b)::int AS down FROM (
        SELECT CASE WHEN h."newValue" ~ '^[0-9]+([.][0-9]+)?$' THEN h."newValue"::float8 END AS a, CASE WHEN h."oldValue" ~ '^[0-9]+([.][0-9]+)?$' THEN h."oldValue"::float8 END AS b FROM "CampaignBidHistory" h
         WHERE h."changedAt" BETWEEN $2::timestamp AND $3::timestamp AND (h."campaignId" = ANY($1::text[]) OR h."entityId" IN (SELECT g.id FROM "AdGroup" g WHERE g."campaignId" = ANY($1::text[]) UNION ALL SELECT t.id FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE g."campaignId" = ANY($1::text[])))) v`, [campaigns, early.toISOString().slice(0, 19), end.toISOString().slice(0, 19)])])
      .then(([c, [m]]) => { const low = c.flatMap((x) => (x.bidsSuppressedAt ? [x.bidsSuppressedAt.toISOString()] : [])).sort(); return { low: low.length, of: c.length, since: low[0] ?? null, up: m?.up ?? 0, down: m?.down ?? 0 } })),
    or('buy box', prisma.buyBoxHistory.findMany({ where: { productId: { in: own }, channel: 'AMAZON', observedAt: { gte: start, lte: end } }, select: { observedAt: true, isOurOffer: true }, take: 5000, orderBy: { observedAt: 'desc' } }).then((r) => { const share = (x: typeof r) => (x.length ? (x.filter((b) => b.isOurOffer).length / x.length) * 100 : null); return both({ before: share(r.filter((x) => x.observedAt < begin)), now: share(r.filter((x) => x.observedAt >= begin)) }) })),
    or('views', read<Two>(`SELECT ${spans('impressions')} FROM "AmazonAdsDailyPerformance" WHERE "entityType" = 'CAMPAIGN' AND "localEntityId" = ANY($1::text[]) AND date BETWEEN $2::date AND $3::date`, [campaigns, was, to, from]).then(([v]) => both(v))),
    or('season', read<Two>(`SELECT ${spans('"unitsSold"')} FROM ${SOLD}`, [own, yearAgo(was), yearAgo(to), yearAgo(from)]).then(([v]) => both(v))),
  ])
  return { ...about, causes: causesOf({ changePct, prices, stock, photos, bids, buybox, views, season }) }
}
