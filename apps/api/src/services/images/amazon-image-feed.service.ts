import { variationBag } from '../pim/shared-variation-values.js'
import { assertWriteAccountPerSku } from '../write-account-guard.js'
import { getAmazonSellerId } from '../../lib/amazon-sp-client.js'
import { amazonSpClient } from '../../lib/amazon-sp-client.js'
/**
 * IM.2 — Amazon image feed service.
 *
 * Owns the full pipeline for publishing product images to Amazon via
 * JSON_LISTINGS_FEED:
 *
 *   resolveAmazonImages  — cascade-resolve which ListingImage URL wins
 *                          per (variant, slot, marketplace)
 *   submitAmazonImageFeed — build + submit feed + persist AmazonImageFeedJob
 *   pollAndUpdateFeedJob  — poll Amazon feed status + write back publishStatus
 *                           on affected ListingImage rows
 *
 * Resolution cascade (first hit wins, matching existing ImageResolutionService
 * logic for consistency):
 *   1. variationId + MARKETPLACE (most specific)
 *   2. variationId + PLATFORM
 *   3. variationId + GLOBAL
 *   4. product-level + MARKETPLACE
 *   5. product-level + PLATFORM
 *   6. product-level + GLOBAL
 *   Slots with no image at any level are omitted from the feed patches
 *   (Amazon keeps whatever image is already live for that slot).
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import {
  AMAZON_SLOTS,
  MARKETPLACE_IDS,
  SLOT_TO_ATTRIBUTE,
  submitAmazonListingsBatch,
  pollAmazonFeedStatus,
  withTimeout,
  type AmazonSlot,
} from '../channel-batch/amazon-batch-feed.service.js'
import { resolveSlotTaxonomy } from './amazon-slot-taxonomy.service.js'
import { computeExactMirror } from './amazon-exact-mirror.js'
import { marketplaceCodeToId } from '../../utils/marketplace-code.js'
import { isOnMediaPlan, MEDIA_PLAN_REFUSAL } from './media-plan-switch.js'
import { listingSendSku } from '../listings/listing-send-sku.js'

/**
 * M3 — publish mode. 'exact-mirror' (default) sends the full desired state
 * per slot (replace filled + delete empty) so Amazon matches Nexus exactly.
 * Kill-switch: NEXUS_AMAZON_IMAGE_MIRROR_ENABLED=0 falls back to 'additive'
 * (legacy: only push filled slots, never delete).
 */
export function defaultMirrorMode(): 'exact-mirror' | 'additive' {
  return process.env.NEXUS_AMAZON_IMAGE_MIRROR_ENABLED === '0' ? 'additive' : 'exact-mirror'
}

// ── Types ─────────────────────────────────────────────────────────────

export interface ResolvedSlot {
  slot: AmazonSlot
  url: string
  listingImageId: string
  origin: 'MARKETPLACE' | 'PLATFORM' | 'GLOBAL'
  scope: 'variation' | 'product'
}

export interface ResolvedVariantImages {
  variationId: string
  sku: string
  amazonAsin: string | null
  slots: ResolvedSlot[]
}

export interface AmazonImageFeedInput {
  productId: string
  marketplace: string        // IT | DE | FR | ES | UK
  variantIds?: string[]      // undefined = all variants
  activeAxis?: string        // axis used for group-based image resolution
  dryRun?: boolean
  /** M3 — defaults to defaultMirrorMode() (exact-mirror unless killed). */
  mode?: 'exact-mirror' | 'additive'
}

export interface AmazonImageFeedOutput {
  feedId: string | null
  feedDocumentId: string | null
  jobId: string
  skus: string[]
  skippedNoAsin: string[]
  skippedNoImages: string[]
  /**
   * S3 (per-channel SKU) — variations left out because their listing here has two seller SKUs on record, so Nexus cannot
   * tell which one Amazon holds; each with the plain reason. The rest of the feed is sent.
   */
  skippedSkuConflicts: Array<{ sku: string; reason: string }>
  dryRun: boolean
}

// ── Image resolution ───────────────────────────────────────────────────

