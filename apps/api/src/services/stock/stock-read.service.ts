/**
 * MCP full control 08 S3 — the stock reads, out of the routes, so the stock page and Claude's stock tools read the
 * same thing. Each function is the body of its route, moved as it was (stock-read-parity.vitest.test.ts holds the
 * routes' answers): the route keeps its status codes and error handling, and returns what the function returns.
 *
 *   listStockRows          GET /api/stock                     leaf stock rows with product and location, paged
 *   listStockLocations     GET /api/stock/locations           every location with its totals
 *   readProductStock       GET /api/stock/product/:productId  one product's stock bundle (null: not found)
 *   listStockTransfers     GET /api/stock/transfers           completed transfers, one row each
 *   listStockReservations  GET /api/stock/reservations        reservations with status, location and product
 *   listCycleCounts        GET /api/fulfillment/cycle-counts  counts with item totals
 *   readCycleCount         GET /api/fulfillment/cycle-counts/:id  one count with its items (null: not found)
 */
import { brandOf, PARENT_WORDS_SELECT, VARIANT_WORDS_SELECT, variantWords, withoutStores } from './variant-words.js'
import { Prisma } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { withMovementNames } from './movement-names.js'
import { listStockMovements } from '../stock-movement.service.js'
import { resolveAtp } from '../atp.service.js'
import { resolveAtpAcrossChannels } from '../atp-channel.service.js'
import { listLayers } from '../cost-layers.service.js'
import { loadPoolSources, summarizePoolSources, type PoolSource } from '../stock-pool/pool-sources.js'
import { lentUsage } from '../stock-pool/lent-usage.js'
import { stockBuckets } from '../stock-summary.js'
import { caseSizesOf, sealedByLevel } from './stock-cases.service.js'
import { movedSinceCounted } from './moved-since-count.js'
import { inTransitForRows, inTransitLinesFor, TRANSFER_HOLD_REASON, TRANSFER_HOLD_REFERENCE } from './stock-transfer.service.js'
import type { CaseCount } from '@nexus/shared/stock-cases'
import { channelLabel } from '@nexus/shared/channel-label'
import { variationBag } from '../pim/shared-variation-values.js'
import { variationLabel } from '../pim/publication-history/studio.js'
import { fulfilmentTag, MCF_NOT_SHIPPING_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { listOf } from './day-counts.js'
import { decodeCursor, encodeCursor } from './stock-movement-query.service.js'
import { KNOWN_CHANNELS, normalizeMarket } from '../sync-control-core.js'

/** A query number: the fallback when absent or not a number (as the stock routes read them). */
function safeNum(v: unknown, fallback?: number): number | undefined {
  if (v == null) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Query of GET /api/stock: locationType, locationCode, status, search, page, pageSize. Which products: by default the ones
 * that are no parent. `every=1` = every one (Valuation › Value now: a piece on a parent is a piece). `parents=1` and
 * `deleted=1` = only the units left on a parent, or on a deleted product, for the Overview's two lists of them (a deleted
 * parent stands in the second one only). With one of the three a row says `product.deleted`.
 */
export async function listStockRows(q: Record<string, any>) {
  const page = Math.max(1, Math.floor(safeNum(q.page, 1) ?? 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(safeNum(q.pageSize, 50) ?? 50)))
  const skip = (page - 1) * pageSize

  // Only show leaf products (isParent: false). Parent/intermediate
  // products that somehow have their own StockLevel rows would appear
  // as children under the wrong synthetic parent, creating a merged
  // 3-level mess. isParent: false guarantees the stock table exactly
  // mirrors the variant-level product structure shown in /products.
  const every = q.every === '1'
  const where: any = every ? {}
    : q.parents === '1' ? { product: { isParent: true, deletedAt: null }, quantity: { not: 0 } }
      : q.deleted === '1' ? { product: { deletedAt: { not: null } }, quantity: { not: 0 } }
        : { product: { isParent: false } }
  const saysDeleted = every || q.parents === '1' || q.deleted === '1'

  // locationType — 'AMAZON_FBA' | 'WAREHOUSE' | ... — filters by
  // location.type. Powers the FBA / Own warehouse tab strip.
  if (q.locationType) {
    where.location = { type: q.locationType }
  }

  if (q.locationCode) {
    const loc = await prisma.stockLocation.findUnique({
      where: { workspace_code: workspaceKey({ code: q.locationCode }) },
      select: { id: true },
    })
    if (!loc) {
      return { items: [], total: 0, page, pageSize, totalPages: 0 }
    }
    where.locationId = loc.id
  }

  if (q.status === 'OUT_OF_STOCK') where.quantity = 0
  else if (q.status === 'CRITICAL') where.quantity = { gt: 0, lte: 5 }
  else if (q.status === 'LOW') where.quantity = { gt: 5, lte: 15 }
  else if (q.status === 'IN_STOCK') where.quantity = { gt: 15 }

  if (q.search?.trim()) {
    const s = q.search.trim()
    // Merge with the existing product filter (isParent: false must
    // survive the search condition — overwriting where.product would
    // drop the isParent guard and let parent rows leak back in).
    where.product = {
      ...where.product,
      OR: [
        { sku: { contains: s, mode: 'insensitive' } },
        { name: { contains: s, mode: 'insensitive' } },
        { amazonAsin: { contains: s, mode: 'insensitive' } },
      ],
    }
  }

  const [total, rows] = await Promise.all([
    prisma.stockLevel.count({ where }),
    prisma.stockLevel.findMany({
      where,
      include: {
        location: { select: { id: true, code: true, name: true, type: true } },
        product: {
          select: {
            id: true, sku: true, name: true, amazonAsin: true,
            lowStockThreshold: true, costPrice: true, basePrice: true,
            abcClass: true,
            isParent: true,
            deletedAt: true,
            parentId: true,
            ...VARIANT_WORDS_SELECT,
            parent: {
              select: {
                id: true, sku: true, name: true,
                ...PARENT_WORDS_SELECT,
                // Expose the direct parent's own parentId so the UI
                // can detect 3-level hierarchies (grandparent exists).
                parentId: true,
                images: { select: { url: true }, take: 1 },
              },
            },
            images: { select: { url: true }, take: 1 },
          },
        },
        variation: {
          select: { id: true, sku: true, variationAttributes: true },
        },
      },
      // `every` is read page by page and added up: with the id at the end no row can stand on two pages, or on none.
      orderBy: [{ quantity: 'asc' }, { lastUpdatedAt: 'desc' }, ...(every ? [{ id: 'asc' as const }] : [])],
      skip,
      take: pageSize,
    }),
  ])

  return {
    items: rows.map(({ product: { deletedAt, ...product }, ...r }) => ({
      id: r.id,
      quantity: r.quantity,
      reserved: r.reserved,
      available: r.available,
      reorderThreshold: r.reorderThreshold,
      // T.32 — surface EOQ alongside threshold so at-reorder rows
      // show "ROP 12 · +50" inline; operator can decide before
      // opening the drawer.
      reorderQuantity: r.reorderQuantity,
      syncStatus: r.syncStatus,
      lastUpdatedAt: r.lastUpdatedAt,
      lastSyncedAt: r.lastSyncedAt,
      location: r.location,
      product: {
        ...withoutStores(product),
        ...(saysDeleted ? { deleted: !!deletedAt } : {}),
        costPrice: product.costPrice == null ? null : Number(product.costPrice),
        basePrice: product.basePrice == null ? null : Number(product.basePrice),
        thumbnailUrl: product.images?.[0]?.url ?? null,
        parentId: product.parentId ?? null,
        // ISR v2 K (SK-4a) — the brand (own, else the parent's) and the variant words ("Black · L").
        brand: brandOf(product, product.parent),
        variantWords: variantWords(product, product.parent),
        parentProduct: product.parent ? {
          id: product.parent.id,
          sku: product.parent.sku,
          name: product.parent.name,
          thumbnailUrl: product.parent.images?.[0]?.url ?? null,
          // grandparentId lets the UI know this parent is itself a child
          // in a 3-level hierarchy (grandparent → FBA/FBM parent → variant).
          grandparentId: product.parent.parentId ?? null,
        } : null,
      },
      variation: r.variation,
    })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  }
}

/** One place a location feeds: a channel (null = any channel) and a market (null = all its markets). */
export type SyncRouteFeed = { channel: string | null; marketplace: string | null }

/**
 * A location's syncRoutes tokens, read as `locationServes` (sync-control-core) reads them: 'EBAY' = the whole channel,
 * 'IT' = market IT on any channel, 'EBAY:IT' = one channel's market ('EBAY:' / 'EBAY:*' = the whole channel). A
 * malformed token matches nothing and is left out; duplicates once.
 */
export function syncRouteFeeds(tokens: readonly string[] | null | undefined): SyncRouteFeed[] {
  const channels = new Set<string>(KNOWN_CHANNELS)
  const feeds = new Map<string, SyncRouteFeed>()
  for (const raw of tokens ?? []) {
    const parts = raw.trim().toUpperCase().split(':')
    if (!parts[0] || parts.length > 2) continue
    const feed: SyncRouteFeed = parts.length === 1
      ? channels.has(parts[0]) ? { channel: parts[0], marketplace: null } : { channel: null, marketplace: parts[0] }
      : { channel: parts[0], marketplace: parts[1] === '' || parts[1] === '*' ? null : normalizeMarket(parts[0], parts[1]) }
    feeds.set(`${feed.channel}:${feed.marketplace}`, feed)
  }
  return [...feeds.values()]
}

export async function listStockLocations() {
  const locations = await prisma.stockLocation.findMany({
    orderBy: [{ type: 'asc' }, { code: 'asc' }],
    include: {
      _count: { select: { stockLevels: true } },
    },
  })

  // One aggregate per location — cheap (1 query per location).
  const summaries = await Promise.all(
    locations.map(async (loc) => {
      const agg = await prisma.stockLevel.aggregate({
        where: { locationId: loc.id },
        _sum: { quantity: true, reserved: true, available: true },
      })
      return {
        id: loc.id,
        code: loc.code,
        name: loc.name,
        type: loc.type,
        isActive: loc.isActive,
        servesMarketplaces: loc.servesMarketplaces,
        // "Feeds listings": the channels and markets this location's stock is pushed to (StockLocation.syncRoutes,
        // set by Claude's set-stock-policy `feeds` / the sync-control routes). No tokens at all = feeds every channel and
        // market (`feedsEveryMarket`); a switched-off location feeds nothing whatever its routes say.
        syncRoutes: syncRouteFeeds(loc.syncRoutes),
        feedsEveryMarket: (loc.syncRoutes ?? []).length === 0,
        warehouseId: loc.warehouseId,
        skuCount: loc._count.stockLevels,
        totalQuantity: agg._sum.quantity ?? 0,
        totalReserved: agg._sum.reserved ?? 0,
        totalAvailable: agg._sum.available ?? 0,
      }
    }),
  )

  return { locations: summaries }
}

/**
 * Step 3 (cases; several sizes, Owner 2026-10-08) — for the stock editor: each product's case sizes (units per case,
 * biggest first) and the sealed cases of each size each level shows. A few small queries whatever the family size: the
 * products' case sizes, then `sealedByLevel` (the one reader rule).
 */
async function readCaseSizes(
  productId: string,
  children: ReadonlyArray<{ id: string; stockLevels: ReadonlyArray<{ id: string; quantity: number }> }>,
  ownLevels: ReadonlyArray<{ id: string; quantity: number }>,
): Promise<{ caseSizes: Map<string, number[]>; sealed: Map<string, CaseCount[]> }> {
  const levels = [
    ...ownLevels.map((l) => ({ id: l.id, productId, quantity: l.quantity })),
    ...children.flatMap((c) => c.stockLevels.map((l) => ({ id: l.id, productId: c.id, quantity: l.quantity }))),
  ]
  const [sizes, sealed] = await Promise.all([
    caseSizesOf(prisma, [productId, ...children.map((c) => c.id)]),
    sealedByLevel(prisma, levels),
  ])
  return { caseSizes: new Map([...sizes].map(([id, list]) => [id, list.map((s) => s.unitsPerCase)])), sealed }
}

export async function readProductStock(productId: string, opts: { family: boolean }) {
  // family=true → fetch children's stock for parent rows so the drawer
  // shows a Variants breakdown instead of the (empty) parent's own stock.
  const wantFamily = opts.family

  const found = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      ...VARIANT_WORDS_SELECT,
      parent: { select: PARENT_WORDS_SELECT },
      id: true,
      sku: true,
      name: true,
      amazonAsin: true,
      totalStock: true,
      lowStockThreshold: true,
      basePrice: true,
      costPrice: true,
      isParent: true,
      // S.20 — costing method + rolling WAC for the drawer header
      costingMethod: true,
      weightedAvgCostCents: true,
      // 'A' | 'B' | 'C' | 'D' | null — the weekly ABC classification (abc-classification.service.ts)
      abcClass: true,
      images: { select: { url: true }, take: 1 },
    },
  })
  if (!found) return null
  // The variant words ("Black · L") in place of the raw stores they are made from.
  const { parent, brand: _brand, ...rest } = withoutStores(found)
  const product = { ...rest, variantWords: variantWords(found, parent) }

  // S.20 — layer history (top 30 by recency) attached to the
  // bundle so the drawer renders without a second roundtrip.
  const costLayers = await listLayers(productId, 30)

  const [stockLevels, channelListings, movements, atpMap] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { productId },
      include: {
        location: { select: { id: true, code: true, name: true, type: true, isActive: true } },
        reservations: {
          where: { releasedAt: null, consumedAt: null },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { quantity: 'desc' },
    }),
    prisma.channelListing.findMany({
      where: { productId },
      select: {
        id: true, channel: true, marketplace: true, listingStatus: true,
        syncStatus: true, lastSyncedAt: true, lastSyncStatus: true, lastSyncError: true,
        quantity: true, stockBuffer: true, externalListingId: true,
      },
      orderBy: [{ channel: 'asc' }, { marketplace: 'asc' }],
    }),
    listStockMovements({ productId, limit: 50 }),
    resolveAtp({ products: [{ id: product.id, sku: product.sku }] }),
  ])

  // Sales velocity: aggregate DailySalesAggregate for the last 90 days.
  const ninetyDaysAgo = new Date()
  ninetyDaysAgo.setUTCDate(ninetyDaysAgo.getUTCDate() - 90)
  ninetyDaysAgo.setUTCHours(0, 0, 0, 0)
  const sales = await prisma.dailySalesAggregate.findMany({
    where: { sku: product.sku, day: { gte: ninetyDaysAgo } },
    select: { day: true, unitsSold: true, grossRevenue: true, ordersCount: true, channel: true },
    orderBy: { day: 'asc' },
  })

  // Roll up by day across channels
  const dailyMap = new Map<string, { units: number; revenueCents: number; orders: number }>()
  for (const s of sales) {
    const key = s.day.toISOString().slice(0, 10)
    const cur = dailyMap.get(key) ?? { units: 0, revenueCents: 0, orders: 0 }
    cur.units += s.unitsSold
    cur.revenueCents += Math.round(Number(s.grossRevenue) * 100)
    cur.orders += s.ordersCount
    dailyMap.set(key, cur)
  }
  const dailyHistory = Array.from(dailyMap.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, v]) => ({
      day,
      units: v.units,
      revenue: v.revenueCents / 100,
      orders: v.orders,
    }))

  const last30Cutoff = new Date()
  last30Cutoff.setUTCDate(last30Cutoff.getUTCDate() - 30)
  const last30 = sales.filter((s) => s.day >= last30Cutoff)
  const last30Units = last30.reduce((acc, s) => acc + s.unitsSold, 0)
  const last30Revenue = last30.reduce((acc, s) => acc + Number(s.grossRevenue), 0)
  const avgDailyUnits = last30Units / 30
  // Plan §2: the drawer's available (and days of stock) are own WAREHOUSE shelves, like its on hand
  // (`product.totalStock`); FBA and the channel mirrors stay in their own location rows.
  const ownOf = (levels: ReadonlyArray<{ quantity: number; reserved: number; available: number; location: { type: string } }>) =>
    stockBuckets(levels.map((sl) => ({ locationType: sl.location.type, quantity: sl.quantity, reserved: sl.reserved, available: sl.available }))).own
  const totalAvailable = ownOf(stockLevels).available

  const atp = atpMap.get(product.id)

  // Family view: fetch all leaf-variant children with their stock levels.
  // Returned when ?family=true and the product is a master parent.
  let family: null | {
    totalStock: number; totalReserved: number; totalAvailable: number
    locations: Array<{ id: string; code: string; name: string; type: string }>
    children: Array<{
      id: string; sku: string; name: string
      thumbnailUrl: string | null; abcClass: string | null
      lowStockThreshold: number
      totalStock: number; totalReserved: number; totalAvailable: number
      /** W2-7 — units of this variation on open Stock transfers; never in the numbers above. */
      inTransit: number
      /** Shared stock step 5 — the pool this variation sells from, or null (own stock). */
      poolSource: PoolSource | null
      /** Step 3 — the case sizes (units per case, biggest first; [] = no case size). */
      caseSizes: number[]
      stockLevels: Array<{
        locationId: string; locationCode: string; locationType: string
        quantity: number; reserved: number; available: number
        /** Step 3 — sealed cases of each size here, clamped by the units, biggest first ([] without a case size). */
        cases: CaseCount[]
        lastUpdatedAt: string
        syncStatus: string
      }>
    }>
  } = null

  const familyRead = wantFamily && product.isParent ? await Promise.all([
    prisma.product.findMany({
      where: { parentId: productId, isParent: false },
      select: {
        id: true, sku: true, name: true, abcClass: true, lowStockThreshold: true,
        images: { select: { url: true }, take: 1 },
        stockLevels: {
          select: {
            id: true, quantity: true, reserved: true, available: true,
            lastUpdatedAt: true, syncStatus: true,
            location: { select: { id: true, code: true, name: true, type: true } },
          },
          orderBy: { quantity: 'desc' },
        },
      },
      orderBy: { sku: 'asc' },
    }),
    prisma.stockLocation.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, type: true },
      orderBy: [{ type: 'asc' }, { code: 'asc' }],
    }),
  ]) : null

  // Step 3 (cases) — the case sizes of this product and its variations, and the sealed cases each level shows
  // (stored, clamped by the units: a screen never shows more sealed cases than units).
  const caseSizes = await readCaseSizes(product.id, familyRead?.[0] ?? [], stockLevels)

  if (familyRead) {
    const [children, activeLocations] = familyRead
    const childPools = await loadPoolSources(prisma, children.map((c) => c.id))
    const childInTransit = await inTransitForRows(prisma, children.map((c) => c.id))
    const familyOwn = ownOf(children.flatMap((c) => c.stockLevels))
    family = {
      totalStock:     familyOwn.onHand,
      totalReserved:  familyOwn.reserved,
      totalAvailable: familyOwn.available,
      locations: activeLocations,
      children: children.map((c) => ({
        id: c.id,
        sku: c.sku,
        name: c.name,
        thumbnailUrl: c.images?.[0]?.url ?? null,
        abcClass: c.abcClass,
        lowStockThreshold: c.lowStockThreshold,
        totalStock:     ownOf(c.stockLevels).onHand,
        totalReserved:  ownOf(c.stockLevels).reserved,
        totalAvailable: ownOf(c.stockLevels).available,
        inTransit: childInTransit.get(c.id) ?? 0,
        poolSource: childPools.get(c.id) ?? null,
        caseSizes: caseSizes.caseSizes.get(c.id) ?? [],
        stockLevels: c.stockLevels.map((sl) => ({
          locationId:   sl.location.id,
          locationCode: sl.location.code,
          locationType: sl.location.type,
          quantity:     sl.quantity,
          reserved:     sl.reserved,
          available:    sl.available,
          cases:        caseSizes.sealed.get(sl.id) ?? [],
          lastUpdatedAt: sl.lastUpdatedAt.toISOString(),
          syncStatus:   sl.syncStatus,
        })),
      })),
    }
  }

  // Shared stock step 5 — the pool this product sells from (a parent: its pooled variations added up),
  // beside its own numbers; never added to them.
  const poolSource = product.isParent
    ? summarizePoolSources((family?.children ?? []).map((c) => c.id),
        new Map((family?.children ?? []).flatMap((c) => c.poolSource ? [[c.id, c.poolSource] as const] : [])))
    : ((await loadPoolSources(prisma, [product.id])).get(product.id) ?? null)
  // Shared stock step 5 — "who sold what": for a LENDER, what each borrowing business holds and sold
  // from this product (a parent: with its variations). Each movement made for another business names it.
  const lent = await lentUsage(prisma, [product.id, ...(family?.children ?? []).map((c) => c.id)])
  // W2-7 — what open Stock transfers carry of this product (a parent: with its variations), per transfer and
  // destination. Its own number (plan §2): never added to on hand, available or days of stock.
  const inTransit = await inTransitLinesFor(prisma, [product.id])
  const sources = await holdSources(stockLevels.flatMap((sl) => sl.reservations.map((r) => ({ id: r.id, reason: r.reason, productId: sl.productId }))))
  // Days of stock: a product that sells from a pool is covered by the pool's free units, not by its own
  // shelf (empty by design in a borrowing business) — step 7: the drawer said "0 days of stock" in red.
  const coverUnits = !product.isParent && poolSource ? poolSource.available : totalAvailable
  const daysOfStock =
    avgDailyUnits > 0
      ? Math.floor(coverUnits / avgDailyUnits)
      : null

  return {
    poolSource,
    lentUsage: lent.usage,
    inTransit,
    product: {
      ...product,
      basePrice: product.basePrice == null ? null : Number(product.basePrice),
      costPrice: product.costPrice == null ? null : Number(product.costPrice),
      thumbnailUrl: product.images?.[0]?.url ?? null,
      /** Step 3 — the case sizes (units per case, biggest first; [] = no case size). */
      caseSizes: caseSizes.caseSizes.get(product.id) ?? [],
    },
    stockLevels: stockLevels.map((sl) => ({
      id: sl.id,
      location: sl.location,
      quantity: sl.quantity,
      reserved: sl.reserved,
      available: sl.available,
      /** Step 3 — sealed cases of each size here, clamped by the units, biggest first ([] without a case size). */
      cases: caseSizes.sealed.get(sl.id) ?? [],
      reorderThreshold: sl.reorderThreshold,
      lastUpdatedAt: sl.lastUpdatedAt,
      lastSyncedAt: sl.lastSyncedAt,
      syncStatus: sl.syncStatus,
      activeReservations: sl.reservations.length,
    })),
    channelListings,
    movements: (await withMovementNames(movements)).map((movement) => ({
      ...movement,
      usedBy: movement.consumerWorkspaceId
        ? { businessName: lent.names.get(movement.consumerWorkspaceId) ?? 'another business', orderRef: movement.consumerOrderRef }
        : null,
    })),
    salesVelocity: {
      last30Units,
      last30Revenue,
      avgDailyUnits: Math.round(avgDailyUnits * 100) / 100,
      daysOfStock,
      totalAvailable,
      dailyHistory,
    },
    atp: atp ?? null,
    // S.26 / W1-7 — per listing, the quantity the push sends (listingQuantityVerdict). Empty when the product has
    // no ChannelListings.
    atpPerChannel: atp ? await resolveAtpAcrossChannels({
      productId: product.id,
      // A parent's poolSource is its variations added up; its own listings are not sent stock from it.
      pool: product.isParent ? null : poolSource,
    }) : [],
    // S.20 — costing surface
    costing: {
      method: product.costingMethod,
      weightedAvgCostCents: product.weightedAvgCostCents,
      layers: costLayers,
    },
    reservations: stockLevels.flatMap((sl) =>
      sl.reservations.map((r) => ({
        ...r,
        quantity: r.quantity,
        location: { id: sl.location.id, code: sl.location.code },
        // Shared stock — a hold made for another business's order names it; it cannot be released here.
        usedBy: r.consumerWorkspaceId
          ? { businessName: lent.names.get(r.consumerWorkspaceId) ?? 'another business', orderRef: r.consumerOrderRef }
          : null,
        /** The transfer or FBA plan this hold is for; null for every other hold. */
        source: sources.get(r.id) ?? null,
      })),
    ),
    // L.10 — active lots for this product, FEFO-ordered. Includes
    // any OPEN recall so the drawer can flag recalled batches
    // even though they're suppressed from FEFO consume. Capped at
    // 50 — products with more lots than that need the dedicated
    // /api/stock/lots endpoint with filters.
    lots: await prisma.lot.findMany({
      where: { productId, unitsRemaining: { gt: 0 } },
      orderBy: [{ expiresAt: 'asc' }, { receivedAt: 'asc' }],
      take: 50,
      select: {
        id: true, lotNumber: true, receivedAt: true, expiresAt: true,
        unitsReceived: true, unitsRemaining: true, supplierLotRef: true,
        recalls: {
          where: { status: 'OPEN' },
          select: { id: true, reason: true, openedAt: true },
          take: 1,
        },
      },
    }),
    // SR.4 — serial-tracked units for this product. Surfaced in
    // the drawer when present; empty for products without serials.
    // Capped at 50 + summary counts so the drawer doesn't
    // serialize 1000s of rows for high-volume products.
    serials: await prisma.serialNumber.findMany({
      where: { productId },
      orderBy: [{ status: 'asc' }, { receivedAt: 'desc' }],
      take: 50,
      select: {
        id: true, serialNumber: true, status: true, receivedAt: true,
        currentOrderId: true, manufacturerRef: true,
        lot: { select: { id: true, lotNumber: true } },
      },
    }),
    serialCounts: await prisma.serialNumber.groupBy({
      by: ['status'],
      where: { productId },
      _count: { _all: true },
    }).then((rows: Array<{ status: string; _count: { _all: number } }>) => Object.fromEntries(rows.map((r) => [r.status, r._count._all]))),
    // F.3 — family view for parent rows. null for leaf/standalone products.
    family,
  }
}

