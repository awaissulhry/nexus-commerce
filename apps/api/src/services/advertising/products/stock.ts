/**
 * GET /advertising/products/stock?id=  — how long the pieces last, what comes, how old they are, when it was sold out, whom buyers take instead
 * GET /advertising/products/sizes?id=  — what comes back by size and why, and which ad groups hold only one colour
 *
 * Reads only: how many pieces lie at Amazon is read and never written.
 */
import type { AdsProductSizes, AdsProductStock } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { readProductStock } from '../ads-stock-risk.service.js'
import { families, productIds, sellable } from '../manager/products.js'
import { read } from '../manager/run.js'
import { colourOf } from './board.js'
import { backsOf, groupsOf, type Kid } from './one-pure.js'
import { familyOf, parts } from './plan.js'

const YEAR = 365 * 86_400_000
const comes = (ids: string[]) => read<{ day: string; units: number }>(`SELECT s."expectedAt"::date::text AS day, SUM(i."quantityExpected" - i."quantityReceived")::int AS units FROM "InboundShipmentItem" i JOIN "InboundShipment" s ON s.id = i."inboundShipmentId"
   WHERE i."productId" = ANY($1::text[]) AND s."expectedAt" IS NOT NULL AND s."expectedAt" >= CURRENT_DATE - 60 AND s.status::text IN ('SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED') AND i."quantityExpected" > i."quantityReceived" GROUP BY 1 ORDER BY 1`, [ids])
const agesOf = (ids: string[]) => read<{ a: number | null; b: number | null; c: number | null; at: Date | null }>(`SELECT SUM(x."quantityInAge0_90")::int AS a, SUM(x."quantityInAge91_180")::int AS b, SUM(x."quantityInAge181_270" + x."quantityInAge271_365" + x."quantityInAge365Plus")::int AS c, MAX(x."polledAt") AS at
   FROM (SELECT DISTINCT ON (sku, marketplace) * FROM "FbaStorageAge" WHERE "productId" = ANY($1::text[]) ORDER BY sku, marketplace, "polledAt" DESC) x`, [ids])

export async function productStock(id: string, now = new Date()): Promise<AdsProductStock | null> {
  const f = await familyOf(id); if (!f) return null
  const unread: string[] = [], or = parts(unread), own = sellable(f), all = [...new Set([f.id, ...own])], today = now.toISOString().slice(0, 10)
  const [stock, coming, ages, out, pairs] = await Promise.all([
    or('stock', readProductStock(own)), or('deliveries', comes(own)), or('old stock', agesOf(own)),
    or('sold-out days', prisma.stockoutEvent.findMany({ where: { productId: { in: own }, OR: [{ endedAt: null }, { endedAt: { gte: new Date(now.getTime() - YEAR) } }] }, select: { sku: true, startedAt: true, endedAt: true }, orderBy: { startedAt: 'desc' }, take: 40 })),
    or('sister products', prisma.productSubstitution.findMany({ where: { primaryProductId: { in: all } }, select: { substituteProductId: true, substitutionFraction: true }, orderBy: { substitutionFraction: 'desc' }, take: 20 })),
  ])
  const rows = stock ? own.flatMap((x) => stock.get(x) ?? []) : [], known = rows.length > 0, units = known ? rows.reduce((n, r) => n + Math.max(0, r.units), 0) : null, pace = rows.reduce((n, r) => n + (r.unitsPerDay ?? 0), 0), a = ages?.[0]
  const others = pairs?.length ? await families() : [], sisters = new Map<string, { id: string; name: string; sharePct: number; ids: string[] }>()
  for (const p of pairs ?? []) { const s = others.find((x) => x.members.includes(p.substituteProductId)); if (s && s.id !== f.id && !sisters.has(s.id)) sisters.set(s.id, { id: s.id, name: s.name, sharePct: Math.round(Number(p.substitutionFraction) * 100), ids: sellable(s) }) }
  const theirs = sisters.size ? await or('sister products', readProductStock([...sisters.values()].flatMap((s) => s.ids))) : null
  const daysOf = (ids: string[]): number | null => { const r = ids.flatMap((x) => theirs?.get(x) ?? []), p = r.reduce((n, x) => n + (x.unitsPerDay ?? 0), 0); return p > 0 ? Math.floor(r.reduce((n, x) => n + Math.max(0, x.units), 0) / p) : null }
  return {
    id: f.id, units, perDay: pace > 0 ? Math.round(pace * 100) / 100 : null, days: known && pace > 0 ? Math.floor(units! / pace) : null, atAmazon: known ? rows.reduce((n, r) => n + r.amazonFbaUnits, 0) : null, here: known ? rows.reduce((n, r) => n + r.warehouseUnits, 0) : null,
    arrivals: (coming ?? []).map((c) => ({ ...c, late: c.day < today })), ages: a?.at ? { to90: a.a ?? 0, to180: a.b ?? 0, over180: a.c ?? 0, at: a.at.toISOString() } : null,
    soldOut: (out ?? []).map((o) => ({ sku: o.sku, from: o.startedAt.toISOString(), to: o.endedAt?.toISOString() ?? null })), sisters: [...sisters.values()].map(({ ids, ...s }) => ({ ...s, days: daysOf(ids) })), unread,
  }
}

