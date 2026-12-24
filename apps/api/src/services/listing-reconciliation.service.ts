import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * Listing Reconciliation Service (Phase RECON)
 *
 * Pulls every active listing from a channel (Amazon IT by default, eBay soon),
 * matches each to a Nexus Product/Variation by SKU → ASIN → GTIN, and writes
 * results to ListingReconciliation. Operator reviews each row in the UI before
 * Nexus writes externalListingId back to ChannelListing.
 *
 * Matching priority:
 *   1. SKU exact match against ProductVariation.sku (confidence 1.0, method SKU)
 *   2. SKU exact match against Product.sku         (confidence 0.95, method PARENT_SKU)
 *   3. ASIN match against Product.amazonAsin        (confidence 0.85, method ASIN)
 *   4. ASIN match against ChannelListing.externalListingId (0.80, method ASIN)
 *   5. No match → UNMATCHED (confidence 0)
 *
 * Re-running is idempotent: upsert on (channel, marketplace, externalSku).
 * Previously CONFIRMED rows are never overwritten (preserves operator decisions).
 */

import type { Prisma } from '@prisma/client'
import { ebaySend } from './gateway/ebay.js'
import prisma from '../db.js'
import {
  AmazonService,
  AMAZON_MARKETPLACE_CODE_TO_ID,
  XAVIA_ACTIVE_MARKETPLACES,
} from './marketplaces/amazon.service.js'
import { ebayAuthService } from './ebay-auth.service.js'
import { logger } from '../utils/logger.js'
import { listActiveConnections, primaryConnectionIds, tryResolveConnection } from './connection-resolver.service.js'
import { whereCoordinate, type ListingCoordinate } from '../lib/listing-coordinate.js'
import { recordLiveListings, sendHeldPricesAfterGoLive, type RecordedLiveListing } from './pim/live-listing.service.js'
import { isOnMediaPlan } from './images/media-plan-switch.js'
import { mergeCategoryAttributes } from './pim/category-attributes-write.js'

export type ReconChannel = 'AMAZON' | 'EBAY'
export type ReconStatus = 'PENDING' | 'CONFIRMED' | 'CONFLICT' | 'CREATE_NEW' | 'IGNORE'
export type MatchMethod = 'SKU' | 'PARENT_SKU' | 'ASIN' | 'GTIN' | 'MANUAL' | 'UNMATCHED'

export interface ReconRunSummary {
  runId: string
  channel: ReconChannel
  marketplace: string
  totalDiscovered: number
  matched: number
  unmatched: number
  skipped: number // rows that were already CONFIRMED — not re-evaluated
  durationMs: number
  fetchMethod?: 'report' | 'listings-api' | 'empty' // how the catalog was fetched
  enriched?: number // products updated with full Amazon listing data
}

interface MatchResult {
  matchedProductId: string | null
  matchedVariationId: string | null
  matchMethod: MatchMethod
  matchConfidence: number
}

async function matchBySku(
  skus: string[]
): Promise<Map<string, { productId: string; variationId: string | null; isVariation: boolean }>> {
  const result = new Map<string, { productId: string; variationId: string | null; isVariation: boolean }>()

  if (skus.length === 0) return result

  const [variations, products] = await Promise.all([
    prisma.productVariation.findMany({
      where: { sku: { in: skus } },
      select: { id: true, sku: true, productId: true },
    }),
    prisma.product.findMany({
      where: { sku: { in: skus } },
      select: { id: true, sku: true },
    }),
  ])

  for (const v of variations) {
    result.set(v.sku, { productId: v.productId, variationId: v.id, isVariation: true })
  }
  // Product-level SKU only if no variation matched
  for (const p of products) {
    if (!result.has(p.sku)) {
      result.set(p.sku, { productId: p.id, variationId: null, isVariation: false })
    }
  }

  return result
}

async function matchByAsin(
  asins: string[]
): Promise<Map<string, string>> {
  // Returns asin → productId
  const result = new Map<string, string>()
  if (asins.length === 0) return result

  const [byProductField, byListing] = await Promise.all([
    prisma.product.findMany({
      where: { amazonAsin: { in: asins } },
      select: { id: true, amazonAsin: true },
    }),
    prisma.channelListing.findMany({
      where: {
        channel: 'AMAZON',
        externalListingId: { in: asins },
      },
      select: { productId: true, externalListingId: true },
    }),
  ])

  for (const p of byProductField) {
    if (p.amazonAsin) result.set(p.amazonAsin, p.id)
  }
  for (const cl of byListing) {
    if (cl.externalListingId && !result.has(cl.externalListingId)) {
      result.set(cl.externalListingId, cl.productId)
    }
  }

  return result
}