export async function resolveAmazonImages(
  productId: string,
  marketplace: string,
  variantIds?: string[],
  activeAxis?: string,
  slotCodes?: string[],
): Promise<ResolvedVariantImages[]> {
  const platform = 'AMAZON'
  const mkt = marketplace.toUpperCase()
  // An empty list names no size: no size gets its photos, never all of them (nor the parent in their place).
  if (variantIds && !variantIds.length) return []

  const variantWhere = variantIds?.length
    ? { productId, id: { in: variantIds } }
    : { productId }

  // M3.1 — resolve the buyable variants for BOTH variation models. Parent/
  // child Products take precedence (mirrors images-workspace), else
  // ProductVariation rows, else the product itself (single, no variants).
  // Without this the mirror is a no-op for child-Product products (the
  // common model here — e.g. GALE-JACKET has 18 child SKUs, 0 ProductVariation).
  type ResolvableVariant = { id: string; sku: string; amazonAsin: string | null; variationAttributes: unknown }
  const childWhere = variantIds?.length
    ? { parentId: productId, id: { in: variantIds } }
    : { parentId: productId }
  const children = await prisma.product.findMany({
    where: childWhere,
    select: { id: true, sku: true, amazonAsin: true, variantAttributes: true, categoryAttributes: true },
    orderBy: { sku: 'asc' },
  })

  let variants: ResolvableVariant[]
  if (children.length > 0) {
    // Derive each child's axis attributes the SAME way the workspace GET / matrix
    // does: variantAttributes is canonical, but products from the old bulk-create
    // route carry their axis values in categoryAttributes.variations. Without this
    // fallback axisValue is null → per-group (per-colour) images never resolve →
    // spurious MAIN_MISSING. Must stay in sync with images-workspace.routes.ts.
    variants = children.map((c) => {
      // R-23 (Step 2.6c) — the one store first; a legacy key only for an axis the store lacks.
      const bag = variationBag(c) as Record<string, string>
      return { id: c.id, sku: c.sku, amazonAsin: c.amazonAsin, variationAttributes: Object.keys(bag).length ? bag : null }
    })
  } else {
    variants = await prisma.productVariation.findMany({
      where: variantWhere,
      select: { id: true, sku: true, amazonAsin: true, variationAttributes: true },
      orderBy: { sku: 'asc' },
    })
  }

  if (variants.length === 0) {
    const self = await prisma.product.findUnique({
      where: { id: productId },
      select: { sku: true, amazonAsin: true },
    })
    if (self && (self.amazonAsin || self.sku)) {
      variants = [{ id: productId, sku: self.sku, amazonAsin: self.amazonAsin ?? null, variationAttributes: null }]
    }
  }

  if (variants.length === 0) return []

  // Load all listing images in one query — includes group-based rows.
  // IE.6 — also pull sourceProductImageId so the effective-url
  // resolver can re-route to the master gallery's current URL.
  const allImagesRaw = await prisma.listingImage.findMany({
    where: {
      productId,
      amazonSlot: { not: null },
      mediaType: 'IMAGE', // MM — never publish a VIDEO row as an image locator
      // Prisma rejects null inside `in`; match the platform OR global (null).
      OR: [{ platform }, { platform: null }],
    },
    select: {
      id: true,
      variationId: true,
      scope: true,
      platform: true,
      marketplace: true,
      amazonSlot: true,
      url: true,
      variantGroupKey: true,
      variantGroupValue: true,
      sourceProductImageId: true,
      altOverride: true,
    },
  })

  // IE.6 — load master gallery once so the effective-url resolver
  // can swap stale ListingImage.url values for the master's current
  // URL. Single batched query keyed by productId.
  const masters = await prisma.productImage.findMany({
    where: { productId, mediaType: 'IMAGE' },
    select: { id: true, url: true, alt: true },
  })
  const masterById = new Map(masters.map((m) => [m.id, m]))
  const allImages = allImagesRaw.map((img) => {
    if (!img.sourceProductImageId) return img
    const m = masterById.get(img.sourceProductImageId)
    if (!m) return img
    // Override url with master's authoritative URL. Leave id +
    // variant/marketplace/slot fields alone so the resolver still
    // matches them in the cascade.
    return { ...img, url: m.url }
  })

  const results: ResolvedVariantImages[] = []

  for (const variant of variants) {
    const attrs = variant.variationAttributes as Record<string, string> | null
    const axisValue = activeAxis && attrs ? (attrs[activeAxis] ?? null) : null
    const resolvedSlots: ResolvedSlot[] = []

    for (const slot of (slotCodes ?? AMAZON_SLOTS)) {
      const resolved = resolveSlot(allImages, variant.id, slot, platform, mkt, activeAxis, axisValue)
      if (resolved) resolvedSlots.push(resolved)
    }

    results.push({
      variationId: variant.id,
      sku: variant.sku,
      amazonAsin: variant.amazonAsin,
      slots: resolvedSlots,
    })
  }

  return results
}

type ImageRow = {
  id: string
  variationId: string | null
  scope: string
  platform: string | null
  marketplace: string | null
  amazonSlot: string | null
  url: string
  variantGroupKey: string | null
  variantGroupValue: string | null
  // IE.6 — present on rows linked to a master; resolver above swaps
  // url with master.url and the publisher reads that.
  sourceProductImageId?: string | null
  altOverride?: string | null
}

