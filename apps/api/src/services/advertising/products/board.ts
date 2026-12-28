/**
 * GET /advertising/products/board — what is true of each product family whatever shops are chosen: its stage in the ads strategy, what
 * is left of one piece, stock by size and colour, stars, returns, and its next step. Each part is read on its own; one that fails is
 * named in `unread` and is null, never 0. The sales and the cost of the ads come from the Ad Manager (level products).
 */
import { adsPiece, pieceLimit } from '@nexus/shared/ads-left'
import type { AdsProductBoard, AdsProductFacts } from '@nexus/shared/ads-products'
import { isAdsStage } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { openTax, type TaxView } from '../../ads-core/market-tax.js'
import { readPlaybook } from '../ads-playbook/read.js'
import { readProductStock } from '../ads-stock-risk.service.js'
import { ebayFamilies, families, goalsOf, sellable } from '../manager/products.js'
import { read } from '../manager/run.js'
import { variationBag } from '../../pim/shared-variation-values.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { agedUnits, arrivals } from '../today/stock.js'
import { sharedRead } from '../today/shared-read.js'
import { coloursOf, daysOf, howOf, servedOf, stepsOf, taxOf, type Child } from './pure.js'

const OLD_DAYS = 180, PLAYBOOKS = 40
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null)
const COLOUR = /^(colou?r|colore|farbe|couleur)$/i
/** The colour of a size, from the one store of its values (`variationBag`). */
export function colourOf(p: { variantAttributes?: unknown; categoryAttributes?: unknown }): string | null {
  for (const [k, v] of Object.entries(variationBag(p as Parameters<typeof variationBag>[0]))) if (COLOUR.test(k.trim()) && text(v)) return text(v)
  return null
}

export interface Sold { id: string; market: string; units: number; gross: number; cost: number; costed: number; fee: number; ship: number; back: number }
/** What the orders of 90 days say about one piece at Amazon, by market. The cost is of the pieces whose cost is known. An order of Amazon names its country; one of another shop has a word there ("EBAY-GLOBAL"), and eBay counts from its listing. */
export const soldBy = (ids: string[]) => read<Sold>(`SELECT "productId" AS id, marketplace AS market, SUM("unitsSold")::float8 AS units, SUM("grossRevenueCents")::float8 AS gross, SUM("cogsCents")::float8 AS cost, SUM(CASE WHEN "cogsCents" > 0 THEN "unitsSold" ELSE 0 END)::float8 AS costed,
    SUM("referralFeesCents")::float8 AS fee, SUM("fbaFulfillmentFeesCents")::float8 AS ship, SUM("returnsRefundsCents")::float8 AS back
  FROM "ProductProfitDaily" WHERE "productId" = ANY($1::text[]) AND date >= CURRENT_DATE - 90 AND "unitsSold" > 0 AND marketplace ~ '^[A-Z]{2}$' GROUP BY 1, 2`, [ids])