function resolveMatch(
  sku: string,
  asin: string | null,
  skuMap: Map<string, { productId: string; variationId: string | null; isVariation: boolean }>,
  asinMap: Map<string, string>
): MatchResult {
  const bySkuExact = skuMap.get(sku)
  if (bySkuExact) {
    return {
      matchedProductId: bySkuExact.productId,
      matchedVariationId: bySkuExact.variationId,
      matchMethod: bySkuExact.isVariation ? 'SKU' : 'PARENT_SKU',
      matchConfidence: bySkuExact.isVariation ? 1.0 : 0.95,
    }
  }

  if (asin) {
    const byAsin = asinMap.get(asin)
    if (byAsin) {
      return {
        matchedProductId: byAsin,
        matchedVariationId: null,
        matchMethod: 'ASIN',
        matchConfidence: 0.85,
      }
    }
  }

  return {
    matchedProductId: null,
    matchedVariationId: null,
    matchMethod: 'UNMATCHED',
    matchConfidence: 0,
  }
}

/**
 * Fetch full Amazon listing data for a single SKU and write it into
 * Product + ProductVariation + ProductImage.
 *
 * Maps:
 *   Product.name              ← listing title
 *   Product.description       ← product_description attribute (HTML)
 *   Product.bulletPoints      ← bullet_point attributes
 *   Product.keywords          ← generic_keyword / search_terms
 *   Product.brand             ← brand (summaries or attribute)
 *   Product.manufacturer      ← manufacturer attribute
 *   Product.ean / .upc        ← identifiers
 *   Product.weightValue/Unit  ← item_package_weight attribute
 *   Product.dimL/W/H/Unit     ← item_package_dimensions attribute
 *   Product.categoryAttributes← full raw Amazon attributes JSON (every
 *                                field Amazon returns, verbatim)
 *   ProductVariation.price    ← offer price for the child SKU
 *   ProductVariation.ean/upc  ← child-level identifiers
 *   ProductImage              ← all images (MAIN + ALTs); existing
 *                                Amazon-sourced images are replaced
 */
export async function enrichProductFromAmazon(
  sku: string,
  mpId: string,
  amazonService: AmazonService,
  skuMap: Map<string, { productId: string; variationId: string | null; isVariation: boolean }>,
  asinMap: Map<string, string>,
): Promise<void> {
  const match = skuMap.get(sku)
  if (!match) return

  const details = await amazonService.fetchProductDetails(sku, mpId)

  // ── Product update ─────────────────────────────────────────────────────
  // Only set fields that Amazon actually returned — don't blank out
  // existing data if Amazon returned nothing for a field.
  const productUpdate: Record<string, unknown> = {}
  if (details.title) productUpdate.name = details.title
  if (details.description) productUpdate.description = details.description
  if (details.bulletPoints.length > 0) productUpdate.bulletPoints = details.bulletPoints
  if (details.keywords.length > 0) productUpdate.keywords = details.keywords
  if (details.brand) productUpdate.brand = details.brand
  if (details.manufacturer) productUpdate.manufacturer = details.manufacturer
  if (details.ean) productUpdate.ean = details.ean
  if (details.upc) productUpdate.upc = details.upc
  if (details.weightValue != null) productUpdate.weightValue = details.weightValue
  if (details.weightUnit) productUpdate.weightUnit = details.weightUnit
  if (details.dimLength != null) productUpdate.dimLength = details.dimLength
  if (details.dimWidth != null) productUpdate.dimWidth = details.dimWidth
  if (details.dimHeight != null) productUpdate.dimHeight = details.dimHeight
  if (details.dimUnit) productUpdate.dimUnit = details.dimUnit

  // Raw Amazon attributes — stored as-is so nothing is lost.
  // Keys like bullet_point, color, size, material, apparel_size_system,
  // outer_material, gender, closure_type, etc. are all preserved.
  // Step 2.6b (R-23) — MERGED into the stored bag: replacing it deleted `variations`, the one store
  // for a variant's size and colour, and every attribute Amazon did not return.
  const rawAttributes = Object.keys(details.rawAttributes).length > 0 ? details.rawAttributes : null

  if (Object.keys(productUpdate).length > 0 || rawAttributes) {
    await prisma.$transaction(async (tx) => {
      if (Object.keys(productUpdate).length > 0) await tx.product.update({ where: { id: match.productId }, data: productUpdate as any })
      if (rawAttributes) await mergeCategoryAttributes(tx, match.productId, rawAttributes)
    })
  }

  // ── ProductVariation update (price + identifiers) ──────────────────────
  if (match.variationId && (details.price != null || details.ean || details.upc)) {
    const varUpdate: Record<string, unknown> = {}
    if (details.price != null) varUpdate.price = details.price
    if (details.ean) varUpdate.ean = details.ean
    if (details.upc) varUpdate.upc = details.upc
    if (details.ean || details.upc) varUpdate.gtin = details.ean ?? details.upc

    await prisma.productVariation.update({
      where: { id: match.variationId },
      data: varUpdate as any,
    })
  }

  // ── ProductImage upsert ────────────────────────────────────────────────
  // Replace existing Amazon-sourced images (identified by amazon.com in URL)
  // but preserve Cloudinary / manually-uploaded images (publicId set).
  // A family on the photo plan is left alone: its photos live on the Media page, and a replaced row the plan points at
  // would break it (2026-09-28).
  if (details.images.length > 0 && !(await isOnMediaPlan(match.productId))) {
    await prisma.productImage.deleteMany({
      where: {
        productId: match.productId,
        publicId: null,
        url: { contains: 'amazon.com' },
      },
    })

    await prisma.productImage.createMany({
      data: details.images
        .filter(img => !!img.url)
        .map((img, idx) => ({
          productId: match.productId,
          url: img.url,
          alt: img.alt ?? null,
          type: img.type,
          sortOrder: idx,
        })),
      skipDuplicates: true,
    })
  }
}