const YEAR_SOLD = `SELECT "productId" AS id, SUM("unitsSold")::float8 AS units FROM "ProductProfitDaily" WHERE "productId" = ANY($1::text[]) AND date >= CURRENT_DATE - 365 GROUP BY 1`
const BACK = `FROM "ReturnItem" i JOIN "Return" r ON r.id = i."returnId" WHERE i."productId" = ANY($1::text[]) AND r."createdAt" >= CURRENT_DATE - 365 AND r.status::text <> 'REJECTED'`
export async function productSizes(id: string): Promise<AdsProductSizes | null> {
  const all = await families(), f = all.find((x) => x.id === id || x.members.includes(id)); if (!f) return null
  const unread: string[] = [], or = parts(unread), own = sellable(f), like = f.type ? all.filter((x) => x.type === f.type).flatMap(sellable) : []
  const [rows, sold, back, normal, ads] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: own } }, select: { id: true, variantAttributes: true, categoryAttributes: true } }), or('sales', read<{ id: string; units: number }>(YEAR_SOLD, [own])), or('returns', read<{ id: string; units: number; reason: string | null; notes: string | null }>(`SELECT i."productId" AS id, i.quantity::int AS units, r.reason, COALESCE(i.notes, r.notes) AS notes ${BACK}`, [own])),
    like.length ? or('returns of the category', Promise.all([read<{ id: string; units: number }>(YEAR_SOLD, [like]), read<{ units: number | null }>(`SELECT SUM(i.quantity)::float8 AS units ${BACK}`, [like])])) : null,
    or('ad groups', productIds([f.id]).then(async ({ groups }) => (await prisma.adProductAd.findMany({ where: { adGroupId: { in: groups }, status: { not: 'ARCHIVED' } }, select: { adGroupId: true, productId: true } })))),
  ])
  const kids: Kid[] = rows.map((r) => ({ id: r.id, size: sizeOfVariant(r), colour: colourOf(r) })), mine = new Set(own), total = normal ? normal[0].reduce((n, r) => n + r.units, 0) : 0, came = normal?.[1][0]?.units ?? 0
  return {
    id: f.id, normalPct: total > 0 && came > 0 ? Math.round((came / total) * 1000) / 10 : null, sizes: sold && back ? backsOf(kids, new Map(sold.map((s) => [s.id, s.units])), back) : [],
    groups: ads ? groupsOf(ads.flatMap((a) => (a.productId && mine.has(a.productId) ? [{ group: a.adGroupId, product: a.productId }] : [])), kids, new Set(ads.filter((a) => !a.productId || !mine.has(a.productId)).map((a) => a.adGroupId))) : [], unread,
  }
}
