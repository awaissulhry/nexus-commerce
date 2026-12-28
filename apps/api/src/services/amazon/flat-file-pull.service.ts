/**
 * Flat-File Pull Service
 *
 * Background job that reconciles the platform's ChannelListing records
 * against Amazon's live listing data by calling getListingsItem per SKU.
 *
 * What it writes per SKU (for the requested marketplace):
 *   ChannelListing.platformAttributes.attributes  ← raw SP-API attributes
 *   ChannelListing.title / description / bulletPointsOverride / price / qty
 *   ChannelListing.externalListingId              ← ASIN
 *   ChannelListing.listingStatus / isPublished
 *   Product.isParent / parentId                  ← from SP-API relationships
 *   ProductVariation.amazonAsin
 *
 * After all SKUs are processed, getExistingRows() is called so the client
 * receives fully-expanded flat-file rows it can write to localStorage and
 * open directly in the flat file editor.
 *
 * Job lifecycle:
 *   startPullJob()  → returns jobId immediately, work starts async
 *   getJobStatus()  → poll every 3 s; status: 'running' | 'done' | 'failed'
 *   Jobs are kept in memory for 2 hours, then pruned.
 */

import { amazonSheetTexts, marksOf, SHEET_MARKS } from './flat-file-sheet-texts.js'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { productEventService } from '../product-event.service.js'
import { AmazonService, AMAZON_MARKETPLACE_CODE_TO_ID } from '../marketplaces/amazon.service.js'
import { AmazonFlatFileService } from './flat-file.service.js'
import { CategorySchemaService } from '../categories/schema-sync.service.js'
import { MARKETPLACE_ID_MAP, LANGUAGE_TAG_MAP } from './flat-file.service.js'
import { primaryConnectionIds } from '../connection-resolver.service.js'
import { recordLiveListings, sendHeldPricesAfterGoLive } from '../pim/live-listing.service.js'

// ── Job types ──────────────────────────────────────────────────────────────

export interface PullJob {
  jobId: string
  marketplace: string
  productType: string
  status: 'running' | 'done' | 'failed'
  progress: number
  total: number
  pulled: number
  skipped: number
  failed: number
  errors: Array<{ sku: string; error: string }>
  rows: any[]
  startedAt: string
  doneAt?: string
  fatalError?: string
}

// ── In-memory store ────────────────────────────────────────────────────────

const JOB_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours
const jobs = new Map<string, PullJob>()

function pruneOldJobs() {
  const cutoff = Date.now() - JOB_TTL_MS
  for (const [id, job] of jobs) {
    if (new Date(job.startedAt).getTime() < cutoff) jobs.delete(id)
  }
}

// ── Public API ─────────────────────────────────────────────────────────────

export function startPullJob(marketplace: string, productType: string): string {
  pruneOldJobs()
  const jobId = `ffpull-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const job: PullJob = {
    jobId,
    marketplace: marketplace.toUpperCase(),
    productType: productType.toUpperCase(),
    status: 'running',
    progress: 0,
    total: 0,
    pulled: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    rows: [],
    startedAt: new Date().toISOString(),
  }
  jobs.set(jobId, job)
  void runJob(job).catch((err) => {
    job.status = 'failed'
    job.fatalError = err instanceof Error ? err.message : String(err)
    job.doneAt = new Date().toISOString()
  })
  return jobId
}

export function getJobStatus(jobId: string): PullJob | null {
  return jobs.get(jobId) ?? null
}

// ── All-markets pull ───────────────────────────────────────────────────────

export interface AllMarketsPullJob {
  jobId: string
  productType: string
  markets: string[]
  currentMarket: string | null
  status: 'running' | 'done' | 'failed'
  perMarket: Record<string, PullJob | null>
  startedAt: string
  doneAt?: string
  fatalError?: string
}

const allMarketJobs = new Map<string, AllMarketsPullJob>()

export function startAllMarketsPullJob(productType: string, markets: string[]): string {
  pruneOldJobs()
  const jobId = `ffpull-all-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const perMarket: Record<string, PullJob | null> = {}
  for (const mp of markets) perMarket[mp.toUpperCase()] = null

  const parentJob: AllMarketsPullJob = {
    jobId,
    productType: productType.toUpperCase(),
    markets: markets.map((m) => m.toUpperCase()),
    currentMarket: null,
    status: 'running',
    perMarket,
    startedAt: new Date().toISOString(),
  }
  allMarketJobs.set(jobId, parentJob)

  void runAllMarketsJob(parentJob).catch((err) => {
    parentJob.status = 'failed'
    parentJob.fatalError = err instanceof Error ? err.message : String(err)
    parentJob.doneAt = new Date().toISOString()
  })
  return jobId
}