/** Query of GET /api/stock/transfers: limit. */
export async function listStockTransfers(q: Record<string, any>) {
  const limit = Math.min(200, Math.max(1, Math.floor(safeNum(q.limit, 100) ?? 100)))

  // Pull TRANSFER_IN rows (the canonical "destination" event); each
  // referenceId points at its paired OUT. Joining lets us return
  // both sides in one row to the client. Ordering by createdAt DESC
  // surfaces the most recent transfers first.
  const inRows = await prisma.stockMovement.findMany({
    where: { reason: 'TRANSFER_IN' as any },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      productId: true,
      change: true,
      createdAt: true,
      actor: true,
      notes: true,
      referenceId: true,
      fromLocationId: true,
      toLocationId: true,
      fromLocation: { select: { id: true, code: true, name: true, type: true } },
      toLocation:   { select: { id: true, code: true, name: true, type: true } },
    },
  })

  // Resolve sibling OUT rows + product info in two batched queries.
  const outIds = inRows.map((r) => r.referenceId).filter((v): v is string => !!v)
  const productIds = Array.from(new Set(inRows.map((r) => r.productId)))
  const [outRows, products] = await Promise.all([
    outIds.length === 0
      ? Promise.resolve([])
      : prisma.stockMovement.findMany({
          // Before W2-5 the IN row pointed at its OUT row; since, both point at their StockTransfer.
          where: { OR: [{ id: { in: outIds } }, { reason: 'TRANSFER_OUT' as any, referenceType: 'StockTransfer', referenceId: { in: outIds } }] },
          select: { id: true, createdAt: true, actor: true, change: true, productId: true, referenceId: true },
        }),
    prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, sku: true, name: true, amazonAsin: true,
        images: { select: { url: true }, take: 1 } },
    }),
  ])
  const outById = new Map(outRows.map((r) => [r.id, r]))
  const outByTransfer = new Map(outRows.filter((r) => r.referenceId).map((r) => [`${r.referenceId}\u0000${r.productId}`, r]))
  const productById = new Map(products.map((p) => [p.id, p]))

  const transfers = inRows.map((r) => {
    const sibling = r.referenceId ? outById.get(r.referenceId) ?? outByTransfer.get(`${r.referenceId}\u0000${r.productId}`) : null
    const p = productById.get(r.productId)
    return {
      id: r.id,
      siblingOutId: sibling?.id ?? null,
      quantity: r.change,
      createdAt: r.createdAt,
      startedAt: sibling?.createdAt ?? r.createdAt,
      actor: r.actor ?? sibling?.actor ?? null,
      notes: r.notes,
      from: r.fromLocation,
      to: r.toLocation ?? null,
      product: p ? {
        id: p.id, sku: p.sku, name: p.name, amazonAsin: p.amazonAsin,
        thumbnailUrl: p.images?.[0]?.url ?? null,
      } : null,
      // Status today is always COMPLETED — transferStock fires both
      // halves synchronously. A future TransferShipment table would
      // add IN_TRANSIT state; the API shape is forward-compatible.
      status: 'COMPLETED' as const,
    }
  })

  return { transfers, count: transfers.length }
}