function resolveSlot(
  images: ImageRow[],
  variationId: string,
  slot: AmazonSlot,
  platform: string,
  marketplace: string,
  activeAxis?: string,
  axisValue?: string | null,
): ResolvedSlot | null {
  // Cascade order (first match wins):
  //  1-3. Exact variationId × scope levels
  //  4-6. Group (variantGroupKey/Value) × scope levels  (when axis is known)
  //  7-9. Product-level (variationId=null, no group) × scope levels
  const exact = [
    { variationId, groupKey: null as null, groupVal: null as null, scope: 'MARKETPLACE', platform, marketplace, origin: 'MARKETPLACE' as const, scopeLabel: 'variation' as const },
    { variationId, groupKey: null, groupVal: null, scope: 'PLATFORM',    platform, marketplace: null, origin: 'PLATFORM' as const, scopeLabel: 'variation' as const },
    { variationId, groupKey: null, groupVal: null, scope: 'GLOBAL',      platform: null, marketplace: null, origin: 'GLOBAL' as const, scopeLabel: 'variation' as const },
  ]

  const group = (activeAxis && axisValue) ? [
    { variationId: null, groupKey: activeAxis, groupVal: axisValue, scope: 'MARKETPLACE', platform, marketplace, origin: 'MARKETPLACE' as const, scopeLabel: 'product' as const },
    { variationId: null, groupKey: activeAxis, groupVal: axisValue, scope: 'PLATFORM',    platform, marketplace: null, origin: 'PLATFORM' as const, scopeLabel: 'product' as const },
    { variationId: null, groupKey: activeAxis, groupVal: axisValue, scope: 'GLOBAL',      platform: null, marketplace: null, origin: 'GLOBAL' as const, scopeLabel: 'product' as const },
  ] : []

  const productLevel = [
    { variationId: null as null, groupKey: null, groupVal: null, scope: 'MARKETPLACE', platform, marketplace, origin: 'MARKETPLACE' as const, scopeLabel: 'product' as const },
    { variationId: null, groupKey: null, groupVal: null, scope: 'PLATFORM',    platform, marketplace: null, origin: 'PLATFORM' as const, scopeLabel: 'product' as const },
    { variationId: null, groupKey: null, groupVal: null, scope: 'GLOBAL',      platform: null, marketplace: null, origin: 'GLOBAL' as const, scopeLabel: 'product' as const },
  ]

  for (const c of [...exact, ...group, ...productLevel]) {
    const match = images.find((img) => {
      if (img.amazonSlot !== slot) return false
      if (img.scope !== c.scope) return false
      if (img.platform !== c.platform) return false
      if (img.marketplace !== c.marketplace) return false
      // Exact variationId match
      if (c.variationId !== null) return img.variationId === c.variationId && !img.variantGroupKey
      // Group match
      if (c.groupKey !== null) return img.variationId === null && img.variantGroupKey === c.groupKey && img.variantGroupValue === c.groupVal
      // Product-level (no variationId, no group)
      return img.variationId === null && !img.variantGroupKey
    })
    if (match) {
      // IA.11 — empty url = blocker row. Cell is explicitly empty
      // at this scope; short-circuit the cascade so we don't fall
      // back to inherited / product-level. Publisher + ZIP skip
      // the entire slot for this ASIN — Amazon receives nothing.
      if (!match.url) return null
      return { slot, url: match.url, listingImageId: match.id, origin: c.origin, scope: c.scopeLabel }
    }
  }

  return null
}

// ── Feed submission ────────────────────────────────────────────────────

/**
 * S3 (per-channel SKU) — per product, the seller SKU Amazon holds for its one primary listing on this market
 * (`listingSendSku`): the product SKU unless the listing has its own; `refusal` when two SKUs are on record. A product
 * with no listing here, or with several (more than one account), is left out: its message keeps the product SKU, as
 * before. Legacy ProductVariation ids match no listing and are left out too.
 */