export function getAllMarketsPullJobStatus(jobId: string): AllMarketsPullJob | null {
  return allMarketJobs.get(jobId) ?? null
}

async function runAllMarketsJob(parentJob: AllMarketsPullJob): Promise<void> {
  for (const mp of parentJob.markets) {
    parentJob.currentMarket = mp
    const childJob: PullJob = {
      jobId: `ffpull-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      marketplace: mp,
      productType: parentJob.productType,
      status: 'running',
      progress: 0, total: 0, pulled: 0, skipped: 0, failed: 0,
      errors: [], rows: [],
      startedAt: new Date().toISOString(),
    }
    jobs.set(childJob.jobId, childJob)
    parentJob.perMarket[mp] = childJob
    await runJob(childJob) // sequential — rate-limit friendly
  }
  parentJob.currentMarket = null
  parentJob.status = 'done'
  parentJob.doneAt = new Date().toISOString()
}

// ── Core job logic ─────────────────────────────────────────────────────────

/**
 * U4b (design-draft-and-remote §A fact 4) — Amazon's report replaces the bag's `attributes` and nothing else: the offer
 * draft (`amazonOfferDraft`), the live offer and fulfilment stores (`amazonOffer`, `amazonFulfillment`), the media
 * workspace, the fulfilment door's top-level mirrors and every other key stay. Runs in the transaction that just
 * recorded the listing, so the row is locked by that write: no other writer can change the bag in between.
 */
async function keepListingBag(tx: Prisma.TransactionClient, listingId: string, attributes: Record<string, unknown>): Promise<void> {
  const row = await tx.channelListing.findUnique({ where: { id: listingId }, select: { platformAttributes: true } })
  const bag = row?.platformAttributes && typeof row.platformAttributes === 'object' && !Array.isArray(row.platformAttributes)
    ? row.platformAttributes as Record<string, unknown> : {}
  await tx.channelListing.update({ where: { id: listingId }, data: { platformAttributes: { ...bag, attributes } as Prisma.InputJsonValue } })
}

async function runJob(job: PullJob): Promise<void> {
  const { marketplace: mp, productType: pt } = job
  const marketplaceId = MARKETPLACE_ID_MAP[mp] ?? MARKETPLACE_ID_MAP.IT

  // All products for this productType, parents first
  const products = await prisma.product.findMany({
    where: { deletedAt: null, productType: pt },
    select: { id: true, sku: true, isParent: true, parentId: true },
    orderBy: [{ isParent: 'desc' }, { sku: 'asc' }],
    take: 2000,
  })

  job.total = products.length

  if (!products.length) {
    job.status = 'done'
    job.doneAt = new Date().toISOString()
    return
  }

  const amazonService = new AmazonService()
  // The SP-API client reads with the primary Amazon account, so that is the account every pulled listing is live on.
  const accountId = (await primaryConnectionIds(['AMAZON'])).get('AMAZON') ?? null
  if (!accountId) {
    job.status = 'failed'
    job.fatalError = 'No active Amazon account: connect one before pulling listings.'
    job.doneAt = new Date().toISOString()
    return
  }

  // Pre-build ASIN → SKU from existing ChannelListings for this marketplace
  // so child rows can resolve their parent SKU even before the parent is pulled.
  const existingListings = await prisma.channelListing.findMany({
    where: { channel: 'AMAZON', marketplace: mp, externalListingId: { not: null } },
    select: { externalListingId: true, product: { select: { sku: true } } },
  })
  const asinToSku = new Map<string, string>(
    existingListings
      .filter((r) => r.externalListingId)
      .map((r) => [r.externalListingId!, r.product.sku]),
  )

  // Process SKUs sequentially so we build up asinToSku as parents are pulled.
  // The SP client handles rate-limit back-off automatically.
  const pulledOk: Array<{ id: string; sku: string }> = []
  for (const product of products) {
    try {
      const listing = await amazonService.fetchListingForFlatFile(product.sku, marketplaceId)

      if (!listing) {
        job.skipped++
        job.progress++
        continue
      }

      const { asin, attributes: attrs, title, listingStatus, productType: amazonPt, relationships } = listing

      // Track ASIN → SKU so subsequent child lookups can resolve
      if (asin) asinToSku.set(asin, product.sku)

      // ── Price + qty from attributes ──────────────────────────────
      let price: number | null = null
      const offerAttr = attrs.purchasable_offer
      if (Array.isArray(offerAttr) && offerAttr[0]) {
        const schedule = offerAttr[0]?.our_price?.[0]?.schedule?.[0]
        if (schedule?.value_with_tax != null) price = parseFloat(String(schedule.value_with_tax))
      }

      let qty: number | null = null
      const qtyAttr = attrs.fulfillment_availability
      if (Array.isArray(qtyAttr) && qtyAttr[0]?.quantity != null) {
        qty = parseInt(String(qtyAttr[0].quantity), 10)
      }

      // ── Parentage from relationships ─────────────────────────────
      let isParentListing = false
      let parentAsin: string | null = null

      for (const rel of relationships) {
        if (rel.type === 'VARIATION') {
          if (Array.isArray(rel.childAsins) && rel.childAsins.length > 0) {
            isParentListing = true
          }
          if (typeof rel.parentAsin === 'string') {
            parentAsin = rel.parentAsin
          }
        }
      }

      const parentSku = parentAsin ? (asinToSku.get(parentAsin) ?? null) : null

      // ── Bullet points ────────────────────────────────────────────
      const bulletsRaw = attrs.bullet_point
      const bullets: string[] = Array.isArray(bulletsRaw)
        ? bulletsRaw.map((b: any) => b?.value ?? String(b)).filter(Boolean)
        : []

      // ── Record the live ChannelListing ───────────────────────────
      // Step 7 — through the one live-listing rule, on the primary account the SP-API client read with (the
      // old lookup matched any account or alias row of the product): published, with Amazon's status, and a
      // still-draft loses its pause. A different stored ASIN is kept and reported, never replaced.
      // P0 2026-07-20 — DISCOVERABLE means the listing EXISTS on Amazon (incomplete offer, but live +
      // manageable): any Amazon-known status is published, so dispatch never skips it.
      // U4b — `platformAttributes` is NOT among these fields: Amazon's report replaces only its `attributes`, merged
      // into the listing's bag below (`keepListingBag`), never the whole bag.
      const listingFields: Record<string, any> = {
        title: title ?? attrs.item_name?.[0]?.value ?? undefined,
        description: attrs.product_description?.[0]?.value ?? undefined,
        syncStatus: 'SYNCED',
        lastSyncedAt: new Date(),
        lastSyncStatus: 'SUCCESS',
        followMasterTitle: false,
        followMasterDescription: false,
        ...(bullets.length > 0 ? { bulletPointsOverride: bullets, followMasterBulletPoints: false } : {}),
        ...(price !== null && !isNaN(price) ? { price, followMasterPrice: false } : {}),
      }
      // P0 2026-07-20 — the pull must NEVER pin quantity. The owner lists on
      // Amazon at qty 0 (their own Excel upload) and the POOL takes over;
      // the old `{ quantity, followMasterQuantity: false }` pinned every
      // pulled listing at Amazon's momentary number (0 at birth) and froze
      // it off the pool — the exact zero-inventory incident. Observed qty
      // goes on CREATE only, as an initial value under the schema-default
      // followMasterQuantity=true (first cascade replaces it with pool
      // truth); on UPDATE the pool owns ChannelListing.quantity.
      const createOnlyQty = qty !== null && !isNaN(qty) ? { quantity: qty } : {}

      const [recorded] = await prisma.$transaction(async tx => {
        const out = await recordLiveListings(tx, {
          channel: 'AMAZON', market: mp, accountId,
          rows: [{ productId: product.id, listingStatus: listingStatus ?? 'ACTIVE', externalListingId: asin, fields: listingFields, createFields: createOnlyQty }],
        })
        await keepListingBag(tx, out[0].id, attrs)
        return out
      })
      // Round 6 — a still-draft this pull found live: its held price changes are sent once (after the commit above).
      await sendHeldPricesAfterGoLive([recorded], 'amazon-pull')
      if (recorded.keptExternalListingId) {
        job.errors.push({ sku: product.sku, error: `Amazon reports ASIN ${asin}, but this listing is linked to ${recorded.keptExternalListingId.stored}: the stored ASIN was kept.` })
      }

      // ── Product hierarchy ────────────────────────────────────────
      const productUpdates: Record<string, any> = {}
      if (isParentListing && !product.isParent) productUpdates.isParent = true
      if (amazonPt && amazonPt.toUpperCase() !== pt) {
        // Don't overwrite productType if Amazon returns something different
        // (can happen on shared-ASIN pan-EU accounts) — only set if blank
      }
      if (parentSku) {
        const parentProduct = products.find((p) => p.sku === parentSku)
        if (parentProduct && product.parentId !== parentProduct.id) {
          productUpdates.parentId = parentProduct.id
        }
      }
      if (Object.keys(productUpdates).length) {
        await prisma.product.update({ where: { id: product.id }, data: productUpdates })
      }

      // ── ASIN on ProductVariation ─────────────────────────────────
      if (asin) {
        await prisma.productVariation.updateMany({
          where: { productId: product.id },
          data: { amazonAsin: asin },
        })
      }

      job.pulled++
      pulledOk.push({ id: product.id, sku: product.sku })
    } catch (err: any) {
      job.failed++
      job.errors.push({ sku: product.sku, error: err?.message ?? 'Pull failed' })
    }

    job.progress++
  }

  // Generate flat-file rows from DB — reuses all expansion logic in getExistingRows.
  // FFT.3a — the rows are built with the snapshot overlay BYPASSED and become
  // the NEW flatFileSnapshot of every pulled listing: a pull ADOPTS Amazon
  // truth, and the old snapshot previously masked the entire pull in the grid
  // ("Pull visibly does nothing"). Non-pulled listings keep their snapshots.
  try {
    const amazon = new AmazonService()
    const schemaService = new CategorySchemaService(prisma, amazon)
    const flatFileService = new AmazonFlatFileService(prisma, schemaService)
    const freshRows = await flatFileService.getExistingRows(mp, pt, undefined, 'listed', { skipSnapshotOverlay: true })
    const rowBySku = new Map(freshRows.map((r) => [String((r as Record<string, unknown>).item_sku ?? ''), r]))
    // Amazon's text of today is newer than what the product sheet held until now; a later one in the sheet wins again.
    const sheetTexts = await amazonSheetTexts(pulledOk.map((p) => p.id), mp)
    for (const { id, sku } of pulledOk) {
      const row = rowBySku.get(sku)
      if (!row) continue
      const texts = sheetTexts.get(id)
      const snap = Object.fromEntries([...Object.entries(row).filter(([k]) => !k.startsWith('_')), ...(texts ? [[SHEET_MARKS, marksOf(texts)] as [string, unknown]] : [])])
      await prisma.channelListing.updateMany({
        where: { productId: id, channel: 'AMAZON', marketplace: mp },
        data: { flatFileSnapshot: snap } as never,
      }).catch(() => null)
    }
    if (pulledOk.length > 0) {
      try {
        void productEventService.emitMany(pulledOk.map(({ id }) => ({
          aggregateId: id,
          aggregateType: 'Product' as const,
          eventType: 'CHANNEL_LISTING_UPDATED' as const,
          data: { channel: 'AMAZON', marketplace: mp, via: 'flat-file-pull' },
          metadata: { source: 'OPERATOR' as const },
        })) as Parameters<typeof productEventService.emitMany>[0])
      } catch { /* events are best-effort */ }
    }
    job.rows = freshRows
  } catch {
    job.rows = []
  }

  job.status = 'done'
  job.doneAt = new Date().toISOString()
}