/** What makes a hold of each kind on Stock › Reserved (its `reservedModel.ts` names them); with an order's id it is an order's, whatever the reason. */
const HOLD_KINDS = new Map<string, readonly string[]>([
  ['order', ['PENDING_ORDER', 'OPEN_ORDER']], ['manual', ['MANUAL_HOLD']], ['promotion', ['PROMOTION']], ['damaged', ['DAMAGED']], ['quarantine', ['QUARANTINE']],
  ['fbaSend', ['FBA_SEND']], ['transfer', [TRANSFER_HOLD_REASON]], ['cart', ['CART_HOLD']], ['qc', ['QC_HOLD']],
])
const MADE_BY_HAND = ['MANUAL_HOLD', 'PROMOTION', 'DAMAGED', 'QUARANTINE']
/** Where a hold comes from, when it is not an order's (then the source is the order's channel). */
const HOLD_SOURCES = new Map<string, readonly string[]>([
  ['HAND', MADE_BY_HAND], ['TRANSFER', [TRANSFER_HOLD_REASON]], ['OUTBOUND', ['FBA_SEND']], ['INBOUND', ['QC_HOLD']],
])
const holdStatus = (status: string): Prisma.StockReservationWhereInput =>
  status === 'active' ? { releasedAt: null, consumedAt: null } : status === 'consumed' ? { consumedAt: { not: null } } : status === 'released' ? { releasedAt: { not: null } } : {}