export async function runAmazonReconciliation(
  marketplace: string = 'IT'
): Promise<ReconRunSummary> {
  const t0 = Date.now()
  const runId = `AMAZON-${marketplace}-${Date.now()}`

  logger.info('[recon] Starting Amazon reconciliation', { marketplace, runId })

  const amazonService = new AmazonService()
  if (!await amazonService.isConfigured()) {
    throw new Error('Connect or verify your Amazon Seller account in Settings → Channels.')
  }

  // Resolve the SP-API marketplace ID from the 2-letter code
  const mpId = AMAZON_MARKETPLACE_CODE_TO_ID[marketplace] ?? process.env.AMAZON_MARKETPLACE_ID ?? 'APJ6JRA9NG5V4'

  // ── Step 1: Try the merchant listings report (fast, full data) ────────
  // This requires the seller to be actively registered on the marketplace.
  // For Pan-EU FBA accounts, IT and DE typically work; FR/ES/UK may return
  // 0 rows because the seller is listed there via replication, not direct reg.
  let fetchMethod: ReconRunSummary['fetchMethod'] = 'report'
  let catalog = await amazonService.fetchActiveCatalog(mpId).catch(err => {
    logger.warn('[recon] Report API failed, will try Listings Items fallback', { marketplace, error: err instanceof Error ? err.message : String(err) })
    fetchMethod = 'listings-api'
    return [] as typeof catalog
  })

  logger.info('[recon] Report catalog fetched', { count: catalog.length, marketplace, mpId, runId })

  // ── Step 2: If report returned 0, fall back to Listings Items API ────
  // Uses all known SKUs from any previously-reconciled marketplace (usually IT)
  // and calls getListingsItem per SKU for this marketplace. Works regardless
  // of direct marketplace registration — only requires active listings via FBA.
  if (catalog.length === 0) {
    fetchMethod = 'listings-api'
    logger.info('[recon] Report returned 0 rows — trying Listings Items API fallback', { marketplace })

    // Prefer previously-reconciled SKUs; on a fresh install fall back to
    // all Product.sku values in the DB so the first run can bootstrap.
    const reconSkus = await prisma.listingReconciliation.findMany({
      where: { channel: 'AMAZON' },
      select: { externalSku: true },
      distinct: ['externalSku'],
    })

    let skus: string[]
    if (reconSkus.length > 0) {
      skus = reconSkus.map(r => r.externalSku)
    } else {
      logger.info('[recon] No prior reconciliation — using Product SKUs from DB as fallback', { marketplace })
      const products = await prisma.product.findMany({
        where: { deletedAt: null },
        select: { sku: true },
        take: 2000,
      })
      skus = products.map(p => p.sku).filter(Boolean)
    }

    if (skus.length === 0) {
      logger.info('[recon] No SKUs available for fallback — add products first', { marketplace })
      return { runId, channel: 'AMAZON', marketplace, totalDiscovered: 0, matched: 0, unmatched: 0, skipped: 0, durationMs: Date.now() - t0, fetchMethod: 'empty' as const }
    }
    logger.info('[recon] Listings Items fallback: checking SKUs', { count: skus.length, marketplace })

    catalog = await amazonService.fetchCatalogViaListingsItems(skus, mpId)
    logger.info('[recon] Listings Items fallback complete', { found: catalog.length, checked: skus.length, marketplace })

    if (catalog.length === 0) {
      logger.info('[recon] No listings found via either method', { marketplace })
      return { runId, channel: 'AMAZON', marketplace, totalDiscovered: 0, matched: 0, unmatched: 0, skipped: 0, durationMs: Date.now() - t0, fetchMethod: 'empty' as const }
    }
  }

  // Find rows already CONFIRMED — skip re-evaluation to preserve operator decisions
  const existingConfirmed = await prisma.listingReconciliation.findMany({
    where: { channel: 'AMAZON', marketplace, reconciliationStatus: 'CONFIRMED' },
    select: { externalSku: true },
  })
  const confirmedSkus = new Set(existingConfirmed.map(r => r.externalSku))

  const toProcess = catalog.filter(item => !confirmedSkus.has(item.sku))
  const skipped = catalog.length - toProcess.length

  // Bulk match lookups
  const skus = toProcess.map(item => item.sku)
  const asins = [...new Set(toProcess.map(item => item.asin).filter(Boolean) as string[])]

  const [skuMap, asinMap] = await Promise.all([
    matchBySku(skus),
    matchByAsin(asins),
  ])

  // Build upsert payloads
  let matched = 0
  let unmatched = 0

  const ops = toProcess.map(item => {
    const match = resolveMatch(item.sku, item.asin, skuMap, asinMap)
    if (match.matchedProductId) matched++; else unmatched++

    return prisma.listingReconciliation.upsert({
      where: {
        channel_marketplace_externalSku: workspaceKey({
          channel: 'AMAZON',
          marketplace,
          externalSku: item.sku,
        }),
      },
      create: {
        channel: 'AMAZON',
        marketplace,
        externalSku: item.sku,
        externalListingId: item.asin || null,
        parentAsin: item.parentAsin || null,
        title: item.title || null,
        channelPrice: item.price ? item.price : null,
        channelQuantity: item.quantity ?? null,
        channelStatus: item.status || null,
        matchedProductId: match.matchedProductId,
        matchedVariationId: match.matchedVariationId,
        matchMethod: match.matchMethod,
        matchConfidence: match.matchConfidence,
        reconciliationStatus: 'PENDING',
        runId,
      },
      update: {
        // Refresh channel data + re-run match, but keep operator fields
        externalListingId: item.asin || null,
        parentAsin: item.parentAsin || null,
        title: item.title || null,
        channelPrice: item.price ? item.price : null,
        channelQuantity: item.quantity ?? null,
        channelStatus: item.status || null,
        matchedProductId: match.matchedProductId,
        matchedVariationId: match.matchedVariationId,
        matchMethod: match.matchMethod,
        matchConfidence: match.matchConfidence,
        runId,
        // Do NOT reset reconciliationStatus (preserve CONFLICT / IGNORE decisions)
      },
    })
  })

  // Execute in batches of 50 to avoid overwhelming the DB connection pool
  const BATCH = 50
  for (let i = 0; i < ops.length; i += BATCH) {
    await prisma.$transaction(ops.slice(i, i + BATCH))
  }

  // ── Enrich matched products with full Amazon listing data ─────────────
  // For every matched product, call fetchProductDetails to pull bullets,
  // description, images, dimensions, EAN/UPC, raw attributes, and write
  // them directly to Product + ProductVariation + ProductImage.
  // Runs sequentially; SP client's auto_request_throttled handles rate limits.
  // Deduplicated by productId so a product with 8 size variations is only
  // enriched once (parent data is the same for all children).
  let enriched = 0
  const seenProductIds = new Set<string>()
  const enrichQueue: Array<{ sku: string }> = []

  for (const item of toProcess) {
    const m = skuMap.get(item.sku) ?? null
    if (!m) continue
    if (seenProductIds.has(m.productId)) continue
    seenProductIds.add(m.productId)
    enrichQueue.push({ sku: item.sku })
  }

  logger.info('[recon] Starting enrichment', { count: enrichQueue.length, marketplace })

  for (const { sku } of enrichQueue) {
    try {
      await enrichProductFromAmazon(sku, mpId, amazonService, skuMap, asinMap)
      enriched++
    } catch (err) {
      logger.warn('[recon] Enrichment failed', { sku, error: err instanceof Error ? err.message : String(err) })
    }
  }

  logger.info('[recon] Enrichment complete', { enriched, total: enrichQueue.length, marketplace })

  const summary: ReconRunSummary = {
    runId,
    channel: 'AMAZON',
    marketplace,
    totalDiscovered: catalog.length,
    matched,
    unmatched,
    skipped,
    durationMs: Date.now() - t0,
    fetchMethod,
    enriched,
  }

  logger.info('[recon] Amazon reconciliation complete', summary)
  return summary
}