const yearBy = (ids: string[]) => read<{ id: string; units: number }>(`SELECT "productId" AS id, SUM("unitsSold")::float8 AS units FROM "ProductProfitDaily" WHERE "productId" = ANY($1::text[]) AND date >= CURRENT_DATE - 365 GROUP BY 1`, [ids])
const backBy = (ids: string[]) => read<{ id: string; units: number }>(`SELECT i."productId" AS id, SUM(i.quantity)::float8 AS units FROM "ReturnItem" i JOIN "Return" r ON r.id = i."returnId" WHERE i."productId" = ANY($1::text[]) AND r."createdAt" >= CURRENT_DATE - 365 GROUP BY 1`, [ids])
const atAmazon = (ids: string[]) => read<{ id: string; units: number }>(`SELECT s."productId" AS id, SUM(s.quantity)::float8 AS units FROM "StockLevel" s JOIN "StockLocation" l ON l.id = s."locationId" WHERE l.type = 'AMAZON_FBA' AND s."productId" = ANY($1::text[]) GROUP BY 1`, [ids])
const starsBy = (ids: string[]) => read<{ id: string; avg: number; n: number }>(`SELECT "productId" AS id, (SUM("starRating" * "reviewCount") / NULLIF(SUM("reviewCount"), 0))::float8 AS avg, SUM("reviewCount")::float8 AS n FROM "AmazonReviewInsight" WHERE "productId" = ANY($1::text[]) AND "starRating" IS NOT NULL AND "reviewCount" > 0 GROUP BY 1`, [ids])
/** Campaigns that are not over, by family and shop. */
async function campaignsBy(): Promise<Map<string, number>> {
  const [amazon, ebay] = await Promise.all([
    read<{ id: string; n: number }>(`SELECT COALESCE(p."parentId", p.id) AS id, COUNT(DISTINCT g."campaignId")::int AS n FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" JOIN "Product" p ON p.id = a."productId" WHERE c.status::text NOT IN ('ARCHIVED') AND a.status::text <> 'ARCHIVED' GROUP BY 1`, []), ebayFamilies(),
  ])
  const out = new Map(amazon.map((r) => [r.id, r.n])), own = new Map<string, Set<string>>()
  for (const e of ebay) if (e.family) own.set(e.family, (own.get(e.family) ?? new Set()).add(e.campaignId))
  for (const [id, s] of own) out.set(id, (out.get(id) ?? 0) + s.size)
  return out
}
/** Products with a playbook whose check proposes another stage now. Kept for ten minutes: each one is a whole look at a product. */
const readyStages = () => sharedRead('products:ready', 600, async (): Promise<Array<[string, string]>> => {
  const rows = await prisma.adsPlaybook.findMany({ where: { channel: 'AMAZON', level: 'PRODUCT' }, select: { market: true, scopeId: true }, take: PLAYBOOKS, orderBy: { updatedAt: 'desc' } }), out: Array<[string, string]> = []
  for (const r of rows) { const a = await readPlaybook({ view: 'effective', market: r.market, productId: r.scopeId }).catch(() => null), to = a && 'data' in a ? (a.data.phaseCheck as { proposal?: { to?: unknown } | null } | null)?.proposal?.to : null; if (isAdsStage(to)) out.push([r.scopeId, to]) }
  return out
})

const sums = <T extends { id: string }>(rows: readonly T[], ids: readonly string[], k: keyof T): number => { const own = new Set(ids); return rows.reduce((n, r) => (own.has(r.id) ? n + Number(r[k]) : n), 0) }
export async function productBoard(now = new Date()): Promise<AdsProductBoard> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-products] a part of the products could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return none })
  const all = await families(), ids = [...new Set(all.flatMap((f) => sellable(f)))], roots = all.map((f) => f.id)
  const [children, stock, next, old, fba, sold, year, back, stars, campaigns, goals, ready, markets, tax] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, basePrice: true, costPrice: true, weightedAvgCostCents: true, variantAttributes: true, categoryAttributes: true } }),
    or('stock', readProductStock(ids), null), or('deliveries', arrivals(ids, now), null), or('old stock', agedUnits(ids, OLD_DAYS), null), or('stock at Amazon', atAmazon(ids), null), or('orders', soldBy(ids), null), or('orders', yearBy(ids), null), or('returns', backBy(ids), null),
    or('stars', starsBy([...ids, ...roots]), null), or('campaigns', campaignsBy(), null), or('stages', goalsOf(roots), null), or('stages', readyStages().then((l) => new Map(l)), null), or('taxes', prisma.marketplace.findMany({ where: { channel: 'AMAZON' }, select: { code: true, currency: true } }), []), or('taxes', openTax('AMAZON'), NO_TAX),
  ])
  const byId = new Map(children.map((c) => [c.id, c])), yearOf = new Map((year ?? []).map((r) => [r.id, r.units])), today = now.toISOString().slice(0, 10), place = new Map(markets.map((m) => [m.code, m]))
  return {
    at: now.toISOString(), unread: [...new Set(unread)],
    products: all.map((f): AdsProductFacts => {
      const own = sellable(f), kids: Child[] = own.flatMap((id) => { const c = byId.get(id), s = stock?.get(id); return c ? [{ id, size: sizeOfVariant(c), colour: colourOf(c), units: s?.units ?? 0, sold: yearOf.get(id) ?? 0, perDay: s?.unitsPerDay ?? null, costKnown: Number(c.costPrice ?? 0) > 0 || (c.weightedAvgCostCents ?? 0) > 0 }] : [] })
      const known = stock !== null && own.some((id) => stock.has(id)), units = known ? kids.reduce((n, k) => n + Math.max(0, k.units), 0) : null, days = known ? daysOf(kids) : null
      const come = next ? own.flatMap((id) => next.get(id) ?? []).sort((a, b) => a.day.localeCompare(b.day)) : [], first = come[0] ? { day: come[0].day, units: come.filter((x) => x.day === come[0]!.day).reduce((n, x) => n + x.units, 0) } : null
      const aged = old ? own.reduce((n, id) => n + (old.get(id) ?? 0), 0) : null, soldUnits = year ? sums(year, own, 'units') : null, came = back ? sums(back, own, 'units') : 0, star = (stars ?? []).filter((s) => own.includes(s.id) || s.id === f.id), reviews = star.reduce((n, s) => n + s.n, 0)
      return {
        id: f.id, category: f.type, stages: (goals?.get(f.id) ?? []).map((g) => ({ market: g.market, stage: isAdsStage(g.goal) ? g.goal : null, targetAcosPct: g.targetAcosPct })), piece: pieceOf(own, sold, byId, place, tax), costMissing: kids.filter((k) => !k.costKnown).length,
        stock: units === null ? null : { units, days, atAmazon: fba ? sums(fba, own, 'units') : null, next: first, old: aged }, servedPct: known ? servedOf(kids) : null, colours: known ? coloursOf(kids) : [],
        stars: reviews > 0 ? { avg: Math.round((star.reduce((n, s) => n + s.avg * s.n, 0) / reviews) * 10) / 10, n: reviews } : null, returnsPct: soldUnits && came > 0 ? Math.round((came / soldUnits) * 1000) / 10 : null,
        steps: campaigns === null ? [] : stepsOf({ children: kids, units, days, next: first, campaigns: campaigns.get(f.id) ?? 0, old: aged, ready: [f.id, ...own].flatMap((id) => ready?.get(id) ?? [])[0] ?? null }, today),
      }
    }),
  }
}

