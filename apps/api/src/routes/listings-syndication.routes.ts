import { resolveContent } from '../services/pim/content-resolver.js'
import { writeChannelPrices } from '../services/pim/channel-price-write.service.js'
import { sessionActor } from '../lib/auth/request-permission.js'
import { marketCurrency } from '../services/pim/market-currency.js'
import { markdownNoDiscount } from '../services/pricing/ebay-price-promotion.service.js'
import { createOutboundRow } from '../services/outbound-rows.js'
import { contentListing } from '../services/pim/content-read.js'
import { marketLanguages, languageTag } from '../services/pim/market-languages.js'
import { amazonCredsConfigured, getAmazonSellerId } from '../lib/amazon-sp-client.js'
import type { FastifyInstance } from 'fastify'
import { planSendAgain, sendListingsAgain, type SendAgainLine, type SendAgainPart } from '../services/sync-logs/listing-send-again.service.js'
import prisma from '../db.js'
import { bulkActorOf } from '../services/bulk-action-actor.js'
import { sseResponseHeaders } from '../lib/sse.js'
import { allowApiKeyScope } from '../lib/api-key-hook.js'
import { computeHealth, aggregateIssuesByCategory } from '../services/listings/health.service.js'
import { publishListingEvent, subscribeListingEvents } from '../services/listing-events.service.js'
import { listEtag, matches } from '../utils/list-etag.js'
import { productEventService } from '../services/product-event.service.js'
import { getProvider } from '../services/ai/providers/index.js'
import { getAmazonPublishMode, isAmazonPublishEnabled } from '../services/amazon-publish-gate.service.js'
import { getEbayPublishMode, isEbayPublishEnabled } from '../services/ebay-publish-gate.service.js'
import { getShopifyPublishMode, isShopifyPublishEnabled } from '../services/shopify-publish-gate.service.js'
import { refreshAmazonParticipations } from '../services/amazon-participations.service.js'
import {
  KNOWN_BULK_ACTION_TYPES,
  type BulkActionType,
} from '../services/bulk-action.service.js'
import { deriveFulfillmentMethod } from '../services/fulfillment-derivation.service.js'
import { setFollowMasterQuantity, setStockBuffer } from '../services/follow-master.service.js'
import { fireOutboundJobs } from '../services/outbound-enqueue.js'
import { AmbiguousConnectionError, tryResolveConnection } from '../services/connection-resolver.service.js'
import { DraftListingError, ensureDraftListingsInTransaction } from '../services/pim/draft-listing.service.js'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import { isManagedShopifyAttribute } from '../services/shopify/linked-state-guard.js'
import { applyListingBulkPricing, assertPriceEditAllowed, bulkFollowChangesOf, ListingPricingError, parseListingPricingEdit, patchListing, PRICE_ABOVE_ZERO, restoreBulkFollowFlags, type BulkFollowChange, type BulkFollowFlagsBefore, type ListingPricingEdit } from '../services/listings/listing-pricing-edit.service.js'
import { bulkPriceChangesOf, BulkLineError, BROKEN_LINE, failureLine, failureOf, keepFollowed, nameListings, PRICE_PART, setPricePart, undoPricePart, type BulkPriceLine, type ListingName } from '../services/listings/listing-bulk-price.service.js'
import { endStoppedListingJobs } from '../services/listings/stopped-bulk-job.js'
import { keepUndo } from '../services/pricing/prices/price-change.js'
import { PRICES_IN_A_PART } from '../services/pim/price-write-each.js'
import { inDatabaseTransaction } from '../lib/database-context.js'
import { setListingQuantityFollow, writeListingCellThroughMatrix, type ListingMatrixCell } from '../services/listings/listing-matrix-cell.service.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'
import { adjustmentPercentProblem, normalisePricingRule, PRICING_RULE_REFUSAL } from '@nexus/shared/listing-price'
import { connectionLabel, connectionLabelDirectory } from '../services/connection-label.js'
import { ebayMarkdownBenefit } from '../services/ebay-markdown-benefit.js'
import { endMarkdownOnEbay } from '../services/ebay-markdown.service.js'
import { followMarkdown, forgetMarkdown } from '../services/pricing/sales/sale-records.js'
import { NOT_STORE_PHOTO } from '../services/images/store-photos.js'
import { listingUrlFor } from '@nexus/shared/listing-url'

// ─────────────────────────────────────────────────────────────────────
// SYNDICATION — universal /listings workspace endpoints
//
// GET  /api/listings                paginated/filterable/sortable grid feed
// GET  /api/listings/health         rollup for the Health lens
// GET  /api/listings/drafts         products without coverage on a channel
// GET  /api/listings/:id            single listing (the Listing window)
//
// 2026-10-26 — the legacy exit (step 8 of docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md) removed the reads only
// the old Listings page made: /listings/facets, /listings/matrix, /listings/performance, /listings/amazon/overview,
// /listings/ebay/overview and /listings/path-a/overview.
// POST /api/listings/:id/resync     read one listing from its channel now (Amazon: Refresh from Amazon)
// POST /api/listings/bulk-action    publish/unpublish/price/follow-master/resync
// GET  /api/listings/bulk-action/:jobId   poll job status (in-mem)
// ─────────────────────────────────────────────────────────────────────

const ALLOWED_CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY']

// In-memory bulk-job tracker. Multi-instance deploys would need Redis,
// but the existing bulk-publish-to-ebay route is BullMQ-gated and we're
// matching its current scope.
// S.0.5 / H-5 — bulk-job state lives on the BulkActionJob table.
// Earlier audit caught the in-memory Map approach: it lost every job
// on API restart and went non-atomic across replicas. Now we write a
// BulkActionJob row on enqueue and update it as the worker progresses.
// The GET endpoint reads from DB, so polling clients see consistent
// state regardless of which API instance handles the request.
//
// actionType is hardcoded 'LISTING_BULK_ACTION' so this surface stays
// distinguishable from /bulk-operations rows in the same table (which
// use PRICING_UPDATE / STATUS_UPDATE / etc.). Saves writing a separate
// table while keeping query partitioning easy.
//
// W1.2 (2026-05-09) — sourced from the canonical BulkActionType union
// + KNOWN_BULK_ACTION_TYPES allowlist so this route can't drift to a
// type the rest of the codebase doesn't recognise.
const LISTING_BULK_ACTION_TYPE: BulkActionType = 'LISTING_BULK_ACTION'
if (!KNOWN_BULK_ACTION_TYPES.has(LISTING_BULK_ACTION_TYPE)) {
  // Defensive: caught at module load if anyone removes
  // 'LISTING_BULK_ACTION' from the canonical union. Keeps this and the
  // service in lockstep.
  throw new Error(
    `[listings-syndication] LISTING_BULK_ACTION not in KNOWN_BULK_ACTION_TYPES — ` +
      `bulk-action.service.ts and this route have drifted.`,
  )
}

interface ListingBulkActionPayload {
  action: string
  listingIds: string[]
  payload?: any
}

const BULK_ALREADY_UNDONE = 'This bulk action was already undone.'

function csvParam(v: unknown): string[] | undefined {
  if (typeof v !== 'string' || v.length === 0 || v === 'ALL') return undefined
  return v.split(',').map((s) => s.trim()).filter(Boolean)
}