/**
 * The listing each row is about, for a confirm that does not name one (2026-12-24: the page never did, and every
 * Confirm failed with LISTING_COORDINATE_MISSING_LEVEL). A row does not record its account; the run that wrote it read
 * the channel's PRIMARY account (`runEbayReconciliation`, `AmazonService`), so that account is the answer — unless the
 * product already has a listing here with the very id the channel reported: then it is that listing, on its account and
 * its alias. A row that cannot be confirmed (no product, no channel id) has no entry; `confirmReconRow` says why.
 */
export async function reconCoordinates(ids: readonly string[]): Promise<Record<string, ListingCoordinate>> {
  const rows = (await prisma.listingReconciliation.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, channel: true, marketplace: true, matchedProductId: true, externalListingId: true, parentAsin: true },
  })).filter((row) => row.matchedProductId && row.externalListingId)
  if (rows.length === 0) return {}
  const channels = [...new Set(rows.map((row) => row.channel))]
  const [primary, active, listings] = await Promise.all([
    primaryConnectionIds(channels),
    Promise.all(channels.map((channel) => listActiveConnections(channel))),
    prisma.channelListing.findMany({
      where: { productId: { in: [...new Set(rows.map((row) => row.matchedProductId!))] }, channel: { in: channels }, channelConnectionId: { not: null }, externalListingId: { not: null } },
      select: { productId: true, channel: true, marketplace: true, channelConnectionId: true, aliasKey: true, externalListingId: true },
    }),
  ])
  const usable = new Set(active.flat().map((account) => account.id))
  return Object.fromEntries(rows.map((row) => {
    const known = listings.filter((listing) => listing.productId === row.matchedProductId && listing.channel === row.channel && listing.marketplace === row.marketplace
      && usable.has(listing.channelConnectionId!) && [row.externalListingId, row.parentAsin].includes(listing.externalListingId))
    const main = primary.get(row.channel) ?? null
    const listing = known.find((candidate) => candidate.channelConnectionId === main) ?? known[0]
    return [row.id, {
      productId: row.matchedProductId!, channel: row.channel, marketplace: row.marketplace,
      channelConnectionId: listing?.channelConnectionId ?? main, aliasKey: listing?.aliasKey ?? '',
    }]
  }))
}

