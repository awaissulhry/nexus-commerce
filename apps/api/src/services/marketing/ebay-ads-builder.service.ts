/**
 * ER2 — builder service: the template registry (former GOAL_DEFS) + the
 * composable plan builders the wizard steps call individually (SPEC §6.1):
 * listing plans (economics + conflicts + trailing sales), keyword-seed
 * mining, and the local budget suggestion. Extracted from the prefill route
 * so /builder/listings, /builder/seeds and /builder/budget-suggest share ONE
 * implementation with the legacy /builder/prefill.
 */
import prisma from '../../db.js'
import { getLiveEbayItemIds } from './ebay-listing-index.service.js'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { EBAY_MANAGED_STATUSES } from '../ads-core/campaign-status.js'
import { LIMIT_COLUMNS, storedLimit } from '../ads-core/ebay-margin.js'
import { openTax } from '../ads-core/market-tax.js'
import { EBAY_MARKETPLACE_SHORT } from '../ads-core/ebay-marketplace.js'
import { NOT_STORE_PHOTO } from '../images/store-photos.js'
import { ebayItemFamilies } from '../advertising/manager/products.js'

export interface BuilderTemplate {
  key: string; label: string; strategy: 'CPS' | 'CPC'
  goalFactor: number; fallbackRatePct: number; endDays: number | null; rulePacks: string[]
}

export const BUILDER_TEMPLATES: Record<string, BuilderTemplate> = {
  catch_all: { key: 'catch_all', label: 'Protect margin — promote everything', strategy: 'CPS', goalFactor: 0.7, fallbackRatePct: 5, endDays: null, rulePacks: ['Fee % creep-down (CPS)', 'Click bleeder — remove ad (CPS)', 'Rate above break-even — repair (CPS)', 'Restock re-promote (CPS)'] },
  hero: { key: 'hero', label: 'Push hero products', strategy: 'CPC', goalFactor: 1.0, fallbackRatePct: 0, endDays: null, rulePacks: ['Keyword bleeder — pause (CPC)', 'Keyword bid-down on thin CTR (CPC)'] },
  clearance: { key: 'clearance', label: 'Clear stock', strategy: 'CPS', goalFactor: 1.0, fallbackRatePct: 12, endDays: 30, rulePacks: ['Click bleeder — remove ad (CPS)'] },
  defend: { key: 'defend', label: 'Defend visibility', strategy: 'CPC', goalFactor: 1.0, fallbackRatePct: 0, endDays: null, rulePacks: ['Keyword bleeder — pause (CPC)'] },
}

const SHORT_BY_MKT = EBAY_MARKETPLACE_SHORT // D3 — one shared map
export const shortMkt = (m: string): string => SHORT_BY_MKT[m] ?? 'IT'

export interface PlanListing {
  itemId: string; title: string | null; priceCents: number | null; quantity: number | null
  // EV2 — picker thumbnails + family grouping (eBay gallery image, catalog MAIN fallback)
  imageUrl: string | null; productId: string | null; productName: string | null
  /** The product with all its sizes: every listing of it, main or alias, stands under this one. */
  family: { id: string; name: string } | null
  breakEvenPct: number | null; breakEvenTax?: AdsTaxPair; economicsStatus: string | null
  computedRatePct: number | null; rateSource: string
  trailingSales30dCents: number; forecastMonthlyFeeCents: number | null
  conflict: { campaignId: string; campaignName: string; currentRatePct: number | null } | null
}

/** The per-listing plan rows every CPS wizard step consumes: break-even ×
 *  factor rates, one-listing-one-General conflicts, trailing-30d sales. */