export interface Place { currency: string }
/** The rates could not be read: no number without the tax is said, and the one of today stands. */
const NO_TAX: TaxView = { shop: 'AMAZON', on: false, onIn: () => false, key: 'not read', rate: () => null, known: () => null, saidBy: () => null, before: () => null, day: '', counts: () => null, taxOnFees: 0 }
type Priced = { basePrice: unknown; costPrice: unknown; weightedAvgCostCents: number | null }
/** One piece of the market it sells most in, as its orders say; without an order, from its price and its cost. */
export function pieceOf(ids: readonly string[], sold: readonly Sold[] | null, byId: ReadonlyMap<string, Priced>, markets: ReadonlyMap<string, Place>, tax: TaxView): AdsProductFacts['piece'] {
  const own = (sold ?? []).filter((s) => ids.includes(s.id)), units = new Map<string, number>()
  for (const s of own) units.set(s.market, (units.get(s.market) ?? 0) + s.units)
  const market = [...units].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null, m = market ? markets.get(market) : undefined, here = own.filter((s) => s.market === market), n = here.reduce((x, s) => x + s.units, 0), sum = (k: 'gross' | 'cost' | 'costed' | 'fee' | 'ship' | 'back') => here.reduce((x, s) => x + s[k], 0), each = (v: number, of = n) => (v > 0 && of > 0 ? Math.round(v / of) : null)
  if (market && n > 0) {
    const piece = adsPiece({ priceCents: each(sum('gross')), ...taxOf(tax.rate(market)), costCents: each(sum('cost'), sum('costed')), feeCents: each(sum('fee')), shippingCents: each(sum('ship')), returnsCents: each(sum('back')) })
    return { ...piece, ...pieceLimit(piece, howOf(tax, market)), market, currency: m?.currency ?? 'EUR', from: 'orders' }
  }
  const middle = (xs: number[]): number | null => (xs.length ? xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]! : null), kids = ids.flatMap((id) => byId.get(id) ?? [])
  const piece = adsPiece({ priceCents: middle(kids.map((k) => Math.round(Number(k.basePrice ?? 0) * 100)).filter((x) => x > 0)), taxPct: null, taxInside: true, costCents: middle(kids.map((k) => k.weightedAvgCostCents ?? Math.round(Number(k.costPrice ?? 0) * 100)).filter((x) => x > 0)), feeCents: null, shippingCents: null, returnsCents: null })
  return { ...piece, ...pieceLimit(piece, howOf(tax, null)), market: null, currency: 'EUR', from: 'price' }
}