/** The rows "Confirm all high-confidence" confirms: waiting, matched by the SKU itself, with the channel's id. */
export function highConfidenceWhere(channel: string, marketplace?: string | null, minConfidence = 0.95): Prisma.ListingReconciliationWhereInput {
  return {
    channel, reconciliationStatus: 'PENDING', matchConfidence: { gte: minConfidence }, matchedProductId: { not: null }, externalListingId: { not: null },
    ...(marketplace && marketplace !== 'ALL' ? { marketplace } : {}),
  }
}

/**
 * Confirm a reconciliation row: write externalListingId + ASIN to the
 * matching ChannelListing (upsert if not found), then mark row CONFIRMED.
 * Without a coordinate, the listing is the one `reconCoordinates` finds.
 */
export async function confirmReconRow(id: string, reviewedBy: string, named?: ListingCoordinate): Promise<void> {
  const row = await prisma.listingReconciliation.findUniqueOrThrow({ where: { id } })

  if (!row.matchedProductId) {
    throw new Error('RECON_UNMATCHED: this row has no product. Link it to one first.')
  }
  if (!row.externalListingId) {
    throw new Error('RECON_NO_CHANNEL_ID: the channel gave no listing id for this row. Run the reconciliation again.')
  }
  const coordinate = named ?? (await reconCoordinates([id]))[id]
  const where = whereCoordinate(coordinate)

  if (coordinate.productId !== row.matchedProductId || coordinate.channel !== row.channel || coordinate.marketplace !== row.marketplace) {
    throw new Error('RECON_COORDINATE_MISMATCH: this row is about another listing. Load the page again.')
  }

  // ── Determine whether this is a variation child or standalone ──────────
  //
  // The merchant listings report returns child/variation SKUs. Each row has:
  //   externalListingId = child ASIN (buyable, e.g. GALE jacket size L)
  //   parentAsin        = parent ASIN (non-buyable variation group)
  //   matchedVariationId = ProductVariation.id (when SKU matched a variation)
  //
  // Correct mapping:
  //   ChannelListing.externalListingId → parentAsin (the variation group)
  //   VariantChannelListing.channelProductId → child ASIN (per-size)
  //
  // For standalone products (no parentAsin, no variation), the child ASIN IS
  // the listing identifier and goes directly on ChannelListing.

  const isVariationChild = !!(row.parentAsin && row.matchedVariationId)
  const listingAsin = isVariationChild
    ? row.parentAsin!          // parent ASIN → ChannelListing
    : row.externalListingId    // standalone ASIN → ChannelListing

  const reconConn = coordinate.channelConnectionId
  // The legacy variation model cannot express aliases or nullable unique inputs.
  if (isVariationChild && (coordinate.aliasKey !== '' || reconConn === null)) throw new Error('RECON_VARIATION_COORDINATE_UNSUPPORTED: a size cannot be confirmed on a second listing of its product.')

  let wentLive: RecordedLiveListing[] = []
  await prisma.$transaction(async (tx) => {
    const existing = await tx.channelListing.findFirst({ where })
    // PR.1 recreate guard lands with the identity schema. Until then never
    // turn a deliberately ended coordinate ACTIVE through reconciliation.
    if (existing?.listingStatus === 'ENDED' || ['ENDED', 'DISCONTINUED', 'RELEASED'].includes((existing as any)?.presenceIntent)) {
      throw new Error('RECON_RECREATE_REQUIRED: this listing was ended in Nexus. List it again from the product studio.')
    }
    // Step 7 — the one live-listing rule: an account is required (the channel reported this listing on one),
    // the row is published and ACTIVE, and a still-draft loses its pause. An existing row and a new one take the
    // same ids: the listing ASIN and its parent. A DIFFERENT stored ASIN is never replaced by a confirm: it is
    // refused so the operator sees it. (Until 2026-12-24 an existing row was offered the parent ASIN as its own
    // id: a size that already held its right ASIN was refused, and a draft without a parent went live with no id.)
    if (reconConn === null) throw new Error('RECON_ACCOUNT_REQUIRED: this channel has no connected account. Connect it first.')
    const [recorded] = wentLive = await recordLiveListings(tx, {
      channel: coordinate.channel, market: coordinate.marketplace, accountId: reconConn, aliasKey: coordinate.aliasKey,
      rows: [{
        productId: coordinate.productId,
        listingStatus: 'ACTIVE',
        externalListingId: listingAsin,
        ...(row.parentAsin ? { externalParentId: row.parentAsin } : {}),
        ...(existing ? {} : { createFields: { title: row.title ?? undefined, price: row.channelPrice ?? undefined, masterQuantity: row.channelQuantity ?? undefined } }),
        // The status and intent this confirm was decided on must still hold when the row is written.
        ...(existing ? { guard: { listingStatus: existing.listingStatus, ...('presenceIntent' in existing ? { presenceIntent: (existing as any).presenceIntent } : {}) } } : {}),
      }],
    })
    const kept = recorded.keptExternalListingId ?? recorded.keptExternalParentId
    if (kept) throw new Error(`RECON_ASIN_CONFLICT: this listing is linked to ${kept.stored}, not ${kept.offered}. Re-link it before confirming.`)

    // ── 2. Upsert VariantChannelListing (per-variation) ─────────────────
    // Only when this is a variation child with a known variation ID.
    // Stores the child ASIN + per-size price & qty. Upserts on the
    // @@unique([variantId, channel, marketplace]) constraint.
    if (isVariationChild) {
      await tx.variantChannelListing.upsert({
        where: {
          variantId_channel_marketplace: workspaceKey({
            variantId: row.matchedVariationId!,
            channel: row.channel,
            marketplace: row.marketplace,
            channelConnectionId: reconConn,
          }),
        },
        create: {
          variantId: row.matchedVariationId!,
          channel: row.channel,
          marketplace: row.marketplace,
          channelConnectionId: reconConn,
          channelSku: row.externalSku,
          channelProductId: row.externalListingId,  // child ASIN
          channelPrice: row.channelPrice ?? 0,
          channelQuantity: row.channelQuantity ?? 0,
          listingStatus: 'ACTIVE',
        },
        update: {
          channelProductId: row.externalListingId,
          channelSku: row.externalSku,
          channelPrice: row.channelPrice ?? 0,
          channelQuantity: row.channelQuantity ?? 0,
          listingStatus: 'ACTIVE',
          lastSyncedAt: new Date(),
        },
      })
    }

    // ── 3. Mark the reconciliation row as CONFIRMED ───────────────────────
    await tx.listingReconciliation.update({
      where: { id },
      data: {
        reconciliationStatus: 'CONFIRMED',
        reviewedBy,
        reviewedAt: new Date(),
        importedAt: new Date(),
      },
    })
  })
  // Round 6 — a still-draft this confirm made live: its held price changes are sent once, now that it is committed.
  await sendHeldPricesAfterGoLive(wentLive, reviewedBy)
}

