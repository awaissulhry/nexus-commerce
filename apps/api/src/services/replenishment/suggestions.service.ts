/**
 * Replenishment suggestions: the maths behind GET /fulfillment/replenishment,
 * moved out of the route unchanged (Replenishment plan A5,
 * docs/fulfillment-redesign/replenishment/plan.md). The route parses the query
 * and shapes the reply; the nightly recompute (A6) calls the same function.
 */
import { Prisma } from '@prisma/client'
import { deriveFulfillmentMethod } from '../fulfillment-derivation.service.js'
import { resolveAtp, DEFAULT_LEAD_TIME_DAYS } from '../atp.service.js'
import { resolveStockForChannel, type ChannelLocationSource } from '../atp-channel.service.js'
import { type RecommendationInput, type Urgency, type VelocitySource } from '../replenishment-recommendation.service.js'
import { computeRecommendation, dailyDemandStdDev, zeroFillDailySeries, effectiveLeadTimeDays } from '../replenishment-math.service.js'
import { promoteUrgency, type Urgency as PromotedUrgencyTier } from '../replenishment-urgency.service.js'
import { findApplicableEvent, shouldPromoteForPrep, bumpUrgencyOneTier } from '../event-prep.service.js'
import { adjustDemandForSubstitution, loadSubstitutionLinks } from '../substitution.service.js'
import { loadShippingProfilesForSuppliers, optimizeContainerFill, normalizeDimsToCm, normalizeWeightToGrams, cbmFromDims, type PackItem } from '../container-pack.service.js'
import { loadLatestRowsForCohort, compareRecommendations as compareFbaRestock, DEFAULT_STALE_DAYS as FBA_RESTOCK_STALE_DAYS, eligibleMarketplaceCodes } from '../fba-restock.service.js'
import { amazonMarketplaceId } from '../categories/marketplace-ids.js'
import { lenderBorrowers, lenderPoolDemand, poolCoverStock, POOL_DEMAND_CHANNEL, pooledProductIds } from '../stock-pool/pool-demand.js'
import prisma from '../../db.js'
import { bulkPersistRecommendationsIfChanged } from '../replenishment-recommendation.service.js'
import { logger } from '../../utils/logger.js'
import { landedEuroCents } from './landed-cost.js'
import { piecesNotWanted, type SwapPieces } from '../sales-aggregate.service.js'
import { orderGap } from './order-gap.js'

/** RP-1d — the page size of the product read; exported so a test can page with a small catalogue. */
export const PRODUCT_PAGE_SIZE = 1000

/** Read every page of a keyset-paged query (ordered by id), one page after the other. */
export async function readAllPages<T extends { id: string }>(page: (cursor: string | null) => Promise<T[]>): Promise<T[]> {
  const all: T[] = []
  let cursor: string | null = null
  for (;;) {
    const rows = await page(cursor)
    all.push(...rows)
    if (rows.length < PRODUCT_PAGE_SIZE) return all
    cursor = rows[rows.length - 1]!.id
  }
}