/**
 * The filters of the Reserved page: kind, location (codes), source, each one or several, comma separated, and q (a SKU, a product's name
 * or an order's number holds it). A hold knows neither its order's channel nor its number, so the ids come from one SQL read (`total`
 * counts what is left after the cursor); null = no filter is on. An unknown kind or source matches nothing rather than everything.
 */
async function filteredHolds(q: Record<string, any>, status: string, take: number, after: { at: Date; id: string } | null): Promise<{ ids: string[]; total: number } | null> {
  const [kinds, places, sources, find] = [listOf(q.kind), listOf(q.location), listOf(q.source), typeof q.q === 'string' ? q.q.trim().toLowerCase() : '']
  if (!kinds.length && !places.length && !sources.length && !find) return null
  const reasons = (list: readonly string[] | undefined) => (list ? Prisma.sql`(r."orderId" IS NULL AND r.reason IN (${Prisma.join([...list])}))` : Prisma.sql`FALSE`)
  const any = (parts: Prisma.Sql[]) => Prisma.sql`(${Prisma.join(parts, ' OR ')})`
  const has = (column: Prisma.Sql) => Prisma.sql`strpos(lower(${column}), ${find}) > 0`
  const channels = sources.filter((s) => !HOLD_SOURCES.has(s))
  const rows = await prisma.$queryRaw<Array<{ id: string; total: number }>>`
    SELECT r.id, count(*) OVER ()::int AS total FROM "StockReservation" r
      JOIN "StockLevel" l ON l.id = r."stockLevelId"
      JOIN "StockLocation" place ON place.id = l."locationId"
      LEFT JOIN "Product" p ON p.id = l."productId"
      LEFT JOIN "Order" o ON o.id = r."orderId"
    WHERE ${status === 'active' ? Prisma.sql`r."releasedAt" IS NULL AND r."consumedAt" IS NULL` : status === 'consumed' ? Prisma.sql`r."consumedAt" IS NOT NULL` : status === 'released' ? Prisma.sql`r."releasedAt" IS NOT NULL` : Prisma.sql`TRUE`}
      AND ${kinds.length ? any(kinds.map((k) => k === 'order' ? Prisma.sql`(r."orderId" IS NOT NULL OR ${reasons(HOLD_KINDS.get(k))})`
        : k === 'other' ? Prisma.sql`(r."orderId" IS NULL AND r.reason NOT IN (${Prisma.join([...HOLD_KINDS.values()].flat())}))` : reasons(HOLD_KINDS.get(k)))) : Prisma.sql`TRUE`}
      AND ${places.length ? Prisma.sql`place.code IN (${Prisma.join(places)})` : Prisma.sql`TRUE`}
      AND ${sources.length ? any([...(channels.length ? [Prisma.sql`o.channel::text IN (${Prisma.join(channels)})`] : []), ...sources.filter((s) => HOLD_SOURCES.has(s)).map((s) => reasons(HOLD_SOURCES.get(s)))]) : Prisma.sql`TRUE`}
      AND ${find ? any([has(Prisma.sql`p.sku`), has(Prisma.sql`p.name`), has(Prisma.sql`o."channelOrderId"`), has(Prisma.sql`o."shopifyMetadata"->>'name'`)]) : Prisma.sql`TRUE`}
      AND ${after ? Prisma.sql`(r."createdAt", r.id) < (${after.at.toISOString().slice(0, -1)}::timestamp, ${after.id})` : Prisma.sql`TRUE`}
    ORDER BY r."createdAt" DESC, r.id DESC LIMIT ${take}`
  return { ids: rows.map((r) => r.id), total: rows[0]?.total ?? 0 }
}

