/**
 * The places a rule can be given (GET /advertising/rule-maker/places): every campaign of the business, and for the kinds
 * that work with ad groups every ad group, with what a person needs to pick well. One read for the whole page, without a
 * cap: a campaign that is missing here could not be picked. Reads only.
 */
import { SPONSORED_BRANDS, SPONSORED_DISPLAY, adProductOf } from '@nexus/shared/ads-ad-product'
import type { RuleAdProgram, RuleGroupMatch, RuleMakerPlaces } from '@nexus/shared/ads-rule-maker'
import prisma from '../../../db.js'
import { adSalesCents } from '../../ads-core/ad-sales.js'
import { EXCLUDE_AMS_DAILY } from '../../ads-core/ams-daily.js'
import { microsToCents } from '../../ads-core/metrics-math.js'
import { settledBounds } from '../ads-settled-window.js'
import { normalBidSql } from '../normal-bid.js'

const NUMBER_DAYS = 30

export const programOf = (c: { adProduct?: string | null; type?: string | null }): RuleAdProgram => {
  const p = adProductOf(c)
  return p === SPONSORED_BRANDS ? 'SB' : p === SPONSORED_DISPLAY ? 'SD' : 'SP'
}

/** One word for the keywords of an ad group: what most people would call it. */
export function matchOf(kinds: ReadonlyMap<string, number>, auto: boolean): RuleGroupMatch {
  if (auto) return 'auto'
  const has = [...kinds].filter(([, n]) => n > 0).map(([k]) => k)
  if (!has.length) return 'none'
  return has.length === 1 ? (has[0] as RuleGroupMatch) : 'mixed'
}
const KIND: Readonly<Record<string, string>> = { EXACT: 'exact', PHRASE: 'phrase', BROAD: 'broad' }
const kindOf = (kind: string | null, type: string | null) => (kind === 'AUTO' ? 'auto' : KIND[type ?? ''] ?? 'product')

const day = (d: Date) => d.toISOString().slice(0, 10)

export async function ruleMakerPlaces(opts: { groups: boolean }): Promise<RuleMakerPlaces> {
  const sp = settledBounds(NUMBER_DAYS, 'SPONSORED_PRODUCTS'), other = settledBounds(NUMBER_DAYS, 'SPONSORED_BRANDS')
  const [campaigns, numbers, topBids, portfolios, ads, protectedWords, adGroups, kinds] = await Promise.all([
    prisma.campaign.findMany({
      select: { id: true, name: true, marketplace: true, status: true, type: true, adProduct: true, targetingType: true, dailyBudget: true, portfolioId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.amazonAdsDailyPerformance.groupBy({
      by: ['localEntityId'],
      where: { entityType: 'CAMPAIGN', localEntityId: { not: null }, date: { gte: sp.since, lte: sp.until }, ...EXCLUDE_AMS_DAILY },
      _sum: { costMicros: true, sales7dCents: true, sales14dCents: true },
    }),
    // The highest bid that serves when nothing holds it: a stop's 2 cents would make a new rule's highest bid far too low.
    prisma.$queryRawUnsafe<Array<{ id: string; top: number | null }>>(
      `SELECT g."campaignId" AS id, MAX(${normalBidSql('t')})::int AS top
         FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId"
        WHERE t."isNegative" = false AND t.status = 'ENABLED' AND g.status = 'ENABLED'
        GROUP BY 1`,
    ),
    prisma.amazonAdsPortfolio.findMany({ select: { externalPortfolioId: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.adProductAd.findMany({ where: { productId: { not: null } }, select: { productId: true, adGroup: { select: { campaignId: true } } }, distinct: ['productId', 'adGroupId'] }),
    prisma.adKeywordProtection.count({ where: { mode: 'WHITELIST' } }),
    opts.groups ? prisma.adGroup.findMany({ select: { id: true, name: true, campaignId: true, status: true }, orderBy: [{ campaign: { name: 'asc' } }, { name: 'asc' }] }) : [],
    opts.groups ? prisma.adTarget.groupBy({ by: ['adGroupId', 'kind', 'expressionType'], where: { isNegative: false, status: 'ENABLED' }, _count: { _all: true } }) : [],
  ])

  const num = new Map(numbers.map((n) => [n.localEntityId!, n._sum]))
  const top = new Map(topBids.map((t) => [t.id, t.top]))
  const autoCampaign = new Set<string>()
  const out: RuleMakerPlaces['campaigns'] = campaigns.map((c) => {
    // A row Amazon has not said it for is told by its name, as the lists do.
    const targeting = c.targetingType === 'AUTO' || (c.targetingType == null && /auto/i.test(c.name)) ? 'AUTO' as const : 'MANUAL' as const
    if (targeting === 'AUTO') autoCampaign.add(c.id)
    const n = num.get(c.id)
    return {
      id: c.id, name: c.name, market: c.marketplace, program: programOf(c), status: String(c.status), targeting,
      dailyBudget: c.dailyBudget != null ? Number(c.dailyBudget) : null, portfolioId: c.portfolioId, topBidCents: top.get(c.id) ?? null,
      spendCents: microsToCents(n?.costMicros), salesCents: adSalesCents(n),
    }
  })

  const kindsOf = new Map<string, Map<string, number>>()
  for (const k of kinds) {
    const m = kindsOf.get(k.adGroupId) ?? new Map<string, number>()
    const word = kindOf(k.kind, k.expressionType)
    m.set(word, (m.get(word) ?? 0) + k._count._all)
    kindsOf.set(k.adGroupId, m)
  }

  return {
    campaigns: out,
    adGroups: adGroups.map((g) => ({ id: g.id, name: g.name, campaignId: g.campaignId, status: String(g.status), match: matchOf(kindsOf.get(g.id) ?? new Map(), autoCampaign.has(g.campaignId)) })),
    portfolios: portfolios.map((p) => ({ id: p.externalPortfolioId, name: p.name })),
    products: await productLines(ads.flatMap((a) => (a.productId && a.adGroup?.campaignId ? [{ productId: a.productId, campaignId: a.adGroup.campaignId }] : []))),
    protectedWords,
    readsUntil: { sp: day(sp.until), other: day(other.until) },
  }
}

/** The advertised products, a variant under its main product, each with its campaigns; the ones in most campaigns first. */
async function productLines(ads: ReadonlyArray<{ productId: string; campaignId: string }>): Promise<RuleMakerPlaces['products']> {
  const ids = [...new Set(ads.map((a) => a.productId))]
  if (!ids.length) return []
  const own = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, parentId: true } })
  const parents = await prisma.product.findMany({ where: { id: { in: [...new Set(own.flatMap((p) => (p.parentId ? [p.parentId] : [])))] } }, select: { id: true, sku: true, name: true } })
  const byId = new Map([...own, ...parents].map((p) => [p.id, p]))
  const headOf = new Map(own.map((p) => [p.id, p.parentId && byId.has(p.parentId) ? p.parentId : p.id]))
  const lines = new Map<string, { children: Set<string>; campaigns: Set<string> }>()
  for (const a of ads) {
    const head = headOf.get(a.productId)
    if (!head) continue
    const line = lines.get(head) ?? { children: new Set<string>(), campaigns: new Set<string>() }
    line.children.add(a.productId)
    line.campaigns.add(a.campaignId)
    lines.set(head, line)
  }
  return [...lines]
    .map(([id, l]) => ({ id, sku: byId.get(id)!.sku, name: byId.get(id)!.name, variations: l.children.size, campaignIds: [...l.campaigns] }))
    .sort((a, b) => b.campaignIds.length - a.campaignIds.length || a.name.localeCompare(b.name))
}