function safeNum(v: unknown, fallback?: number): number | undefined {
  if (v == null) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export interface ReplenishmentSuggestionParams {
  /** Trailing sales window in days, 7–90. */
  window: number
  recBasis: 'forecast' | 'period'
  upliftPct: number
  channelFilter: string | null
  marketplaceFilter: string | null
}

/** Only these products, and the sizes of these families, instead of every product of the business. */
export interface SuggestionScope { productIds?: readonly string[] | null; parentIds?: readonly string[] | null }

/** The ids asked for, and with them the products whose sales they gave or took as a substitute (a suggestion needs both). */
async function scopeOf(only: SuggestionScope): Promise<{ ids: Set<string>; read: string[] }> {
  const parents = [...new Set(only.parentIds ?? [])]
  const sizes = parents.length ? await prisma.product.findMany({ where: { parentId: { in: parents } }, select: { id: true } }) : []
  const ids = new Set([...(only.productIds ?? []), ...sizes.map((p) => p.id)])
  const links = await loadSubstitutionLinks([...ids])
  return { ids, read: [...new Set([...ids, ...links.affectedPrimaryIds, ...links.affectedSubstituteIds])] }
}

/**
 * With `only`, the suggestions of those products alone, each the same as in the whole read
 * (suggestions-scope.vitest.test.ts), but for the freight share: a container is filled with everything a supplier sends, so a
 * part has no `containerFill`, no `freightCostPerUnitCents`, and a landed cost without that freight. A part is never stored: its
 * `recommendationInputs` are empty.
 */
export async function computeReplenishmentSuggestions(params: ReplenishmentSuggestionParams, only: SuggestionScope | null = null) {
  const { window, recBasis, upliftPct, channelFilter, marketplaceFilter } = params
  const since = new Date(Date.now() - window * 24 * 60 * 60 * 1000)
  since.setUTCHours(0, 0, 0, 0)


  // Pull all non-parent products. R.4 adds the per-product
  // economics overrides (servicLevel / orderingCost / carryingCost).
  // F.1 — exclude soft-deleted (recycle-bin) rows so trashed
  // products don't pull velocity / stock / ordering math.
  // Shared stock step 7b — a product that sells from another business's pool is that lender's to
  // restock: it is not a suggestion here; the page says how many and whose (§8.1 item 4).
  const pooledHere = await pooledProductIds(prisma)
  // ISR v2 RP-1d (B7) — every product, read in pages of PRODUCT_PAGE_SIZE. The old single read stopped at 1,000
  // products, so a bigger catalogue silently lost its suggestions past the first thousand.
  const scope = only ? await scopeOf(only) : null
  const products = await readAllPages((cursor) => prisma.product.findMany({
    where: { isParent: false, status: { not: 'INACTIVE' }, deletedAt: null, stockPoolLinks: { none: { status: 'active' } }, ...(scope ? { id: { in: scope.read } } : {}) },
    orderBy: { id: 'asc' },
    take: PRODUCT_PAGE_SIZE,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true, sku: true, name: true, totalStock: true, lowStockThreshold: true,
      fulfillmentChannel: true, fulfillmentMethod: true,
      basePrice: true, costPrice: true,
      serviceLevelPercent: true, orderingCostCents: true, carryingCostPctYear: true,
      productType: true,
      amazonAsin: true,
      dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true,
      weightValue: true, weightUnit: true,
      // hierarchy — needed by the replenishment grid to group SKUs under parents
      parentId: true,
      parent: {
        select: {
          id: true, sku: true, name: true, parentId: true, productType: true, amazonAsin: true,
          images: { select: { url: true }, take: 1 },
          parent: { select: { id: true, sku: true, name: true, productType: true, amazonAsin: true, images: { select: { url: true }, take: 1 } } },
        },
      },
      images: { select: { url: true }, take: 1 },
    },
  }))

  // R.13 — load active future RetailEvents once per request.
  // Cap at 90-day horizon (matches the existing upcoming-events
  // banner). Filtered to active + lift > 1 (events with no
  // incremental demand never need prep).
  //
  // R.13 channel/marketplace scope: when the request narrows the
  // view to a specific channel or marketplace, drop events that
  // don't apply there. Mirrors the forecast-signals service's
  // (null OR equal) match shape — events with channel/marketplace
  // = null apply broadly. Without this filter, an Amazon IT
  // promo would surface on the eBay DE filtered view.
  const eventHorizon = new Date()
  eventHorizon.setUTCDate(eventHorizon.getUTCDate() + 90)
  const eventWhere: Prisma.RetailEventWhereInput = {
    isActive: true,
    startDate: { gte: new Date(), lte: eventHorizon },
    expectedLift: { gt: 1 },
  }
  const eventScopeAnd: Prisma.RetailEventWhereInput[] = []
  if (channelFilter) {
    eventScopeAnd.push({
      OR: [{ channel: null }, { channel: channelFilter }],
    })
  }
  if (marketplaceFilter) {
    eventScopeAnd.push({
      OR: [{ marketplace: null }, { marketplace: marketplaceFilter }],
    })
  }
  if (eventScopeAnd.length > 0) eventWhere.AND = eventScopeAnd
  const retailEvents = await prisma.retailEvent.findMany({
    where: eventWhere,
    select: {
      id: true, name: true, startDate: true, endDate: true,
      productType: true, channel: true, marketplace: true,
      expectedLift: true, prepLeadTimeDays: true, isActive: true,
    },
  })
  const retailEventsLite = retailEvents.map((e) => ({
    ...e,
    expectedLift: Number(e.expectedLift),
  }))

  // F.1 — Read pre-aggregated demand from DailySalesAggregate instead of
  // GroupBy-ing the live OrderItem table. The aggregate is keyed by SKU
  // (not productId), so the join key here is sku — matches the data layer
  // and lets per-marketplace rows aggregate naturally.
  const skus = products.map((p) => p.sku)
  // Derive fulfillment method per product (offers > stock > raw field).
  // Used to surface FBA/FBM/BOTH chips on the replenishment grid.
  const pageProductIds = products.map((p) => p.id)
  const offerMethodsByProduct = new Map<string, Set<'FBA' | 'FBM'>>()
  // fba / non feed the method derivation; fbm = own WAREHOUSE only, the FBM number shown (W1-9, Owner D2).
  const stockByProduct = new Map<string, { fba: number; non: number; fbm: number }>()
  if (pageProductIds.length > 0) {
    const [offerRows, stockRows] = await Promise.all([
      prisma.offer.findMany({
        where: {
          isActive: true,
          channelListing: { productId: { in: pageProductIds } },
        },
        select: {
          fulfillmentMethod: true,
          channelListing: { select: { productId: true } },
        },
      }),
      prisma.stockLevel.findMany({
        where: { productId: { in: pageProductIds } },
        select: {
          productId: true,
          quantity: true,
          location: { select: { type: true } },
        },
      }),
    ])
    for (const o of offerRows) {
      const pid = o.channelListing.productId
      const s = offerMethodsByProduct.get(pid) ?? new Set<'FBA' | 'FBM'>()
      s.add(o.fulfillmentMethod as 'FBA' | 'FBM')
      offerMethodsByProduct.set(pid, s)
    }
    for (const s of stockRows) {
      const cur = stockByProduct.get(s.productId) ?? { fba: 0, non: 0, fbm: 0 }
      if (s.location.type === 'AMAZON_FBA') cur.fba += s.quantity
      else cur.non += s.quantity
      if (s.location.type === 'WAREHOUSE') cur.fbm += s.quantity
      stockByProduct.set(s.productId, cur)
    }
  }

  const sold = await prisma.dailySalesAggregate.groupBy({
    by: ['sku'],
    where: {
      sku: { in: skus },
      day: { gte: since },
      ...(channelFilter ? { channel: channelFilter } : {}),
      ...(marketplaceFilter ? { marketplace: marketplaceFilter } : {}),
    },
    _sum: { unitsSold: true },
  })
  // The size that came back for another one was not wanted; the other one is counted where it went out.
  const notWanted = await piecesNotWanted(prisma, skus, since)
  const offOf = (sku: string, match: (p: SwapPieces) => boolean) => notWanted.reduce((n, p) => (p.sku === sku && match(p) ? n + p.pieces : n), 0)
  const inFilter = (p: SwapPieces) => (!channelFilter || p.channel === channelFilter) && (!marketplaceFilter || p.marketplace === marketplaceFilter)
  const soldBySku = new Map<string, number>()
  for (const r of sold) soldBySku.set(r.sku, (r._sum.unitsSold ?? 0) - offOf(r.sku, inFilter))
  // Shared stock step 7b — what this business's pool gave to its borrowers' orders is demand on its
  // own stock too (§8.1 items 1–2). Neither a channel nor a marketplace: left out under those filters.
  const poolDemand = channelFilter || marketplaceFilter ? [] : await lenderPoolDemand(prisma, { since, skus })
  const poolBorrowers = poolDemand.length > 0 ? await lenderBorrowers(prisma) : new Map<string, { name: string; locationIds: string[] }>()
  const poolDaysBySku = new Map<string, Map<string, number>>()
  const poolByBorrower = new Map<string, Map<string, number>>()
  for (const d of poolDemand) {
    soldBySku.set(d.sku, (soldBySku.get(d.sku) ?? 0) + d.units)
    const days = poolDaysBySku.get(d.sku) ?? new Map<string, number>()
    days.set(d.day, (days.get(d.day) ?? 0) + d.units)
    poolDaysBySku.set(d.sku, days)
    const borrowers = poolByBorrower.get(d.sku) ?? new Map<string, number>()
    borrowers.set(d.borrowerWorkspaceId, (borrowers.get(d.borrowerWorkspaceId) ?? 0) + d.units)
    poolByBorrower.set(d.sku, borrowers)
  }

  // R.2 — per-(sku, channel, marketplace) velocity for the
  // channelCover[] breakdown. Same date window as the global
  // groupBy. Ignores channel/marketplace filters: even with a
  // filter active, the drawer should still show the full per-
  // channel breakdown so operators can see which specific
  // channel is driving the urgency.
  const soldByChannel = await prisma.dailySalesAggregate.groupBy({
    by: ['sku', 'channel', 'marketplace'],
    where: { sku: { in: skus }, day: { gte: since } },
    _sum: { unitsSold: true },
  })
  const channelVelocityBySku = new Map<
    string,
    // poolLocationIds: a SHARED_POOL row (step 7b) — the lender's warehouses lent to that borrower.
    Array<{ channel: string; marketplace: string; unitsSold: number; poolLocationIds?: string[] }>
  >()
  for (const r of soldByChannel) {
    const arr = channelVelocityBySku.get(r.sku) ?? []
    arr.push({
      channel: r.channel,
      marketplace: r.marketplace,
      unitsSold: (r._sum.unitsSold ?? 0) - offOf(r.sku, (p) => p.channel === r.channel && p.marketplace === r.marketplace),
    })
    channelVelocityBySku.set(r.sku, arr)
  }
  for (const [sku, borrowers] of poolByBorrower) {
    const arr = channelVelocityBySku.get(sku) ?? []
    for (const [borrowerId, units] of borrowers) {
      const borrower = poolBorrowers.get(borrowerId)
      arr.push({ channel: POOL_DEMAND_CHANNEL, marketplace: borrower?.name ?? 'another business', unitsSold: units, poolLocationIds: borrower?.locationIds ?? [] })
    }
    channelVelocityBySku.set(sku, arr)
  }

  // Pull replenishment rules (overrides) + supplier lead times
  const rules = await prisma.replenishmentRule.findMany({
    where: { productId: { in: products.map((p) => p.id) } },
  })
  const rulesByProduct = new Map(rules.map((r) => [r.productId, r]))

  // R.4 — daily-resolution sales rows for σ calculation. Same
  // window as soldBySku above. Group by (sku, day) and stash so
  // per-product σ is one in-memory pass per SKU.
  const dailyRows = await prisma.dailySalesAggregate.groupBy({
    by: ['sku', 'day'],
    where: {
      sku: { in: skus },
      day: { gte: since },
      ...(channelFilter ? { channel: channelFilter } : {}),
      ...(marketplaceFilter ? { marketplace: marketplaceFilter } : {}),
    },
    _sum: { unitsSold: true },
  })
  const dailyBySku = new Map<string, number[]>()
  // R.17 — also build a dated series keyed by SKU. The substitution
  // adjuster needs (day, units) pairs because windows are date-
  // ranged. dailyBySku stays a numbers-only series for the σ calc.
  const dailySeriesBySku = new Map<string, { day: string; units: number }[]>()
  const addDay = (sku: string, day: string, units: number) => {
    const arr = dailyBySku.get(sku) ?? []
    arr.push(units)
    dailyBySku.set(sku, arr)
    const dateArr = dailySeriesBySku.get(sku) ?? []
    dateArr.push({ day, units })
    dailySeriesBySku.set(sku, dateArr)
  }
  for (const r of dailyRows) {
    // Pool demand on the same day joins that day's value (one value per day keeps σ right).
    const day = r.day.toISOString().slice(0, 10)
    const pooled = poolDaysBySku.get(r.sku)?.get(day) ?? 0
    poolDaysBySku.get(r.sku)?.delete(day)
    addDay(r.sku, day, (r._sum.unitsSold ?? 0) - offOf(r.sku, (p) => p.day === day && inFilter(p)) + pooled)
  }
  for (const [sku, days] of poolDaysBySku) for (const [day, units] of days) addDay(sku, day, units)

  // R.17 — substitution links for the cohort + stockout windows
  // for the affected primaries. Loaded once per request; each
  // suggestion's adjuster call is in-memory only.
  const productIdsAll = products.map((p) => p.id)
  const subLinks = await loadSubstitutionLinks(productIdsAll)
  // Need stockout windows for any product that's a primary for
  // someone in our cohort, since their substitutes might be ours.
  const primaryIdsForStockouts = subLinks.affectedPrimaryIds
  const stockoutWindows = primaryIdsForStockouts.length > 0
    ? await prisma.stockoutEvent.findMany({
        where: {
          productId: { in: primaryIdsForStockouts },
          startedAt: { gte: since },
        },
        select: { productId: true, startedAt: true, endedAt: true },
      })
    : []
  // Map primary product → SKU so the substitute-side calc can
  // resolve substitute series via SKU. Both ends of every link
  // need a SKU lookup since dailySeriesBySku is keyed by SKU.
  const productIdToSku = new Map(products.map((p) => [p.id, p.sku]))

  // R.4 — supplier-product rows for the preferred suppliers.
  // Provides MOQ + case pack + a tighter unit cost than
  // Product.costPrice for the EOQ formula.
  const supplierIds = [...new Set(rules.map((r) => r.preferredSupplierId).filter(Boolean) as string[])]
  const supplierProducts = supplierIds.length > 0
    ? await prisma.supplierProduct.findMany({
        where: {
          supplierId: { in: supplierIds },
          productId: { in: products.map((p) => p.id) },
        },
        select: {
          productId: true,
          supplierId: true,
          costCents: true,
          currencyCode: true,
          lastLandedCostCents: true,
          moq: true,
          casePack: true,
          // S2 — per-product production/shipping overrides.
          productionTimeDaysOverride: true,
          productionUnitsPerDayOverride: true,
          shippingTimeDaysOverride: true,
        },
      })
    : []
  const supplierProductByKey = new Map(
    supplierProducts.map((sp) => [`${sp.supplierId}:${sp.productId}`, sp]),
  )
  // S2 — supplier-level production/shipping defaults (used when a product
  // has no per-product override). Effective lead time = production +
  // shipping, falling back to the legacy combined leadTimeDays.
  const supplierDefaults =
    supplierIds.length > 0
      ? await prisma.supplier.findMany({
          where: { id: { in: supplierIds } },
          select: {
            id: true,
            name: true,
            productionTimeDays: true,
            productionUnitsPerDay: true,
            shippingTimeDays: true,
          },
        })
      : []
  const supplierDefaultsById = new Map(supplierDefaults.map((s) => [s.id, s]))

  // R.15 — load FX rates for any non-EUR supplier currency in
  // this cohort. One indexed query per currency, small N.
  const cohortCurrencies = [
    ...new Set(
      supplierProducts
        .map((sp) => (sp.currencyCode ?? 'EUR').toUpperCase())
        .filter((c) => c !== 'EUR'),
    ),
  ]
  const fxRates = new Map<string, number>()
  if (cohortCurrencies.length > 0) {
    for (const ccy of cohortCurrencies) {
      const row = await prisma.fxRate.findFirst({
        where: { fromCurrency: 'EUR', toCurrency: ccy },
        orderBy: { asOf: 'desc' },
        select: { rate: true },
      })
      if (row) fxRates.set(ccy, Number(row.rate))
    }
  }

  // R.11 — supplier σ_LT for the safety-stock formula's LT-variance
  // term. Computed nightly by lead-time-stats.job; null when the
  // supplier doesn't have ≥3 PO receives in the last 365 days
  // (collapses safetyStock back to deterministic-LT behavior).
  const supplierStats = supplierIds.length > 0
    ? await prisma.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, leadTimeStdDevDays: true },
      })
    : []
  const supplierSigmaLtById = new Map(
    supplierStats.map((s) => [s.id, s.leadTimeStdDevDays != null ? Number(s.leadTimeStdDevDays) : null]),
  )

  // F.2 — Resolve per-product lead time + open inbound stock in two
  // batched queries (see atp.service.ts). The urgency formula now
  // uses effectiveStock = on-hand + inboundWithinLeadTime, so a SKU
  // with a 200-unit PO arriving in 5 days no longer fires a
  // false-positive CRITICAL when current stock is low.
  // R.2 — pass totalStock so legacy products without StockLevel
  // rows get a synthesized fallback row (UI flags amber).
  const atpByProduct = await resolveAtp({
    products: products.map((p) => ({ id: p.id, sku: p.sku, totalStock: p.totalStock })),
  })

  // F.4 — Pre-fetch ReplenishmentForecast rows for the entire visible
  // horizon (max lead time among the products) in one query, then
  // sum per-(sku, horizonDay) inline. Forecasts are scoped to the
  // active channel/marketplace filters so multi-marketplace SKUs
  // sum only the relevant marketplace's forecast.
  //
  // Two summary metrics per SKU:
  //   forecastedDemandLeadTime — sum over (today, today+leadTime)
  //   forecastedDemand30d      — sum over the next 30 days (UI surface)
  // Plus lower80 / upper80 confidence bands for the lead-time horizon.
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const horizonEnd = new Date(today)
  horizonEnd.setUTCDate(horizonEnd.getUTCDate() + 90) // 90-day cap
  const forecasts = await prisma.replenishmentForecast.findMany({
    where: {
      sku: { in: skus },
      horizonDay: { gte: today, lte: horizonEnd },
      ...(channelFilter ? { channel: channelFilter } : {}),
      ...(marketplaceFilter ? { marketplace: marketplaceFilter } : {}),
    },
    select: {
      sku: true,
      horizonDay: true,
      forecastUnits: true,
      lower80: true,
      upper80: true,
    },
  })
  // Index by SKU; each row is one (sku, horizonDay) point. We sum
  // per-SKU at the right slices in the suggestions loop below.
  const forecastsBySku = new Map<
    string,
    Array<{ horizonDay: Date; units: number; lower: number; upper: number }>
  >()
  for (const f of forecasts) {
    const arr = forecastsBySku.get(f.sku) ?? []
    arr.push({
      horizonDay: f.horizonDay,
      units: Number(f.forecastUnits),
      lower: Number(f.lower80),
      upper: Number(f.upper80),
    })
    forecastsBySku.set(f.sku, arr)
  }

  const suggestions = (scope ? products.filter((p) => scope.ids.has(p.id)) : products).map((p) => {
    const rule = rulesByProduct.get(p.id)
    const atp = atpByProduct.get(p.id)
    const unitsSold = soldBySku.get(p.sku) ?? 0
    const trailingVelocity = unitsSold / window // units per day, trailing
    // S2 — effective lead time from split production + shipping (per-product
    // override → supplier default → legacy combined leadTimeDays). Rate-based
    // production is scaled by ~one month of demand as the representative
    // order size; the precise reorder-qty timing is surfaced for S3.
    const legacyLeadTimeDays = atp?.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS
    const spForLeadTime = rule?.preferredSupplierId
      ? supplierProductByKey.get(`${rule.preferredSupplierId}:${p.id}`)
      : undefined
    const supDefaults = rule?.preferredSupplierId
      ? supplierDefaultsById.get(rule.preferredSupplierId)
      : undefined
    const leadTimeParts = effectiveLeadTimeDays({
      productionTimeDays:
        (spForLeadTime as any)?.productionTimeDaysOverride ??
        supDefaults?.productionTimeDays ??
        null,
      productionUnitsPerDay:
        (spForLeadTime as any)?.productionUnitsPerDayOverride ??
        supDefaults?.productionUnitsPerDay ??
        null,
      shippingTimeDays:
        (spForLeadTime as any)?.shippingTimeDaysOverride ??
        supDefaults?.shippingTimeDays ??
        null,
      expectedQty: Math.max(1, Math.ceil(trailingVelocity * 30)),
      legacyLeadTimeDays,
    })
    const leadTimeDays = leadTimeParts.leadTimeDays
    // Incoming = open inbound shipments within the lead time + units
    // already on their way into Amazon FBA + open purchase orders not
    // yet on an inbound shipment (atp.service.ts header). One number,
    // so the urgency maths, the response and the stored recommendation
    // (read by ads stock risk) all count it once.
    const fbaInbound = atp?.fbaInbound ?? 0
    const onOrder = atp?.onOrderWithinLeadTime ?? 0
    const inboundWithinLeadTime = (atp?.inboundWithinLeadTime ?? 0) + fbaInbound + onOrder
    const totalOpenInbound = (atp?.totalOpenInbound ?? 0) + fbaInbound + (atp?.totalOnOrder ?? 0)
    // R.18 — reservation-aware ATP. Pre-R.18 the math used
    // p.totalStock (Product-level cached total from FBA sync)
    // which did NOT subtract StockLevel.reserved; pending orders
    // ate stock invisibly. R.2 plumbed atp.totalAvailable which
    // sums StockLevel.available (= q - reserved per schema
    // CHECK constraint). Switching here makes urgency,
    // daysOfStockLeft, and needsReorder all reservation-aware.
    // Falls back to p.totalStock if ATP couldn't resolve.
    const effectiveStock = (atp?.totalAvailable ?? p.totalStock) + inboundWithinLeadTime

    // F.4 — Sum forecast over the relevant horizon. Falls back to
    // trailing velocity × days when no forecast row exists yet
    // (cold start before the first forecast worker run).
    const seriesForecasts = forecastsBySku.get(p.sku) ?? []
    // Replenishment plan B2: the lead time only. Safety comes from the
    // safety stock (service level × σ), not from extra days (N4: the rule's
    // safetyStockDays no longer enters the maths).
    const horizonWindowDays = leadTimeDays
    let forecastedDemandLeadTime = 0
    let forecastedLower = 0
    let forecastedUpper = 0
    let forecastedDemand30d = 0
    const horizonCutoffMs =
      today.getTime() + horizonWindowDays * 86400000
    const thirtyDayCutoffMs = today.getTime() + 30 * 86400000
    for (const f of seriesForecasts) {
      const ms = f.horizonDay.getTime()
      if (ms < horizonCutoffMs) {
        forecastedDemandLeadTime += f.units
        forecastedLower += f.lower
        forecastedUpper += f.upper
      }
      if (ms < thirtyDayCutoffMs) {
        forecastedDemand30d += f.units
      }
    }
    const hasForecast = seriesForecasts.length > 0
    const forecastVelocity = hasForecast
      ? forecastedDemand30d / 30
      : trailingVelocity
    // Velocity used for urgency / reorder-point math. S4 — operator toggles
    // between the seasonal forecast and the selected trailing period, with
    // an optional promo/event uplift applied on top.
    const baseVelocity = recBasis === 'period' ? trailingVelocity : forecastVelocity
    const velocity = baseVelocity * (1 + upliftPct / 100)

    // R.4 — replace the simple inline math with the composed
    // service. demandStdDev computed from per-day rows; cost
    // basis prefers SupplierProduct.costCents (more accurate)
    // and falls back to Product.costPrice (cents = €*100).
    // R.17 — apply substitution-aware demand adjustment to the
    // dated daily series before σ_d. Cold-start SKUs (no forecast)
    // also get the adjustment applied to trailing velocity.
    const datedSeriesRaw = dailySeriesBySku.get(p.sku) ?? []
    const linksForThisProduct = [
      ...(subLinks.byPrimary.get(p.id) ?? []),
      ...(subLinks.bySubstitute.get(p.id) ?? []),
    ]
    const datedSeriesAdjusted =
      linksForThisProduct.length > 0
        ? adjustDemandForSubstitution({
            productId: p.id,
            ownSeries: datedSeriesRaw,
            links: linksForThisProduct,
            substituteSeries: new Map(
              linksForThisProduct
                .filter((l) => l.primaryProductId === p.id)
                .map((l) => {
                  const subSku = productIdToSku.get(l.substituteProductId) ?? ''
                  return [l.substituteProductId, dailySeriesBySku.get(subSku) ?? []] as const
                }),
            ),
            stockoutWindows: stockoutWindows.map((w) => ({
              productId: w.productId,
              startedAt: w.startedAt,
              endedAt: w.endedAt,
            })),
            now: today,
          })
        : datedSeriesRaw
    // Replenishment plan R4: σ over every full day of the window, 0 for
    // a day with no sales (zeroFillDailySeries explains why).
    const dailySeries = zeroFillDailySeries(datedSeriesAdjusted, since, window)
    const demandStdDev = dailyDemandStdDev(dailySeries)
    // R.17 — capture rawVelocity (pre-substitution trailing) for
    // the audit drawer + fall-back-to-adjusted velocity if there's
    // no forecast (forecast keeps raw input by design — see R.17
    // design defaults).
    const rawVelocity = trailingVelocity
    const adjustedTrailingVelocity =
      datedSeriesAdjusted.length > 0
        ? datedSeriesAdjusted.reduce((s, p) => s + p.units, 0) / window
        : trailingVelocity
    const substitutionAdjustedDelta =
      linksForThisProduct.length > 0
        ? Number((adjustedTrailingVelocity - rawVelocity).toFixed(2))
        : 0
    const sp = rule?.preferredSupplierId
      ? supplierProductByKey.get(`${rule.preferredSupplierId}:${p.id}`)
      : null
    const unitCostCents =
      sp?.costCents ??
      (p.costPrice != null ? Math.round(Number(p.costPrice) * 100) : null)
    const moq = sp?.moq ?? 1
    const casePack = sp?.casePack ?? null

    const supplierSigmaLt = rule?.preferredSupplierId
      ? supplierSigmaLtById.get(rule.preferredSupplierId) ?? null
      : null
    // R.15 — supplier-currency cost path. SupplierProduct.currencyCode
    // is authoritative when present; fall back to "EUR" for legacy
    // products that only have Product.costPrice.
    const supplierCurrency = (sp?.currencyCode ?? 'EUR').toUpperCase()
    const fxRateUsed =
      supplierCurrency !== 'EUR' ? fxRates.get(supplierCurrency) ?? null : null
    const math = computeRecommendation({
      velocity,
      demandStdDev,
      leadTimeDays,
      unitCostCents,
      unitCostCurrency: supplierCurrency,
      fxRate: fxRateUsed,
      servicePercent: p.serviceLevelPercent != null ? Number(p.serviceLevelPercent) : null,
      orderingCostCents: p.orderingCostCents,
      carryingCostPctYear: p.carryingCostPctYear != null ? Number(p.carryingCostPctYear) : null,
      moq,
      casePack,
      // R.11 — σ_LT (null = deterministic-LT fallback)
      leadTimeStdDevDays: supplierSigmaLt,
      ruleReorderPoint: rule?.reorderPoint,
      ruleReorderQuantity: rule?.reorderQuantity,
      // B2 — reorder point from the demand over the lead time (the forecast
      // when it is the basis, else velocity × lead time), and an order that
      // at least tops up the shortfall.
      leadTimeDemand: recBasis === 'forecast' && hasForecast
        ? forecastedDemandLeadTime * (1 + upliftPct / 100)
        : velocity * leadTimeDays,
      effectiveStock,
    })
    const reorderPoint = math.reorderPoint
    const reorderQuantity = math.reorderQuantity
    const daysOfStockLeft =
      velocity > 0 ? Math.floor(effectiveStock / velocity) : Infinity

    // S3 — order-by date: the latest day to PLACE the order so it ARRIVES
    // before stockout. Uses the precise production time for the actual
    // recommended quantity (rate-based production scales with order size),
    // so "production time for N units" is exact. Negative days = overdue.
    const orderLead = effectiveLeadTimeDays({
      productionTimeDays:
        (spForLeadTime as any)?.productionTimeDaysOverride ?? supDefaults?.productionTimeDays ?? null,
      productionUnitsPerDay:
        (spForLeadTime as any)?.productionUnitsPerDayOverride ?? supDefaults?.productionUnitsPerDay ?? null,
      shippingTimeDays:
        (spForLeadTime as any)?.shippingTimeDaysOverride ?? supDefaults?.shippingTimeDays ?? null,
      expectedQty: reorderQuantity,
      legacyLeadTimeDays,
    })
    let orderByInDays: number | null = null
    let orderByDate: string | null = null
    let orderByStatus: 'OK' | 'SOON' | 'OVERDUE' | null = null
    if (daysOfStockLeft !== Infinity && velocity > 0) {
      orderByInDays = daysOfStockLeft - orderLead.leadTimeDays
      const od = new Date(today)
      od.setUTCDate(od.getUTCDate() + orderByInDays)
      orderByDate = od.toISOString().slice(0, 10)
      orderByStatus = orderByInDays < 0 ? 'OVERDUE' : orderByInDays <= 7 ? 'SOON' : 'OK'
    }

    let globalUrgency: PromotedUrgencyTier = 'LOW'
    if (effectiveStock === 0 && velocity > 0) globalUrgency = 'CRITICAL'
    else if (daysOfStockLeft <= leadTimeDays / 2) globalUrgency = 'CRITICAL'
    else if (daysOfStockLeft <= leadTimeDays) globalUrgency = 'HIGH'
    else if (effectiveStock <= reorderPoint) globalUrgency = 'MEDIUM'
    else globalUrgency = 'LOW'

    // ISR v2 RP-2c (S13) — a reorder setting switched off (isActive=false) means "do not suggest this product": the
    // row stays visible (ruleActive=false) but never needs a reorder, so no draft, no auto-PO and no container line.
    const ruleActive = rule?.isActive !== false
    const needsReorder = ruleActive && effectiveStock <= reorderPoint && velocity > 0

    // R.2 — per-channel days-of-cover. For each (channel,
    // marketplace) tuple this product sold on, resolve which
    // location pool serves it and divide its available units by
    // the channel-specific velocity. Headline urgency is still
    // global (changes ship in R.4); this gives the drawer
    // visibility into which channels are at risk.
    const isFba = p.fulfillmentChannel === 'FBA'
    const channelCover = (channelVelocityBySku.get(p.sku) ?? [])
      .map((v) => {
        // A pool row sells from the warehouses lent to that borrower (step 7b), not from a channel's location.
        const stock = v.poolLocationIds ? poolCoverStock(atp?.byLocation ?? [], v.poolLocationIds) : resolveStockForChannel({
          byLocation: atp?.byLocation ?? [],
          channel: v.channel,
          marketplace: v.marketplace,
          fulfillmentMethod:
            v.channel === 'AMAZON' ? (isFba ? 'FBA' : 'FBM') : null,
        })
        const channelVelocity = v.unitsSold / window
        const daysOfCover =
          channelVelocity > 0
            ? Math.floor(stock.available / channelVelocity)
            : null
        return {
          channel: v.channel,
          marketplace: v.marketplace,
          velocityPerDay: Number(channelVelocity.toFixed(2)),
          available: stock.available,
          locationCode: stock.locationCode,
          source: stock.source as ChannelLocationSource,
          daysOfCover,
        }
      })
      .sort((a, b) =>
        // Sort: lowest cover first (most urgent), then by channel name
        (a.daysOfCover ?? Number.MAX_SAFE_INTEGER) -
          (b.daysOfCover ?? Number.MAX_SAFE_INTEGER) ||
        a.channel.localeCompare(b.channel),
      )

    // R.14 — promote channel urgency. Headline = MAX(global,
    // worst channel) so a SKU with 200d aggregate cover but 3d
    // cover on Amazon-IT-FBA fires CRITICAL on the channel that
    // actually matters. Strictly tightens — never lowers global.
    const promoted = promoteUrgency({
      globalUrgency,
      channels: channelCover.map((c) => ({
        channel: c.channel,
        marketplace: c.marketplace,
        daysOfCover: c.daysOfCover,
      })),
      leadTimeDays,
    })
    let urgency = promoted.urgency
    let urgencySource: 'GLOBAL' | 'CHANNEL' | 'EVENT' = promoted.source
    const worstChannelKey = promoted.worstChannel
      ? `${promoted.worstChannel.channel}:${promoted.worstChannel.marketplace}`
      : null
    const worstChannelDaysOfCover = promoted.worstChannel?.daysOfCover ?? null

    // R.13 — event-driven prep. Find the most-pressing applicable
    // event (earliest deadline). When the deadline is within
    // lead-time, promote urgency one tier — operator must order
    // NOW or miss the spike.
    // B2 — the extra units for an event come from the trailing speed: the
    // forecast already carries the season, so lifting it again would count
    // the event twice.
    const prepEvent = findApplicableEvent({
      events: retailEventsLite,
      productType: p.productType,
      velocity: trailingVelocity,
    })
    if (prepEvent && shouldPromoteForPrep({
      daysUntilDeadline: prepEvent.daysUntilDeadline,
      leadTimeDays,
    })) {
      const bumped = bumpUrgencyOneTier(urgency)
      // Only flag EVENT as the source when prep actually moved the
      // tier — if global/channel was already CRITICAL, urgency
      // doesn't change and EVENT didn't drive it.
      if (bumped !== urgency) {
        urgency = bumped
        urgencySource = 'EVENT'
      }
    }

    return {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      currentStock: p.totalStock,
      // F.2 — ATP composition for the UI: on-hand + inbound within lead
      // time = effective stock the urgency math actually used.
      inboundWithinLeadTime,
      totalOpenInbound,
      fbaInbound,
      fbaInboundStale: atp?.fbaInboundStale ?? false,
      onOrder,
      totalOnOrder: atp?.totalOnOrder ?? 0,
      draftOnOrder: atp?.draftOnOrder ?? 0,
      openPurchaseOrders: atp?.openPurchaseOrders ?? [],
      effectiveStock,
      openShipments: atp?.openShipments ?? [],
      // R.2 — multi-location stock breakdown (replaces the implicit
      // "currentStock = Product.totalStock" assumption).
      byLocation: atp?.byLocation ?? [],
      totalAvailable: atp?.totalAvailable ?? 0,
      stockSource: atp?.stockSource ?? 'STOCK_LEVEL',
      channelCover,
      unitsSold30d: unitsSold,
      // F.4 — forecast-driven velocity + horizon demand. Trailing
      // velocity is kept as a reference so the UI can show
      // "trailing 30d: X/day" alongside "forecast next 30d: Y/day".
      velocity: Number(velocity.toFixed(2)),
      trailingVelocity: Number(trailingVelocity.toFixed(2)),
      forecastedDemand30d: hasForecast
        ? Number(forecastedDemand30d.toFixed(2))
        : null,
      forecastedDemandLeadTime: hasForecast
        ? Number(forecastedDemandLeadTime.toFixed(2))
        : null,
      forecastedDemandLower80: hasForecast
        ? Number(forecastedLower.toFixed(2))
        : null,
      forecastedDemandUpper80: hasForecast
        ? Number(forecastedUpper.toFixed(2))
        : null,
      forecastSource: hasForecast ? 'FORECAST' : 'TRAILING_VELOCITY',
      daysOfStockLeft: daysOfStockLeft === Infinity ? null : daysOfStockLeft,
      // S3 — order-by date / countdown (plan-ahead). orderLeadTimeDays is the
      // precise production+shipping time for the recommended quantity.
      orderByDate,
      orderByInDays,
      orderByStatus,
      orderLeadTimeDays: orderLead.leadTimeDays,
      orderProductionDays: orderLead.productionDays,
      reorderPoint,
      reorderQuantity,
      // R.4 — math snapshot fields for the drawer's "Reorder math"
      // panel. Audit-trail-friendly; carries through to the
      // ReplenishmentRecommendation row.
      safetyStockUnits: math.safetyStockUnits,
      eoqUnits: math.eoqUnits,
      constraintsApplied: math.constraintsApplied,
      unitCostCents,
      // R.19 — exposed so the container-fill rollup can read the
      // case-pack from the same suggestion object.
      casePack,
      servicePercentEffective: math.servicePercent,
      urgency,
      // R.14 — urgency provenance. globalUrgency = what the
      // aggregate said; urgency = max(global, worst-channel).
      // urgencySource flags whether a channel promoted the
      // headline so the UI can render a tooltip.
      globalUrgency,
      urgencySource,
      worstChannelKey,
      worstChannelDaysOfCover,
      // R.11 — σ_LT used for this row's safety-stock calc.
      leadTimeStdDevDays: supplierSigmaLt,
      // R.13 — event-prep recommendation (null when no applicable
      // event or when no incremental demand is expected). prepEventId
      // and prepExtraUnits are top-level for ergonomic UI access.
      prepEvent,
      prepEventId: prepEvent?.eventId ?? null,
      prepExtraUnits: prepEvent?.extraUnitsRecommended ?? null,
      // R.15 — FX context for the EOQ. UI shows native currency
      // total + EUR conversion. Rec audit captures both.
      unitCostCurrency: supplierCurrency,
      fxRateUsed,
      // R.17 — substitution audit
      rawVelocity,
      substitutionAdjustedDelta,
      substitutionLinkCount: linksForThisProduct.length,
      needsReorder,
      // What the open drafts leave to order (order-gap.ts): the pages show this answer, they never decide it again.
      orderGap: orderGap({
        needsReorder,
        reorderQuantity,
        preferredSupplierId: rule?.preferredSupplierId ?? null,
        isManufactured: !!rule?.isManufactured,
        moq: sp?.moq ?? null,
        casePack,
        openOrders: atp?.openPurchaseOrders ?? [],
        // Both hold inbounds, Amazon inbound and sent orders; the difference lands after the lead time.
        laterUnits: Math.max(0, totalOpenInbound - inboundWithinLeadTime),
      }),
      ruleActive,
      // F.2 — surface lead-time provenance so the UI can show
      // "from supplier override" vs "from supplier default" vs "fallback".
      leadTimeDays,
      leadTimeSource: atp?.leadTimeSource ?? 'FALLBACK',
      // S2 — production + shipping breakdown of the effective lead time
      // ("12d production + 3d shipping"). leadTimeMode tells the UI whether
      // it came from the split inputs or the legacy combined value.
      productionDays: leadTimeParts.productionDays,
      shippingDays: leadTimeParts.shippingDays,
      leadTimeMode: leadTimeParts.source,
      isManufactured: !!rule?.isManufactured,
      preferredSupplierId: rule?.preferredSupplierId ?? null,
      // ISR v2 RP-1c (S1, bug 22) — the supplier's name and its MOQ for this product, so a bulk PO names suppliers
      // instead of id tails. null when no preferred supplier (or no supplier-product row) is known.
      supplierName: supDefaults?.name ?? null,
      moq: sp?.moq ?? null,
      fulfillmentChannel: p.fulfillmentChannel,
      // Hierarchy — used by the replenishment grid to group SKUs under parents
      parentId: (p as any).parentId ?? null,
      parentSku: (p as any).parent?.sku ?? null,
      parentName: (p as any).parent?.name ?? null,
      parentThumbnailUrl: (p as any).parent?.images?.[0]?.url ?? null,
      parentProductType: (p as any).parent?.productType ?? null,
      parentAmazonAsin: (p as any).parent?.amazonAsin ?? null,
      grandparentId: (p as any).parent?.parentId ?? null,
      grandparentSku: (p as any).parent?.parent?.sku ?? null,
      grandparentName: (p as any).parent?.parent?.name ?? null,
      grandparentThumbnailUrl: (p as any).parent?.parent?.images?.[0]?.url ?? null,
      grandparentProductType: (p as any).parent?.parent?.productType ?? null,
      grandparentAmazonAsin: (p as any).parent?.parent?.amazonAsin ?? null,
      thumbnailUrl: (p as any).images?.[0]?.url ?? null,
      productType: (p as any).productType ?? null,
      amazonAsin: (p as any).amazonAsin ?? null,
      fulfillmentMethod: deriveFulfillmentMethod({
        offerMethods: offerMethodsByProduct.get(p.id),
        stock: stockByProduct.get(p.id),
        fallback: ((p as any).fulfillmentMethod ?? null) as 'FBA' | 'FBM' | null,
      }),
      fbaStock: stockByProduct.get(p.id)?.fba ?? 0,
      fbmStock: stockByProduct.get(p.id)?.fbm ?? 0,
    }
  })

  // Sort: CRITICAL first, then HIGH, MEDIUM, LOW
  const order = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
  suggestions.sort((a, b) => order[a.urgency] - order[b.urgency] || (a.daysOfStockLeft ?? 999) - (b.daysOfStockLeft ?? 999))

  // R.19 — landed-cost pass. After EOQ + MOQ + case-pack have
  // settled the recommended qty per SKU, group needsReorder lines
  // by supplier, run optimizeContainerFill where a profile exists,
  // and write back per-line freight + landed cost.
  // Containers are computed only for suppliers that have opted in
  // by setting a SupplierShippingProfile; everyone else degrades
  // gracefully (freightCostPerUnitCents = null, landed = unit).
  const landedCostOf = (s: (typeof suggestions)[number], freightEuroCents: number | null) => landedEuroCents({
    realCents: s.preferredSupplierId ? supplierProductByKey.get(`${s.preferredSupplierId}:${s.productId}`)?.lastLandedCostCents : null,
    unitCostCents: s.unitCostCents, currency: s.unitCostCurrency, perEuro: s.fxRateUsed, freightEuroCents,
  })
  // The real cost counts for everybody; a supplier with a container plan gets the freight share below.
  for (const s of suggestions) (s as any).landedCostPerUnitCents = landedCostOf(s, null)
  const shippingProfiles: Awaited<ReturnType<typeof loadShippingProfilesForSuppliers>> = scope ? new Map() : await loadShippingProfilesForSuppliers(supplierIds)
  const containerFillBySupplier = new Map<
    string,
    ReturnType<typeof optimizeContainerFill>
  >()
  if (shippingProfiles.size > 0) {
    const supplierItemMap = new Map<string, PackItem[]>()
    for (const s of suggestions) {
      if (!s.preferredSupplierId || !s.needsReorder) continue
      const profile = shippingProfiles.get(s.preferredSupplierId)
      if (!profile) continue
      const product = products.find((pp) => pp.id === s.productId)
      if (!product) continue
      // Resolve effective dims/weight: variant overrides not in
      // scope here — Product row carries the master dims for v1.
      const dims = normalizeDimsToCm({
        length: product.dimLength != null ? Number(product.dimLength) : null,
        width: product.dimWidth != null ? Number(product.dimWidth) : null,
        height: product.dimHeight != null ? Number(product.dimHeight) : null,
        unit: product.dimUnit,
      })
      const grams = normalizeWeightToGrams({
        value: product.weightValue != null ? Number(product.weightValue) : null,
        unit: product.weightUnit,
      })
      if (!dims || grams == null) continue
      const cbmPerUnit = cbmFromDims(dims.l, dims.w, dims.h)
      const kgPerUnit = grams / 1000
      const arr = supplierItemMap.get(s.preferredSupplierId) ?? []
      arr.push({
        productId: s.productId,
        sku: s.sku,
        unitsQty: s.reorderQuantity,
        cbmPerUnit,
        kgPerUnit,
        unitCostCents: s.unitCostCents ?? 0,
        urgency: s.urgency as PackItem['urgency'],
        casePack: s.casePack ?? null,
        dailyDemand: s.velocity,
      })
      supplierItemMap.set(s.preferredSupplierId, arr)
    }
    for (const [supplierId, items] of supplierItemMap) {
      const profile = shippingProfiles.get(supplierId)
      if (!profile) continue
      const fill = optimizeContainerFill({ items, profile })
      containerFillBySupplier.set(supplierId, fill)
      // Convert profile freight cost to EUR cents matching R.15.
      // For now we assume profile.currencyCode == EUR; non-EUR
      // freight currencies can reuse fxRates from earlier.
      const profileCcy = (profile.currencyCode ?? 'EUR').toUpperCase()
      const profileFx = profileCcy !== 'EUR' ? fxRates.get(profileCcy) ?? null : null
      for (const it of items) {
        const native = fill.perLineFreightCents.get(it.productId) ?? 0
        const eurCents = profileFx ? Math.round(native / profileFx) : native
        const perUnit = it.unitsQty > 0 ? Math.round(eurCents / it.unitsQty) : 0
        const sug = suggestions.find((x) => x.productId === it.productId)
        if (sug) {
          ;(sug as any).freightCostPerUnitCents = perUnit
          ;(sug as any).landedCostPerUnitCents = landedCostOf(sug, perUnit)
        }
      }
    }
  }

  // R.8 — Amazon FBA Restock cross-check. Bulk-load latest rows
  // for the cohort across every eligible marketplace, then walk
  // suggestions and attach { amazonRecommendedQty, amazonDeltaPct,
  // amazonReportAsOf } so the persistence layer + UI can render
  // divergence. Lookup keyed by (sku, marketplaceId) where
  // marketplaceId is derived from the suggestion's
  // fulfillmentChannel + marketplace context. For v1 we only
  // cross-check FBA-fulfilled items (fulfillmentChannel === 'FBA')
  // since the Restock report is FBA-only.
  const fbaSuggestions = suggestions.filter((s) => s.fulfillmentChannel === 'FBA')
  const fbaSkus = fbaSuggestions.map((s) => s.sku)
  const fbaMarketplaceIds = eligibleMarketplaceCodes().map((c) => amazonMarketplaceId(c))
  const fbaRows =
    fbaSkus.length > 0
      ? await loadLatestRowsForCohort({
          skus: fbaSkus,
          marketplaceIds: fbaMarketplaceIds,
          staleDays: FBA_RESTOCK_STALE_DAYS,
        }).catch((err) => {
          logger.warn('[replenishment] fba-restock cross-check failed', { err })
          return new Map() as Awaited<ReturnType<typeof loadLatestRowsForCohort>>
        })
      : (new Map() as Awaited<ReturnType<typeof loadLatestRowsForCohort>>)
  // Resolve the marketplace for each FBA suggestion. The list
  // route already constrained on marketplaceFilter (when set);
  // when omitted, prefer IT (Xavia primary) and fall back to any
  // fresh row for that SKU across the eligible marketplaces.
  const preferredMarketplaceId = marketplaceFilter
    ? amazonMarketplaceId(marketplaceFilter)
    : amazonMarketplaceId('IT')
  for (const s of fbaSuggestions) {
    let row = fbaRows.get(`${s.sku}:${preferredMarketplaceId}`)
    if (!row) {
      for (const mp of fbaMarketplaceIds) {
        const candidate = fbaRows.get(`${s.sku}:${mp}`)
        if (candidate) { row = candidate; break }
      }
    }
    const cmp = compareFbaRestock({
      ourQty: s.reorderQuantity,
      amazonQty: row?.recommendedReplenishmentQty ?? null,
      asOf: row?.asOf ?? null,
    })
    ;(s as any).amazonRecommendedQty = row?.recommendedReplenishmentQty ?? null
    ;(s as any).amazonDeltaPct = cmp.deltaPct
    ;(s as any).amazonReportAsOf = row?.asOf ?? null
    ;(s as any).amazonStatus = cmp.status
  }

  // R.3 — persist recommendations (diff-aware: only writes rows
  // for products whose urgency / qty / stock / needsReorder
  // actually changed vs the current ACTIVE row). Failure to
  // persist must not block the page render — service logs +
  // returns prev id when individual writes fail.
  const recommendationInputs: RecommendationInput[] = scope ? [] : suggestions.map((s) => ({
    productId: s.productId,
    sku: s.sku,
    velocity: s.velocity,
    velocitySource: s.forecastSource as VelocitySource,
    leadTimeDays: s.leadTimeDays,
    leadTimeSource: s.leadTimeSource,
    // N4: safetyStockDays left the maths; the stored column keeps the safety
    // stock expressed in days of demand.
    safetyDays: s.velocity > 0 ? Math.round((s.safetyStockUnits ?? 0) / s.velocity) : 0,
    totalAvailable: s.totalAvailable,
    inboundWithinLeadTime: s.inboundWithinLeadTime,
    effectiveStock: s.effectiveStock,
    reorderPoint: s.reorderPoint,
    reorderQuantity: s.reorderQuantity,
    daysOfStockLeft: s.daysOfStockLeft,
    urgency: s.urgency as Urgency,
    needsReorder: s.needsReorder,
    preferredSupplierId: s.preferredSupplierId,
    isManufactured: s.isManufactured,
    // R.4 — math snapshot
    safetyStockUnits: s.safetyStockUnits,
    eoqUnits: s.eoqUnits,
    constraintsApplied: s.constraintsApplied,
    unitCostCents: s.unitCostCents,
    // R.14 — urgency provenance
    urgencySource: s.urgencySource,
    worstChannelKey: s.worstChannelKey,
    worstChannelDaysOfCover: s.worstChannelDaysOfCover,
    // R.11 — σ_LT
    leadTimeStdDevDays: s.leadTimeStdDevDays,
    // R.13 — event prep
    prepEventId: s.prepEventId,
    prepExtraUnits: s.prepExtraUnits,
    // R.15 — FX
    unitCostCurrency: s.unitCostCurrency,
    fxRateUsed: s.fxRateUsed,
    // R.17 — substitution audit
    rawVelocity: s.rawVelocity,
    substitutionAdjustedDelta: s.substitutionAdjustedDelta,
    // R.19 — landed-cost audit
    freightCostPerUnitCents: (s as any).freightCostPerUnitCents ?? null,
    landedCostPerUnitCents: (s as any).landedCostPerUnitCents ?? null,
    // R.8 — Amazon FBA Restock cross-check audit
    amazonRecommendedQty: (s as any).amazonRecommendedQty ?? null,
    amazonDeltaPct: (s as any).amazonDeltaPct ?? null,
    amazonReportAsOf: (s as any).amazonReportAsOf ?? null,
  }))

  const suppliersById = supplierIds.length > 0
    ? new Map(
        (
          await prisma.supplier.findMany({
            where: { id: { in: supplierIds } },
            select: { id: true, name: true },
          })
        ).map((s) => [s.id, s.name]),
      )
    : new Map<string, string>()
  const containerFill = Array.from(containerFillBySupplier.entries()).map(
    ([supplierId, fill]) => ({
      supplierId,
      supplierName: suppliersById.get(supplierId) ?? supplierId,
      mode: fill.mode,
      totalCbm: fill.totalCbm,
      totalKg: fill.totalKg,
      fillPercentByCbm: fill.fillPercentByCbm,
      fillPercentByWeight: fill.fillPercentByWeight,
      freightCostCents: fill.freightCostCents,
      topUpSuggestions: fill.topUpSuggestions,
    }),
  )


  return { suggestions, recommendationInputs, containerFill, pooledHere }
}