/**
 * Query of GET /api/stock/reservations: status (active | consumed | released | all), the filters of `filteredHolds`, limit
 * (default 100, max 200), cursor (the `nextCursor` of the previous page). Newest hold first (createdAt, then id). `nextCursor` is
 * null on the last page; the first page (no cursor) also carries `total`, every hold that matches. `count` is the page
 * length. A bad cursor throws StockQueryError.
 */
export async function listStockReservations(q: Record<string, any>) {
  const status = (q.status as string | undefined) ?? 'all'
  const limit = Math.min(200, Math.max(1, Math.floor(safeNum(q.limit, 100) ?? 100)))
  const cursor = typeof q.cursor === 'string' && q.cursor.trim() ? q.cursor.trim() : undefined
  const after = cursor ? decodeCursor(cursor) : null
  const filtered = await filteredHolds(q, status, limit + 1, after)
  const pageWhere: Prisma.StockReservationWhereInput = filtered
    ? { id: { in: filtered.ids } }
    : after ? { AND: [holdStatus(status), { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] }] } : holdStatus(status)

  const [fetched, total] = await Promise.all([prisma.stockReservation.findMany({
    where: pageWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: {
      stockLevel: {
        select: {
          productId: true,
          quantity: true,
          reserved: true,
          available: true,
          location: { select: { id: true, code: true, name: true, type: true } },
        },
      },
    },
  }), cursor ? Promise.resolve(undefined) : filtered ? Promise.resolve(filtered.total) : prisma.stockReservation.count({ where: holdStatus(status) })])
  const more = fetched.length > limit
  const rows = fetched.slice(0, limit)
  const last = rows[rows.length - 1]
  const nextCursor = more && last ? encodeCursor(last.createdAt, last.id) : null

  // Product, order and MCF joins are separate batched reads: StockReservation has no relation to Product (it goes via
  // StockLevel) nor to Order (`orderId` is a plain column). The order select names only what the line shows — never a
  // buyer field; a pool hold (orderId null, consumerOrderRef) is never resolved: the borrower's order is not ours.
  const productIds = Array.from(new Set(rows.map((r) => r.stockLevel.productId)))
  const orderIds = Array.from(new Set(rows.map((r) => r.orderId).filter((id): id is string => !!id)))
  const [products, orders, activeMcf, sources, makers] = await Promise.all([
    unlessNone(productIds, () => prisma.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true, sku: true, name: true, amazonAsin: true,
        parentId: true, categoryAttributes: true, variantAttributes: true,
        images: { select: { url: true }, take: 1 },
      },
    })),
    unlessNone(orderIds, () => prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, channel: true, marketplace: true, channelOrderId: true, fulfillmentMethod: true, shopifyMetadata: true },
    })),
    unlessNone(orderIds, () => prisma.mCFShipment.findMany({
      where: { orderId: { in: orderIds }, status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } },
      select: { orderId: true },
    })),
    holdSources(rows.map((r) => ({ id: r.id, reason: r.reason, productId: r.stockLevel.productId }))),
    holdMakers(rows.map((r) => ({ id: r.id, reason: r.reason, productId: r.stockLevel.productId }))),
  ])
  const productById = new Map(products.map((p) => [p.id, p]))
  const withActiveMcf = new Set(activeMcf.map((m) => m.orderId))
  const orderById = new Map(orders.map((o) => [o.id, {
    channel: o.channel,
    channelLabel: channelLabel(o.channel),
    marketplace: o.marketplace,
    number: o.channel === 'SHOPIFY' ? shopifyOrderName(o.shopifyMetadata) ?? o.channelOrderId : o.channelOrderId,
    fulfilment: fulfilmentTag(o, withActiveMcf.has(o.id)),
  }]))

  const now = new Date()
  const reservations = rows.map((r) => {
    const p = productById.get(r.stockLevel.productId)
    const live = r.releasedAt == null && r.consumedAt == null
    const expired = live && r.expiresAt < now
    const ttlMs = live ? r.expiresAt.getTime() - now.getTime() : null
    return {
      id: r.id,
      quantity: r.quantity,
      reason: r.reason,
      orderId: r.orderId,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      releasedAt: r.releasedAt,
      consumedAt: r.consumedAt,
      status: r.consumedAt
        ? 'consumed' as const
        : r.releasedAt
          ? 'released' as const
          : expired
            ? 'expired' as const
            : 'active' as const,
      ttlMs,
      location: r.stockLevel.location,
      stockLevel: {
        quantity: r.stockLevel.quantity,
        reserved: r.stockLevel.reserved,
        available: r.stockLevel.available,
      },
      product: p ? {
        id: p.id, sku: p.sku, name: p.name, amazonAsin: p.amazonAsin,
        thumbnailUrl: p.images?.[0]?.url ?? null,
      } : null,
      variant: p?.parentId ? variationLabel(variationBag(p)) : null,
      order: (r.orderId ? orderById.get(r.orderId) : undefined) ?? null,
      /** The transfer or FBA plan this hold is for; null for every other hold. */
      source: sources.get(r.id) ?? null,
      /** Who made it by hand, and the note they wrote; null for a hold that a flow made, or an old one. */
      madeBy: makers.get(r.id) ?? null,
    }
  })

  return { reservations, count: reservations.length, ...(total === undefined ? {} : { total }), nextCursor, status }
}