function safeNum(v: unknown): number | undefined {
  if (v == null) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** Listing title projection; outbound platformAttributes never supplies product content. */
export function extractLocaleTitle(product: Record<string, any>, listing: Record<string, any>, languages: readonly string[], requested = languages[0]): string | null {
  const hydrated = contentListing(product, listing, undefined, languages)!
  const resolved = resolveContent({ product: product as any, parent: product.parent, listing: hydrated, field: 'title', address: { requested, coordinate: hydrated.coordinate } })
  return typeof resolved.value === 'string' && resolved.value.length ? resolved.value : null
}

const PUSH_NOW_PART = 100
const LISTING_GONE = 'This listing is not here any more.'

/** What "Push now" would do with these listings, in parts; the ones that are gone by their id. Reads only. */
async function planPushNow(listingIds: readonly string[]) {
  const lines: SendAgainLine[] = []
  for (let i = 0; i < listingIds.length; i += PUSH_NOW_PART) lines.push(...(await planSendAgain(listingIds.slice(i, i + PUSH_NOW_PART), { stockOnly: true })).lines)
  const known = new Set(lines.map((line) => line.channelListingId))
  const stock = lines.filter((line) => line.stock.sends).length
  return { lines, totals: { listings: stock, stock, prices: 0, nothing: lines.length - stock }, missing: [...new Set(listingIds)].filter((id) => !known.has(id)) }
}

export async function listingsSyndicationRoutes(fastify: FastifyInstance) {
  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings — paginated, filterable, sortable
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings', async (request, reply) => {
    try {
      const q = request.query as Record<string, string | undefined>

      const page = Math.max(1, Math.floor(safeNum(q.page) ?? 1))
      const pageSize = Math.min(200, Math.max(1, Math.floor(safeNum(q.pageSize) ?? 50)))
      const skip = (page - 1) * pageSize

      const productIds = csvParam(q.productIds)
      if (productIds && productIds.length > 200) return reply.code(400).send({ error: 'Max 200 product IDs per listing lookup' })
      const channels = csvParam(q.channel)
      const marketplaces = csvParam(q.marketplace)
      const statuses = csvParam(q.listingStatus)
      const syncStatuses = csvParam(q.syncStatus)
      const lastSyncStatuses = csvParam(q.lastSyncStatus)
      const search = (q.search ?? '').trim()

      const priceMin = safeNum(q.priceMin)
      const priceMax = safeNum(q.priceMax)
      const inStock = q.inStock === 'true'
      const lowStock = q.lowStock === 'true'
      const hasError = q.hasError === 'true'
      const isPublishedOnly = q.published === 'true'

      const lastSyncBefore = q.lastSyncBefore ? new Date(q.lastSyncBefore) : undefined
      const lastSyncAfter = q.lastSyncAfter ? new Date(q.lastSyncAfter) : undefined

      const sortBy = (q.sortBy ?? 'updatedAt') as string
      const sortDir = (q.sortDir === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc'

      const where: any = {}
      if (productIds && productIds.length > 0) where.productId = { in: productIds }
      if (channels && channels.length > 0) where.channel = { in: channels }
      if (marketplaces && marketplaces.length > 0) where.marketplace = { in: marketplaces }
      if (statuses && statuses.length > 0) where.listingStatus = { in: statuses }
      if (syncStatuses && syncStatuses.length > 0) where.syncStatus = { in: syncStatuses }
      if (lastSyncStatuses && lastSyncStatuses.length > 0) where.lastSyncStatus = { in: lastSyncStatuses }

      if (priceMin != null || priceMax != null) {
        where.price = {}
        if (priceMin != null) where.price.gte = priceMin
        if (priceMax != null) where.price.lte = priceMax
      }
      if (inStock) where.quantity = { gt: 0 }
      if (lowStock) where.quantity = { gt: 0, lte: 5 }
      if (hasError) where.OR = [{ listingStatus: 'ERROR' }, { lastSyncStatus: 'FAILED' }, { syncStatus: 'FAILED' }]
      if (isPublishedOnly) where.isPublished = true

      if (lastSyncBefore || lastSyncAfter) {
        where.lastSyncedAt = {}
        if (lastSyncBefore) where.lastSyncedAt.lte = lastSyncBefore
        if (lastSyncAfter) where.lastSyncedAt.gte = lastSyncAfter
      }

      if (search) {
        const s = search
        const productOr: any = {
          product: {
            OR: [
              { sku: { contains: s, mode: 'insensitive' } },
              { name: { contains: s, mode: 'insensitive' } },
              { amazonAsin: { contains: s, mode: 'insensitive' } },
            ],
          },
        }
        const externalOr: any = { externalListingId: { contains: s, mode: 'insensitive' } }
        const titleOr: any = { title: { contains: s, mode: 'insensitive' } }
        // Combine search with existing AND filters via top-level OR alongside where
        where.AND = [{ OR: [productOr, externalOr, titleOr] }]
      }

      // Translate sort key to Prisma orderBy
      let orderBy: any
      switch (sortBy) {
        case 'id': orderBy = { id: sortDir }; break
        case 'price': orderBy = { price: sortDir }; break
        case 'quantity': orderBy = { quantity: sortDir }; break
        case 'lastSyncedAt': orderBy = { lastSyncedAt: sortDir }; break
        case 'channel': orderBy = [{ channel: sortDir }, { marketplace: 'asc' }]; break
        case 'marketplace': orderBy = [{ marketplace: sortDir }, { channel: 'asc' }]; break
        case 'sku': orderBy = { product: { sku: sortDir } }; break
        case 'name': orderBy = { product: { name: sortDir } }; break
        case 'updatedAt':
        default: orderBy = { updatedAt: sortDir }
      }

      // Phase 10b — short-circuit with 304 when nothing changed since
      // the client's last fetch. Frontends poll the listings list on
      // visibility-change and bulk-action completion; without ETag
      // every poll re-runs the count + findMany + marketplace meta
      // join even when nothing about the filtered set has shifted.
      const { etag, count: etagCount } = await listEtag(prisma, {
        model: 'channelListing',
        where,
        filterContext: { page, pageSize, sortBy, sortDir },
      })
      reply.header('ETag', etag)
      reply.header('Cache-Control', 'private, max-age=0, must-revalidate')
      if (matches(request, etag)) {
        return reply.code(304).send()
      }

      const [total, listings, marketplacesMeta] = await Promise.all([
        // listEtag already counted; reuse it instead of issuing a
        // duplicate count() against the same where clause.
        Promise.resolve(etagCount),
        prisma.channelListing.findMany({
          where,
          include: { translations: true,
            product: {
              select: {
                id: true, sku: true, name: true, amazonAsin: true,
                basePrice: true, totalStock: true, isParent: true, parentId: true,
                productType: true,
                images: { select: { url: true }, take: 1 },
                // Include parent product data so the frontend can build the
                // correct parent/child hierarchy without a second API call.
                parent: {
                  select: {
                    id: true, sku: true, name: true, productType: true,
                    images: { select: { url: true }, take: 1 },
                  },
                },
              },
            },
          },
          orderBy,
          skip,
          take: pageSize,
        }),
        prisma.marketplace.findMany({
          select: { channel: true, code: true, currency: true, language: true, languages: true, name: true },
        }),
      ])

      const mpKey = (channel: string, code: string) => `${channel}_${code}`
      const meta = new Map<string, { currency: string; language: string; languages: string[]; marketplaceName: string }>(
        marketplacesMeta.map((m) => [
          mpKey(m.channel, m.code),
          { currency: m.currency, language: marketLanguages(m.channel, m.code, [m])[0], languages: marketLanguages(m.channel, m.code, [m]), marketplaceName: m.name },
        ])
      )

      // Derive fulfillment method per product (offers > stock > raw field).
      // Matches /products + /api/stock so all four grids agree.
      const pageProductIds = [...new Set(listings.map((l) => l.productId))]
      const offerMethodsByProduct = new Map<string, Set<'FBA' | 'FBM'>>()
      // fba / non feed the method derivation; fbm = own WAREHOUSE only, the FBM number shown (W1-9, Owner D2).
      const stockByProduct = new Map<string, { fba: number; non: number; fbm: number }>()
      const fallbackByProduct = new Map<string, 'FBA' | 'FBM' | null>()
      const contentByProduct = new Map<string, Record<string, any>>()
      if (pageProductIds.length > 0) {
        const [offerRows, stockRows, productRows] = await Promise.all([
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
          prisma.product.findMany({
            where: { id: { in: pageProductIds } },
            select: { id: true, workspaceId: true, fulfillmentMethod: true, parentId: true, name: true, description: true, bulletPoints: true, keywords: true, translations: true, parent: { include: { translations: true } } },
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
        for (const p of productRows) {
          contentByProduct.set(p.id, p)
          fallbackByProduct.set(p.id, (p.fulfillmentMethod ?? null) as 'FBA' | 'FBM' | null)
        }
      }

      const enriched = listings.map((l) => {
        const m = meta.get(mpKey(l.channel, l.marketplace))
        return {
          id: l.id,
          productId: l.productId,
          channelConnectionId: l.channelConnectionId, aliasKey: l.aliasKey,
          channel: l.channel,
          marketplace: l.marketplace,
          listingStatus: l.listingStatus,
          syncStatus: l.syncStatus,
          lastSyncStatus: l.lastSyncStatus,
          lastSyncError: l.lastSyncError,
          lastSyncedAt: l.lastSyncedAt,
          syncRetryCount: l.syncRetryCount,
          price: l.price == null ? null : Number(l.price),
          salePrice: l.salePrice == null ? null : Number(l.salePrice),
          masterPrice: l.masterPrice == null ? null : Number(l.masterPrice),
          quantity: l.quantity,
          stockBuffer: l.stockBuffer,
          masterQuantity: l.masterQuantity,
          pricingRule: l.pricingRule,
          priceAdjustmentPercent: l.priceAdjustmentPercent == null ? null : Number(l.priceAdjustmentPercent),
          isPublished: l.isPublished,
          followMasterTitle: l.followMasterTitle,
          followMasterDescription: l.followMasterDescription,
          followMasterPrice: l.followMasterPrice,
          followMasterQuantity: l.followMasterQuantity,
          title: l.title,
          externalListingId: l.externalListingId,
          externalParentId: l.externalParentId,
          listingUrl: listingUrlFor(l.channel, l.marketplace, l.externalListingId),
          variationTheme: l.variationTheme,
          validationStatus: l.validationStatus,
          validationErrors: l.validationErrors,
          version: l.version,
          updatedAt: l.updatedAt,
          createdAt: l.createdAt,
          currency: m?.currency ?? null,
          language: m?.language ?? null,
          languages: m?.languages ?? [],
          marketplaceName: m?.marketplaceName ?? null,
          // G.3 — per-marketplace platformAttributes overlays
          browseNodePath: (l.platformAttributes as any)?.browseNodePath ?? null,
          browseNodeId: (l.platformAttributes as any)?.browseNodeId ?? null,
          ebayCategoryId: (l.platformAttributes as any)?.categoryId ?? null,
          localeTitle: l.channel === 'AMAZON' && m?.language ? extractLocaleTitle(contentByProduct.get(l.productId)!, l, m.languages, m.language) : null,
          product: (() => {
            const buckets = stockByProduct.get(l.productId) ?? { fba: 0, non: 0, fbm: 0 }
            return {
              id: l.product.id,
              sku: l.product.sku,
              name: l.product.name,
              amazonAsin: l.product.amazonAsin,
              basePrice: l.product.basePrice == null ? null : Number(l.product.basePrice),
              totalStock: l.product.totalStock,
              isParent: l.product.isParent,
              parentId: l.product.parentId,
              productType: l.product.productType,
              fulfillmentMethod: deriveFulfillmentMethod({
                offerMethods: offerMethodsByProduct.get(l.productId),
                stock: buckets,
                fallback: fallbackByProduct.get(l.productId) ?? null,
              }),
              fbaStock: buckets.fba,
              fbmStock: buckets.fbm,
              thumbnailUrl: l.product.images?.[0]?.url ?? null,
              // Actual parent product data — present when this product is a variant.
              // The frontend uses this to build correct parent row (real name/sku/thumb).
              parentProduct: l.product.parent ? {
                id: l.product.parent.id,
                sku: l.product.parent.sku,
                name: l.product.parent.name,
                productType: l.product.parent.productType,
                thumbnailUrl: l.product.parent.images?.[0]?.url ?? null,
              } : null,
            }
          })(),
        }
      })

      return {
        listings: enriched,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings] paginated query failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/health — rollup for the Health lens
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/health', async (request, reply) => {
    try {
      const q = request.query as Record<string, string | undefined>
      const channels = csvParam(q.channel)
      const where: any = {}
      if (channels && channels.length > 0) where.channel = { in: channels }

      // S.3 — pull a sample of all-listing health for category aggregate.
      // We can't aggregate health categories in SQL (computed per row),
      // so sample the most-recent N for the rollup. errorRows give us
      // the actionable cohort; sampleAll feeds the category breakdown.
      const [errorRows, suppressedRows, draftRows, failedSyncRows, pendingSyncRows, sampleAll] = await Promise.all([
        prisma.channelListing.findMany({
          where: { ...where, OR: [{ listingStatus: 'ERROR' }, { syncStatus: 'FAILED' }, { lastSyncStatus: 'FAILED' }] },
          include: { translations: true, product: { select: { id: true, sku: true, name: true } } },
          orderBy: { updatedAt: 'desc' },
          take: 100,
        }),
        prisma.channelListing.count({ where: { ...where, listingStatus: 'SUPPRESSED' } }),
        prisma.channelListing.count({ where: { ...where, listingStatus: 'DRAFT' } }),
        prisma.channelListing.count({ where: { ...where, lastSyncStatus: 'FAILED' } }),
        prisma.channelListing.count({ where: { ...where, OR: [{ syncStatus: 'PENDING' }, { lastSyncStatus: 'PENDING' }] } }),
        prisma.channelListing.findMany({ include: { translations: true },
          where,
          orderBy: { updatedAt: 'desc' },
          take: 500,
        }),
      ])

      // Group errors by reason for at-a-glance triage
      const errorReasonCounts: Record<string, number> = {}
      for (const r of errorRows) {
        const key = (r.lastSyncError ?? 'Unknown error').slice(0, 80)
        errorReasonCounts[key] = (errorReasonCounts[key] ?? 0) + 1
      }
      const topReasons = Object.entries(errorReasonCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([reason, count]) => ({ reason, count }))

      // Score-bucket distribution + issues-by-category over the sample.
      // 500 rows is enough for any operator-scale system (Awa runs ~3,200
      // products); revisit when Nexus serves a multi-tenant customer
      // with 100k+ listings.
      const sampleHealths = sampleAll.map((r) =>
        computeHealth({
          listingStatus: r.listingStatus,
          syncStatus: r.syncStatus,
          lastSyncStatus: r.lastSyncStatus,
          lastSyncError: r.lastSyncError,
          lastSyncedAt: r.lastSyncedAt,
          syncRetryCount: r.syncRetryCount,
          validationErrors: r.validationErrors,
          title: r.title,
          price: r.price == null ? null : Number(r.price),
          quantity: r.quantity,
          externalListingId: r.externalListingId,
          channel: r.channel,
          marketplace: r.marketplace,
          followMasterPrice: r.followMasterPrice,
          followMasterQuantity: r.followMasterQuantity,
          followMasterTitle: r.followMasterTitle,
          masterPrice: r.masterPrice == null ? null : Number(r.masterPrice),
          masterQuantity: r.masterQuantity,
          masterTitle: r.masterTitle,
        }),
      )
      const scoreBuckets = {
        HEALTHY: sampleHealths.filter((h) => h.category === 'HEALTHY').length,
        WARNING: sampleHealths.filter((h) => h.category === 'WARNING').length,
        CRITICAL: sampleHealths.filter((h) => h.category === 'CRITICAL').length,
      }
      const issuesByCategory = aggregateIssuesByCategory(sampleHealths)

      return {
        errorCount: errorRows.length,
        suppressedCount: suppressedRows,
        draftCount: draftRows,
        failedSyncCount: failedSyncRows,
        pendingSyncCount: pendingSyncRows,
        scoreBuckets,
        issuesByCategory,
        sampleSize: sampleAll.length,
        topReasons,
        recentErrors: errorRows.slice(0, 50).map((r) => ({
          id: r.id,
          productId: r.productId,
          productSku: r.product.sku,
          productName: r.product.name,
          channel: r.channel,
          marketplace: r.marketplace,
          listingStatus: r.listingStatus,
          syncStatus: r.syncStatus,
          lastSyncStatus: r.lastSyncStatus,
          lastSyncError: r.lastSyncError,
          syncRetryCount: r.syncRetryCount,
          updatedAt: r.updatedAt,
        })),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/health] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/drafts — products without coverage on a channel
  // ?channel=AMAZON|EBAY|...   ?marketplace=IT|...   ?search=...
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/drafts', async (request, reply) => {
    try {
      const q = request.query as Record<string, string | undefined>
      const channel = q.channel
      const marketplace = q.marketplace
      const search = (q.search ?? '').trim()
      const limit = Math.min(500, Math.max(1, Math.floor(safeNum(q.limit) ?? 100)))

      if (!channel || !ALLOWED_CHANNELS.includes(channel)) {
        return reply.code(400).send({ error: 'channel is required (AMAZON|EBAY|SHOPIFY|WOOCOMMERCE|ETSY)' })
      }

      // Two layers:
      //   (a) products with a DRAFT listing on the target channel
      //   (b) products with no listing on the target channel at all (uncovered)
      const draftWhere: any = { channel, listingStatus: 'DRAFT' }
      if (marketplace) draftWhere.marketplace = marketplace
      if (search) {
        draftWhere.product = {
          OR: [
            { sku: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
          ],
        }
      }

      const drafts = await prisma.channelListing.findMany({
        where: draftWhere,
        include: { translations: true, product: { select: { id: true, sku: true, name: true, basePrice: true } } },
        orderBy: { updatedAt: 'desc' },
        take: limit,
      })

      // For "uncovered": list products that don't have any listing on this channel
      const productsWithListings = await prisma.channelListing.findMany({
        where: { channel },
        select: { translations: true, productId: true },
        distinct: ['productId'],
      })
      const coveredIds = new Set(productsWithListings.map((p) => p.productId))

      const uncoveredWhere: any = { id: { notIn: Array.from(coveredIds) }, isParent: false }
      if (search) {
        uncoveredWhere.OR = [
          { sku: { contains: search, mode: 'insensitive' } },
          { name: { contains: search, mode: 'insensitive' } },
        ]
      }

      const uncovered = await prisma.product.findMany({
        where: uncoveredWhere,
        select: { id: true, sku: true, name: true, basePrice: true },
        orderBy: { updatedAt: 'desc' },
        take: limit,
      })

      return {
        drafts: drafts.map((d) => ({
          id: d.id,
          productId: d.productId,
          channel: d.channel,
          marketplace: d.marketplace,
          // Aliases (Owner 2026-10-05): the draft's account and listing alias ('' = the main listing), so the Drafts
          // lens's "Publish →" opens the studio on this exact listing, not the main one.
          channelConnectionId: d.channelConnectionId,
          aliasKey: d.aliasKey,
          listingStatus: d.listingStatus,
          price: d.price == null ? null : Number(d.price),
          title: d.title,
          updatedAt: d.updatedAt,
          product: {
            id: d.product.id,
            sku: d.product.sku,
            name: d.product.name,
            basePrice: d.product.basePrice == null ? null : Number(d.product.basePrice),
          },
        })),
        uncovered: uncovered.map((p) => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          basePrice: p.basePrice == null ? null : Number(p.basePrice),
        })),
        draftCount: drafts.length,
        uncoveredCount: uncovered.length,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/drafts] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/:id — single listing for the drawer
  //
  // S.2 — also returns `companions`: every other ChannelListing for the
  // same product. The drawer's "Per-channel" tab uses this to surface
  // "this product is also live on AMAZON DE, EBAY IT, …" without a
  // separate round-trip. Companions are kept lean (status, price, qty,
  // sync state, listingUrl) — no need for the full detail shape.
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const l = await prisma.channelListing.findUnique({
        where: { id },
        include: { translations: true,
          product: {
            select: {
              id: true, sku: true, name: true, basePrice: true, totalStock: true,
              amazonAsin: true, brand: true,
              images: { where: NOT_STORE_PHOTO, select: { url: true } },
            },
          },
        },
      })
      if (!l) return reply.code(404).send({ error: 'Listing not found' })

      const companions = await prisma.channelListing.findMany({
        where: { productId: l.productId, id: { not: id } },
        select: { translations: true,
          id: true, channel: true, marketplace: true,
          listingStatus: true, syncStatus: true, lastSyncStatus: true,
          lastSyncedAt: true, lastSyncError: true,
          price: true, quantity: true,
          // C.10 — fields the drawer's Per-channel comparison panel
          // needs to render per-marketplace customization inline:
          // master values for delta math, override flags so the
          // operator sees which fields are explicitly overridden vs
          // inherited, and effective title/description for the title
          // mismatch indicator. Stored as part of ChannelListing — no
          // join cost.
          title: true, titleOverride: true, masterTitle: true,
          masterPrice: true, masterQuantity: true,
          priceOverride: true, quantityOverride: true,
          followMasterTitle: true, followMasterPrice: true,
          followMasterQuantity: true, followMasterDescription: true,
          externalListingId: true, isPublished: true,
          // The comparison's price drift is rule-aware: the rule and percent say what a following listing should carry.
          pricingRule: true, priceAdjustmentPercent: true,
        },
        orderBy: [{ channel: 'asc' }, { marketplace: 'asc' }],
      })

      // S.5 — Amazon-specific context. Included only when this is an
      // Amazon listing; populates the drawer Detail tab's Amazon
      // section (ASIN tree, FBA economics, Buy Box intelligence,
      // active suppression record).
      let amazonContext: any = null
      if (l.channel === 'AMAZON') {
        // Sibling variations (parent/child ASIN tree). When this product
        // has a parent, fetch the parent and all its variations. When
        // this IS a parent, fetch its own variations.
        const product = await prisma.product.findUnique({
          where: { id: l.productId },
          select: {
            id: true, sku: true, name: true,
            isParent: true, parentId: true,
            amazonAsin: true, parentAsin: true,
            variations: {
              select: { id: true, sku: true, name: true, amazonAsin: true, stock: true },
            },
          },
        })

        // Active suppression record, if any
        const activeSuppression = await prisma.amazonSuppression.findFirst({
          where: { listingId: l.id, resolvedAt: null },
          orderBy: { suppressedAt: 'desc' },
        })

        // Buy Box intelligence: our price vs lowest competitor.
        // `lowestCompetitorPrice` + `competitorFetchedAt` come from a
        // future SP-API GetItemOffersBatch cron; today they may be
        // null. Drawer renders gracefully either way.
        const competitorDelta =
          l.price != null && l.lowestCompetitorPrice != null
            ? Number(l.price) - Number(l.lowestCompetitorPrice)
            : null

        amazonContext = {
          asin: l.externalListingId,
          parentAsin: l.externalParentId,
          isParentSku: product?.isParent ?? false,
          variations: product?.variations ?? [],
          fbaEconomics: {
            estimatedFbaFee: l.estimatedFbaFee == null ? null : Number(l.estimatedFbaFee),
            referralFeePercent: l.referralFeePercent == null ? null : Number(l.referralFeePercent),
            feeFetchedAt: l.feeFetchedAt,
          },
          buyBox: {
            ourPrice: l.price == null ? null : Number(l.price),
            lowestCompetitorPrice:
              l.lowestCompetitorPrice == null ? null : Number(l.lowestCompetitorPrice),
            competitorFetchedAt: l.competitorFetchedAt,
            delta: competitorDelta,
            losingOnPrice: competitorDelta != null && competitorDelta > 0,
            // Real ownership requires SP-API GetItemOffersBatch — flagged honestly
            ownershipKnown: false,
          },
          activeSuppression: activeSuppression
            ? {
                id: activeSuppression.id,
                suppressedAt: activeSuppression.suppressedAt,
                reasonCode: activeSuppression.reasonCode,
                reasonText: activeSuppression.reasonText,
                severity: activeSuppression.severity,
                source: activeSuppression.source,
              }
            : null,
        }
      }

      return {
        id: l.id,
        productId: l.productId,
        channel: l.channel,
        marketplace: l.marketplace,
        listingStatus: l.listingStatus,
        syncStatus: l.syncStatus,
        lastSyncStatus: l.lastSyncStatus,
        lastSyncError: l.lastSyncError,
        syncRetryCount: l.syncRetryCount,
        lastSyncedAt: l.lastSyncedAt,
        title: l.title,
        description: l.description,
        price: l.price == null ? null : Number(l.price),
        salePrice: l.salePrice == null ? null : Number(l.salePrice),
        quantity: l.quantity,
        stockBuffer: l.stockBuffer,
        externalListingId: l.externalListingId,
        externalParentId: l.externalParentId,
        listingUrl: listingUrlFor(l.channel, l.marketplace, l.externalListingId),
        pricingRule: l.pricingRule,
        priceAdjustmentPercent: l.priceAdjustmentPercent == null ? null : Number(l.priceAdjustmentPercent),
        platformAttributes: l.platformAttributes,
        variationTheme: l.variationTheme,
        followMasterTitle: l.followMasterTitle,
        followMasterDescription: l.followMasterDescription,
        followMasterPrice: l.followMasterPrice,
        followMasterQuantity: l.followMasterQuantity,
        followMasterImages: l.followMasterImages,
        masterTitle: l.masterTitle,
        masterPrice: l.masterPrice == null ? null : Number(l.masterPrice),
        masterQuantity: l.masterQuantity,
        validationStatus: l.validationStatus,
        validationErrors: l.validationErrors,
        version: l.version,
        isPublished: l.isPublished,
        product: {
          id: l.product.id,
          sku: l.product.sku,
          name: l.product.name,
          basePrice: l.product.basePrice == null ? null : Number(l.product.basePrice),
          totalStock: l.product.totalStock,
          amazonAsin: l.product.amazonAsin,
          brand: l.product.brand,
          images: l.product.images.map((i) => i.url),
        },
        companions: companions.map((c) => ({
          id: c.id,
          channel: c.channel,
          marketplace: c.marketplace,
          listingStatus: c.listingStatus,
          syncStatus: c.syncStatus,
          lastSyncStatus: c.lastSyncStatus,
          lastSyncedAt: c.lastSyncedAt,
          lastSyncError: c.lastSyncError,
          price: c.price == null ? null : Number(c.price),
          quantity: c.quantity,
          externalListingId: c.externalListingId,
          isPublished: c.isPublished,
          listingUrl: listingUrlFor(c.channel, c.marketplace, c.externalListingId),
          // C.10 — comparison-panel fields. effectiveTitle picks the
          // override when set, else the channel-stored title.
          title:
            (c.titleOverride && c.titleOverride.length > 0
              ? c.titleOverride
              : c.title) ?? null,
          masterTitle: c.masterTitle,
          masterPrice: c.masterPrice == null ? null : Number(c.masterPrice),
          masterQuantity: c.masterQuantity,
          pricingRule: c.pricingRule,
          priceAdjustmentPercent: c.priceAdjustmentPercent == null ? null : Number(c.priceAdjustmentPercent),
          // Override indicators for per-marketplace customization view —
          // surfaces "this channel's price/qty/title is explicitly
          // overridden" without forcing a follow-up drawer-load.
          hasPriceOverride: c.priceOverride != null,
          hasQuantityOverride: c.quantityOverride != null,
          hasTitleOverride:
            c.titleOverride != null && c.titleOverride.length > 0,
          followMasterTitle: c.followMasterTitle,
          followMasterPrice: c.followMasterPrice,
          followMasterQuantity: c.followMasterQuantity,
          followMasterDescription: c.followMasterDescription,
        })),
        // S.5 — Amazon-specific context (null for non-Amazon channels)
        amazonContext,
        // S.3 — computed health: score, category, structured issues.
        // The frontend HealthPanel renders this without recomputing.
        health: computeHealth({
          listingStatus: l.listingStatus,
          syncStatus: l.syncStatus,
          lastSyncStatus: l.lastSyncStatus,
          lastSyncError: l.lastSyncError,
          lastSyncedAt: l.lastSyncedAt,
          syncRetryCount: l.syncRetryCount,
          validationErrors: l.validationErrors,
          title: l.title,
          price: l.price == null ? null : Number(l.price),
          quantity: l.quantity,
          externalListingId: l.externalListingId,
          channel: l.channel,
          marketplace: l.marketplace,
          followMasterPrice: l.followMasterPrice,
          followMasterQuantity: l.followMasterQuantity,
          followMasterTitle: l.followMasterTitle,
          masterPrice: l.masterPrice == null ? null : Number(l.masterPrice),
          masterQuantity: l.masterQuantity,
          masterTitle: l.masterTitle,
        }),
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/:id] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // PATCH /api/listings/:id — single-listing field updates
  //
  // S.2 — narrow surface for drawer-driven edits: per-field
  // followMaster toggles, pricingRule, priceAdjustmentPercent,
  // stockBuffer. Publication belongs to the channel workflows. The bulk-action endpoint covers
  // multi-listing operations and is awkward for single-row UX
  // (job polling, async, etc.) so this provides direct synchronous
  // updates with optimistic-concurrency via `version`.
  //
  // Heavy authoring (title/description/price/quantity overrides) stays
  // in /products/:id/edit — the drawer is for toggles and quick
  // adjustments, not deep editing.
  // ─────────────────────────────────────────────────────────────────
  fastify.patch('/listings/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = (request.body ?? {}) as {
        followMasterTitle?: boolean
        followMasterDescription?: boolean
        followMasterPrice?: boolean
        followMasterQuantity?: boolean
        followMasterImages?: boolean
        followMasterBulletPoints?: boolean
        pricingRule?: string
        priceAdjustmentPercent?: number
        stockBuffer?: number
        expectedVersion?: number
        /** AC.7.2 — shallow-merge keys into ChannelListing.platformAttributes.
         *  Used by the Amazon cockpit's CategoryCard to write browseNodeId
         *  (and future per-listing platform-specific attrs) without
         *  clobbering siblings the schema editor owns. */
        platformAttributes?: Record<string, unknown>
        /** A number pins the listing at it (the grid's price cell, the cockpit's PricingCard); null hands it back
         *  to the master. Through the channel price door, like the rule, the percent and the follow flag. */
        priceOverride?: number | string | null
        /** 2026-10-01 — a typed quantity (the grid's stock cell) PINS the listing at it, and a sale (value + both
         *  dates, or null) is scheduled: each through the Studio matrix's own write, with its rules. On its own. */
        quantity?: number | string
        salePrice?: number | string | null
        salePriceStart?: string | null
        salePriceEnd?: string | null
        /** The question of the price door (`ask` in the refusal) that the person said yes to. */
        yes?: unknown
      }
      const yes = Array.isArray(body.yes) && body.yes.includes('LOW') ? { yes: ['LOW'] as const } : {}

      if (Object.prototype.hasOwnProperty.call(body, 'isPublished')) return reply.code(409).send({
        code: 'CHANNEL_WORKFLOW_REQUIRED', error: 'Use the listing channel workflow to publish or withdraw listings. A local status flag cannot confirm a marketplace change.',
        reviewHref: `/listings?${new URLSearchParams({ listingIds: id })}`,
      })
      // A quantity or a sale goes through the Studio matrix's write (FBA refused, the Amazon EU group, eBay/Etsy have
      // no sale, the price permission) — the very rules of the matrix cell. Alone: that write is its own transaction.
      const MATRIX_KEYS = ['quantity', 'salePrice', 'salePriceStart', 'salePriceEnd']
      const hasQuantity = Object.prototype.hasOwnProperty.call(body, 'quantity')
      const hasSale = ['salePrice', 'salePriceStart', 'salePriceEnd'].some((k) => Object.prototype.hasOwnProperty.call(body, k))
      if (hasQuantity || hasSale) {
        const others = Object.keys(body).filter((k) => !MATRIX_KEYS.includes(k) && k !== 'expectedVersion' && k !== 'yes')
        if (others.length || (hasQuantity && hasSale)) {
          return reply.code(400).send({ error: 'Save the quantity or the sale on its own, then save the other changes.' })
        }
        let write: ListingMatrixCell
        if (hasQuantity) {
          const n = typeof body.quantity === 'number' ? body.quantity : typeof body.quantity === 'string' && body.quantity.trim() !== '' ? Number(body.quantity) : Number.NaN
          if (!Number.isInteger(n) || n < 0) return reply.code(400).send({ error: 'The quantity must be a whole number, 0 or more.' })
          write = { cell: 'syncQty', value: n }
        } else {
          const raw = body.salePrice
          const value = raw === null || raw === undefined || raw === '' ? null : Number(raw)
          if (value !== null && (!Number.isFinite(value) || value <= 0)) return reply.code(400).send({ error: 'The sale price must be above 0.' })
          const date = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
          write = { cell: 'salePrice', value: { value, start: value === null ? null : date(body.salePriceStart), end: value === null ? null : date(body.salePriceEnd) } }
        }
        let written: Awaited<ReturnType<typeof writeListingCellThroughMatrix>>
        try {
          written = await writeListingCellThroughMatrix({
            listingId: id, write, actor: bulkActorOf(request) ?? 'listing-edit', can: permissionCheckerFor(request), ...yes,
            ...(body.expectedVersion != null ? { expectedVersion: Number(body.expectedVersion) } : {}),
          })
        } catch (err) {
          if (err instanceof ListingPricingError) return reply.code(err.statusCode).send({ error: err.message, ...err.details })
          throw err
        }
        publishListingEvent({ type: 'listing.updated', listingId: id, reason: 'patch', ts: Date.now() })
        void productEventService.emit({
          aggregateId: id, aggregateType: 'ChannelListing', eventType: 'CHANNEL_LISTING_UPDATED',
          data: Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'expectedVersion')),
          metadata: { source: 'OPERATOR', ip: request.ip ?? undefined },
        })
        return { ok: true, listing: { id: written.id, version: written.version }, changed: written.outcome === 'applied', ...(written.expandedTo ? { expandedTo: written.expandedTo } : {}) }
      }

      const data: any = {}
      // The price's follow flag is a pricing edit (below): it recomputes and sends the price. The quantity's follow
      // flag is the Studio matrix's Mode write (after the rest): the quantity is recomputed or pinned and sent.
      const boolFields = [
        'followMasterTitle', 'followMasterDescription',
        'followMasterImages', 'followMasterBulletPoints',
      ] as const
      const quantityFollow = typeof body.followMasterQuantity === 'boolean' ? body.followMasterQuantity : undefined
      for (const k of boolFields) {
        if (typeof body[k] === 'boolean') data[k] = body[k]
      }
      // 2026-10-01 — the rule, the percent, the price's follow flag and a typed price go through the ONE channel price
      // door: the price is recomputed (or pinned) and queued, or refused by name with nothing written.
      let pricing: ListingPricingEdit | undefined
      try {
        pricing = parseListingPricingEdit(body as Record<string, unknown>)
      } catch (err) {
        if (err instanceof ListingPricingError) return reply.code(err.statusCode).send({ error: err.message, ...err.details })
        throw err
      }
      if (body.stockBuffer != null) {
        const n = Math.floor(Number(body.stockBuffer))
        if (!Number.isFinite(n) || n < 0) {
          return reply.code(400).send({ error: 'stockBuffer must be a non-negative integer' })
        }
        data.stockBuffer = n
      }
      // AC.7.2 — platformAttributes shallow-merge. The JSON column
      // is owned by multiple writers (schema editor, channel adapter,
      // cockpit cards), so we never overwrite the whole blob — we
      // read-merge-write the keys the caller sent, under the version.
      const mergePlatformAttrs =
        body.platformAttributes &&
        typeof body.platformAttributes === 'object' &&
        !Array.isArray(body.platformAttributes)
          ? body.platformAttributes
          : null

      if (mergePlatformAttrs && Object.keys(mergePlatformAttrs).some(isManagedShopifyAttribute)) return reply.code(409).send({
        code: 'SHOPIFY_WORKSPACE_REQUIRED', error: 'Use the Shopify family workspace to change family rules, automation or synchronization progress.',
      })

      if (Object.keys(data).length === 0 && !mergePlatformAttrs && !pricing && quantityFollow === undefined) {
        return reply.code(400).send({ error: 'No updatable fields provided' })
      }
      const quantityOnly = quantityFollow !== undefined && Object.keys(data).length === 0 && !mergePlatformAttrs && !pricing

      // Optimistic concurrency: the version the client saw is checked by the price door's compare-and-set and by the
      // other columns' `updateMany … where version`. Without expectedVersion the door names why it has none.
      let updated: Awaited<ReturnType<typeof patchListing>> | null = null
      let quantity: Awaited<ReturnType<typeof setListingQuantityFollow>> | null = null
      try {
        if (!quantityOnly) {
          updated = await patchListing({
            id,
            actor: bulkActorOf(request) ?? 'listing-edit',
            ...(body.expectedVersion != null ? { expectedVersion: Number(body.expectedVersion) } : {}),
            ...(pricing ? { pricing, ...yes } : {}),
            columns: data,
            mergePlatformAttributes: mergePlatformAttrs,
            can: permissionCheckerFor(request),
          })
        }
        if (quantityFollow !== undefined) {
          // Alone, an Amazon-managed listing is refused by the matrix's sentence; beside other fields (a "reset every
          // field" button) its quantity is left to Amazon and the answer says so.
          quantity = await setListingQuantityFollow({
            listingId: id, follow: quantityFollow, actor: bulkActorOf(request) ?? 'listing-edit', onFba: quantityOnly ? 'refuse' : 'skip',
            ...(quantityOnly && body.expectedVersion != null ? { expectedVersion: Number(body.expectedVersion) } : {}),
          })
        }
      } catch (err) {
        if (err instanceof ListingPricingError) return reply.code(err.statusCode).send({ error: err.message, ...err.details })
        throw err
      }
      // The version THIS request wrote, from its own writes' compare-and-sets — never a read after the commit, which may
      // already carry someone else's next write (the listing drawer sends its next write at this version, so it would
      // pass over that write unseen). The quantity step counts only when it started from the version the first step
      // left; when another write landed between the two, the answer stays at the first step's version and the caller's
      // next write is checked against the listing as it is.
      let version: number | null = updated ? updated.version : null
      if (quantity && (version === null || quantity.from === version)) version = quantity.version
      // S.4 — broadcast so other tabs / cells refresh within 200ms.
      publishListingEvent({ type: 'listing.updated', listingId: id, reason: 'patch', ts: Date.now() })
      // ES.2 — persist the change to the immutable event log.
      void productEventService.emit({
        aggregateId: id,
        aggregateType: 'ChannelListing',
        eventType: 'CHANNEL_LISTING_UPDATED',
        data: Object.fromEntries(
          Object.entries(body).filter(([k]) => k !== 'expectedVersion'),
        ),
        metadata: { source: 'OPERATOR', ip: request.ip ?? undefined },
      })
      return {
        ok: true,
        listing: { id, version },
        // A price change that was saved but not sent says why (another currency, paused, a draft, Match Amazon…).
        ...(updated?.notSent ? { notSent: updated.notSent } : {}),
        queued: updated?.queueId != null,
        // The quantity's follow flag: applied (on Amazon EU, for the whole EU group), or left to Amazon (FBA).
        ...(quantity ? { quantity: { outcome: quantity.outcome, ...(quantity.expandedTo ? { expandedTo: quantity.expandedTo } : {}), ...(quantity.skipped ? { note: quantity.skipped } : {}) } } : {}),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/:id PATCH] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // C.16 — Promoted Listings campaign CRUD.
  //
  // Local persistence only for v1: the operator creates campaigns in
  // Nexus, they sit in EbayCampaign with status='DRAFT' until either
  // (a) the eBay Marketing API push lands behind NEXUS_ENABLE_EBAY_PUBLISH
  // in a follow-up commit, or (b) the operator manually flips status
  // to 'RUNNING' as an honest local-only acknowledgement that they
  // pushed via eBay's UI separately.
  //
  // Endpoints:
  //   GET    /api/listings/ebay/campaigns        — list
  //   POST   /api/listings/ebay/campaigns        — create
  //   PATCH  /api/listings/ebay/campaigns/:id    — update status / fields
  //   DELETE /api/listings/ebay/campaigns/:id    — hard delete (DRAFT only)
  // ─────────────────────────────────────────────────────────────────

  fastify.get('/listings/ebay/campaigns', async (request, reply) => {
    try {
      const q = request.query as Record<string, string | undefined>
      const where: any = {}
      if (q.marketplace) where.marketplace = q.marketplace
      if (q.status) where.status = q.status

      const campaigns = await prisma.ebayCampaign.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      })

      return {
        campaigns: campaigns.map((c) => ({
          id: c.id,
          channelConnectionId: c.channelConnectionId,
          marketplace: c.marketplace,
          externalCampaignId: c.externalCampaignId,
          name: c.name,
          fundingStrategy: c.fundingStrategy,
          bidPercentage: c.bidPercentage == null ? null : Number(c.bidPercentage),
          dailyBudget: c.dailyBudget == null ? null : Number(c.dailyBudget),
          budgetCurrency: c.budgetCurrency,
          status: c.status,
          startDate: c.startDate,
          endDate: c.endDate,
          impressions: c.impressions,
          clicks: c.clicks,
          sales: Number(c.sales),
          spend: Number(c.spend),
          metricsAt: c.metricsAt,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        })),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/ebay/campaigns] list failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/listings/ebay/campaigns', async (request, reply) => {
    try {
      const body = request.body as {
        name?: string
        marketplace?: string
        fundingStrategy?: 'STANDARD' | 'ADVANCED'
        bidPercentage?: number
        dailyBudget?: number
        budgetCurrency?: string
        startDate?: string
        endDate?: string | null
      }

      if (!body.name?.trim()) {
        return reply.code(400).send({ error: 'name is required' })
      }
      if (!body.marketplace) {
        return reply.code(400).send({ error: 'marketplace is required (e.g. EBAY_IT)' })
      }
      if (body.fundingStrategy !== 'STANDARD' && body.fundingStrategy !== 'ADVANCED') {
        return reply.code(400).send({
          error: "fundingStrategy must be 'STANDARD' (CPM) or 'ADVANCED' (CPC)",
        })
      }
      if (body.fundingStrategy === 'STANDARD') {
        if (typeof body.bidPercentage !== 'number' || body.bidPercentage <= 0 || body.bidPercentage > 100) {
          return reply.code(400).send({
            error: 'STANDARD campaigns need a bidPercentage between 0 and 100',
          })
        }
      } else {
        if (typeof body.dailyBudget !== 'number' || body.dailyBudget <= 0) {
          return reply.code(400).send({
            error: 'ADVANCED campaigns need a positive dailyBudget',
          })
        }
        if (!body.budgetCurrency) {
          return reply.code(400).send({
            error: 'ADVANCED campaigns need a budgetCurrency (EUR / GBP / USD)',
          })
        }
      }
      if (!body.startDate) {
        return reply.code(400).send({ error: 'startDate is required' })
      }

      // MAP.3 — DECLARED. "any will do for v1" is exactly the assumption being
      // retired; the primary is now named rather than assumed.
      const connection = await tryResolveConnection({ channel: 'EBAY', primary: true })
      if (!connection) {
        return reply.code(400).send({
          error: 'No active eBay connection — link an eBay account first.',
        })
      }

      // Synthesize an externalCampaignId for DRAFT campaigns. When
      // the Marketing API push lands, this gets overwritten with the
      // eBay-issued id. Until then the prefix `local-` flags it as
      // unsynced so dashboards can filter.
      const externalCampaignId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

      const created = await prisma.ebayCampaign.create({
        data: {
          channelConnectionId: connection.id,
          marketplace: body.marketplace,
          externalCampaignId,
          name: body.name.trim(),
          fundingStrategy: body.fundingStrategy,
          bidPercentage:
            body.fundingStrategy === 'STANDARD'
              ? (body.bidPercentage as any)
              : null,
          dailyBudget:
            body.fundingStrategy === 'ADVANCED'
              ? (body.dailyBudget as any)
              : null,
          budgetCurrency:
            body.fundingStrategy === 'ADVANCED' ? body.budgetCurrency! : null,
          status: 'DRAFT',
          startDate: new Date(body.startDate),
          endDate: body.endDate ? new Date(body.endDate) : null,
        },
      })

      return reply.code(201).send({ campaign: created })
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/ebay/campaigns] create failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.patch<{ Params: { id: string } }>(
    '/listings/ebay/campaigns/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        const body = request.body as {
          status?: 'DRAFT' | 'RUNNING' | 'PAUSED' | 'ENDED'
          name?: string
          bidPercentage?: number
          dailyBudget?: number
          endDate?: string | null
        }

        const existing = await prisma.ebayCampaign.findUnique({ where: { id } })
        if (!existing) return reply.code(404).send({ error: 'Campaign not found' })

        // Status-transition rules. ENDED is terminal; can't unwind.
        if (existing.status === 'ENDED' && body.status && body.status !== 'ENDED') {
          return reply.code(409).send({
            error: 'ENDED campaigns are terminal — create a new one instead.',
          })
        }

        const data: any = {}
        if (body.status) data.status = body.status
        if (typeof body.name === 'string' && body.name.trim().length > 0) {
          data.name = body.name.trim()
        }
        if (typeof body.bidPercentage === 'number' && existing.fundingStrategy === 'STANDARD') {
          if (body.bidPercentage <= 0 || body.bidPercentage > 100) {
            return reply.code(400).send({
              error: 'bidPercentage must be between 0 and 100',
            })
          }
          data.bidPercentage = body.bidPercentage
        }
        if (typeof body.dailyBudget === 'number' && existing.fundingStrategy === 'ADVANCED') {
          if (body.dailyBudget <= 0) {
            return reply.code(400).send({
              error: 'dailyBudget must be positive',
            })
          }
          data.dailyBudget = body.dailyBudget
        }
        if (body.endDate !== undefined) {
          data.endDate = body.endDate ? new Date(body.endDate) : null
        }

        const updated = await prisma.ebayCampaign.update({ where: { id }, data })
        return { campaign: updated }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[listings/ebay/campaigns] patch failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  fastify.delete<{ Params: { id: string } }>(
    '/listings/ebay/campaigns/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        const existing = await prisma.ebayCampaign.findUnique({ where: { id } })
        if (!existing) return reply.code(404).send({ error: 'Campaign not found' })

        // Only DRAFT campaigns can be hard-deleted. Anything live on
        // eBay (or formerly live) needs the audit trail of an
        // ENDED status — operators rely on the historical metrics.
        if (existing.status !== 'DRAFT') {
          return reply.code(409).send({
            error: 'Only DRAFT campaigns can be deleted. PATCH status to ENDED instead to preserve metrics history.',
          })
        }
        await prisma.ebayCampaign.delete({ where: { id } })
        return { ok: true }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[listings/ebay/campaigns] delete failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ─────────────────────────────────────────────────────────────────
  // C.17 — eBay markdown CRUD.
  //
  // Local persistence only for v1, same as campaigns: markdowns
  // sit in EbayMarkdown with status='DRAFT' until either the
  // promotion API push lands (NEXUS_ENABLE_EBAY_PUBLISH gated) or
  // the operator manually flips status. Same shape as the campaign
  // CRUD — list/create/patch/delete with rules around ENDED being
  // terminal and DRAFT-only deletion.
  // ─────────────────────────────────────────────────────────────────

  fastify.get('/listings/ebay/markdowns', async (request, reply) => {
    try {
      const q = request.query as Record<string, string | undefined>
      const where: any = {}
      if (q.status) where.status = q.status
      if (q.listingId) where.channelListingId = q.listingId

      const markdowns = await prisma.ebayMarkdown.findMany({
        where,
        orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
        include: {
          channelListing: {
            select: {
              id: true,
              marketplace: true,
              externalListingId: true,
              listingStatus: true,
              product: { select: { id: true, sku: true, name: true } },
            },
          },
        },
      })

      return {
        markdowns: markdowns.map((m) => ({
          id: m.id,
          channelListingId: m.channelListingId,
          externalPromotionId: m.externalPromotionId,
          discountType: m.discountType,
          discountValue: Number(m.discountValue),
          originalPrice: Number(m.originalPrice),
          markdownPrice: Number(m.markdownPrice),
          currency: m.currency,
          status: m.status,
          startDate: m.startDate,
          endDate: m.endDate,
          lastSyncedAt: m.lastSyncedAt,
          lastSyncStatus: m.lastSyncStatus,
          lastSyncError: m.lastSyncError,
          listing: {
            id: m.channelListing.id,
            marketplace: m.channelListing.marketplace,
            externalListingId: m.channelListing.externalListingId,
            listingStatus: m.channelListing.listingStatus,
            product: m.channelListing.product,
          },
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
        })),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/ebay/markdowns] list failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/listings/ebay/markdowns', async (request, reply) => {
    try {
      const body = request.body as {
        channelListingId?: string
        discountType?: 'PERCENTAGE' | 'FIXED_PRICE'
        discountValue?: number
        startDate?: string
        endDate?: string | null
      }

      if (!body.channelListingId) {
        return reply.code(400).send({ error: 'channelListingId is required' })
      }
      if (body.discountType !== 'PERCENTAGE' && body.discountType !== 'FIXED_PRICE') {
        return reply.code(400).send({
          error: "discountType must be 'PERCENTAGE' or 'FIXED_PRICE'",
        })
      }
      if (typeof body.discountValue !== 'number' || body.discountValue <= 0) {
        return reply.code(400).send({ error: 'discountValue must be positive' })
      }
      if (body.discountType === 'PERCENTAGE' && body.discountValue > 100) {
        return reply.code(400).send({
          error: 'PERCENTAGE markdowns must be <= 100',
        })
      }
      if (!body.startDate) {
        return reply.code(400).send({ error: 'startDate is required' })
      }

      const listing = await prisma.channelListing.findUnique({
        where: { id: body.channelListingId },
        select: { translations: true, id: true, channel: true, price: true, marketplace: true },
      })
      if (!listing) return reply.code(404).send({ error: 'Listing not found' })
      if (listing.channel !== 'EBAY') {
        return reply.code(400).send({
          error: 'Listing is not on eBay — markdowns are eBay-specific.',
        })
      }
      if (listing.price == null) {
        return reply.code(400).send({
          error: 'Listing has no price set — set a price before scheduling a markdown.',
        })
      }

      const originalPrice = Number(listing.price)
      // Only a discount eBay takes is saved: a whole 5–80 %, or a new price whose amount off is on eBay's list.
      const discount = ebayMarkdownBenefit({ discountType: body.discountType, discountValue: body.discountValue, price: originalPrice, currency: '' })
      if (!discount.ok) return reply.code(400).send({ error: `eBay would refuse this markdown: ${discount.reason}` })
      const markdownPrice = discount.markdownPrice
      // P4.4a — `Marketplace.currency` IS a real field, and always was: a
      // required column that already holds PLN for Poland, SEK for Sweden and
      // TRY for Turkey. The comment that used to sit here said the opposite,
      // and the code below it priced all three in euros.
      const currency = await marketCurrency(listing.channel, listing.marketplace)
      const high = await markdownNoDiscount(listing.id, markdownPrice, new Date(body.startDate), currency)
      if (high) return reply.code(400).send({ error: high })

      const created = await prisma.ebayMarkdown.create({
        data: {
          channelListingId: body.channelListingId,
          discountType: body.discountType,
          discountValue: body.discountValue as any,
          originalPrice: originalPrice as any,
          markdownPrice: markdownPrice as any,
          currency,
          status: 'DRAFT',
          startDate: new Date(body.startDate),
          endDate: body.endDate ? new Date(body.endDate) : null,
        },
      })

      await followMarkdown(created.id)
      return reply.code(201).send({ markdown: created })
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/ebay/markdowns] create failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.patch<{ Params: { id: string } }>(
    '/listings/ebay/markdowns/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        const body = request.body as {
          status?: 'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED'
          endDate?: string | null
        }

        const existing = await prisma.ebayMarkdown.findUnique({ where: { id } })
        if (!existing) return reply.code(404).send({ error: 'Markdown not found' })

        if (
          (existing.status === 'ENDED' || existing.status === 'CANCELLED') &&
          body.status &&
          body.status !== existing.status
        ) {
          return reply.code(409).send({
            error: 'Terminal markdowns cannot be revived — create a new one instead.',
          })
        }

        // "Cancel" and "End now" end it on eBay too; when eBay does not take it, the row stays as it is.
        if (body.status === 'ENDED' || body.status === 'CANCELLED') {
          const ended = await endMarkdownOnEbay(prisma, id, body.status)
          if (ended.ok === false) return reply.code(ended.status).send({ error: ended.error })
          await followMarkdown(id)
          return { markdown: await prisma.ebayMarkdown.findUnique({ where: { id } }) }
        }

        const data: any = {}
        if (body.status) data.status = body.status
        if (body.endDate !== undefined) {
          data.endDate = body.endDate ? new Date(body.endDate) : null
        }

        const updated = await prisma.ebayMarkdown.update({
          where: { id },
          data,
        })
        await followMarkdown(id)
        return { markdown: updated }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[listings/ebay/markdowns] patch failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  fastify.delete<{ Params: { id: string } }>(
    '/listings/ebay/markdowns/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        const existing = await prisma.ebayMarkdown.findUnique({ where: { id } })
        if (!existing) return reply.code(404).send({ error: 'Markdown not found' })
        if (existing.status !== 'DRAFT') {
          return reply.code(409).send({
            error: 'Only DRAFT markdowns can be deleted. PATCH status to CANCELLED or ENDED instead.',
          })
        }
        await prisma.ebayMarkdown.delete({ where: { id } })
        await forgetMarkdown(id)
        return { ok: true }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[listings/ebay/markdowns] delete failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ─────────────────────────────────────────────────────────────────
  // POST /api/listings/amazon/suppressions — manually log a suppression
  //
  // S.5 — used by the resolver UI when an operator wants to record a
  // suppression event ahead of SP-API auto-detection (S.5b). Body
  // carries listingId, reasonText, optional reasonCode + severity.
  // ─────────────────────────────────────────────────────────────────
  fastify.post('/listings/amazon/suppressions', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        listingId?: string
        reasonText?: string
        reasonCode?: string
        severity?: 'ERROR' | 'WARNING' | 'INFO'
      }
      if (!body.listingId) return reply.code(400).send({ error: 'listingId required' })
      if (!body.reasonText) return reply.code(400).send({ error: 'reasonText required' })

      const listing = await prisma.channelListing.findUnique({
        where: { id: body.listingId },
        select: { translations: true, id: true, channel: true },
      })
      if (!listing) return reply.code(404).send({ error: 'Listing not found' })
      if (listing.channel !== 'AMAZON') {
        return reply.code(400).send({ error: 'Suppressions are Amazon-only' })
      }

      const created = await prisma.amazonSuppression.create({
        data: {
          listingId: body.listingId,
          reasonText: body.reasonText,
          reasonCode: body.reasonCode ?? null,
          severity: body.severity ?? 'ERROR',
          source: 'manual',
        },
      })
      // Reflect on the listing itself so the rest of the UI sees SUPPRESSED.
      await prisma.channelListing.update({
        where: { id: body.listingId },
        data: { listingStatus: 'SUPPRESSED', version: { increment: 1 } },
      })
      publishListingEvent({ type: 'listing.updated', listingId: body.listingId, reason: 'suppression-opened', ts: Date.now() })
      return { ok: true, suppression: created }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/amazon/suppressions POST] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // PATCH /api/listings/amazon/suppressions/:id — resolve a suppression
  // ─────────────────────────────────────────────────────────────────
  fastify.patch('/listings/amazon/suppressions/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = (request.body ?? {}) as { resolved?: boolean; restoreStatus?: string }

      const sup = await prisma.amazonSuppression.findUnique({
        where: { id },
        select: { id: true, listingId: true, resolvedAt: true },
      })
      if (!sup) return reply.code(404).send({ error: 'Suppression not found' })

      if (body.resolved && !sup.resolvedAt) {
        await prisma.amazonSuppression.update({
          where: { id },
          data: { resolvedAt: new Date() },
        })
        // Optional: restore the listing's status so the rest of the
        // UI un-flags it. We default to ACTIVE; caller can override.
        const newStatus = body.restoreStatus ?? 'ACTIVE'
        await prisma.channelListing.update({
          where: { id: sup.listingId },
          data: { listingStatus: newStatus, version: { increment: 1 } },
        })
        publishListingEvent({ type: 'listing.updated', listingId: sup.listingId, reason: 'suppression-resolved', ts: Date.now() })
      }
      return { ok: true }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/amazon/suppressions PATCH] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // AC.10 — GET /api/products/:id/suppressions?marketplace=<MP>
  //
  // Per-product suppression view for the Amazon Listing Cockpit.
  // Joins via channelListing.productId (parent listing only — child
  // products' suppressions land on each child's own listing). Returns
  // the active set + a short history of resolved.
  //
  // No new model added. Existing infrastructure:
  //   - HB.11 cron populates AmazonSuppression from defect reports
  //   - PATCH /listings/amazon/suppressions/:id flips resolvedAt
  //   - POST /listings/:id/diagnose-suppression (V.3) returns AI fix
  // ─────────────────────────────────────────────────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { marketplace?: string } }>(
    '/products/:id/suppressions',
    async (request, reply) => {
      const { id } = request.params
      const marketplace = (request.query.marketplace ?? '').toUpperCase()

      const product = await prisma.product.findUnique({
        where: { id },
        select: { id: true },
      })
      if (!product) {
        return reply.code(404).send({ error: 'Product not found' })
      }

      const listingWhere: Record<string, unknown> = {
        channel: 'AMAZON',
        productId: id,
      }
      if (marketplace) listingWhere.marketplace = marketplace

      const [active, resolved] = await Promise.all([
        prisma.amazonSuppression.findMany({
          where: {
            resolvedAt: null,
            channelListing: listingWhere,
          },
          orderBy: { suppressedAt: 'desc' },
          include: {
            channelListing: {
              select: {
                id: true,
                marketplace: true,
                listingStatus: true,
                externalListingId: true,
              },
            },
          },
        }),
        prisma.amazonSuppression.findMany({
          where: {
            resolvedAt: { not: null },
            channelListing: listingWhere,
          },
          orderBy: { resolvedAt: 'desc' },
          take: 10,
          include: {
            channelListing: {
              select: { id: true, marketplace: true },
            },
          },
        }),
      ])

      return {
        productId: id,
        marketplace: marketplace || null,
        active,
        resolved,
      }
    },
  )

  // ALA Phase 4 — GET /api/products/:id/listing-issues?marketplace=<MP>
  //
  // Per-product Listings-Items issue view for the Pre-Flight health panel.
  // Returns the OPEN issues (the per-attribute "what's wrong" with code /
  // severity / attributeNames Amazon named) grouped by severity, plus a short
  // history of recently-resolved. Sourced from ListingIssue (mirrored from
  // getListingsItem + our VALIDATION_PREVIEW pre-check) — richer than the
  // defect-report-driven AmazonSuppression above.
  fastify.get<{ Params: { id: string }; Querystring: { marketplace?: string } }>(
    '/products/:id/listing-issues',
    async (request, reply) => {
      const { id } = request.params
      const marketplace = (request.query.marketplace ?? '').toUpperCase()

      const product = await prisma.product.findUnique({ where: { id }, select: { id: true } })
      if (!product) return reply.code(404).send({ error: 'Product not found' })

      const listingWhere: Record<string, unknown> = { channel: 'AMAZON', productId: id }
      if (marketplace) listingWhere.marketplace = marketplace

      const select = {
        id: true, code: true, severity: true, message: true, attributeNames: true,
        categories: true, source: true, firstSeenAt: true, lastSeenAt: true, resolvedAt: true,
        channelListing: { select: { id: true, marketplace: true, externalListingId: true } },
      }
      const [open, resolved] = await Promise.all([
        prisma.listingIssue.findMany({
          where: { resolvedAt: null, channelListing: listingWhere },
          orderBy: [{ severity: 'asc' }, { lastSeenAt: 'desc' }],
          select,
        }),
        prisma.listingIssue.findMany({
          where: { resolvedAt: { not: null }, channelListing: listingWhere },
          orderBy: { resolvedAt: 'desc' },
          take: 10,
          select,
        }),
      ])

      const errors = open.filter((i) => i.severity === 'ERROR')
      const warnings = open.filter((i) => i.severity === 'WARNING' || i.severity === 'INFO')
      return {
        productId: id,
        marketplace: marketplace || null,
        counts: { errors: errors.length, warnings: warnings.length, open: open.length },
        errors,
        warnings,
        resolved,
      }
    },
  )

  // ─────────────────────────────────────────────────────────────────
  // POST /api/listings/:id/diagnose-suppression — AI explains why a
  // listing is suppressed and what to fix.
  //
  // V.3 — operator hits "Diagnose with AI" inside the drawer's
  // Amazon section when an active suppression exists. We compose a
  // prompt with the suppression record + listing context, ask the
  // configured LLM provider for a plain-English explanation + a
  // concrete fix list, and return the rendered text.
  //
  // No DB writes — purely advisory. Cost lands on AiUsageLog via
  // the provider's usage logging (feature='listings-suppression-diagnosis').
  // ─────────────────────────────────────────────────────────────────
  fastify.post('/listings/:id/diagnose-suppression', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const q = request.query as Record<string, string | undefined>

      const listing = await prisma.channelListing.findUnique({
        where: { id },
        select: { translations: true,
          id: true,
          channel: true,
          marketplace: true,
          title: true,
          description: true,
          externalListingId: true,
          externalParentId: true,
          listingStatus: true,
          lastSyncError: true,
          product: { select: { sku: true, name: true, brand: true } },
        },
      })
      if (!listing) return reply.code(404).send({ error: 'Listing not found' })
      if (listing.channel !== 'AMAZON') {
        return reply.code(400).send({ error: 'Suppression diagnosis is Amazon-only' })
      }

      const suppression = await prisma.amazonSuppression.findFirst({
        where: { listingId: id, resolvedAt: null },
        orderBy: { suppressedAt: 'desc' },
      })
      if (!suppression) {
        return reply.code(400).send({ error: 'No active suppression on this listing' })
      }

      const provider = getProvider(q.provider ?? null)
      if (!provider) {
        return reply.code(503).send({
          error: 'No AI provider is configured (set GEMINI_API_KEY or ANTHROPIC_API_KEY)',
        })
      }

      // Build a context-rich prompt. The model has zero priors on
      // Amazon's 17,000-flavoured suppression taxonomy — we lean on the
      // reasonText (which is what Amazon actually says) + structured
      // listing facts so the answer can ground itself.
      const prompt = [
        'You are an Amazon Seller Central expert helping diagnose a listing suppression.',
        '',
        'Suppression record:',
        `  • Severity: ${suppression.severity}`,
        `  • Source: ${suppression.source}`,
        `  • Reason code: ${suppression.reasonCode ?? '(none — Amazon did not provide a code)'}`,
        `  • Reason text: ${suppression.reasonText}`,
        `  • Suppressed at: ${suppression.suppressedAt.toISOString()}`,
        '',
        'Listing context:',
        `  • Marketplace: ${listing.marketplace}`,
        `  • ASIN: ${listing.externalListingId ?? '(unknown)'}`,
        `  • Parent ASIN: ${listing.externalParentId ?? '(none)'}`,
        `  • SKU: ${listing.product?.sku ?? '(unknown)'}`,
        `  • Brand: ${listing.product?.brand ?? '(unknown)'}`,
        `  • Title: ${listing.title ?? '(no channel title)'}`,
        `  • Last sync error: ${listing.lastSyncError ?? '(none)'}`,
        '',
        'Respond in valid JSON with exactly this shape:',
        '{',
        '  "explanation": "2-4 sentences in plain English explaining what triggered the suppression and why Amazon flagged it.",',
        '  "rootCause": "One short phrase naming the underlying issue (e.g. \'missing required attribute\', \'image quality\', \'restricted keyword\').",',
        '  "suggestedFix": ["concrete step 1", "concrete step 2", "..."],',
        '  "confidence": "high" | "medium" | "low"',
        '}',
        '',
        'Be specific to this seller\'s situation. If reasonCode is generic, say so and explain what the operator should look at to narrow it down. The fix list should be ordered most-likely-to-resolve first.',
      ].join('\n')

      const result = await provider.generate({
        prompt,
        temperature: 0.2,
        maxOutputTokens: 800,
        jsonMode: true,
        feature: 'listings-suppression-diagnosis',
        entityType: 'channelListing',
        entityId: id,
      })

      // Parse the JSON. Both providers may wrap in code fences when
      // jsonMode isn't a hard contract — strip those defensively.
      const cleaned = result.text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
      let parsed: any
      try {
        parsed = JSON.parse(cleaned)
      } catch {
        return reply.code(502).send({
          error: 'AI returned non-JSON response',
          raw: result.text.slice(0, 500),
        })
      }

      return {
        suppressionId: suppression.id,
        diagnosis: {
          explanation: parsed.explanation ?? null,
          rootCause: parsed.rootCause ?? null,
          suggestedFix: Array.isArray(parsed.suggestedFix) ? parsed.suggestedFix : [],
          confidence: parsed.confidence ?? null,
        },
        provider: {
          name: result.usage.provider,
          model: result.usage.model,
          costUSD: result.usage.costUSD,
        },
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/:id/diagnose-suppression] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/publish-status — live Phase B audit feed.
  //
  // PD.0 — publish-readiness: the operator's "am I actually live?" check.
  // Reports each channel's gate mode + whether creds/seller-id are present +
  // the pending OutboundSyncQueue size (so a go-live flip is controlled, not a
  // flood). ?probe=1 does a READ-ONLY SP-API call (getMarketplaceParticipations)
  // to prove Amazon creds actually reach Amazon — it never publishes. Curl this
  // before and after flipping the Railway flags to confirm live.
  fastify.get<{ Querystring: { probe?: string; stuck?: string } }>('/listings/publish-readiness', async (request, reply) => {
    const probe = request.query?.probe === '1' || request.query?.probe === 'true'
    const wantStuck = request.query?.stuck === '1' || request.query?.stuck === 'true'
    const sellerId = (await getAmazonSellerId())
    const lwaPresent = await amazonCredsConfigured()
    const shopifyConfigured = !!(process.env.SHOPIFY_SHOP_NAME && (process.env.SHOPIFY_ACCESS_TOKEN || process.env.SHOPIFY_ADMIN_API_TOKEN))

    let pendingTotal = 0
    let byChannel: Array<{ channel: string; count: number }> = []
    try {
      const grouped = await prisma.outboundSyncQueue.groupBy({
        by: ['targetChannel'],
        where: { syncStatus: 'PENDING' },
        _count: { _all: true },
      })
      byChannel = grouped.map((g) => ({ channel: String(g.targetChannel), count: g._count?._all ?? 0 }))
      pendingTotal = byChannel.reduce((n, c) => n + c.count, 0)
    } catch { /* best-effort */ }

    const amazonMode = getAmazonPublishMode()
    const result: Record<string, unknown> = {
      amazon: {
        enabled: isAmazonPublishEnabled(),
        mode: amazonMode,
        sellerIdPresent: !!sellerId,
        lwaCredsPresent: lwaPresent,
        liveReady: isAmazonPublishEnabled() && amazonMode === 'live' && !!sellerId && lwaPresent,
      },
      ebay: { enabled: isEbayPublishEnabled(), mode: getEbayPublishMode() },
      shopify: { enabled: isShopifyPublishEnabled(), mode: getShopifyPublishMode(), configured: shopifyConfigured },
      pendingQueue: { total: pendingTotal, byChannel },
    }

    if (probe) {
      try {
        const part = await refreshAmazonParticipations()
        result.probe = {
          amazon: {
            ok: true,
            note: 'getMarketplaceParticipations succeeded — LWA creds + seller token are valid and reach Amazon (no publish performed).',
            marketplaces: part.marketplaces.map((m) => ({ code: m.code, marketplaceId: m.marketplaceId, status: m.status })),
          },
        }
      } catch (e: unknown) {
        result.probe = { amazon: { ok: false, error: e instanceof Error ? e.message : String(e) } }
      }
    }

    // PD — read-only diagnostic of the stuck PENDING rows (why isn't the async
    // outbound-sync queue draining?). Surfaces syncType / hold / age / retries /
    // last error so the stall cause is visible without prod DB access.
    if (wantStuck) {
      const now = Date.now()
      const rows = await prisma.outboundSyncQueue.findMany({
        where: { syncStatus: 'PENDING' },
        orderBy: { createdAt: 'asc' },
        take: 30,
        select: {
          id: true, targetChannel: true, targetRegion: true, syncType: true,
          retryCount: true, maxRetries: true, isDead: true,
          holdUntil: true, nextRetryAt: true, createdAt: true,
          errorMessage: true, errorCode: true, externalListingId: true,
          product: { select: { sku: true } },
        },
      }).catch(() => [])
      result.stuck = (rows as any[]).map((r) => ({
        id: r.id,
        channel: r.targetChannel,
        region: r.targetRegion,
        syncType: r.syncType,
        sku: r.product?.sku ?? null,
        externalListingId: r.externalListingId,
        ageMinutes: Math.round((now - new Date(r.createdAt).getTime()) / 60000),
        holdUntil: r.holdUntil,
        held: r.holdUntil ? new Date(r.holdUntil).getTime() > now : false,
        nextRetryAt: r.nextRetryAt,
        retryCount: r.retryCount,
        maxRetries: r.maxRetries,
        isDead: r.isDead,
        errorCode: r.errorCode,
        errorMessage: r.errorMessage ? String(r.errorMessage).slice(0, 300) : null,
      }))
    }

    return reply.send(result)
  })

  // M.7 — wraps the V.1 verification script's queries in an API so
  // the operator can monitor Phase B rollout from the UI instead of
  // a terminal. Same 7 sections (skipping the env-reminder one); the
  // /listings/publish-status page polls this every 30s.
  //
  // Read-only across the board. Heavy queries; hits go through the
  // ChannelPublishAttempt table directly via $queryRawUnsafe so the
  // shapes match the script verbatim.
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/publish-status', async (_request, reply) => {
    try {
      const [
        last24h,
        last7d,
        rollup30d,
        recentFailures,
        trippedCircuits,
        skuCoverage,
        repeatAttempts,
        dailyTrend,
      ] = await Promise.all([
        prisma.$queryRawUnsafe<any[]>(
          `SELECT channel, mode, outcome,
                  count(*)::int AS attempts,
                  count(DISTINCT sku)::int AS distinct_skus
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '24 hours'
           GROUP BY channel, mode, outcome
           ORDER BY channel, mode, attempts DESC`,
        ),
        prisma.$queryRawUnsafe<any[]>(
          `SELECT channel, mode, outcome,
                  count(*)::int AS attempts,
                  count(DISTINCT sku)::int AS distinct_skus
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '7 days'
           GROUP BY channel, mode, outcome
           ORDER BY channel, mode, attempts DESC`,
        ),
        prisma.$queryRawUnsafe<any[]>(
          `SELECT channel,
                  count(*)::int AS attempts,
                  count(*) FILTER (WHERE outcome = 'success')::int AS succeeded,
                  count(*) FILTER (WHERE outcome = 'gated')::int AS gated,
                  count(*) FILTER (WHERE outcome = 'failed')::int AS failed,
                  count(*) FILTER (WHERE outcome = 'rate-limited')::int AS rate_limited,
                  count(*) FILTER (WHERE outcome = 'circuit-open')::int AS circuit_open,
                  count(*) FILTER (WHERE outcome = 'timeout')::int AS timed_out,
                  ROUND(100.0 * count(*) FILTER (WHERE outcome = 'success') /
                        NULLIF(count(*), 0)::numeric, 1)::float AS success_pct
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '30 days'
           GROUP BY channel
           ORDER BY channel`,
        ),
        prisma.$queryRawUnsafe<any[]>(
          `SELECT "attemptedAt" AS at,
                  channel, marketplace, mode, outcome, sku,
                  LEFT("errorMessage", 200) AS error_excerpt
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '7 days'
             AND outcome != 'success'
             AND outcome != 'gated'
           ORDER BY "attemptedAt" DESC
           LIMIT 20`,
        ),
        prisma.$queryRawUnsafe<any[]>(
          `SELECT channel, marketplace, "sellerId",
                  count(*)::int AS recent_failures,
                  MAX("attemptedAt") AS last_failure
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '5 minutes'
             AND outcome IN ('failed', 'timeout')
           GROUP BY channel, marketplace, "sellerId"
           HAVING count(*) >= 3
           ORDER BY recent_failures DESC, last_failure DESC`,
        ),
        prisma.$queryRawUnsafe<any[]>(
          `SELECT channel, mode,
                  count(DISTINCT sku)::int AS distinct_skus,
                  MIN("attemptedAt") AS first_seen,
                  MAX("attemptedAt") AS last_seen
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '30 days'
           GROUP BY channel, mode
           ORDER BY channel, mode`,
        ),
        prisma.$queryRawUnsafe<any[]>(
          `SELECT sku, channel, marketplace,
                  count(*)::int AS attempts,
                  count(*) FILTER (WHERE outcome = 'success')::int AS succeeded,
                  count(*) FILTER (WHERE outcome != 'success' AND outcome != 'gated')::int AS unhappy
           FROM "ChannelPublishAttempt"
           WHERE "attemptedAt" > NOW() - INTERVAL '7 days'
           GROUP BY sku, channel, marketplace
           HAVING count(*) > 1
           ORDER BY attempts DESC
           LIMIT 10`,
        ),
        // M.10 — 14-day daily trend per channel. Bucketed by date so
        // a sparkline can render success vs failed counts as stacked
        // bars. Generate-series over the date range fills gaps
        // (otherwise a quiet day would just be missing from the
        // result and the sparkline would mislead by squeezing).
        prisma.$queryRawUnsafe<any[]>(
          `WITH days AS (
             SELECT generate_series(
               (CURRENT_DATE - INTERVAL '13 days')::date,
               CURRENT_DATE::date,
               INTERVAL '1 day'
             )::date AS day
           ),
           channels AS (
             SELECT DISTINCT channel FROM "ChannelPublishAttempt"
             WHERE "attemptedAt" > NOW() - INTERVAL '14 days'
           )
           SELECT c.channel,
                  d.day,
                  COALESCE(s.success, 0)::int AS success,
                  COALESCE(s.failed, 0)::int AS failed,
                  COALESCE(s.gated, 0)::int AS gated
           FROM channels c
           CROSS JOIN days d
           LEFT JOIN (
             SELECT channel,
                    "attemptedAt"::date AS day,
                    count(*) FILTER (WHERE outcome = 'success')::int AS success,
                    count(*) FILTER (WHERE outcome IN ('failed', 'timeout', 'rate-limited', 'circuit-open'))::int AS failed,
                    count(*) FILTER (WHERE outcome = 'gated')::int AS gated
             FROM "ChannelPublishAttempt"
             WHERE "attemptedAt" > NOW() - INTERVAL '14 days'
             GROUP BY channel, "attemptedAt"::date
           ) s ON s.channel = c.channel AND s.day = d.day
           ORDER BY c.channel, d.day`,
        ),
      ])

      // Operator-facing reminder block (matches the script's section 8).
      // Surfaces what the runtime READS from the env without exposing
      // the actual values — the operator already knows what's set.
      const env = {
        AMAZON_PUBLISH_ENABLED: process.env.NEXUS_ENABLE_AMAZON_PUBLISH === 'true',
        AMAZON_PUBLISH_MODE: process.env.AMAZON_PUBLISH_MODE ?? 'dry-run',
        EBAY_PUBLISH_ENABLED: process.env.NEXUS_ENABLE_EBAY_PUBLISH === 'true',
        EBAY_PUBLISH_MODE: process.env.EBAY_PUBLISH_MODE ?? 'dry-run',
      }

      // M.10 — group dailyTrend by channel for the sparkline component.
      // Comes out of the SQL ordered by (channel, day) so we can
      // bucket in a single pass without sort.
      const trendByChannel: Record<string, Array<{ day: string; success: number; failed: number; gated: number }>> = {}
      for (const row of dailyTrend) {
        const ch = row.channel as string
        if (!trendByChannel[ch]) trendByChannel[ch] = []
        trendByChannel[ch].push({
          day: row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10),
          success: row.success,
          failed: row.failed,
          gated: row.gated,
        })
      }

      const circuitAccounts = trippedCircuits.length ? await connectionLabelDirectory() : []
      return {
        last24h,
        last7d,
        rollup30d,
        recentFailures,
        trippedCircuits: trippedCircuits.map((c) => {
          const account = circuitAccounts.find((a) => a.channelType === c.channel && a.externalAccountId === c.sellerId)
          return { ...c, sellerName: connectionLabel(account ?? { channelType: c.channel }).label }
        }),
        skuCoverage,
        repeatAttempts,
        dailyTrend: trendByChannel,
        env,
        fetchedAt: new Date().toISOString(),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/publish-status] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/:id/publish-attempts — per-listing audit feed.
  //
  // M.8 — pulls from ChannelPublishAttempt scoped to the listing's
  // (channel, marketplace, sku) tuple. Drives the drawer's
  // "Publishes" tab so the operator can see exactly what the gate
  // did to this listing during Phase B + ongoing rollout.
  //
  // Sync history (S.4) covers READ pulls; this covers WRITE pushes.
  // Different shape (publishes have submissionId + payloadDigest;
  // syncs don't) and different cadence so a separate endpoint.
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/:id/publish-attempts', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const q = request.query as Record<string, string | undefined>
      const limit = Math.min(200, Math.max(1, Math.floor(safeNum(q.limit) ?? 50)))

      const listing = await prisma.channelListing.findUnique({
        where: { id },
        select: { translations: true,
          id: true,
          channel: true,
          marketplace: true,
          product: { select: { sku: true } },
        },
      })
      if (!listing) return reply.code(404).send({ error: 'Listing not found' })

      const sku = listing.product?.sku
      if (!sku) {
        return { attempts: [], count: 0 }
      }

      const attempts = await prisma.channelPublishAttempt.findMany({
        where: {
          channel: listing.channel,
          marketplace: listing.marketplace,
          sku,
        },
        orderBy: { attemptedAt: 'desc' },
        take: limit,
        select: {
          id: true,
          attemptedAt: true,
          mode: true,
          outcome: true,
          submissionId: true,
          payloadDigest: true,
          errorMessage: true,
          errorCode: true,
          durationMs: true,
        },
      })

      return {
        attempts,
        count: attempts.length,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/:id/publish-attempts] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/:id/sync-history — paginated sync timeline
  //
  // S.4 — backed by the SyncAttempt audit table. Drawer's Sync tab
  // renders this as a real timeline (replaces the synthetic 2-entry
  // version that S.2 shipped as a placeholder).
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/:id/sync-history', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const q = request.query as Record<string, string | undefined>
      const limit = Math.min(100, Math.max(1, Math.floor(safeNum(q.limit) ?? 25)))

      const exists = await prisma.channelListing.findUnique({
        where: { id },
        select: { translations: true, id: true },
      })
      if (!exists) return reply.code(404).send({ error: 'Listing not found' })

      const attempts = await prisma.syncAttempt.findMany({
        where: { listingId: id },
        orderBy: { attemptedAt: 'desc' },
        take: limit,
      })

      return {
        attempts: attempts.map((a) => ({
          id: a.id,
          attemptedAt: a.attemptedAt,
          status: a.status,
          source: a.source,
          durationMs: a.durationMs,
          error: a.error,
        })),
        count: attempts.length,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[listings/:id/sync-history] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // GET /api/listings/events — SSE stream of listing events
  //
  // S.4 — mirrors /api/fulfillment/inbound/events. Long-lived GET;
  // single open connection per client. 25s heartbeat keeps middleware
  // (Railway's Envoy, Cloudflare) from closing idle connections.
  // EventSource auto-reconnects on transient drops.
  // ─────────────────────────────────────────────────────────────────
  fastify.get('/listings/events', async (request, reply) => {
    reply.raw.writeHead(200, sseResponseHeaders(request.headers.origin as string | undefined))
    reply.raw.write(
      `event: ping\ndata: ${JSON.stringify({ ts: Date.now(), connected: true })}\n\n`,
    )

    const send = (event: any) => {
      try {
        reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      } catch {
        // Connection dead — cleanup runs in close handler.
      }
    }

    const unsubscribe = subscribeListingEvents(send)
    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(`: heartbeat ${Date.now()}\n\n`)
      } catch {
        // ignore
      }
    }, 25_000)

    request.raw.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })

    await new Promise(() => {})
  })

  // ─────────────────────────────────────────────────────────────────
  // POST /api/listings/:id/resync — read ONE listing from its channel now
  //
  // Amazon: "Refresh from Amazon", a read by the listing's own seller SKU
  // and account. It stores only Amazon's own facts (status, an ASIN the row
  // lacks, Amazon's messages, the read time), never price / quantity /
  // title, and answers Amazon's values beside them. Amazon's 404, a failed
  // read or a timeout never mark the listing's push failed. The cases and
  // their answers: services/listings/resync.service.ts. Other channels: 501.
  // Single listing only; the bulk-action "resync" is a different path.
  // ─────────────────────────────────────────────────────────────────
  fastify.post('/listings/:id/resync', async (request, reply) => {
    const { id } = request.params as { id: string }
    const source = ((request.query as any)?.source as string) ?? 'manual'
    const { resyncListing } = await import('../services/listings/resync.service.js')
    const answer = await resyncListing(id, { source })
    // The API's tsconfig is not strict, so `ok` does not narrow the answer: its refusal is the one with a body.
    if ('body' in answer) {
      if (answer.status === 502 || answer.status === 504) fastify.log.warn({ listingId: id, status: answer.status }, '[listings/:id/resync] the channel read did not land')
      return reply.code(answer.status).send(answer.body)
    }
    return { ok: true, listing: answer.listing, ...(answer.amazon ? { amazon: answer.amazon } : {}) }
  })

  // ─────────────────────────────────────────────────────────────────
  // POST /api/listings/follow-master-quantity   (per-market inventory control)
  // body: { productIds[], channel: 'AMAZON'|'EBAY', markets: string[] | 'ALL', follow: boolean }
  // Sets the selected listings' quantity to FOLLOW the shared pool (follow=true)
  // or PIN the current value (follow=false), per (product × channel × market).
  // NEVER writes StockLevel/totalStock (Invariant A); SKIPS FBA fail-closed
  // (Invariant B). Enqueues a QUANTITY_UPDATE so the marketplace reflects it.
  // ─────────────────────────────────────────────────────────────────
  fastify.post('/listings/follow-master-quantity', {
    preHandler: allowApiKeyScope('listings:write'),
  }, async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        productIds?: unknown
        channel?: unknown
        markets?: unknown
        follow?: unknown
      }
      const productIds = Array.isArray(body.productIds) ? body.productIds.filter((x): x is string => typeof x === 'string') : []
      const channel = body.channel === 'AMAZON' || body.channel === 'EBAY' ? body.channel : null
      const follow = typeof body.follow === 'boolean' ? body.follow : null
      const markets = body.markets === 'ALL'
        ? 'ALL' as const
        : Array.isArray(body.markets) ? body.markets.filter((x): x is string => typeof x === 'string').map((m) => m.toUpperCase()) : null

      if (productIds.length === 0) return reply.code(400).send({ error: 'productIds[] is required' })
      if (productIds.length > 500) return reply.code(400).send({ error: 'Max 500 products per request' })
      if (!channel) return reply.code(400).send({ error: "channel must be 'AMAZON' or 'EBAY'" })
      if (follow === null) return reply.code(400).send({ error: 'follow (boolean) is required' })
      if (markets === null) return reply.code(400).send({ error: "markets must be a string[] or 'ALL'" })

      // The legacy flat-file save flow calls this right AFTER its content save, which bumps and hands back the version its
      // grid keeps (and writes a typed quantity, which a Pin then fixes: `pinStored`): a second bump here would make that grid's next save a conflict. The content save's bump covers it.
      const result = await setFollowMasterQuantity({ productIds, channel, markets, follow, ...(follow ? {} : { pinStored: true }), bumpVersion: false })
      return reply.send(result)
    } catch (err: any) {
      request.log.error({ err }, '[listings/follow-master-quantity] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // POST /api/listings/stock-buffer   (Phase 4 — per-market reserve)
  // body: { productIds[], channel: 'AMAZON'|'EBAY', markets: string[] | 'ALL', buffer: number }
  // Sets ChannelListing.stockBuffer; a FOLLOWING listing republishes pool−buffer,
  // a PINNED listing just stores it. NEVER writes StockLevel/totalStock (Invariant A);
  // SKIPS FBA fail-closed (Invariant B).
  // ─────────────────────────────────────────────────────────────────
  fastify.post('/listings/stock-buffer', {
    preHandler: allowApiKeyScope('listings:write'),
  }, async (request, reply) => {
    try {
      const body = (request.body ?? {}) as { productIds?: unknown; channel?: unknown; markets?: unknown; buffer?: unknown }
      const productIds = Array.isArray(body.productIds) ? body.productIds.filter((x): x is string => typeof x === 'string') : []
      const channel = body.channel === 'AMAZON' || body.channel === 'EBAY' ? body.channel : null
      const buffer = typeof body.buffer === 'number' && Number.isFinite(body.buffer) ? Math.max(0, Math.floor(body.buffer)) : null
      const markets = body.markets === 'ALL'
        ? 'ALL' as const
        : Array.isArray(body.markets) ? body.markets.filter((x): x is string => typeof x === 'string').map((m) => m.toUpperCase()) : null

      if (productIds.length === 0) return reply.code(400).send({ error: 'productIds[] is required' })
      if (productIds.length > 500) return reply.code(400).send({ error: 'Max 500 products per request' })
      if (!channel) return reply.code(400).send({ error: "channel must be 'AMAZON' or 'EBAY'" })
      if (buffer === null) return reply.code(400).send({ error: 'buffer (non-negative number) is required' })
      if (markets === null) return reply.code(400).send({ error: "markets must be a string[] or 'ALL'" })

      // As the follow route above: the flat-file save flow's content save owns the version.
      const result = await setStockBuffer({ productIds, channel, markets, buffer, bumpVersion: false })
      return reply.send(result)
    } catch (err: any) {
      request.log.error({ err }, '[listings/stock-buffer] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ─────────────────────────────────────────────────────────────────
  // POST /api/listings/bulk-action
  // body: { action, listingIds[], payload? }
  // actions:
  // Publication uses the channel workflows; this route cannot submit or withdraw a listing.
  //   - "resync"           → "Push now" of Stock › Push health: ONE stock row per listing that may send, with the number
  //                          counted now; never the price (services/sync-logs/listing-send-again.service.ts, stockOnly).
  //                          A listing that may not send is a failed item of the job, with its reason. `dryRun: true`
  //                          answers 200 with that same split ({ lines, totals, missing }) and changes nothing.
  //   - "set-price"        → gives each listing payload.price as its own price, as Pricing does: the same walls, the same
  //                          record of the price before (services/listings/listing-bulk-price.service.ts); queued, 30 s hold
  //   - "follow-master"    → followMaster* = true; the price is recomputed by its rule and sent through the door. The own
  //                          price and number it takes away stay with the job, for its Undo. A listing in a running sale of
  //                          Nexus on Shopify stays as it is (`errors[].saleId`).
  //   Each listing is its own unit: `errors` names the ones that stayed ({ sku, where, words, again?, saleId? }); `again` = the
  //   same change can be tried once more.
  //   - "unfollow-master"  → followMaster* = false (freeze current values; nothing is sent)
  //   - "set-pricing-rule" → pricingRule (+ priceAdjustmentPercent) through the door: a following listing's price
  //                          is recomputed and sent. A refusal (floor/ceiling, currency) fails that listing by name.
  //   - "undo"             → payload.jobId: a finished "follow-master", "unfollow-master" or "set-price" job put back. Only the listings
  //                          that job changed (its answer's `changed`; listingIds, when sent, narrow them): each follow
  //                          flag, or the price, back to what it was. A listing that failed, or was already so, is not
  //                          touched; a price that somebody changed since stays and fails by name. A job is undone once.
  // Returns 202 with jobId — poll GET /api/listings/bulk-action/:jobId
  // ─────────────────────────────────────────────────────────────────
  fastify.post('/listings/bulk-action', {
    preHandler: allowApiKeyScope('listings:write'),
  }, async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        action?: string
        listingIds?: string[]
        payload?: any
        dryRun?: boolean
      }
      const action = body.action
      let ids = Array.isArray(body.listingIds) ? body.listingIds : []
      if (!action) return reply.code(400).send({ error: 'action is required' })
      if (action === 'publish' || action === 'unpublish') {
        return reply.code(409).send({ code: 'CHANNEL_WORKFLOW_REQUIRED',
          error: 'Use the listing channel workflow to publish or withdraw listings. A local status flag cannot confirm a marketplace change.',
          reviewHref: '/listings' })
      }
      // An Undo names its job; the listings come from what that job changed.
      if (ids.length === 0 && action !== 'undo') return reply.code(400).send({ error: 'listingIds[] is required' })
      if (ids.length > 1000) return reply.code(400).send({ error: 'Max 1000 listings per bulk action' })

      const validActions = ['resync', 'set-price', 'follow-master', 'unfollow-master', 'set-pricing-rule', 'undo']
      if (!validActions.includes(action)) {
        return reply.code(400).send({ error: `Invalid action. Allowed: ${validActions.join(', ')}` })
      }
      if (body.dryRun === true) {
        if (action !== 'resync') return reply.code(400).send({ error: 'Only "resync" can be asked first (dryRun). Nothing was changed.' })
        return reply.send(await planPushNow(ids))
      }
      // S1 (F5) — every action but a resync changes listing prices: refused before the job exists.
      if (action !== 'resync') {
        try { assertPriceEditAllowed(permissionCheckerFor(request)) } catch (err) {
          if (err instanceof ListingPricingError) return reply.code(err.statusCode).send({ error: err.message, ...err.details })
          throw err
        }
      }

      // Validate action-specific payload BEFORE creating the job row so
      // a malformed request doesn't leave a half-baked job in the DB.
      if (action === 'set-price') {
        const p = Number(body.payload?.price)
        if (!Number.isFinite(p) || p <= 0) {
          return reply.code(400).send({ error: PRICE_ABOVE_ZERO })
        }
      }
      if (action === 'set-pricing-rule') {
        const rule = normalisePricingRule(body.payload?.pricingRule)
        if (!rule) {
          return reply.code(400).send({ error: PRICING_RULE_REFUSAL })
        }
        const pct = body.payload?.priceAdjustmentPercent
        if (rule === 'PERCENT_OF_MASTER' && pct != null && pct !== '') {
          const problem = adjustmentPercentProblem(pct)
          if (problem) return reply.code(400).send({ error: problem })
        }
      }

      // 2026-10-13 — the Undo of a bulk unfollow master ran follow-master on EVERY selected listing: one that had
      // failed, and one already unfollowed before, were handed back to the master too (its own price and quantity
      // wiped, the master's sent). It now puts back only what the job recorded as changed, flag by flag.
      let undo: { jobId: string; prices: boolean; before: Map<string, BulkFollowChange> } | null = null
      if (action === 'undo') {
        const undoJobId = typeof body.payload?.jobId === 'string' ? body.payload.jobId : ''
        // A job that a restart left in the middle ends first: what it did can be taken back.
        if (undoJobId) await endStoppedListingJobs(undoJobId)
        const original = undoJobId
          ? await prisma.bulkActionJob.findUnique({ where: { id: undoJobId }, select: { actionType: true, actionPayload: true, status: true, rollbackJobId: true, rollbackData: true } })
          : null
        if (!original || original.actionType !== LISTING_BULK_ACTION_TYPE) return reply.code(404).send({ error: 'Job not found' })
        // Follow master takes each listing's own price and number away: since 25 December 2026 its job keeps them. An older one did not.
        const undone = (original.actionPayload as unknown as ListingBulkActionPayload | null)?.action
        if (undone !== 'unfollow-master' && undone !== 'set-price' && undone !== 'follow-master') {
          return reply.code(409).send({ error: 'Only Set price, Follow master and Stop following master can be undone.' })
        }
        if (undone === 'follow-master' && !(original.rollbackData as { ownKept?: boolean } | null)?.ownKept) return reply.code(409).send({ error: 'The own prices of before were not kept, so this cannot be undone.' })
        if (!['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED'].includes(original.status)) {
          return reply.code(409).send({ error: 'This bulk action is still running. Undo it once it has finished.' })
        }
        if (original.rollbackJobId) return reply.code(409).send({ error: BULK_ALREADY_UNDONE })
        const wanted = ids.length ? new Set(ids) : null
        // The prices of before stand in the record of the change (Pricing's); the job names the listings.
        const changes: BulkFollowChange[] = undone === 'set-price' ? bulkPriceChangesOf(original.rollbackData).map((listingId) => ({ listingId, before: {} })) : bulkFollowChangesOf(original.rollbackData)
        const before = new Map(changes.filter((c) => !wanted || wanted.has(c.listingId)).map((c) => [c.listingId, c]))
        if (before.size === 0) return reply.code(409).send({ error: 'Nothing to undo: the action changed no listing.' })
        undo = { jobId: undoJobId, prices: undone === 'set-price', before }
        ids = [...before.keys()]
      }
      const undoOf = undo

      const actionPayload: ListingBulkActionPayload = {
        action,
        listingIds: ids,
        payload: body.payload,
      }

      // S.0.5 / H-5 — persist to BulkActionJob. The targetProductIds
      // column is repurposed as targetListingIds here (column type is
      // String[] either way; per-route semantics carried in actionType).
      // An Undo claims its job (rollbackJobId) in the same transaction: a second Undo of it is refused, never run.
      const job = await inDatabaseTransaction(prisma, async () => {
        const created = await prisma.bulkActionJob.create({
          data: {
            jobName: `Listings: ${action} (${ids.length})`,
            actionType: LISTING_BULK_ACTION_TYPE,
            targetProductIds: ids, // listingIds stored here for /listings actionType
            targetVariationIds: [],
            actionPayload: actionPayload as any,
            status: 'QUEUED',
            totalItems: ids.length,
            processedItems: 0,
            failedItems: 0,
            skippedItems: 0,
            progressPercent: 0,
            isRollbackable: false, // Phase J of /bulk-operations adds rollback; not in scope here
            // Who ran it: the signed-in person (bulk-action-actor.ts); the job history shows their name.
            createdBy: bulkActorOf(request),
          },
        })
        if (undoOf) {
          const claimed = await prisma.bulkActionJob.updateMany({ where: { id: undoOf.jobId, rollbackJobId: null }, data: { rollbackJobId: created.id } })
          if (claimed.count !== 1) throw new ListingPricingError(409, BULK_ALREADY_UNDONE)
        }
        return created
      })
      const jobId = job.id

      // Run async — do not block the response. Worker updates the DB
      // row as it progresses; clients poll GET /api/listings/bulk-action/:jobId.
      ;(async () => {
        await prisma.bulkActionJob.update({
          where: { id: jobId },
          data: { status: 'IN_PROGRESS', startedAt: new Date() },
        })

        let succeeded = 0
        let failed = 0
        const errors: Array<ReturnType<typeof failureLine>> = []
        const quantityNotes: Array<{ listingId: string; reason: string }> = []
        // "RV-1 on Amazon Italy" in a refusal; "Push now" says its own sentences.
        const names: Map<string, ListingName> = action === 'resync' ? new Map() : await nameListings(ids).catch(() => new Map())
        // The own prices Follow master took away since the last record, and the ones its Undo gave back.
        let taken: Array<{ listingId: string; price: number }> = [], given: string[] = []
        // What a follow / unfollow master changed, flag by flag with what it was, kept on the job (rollbackData): its
        // Undo puts back exactly that, never a listing that failed or was already so.
        const followChanges: BulkFollowChange[] | null = action === 'follow-master' || action === 'unfollow-master' ? [] : null
        const journalFollowQuantity = (id: string, oldVal: boolean, newVal: boolean) => {
          prisma.auditLog.create({
            data: {
              entityType: 'ChannelListing',
              entityId: id,
              action: 'update',
              userId: null,
              before: { followMasterQuantity: oldVal },
              after: { followMasterQuantity: newVal },
              metadata: { field: 'followMasterQuantity', reason: `bulk:${action}`, jobId },
            },
          }).catch((auditErr: unknown) => {
            fastify.log.warn({ err: auditErr, id, jobId }, '[listings/bulk-action] followMasterQuantity audit write failed (non-blocking)')
          })
        }

        // A2 — pre-read followMasterQuantity for follow/unfollow actions so
        // we can skip no-op audit writes and capture accurate before values.
        const followQtyBefore = new Map<string, boolean>()
        if (action === 'follow-master' || action === 'unfollow-master') {
          try {
            const rows = await prisma.channelListing.findMany({
              where: { id: { in: ids } },
              select: { translations: true, id: true, followMasterQuantity: true },
            })
            for (const r of rows) followQtyBefore.set(r.id, r.followMasterQuantity)
          } catch (preReadErr) {
            fastify.log.warn({ err: preReadErr, jobId }, '[listings/bulk-action] followMasterQuantity pre-read failed (non-blocking)')
          }
        }

        // "Push now" goes in parts of 100: what each listing did, asked for when the loop reaches its part.
        const pushed = new Map<string, SendAgainPart>()
        // Prices too: set, or taken back, as Pricing does it (`listing-bulk-price.service.ts`).
        const pricesOnly = action === 'set-price' || undoOf?.prices === true
        const priced = new Map<string, BulkPriceLine>()
        const priceChanges: string[] = []
        for (const [index, id] of ids.entries()) {
          try {
            if (action === 'resync') {
              if (index % PUSH_NOW_PART === 0) {
                const part = await sendListingsAgain(ids.slice(index, index + PUSH_NOW_PART), job.createdBy ?? 'push-now', { stockOnly: true })
                for (const line of part.lines) pushed.set(line.channelListingId, line.stock)
              }
              const stock = pushed.get(id)
              if (!stock?.sends) throw new BulkLineError({ words: stock?.reason ?? LISTING_GONE })
            } else if (pricesOnly) {
              if (index % PRICE_PART === 0) {
                const part = { listingIds: ids.slice(index, index + PRICE_PART), actor: job.createdBy }
                const lines = undoOf ? await undoPricePart({ ...part, jobId: undoOf.jobId }) : await setPricePart({ ...part, jobId, price: Number(body.payload?.price) })
                for (const [listingId, line] of lines) priced.set(listingId, line)
                if (!undoOf) priceChanges.push(...part.listingIds.filter((listingId) => lines.get(listingId)?.changed))
              }
              const line = priced.get(id)
              if (!line || line.failed) throw new BulkLineError(line?.failed ?? { words: BROKEN_LINE, again: true })
              if (line.note) quantityNotes.push({ listingId: id, reason: `Not sent: ${line.note}` })
            } else if (action === 'undo') {
              const { before, own } = undoOf?.before.get(id) ?? { before: {} as BulkFollowFlagsBefore }
              const restored = await restoreBulkFollowFlags({ listingId: id, before, own, actor: job.createdBy ?? 'listings-bulk-action' })
              if (own?.price !== undefined && restored.restored.includes('followMasterPrice')) given.push(id)
              if (restored.notSent) quantityNotes.push({ listingId: id, reason: `Not sent: ${restored.notSent}` })
              if (restored.quantitySkipped) quantityNotes.push({ listingId: id, reason: `Quantity not changed: ${restored.quantitySkipped}` })
              if (restored.restored.includes('followMasterQuantity')) journalFollowQuantity(id, before.followMasterQuantity !== true, before.followMasterQuantity === true)
            } else {
              // 2026-10-01 — set-pricing-rule, follow-master and unfollow-master go through the ONE channel price door: a
              // recomputed follower price is queued (30 s hold), and a refusal (outside the product's floor/ceiling, …)
              // fails this listing by name with nothing written.
              const priced = await applyListingBulkPricing({
                action: action as 'set-pricing-rule' | 'follow-master' | 'unfollow-master',
                listingId: id,
                actor: job.createdBy ?? 'listings-bulk-action',
                payload: body.payload,
              })
              // The quantity of an Amazon-managed (FBA) listing is Amazon's: the rest of the change is applied, the
              // quantity is not, and the job says so by listing (not a failure). Likewise a price kept in Nexus and not
              // sent (a paused listing or a draft, a market in another currency): the job names it.
              if (priced.notSent) quantityNotes.push({ listingId: id, reason: `Not sent: ${priced.notSent}` })
              if (priced.quantitySkipped) quantityNotes.push({ listingId: id, reason: `Quantity not changed: ${priced.quantitySkipped}` })
              if (priced.changed && followChanges) followChanges.push({ listingId: id, before: priced.changed, ...(priced.own ? { own: priced.own } : {}) })
              if (priced.own?.price !== undefined) taken.push({ listingId: id, price: priced.own.price })
            }
            succeeded += 1

            // A2 — journal followMasterQuantity toggle when it actually changed.
            if ((action === 'follow-master' || action === 'unfollow-master') && !quantityNotes.some((n) => n.listingId === id && n.reason.startsWith('Quantity not changed: '))) {
              const newVal = action === 'follow-master'
              const oldVal = followQtyBefore.get(id) ?? true // default is true
              if (oldVal !== newVal) journalFollowQuantity(id, oldVal, newVal)
            }
          } catch (err: unknown) {
            failed += 1
            errors.push(failureLine(id, failureOf(err), names.get(id)))
          }
          // Written down in parts, so that a stop in the middle leaves few prices without their record in Change history.
          const last = index === ids.length - 1
          if (taken.length >= PRICES_IN_A_PART || (last && taken.length)) { await keepFollowed(jobId, taken, names, job.createdBy); taken = [] }
          if (undoOf && (given.length >= PRICES_IN_A_PART || (last && given.length))) { await keepUndo(undoOf.jobId, given, job.createdBy); given = [] }

          // Flush progress to DB. Per-listing flush is fine at the
          // current scale (max 1000 items, each <10ms); revisit if real
          // volume forces batched flushing.
          const processedTotal = succeeded + failed
          await prisma.bulkActionJob
            .update({
              where: { id: jobId },
              data: {
                processedItems: succeeded,
                failedItems: failed,
                progressPercent: Math.floor((processedTotal / ids.length) * 100),
                errorLog: [...errors, ...quantityNotes] as any,
                lastError: errors.length > 0 ? errors[errors.length - 1].reason : quantityNotes.length > 0 ? quantityNotes[quantityNotes.length - 1].reason : null,
                ...(followChanges ? { rollbackData: { followFlagsBefore: followChanges, ...(action === 'follow-master' ? { ownKept: true } : {}) } as any } : priceChanges.length ? { rollbackData: { prices: priceChanges } as any } : {}),
              },
            })
            .catch((e) => {
              // A flush failure shouldn't kill the worker — log and continue.
              fastify.log.warn({ err: e, jobId }, '[listings/bulk-action] progress flush failed')
            })

          // S.4 — emit per-item progress so subscribers see the bar move
          // without a polling round-trip. Also emit listing.updated for
          // the touched id so individual cells refresh in real time.
          publishListingEvent({
            type: 'bulk.progress',
            jobId,
            processed: processedTotal,
            total: ids.length,
            succeeded,
            failed,
            ts: Date.now(),
          })
          publishListingEvent({
            type: 'listing.updated',
            listingId: id,
            reason: `bulk:${action}`,
            ts: Date.now(),
          })
        }

        const finalStatus =
          failed === 0
            ? 'COMPLETED'
            : succeeded === 0
              ? 'FAILED'
              : 'PARTIALLY_COMPLETED'

        await prisma.bulkActionJob.update({
          where: { id: jobId },
          data: {
            status: finalStatus,
            completedAt: new Date(),
            progressPercent: 100,
            ...(followChanges ? { rollbackData: { followFlagsBefore: followChanges, ...(action === 'follow-master' ? { ownKept: true } : {}) } as any } : priceChanges.length ? { rollbackData: { prices: priceChanges } as any } : {}),
          },
        })
        publishListingEvent({
          type: 'bulk.completed',
          jobId,
          status: finalStatus,
          ts: Date.now(),
        })
      })().catch(async (e) => {
        fastify.log.error({ err: e, jobId }, '[listings/bulk-action] worker crashed')
        await prisma.bulkActionJob
          .update({
            where: { id: jobId },
            data: {
              status: 'FAILED',
              lastError: e?.message ?? String(e),
              completedAt: new Date(),
            },
          })
          .catch(() => {})
      })

      return reply.code(202).send({ jobId, status: 'QUEUED', total: ids.length })
    } catch (error: any) {
      if (error instanceof ListingPricingError) return reply.code(error.statusCode).send({ error: error.message })
      fastify.log.error({ err: error }, '[listings/bulk-action] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.get('/listings/bulk-action/:jobId', async (request, reply) => {
    const { jobId } = request.params as { jobId: string }
    await endStoppedListingJobs(jobId)
    const job = await prisma.bulkActionJob.findUnique({ where: { id: jobId } })
    if (!job || job.actionType !== LISTING_BULK_ACTION_TYPE) {
      return reply.code(404).send({ error: 'Job not found' })
    }

    // Adapt the BulkActionJob row to the legacy in-memory shape the
    // existing /listings client polls for. Keeps the frontend
    // unchanged across the H-5 migration. actionPayload is Prisma
    // JsonValue so we cast through unknown — runtime shape is enforced
    // by the writer at job creation time (this route is the only source
    // of LISTING_BULK_ACTION rows).
    const payload =
      (job.actionPayload as unknown as ListingBulkActionPayload | null) ?? {
        action: 'unknown',
        listingIds: [],
      }
    const errorLog = Array.isArray(job.errorLog) ? job.errorLog : []
    return {
      id: job.id,
      action: payload.action,
      total: job.totalItems,
      processed: job.processedItems + job.failedItems,
      succeeded: job.processedItems,
      failed: job.failedItems,
      errors: errorLog,
      // The listings a set price or a follow / unfollow master changed: what an Undo (action "undo") puts back.
      changed: [...bulkPriceChangesOf(job.rollbackData), ...bulkFollowChangesOf(job.rollbackData).map((c) => c.listingId)],
      status: job.status,
      createdAt: job.createdAt.getTime(),
      updatedAt: job.updatedAt.getTime(),
    }
  })

  // IN.2 — POST /api/listings/cascade
  // Pushes field values from one product's ChannelListing to all sibling
  // variants (same parentId) on the same channel + marketplace.
  //
  // dryRun=true returns the affected count + preview without writing.
  // On a real run:
  //   • Upserts ChannelListing for each sibling
  //   • Sets followMaster*=false for pushed fields (explicit override)
  //   • Enqueues OutboundSyncQueue entries for price/qty changes
  //   • Emits a single CASCADE_APPLIED ProductEvent on the parent
  fastify.post<{
    Body: {
      sourceProductId: string
      channel: string
      marketplace: string
      fields: string[]
      dryRun?: boolean
    }
  }>('/listings/cascade', async (request, reply) => {
    try {
      const { sourceProductId, channel, marketplace, fields, dryRun = false } = request.body

      if (!sourceProductId || !channel || !marketplace || !fields?.length) {
        return reply.code(400).send({ error: 'sourceProductId, channel, marketplace, and fields are required' })
      }

      const SUPPORTED_FIELDS = new Set(['price', 'title', 'description', 'quantity', 'bulletPoints'])
      const validFields = fields.filter((f) => SUPPORTED_FIELDS.has(f))
      if (validFields.length === 0) {
        return reply.code(400).send({ error: 'No supported fields: price, title, description, quantity, bulletPoints' })
      }

      // Source product — must have a parent to have siblings
      const source = await prisma.product.findUnique({
        where: { id: sourceProductId },
        select: { id: true, parentId: true, sku: true },
      })
      if (!source) return reply.code(404).send({ error: 'Source product not found' })
      if (!source.parentId) {
        return reply.send({ affected: 0, preview: [], note: 'Product has no parent — no siblings to cascade to' })
      }

      // Source listing — get the values to push
      const sourceListing = await prisma.channelListing.findFirst({
        where: { productId: source.id, channel: channel.toUpperCase(), marketplace: marketplace.toUpperCase() },
        select: { translations: true,
          price: true, title: true, description: true,
          quantity: true, bulletPointsOverride: true, channelConnectionId: true,
        },
      })
      if (!sourceListing) {
        return reply.send({ affected: 0, preview: [], note: 'Source listing not found for this channel/marketplace' })
      }

      // Build value map for the requested fields
      const valueMap: Record<string, unknown> = {}
      if (validFields.includes('price') && sourceListing.price != null) {
        valueMap.price = Number(sourceListing.price)
      }
      if (validFields.includes('title') && sourceListing.title != null) {
        valueMap.title = sourceListing.title
      }
      if (validFields.includes('description') && sourceListing.description != null) {
        valueMap.description = sourceListing.description
      }
      if (validFields.includes('quantity') && sourceListing.quantity != null) {
        valueMap.quantity = sourceListing.quantity
      }
      if (validFields.includes('bulletPoints') && sourceListing.bulletPointsOverride?.length) {
        valueMap.bulletPoints = sourceListing.bulletPointsOverride
      }

      if (Object.keys(valueMap).length === 0) {
        return reply.send({ affected: 0, preview: [], note: 'Source listing has no values for the requested fields' })
      }

      // Find sibling products
      const siblings = await prisma.product.findMany({
        where: { parentId: source.parentId, id: { not: source.id }, deletedAt: null },
        select: { id: true, sku: true },
      })

      if (dryRun || siblings.length === 0) {
        return reply.send({
          affected: siblings.length,
          preview: siblings.map((s) => ({ productId: s.id, sku: s.sku, changes: valueMap })),
        })
      }

      // Apply to each sibling
      const mp = marketplace.toUpperCase()
      const ch = channel.toUpperCase()
      const region = mp === 'UK' ? 'GB' : mp
      const results: Array<{ productId: string; sku: string }> = []
      // Step 7 — a sibling the draft rule cannot start a listing for (market or account no longer active) is reported.
      const skipped: Array<{ productId: string; sku: string; reason: string }> = []

      for (const sibling of siblings) {
        const existing = await prisma.channelListing.findFirst({
          where: { productId: sibling.id, channel: ch, marketplace: mp },
          select: { translations: true, id: true, price: true, quantity: true, listingStatus: true, isPublished: true, externalListingId: true },
        })

        // Build update — field values + mark followMaster=false for each pushed field
        const updateData: Record<string, unknown> = {}
        if ('title' in valueMap) { updateData.title = valueMap.title; updateData.followMasterTitle = false }
        if ('description' in valueMap) { updateData.description = valueMap.description; updateData.followMasterDescription = false }
        if ('quantity' in valueMap) { updateData.quantity = valueMap.quantity; updateData.followMasterQuantity = false }
        if ('bulletPoints' in valueMap) { updateData.bulletPointsOverride = valueMap.bulletPoints; updateData.followMasterBulletPoints = false }

        let listingId: string
        const prevQty = existing?.quantity ?? null

        // Step 7 — a sibling with no listing here gets an inert Nexus draft from the one draft rule, on the source
        // listing's account (none recorded: the channel's primary), and the cascaded values are written onto it.
        // A still-draft is not on the channel: nothing is queued or sent for it.
        let stillDraft: boolean
        if (existing) {
          listingId = existing.id
          stillDraft = isStillDraftListing(existing)
        } else {
          try {
            const [draft] = await ensureDraftListingsInTransaction({ channel: ch, market: mp, accountId: sourceListing.channelConnectionId, productIds: [sibling.id] })
            listingId = draft.id
          } catch (error) {
            if (!(error instanceof DraftListingError || error instanceof AmbiguousConnectionError)) throw error
            skipped.push({ productId: sibling.id, sku: sibling.sku, reason: error.message })
            continue
          }
          stillDraft = true
        }
        if (Object.keys(updateData).length) await prisma.channelListing.update({ where: { id: listingId }, data: updateData as any })
        // The price goes through the ONE price door: both price columns, the floor and the ceiling, the history, the 30
        // seconds to undo, and one row to send. Here stood a row of its own that knew none of these.
        if (typeof valueMap.price === 'number') {
          const [written] = (await writeChannelPrices({
            targets: [{ listingId, price: valueMap.price, unguardedReason: 'copy-to-sizes' }], actor: sessionActor(request) ?? 'cascade', source: 'MANUAL_OVERRIDE', reason: `Copied from ${source.sku}`,
          })).results
          if (written?.outcome === 'refused') {
            skipped.push({ productId: sibling.id, sku: sibling.sku, reason: written.reason ?? 'The price was not changed.' })
            if (validFields.length === 1) continue
          }
        }
        if (!stillDraft && 'quantity' in valueMap && valueMap.quantity != null && prevQty !== valueMap.quantity) {
          const qRow = await createOutboundRow(prisma, {
            select: { id: true, productId: true, syncType: true, holdUntil: true },
            data: {
              channelListingId: listingId,
              targetChannel: ch as any,
              targetRegion: region,
              syncStatus: 'PENDING' as any,
              syncType: 'QUANTITY_UPDATE',
              holdUntil: null,
              payload: { quantity: valueMap.quantity, source: 'CASCADE' },
            } as any,
          })
          void fireOutboundJobs([qRow], { source: 'CASCADE' })
        }

        results.push({ productId: sibling.id, sku: sibling.sku })
      }

      // Single CASCADE event on the parent product
      void productEventService.emit({
        aggregateId: source.parentId,
        aggregateType: 'Product',
        eventType: 'PRODUCT_UPDATED',
        data: {
          cascaded: true,
          fields: validFields,
          sourceProductId: source.id,
          sourceSku: source.sku,
          values: valueMap,
          affectedCount: results.length,
        },
        metadata: {
          source: 'OPERATOR',
          ip: request.ip ?? undefined,
        },
      })

      return reply.send({ affected: results.length, preview: results, ...(skipped.length ? { skipped } : {}) })
    } catch (err: any) {
      fastify.log.error({ err }, '[listings/cascade] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })
}