export async function buildListingPlan(opts: {
  marketplace: string
  listingIds?: string[]
  productIds?: string[]
  strategy: 'CPS' | 'CPC'
  goalFactor?: number
  fallbackRatePct?: number
}): Promise<{ listings: PlanListing[]; totals: { listings: number; conflicts: number; missingCost: number; forecastMonthlyFeeCents: number; trailingSales30dCents: number }; activeCampaigns: number }> {
  const short = shortMkt(opts.marketplace)
  const goalFactor = opts.goalFactor ?? 0.7
  const fallbackRatePct = opts.fallbackRatePct ?? 5
  const ids = new Set<string>(opts.listingIds ?? [])
  for (const pid of opts.productIds ?? []) {
    for (const hit of await getLiveEbayItemIds(pid, short)) ids.add(hit.itemId)
  }
  const live = await prisma.ebayListingIndex.findMany({
    where: { marketplace: short, endedAt: null, ...(ids.size ? { itemId: { in: [...ids] } } : {}) },
    select: { itemId: true, title: true, price: true, quantity: true, imageUrl: true, productIds: true },
  })
  const itemIds = live.map((l) => l.itemId)
  const [tax, eco, conflicts, facts30, familyOf] = await Promise.all([
    openTax('EBAY'),
    prisma.ebayListingEconomics.findMany({ where: { marketplace: short, itemId: { in: itemIds.length ? itemIds : ['−'] } }, select: { itemId: true, ...LIMIT_COLUMNS, dataStatus: true } }),
    prisma.ebayAd.findMany({
      where: { listingId: { in: itemIds.length ? itemIds : ['−'] }, status: { notIn: ['STALE'] }, campaign: { fundingModel: 'COST_PER_SALE', status: { in: [...EBAY_MANAGED_STATUSES] } } },
      select: { listingId: true, bidPercentage: true, campaign: { select: { id: true, name: true } } },
    }),
    prisma.ebayAdsDailyPerformance.groupBy({
      by: ['entityId'],
      where: { entityType: 'LISTING', entityId: { in: itemIds.length ? itemIds : ['−'] }, date: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      _sum: { salesCents: true, adFeesCents: true },
    }),
    ebayItemFamilies(itemIds),
  ])
  const ecoBy = new Map(eco.map((e) => [e.itemId, e]))
  const conflictBy = new Map(conflicts.map((c) => [c.listingId!, c]))
  const salesBy = new Map(facts30.map((f) => [f.entityId, f._sum.salesCents ?? 0]))
  // EV2 — catalog fallback images + product names for family grouping
  const pids = [...new Set(live.flatMap((l) => l.productIds))]
  const [prods, mains] = pids.length || familyOf.size
    ? await Promise.all([
        prisma.product.findMany({ where: { id: { in: [...new Set([...pids, ...familyOf.values()])] } }, select: { id: true, name: true, sku: true } }),
        prisma.productImage.findMany({ where: { productId: { in: pids }, type: 'MAIN', ...NOT_STORE_PHOTO }, orderBy: { sortOrder: 'asc' }, select: { productId: true, url: true } }),
      ])
    : [[], []]
  const prodBy = new Map(prods.map((x) => [x.id, x]))
  const mainBy = new Map<string, string>()
  for (const m of mains) if (!mainBy.has(m.productId)) mainBy.set(m.productId, m.url)

  const listings: PlanListing[] = live.map((l) => {
    const e = ecoBy.get(l.itemId)
    // A rate is offered as a part of the lower number, as every goal: without the tax. While nobody knows the tax, the plain rate; or the
    // part of the limit of today, when that is less: a missing tax rate never makes a start rate higher.
    const limit = storedLimit(e, tax), be = limit.pct, base = limit.tax ? Math.min(limit.tax.withTax!, limit.tax.withoutTax!) : null
    const partOf = (most: number) => Math.min(100, Math.max(2, Math.round(most * goalFactor * 10) / 10)), below = base == null && be != null && partOf(be) < fallbackRatePct ? partOf(be) : null
    const computedRatePct = opts.strategy === 'CPS' ? base != null ? partOf(base) : below ?? fallbackRatePct : null
    const trailingSales = salesBy.get(l.itemId) ?? 0
    const conflict = conflictBy.get(l.itemId)
    const pid = l.productIds[0] ?? null, family = prodBy.get(familyOf.get(l.itemId) ?? '')
    return {
      itemId: l.itemId,
      title: l.title,
      priceCents: l.price != null ? Math.round(Number(l.price.toString()) * 100) : null,
      quantity: l.quantity,
      imageUrl: l.imageUrl ?? (pid ? mainBy.get(pid) ?? null : null),
      productId: pid,
      productName: pid ? prodBy.get(pid)?.name ?? prodBy.get(pid)?.sku ?? null : null,
      family: family ? { id: family.id, name: family.name ?? family.sku } : null,
      breakEvenPct: be, ...(limit.tax ? { breakEvenTax: limit.tax } : {}),
      economicsStatus: e?.dataStatus ?? null,
      computedRatePct,
      rateSource: base != null ? `break-even without the tax ${base}% × ${goalFactor}` : below != null ? `break-even with the tax in it ${be}% × ${goalFactor}, lower than the default (the tax of the market is not known)` : be != null ? 'default (the tax of the market is not known)' : 'default (no cost data)',
      trailingSales30dCents: trailingSales,
      forecastMonthlyFeeCents: opts.strategy === 'CPS' && computedRatePct != null ? Math.round(trailingSales * (computedRatePct / 100)) : null,
      conflict: conflict ? { campaignId: conflict.campaign.id, campaignName: conflict.campaign.name, currentRatePct: conflict.bidPercentage != null ? Number(conflict.bidPercentage.toString()) : null } : null,
    }
  })
  return {
    listings,
    totals: {
      listings: listings.length,
      conflicts: listings.filter((l) => l.conflict).length,
      missingCost: listings.filter((l) => l.breakEvenPct == null).length,
      forecastMonthlyFeeCents: listings.reduce((a, l) => a + (l.forecastMonthlyFeeCents ?? 0), 0),
      trailingSales30dCents: listings.reduce((a, l) => a + l.trailingSales30dCents, 0),
    },
    activeCampaigns: await prisma.ebayCampaign.count({ where: { marketplace: opts.marketplace, status: { in: [...EBAY_MANAGED_STATUSES] }, NOT: { externalCampaignId: { startsWith: 'sandbox-' } } } }),
  }
}

const SEED_STOP = new Set(['con', 'per', 'the', 'and', 'del', 'della', 'di', 'da', 'in', 'su', 'e', 'a', 'il', 'la', 'le', 'un', 'una', 'protezione', 'livello'])

/** Keyword seeds mined from OUR data — title bigrams + Marca×Tipo aspects
 *  (eBay suggestKeywords needs an ad group, which doesn't exist pre-launch). */
export async function mineKeywordSeeds(marketplace: string, itemIds: string[]): Promise<Array<{ text: string; source: string; matchType: string; bidCents: number }>> {
  const short = shortMkt(marketplace)
  const idx = await prisma.ebayListingIndex.findMany({
    where: { marketplace: short, ...(itemIds.length ? { itemId: { in: itemIds } } : { endedAt: null }) },
    select: { title: true, aspects: true },
  })
  const counts = new Map<string, number>()
  for (const l of idx) {
    const words = (l.title ?? '').toLowerCase().replace(/[^a-zà-ù0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !SEED_STOP.has(w))
    for (let i = 0; i < words.length - 1; i++) {
      const bi = `${words[i]} ${words[i + 1]}`
      counts.set(bi, (counts.get(bi) ?? 0) + 1)
    }
    const a = (l.aspects ?? {}) as Record<string, string[]>
    const brand = (a['Marca'] ?? a['Brand'] ?? [])[0]
    const tipo = (a['Tipo'] ?? a['Type'] ?? [])[0]
    if (brand && tipo) counts.set(`${brand} ${tipo}`.toLowerCase(), (counts.get(`${brand} ${tipo}`.toLowerCase()) ?? 0) + 3)
  }
  return [...counts.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 20)
    .map(([text, n]) => ({ text, source: n >= 3 ? 'ASPECT/FREQUENT' : 'TITLE', matchType: 'PHRASE', bidCents: 30 }))
}

const aspectOf = (aspects: unknown, keys: readonly string[]): string[] => {
  const a = (aspects ?? {}) as Record<string, string[] | string>
  return keys.flatMap((k) => { const v = a[k]; return Array.isArray(v) ? v : v ? [v] : [] }).map((v) => String(v).trim()).filter(Boolean)
}
export const BRAND_ASPECTS = ['Marca', 'Marke', 'Marque', 'Brand', 'marca', 'brand'] as const
const TYPE_ASPECTS = ['Tipo', 'Produktart', 'Type', 'Tipo de producto'] as const

export interface RuleChoices { brands: Array<{ name: string; listings: number }>; kinds: Array<{ id: string; name: string; listings: number }>; listings: number }
/**
 * What a rule of a General campaign can be made of, out of the listings that run: their brands, and their categories with a
 * name a person knows (what most listings of that category say they are, else a title of one). Nexus holds no names of eBay's
 * category tree, and a bare number says nothing.
 */
export async function ruleChoices(marketplace: string): Promise<RuleChoices> {
  const live = await prisma.ebayListingIndex.findMany({ where: { marketplace: shortMkt(marketplace), endedAt: null }, select: { title: true, categoryId: true, aspects: true } })
  const brands = new Map<string, { name: string; n: number }>(), kinds = new Map<string, { n: number; types: Map<string, number>; title: string | null }>()
  for (const l of live) {
    const brand = aspectOf(l.aspects, BRAND_ASPECTS)[0]
    if (brand) { const k = brand.toLowerCase(), was = brands.get(k); brands.set(k, { name: was?.name ?? brand, n: (was?.n ?? 0) + 1 }) }
    if (!l.categoryId) continue
    const kind = kinds.get(l.categoryId) ?? { n: 0, types: new Map<string, number>(), title: l.title }
    kind.n++
    const type = aspectOf(l.aspects, TYPE_ASPECTS)[0]
    if (type) kind.types.set(type, (kind.types.get(type) ?? 0) + 1)
    kinds.set(l.categoryId, kind)
  }
  const most = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  return {
    listings: live.length,
    brands: [...brands.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 200).map((b) => ({ name: b.name, listings: b.n })),
    kinds: [...kinds.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 200).map(([id, k]) => ({ id, name: most(k.types) ?? k.title ?? id, listings: k.n })),
  }
}

/** Our budget suggestion (trailing-sales formula, provenance stated). */
export async function suggestBudgetLocal(marketplace: string, itemIds: string[]): Promise<{ suggestedCents: number; formula: string }> {
  const short = shortMkt(marketplace)
  const facts = await prisma.ebayAdsDailyPerformance.groupBy({
    by: ['marketplace'],
    where: { entityType: 'LISTING', marketplace, date: { gte: new Date(Date.now() - 30 * 86_400_000) }, ...(itemIds.length ? { entityId: { in: itemIds } } : {}) },
    _sum: { salesCents: true },
  }).catch(() => [] as Array<{ _sum: { salesCents: number | null } }>)
  void short
  let trailingSales = 0
  for (const f of facts as Array<{ _sum: { salesCents: number | null } }>) trailingSales += f._sum.salesCents ?? 0
  const suggested = Math.max(500, Math.round((trailingSales * 0.05) / 30))
  return { suggestedCents: suggested, formula: `max(€5, trailing-30d sales ${(trailingSales / 100).toFixed(0)}€ × 5% ÷ 30 days) — efficiency rules unlock at ≥30 attributed conversions` }
}

/** Name grammar assist (never forced — the input stays free). */
export async function suggestName(template: string | null, strategy: 'CPS' | 'CPC', marketplace: string, scoped: boolean): Promise<string> {
  const seq = (await prisma.ebayCampaign.count({ where: { marketplace } })) + 1
  return `${template ?? (strategy === 'CPS' ? 'general' : 'priority')}-${strategy.toLowerCase()}-${scoped ? 'selected' : 'all'}-${shortMkt(marketplace)}-${String(seq).padStart(3, '0')}`
}