/** The person behind each hold made by hand, by hold id: its RESERVATION_CREATED movement keeps who, and the note after "Reserved 2 for PROMOTION · ". */
async function holdMakers(rows: Array<{ id: string; reason: string; productId: string }>): Promise<Map<string, { actor: string | null; name: string | null; note: string | null }>> {
  const byHand = rows.filter((r) => r.reason === 'PENDING_ORDER' || MADE_BY_HAND.includes(r.reason))
  const made = await unlessNone(byHand.map((r) => r.id), () => prisma.stockMovement.findMany({
    where: { productId: { in: [...new Set(byHand.map((r) => r.productId))] }, reason: 'RESERVATION_CREATED', reservationId: { in: byHand.map((r) => r.id) } },
    select: { reservationId: true, actor: true, notes: true },
  }))
  return new Map((await withMovementNames(made)).map((m) => [m.reservationId!, { actor: m.actor, name: m.actorName, note: /^Reserved \d+ for .*? · (.+)$/s.exec(m.notes ?? '')?.[1].trim() || null }]))
}

/** Where a hold comes from: the transfer that holds it at its source, or the FBA plan that sends it (and the plan's shipments). */
export type HoldSource =
  | { kind: 'transfer'; transferId: string; number: string; status: string }
  | { kind: 'fbaSend'; planId: string; shipments: Array<{ id: string; shipmentId: string; status: string }> }

/**
 * The source of each hold, by hold id (holds with none are absent). Batched reads only, no read per row:
 *   TRANSFER → its RESERVATION_CREATED movement's StockTransferLine reference (as openHoldsOf in stock-transfer.service.ts)
 *              → the line's transfer;
 *   FBA_SEND → the FbaInboundPlanLine holding it (reservationId) → the plan's FBAShipment rows (planRowId).
 * productId is in each filter so its index carries the read (neither table has an index on the reservation id).
 */
