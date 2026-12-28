/**
 * What stands behind the campaigns of a list: market, money, the product most of their ads are for, portfolio. One read for all
 * of them, for Amazon and for eBay. An eBay campaign often holds listings of many products: a line about one listing names the
 * product of that listing, not the one most of the campaign is for.
 */
import prisma from '../../../db.js'
import { FAMILIES, ebayFamilies, ebayItemFamilies } from '../manager/products.js'
import { read } from '../manager/run.js'
import { NO_PLACE, ebayMarket, type AskPlace } from './asks-pure.js'

export interface Places { amazon: (id: string | null | undefined) => AskPlace; ebay: (id: string | null | undefined, /** The eBay items the line is about. */ items?: readonly string[]) => AskPlace; productOf: (id: string) => { id: string; name: string } | null }

/** Pure: the family that most of the rows of a campaign name; of two with the same number the first by its id. */
export function mostOf(rows: ReadonlyArray<{ campaignId: string; family: string | null; n?: number }>): Map<string, string> {
  const by = new Map<string, Map<string, number>>()
  for (const r of rows) if (r.family) { const m = by.get(r.campaignId) ?? new Map<string, number>(); m.set(r.family, (m.get(r.family) ?? 0) + (r.n ?? 1)); by.set(r.campaignId, m) }
  return new Map([...by].map(([id, m]) => [id, [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]]))
}

/** Pure: the product of a line about these eBay items: the one they all sell; of several, the campaign's own when it is one of them, else the first. Items nobody knows say nothing. */
export function productOfItems(items: readonly string[], familyOf: ReadonlyMap<string, string>, campaigns: string | undefined): string | undefined {
  if (!items.length) return campaigns
  const found = [...new Set(items.flatMap((i) => familyOf.get(i) ?? []))]
  return found.length > 1 && campaigns && found.includes(campaigns) ? campaigns : found[0]
}

export async function placesOf(ids: { amazon: Iterable<string | null | undefined>; ebay?: Iterable<string | null | undefined>; /** eBay items that lines are about. */ items?: Iterable<string | null | undefined> }): Promise<Places> {
  const clean = (l: Iterable<string | null | undefined>) => [...new Set([...l].filter((x): x is string => !!x))], amazon = clean(ids.amazon), ebay = clean(ids.ebay ?? [])
  const [campaigns, ads, ebayCampaigns, ebayAds, itemFamily] = await Promise.all([
    amazon.length ? prisma.campaign.findMany({ where: { id: { in: amazon } }, select: { id: true, marketplace: true, dailyBudgetCurrency: true, portfolioId: true } }) : [],
    amazon.length ? read<{ campaignId: string; family: string | null; n: number }>(`WITH ${FAMILIES} SELECT g."campaignId", COALESCE(f1.family, f2.family) AS family, COUNT(*)::int AS n FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId"
      LEFT JOIN fam f1 ON f1.id = a."productId" LEFT JOIN fam f2 ON f1.id IS NULL AND f2.sku = a.sku WHERE g."campaignId" = ANY($1::text[]) GROUP BY 1, 2`, [amazon]) : [],
    ebay.length ? prisma.ebayCampaign.findMany({ where: { id: { in: ebay } }, select: { id: true, marketplace: true, budgetCurrency: true } }) : [],
    ebay.length ? ebayFamilies() : [], ebayItemFamilies(clean(ids.items ?? [])),
  ])
  const family = mostOf(ads), ebayFamily = mostOf(ebayAds.filter((a) => ebay.includes(a.campaignId))), folders = [...new Set(campaigns.flatMap((c) => (c.portfolioId ? [c.portfolioId] : [])))]
  const [products, portfolios] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: [...new Set([...family.values(), ...ebayFamily.values(), ...itemFamily.values()])] } }, select: { id: true, name: true } }),
    folders.length ? prisma.amazonAdsPortfolio.findMany({ where: { externalPortfolioId: { in: folders } }, select: { externalPortfolioId: true, name: true } }) : [],
  ])
  const names = new Map(products.map((p) => [p.id, { id: p.id, name: p.name }] as const)), folder = new Map(portfolios.map((p): [string, string] => [p.externalPortfolioId, p.name]))
  const a = new Map(campaigns.map((c): [string, AskPlace] => [c.id, { market: c.marketplace, currency: c.dailyBudgetCurrency ?? null, product: names.get(family.get(c.id) ?? '') ?? null, portfolio: c.portfolioId ? { id: c.portfolioId, name: folder.get(c.portfolioId) ?? c.portfolioId } : null }]))
  const e = new Map(ebayCampaigns.map((c): [string, AskPlace] => [c.id, { market: ebayMarket(c.marketplace), currency: c.budgetCurrency ?? null, product: names.get(ebayFamily.get(c.id) ?? '') ?? null, portfolio: null }]))
  return { amazon: (id) => a.get(id ?? '') ?? NO_PLACE, ebay: (id, items = []) => { const at = e.get(id ?? '') ?? NO_PLACE; return items.length ? { ...at, product: names.get(productOfItems(items, itemFamily, ebayFamily.get(id ?? '')) ?? '') ?? null } : at }, productOf: (id) => names.get(id) ?? null }
}