/**
 * Replenishment plan R5 (PR A6). The ONE set of inputs that may write a stored
 * recommendation: all channels and markets, the forecast basis, no uplift, a
 * 30-day window. Auto-PO, ads stock risk, the automation rules and Claude's
 * tools all read the stored rows, so a viewer's filter or what-if (a +500 %
 * uplift, "Amazon DE only") must never become one.
 */
export const CANONICAL_SUGGESTION_PARAMS: Readonly<ReplenishmentSuggestionParams> = Object.freeze({
  window: 30,
  recBasis: 'forecast',
  upliftPct: 0,
  channelFilter: null,
  marketplaceFilter: null,
})

/** True when a request's inputs are exactly the canonical ones. */
export function isCanonicalSuggestionParams(p: ReplenishmentSuggestionParams): boolean {
  const c = CANONICAL_SUGGESTION_PARAMS
  return p.window === c.window && p.recBasis === c.recBasis && p.upliftPct === c.upliftPct
    && p.channelFilter == null && p.marketplaceFilter == null
}

/**
 * Recompute every suggestion with the canonical inputs and store the changed
 * ones. Run by the nightly cron (jobs/replenishment-recompute.job.ts) and by
 * the auto-PO sweep before it orders, so the robot never orders from stale or
 * viewer-made numbers.
 */
export async function recomputeStoredRecommendations(): Promise<{ products: number; stored: number }> {
  const { recommendationInputs } = await computeReplenishmentSuggestions({ ...CANONICAL_SUGGESTION_PARAMS })
  const ids = await bulkPersistRecommendationsIfChanged(recommendationInputs)
  return { products: recommendationInputs.length, stored: ids.size }
}