export async function holdSources(rows: Array<{ id: string; reason: string; productId: string }>): Promise<Map<string, HoldSource>> {
  const transferHolds = rows.filter((r) => r.reason === TRANSFER_HOLD_REASON)
  const fbaHolds = rows.filter((r) => r.reason === 'FBA_SEND')
  const productIdsOf = (list: typeof rows) => Array.from(new Set(list.map((r) => r.productId)))
  const [made, planLines] = await Promise.all([
    unlessNone(transferHolds.map((r) => r.id), () => prisma.stockMovement.findMany({
      where: {
        productId: { in: productIdsOf(transferHolds) }, reason: 'RESERVATION_CREATED', referenceType: TRANSFER_HOLD_REFERENCE,
        reservationId: { in: transferHolds.map((r) => r.id) },
      },
      select: { referenceId: true, reservationId: true },
    })),
    unlessNone(fbaHolds.map((r) => r.id), () => prisma.fbaInboundPlanLine.findMany({
      where: { productId: { in: productIdsOf(fbaHolds) }, reservationId: { in: fbaHolds.map((r) => r.id) } },
      select: { reservationId: true, planRowId: true },
    })),
  ])
  const lineIds = Array.from(new Set(made.map((m) => m.referenceId).filter((id): id is string => !!id)))
  const planIds = Array.from(new Set(planLines.map((l) => l.planRowId)))
  const [lines, shipments] = await Promise.all([
    unlessNone(lineIds, () => prisma.stockTransferLine.findMany({
      where: { id: { in: lineIds } },
      select: { id: true, transfer: { select: { id: true, number: true, status: true } } },
    })),
    unlessNone(planIds, () => prisma.fBAShipment.findMany({
      where: { planRowId: { in: planIds } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, shipmentId: true, status: true, planRowId: true },
    })),
  ])
  const transferByLine = new Map(lines.map((l) => [l.id, l.transfer]))
  const out = new Map<string, HoldSource>()
  for (const m of made) {
    const transfer = m.referenceId ? transferByLine.get(m.referenceId) : undefined
    if (m.reservationId && transfer) out.set(m.reservationId, { kind: 'transfer', transferId: transfer.id, number: transfer.number, status: transfer.status })
  }
  for (const l of planLines) {
    if (!l.reservationId) continue
    out.set(l.reservationId, {
      kind: 'fbaSend',
      planId: l.planRowId,
      shipments: shipments.filter((s) => s.planRowId === l.planRowId).map((s) => ({ id: s.id, shipmentId: s.shipmentId, status: s.status })),
    })
  }
  return out
}

/** A batched read by ids, skipped (no query) when there are none. */
function unlessNone<T>(ids: string[], read: () => Promise<T[]>): Promise<T[]> {
  return ids.length === 0 ? Promise.resolve([]) : read()
}

/** The shop's order name ("#1001") from Shopify's order webhook body; only this string leaves the read. */
function shopifyOrderName(metadata: unknown): string | null {
  const name = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>).name : null
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

/** Query of GET /api/fulfillment/cycle-counts: status (or all), limit. */
export async function listCycleCounts(q: { status?: string; limit?: string }) {
  const limit = Math.min(Math.max(Number(q.limit ?? 50), 1), 200)
  const where: Prisma.CycleCountWhereInput = {}
  if (q.status && q.status !== 'all') where.status = q.status
  const counts = await prisma.cycleCount.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      location: { select: { id: true, code: true, name: true } },
      items: { select: { status: true } },
    },
  })
  const items = counts.map((c) => {
    const counts = { PENDING: 0, COUNTED: 0, RECONCILED: 0, IGNORED: 0 } as Record<string, number>
    for (const i of c.items) counts[i.status] = (counts[i.status] ?? 0) + 1
    return {
      ...c,
      itemTotals: counts,
      totalItems: c.items.length,
      items: undefined, // strip the array; counts are enough for the list
    }
  })
  return items
}

export async function readCycleCount(id: string) {
  const count = await prisma.cycleCount.findUnique({
    where: { id },
    include: {
      location: { select: { id: true, code: true, name: true } },
      items: { orderBy: { sku: 'asc' } },
    },
  })
  if (!count) return null
  // Join product names for the items.
  const productIds = Array.from(new Set(count.items.map((i) => i.productId)))
  const products = productIds.length > 0
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, images: { select: { url: true }, take: 1 } },
      })
    : []
  const nameById = new Map(products.map((p) => [p.id, p.name] as const))
  const thumbById = new Map(products.map((p) => [p.id, p.images?.[0]?.url ?? null] as const))

  // ISR v2 K (SK-4a) — on hand NOW at the count's location per line (its stock level: product + variation; 0 when
  // there is none), and what each applied line booked (its movement, reconciledMovementId). The page read these from
  // 2–3 other reads before.
  const levels = productIds.length > 0
    ? await prisma.stockLevel.findMany({
        where: { locationId: count.locationId, productId: { in: productIds } },
        select: { productId: true, variationId: true, quantity: true },
      })
    : []
  const levelKey = (productId: string, variationId: string | null) => `${productId}:${variationId ?? ''}`
  const onHandByKey = new Map(levels.map((l) => [levelKey(l.productId, l.variationId), l.quantity] as const))
  // What came or left since each counted line was counted: Apply keeps it, so the page shows what Apply books.
  const movedSince = await movedSinceCounted(prisma, count.locationId, count.items.filter((i) => i.status === 'COUNTED'))
  const movementIds = count.items.map((i) => i.reconciledMovementId).filter((id): id is string => !!id)
  const movements = movementIds.length > 0
    ? await prisma.stockMovement.findMany({ where: { id: { in: movementIds } }, select: { id: true, change: true, createdAt: true } })
    : []
  const movementById = new Map(movements.map((m) => [m.id, m] as const))

  // L.14 — fetch active lots for every counted product so the
  // session UI can show lot-level context inline. Variance
  // reconciliation stays at StockLevel grain (a count is
  // product-level, not lot-level), but the operator sees which
  // lots make up the expected qty so a discrepancy can be
  // attributed to a specific batch in the post-count audit.
  const lotsByProductId = new Map<string, Array<{
    id: string
    lotNumber: string
    unitsRemaining: number
    unitsReceived: number
    expiresAt: Date | null
    recalled: boolean
  }>>()
  if (productIds.length > 0) {
    const lots = await prisma.lot.findMany({
      where: { productId: { in: productIds }, unitsRemaining: { gt: 0 } },
      orderBy: [{ expiresAt: 'asc' }, { receivedAt: 'asc' }],
      select: {
        id: true, productId: true, lotNumber: true,
        unitsRemaining: true, unitsReceived: true, expiresAt: true,
        recalls: { where: { status: 'OPEN' }, select: { id: true }, take: 1 },
      },
    })
    for (const lot of lots) {
      const arr = lotsByProductId.get(lot.productId) ?? []
      arr.push({
        id: lot.id,
        lotNumber: lot.lotNumber,
        unitsRemaining: lot.unitsRemaining,
        unitsReceived: lot.unitsReceived,
        expiresAt: lot.expiresAt,
        recalled: lot.recalls.length > 0,
      })
      lotsByProductId.set(lot.productId, arr)
    }
  }

  return {
    ...count,
    // Net units the applied lines booked (their movements); 0 when none booked.
    bookedNet: movements.reduce((t, m) => t + m.change, 0),
    items: count.items.map((it) => {
      const moved = it.reconciledMovementId ? movementById.get(it.reconciledMovementId) ?? null : null
      return {
      ...it,
      productName: nameById.get(it.productId) ?? null,
      thumbnailUrl: thumbById.get(it.productId) ?? null,
      onHandNow: onHandByKey.get(levelKey(it.productId, it.variationId)) ?? 0,
      movedSinceCounted: movedSince.get(it.id) ?? 0,
      /** null: nothing booked (not applied, or applied when the shelf matched on hand). */
      booked: moved ? { change: moved.change, at: moved.createdAt, movementId: moved.id } : null,
      variance:
        it.countedQuantity != null
          ? it.countedQuantity - it.expectedQuantity
          : null,
      // L.14 — empty array for non-lot-tracked products
      // (operator UI hides the section when length === 0).
      lots: lotsByProductId.get(it.productId) ?? [],
      }
    }),
  }
}