/**
 * Manually link a row to a specific product (overrides auto-match).
 */
export async function linkReconRow(
  id: string,
  productId: string,
  variationId: string | null,
  reviewedBy: string
): Promise<void> {
  // Verify the product exists
  await prisma.product.findUniqueOrThrow({ where: { id: productId } })

  await prisma.listingReconciliation.update({
    where: { id },
    data: {
      matchedProductId: productId,
      matchedVariationId: variationId,
      matchMethod: 'MANUAL',
      matchConfidence: 1.0,
      reconciliationStatus: 'PENDING', // awaits confirmation
      reviewedBy,
      reviewedAt: new Date(),
    },
  })
}

export async function setReconRowStatus(
  id: string,
  status: ReconStatus,
  reviewedBy: string,
  notes?: string
): Promise<void> {
  await prisma.listingReconciliation.update({
    where: { id },
    data: {
      reconciliationStatus: status,
      reviewedBy,
      reviewedAt: new Date(),
      conflictNotes: notes ?? undefined,
    },
  })
}

export interface ReconListOptions {
  channel?: string
  marketplace?: string
  status?: string
  runId?: string
  page?: number
  pageSize?: number
}

export async function listReconRows(opts: ReconListOptions = {}) {
  const { channel, marketplace, status, runId, page = 1, pageSize = 50 } = opts
  const where: Record<string, unknown> = {}
  if (channel) where.channel = channel
  if (marketplace) where.marketplace = marketplace
  if (status) where.reconciliationStatus = status
  if (runId) where.runId = runId

  const [rows, total, highConfidence] = await Promise.all([
    prisma.listingReconciliation.findMany({
      where,
      orderBy: [{ matchConfidence: 'desc' }, { createdAt: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.listingReconciliation.count({ where }),
    // What "Confirm all high-confidence" confirms: every page, not only the one on the screen.
    channel ? prisma.listingReconciliation.count({ where: highConfidenceWhere(channel, marketplace) }) : 0,
  ])

  // Attach product + variation names for UI display
  const productIds = [...new Set(rows.map(r => r.matchedProductId).filter(Boolean) as string[])]
  const variationIds = [...new Set(rows.map(r => r.matchedVariationId).filter(Boolean) as string[])]

  const [products, variations] = await Promise.all([
    productIds.length > 0
      ? prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, sku: true, name: true, variationTheme: true },
        })
      : Promise.resolve([]),
    variationIds.length > 0
      ? prisma.productVariation.findMany({
          where: { id: { in: variationIds } },
          select: { id: true, sku: true, variationAttributes: true },
        })
      : Promise.resolve([]),
  ])

  const productMap = new Map(products.map(p => [p.id, p]))
  const variationMap = new Map(variations.map(v => [v.id, v]))

  return {
    rows: rows.map(r => ({
      ...r,
      matchedProduct: r.matchedProductId ? productMap.get(r.matchedProductId) ?? null : null,
      matchedVariation: r.matchedVariationId ? variationMap.get(r.matchedVariationId) ?? null : null,
      isVariationChild: !!(r.parentAsin && r.matchedVariationId),
    })),
    total,
    highConfidence,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

export async function getReconStats(channel: string, marketplace: string) {
  const stats = await prisma.listingReconciliation.groupBy({
    by: ['reconciliationStatus'],
    where: { channel, marketplace },
    _count: { _all: true },
  })

  const byStatus: Record<string, number> = {}
  for (const s of stats) {
    byStatus[s.reconciliationStatus] = s._count._all
  }

  const byMethod = await prisma.listingReconciliation.groupBy({
    by: ['matchMethod'],
    where: { channel, marketplace },
    _count: { _all: true },
  })

  const matchMethods: Record<string, number> = {}
  for (const m of byMethod) {
    if (m.matchMethod) matchMethods[m.matchMethod] = m._count._all
  }

  return { byStatus, matchMethods, total: Object.values(byStatus).reduce((a, b) => a + b, 0) }
}

// ── eBay Reconciliation ───────────────────────────────────────────────────

interface EbayOffer {
  offerId: string
  sku: string
  listingId?: string
  status?: string
  pricingSummary?: { price?: { value?: string; currency?: string } }
  listingDescription?: string
  [key: string]: unknown
}

async function fetchAllEbayOffers(accessToken: string, marketplaceId: string, connectionId: string): Promise<EbayOffer[]> {
  const base = process.env.EBAY_API_BASE ?? 'https://api.ebay.com'
  const all: EbayOffer[] = []
  let offset = 0
  const limit = 200

  while (true) {
    const res = await ebaySend(connectionId,
      `${base}/sell/inventory/v1/offer?marketplace_id=${marketplaceId}&limit=${limit}&offset=${offset}`,
      { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } }
    )
    if (!res.ok) {
      const body = await res.text().catch(() => '(no body)')
      throw new Error(`eBay GET /offer failed: ${res.status} ${body}`)
    }
    const data: any = await res.json()
    const offers: EbayOffer[] = data.offers ?? []
    all.push(...offers)
    if (all.length >= (data.total ?? 0) || offers.length < limit) break
    offset += limit
  }

  return all
}

const EBAY_MARKETPLACE_ID_MAP: Record<string, string> = {
  IT: 'EBAY_IT',
  DE: 'EBAY_DE',
  FR: 'EBAY_FR',
  ES: 'EBAY_ES',
  UK: 'EBAY_GB',
}

export async function runEbayReconciliation(marketplace: string = 'IT'): Promise<ReconRunSummary> {
  const t0 = Date.now()
  const runId = `EBAY-${marketplace}-${Date.now()}`

  // Find the active eBay connection
  // MAP.3 — DECLARED. The argument is a marketplace, not an account.
  // 🔴 MAP.7: reconciliation is per account; sweep listActiveConnections.
  const connection = await tryResolveConnection({ channel: 'EBAY', primary: true })
  if (!connection) throw new Error('No active eBay ChannelConnection found')

  const accessToken = await ebayAuthService.getValidToken(connection.id)
  const ebayMarketplaceId = EBAY_MARKETPLACE_ID_MAP[marketplace] ?? `EBAY_${marketplace}`

  logger.info('[recon/ebay] Fetching offers', { marketplace, ebayMarketplaceId, runId })
  const offers = await fetchAllEbayOffers(accessToken, ebayMarketplaceId, connection.id)
  logger.info('[recon/ebay] Offers fetched', { count: offers.length, runId })

  if (offers.length === 0) {
    return { runId, channel: 'EBAY', marketplace, totalDiscovered: 0, matched: 0, unmatched: 0, skipped: 0, durationMs: Date.now() - t0 }
  }

  // Skip already-CONFIRMED rows
  const existingConfirmed = await prisma.listingReconciliation.findMany({
    where: { channel: 'EBAY', marketplace, reconciliationStatus: 'CONFIRMED' },
    select: { externalSku: true },
  })
  const confirmedSkus = new Set(existingConfirmed.map(r => r.externalSku))
  const toProcess = offers.filter(o => !confirmedSkus.has(o.sku))
  const skipped = offers.length - toProcess.length

  const skus = toProcess.map(o => o.sku)
  const skuMap = await matchBySku(skus)

  let matched = 0
  let unmatched = 0

  const ops = toProcess.map(offer => {
    const match = resolveMatch(offer.sku, null, skuMap, new Map())
    if (match.matchedProductId) matched++; else unmatched++

    const price = offer.pricingSummary?.price?.value ? parseFloat(offer.pricingSummary.price.value) : null

    return prisma.listingReconciliation.upsert({
      where: { channel_marketplace_externalSku: workspaceKey({ channel: 'EBAY', marketplace, externalSku: offer.sku }) },
      create: {
        channel: 'EBAY',
        marketplace,
        externalSku: offer.sku,
        externalListingId: offer.offerId,
        title: offer.listingDescription?.slice(0, 200) ?? null,
        channelPrice: price,
        channelStatus: offer.status ?? null,
        matchedProductId: match.matchedProductId,
        matchedVariationId: match.matchedVariationId,
        matchMethod: match.matchMethod,
        matchConfidence: match.matchConfidence,
        reconciliationStatus: 'PENDING',
        runId,
      },
      update: {
        externalListingId: offer.offerId,
        channelPrice: price,
        channelStatus: offer.status ?? null,
        matchedProductId: match.matchedProductId,
        matchedVariationId: match.matchedVariationId,
        matchMethod: match.matchMethod,
        matchConfidence: match.matchConfidence,
        runId,
      },
    })
  })

  const BATCH = 50
  for (let i = 0; i < ops.length; i += BATCH) {
    await prisma.$transaction(ops.slice(i, i + BATCH))
  }

  const summary: ReconRunSummary = { runId, channel: 'EBAY', marketplace, totalDiscovered: offers.length, matched, unmatched, skipped, durationMs: Date.now() - t0 }
  logger.info('[recon/ebay] Complete', summary)
  return summary
}

// ── All-markets reconciliation ────────────────────────────────────────────

export interface AllMarketsRunResult {
  channel: ReconChannel
  markets: ReconRunSummary[]
  totalDiscovered: number
  totalMatched: number
  totalUnmatched: number
  totalSkipped: number
  durationMs: number
  errors: Array<{ marketplace: string; error: string }>
}

/**
 * Run Amazon reconciliation for all active EU marketplaces sequentially.
 * Each market gets its own report (~5 min each). Errors in one market
 * don't abort the others — they're collected and returned.
 */
export async function runAmazonReconciliationAllMarkets(): Promise<AllMarketsRunResult> {
  const t0 = Date.now()
  const markets: ReconRunSummary[] = []
  const errors: Array<{ marketplace: string; error: string }> = []

  for (const marketplace of XAVIA_ACTIVE_MARKETPLACES) {
    try {
      logger.info('[recon/all] Starting market', { marketplace })
      const summary = await runAmazonReconciliation(marketplace)
      markets.push(summary)
      logger.info('[recon/all] Market complete', { marketplace, ...summary })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error('[recon/all] Market failed', { marketplace, error: msg })
      errors.push({ marketplace, error: msg })
    }
  }

  return {
    channel: 'AMAZON',
    markets,
    totalDiscovered: markets.reduce((s, m) => s + m.totalDiscovered, 0),
    totalMatched: markets.reduce((s, m) => s + m.matched, 0),
    totalUnmatched: markets.reduce((s, m) => s + m.unmatched, 0),
    totalSkipped: markets.reduce((s, m) => s + m.skipped, 0),
    durationMs: Date.now() - t0,
    errors,
  }
}

// ── Bulk actions ──────────────────────────────────────────────────────────

export interface BulkActionResult {
  succeeded: number
  failed: number
  errors: Array<{ id: string; error: string }>
}

/**
 * Confirm multiple reconciliation rows in one operation.
 * Rows without a matchedProductId or externalListingId are skipped with an error.
 */
export async function bulkConfirmReconRows(
  ids: string[],
  reviewedBy: string,
  named?: Record<string, ListingCoordinate>,
): Promise<BulkActionResult> {
  let succeeded = 0
  let failed = 0
  const errors: Array<{ id: string; error: string }> = []

  const coordinates = { ...(await reconCoordinates(ids)), ...named }

  // Ten products at a time; the rows of ONE product one after the other: its sizes share one listing, and two
  // confirms of it at once would refuse each other.
  const lanes = [...ids.reduce((map, id) => {
    const key = coordinates[id]?.productId ?? id
    return map.set(key, [...(map.get(key) ?? []), id])
  }, new Map<string, string[]>()).values()]
  const BATCH = 10
  for (let i = 0; i < lanes.length; i += BATCH) {
    await Promise.all(lanes.slice(i, i + BATCH).map(async (lane) => {
      for (const id of lane) {
        try {
          await confirmReconRow(id, reviewedBy, coordinates[id])
          succeeded++
        } catch (err) {
          failed++
          errors.push({ id, error: err instanceof Error ? err.message : String(err) })
        }
      }
    }))
  }

  return { succeeded, failed, errors }
}

/**
 * Set status on multiple rows at once (bulk IGNORE, CONFLICT, etc.).
 */
export async function bulkSetReconRowStatus(
  ids: string[],
  status: ReconStatus,
  reviewedBy: string,
  notes?: string,
): Promise<BulkActionResult> {
  try {
    const result = await prisma.listingReconciliation.updateMany({
      where: { id: { in: ids } },
      data: {
        reconciliationStatus: status,
        reviewedBy,
        reviewedAt: new Date(),
        conflictNotes: notes ?? undefined,
      },
    })
    return { succeeded: result.count, failed: 0, errors: [] }
  } catch (err) {
    return {
      succeeded: 0,
      failed: ids.length,
      errors: [{ id: 'bulk', error: err instanceof Error ? err.message : String(err) }],
    }
  }
}