async function amazonSellerSkus(productIds: string[], marketplace: string): Promise<Map<string, { sku: string | null; refusal: string | null }>> {
  const out = new Map<string, { sku: string | null; refusal: string | null }>()
  if (!productIds.length) return out
  const listings = await prisma.channelListing.findMany({
    where: { productId: { in: productIds }, channel: 'AMAZON', marketplace, aliasKey: '' },
    select: {
      productId: true, aliasKey: true, channelSku: true, liveChannelSku: true, listingStatus: true, isPublished: true, externalListingId: true,
      platformAttributes: true, flatFileSnapshot: true, product: { select: { sku: true } },
      offers: { select: { sku: true, isActive: true, fulfillmentMethod: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  })
  for (const productId of new Set(listings.map((l) => l.productId))) {
    const mine = listings.filter((l) => l.productId === productId)
    if (mine.length !== 1) continue
    const productSku = mine[0].product?.sku ?? ''
    const held = listingSendSku({ ...mine[0], channel: 'AMAZON' }, productSku, productSku)
    out.set(productId, { sku: held.sku, refusal: held.refusal })
  }
  return out
}

export async function submitAmazonImageFeed(
  input: AmazonImageFeedInput,
): Promise<AmazonImageFeedOutput> {
  const { productId, marketplace, variantIds, activeAxis, dryRun = false, mode = defaultMirrorMode() } = input
  const mkt = marketplace.toUpperCase()
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { sku: true, productType: true, imageAxisPreference: true, parentId: true },
  })
  if (!product) throw new Error(`Product ${productId} not found`)
  const familyId = product.parentId ?? productId
  // Images rebuild P2b — the media plan owns this family's photos; this feed would overwrite them.
  if (await isOnMediaPlan(productId)) throw new Error(MEDIA_PLAN_REFUSAL)
  const managedListings = await prisma.channelListing.findMany({ where: { channel: 'AMAZON', marketplace: mkt,
    OR: [{ productId: familyId }, { product: { parentId: familyId } }] }, select: { platformAttributes: true } })
  if (managedListings.some(listing => (listing.platformAttributes as Record<string, unknown> | null)?._amazonMediaWorkspace !== undefined)) {
    throw new Error('This market uses the account-scoped Amazon Images workspace. Review and publish its saved gallery there; the legacy image feed does not consume that draft.')
  }

  const axis = activeAxis ?? product.imageAxisPreference ?? undefined
  const productType = product.productType ?? 'PRODUCT'
  // M3 — resolve the schema-discovered slot taxonomy (MAIN/PT.../PS.../SWCH)
  // so the cascade covers every writable slot and exact-mirror knows the
  // delete set + the per-slot locator attribute.
  const taxonomy = await resolveSlotTaxonomy(mkt, productType)
  const taxLite = taxonomy.slots.map((s) => ({ slot: s.slot, kind: s.kind, writable: s.writable }))
  const resolved = await resolveAmazonImages(productId, mkt, variantIds, axis, taxonomy.slots.map((s) => s.slot))

  const skippedNoAsin: string[] = []
  const skippedNoImages: string[] = []
  const skippedSkuConflicts: Array<{ sku: string; reason: string }> = []
  const operations: Parameters<typeof submitAmazonListingsBatch>[0]['operations'] = []
  const includedSkus: string[] = []
  const sellerSkus = await amazonSellerSkus(resolved.map((v) => v.variationId), mkt)

  for (const v of resolved) {
    if (!v.amazonAsin) {
      skippedNoAsin.push(v.sku)
      continue
    }
    // S3 (per-channel SKU) — the message names the seller SKU Amazon holds for this product's listing here (the product
    // SKU unless the listing has its own). The job keeps the product SKU (`includedSkus`): the poll reads results by it.
    // Two SKUs on record: this variation is left out with the reason (never a guess); the rest of the feed is sent.
    const seller = sellerSkus.get(v.variationId)
    if (seller?.refusal) {
      skippedSkuConflicts.push({ sku: v.sku, reason: seller.refusal })
      continue
    }
    const sku = seller?.sku ?? v.sku
    const filled = v.slots.map((s) => ({ slot: s.slot, url: s.url }))
    if (mode === 'exact-mirror') {
      const plan = computeExactMirror(filled, taxLite)
      if (plan.skip) {
        // SAFETY: no MAIN resolved → leave this ASIN untouched (never wipe).
        skippedNoImages.push(v.sku)
        continue
      }
      operations.push({
        type: 'image',
        sku,
        productType,
        slots: plan.slots,
        deleteSlots: plan.deleteSlots,
        slotToAttribute: taxonomy.slotToAttribute,
      })
    } else {
      if (filled.length === 0) {
        skippedNoImages.push(v.sku)
        continue
      }
      operations.push({
        type: 'image',
        sku,
        productType,
        slots: filled,
        slotToAttribute: taxonomy.slotToAttribute,
      })
    }
    includedSkus.push(v.sku)
  }

  if (skippedSkuConflicts.length) {
    logger.warn('[amazon-image-feed] left out: no single seller SKU on record', { productId, marketplace: mkt, skipped: skippedSkuConflicts })
  }

  if (operations.length === 0) {
    // Still create a job row so the UI can show what was skipped
    const job = await prisma.amazonImageFeedJob.create({
      data: {
        productId,
        marketplace: mkt,
        status: 'DONE',
        skus: [],
        errorMessage: skippedSkuConflicts.length
          ? `Nothing was sent. Skipped no-ASIN: [${skippedNoAsin.join(', ')}], no-images: [${skippedNoImages.join(', ')}], no single seller SKU: [${skippedSkuConflicts.map(s => s.sku).join(', ')}]. ${skippedSkuConflicts.map(s => s.reason).join(' ')}`
          : `No variants with ASINs + images found. Skipped no-ASIN: [${skippedNoAsin.join(', ')}], no-images: [${skippedNoImages.join(', ')}]`,
      },
    })
    return {
      feedId: null, feedDocumentId: null, jobId: job.id,
      skus: [], skippedNoAsin, skippedNoImages, skippedSkuConflicts,
      // Nothing was submitted — there was nothing to submit. Reporting the caller's request here
      // would claim a live submission happened on a path that never calls Amazon at all.
      dryRun: true,
    }
  }

  const marketplaceId = MARKETPLACE_IDS[mkt] ?? marketplaceCodeToId(mkt)
  if (!marketplaceId) throw new Error(`Unknown Amazon marketplace: ${mkt}`)

  const sellerId = (await getAmazonSellerId())
  if (!sellerId) throw new Error('AMAZON_SELLER_ID env var required')

  // P0.7 — the feed goes through the default seller: every SKU must belong to it (checked before
  // the job row, so a refusal leaves no half-started job).
  {
    const account = await import('../../lib/amazon-sp-client.js').then((m) => m.amazonAccount({ sellerId })).catch(() => null)
    if (account) await assertWriteAccountPerSku('AMAZON', account.id, includedSkus, marketplaceId)
  }

  // Create job row first so UI has a jobId to poll immediately
  const job = await prisma.amazonImageFeedJob.create({
    data: {
      productId,
      marketplace: mkt,
      status: 'SUBMITTING',
      skus: includedSkus,
    },
  })

  let feedResult: { feedId: string; feedDocumentId: string; dryRun: boolean }
  try {
    feedResult = await submitAmazonListingsBatch({
      marketplaceIds: [marketplaceId],
      sellerId,
      operations,
      // S3 — the push lock finds these products' listings even when a message names a listing's own SKU.
      productIds: [...sellerSkus.keys()],
      /*
       * 🔴 Forwarded, not spread conditionally.
       *
       * This was `...(dryRun ? {} : {})` — an empty object in BOTH branches — with a comment
       * claiming the batch service took an override. It did not: `AmazonBatchSubmission` had no
       * such field. So a caller asking for a dry run got a real feed whenever the publish gate was
       * open, and the audit log recorded `dryRun: true` for it. Fixed 2026-09-01 (PES.7).
       */
      dryRun,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await prisma.amazonImageFeedJob.update({
      where: { id: job.id },
      data: { status: 'FATAL', errorMessage: msg, completedAt: new Date() },
    })
    throw err
  }

  await prisma.amazonImageFeedJob.update({
    where: { id: job.id },
    data: {
      feedId: feedResult.feedId,
      feedDocumentId: feedResult.feedDocumentId,
      status: feedResult.dryRun ? 'DONE' : 'IN_QUEUE',
      ...(feedResult.dryRun ? { completedAt: new Date() } : {}),
    },
  })

  // Mark all submitted ListingImage rows as DRAFT→pending (they're not
  // published yet — poll will flip to PUBLISHED when feed is DONE).
  const affectedImageIds = resolved
    .filter((v) => includedSkus.includes(v.sku))
    .flatMap((v) => v.slots.map((s) => s.listingImageId))

  if (affectedImageIds.length > 0) {
    await prisma.listingImage.updateMany({
      where: { id: { in: affectedImageIds } },
      data: { publishStatus: 'DRAFT', publishError: null },
    })
  }

  return {
    feedId: feedResult.feedId,
    feedDocumentId: feedResult.feedDocumentId,
    jobId: job.id,
    skus: includedSkus,
    skippedNoAsin,
    skippedNoImages,
    skippedSkuConflicts,
    dryRun: feedResult.dryRun,
  }
}

// ── Feed status polling ────────────────────────────────────────────────

export async function pollAndUpdateFeedJob(jobId: string): Promise<{
  jobId: string
  status: string
  resultSummary: unknown | null
}> {
  const job = await prisma.amazonImageFeedJob.findUnique({
    where: { id: jobId },
    // P4.2a — `marketplace` joins a rejected SKU to its listing. Without it the
    // receipt below can be built but never filed.
    select: { id: true, feedId: true, productId: true, skus: true, status: true, resultSummary: true, marketplace: true },
  })
  if (!job) throw new Error(`AmazonImageFeedJob ${jobId} not found`)

  // Already-finalized terminal states — nothing more to do. But a job marked DONE
  // by the SQS push and NOT yet finalized (no resultSummary → DRAFT rows not
  // flipped) deliberately falls through so this call completes the writeback.
  if (job.status === 'FATAL' || job.status === 'CANCELLED') {
    return { jobId, status: job.status, resultSummary: job.resultSummary ?? null }
  }
  // Only treat DONE as final when we actually have Amazon's processing report.
  // Feeds finalized before the gzip-parse fix have a report-less resultSummary
  // (just perSku) — fall through to re-fetch the now-decompressable report so the
  // TRUE accept/reject is recorded. Real-report DONE → self-heal + return.
  if (job.status === 'DONE' && (job.resultSummary as any)?.processingReport) {
    await prisma.listingImage.updateMany({
      where: { productId: job.productId, publishStatus: 'DRAFT' },
      data: { publishStatus: 'PUBLISHED', publishedAt: new Date(), publishError: null },
    })
    return { jobId, status: job.status, resultSummary: job.resultSummary }
  }

  if (!job.feedId) {
    return { jobId, status: job.status, resultSummary: null }
  }

  const poll = await pollAmazonFeedStatus(job.feedId)

  if (poll.processingStatus === 'DONE' && poll.resultFeedDocumentId) {
    // Fetch and parse the processing report to get per-SKU results
    const summary = await fetchProcessingReport(poll.resultFeedDocumentId)

    // Update ListingImages to PUBLISHED or ERROR per SKU outcome
    const skus = Array.isArray(job.skus) ? (job.skus as string[]) : []
    await applyPublishResults(job.productId, skus, summary)

    // IA.3 — Structured per-SKU receipt. Embedded in resultSummary
    // so existing readers (raw Amazon report) still work, while the
    // ImagePublishHistory drill-down can pivot on `perSku` directly.
    const perSku = await buildPerSkuReceipt(job.productId, skus, summary)

    // P4.2a — the rejections go onto the listing, not only into this job row.
    //
    // The receipt already carried Amazon's own codes and messages per SKU, and
    // was stored on `AmazonImageFeedJob.resultSummary.perSku` for a drill-down
    // screen. Nothing wrote it to `ListingIssue`, so an image rejection was
    // visible only to somebody who opened that one job. Same shape as P4.1a/b:
    // the recorder existed, the issues existed, nobody joined them.
    //
    // Source `amazon-feed` is a MERGE source on purpose: an image feed speaks
    // only about the images it carried, so it must never resolve a content
    // rejection it said nothing about.
    await recordImageFeedIssues(job.marketplace, perSku, summary)

    const summaryWithReceipt = {
      ...((summary as Record<string, unknown> | null) ?? {}),
      perSku,
    }

    await prisma.amazonImageFeedJob.update({
      where: { id: jobId },
      data: {
        status: 'DONE',
        resultSummary: summaryWithReceipt as any,
        completedAt: new Date(),
      },
    })
    return { jobId, status: 'DONE', resultSummary: summaryWithReceipt }
  }

  if (poll.processingStatus === 'FATAL' || poll.processingStatus === 'CANCELLED') {
    await prisma.amazonImageFeedJob.update({
      where: { id: jobId },
      data: {
        status: poll.processingStatus,
        errorMessage: `Amazon feed ${poll.processingStatus.toLowerCase()}`,
        completedAt: new Date(),
      },
    })
    // Feed failed wholesale → every in-flight (DRAFT) row for this product is
    // ERROR. (The old per-SKU→ProductVariation lookup matched nothing on the live
    // child-Product model, so failures were never reflected.)
    await prisma.listingImage.updateMany({
      where: { productId: job.productId, publishStatus: 'DRAFT' },
      data: { publishStatus: 'ERROR', publishError: `Feed ${poll.processingStatus}` },
    })
    return { jobId, status: poll.processingStatus, resultSummary: null }
  }

  // IN_QUEUE or IN_PROGRESS — update status, caller polls again
  const newStatus = poll.processingStatus === 'IN_QUEUE' ? 'IN_QUEUE' : 'IN_PROGRESS'
  if (job.status !== newStatus) {
    await prisma.amazonImageFeedJob.update({
      where: { id: jobId },
      data: { status: newStatus },
    })
  }

  return { jobId, status: newStatus, resultSummary: null }
}

async function fetchProcessingReport(resultFeedDocumentId: string): Promise<unknown> {
  try {
    const { SellingPartner } = await import('amazon-sp-api')
    const sp: any = amazonSpClient()
    const docRes: any = await withTimeout(
      sp.callAPI({ operation: 'getFeedDocument', endpoint: 'feeds', path: { feedDocumentId: resultFeedDocumentId } }),
      25_000,
      'getFeedDocument',
    )
    // Hard-timeout the result-doc download too — a slow/hanging S3 URL must not
    // stall the poll (this is what left every feed's report unread).
    const ctrl = new AbortController()
    const fetchTimer = setTimeout(() => ctrl.abort(), 15_000)
    let raw: Response
    try {
      // gateway-exempt: pre-signed feed-result document on Amazon's storage, not the API
      raw = await fetch(docRes.url, { signal: ctrl.signal })
    } finally {
      clearTimeout(fetchTimer)
    }
    const buf = Buffer.from(await raw.arrayBuffer())
    // Amazon returns the result document GZIP-compressed. Decompress before
    // parsing — otherwise JSON.parse throws, we return null, and the per-image
    // accept/reject results are silently lost (we'd wrongly assume "accepted").
    const zlib = await import('node:zlib')
    const text = docRes.compressionAlgorithm === 'GZIP'
      ? zlib.gunzipSync(buf).toString('utf-8')
      : buf.toString('utf-8')
    return JSON.parse(text)
  } catch (err) {
    logger.warn('[amazon-image-feed] could not fetch processing report', { err })
    return null
  }
}

/**
 * IA.3 — Build a structured per-SKU receipt from Amazon's processing
 * report. The drill-down UI pivots on this rather than re-parsing the
 * raw report. Stored on AmazonImageFeedJob.resultSummary.perSku so
 * existing readers (raw Amazon report) keep working.
 */
export interface PerSkuReceipt {
  sku: string
  asin: string | null
  accepted: boolean
  errors: Array<{ code: string; message: string }>
}

/**
 * P4.2a — the image feed's receipt, in the channel-neutral feed shape, filed on
 * every listing that carries the SKU.
 *
 * `recordFeedReportIssues` (P3.2) already resolves one SKU to MANY listings, files
 * on all of them and reports the SKUs it could not place. This only adapts the
 * shapes: the image receipt calls them `errors` with no severity, the feed shape
 * calls them `issues` and keeps Amazon's attributeNames.
 *
 * 🔴 `AmazonImageFeedJob.marketplace` may be the string `'ALL'`. That matches no
 * `ChannelListing.marketplace`, so every SKU comes back UNMATCHED rather than
 * silently filing nowhere — and it is logged, so "nothing was placed" is a
 * measurement and not a silence.
 *
 * Never throws: an issue row reports on a publish, it is not part of one.
 */
export async function recordImageFeedIssues(
  marketplace: string,
  receipt: PerSkuReceipt[],
  report: unknown,
): Promise<void> {
  try {
    const rejected = receipt.filter((r) => !r.accepted && (r.errors?.length ?? 0) > 0)
    if (rejected.length === 0) return
    // Amazon's attributeNames live on the raw issue, not on the flattened
    // receipt — index them by code so the fingerprint keeps its attribute.
    // (P3.2: with the attribute empty, five distinct rejections on one SKU
    // share one fingerprint and four vanish.)
    const rawIssues: Array<{ code?: string; attributeNames?: string[]; severity?: string }> =
      (report as any)?.processingReport?.issues ?? []
    const attrsByCode = new Map<string, string[]>()
    for (const issue of rawIssues) {
      if (!issue?.code || !Array.isArray(issue.attributeNames) || issue.attributeNames.length === 0) continue
      if (!attrsByCode.has(issue.code)) attrsByCode.set(issue.code, issue.attributeNames.map(String))
    }
    const { recordFeedReportIssues } = await import('../listing-issue-recorder.service.js')
    const result = await recordFeedReportIssues({
      marketplace,
      source: 'amazon-feed',
      perSku: rejected.map((r) => ({
        sku: r.sku,
        status: 'error' as const,
        issues: r.errors.map((e) => ({
          code: e.code,
          severity: 'error' as const,
          message: e.message,
          attributeNames: attrsByCode.get(e.code) ?? [],
        })),
      })),
    })
    if (result.unmatchedSkus.length > 0) {
      logger.warn('image feed: rejections could not be placed on a listing', {
        marketplace, unmatched: result.unmatchedSkus.length, skus: result.unmatchedSkus.slice(0, 10),
      })
    }
  } catch (err) {
    logger.warn('image feed: could not file the rejections', {
      marketplace, error: err instanceof Error ? err.message : String(err),
    })
  }
}

async function buildPerSkuReceipt(
  productId: string,
  skus: string[],
  report: unknown,
): Promise<PerSkuReceipt[]> {
  if (!skus.length) return []

  // Index issues by messageId (1-based — matches the position the
  // submitter wrote them at). Same parsing rules as applyPublishResults
  // so the receipt agrees with what we wrote to ListingImage.
  const issues: Array<{ messageId?: number; code?: string; message?: string }> =
    (report as any)?.processingReport?.issues ?? []
  const errorsByMessageId = new Map<number, Array<{ code: string; message: string }>>()
  for (const issue of issues) {
    if (!issue.messageId || issue.code === 'VALID' || !issue.code) continue
    const list = errorsByMessageId.get(issue.messageId) ?? []
    list.push({ code: issue.code, message: issue.message ?? '' })
    errorsByMessageId.set(issue.messageId, list)
  }

  // Resolve ASINs in one batched query — the operator wants to see
  // "B0XYZ123" not just the SKU when scanning the receipt.
  const variants = await prisma.product.findMany({
    where: { sku: { in: skus }, parentId: productId },
    select: { sku: true, amazonAsin: true },
  })
  const asinBySku = new Map<string, string | null>()
  for (const v of variants) asinBySku.set(v.sku, v.amazonAsin ?? null)
  // Fall back to legacy ProductVariation rows (pre-PIM refactor)
  // for any SKU the parent-child query missed.
  const missing = skus.filter((s) => !asinBySku.has(s))
  if (missing.length > 0) {
    const pvs = await prisma.productVariation.findMany({
      where: { sku: { in: missing }, productId },
      select: { sku: true, amazonAsin: true },
    })
    for (const v of pvs) asinBySku.set(v.sku, v.amazonAsin ?? null)
  }

  return skus.map((sku, i) => {
    const messageId = i + 1
    const errors = errorsByMessageId.get(messageId) ?? []
    return {
      sku,
      asin: asinBySku.get(sku) ?? null,
      accepted: errors.length === 0,
      errors,
    }
  })
}

async function applyPublishResults(
  productId: string,
  skus: string[],
  report: unknown,
): Promise<void> {
  // A DONE feed often returns an empty/absent processing report when every
  // message was accepted. Do NOT bail on a null report — treat it as "0 issues"
  // so the DRAFT rows still flip to PUBLISHED. (Bailing here was why status stayed
  // stuck on DRAFT after a successful publish.)
  if (!skus.length) return

  // Amazon processingReport shape:
  // { processingReport: { processingStatus, processingSummary, issues: [{ messageId, code, ... }] } }
  const issues: Array<{ messageId: number; code: string; message: string }> =
    (report as any)?.processingReport?.issues ?? []

  // messageId is 1-based index into the original messages array = index into skus[]
  const errorByMessageId = new Map<number, string>()
  for (const issue of issues) {
    if (issue.messageId && issue.code !== 'VALID') {
      errorByMessageId.set(issue.messageId, `${issue.code}: ${issue.message}`)
    }
  }

  // Which SKUs were rejected (+ the first error to surface).
  let firstError: string | undefined
  const erroringSkus: string[] = []
  for (let i = 0; i < skus.length; i++) {
    const e = errorByMessageId.get(i + 1)
    if (e) { firstError ??= e; erroringSkus.push(skus[i]!) }
  }

  // Map rejected SKUs → their axis values + child ids so we can flag the right
  // per-group / per-variation rows. Child Products carry axis values in
  // variantAttributes ?? categoryAttributes.variations (matches resolveAmazonImages);
  // the old per-SKU→ProductVariation lookup never matched the live child-Product
  // model, so DRAFT rows were never flipped (status stuck forever).
  const errorAxisValues = new Set<string>()
  const errorChildIds = new Set<string>()
  if (erroringSkus.length > 0) {
    const kids = await prisma.product.findMany({
      where: { sku: { in: erroringSkus }, parentId: productId },
      select: { id: true, variantAttributes: true, categoryAttributes: true },
    })
    for (const c of kids) {
      errorChildIds.add(c.id)
      for (const v of Object.values(variationBag(c))) errorAxisValues.add(String(v))   // R-23: the store first
    }
  }

  // Flip this product's DRAFT rows: PUBLISHED by default, ERROR for rows that
  // map to a rejected SKU (by variant group value or exact variation id).
  const draft = await prisma.listingImage.findMany({
    where: { productId, publishStatus: 'DRAFT' },
    select: { id: true, variantGroupValue: true, variationId: true },
  })
  const okIds: string[] = []
  const errIds: string[] = []
  for (const r of draft) {
    const isErr =
      (!!r.variantGroupValue && errorAxisValues.has(r.variantGroupValue)) ||
      (!!r.variationId && errorChildIds.has(r.variationId))
    ;(isErr ? errIds : okIds).push(r.id)
  }
  if (okIds.length > 0) {
    await prisma.listingImage.updateMany({
      where: { id: { in: okIds } },
      data: { publishStatus: 'PUBLISHED', publishedAt: new Date(), publishError: null },
    })
  }
  if (errIds.length > 0) {
    await prisma.listingImage.updateMany({
      where: { id: { in: errIds } },
      data: { publishStatus: 'ERROR', publishError: firstError ?? 'Amazon rejected this image' },
    })
  }
}