// ── Reads for Claude's stock tools (no route had them) ───────────────────────────────────────────────────

/** Who owns a location's number: Nexus, Amazon (the FBA mirror) or Shopify. Only Nexus's own can change in Nexus. */
export function locationOwner(type: string): { managedBy: 'nexus' | 'amazon-fba' | 'shopify'; readOnly: boolean } {
  if (type === 'AMAZON_FBA') return { managedBy: 'amazon-fba', readOnly: true }
  if (type === 'SHOPIFY_LOCATION') return { managedBy: 'shopify', readOnly: true }
  return { managedBy: 'nexus', readOnly: false }
}

/** The quantity bands of the stock page's status filter (GET /api/stock): out 0, critical 1–5, low 6–15, in stock >15. */
export const STOCK_BANDS = {
  out: { quantity: 0 },
  critical: { quantity: { gt: 0, lte: 5 } },
  low: { quantity: { gt: 5, lte: 15 } },
  'in-stock': { quantity: { gt: 15 } },
} as const satisfies Record<string, Prisma.StockLevelWhereInput>
export type StockBand = keyof typeof STOCK_BANDS

export function stockBand(quantity: number): StockBand {
  return quantity <= 0 ? 'out' : quantity <= 5 ? 'critical' : quantity <= 15 ? 'low' : 'in-stock'
}

/** A position in the stock rows' order (SKU, location code, row id). */
export interface StockRowPosition { sku: string; locationCode: string; id: string }

/**
 * Stock rows of products that are not deleted and not parents (as the stock page lists them), in one fixed order
 * (SKU, location code, id). `next` is where the following page starts (strictly after it), or null on the last page.
 * "Below its own threshold" compares two columns, so it is filtered while reading: a page may hold fewer rows and
 * still have a next one.
 */
export async function stockRowPage(args: {
  text?: string
  locationCode?: string
  locationType?: string
  band?: StockBand
  belowThreshold?: boolean
  after?: StockRowPosition | null
  take: number
}) {
  const where: Prisma.StockLevelWhereInput[] = [{ product: { isParent: false, deletedAt: null } }]
  if (args.text) {
    where.push({ product: { OR: [
      { sku: { contains: args.text, mode: 'insensitive' } },
      { name: { contains: args.text, mode: 'insensitive' } },
      { amazonAsin: { contains: args.text, mode: 'insensitive' } },
    ] } })
  }
  if (args.locationCode) where.push({ location: { code: args.locationCode } })
  if (args.locationType) where.push({ location: { type: args.locationType as never } })
  if (args.band) where.push(STOCK_BANDS[args.band])
  const a = args.after
  if (a) {
    where.push({ OR: [
      { product: { sku: { gt: a.sku } } },
      { product: { sku: a.sku }, location: { code: { gt: a.locationCode } } },
      { product: { sku: a.sku }, location: { code: a.locationCode }, id: { gt: a.id } },
    ] })
  }
  const window = args.belowThreshold ? Math.max(args.take * 5, 200) : args.take + 1
  const rows = await prisma.stockLevel.findMany({
    where: { AND: where },
    orderBy: [{ product: { sku: 'asc' } }, { location: { code: 'asc' } }, { id: 'asc' }],
    take: window,
    select: {
      id: true, quantity: true, reserved: true, available: true, variationId: true,
      location: { select: { code: true, name: true, type: true } },
      product: { select: { id: true, sku: true, name: true, lowStockThreshold: true } },
    },
  })
  const position = (r: (typeof rows)[number]): StockRowPosition => ({ sku: r.product.sku, locationCode: r.location.code, id: r.id })
  const kept = args.belowThreshold ? rows.filter((r) => r.quantity <= r.product.lowStockThreshold) : rows
  if (kept.length > args.take) return { items: kept.slice(0, args.take), next: position(kept[args.take - 1]) }
  // Every row read was kept and there were no more; or the scan window ended: go on after the last row scanned.
  const more = args.belowThreshold && rows.length === window
  return { items: kept, next: more ? position(rows[rows.length - 1]) : null }
}

/** A position in the ledger's order (newest first: time, then id). */
export interface MovementPosition { at: string; id: string }

/**
 * The stock ledger, newest first. A deleted product's movements stay in the ledger but are left out here, as the
 * product is (StockMovement has no product relation to filter on, so they are dropped while reading).
 */
export async function stockMovementPage(args: {
  productId?: string
  sku?: string
  locationCode?: string
  reasons?: string[]
  since?: Date
  after?: MovementPosition | null
  take: number
}) {
  const where: Prisma.StockMovementWhereInput[] = []
  const productIds = args.productId
    ? [args.productId]
    : args.sku
      ? (await prisma.product.findMany({ where: { sku: args.sku, deletedAt: null }, select: { id: true } })).map((p) => p.id)
      : null
  if (productIds) where.push({ productId: { in: productIds } })
  if (args.locationCode) {
    where.push({ OR: [{ location: { code: args.locationCode } }, { fromLocation: { code: args.locationCode } }, { toLocation: { code: args.locationCode } }] })
  }
  if (args.reasons?.length) where.push({ reason: { in: args.reasons as never[] } })
  if (args.since) where.push({ createdAt: { gte: args.since } })
  if (args.after) {
    const at = new Date(args.after.at)
    where.push({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: args.after.id } }] })
  }
  const rows = await prisma.stockMovement.findMany({
    where: { AND: where },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: args.take + 1,
    select: {
      id: true, productId: true, change: true, balanceAfter: true, quantityBefore: true, reason: true,
      referenceType: true, referenceId: true, notes: true, actor: true, createdAt: true, orderId: true,
      consumerWorkspaceId: true, consumerOrderRef: true,
      location: { select: { code: true, type: true } },
      fromLocation: { select: { code: true } },
      toLocation: { select: { code: true } },
    },
  })
  const page = rows.slice(0, args.take)
  const last = page.at(-1)
  const next: MovementPosition | null = rows.length > args.take && last ? { at: last.createdAt.toISOString(), id: last.id } : null
  const ids = [...new Set(page.map((r) => r.productId))]
  const products = ids.length ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, deletedAt: true } }) : []
  const byId = new Map(products.map((p) => [p.id, p]))
  const items = page.flatMap((r) => {
    const product = byId.get(r.productId)
    return product && !product.deletedAt ? [{ ...r, product: { sku: product.sku, name: product.name } }] : []
  })
  return { items, next }
}
