import { WorkspaceCache } from '../lib/workspace-cache.js'
import { createOutboundRow, createOutboundRows } from './outbound-rows.js'
import { workspaceKey } from '@nexus/database/workspace-context'
import { isStillDraftListing, sellingPaused } from '@nexus/shared/push-lock'
/**
 * Stock Import Service — IM.1
 *
 * Resolution engine + import pipeline for the bulk inventory wizard.
 *
 * Resolution tiers (in order):
 *   1. Exact Product.sku match
 *   2. SkuAlias.alias match (operator-defined or import-confirmed)
 *   3. Channel identity match — eBay custom labels (SharedListingMembership.sku),
 *      Amazon FNSKU (Product.fnsku), ASIN (ChannelListing ids) — so files
 *      exported FROM a marketplace resolve without manual mapping (IM.2 P2)
 *   4. Barcode match (product.ean / product.upc) — before fuzzy: an exact
 *      barcode hit must never lose to a name guess
 *   5. Fuzzy product.name match, gated: auto-accepts only a clear winner;
 *      ambiguous scores return UNRESOLVED with ranked candidates
 *   Unresolved → status 'UNRESOLVED', must be manually assigned before commit
 *
 * Modes:
 *   ADJUST — add / subtract delta (signed integer)
 *   SET    — set absolute quantity
 *
 * Targets:
 *   WAREHOUSE — update StockLevel (calls applyStockMovement)
 *   CHANNEL   — update ChannelListing.quantityOverride for FBM listings
 *   BOTH      — warehouse + channel
 */

import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { resolveListingFulfillmentMethod, resolveCascadePushMethod } from './stock-movement.service.js'
import { QUANTITY_PUSH_CHANNELS, resolveIntendedQuantity, resolveMembershipIntended, syncLedgerOf } from './sync-control-core.js'
import { loadSyncLedgers } from './stock-pool/sync-ledgers.js'
import { loadChannelPolicies, policyFor } from './sync-control-policy.service.js'
import { coalescePendingQuantityRows } from './sync-coalesce.js'
import { computeAvailableToPublish } from './available-to-publish.service.js'
import { buildSharedFanoutRows, type SharedMembershipRow } from './ebay-shared-fanout.service.js'
import { handleMovementStockoutTransition } from './stockout-detector.service.js'
import { productReadCacheService } from './product-read-cache.service.js'
import { announceListingValues } from './listing-values-events.js'
import { lockProductStock } from './stock-lock.js'
import { keepCasesInTx } from './stock/stock-cases.service.js'
import { outboundSyncQueue, addJobSafely } from '../lib/queue.js'
import { withOutboundPriority } from './sync-priority.js'
import { logger } from '../utils/logger.js'

// Same undo-grace as manual stock edits (see stock-movement.service.ts) —
// gives the operator a window to re-import before the push dispatches.
const IMPORT_HOLD_MS = 30 * 1000

// ── Public types ─────────────────────────────────────────────────────────────

export type ResolutionTier = 'EXACT' | 'ALIAS' | 'CHANNEL_SKU' | 'FUZZY_NAME' | 'BARCODE' | 'UNRESOLVED'
export type ImportMode = 'ADJUST' | 'SET'
export type ImportTarget = 'WAREHOUSE' | 'CHANNEL' | 'BOTH'

export interface ImportRow {
  /** Identifier as it appeared in the file (may not be a valid SKU) */
  raw: string
  /** Resolved canonical SKU (filled after resolution) */
  sku?: string
  /** Numeric quantity: signed delta for ADJUST, absolute for SET */
  quantity: number
  /** Optional channel name for CHANNEL target (e.g. 'AMAZON', 'EBAY') */
  channel?: string
  /** Optional marketplace for CHANNEL target (e.g. 'IT', 'DE') */
  marketplace?: string
  notes?: string
  /** SC.4 — optional sync-control columns. follow: Follow|Pinned|Paused
   *  (case-insensitive; Italian segui/bloccato/pausa accepted). Applied to
   *  the row's channel+marketplace listings when given, else product-wide
   *  FBM. FBA always skipped. */
  follow?: string
  buffer?: number
}

/** SC.4 — pure: normalize a follow-cell value; null = empty, undefined = invalid. */
export function parseFollowCell(raw: unknown): 'FOLLOW' | 'PINNED' | 'PAUSED' | null | undefined {
  const v = String(raw ?? '').trim().toLowerCase()
  if (!v) return null
  if (['follow', 'following', 'segui', 'pool'].includes(v)) return 'FOLLOW'
  if (['pinned', 'pin', 'fixed', 'bloccato', 'fisso'].includes(v)) return 'PINNED'
  if (['paused', 'pause', 'pausa', 'stop'].includes(v)) return 'PAUSED'
  return undefined
}

export interface ResolvedRow extends ImportRow {
  productId: string | null
  productName: string | null
  resolvedSku: string | null
  tier: ResolutionTier
  candidates: Array<{ productId: string; sku: string; name: string; score: number }>
}

export interface ChannelListingPreview {
  id: string
  channel: string
  marketplace: string
  current: number
  wouldBe: number
  clamped: boolean
}

export interface PreviewRow extends ResolvedRow {
  currentWarehouseQty: number | null
  wouldBeWarehouseQty: number | null
  currentChannelQty: number | null
  wouldBeChannelQty: number | null
  /** IM.2 P3 — per-listing detail for CHANNEL/BOTH targets (preview = apply). */
  channelListings: ChannelListingPreview[]
  warnings: string[]
  error: string | null
}

export interface PreviewResult {
  rows: PreviewRow[]
  resolved: number
  fuzzy: number
  unresolved: number
  errors: number
  wouldUpdate: number
}

export interface ApplyResult {
  jobId: string
  succeeded: number
  failed: number
  skipped: number
  total: number
  /** SC.4 — sync-control column application summary (present when the sheet
   *  carried follow/buffer columns). */
  controls?: { followSet: number; pinned: number; paused: number; buffered: number; skippedFba: number; invalid: number
    /** Build shape v2 — listings left alone because their selling is paused (Inactive); only present when > 0. */
    skippedInactive?: number }
  results: Array<{
    sku: string
    raw: string
    applied: boolean
    warehouseApplied?: boolean
    channelApplied?: boolean
    error?: string
    /** IM.3.4 — original row inputs, so failed rows can be retried and
     *  history drill-downs show what was asked for. */
    quantity?: number
    channel?: string
    marketplace?: string
  }>
}

// ── Normalisation ─────────────────────────────────────────────────────────────

export function normalizeAlias(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[^\w\s-]/g, '')
}

// ── Resolution ───────────────────────────────────────────────────────────────

interface ProductLookup {
  id: string
  sku: string
  name: string
  ean: string | null
  upc: string | null
  fnsku: string | null
  amazonAsin: string | null
}

interface ResolutionIndex {
  products: ProductLookup[]
  bySku: Map<string, ProductLookup>
  bySkuLower: Map<string, ProductLookup>
  byEan: Map<string, ProductLookup>
  byUpc: Map<string, ProductLookup>
  byAlias: Map<string, string>
  byChannelId: Map<string, string>
  productById: Map<string, ProductLookup>
}

// IM.3.1 — the wizard calls /resolve and then /preview (which re-resolves)
// back to back, so the full catalog + alias + channel-identity load ran twice
// per import. A short-TTL cache makes the second build free while keeping
// staleness bounded; alias writes invalidate it explicitly.
const RESOLUTION_INDEX_TTL_MS = 30 * 1000
const resolutionIndexes = new WorkspaceCache<string, { index: ResolutionIndex; builtAt: number }>()

export function invalidateResolutionIndex(): void {
  resolutionIndexes.delete('catalog')
}

async function buildResolutionIndex(): Promise<ResolutionIndex> {
  const now = Date.now()
  const cachedIndex = resolutionIndexes.get('catalog')
  if (cachedIndex && now - cachedIndex.builtAt < RESOLUTION_INDEX_TTL_MS) {
    return cachedIndex.index
  }

  // Load all products (small catalog, ~279 for Xavia — single query is fine)
  const products = await prisma.product.findMany({
    select: { id: true, sku: true, name: true, ean: true, upc: true, fnsku: true, amazonAsin: true },
  })

  // Build lookup maps
  const bySku = new Map<string, ProductLookup>(products.map((p) => [p.sku, p]))
  const bySkuLower = new Map<string, ProductLookup>(products.map((p) => [p.sku.toLowerCase(), p]))
  const byEan = new Map<string, ProductLookup>()
  const byUpc = new Map<string, ProductLookup>()
  for (const p of products) {
    if (p.ean) byEan.set(p.ean.toLowerCase(), p)
    if (p.upc) byUpc.set(p.upc.toLowerCase(), p)
  }

  // Load all aliases
  const aliases = await prisma.skuAlias.findMany({
    select: { alias: true, productId: true },
  })
  const byAlias = new Map<string, string>(aliases.map((a) => [a.alias, a.productId]))
  const productById = new Map<string, ProductLookup>(products.map((p) => [p.id, p]))

  // IM.2 P2 — channel identities, so marketplace exports resolve directly:
  // eBay custom labels (shared-SKU memberships), FNSKU, ASIN. All batched;
  // maps are raw-lowercase → productId.
  const byChannelId = new Map<string, string>()
  const addChannelId = (key: string | null | undefined, productId: string | null | undefined) => {
    if (!key || !productId) return
    const k = key.trim().toLowerCase()
    if (k && !byChannelId.has(k)) byChannelId.set(k, productId)
  }
  const [memberships, amazonListings] = await Promise.all([
    prisma.sharedListingMembership.findMany({
      where: { status: 'ACTIVE', productId: { not: null } },
      select: { sku: true, productId: true },
    }),
    prisma.channelListing.findMany({
      where: { channel: 'AMAZON' },
      select: { productId: true, externalListingId: true, platformProductId: true },
    }),
  ])
  for (const m of memberships) addChannelId(m.sku, m.productId)
  for (const p of products) {
    addChannelId(p.fnsku, p.id)
    addChannelId(p.amazonAsin, p.id) // 264/273 products carry the child ASIN here
  }
  for (const cl of amazonListings) {
    addChannelId(cl.externalListingId, cl.productId) // child ASIN
    addChannelId(cl.platformProductId, cl.productId) // analytics ASIN key
  }

  const index: ResolutionIndex = { products, bySku, bySkuLower, byEan, byUpc, byAlias, byChannelId, productById }
  resolutionIndexes.set('catalog', { index, builtAt: now })
  return index
}

export async function resolveRows(rows: ImportRow[]): Promise<ResolvedRow[]> {
  const raws = rows.map((r) => r.raw.trim()).filter(Boolean)
  if (raws.length === 0) return []

  const { products, bySku, bySkuLower, byEan, byUpc, byAlias, byChannelId, productById } =
    await buildResolutionIndex()

  return rows.map((row): ResolvedRow => {
    const raw = row.raw.trim()
    const normalized = normalizeAlias(raw)

    // Tier 1: exact SKU
    const exactMatch = bySku.get(raw) ?? bySkuLower.get(raw.toLowerCase())
    if (exactMatch) {
      return {
        ...row,
        productId: exactMatch.id,
        productName: exactMatch.name,
        resolvedSku: exactMatch.sku,
        tier: 'EXACT',
        candidates: [],
      }
    }

    // Tier 2: alias
    const aliasProductId = byAlias.get(normalized)
    if (aliasProductId) {
      const p = productById.get(aliasProductId)
      if (p) {
        return {
          ...row,
          productId: p.id,
          productName: p.name,
          resolvedSku: p.sku,
          tier: 'ALIAS',
          candidates: [],
        }
      }
    }

    // Tier 3: channel identity (eBay custom label / FNSKU / ASIN)
    const channelProductId = byChannelId.get(raw.toLowerCase())
    if (channelProductId) {
      const p = productById.get(channelProductId)
      if (p) {
        return {
          ...row,
          productId: p.id,
          productName: p.name,
          resolvedSku: p.sku,
          tier: 'CHANNEL_SKU',
          candidates: [],
        }
      }
    }

    // Tier 4: barcode (EAN/UPC) — before fuzzy: exact identifiers must
    // never lose to a name guess
    const barcodeMatch = byEan.get(normalized) ?? byUpc.get(normalized)
    if (barcodeMatch) {
      return {
        ...row,
        productId: barcodeMatch.id,
        productName: barcodeMatch.name,
        resolvedSku: barcodeMatch.sku,
        tier: 'BARCODE',
        candidates: [],
      }
    }

    // Tier 5: fuzzy name (contains, case-insensitive), ambiguity-gated
    const nameLower = normalized
    const nameCandidates = products
      .filter((p) => {
        const pn = p.name.toLowerCase()
        return pn.includes(nameLower) || nameLower.includes(pn.slice(0, 8))
      })
      .map((p) => {
        // Simple scoring: longer overlap = better
        const pn = p.name.toLowerCase()
        const overlap = nameLower.split(' ').filter((w) => pn.includes(w) && w.length > 2).length
        return { productId: p.id, sku: p.sku, name: p.name, score: overlap }
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)

    // Gate: auto-accept only a clear winner (≥2 matched words AND strictly
    // ahead of the runner-up). Weak or tied scores stay UNRESOLVED with the
    // ranked candidates surfaced for one-click assignment in the UI.
    const top = nameCandidates[0]
    const runnerUp = nameCandidates[1]
    const clearWinner = top && top.score >= 2 && (!runnerUp || top.score > runnerUp.score)
    if (clearWinner) {
      const best = productById.get(top.productId)!
      return {
        ...row,
        productId: best.id,
        productName: best.name,
        resolvedSku: best.sku,
        tier: 'FUZZY_NAME',
        candidates: nameCandidates,
      }
    }

    // Unresolved (candidates ranked for the assign UI, possibly empty)
    return {
      ...row,
      productId: null,
      productName: null,
      resolvedSku: null,
      tier: 'UNRESOLVED',
      candidates: nameCandidates,
    }
  })
}

// ── Preview ───────────────────────────────────────────────────────────────────

export async function previewImport(opts: {
  rows: ImportRow[]
  locationCode: string
  mode: ImportMode
  target: ImportTarget
}): Promise<PreviewResult> {
  const { rows, locationCode, mode, target } = opts

  const location = await prisma.stockLocation.findUnique({
    where: { workspace_code: workspaceKey({ code: locationCode }) },
    select: { id: true, type: true, code: true },
  })
  if (!location) throw new Error(`Location ${locationCode} not found`)
  if (location.type === 'AMAZON_FBA') throw new Error('FBA locations are read-only')

  const resolved = await resolveRows(rows)

  // Batch-load current StockLevels
  const productIds = resolved.map((r) => r.productId).filter(Boolean) as string[]
  const stockLevels = await prisma.stockLevel.findMany({
    where: { locationId: location.id, productId: { in: productIds } },
    select: { productId: true, quantity: true, available: true },
  })
  const stockByProduct = new Map(stockLevels.map((sl) => [sl.productId, sl]))

  // Batch-load channel listings for CHANNEL/BOTH targets. One query for all
  // products; per-row channel/marketplace filters (a row's own columns)
  // apply in JS — the SAME filter apply uses, so preview never diverges.
  let channelListingsByProduct = new Map<string, Array<{ id: string; channel: string; marketplace: string; quantity: number | null; quantityOverride: number | null; listingStatus: string; fulfillmentMethod: string | null }>>()
  // IM.3.3 — preview mirrors apply's FBA exclusion, so what the preview
  // shows is exactly what apply writes (preview = apply invariant).
  const previewFbaBucket = new Map<string, number>()
  const previewProductFulfillment = new Map<string, string | null>()
  if (target !== 'WAREHOUSE') {
    const [cls, fbaLevels, productMeta] = await Promise.all([
      prisma.channelListing.findMany({
        where: {
          productId: { in: productIds },
          channel: { in: ['AMAZON', 'EBAY', 'SHOPIFY'] },
        },
        select: { id: true, productId: true, channel: true, marketplace: true, quantity: true, quantityOverride: true, listingStatus: true, fulfillmentMethod: true },
      }),
      prisma.stockLevel.findMany({
        where: { productId: { in: productIds }, location: { type: 'AMAZON_FBA' } },
        select: { productId: true, quantity: true },
      }),
      prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, fulfillmentMethod: true },
      }),
    ])
    for (const cl of cls) {
      const existing = channelListingsByProduct.get(cl.productId) ?? []
      existing.push(cl)
      channelListingsByProduct.set(cl.productId, existing)
    }
    for (const lvl of fbaLevels) {
      previewFbaBucket.set(lvl.productId, (previewFbaBucket.get(lvl.productId) ?? 0) + lvl.quantity)
    }
    for (const p of productMeta) previewProductFulfillment.set(p.id, p.fulfillmentMethod)
  }

  let resolvedCount = 0, fuzzyCount = 0, unresolvedCount = 0, errorCount = 0, wouldUpdateCount = 0

  // Duplicate-SKU tracking: warehouse math previews SEQUENTIALLY (row 2 of
  // the same SKU starts from row 1's result — matching apply), and dup rows
  // get an explicit warning instead of silently misleading.
  const seenPerProduct = new Map<string, number>()
  const effectiveWarehouseQty = new Map<string, number>()

  const previewRows: PreviewRow[] = resolved.map((r): PreviewRow => {
    const warnings: string[] = []
    let error: string | null = null

    if (r.tier === 'UNRESOLVED') { unresolvedCount++; error = 'SKU not found — assign manually' }
    else if (r.tier === 'FUZZY_NAME') { fuzzyCount++ }
    else { resolvedCount++ }

    const dupIndex = r.productId ? (seenPerProduct.get(r.productId) ?? 0) : 0
    if (r.productId) seenPerProduct.set(r.productId, dupIndex + 1)
    if (dupIndex > 0) {
      warnings.push(
        mode === 'SET'
          ? `Duplicate SKU in file (row ${dupIndex + 1} for this product) — the LAST value wins`
          : `Duplicate SKU in file (row ${dupIndex + 1} for this product) — adjustments apply cumulatively`,
      )
    }

    const sl = r.productId ? stockByProduct.get(r.productId) : undefined
    const baseWarehouseQty = r.productId
      ? effectiveWarehouseQty.get(r.productId) ?? sl?.quantity ?? 0
      : null
    const currentWarehouseQty = sl?.quantity ?? (r.productId ? 0 : null)

    let wouldBeWarehouseQty: number | null = null
    if (baseWarehouseQty !== null && r.productId && target !== 'CHANNEL') {
      wouldBeWarehouseQty = mode === 'SET' ? r.quantity : baseWarehouseQty + r.quantity
      if (wouldBeWarehouseQty < 0) {
        error = `Would go negative (${baseWarehouseQty} + ${r.quantity} = ${wouldBeWarehouseQty})`
        errorCount++
      } else {
        effectiveWarehouseQty.set(r.productId, wouldBeWarehouseQty)
      }
      if (mode === 'ADJUST' && r.quantity === 0) {
        warnings.push('No change (quantity is 0)')
      }
    }

    // Channel preview — per-listing, honoring the row's own channel /
    // marketplace columns and skipping ENDED (exactly what apply does)
    const cls = r.productId ? (channelListingsByProduct.get(r.productId) ?? []) : []
    const matchedCls = cls
      .filter((cl) => cl.listingStatus !== 'ENDED')
      // IM.3.3 — same FBA exclusion as apply (FBA listings are Amazon-managed)
      .filter((cl) => !r.productId || resolveListingFulfillmentMethod({
        listingFulfillmentMethod: cl.fulfillmentMethod,
        channel: cl.channel,
        fbaBucket: previewFbaBucket.get(r.productId) ?? 0,
        productFulfillmentMethod: previewProductFulfillment.get(r.productId) ?? null,
      }) === 'FBM')
      .filter((cl) => !r.channel || cl.channel === r.channel)
      .filter((cl) => !r.marketplace || cl.marketplace === r.marketplace)

    const channelListings: ChannelListingPreview[] = target !== 'WAREHOUSE'
      ? matchedCls.map((cl) => {
          const current = cl.quantityOverride ?? cl.quantity ?? 0
          const rawWouldBe = mode === 'SET' ? r.quantity : current + r.quantity
          return {
            id: cl.id,
            channel: cl.channel,
            marketplace: cl.marketplace,
            current,
            wouldBe: Math.max(0, rawWouldBe),
            clamped: rawWouldBe < 0,
          }
        })
      : []

    if (target !== 'WAREHOUSE' && r.productId && !error) {
      if (channelListings.length === 0) {
        const filterDesc = [r.channel, r.marketplace].filter(Boolean).join('/')
        const msg = `No active channel listing matches${filterDesc ? ` (${filterDesc})` : ''}`
        if (target === 'CHANNEL') { error = msg; errorCount++ }
        else warnings.push(`${msg} — only the warehouse will update`)
      }
      if (channelListings.some((c) => c.clamped)) {
        warnings.push('Channel quantity would go negative — will be clamped to 0')
      }
    }

    const currentChannelQty = channelListings[0]?.current ?? null
    const wouldBeChannelQty = channelListings[0]?.wouldBe ?? null

    if (r.tier === 'FUZZY_NAME') warnings.push('Fuzzy match — please verify this is the correct product')
    if (!error && r.productId) wouldUpdateCount++

    return {
      ...r,
      currentWarehouseQty,
      wouldBeWarehouseQty,
      currentChannelQty,
      wouldBeChannelQty,
      channelListings,
      warnings,
      error,
    }
  })

  return {
    rows: previewRows,
    resolved: resolvedCount,
    fuzzy: fuzzyCount,
    unresolved: unresolvedCount,
    errors: errorCount,
    wouldUpdate: wouldUpdateCount,
  }
}

// ── Draft job / idempotency (IM.2 P4) ────────────────────────────────────────

export class ImportAlreadyAppliedError extends Error {
  constructor() {
    super('This import was already applied (or its draft expired) — re-run Preview to start a fresh one')
    this.name = 'ImportAlreadyAppliedError'
  }
}

/**
 * Create (or refresh) the DRAFT StockImportJob backing a previewed import.
 * The wizard gets the jobId at PREVIEW time; apply then consumes the DRAFT
 * exactly once, so a double-click / retry can never apply stock twice.
 * Re-previews reuse the same draft row instead of littering history.
 */
export async function ensureDraftImportJob(opts: {
  jobId?: string
  filename?: string
  fileKind?: string
  locationCode: string
  mode: ImportMode
  target: ImportTarget
  totalRows: number
}): Promise<string> {
  const { jobId, filename, fileKind, locationCode, mode, target, totalRows } = opts
  if (jobId) {
    const updated = await prisma.stockImportJob.updateMany({
      where: { id: jobId, status: 'DRAFT' },
      data: { filename: filename ?? null, fileKind: fileKind ?? null, locationCode, mode, target, totalRows },
    })
    if (updated.count === 1) return jobId
    // stale or already-consumed draft — mint a fresh one below
  }
  const job = await prisma.stockImportJob.create({
    data: {
      filename: filename ?? null,
      fileKind: fileKind ?? null,
      locationCode,
      mode,
      target,
      totalRows,
      status: 'DRAFT',
    },
  })
  return job.id
}

// ── Apply (IM.3.1 — batched set-based engine) ────────────────────────────────
//
// The IM.1/IM.2 engine applied rows one at a time: each row opened its own
// transaction and re-ran the full per-product cascade (~15-17 queries/row —
// a 500-row file cost ~8,500 sequential queries inside one HTTP request).
// This engine works in chunks of NEXUS_IMPORT_CHUNK_PRODUCTS products
// (default 50). Each chunk is ONE transaction that locks, reads, plans and
// writes with set-based (unnest) updates:
//
//   lock  — AE.1: lockProductStock for the chunk's products, the lock every
//           stock writer takes first, so no sale interleaves with the chunk.
//   plan  — from batched reads taken UNDER that lock: per-product movement
//           chains (dup-SKU rows stay sequentially correct), negative guards,
//           channel-listing arithmetic, and ONE cascade per product computed
//           at FINAL state (not one per row). (Before AE.1 every product was
//           planned up front and written seconds later, overwriting any sale
//           committed in between.)
//   write — the plan, in the same transaction. A failed chunk falls back to
//           per-product transactions (lock, plan, write again) so one bad
//           product fails alone and per-row error reporting survives.
//   after — one BullMQ enqueue pass, one stockout check and one read-cache
//           refresh per product (not per row).
//
// Semantics preserved from the per-row engine: movement audit chain
// (quantityBefore/balanceAfter per row), SET-as-delta vs live base, ADJUST
// cumulative with the same negative-guard error text, channel clamp at 0,
// pinOverride, ENDED exclusion, coalesce-before-insert, hold windows and
// payload shapes. Deliberate improvements: BOTH-target listings are written
// ONCE (the explicit channel value wins — the old engine wrote them twice
// and the second write won), and only the FINAL queue row per listing is
// inserted (the old engine inserted N and cancelled N−1 via coalesce).

// Mirrors stock-movement.service DEFAULT_HOLD_MS for cascade-sourced rows.
const CASCADE_HOLD_MS = 30 * 1000
// The cascade queues a quantity row for QUANTITY_PUSH_CHANNELS (sync-control-core.ts), the one set every producer
// shares. Channels the explicit CHANNEL/BOTH writer targets (parity with IM.2) — Etsy is deliberately NOT one of
// them yet (Owner, 2026-10-01): an import names Etsy only through the cascade.
const EXPLICIT_CHANNELS = new Set(['AMAZON', 'EBAY', 'SHOPIFY'])

export interface ApplyProgress {
  total: number
  processed: number
  succeeded: number
  failed: number
  skipped: number
}

interface RowSlot {
  row: PreviewRow
  skipped: boolean
  warehouseApplied: boolean
  channelApplied: boolean
  error?: string
}

interface PlannedMovement {
  change: number
  quantityBefore: number
  balanceAfter: number
  notes: string
}

interface PlannedQueueRow {
  id: string
  /** IMPORT rows enqueue with source STOCK_IMPORT; CASCADE rows (incl.
   *  shared-SKU fanout) with source STOCK_MOVEMENT — parity with IM.2. */
  kind: 'IMPORT' | 'CASCADE'
  productId: string
  data: Prisma.OutboundSyncQueueCreateManyInput
}

interface ProductPlan {
  productId: string
  sku: string
  rowSlots: RowSlot[]
  movements: PlannedMovement[]
  stockLevelId: string | null
  baseQty: number
  reserved: number
  /** Effective warehouse qty as the movement chain advances (= final qty). */
  finalQty: number
  newTotalStock: number | null
  cascadeWrites: Array<{ listingId: string; masterQuantity: number; quantity: number }>
  snapshotWrites: Array<{ listingId: string; masterQuantity: number }>
  explicitWrites: Array<{ listingId: string; quantity: number; masterQuantity: number | null }>
  queueRows: PlannedQueueRow[]
}

export interface ApplyImportOptions {
  rows: PreviewRow[]
  locationCode: string
  mode: ImportMode
  target: ImportTarget
  filename?: string
  fileKind?: string
  /**
   * IM.2 P3 — when true, CHANNEL/BOTH writes also pin quantityOverride +
   * followMasterQuantity=false (listing stops following the warehouse pool).
   * Default false: a one-shot push that leaves pool-following intact.
   */
  pinOverride?: boolean
  /**
   * IM.2 P4 — DRAFT job id from the preview step. When present, apply
   * atomically consumes it (DRAFT→APPLYING); a second apply of the same
   * draft throws ImportAlreadyAppliedError instead of double-writing stock.
   */
  jobId?: string
  /**
   * IM.3.1 — chunk-level progress hook (feeds the IM.3.2 async progress
   * endpoint). Called after planning and after each committed chunk;
   * errors in the callback never affect the apply.
   */
  onProgress?: (p: ApplyProgress) => void | Promise<void>
  /**
   * IM.3.2 — cooperative cancel. Checked between chunks; already-committed
   * chunks stay committed, unwritten rows finalize as 'Cancelled before
   * write' and the job closes as CANCELLED.
   */
  shouldAbort?: () => boolean
  /**
   * IM.3.3 — session identity of the operator applying the import (email).
   * Stored on StockImportJob.createdBy; movement rows keep the stable
   * 'bulk-import' actor and link back via referenceId=jobId.
   */
  actor?: string | null
}

/**
 * IM.3.2 — validate + claim the job, then hand back a `run` closure so the
 * route can respond immediately and execute the engine detached (async
 * apply). Early failures (unknown location, FBA guard, already-applied
 * draft) throw HERE, synchronously in the request. `run` finalizes the job
 * row on every path — success, partial, cancel, or crash.
 */
export async function beginApplyImport(
  opts: ApplyImportOptions,
): Promise<{ jobId: string; totalRows: number; run: () => Promise<ApplyResult> }> {
  const { rows, locationCode, mode, target, filename, fileKind, pinOverride = false, onProgress, shouldAbort, actor } = opts

  const location = await prisma.stockLocation.findUnique({
    where: { workspace_code: workspaceKey({ code: locationCode }) },
    // code / syncRoutes / isActive: the planned ledger row of a level this import creates routes like any other row.
    select: { id: true, type: true, code: true, syncRoutes: true, isActive: true },
  })
  if (!location) throw new Error(`Location ${locationCode} not found`)
  if (location.type === 'AMAZON_FBA') throw new Error('FBA locations are read-only')

  // Audit job: consume the preview's DRAFT exactly once, or (legacy callers
  // without a draft) create the row at apply time.
  let jobId: string
  if (opts.jobId) {
    const claimed = await prisma.stockImportJob.updateMany({
      where: { id: opts.jobId, status: 'DRAFT' },
      data: {
        status: 'APPLYING',
        locationCode,
        mode,
        target,
        totalRows: rows.length,
        startedAt: new Date(),
        progressAt: new Date(),
        processedRows: 0,
        ...(actor ? { createdBy: actor } : {}),
        ...(filename !== undefined ? { filename } : {}),
        ...(fileKind !== undefined ? { fileKind } : {}),
      },
    })
    if (claimed.count !== 1) throw new ImportAlreadyAppliedError()
    jobId = opts.jobId
  } else {
    const job = await prisma.stockImportJob.create({
      data: {
        filename: filename ?? null,
        fileKind: fileKind ?? null,
        locationCode,
        mode,
        target,
        totalRows: rows.length,
        status: 'APPLYING',
        startedAt: new Date(),
        progressAt: new Date(),
        ...(actor ? { createdBy: actor } : {}),
      },
    })
    jobId = job.id
  }

  const run = async (): Promise<ApplyResult> => {
    try {
      return await executeApplyImport({ rows, mode, target, pinOverride, jobId, location, onProgress, shouldAbort })
    } catch (err) {
      // Unexpected crash — finalize honestly so the job can never stick in
      // APPLYING (boot sweep + progress-poll heal are the backstops).
      const msg = err instanceof Error ? err.message : String(err)
      await prisma.stockImportJob
        .updateMany({
          where: { id: jobId, status: 'APPLYING' },
          data: { status: 'FAILED', errorSummary: msg.slice(0, 500), appliedAt: new Date() },
        })
        .catch(() => {})
      throw err
    }
  }
  return { jobId, totalRows: rows.length, run }
}

/** Sync entrypoint (scripts/tests): begin + run in one call. */
export async function applyImport(opts: ApplyImportOptions): Promise<ApplyResult> {
  const { run } = await beginApplyImport(opts)
  return run()
}

async function executeApplyImport(args: {
  rows: PreviewRow[]
  mode: ImportMode
  target: ImportTarget
  pinOverride: boolean
  jobId: string
  location: { id: string; type: string; code?: string | null; syncRoutes?: string[] | null; isActive?: boolean | null }
  onProgress?: (p: ApplyProgress) => void | Promise<void>
  shouldAbort?: () => boolean
}): Promise<ApplyResult> {
  const { rows, mode, target, pinOverride, jobId, location, onProgress, shouldAbort } = args

  // ── Row slots (original order — results are emitted in file order) ──────────
  const slots: RowSlot[] = rows.map((row) => {
    if (row.error || !row.productId || !row.resolvedSku) {
      return { row, skipped: true, warehouseApplied: false, channelApplied: false, error: row.error ?? 'unresolved' }
    }
    if (!Number.isFinite(row.quantity) || !Number.isInteger(row.quantity)) {
      return { row, skipped: false, warehouseApplied: false, channelApplied: false, error: `Quantity must be a whole number (got ${row.quantity})` }
    }
    if (Math.abs(row.quantity) > 1_000_000) {
      return { row, skipped: false, warehouseApplied: false, channelApplied: false, error: `Quantity out of range (got ${row.quantity})` }
    }
    return { row, skipped: false, warehouseApplied: false, channelApplied: false }
  })
  const applicable = slots.filter((s) => !s.skipped && !s.error)
  const productIds = [...new Set(applicable.map((s) => s.row.productId as string))]

  const wantsWarehouse = target !== 'CHANNEL'
  const wantsChannel = target !== 'WAREHOUSE'

  // SC.1b — channel policies once per apply run. The hold window is fixed at apply start.
  const scPoliciesImport = await loadChannelPolicies()
  const holdUntil = new Date(Date.now() + IMPORT_HOLD_MS)

  // AE.1 — applicable row slots per product, in file order.
  const slotsByProduct = new Map<string, RowSlot[]>()
  for (const slot of applicable) {
    const productId = slot.row.productId as string
    const arr = slotsByProduct.get(productId)
    if (arr) arr.push(slot)
    else slotsByProduct.set(productId, [slot])
  }

  /**
   * AE.1 — plan a set of products from stock read INSIDE the caller's transaction, after
   * `lockProductStock`. Before AE.1 every product was planned up front from reads taken
   * before any write, then written chunk by chunk seconds later with absolute values — a
   * sale committed in between was overwritten (measured: ADJUST +5 on 10 with one sale in
   * the window wrote 15, not 14). Reading under the lock closes that window.
   *
   * Row slots are reset first, so a chunk that rolled back and is retried per product
   * never keeps a verdict computed from the discarded attempt.
   */
  const planProducts = async (db: Prisma.TransactionClient, chunkProductIds: string[]): Promise<ProductPlan[]> => {
    const chunkSlots = chunkProductIds.flatMap((id) => slotsByProduct.get(id) ?? [])
    for (const slot of chunkSlots) {
      slot.error = undefined
      slot.warehouseApplied = false
      slot.channelApplied = false
    }

    // ── Batched pre-reads (fixed query count regardless of row count) ───────────
    const [locLevels, allLevels, productMeta, allListings, memberships] = await Promise.all([
      wantsWarehouse && chunkProductIds.length > 0
        ? db.stockLevel.findMany({
            where: { locationId: location.id, productId: { in: chunkProductIds }, variationId: null },
            select: { id: true, productId: true, quantity: true, reserved: true },
          })
        : [],
      // IM.3.3 — loaded for CHANNEL targets too: the explicit writer needs the
      // per-product FBA bucket to resolve (and exclude) FBA-backed listings.
      chunkProductIds.length > 0
        ? db.stockLevel.findMany({
            where: { productId: { in: chunkProductIds } },
            select: {
              id: true, productId: true, locationId: true, variationId: true,
              quantity: true, available: true,
              location: { select: { type: true, code: true, syncRoutes: true, isActive: true } },
            },
          })
        : [],
      chunkProductIds.length > 0
        ? db.product.findMany({
            where: { id: { in: chunkProductIds } },
            select: { id: true, sku: true, fulfillmentMethod: true },
          })
        : [],
      chunkProductIds.length > 0
        ? db.channelListing.findMany({
            where: { productId: { in: chunkProductIds } },
            select: {
              id: true, productId: true, channel: true, region: true, marketplace: true,
              externalListingId: true, quantity: true, masterQuantity: true, stockBuffer: true,
              followMasterQuantity: true, fulfillmentMethod: true, quantityOverride: true,
              listingStatus: true, isPublished: true, syncPaused: true, sourceLocationCodes: true, offerClosedAt: true, channelConnectionId: true,
            },
          })
        : [],
      wantsWarehouse && chunkProductIds.length > 0
        ? db.sharedListingMembership.findMany({
            where: { productId: { in: chunkProductIds }, status: 'ACTIVE' },
            select: { sku: true, itemId: true, marketplace: true, productId: true, lastQtyPushed: true, followPool: true, stockBuffer: true, pinnedQuantity: true, channelConnectionId: true },
          })
        : [],
    ])

    const locLevelByProduct = new Map(locLevels.map((l) => [l.productId, l] as const))
    const metaByProduct = new Map(productMeta.map((p) => [p.id, p] as const))
    const levelsByProduct = new Map<string, typeof allLevels>()
    for (const lvl of allLevels) {
      const arr = levelsByProduct.get(lvl.productId)
      if (arr) arr.push(lvl)
      else levelsByProduct.set(lvl.productId, [lvl])
    }
    const listingsByProduct = new Map<string, typeof allListings>()
    for (const cl of allListings) {
      const arr = listingsByProduct.get(cl.productId)
      if (arr) arr.push(cl)
      else listingsByProduct.set(cl.productId, [cl])
    }
    const membershipsByProduct = new Map<string, typeof memberships>()
    for (const m of memberships) {
      if (!m.productId) continue
      const arr = membershipsByProduct.get(m.productId)
      if (arr) arr.push(m)
      else membershipsByProduct.set(m.productId, [m])
    }
    // Shared stock — which of the chunk's products sell from another business's pool (their listings
    // follow the pool, whatever this import does to this business's own rows), and which left one
    // (an uncounted own stock then means 0). Read in the chunk's transaction, under its lock.
    const stockSources = await loadSyncLedgers(db, chunkProductIds)
    // IM.3.3 — per-product FBA bucket for listing-method resolution in the
    // explicit channel path (cascade computes its own inline, unchanged).
    const fbaBucketByProduct = new Map<string, number>()
    for (const lvl of allLevels) {
      if (lvl.location?.type === 'AMAZON_FBA') {
        fbaBucketByProduct.set(lvl.productId, (fbaBucketByProduct.get(lvl.productId) ?? 0) + lvl.quantity)
      }
    }

    // ── Plan: per-product movement chains + channel arithmetic (in memory) ──────
    const plans = new Map<string, ProductPlan>()
    const planFor = (productId: string): ProductPlan => {
      let plan = plans.get(productId)
      if (!plan) {
        const lvl = locLevelByProduct.get(productId)
        plan = {
          productId,
          sku: metaByProduct.get(productId)?.sku ?? '?',
          rowSlots: [],
          movements: [],
          stockLevelId: lvl?.id ?? null,
          baseQty: lvl?.quantity ?? 0,
          reserved: lvl?.reserved ?? 0,
          finalQty: lvl?.quantity ?? 0,
          newTotalStock: null,
          cascadeWrites: [],
          snapshotWrites: [],
          explicitWrites: [],
          queueRows: [],
        }
        plans.set(productId, plan)
      }
      return plan
    }

    // Explicit CHANNEL/BOTH targets: listingId → owning plan + listing row.
    // Populated in file order; the FINAL effective value per listing is what
    // gets written and enqueued (the per-row engine wrote every intermediate
    // value and coalesced the queue rows — same net outcome, one write).
    const listingEffectiveQty = new Map<string, number>()
    const explicitTargets = new Map<string, { plan: ProductPlan; listing: (typeof allListings)[number] }>()

    for (const slot of chunkSlots) {
      if (slot.skipped || slot.error) continue
      const row = slot.row
      const productId = row.productId as string

      // IM.3.3 — server-side identity re-validation. Apply consumes the
      // client's preview rows; the (productId, resolvedSku) pair must still
      // match the live catalog or the row is refused (tampered payload, or a
      // product renamed/deleted since preview).
      const identity = metaByProduct.get(productId)
      if (!identity || identity.sku !== row.resolvedSku) {
        slot.error = identity
          ? `Row identity mismatch (SKU is now '${identity.sku}') — re-run Preview`
          : 'Product no longer exists — re-run Preview'
        continue
      }

      const plan = planFor(productId)
      plan.rowSlots.push(slot)

      // ── Warehouse chain (dup-SKU rows stay sequentially correct) ──
      if (wantsWarehouse) {
        if (mode === 'SET') {
          const delta = row.quantity - plan.finalQty
          if (row.quantity < 0) {
            slot.error =
              `applyStockMovement: would drive StockLevel quantity negative ` +
              `(product=${productId} location=${location.id} ` +
              `before=${plan.finalQty} change=${delta})`
            continue
          }
          if (delta !== 0) {
            plan.movements.push({
              change: delta,
              quantityBefore: plan.finalQty,
              balanceAfter: row.quantity,
              notes: row.notes ?? `[SET ${row.quantity}] ${row.raw}`,
            })
            plan.finalQty = row.quantity
          }
          slot.warehouseApplied = true
        } else if (row.quantity !== 0) {
          const next = plan.finalQty + row.quantity
          if (next < 0) {
            slot.error =
              `applyStockMovement: would drive StockLevel quantity negative ` +
              `(product=${productId} location=${location.id} ` +
              `before=${plan.finalQty} change=${row.quantity})`
            continue
          }
          plan.movements.push({
            change: row.quantity,
            quantityBefore: plan.finalQty,
            balanceAfter: next,
            notes: row.notes ?? `[ADJUST ${row.quantity > 0 ? '+' : ''}${row.quantity}] ${row.raw}`,
          })
          plan.finalQty = next
          slot.warehouseApplied = true
        }
        // ADJUST of 0 is a valid no-op (parity: no movement, row still succeeds)
      }

      // ── Channel listing arithmetic (explicit CHANNEL/BOTH writes) ──
      if (wantsChannel) {
        const cls = (listingsByProduct.get(productId) ?? [])
          .filter((cl) => cl.listingStatus !== 'ENDED')
          .filter((cl) => EXPLICIT_CHANNELS.has(cl.channel))
          // IM.3.3 — FBA-backed listings are Amazon-managed: never write their
          // local quantity (the old engine wrote it and relied on the dispatch
          // guard to block only the marketplace push).
          .filter((cl) => resolveListingFulfillmentMethod({
            listingFulfillmentMethod: cl.fulfillmentMethod,
            channel: cl.channel,
            fbaBucket: fbaBucketByProduct.get(productId) ?? 0,
            productFulfillmentMethod: metaByProduct.get(productId)?.fulfillmentMethod ?? null,
          }) === 'FBM')
          .filter((cl) => !row.channel || cl.channel === row.channel)
          .filter((cl) => !row.marketplace || cl.marketplace === row.marketplace)
        if (cls.length === 0) {
          const filterDesc = [row.channel, row.marketplace].filter(Boolean).join('/')
          const msg = `No active channel listing matches${filterDesc ? ` (${filterDesc})` : ''}`
          if (target === 'CHANNEL') slot.error = msg
          // BOTH: warehouse already applied — surfaced via channelApplied=false
        } else {
          for (const cl of cls) {
            const current = listingEffectiveQty.get(cl.id) ?? cl.quantityOverride ?? cl.quantity ?? 0
            const newQty = Math.max(0, mode === 'SET' ? row.quantity : current + row.quantity)
            listingEffectiveQty.set(cl.id, newQty)
            explicitTargets.set(cl.id, { plan, listing: cl })
          }
          slot.channelApplied = true
        }
      }
    }

    // Per-product explicit-listing id set (the cascade must not double-write
    // these — the explicit channel value wins, exactly like the old engine's
    // channel block overwriting the cascade's value).
    const explicitIdsByProduct = new Map<string, Set<string>>()
    for (const [listingId, t] of explicitTargets) {
      const set = explicitIdsByProduct.get(t.plan.productId) ?? new Set<string>()
      set.add(listingId)
      explicitIdsByProduct.set(t.plan.productId, set)
    }



    // ── Plan: ONE cascade per product at FINAL state ────────────────────────────
    for (const plan of plans.values()) {
      if (!wantsWarehouse || plan.movements.length === 0) continue
      const { productId } = plan
      const meta = metaByProduct.get(productId)
      const explicitIds = explicitIdsByProduct.get(productId) ?? new Set<string>()

      // Recompute totalStock + pools in memory, substituting this import's
      // final qty for the import-location row (recomputeProductTotalStock /
      // cascadeQuantityToListings parity: WAREHOUSE-only pool, FBA bucket).
      let total = 0
      let warehouseAvailable = 0
      let fbaBucket = 0
      // SC.1b — routed-ledger rows (import-substituted) for the derivation core.
      const scLedger: { locationCode: string; available: number; syncRoutes: string[] }[] = []
      let sawImportRow = false
      for (const lvl of levelsByProduct.get(productId) ?? []) {
        const isImportRow = lvl.locationId === location.id && lvl.variationId === null
        if (isImportRow) sawImportRow = true
        const qty = isImportRow ? plan.finalQty : lvl.quantity
        const avail = isImportRow ? plan.finalQty - plan.reserved : lvl.available
        if (lvl.location?.type === 'WAREHOUSE') {
          total += qty
          warehouseAvailable += avail
          // Step 2 — a switched-off warehouse feeds no listing (loadSyncLedgers' rule).
          if ((lvl.location as { isActive?: boolean | null }).isActive !== false) {
            scLedger.push({
              locationCode: (lvl.location as { code?: string })?.code ?? '?',
              available: avail,
              syncRoutes: (lvl.location as { syncRoutes?: string[] })?.syncRoutes ?? [],
            })
          }
        } else if (lvl.location?.type === 'AMAZON_FBA') {
          fbaBucket += lvl.quantity
        }
      }
      if (!sawImportRow && location.type === 'WAREHOUSE') {
        // Level row doesn't exist yet — the chunk write will create it.
        total += plan.finalQty
        warehouseAvailable += plan.finalQty
        if (location.isActive !== false) {
          scLedger.push({
            locationCode: location.code ?? '?',
            available: plan.finalQty,
            syncRoutes: location.syncRoutes ?? [],
          })
        }
      }
      plan.newTotalStock = total
      const netChange = plan.finalQty - plan.baseQty
      // Shared stock — a pooled product's listings follow the pool (door 1), not the rows this import
      // wrote; any other product follows this import's final rows, exactly as before.
      const source = stockSources.get(productId)
      const pooledSource = source?.source.kind === 'pool' ? source : undefined
      // Step 2 — the business's "Sells from" lists ride on the planned ledger as on the loader's own ledger.
      const listingLedger = pooledSource ? pooledSource.ledger : syncLedgerOf(scLedger, { marketSources: source?.ledger.marketSources })
      const uncountedIsZero = source?.uncountedIsZero ?? false
      const snapshotTotal = pooledSource ? pooledSource.quantity : total

      for (const listing of listingsByProduct.get(productId) ?? []) {
        if (explicitIds.has(listing.id)) continue // explicit value wins (BOTH)
        // AS.5 — cascade parity: same dispatch-guard-aligned resolver as
        // cascadeQuantityToListings (FBA-signal veto for AMAZON listings).
        const method = resolveCascadePushMethod({
          listingFulfillmentMethod: listing.fulfillmentMethod,
          channel: listing.channel,
          fbaBucket,
          productFulfillmentMethod: meta?.fulfillmentMethod ?? null,
        })
        // SC.1b — the derivation core is the quantity authority here too
        // (routing + pause + policy + pin + FBA precedence, import-substituted
        // ledger). PAUSED/UNCOUNTED/PINNED/FBA → no cascade write from import.
        const scRes = resolveIntendedQuantity({
          channel: listing.channel,
          marketplace: listing.marketplace,
          isFba: method === 'FBA',
          offerClosed: !!(listing as { offerClosedAt?: Date | null }).offerClosedAt,
          followMasterQuantity: listing.followMasterQuantity,
          // Cascade parity: a still-draft is held like a paused listing, as in cascadeQuantityToListings.
          syncPaused: ((listing as { syncPaused?: boolean }).syncPaused ?? false) || isStillDraftListing(listing),
          pinnedQuantity: listing.quantity,
          stockBuffer: listing.stockBuffer ?? 0,
          sourceLocationCodes: pooledSource ? [] : (listing as { sourceLocationCodes?: string[] }).sourceLocationCodes ?? [],
          channelPolicy: policyFor(scPoliciesImport, listing.channel, listing.marketplace, (listing as { channelConnectionId?: string | null }).channelConnectionId),
          ledger: listingLedger,
          uncountedIsZero,
        })
        const newListingQty = scRes.kind === 'FOLLOW' ? scRes.quantity : null
        if (newListingQty != null && newListingQty !== listing.quantity) {
          plan.cascadeWrites.push({ listingId: listing.id, masterQuantity: snapshotTotal, quantity: newListingQty })
          if (QUANTITY_PUSH_CHANNELS.has(listing.channel)) {
            plan.queueRows.push({
              id: randomUUID(),
              kind: 'CASCADE',
              productId,
              data: {
                productId,
                channelListingId: listing.id,
                targetChannel: listing.channel as any,
                targetRegion: listing.region,
                syncStatus: 'PENDING' as any,
                syncType: 'QUANTITY_UPDATE',
                holdUntil,
                externalListingId: listing.externalListingId,
                maxRetries: 3,
                payload: {
                  source: 'STOCK_MOVEMENT',
                  productId,
                  channel: listing.channel,
                  marketplace: listing.marketplace,
                  quantity: newListingQty,
                  oldQuantity: listing.quantity,
                  masterQuantity: snapshotTotal,
                  stockBuffer: listing.stockBuffer ?? 0,
                  reason: 'MANUAL_ADJUSTMENT',
                  change: netChange,
                  referenceType: 'BulkImport',
                  referenceId: jobId,
                },
              },
            })
          }
        } else if (listing.masterQuantity !== snapshotTotal) {
          plan.snapshotWrites.push({ listingId: listing.id, masterQuantity: snapshotTotal })
        }
      }

      // Shared-SKU eBay fan-out — once per product at the final pool value (the
      // per-row engine enqueued one batch per row; the dispatcher's no-op guard
      // made the extras harmless but wasteful).
      const shared = membershipsByProduct.get(productId) ?? []
      if (shared.length > 0) {
        // SC.1b — per-membership derivation (followPool / routing / buffer /
        // policy); non-FOLLOW members never fan out from imports either.
        const scQty = new Map<string, number>()
        const scEligible = shared.filter((m) => {
          const r = resolveMembershipIntended({
            marketplace: (m as { marketplace: string }).marketplace,
            followPool: (m as { followPool?: boolean }).followPool ?? true,
            pinnedQuantity: (m as { pinnedQuantity?: number | null }).pinnedQuantity ?? null,
            stockBuffer: (m as { stockBuffer?: number }).stockBuffer ?? 0,
            channelPolicy: policyFor(scPoliciesImport, 'EBAY', (m as { marketplace: string }).marketplace, (m as { channelConnectionId?: string | null }).channelConnectionId),
            ledger: listingLedger,
            uncountedIsZero,
          })
          // A fixed number (shared stock step 3) is sent until the variant shows it; then it is a no-op.
          if (r.kind === 'PINNED' && r.quantity != null) {
            scQty.set(`${(m as { itemId: string }).itemId} ${(m as { sku: string }).sku}`, r.quantity)
            return true
          }
          if (r.kind !== 'FOLLOW') return false
          scQty.set(`${(m as { itemId: string }).itemId} ${(m as { sku: string }).sku}`, r.quantity)
          return true
        })
        for (const fanoutRow of buildSharedFanoutRows(scEligible as Array<SharedMembershipRow & { lastQtyPushed: number | null }>, (m) => scQty.get(`${m.itemId} ${m.sku}`) ?? 0, holdUntil)) {
          plan.queueRows.push({
            id: randomUUID(),
            kind: 'CASCADE',
            productId,
            data: { ...fanoutRow, payload: fanoutRow.payload as unknown as Prisma.InputJsonValue } as Prisma.OutboundSyncQueueCreateManyInput,
          })
        }
      }
    }

    // ── Plan: explicit CHANNEL/BOTH writes — final effective value per listing ──
    for (const [listingId, t] of explicitTargets) {
      const finalQty = listingEffectiveQty.get(listingId)
      if (finalQty === undefined) continue
      // BOTH folds the cascade's masterQuantity snapshot into the explicit
      // write; CHANNEL-only never touches masterQuantity (parity with IM.2).
      const masterQuantity = target === 'BOTH' ? t.plan.newTotalStock : null
      t.plan.explicitWrites.push({ listingId, quantity: finalQty, masterQuantity })
      t.plan.queueRows.push({
        id: randomUUID(),
        kind: 'IMPORT',
        productId: t.plan.productId,
        data: {
          productId: t.plan.productId,
          channelListingId: listingId,
          targetChannel: t.listing.channel as any,
          targetRegion: t.listing.region,
          syncStatus: 'PENDING' as any,
          syncType: 'QUANTITY_UPDATE',
          holdUntil,
          externalListingId: t.listing.externalListingId,
          maxRetries: 3,
          payload: {
            source: 'STOCK_IMPORT',
            productId: t.plan.productId,
            channel: t.listing.channel,
            marketplace: t.listing.marketplace,
            quantity: finalQty,
            oldQuantity: t.listing.quantity,
            pinOverride,
            reason: 'MANUAL_ADJUSTMENT',
            referenceType: 'BulkImport',
            referenceId: jobId,
            // IM.3.4 — full before-state so a batch revert can restore the
            // listing exactly (incl. pin state) instead of guessing.
            prior: {
              quantity: t.listing.quantity,
              quantityOverride: t.listing.quantityOverride,
              followMasterQuantity: t.listing.followMasterQuantity,
            },
          },
        },
      })
    }

    return [...plans.values()]
  }

  // ── Write: chunked transactions with set-based updates ──────────────────────
  const failedProducts = new Set<string>()
  const CHUNK_PRODUCTS = Math.max(1, Math.min(200, Number(process.env.NEXUS_IMPORT_CHUNK_PRODUCTS) || 50))

  const writeChunk = async (tx: Prisma.TransactionClient, chunk: ProductPlan[]) => {
    // 1. StockLevel — set-based update for existing rows, createMany for new
    const slUpdates = chunk.filter((p) => p.movements.length > 0 && p.stockLevelId)
    if (slUpdates.length > 0) {
      const ids = slUpdates.map((p) => p.stockLevelId as string)
      const qtys = slUpdates.map((p) => p.finalQty)
      await tx.$executeRaw`
        UPDATE "StockLevel" AS sl
        SET quantity = u.qty,
            available = u.qty - sl.reserved,
            "lastSyncedAt" = now(),
            "lastUpdatedAt" = now()
        FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${qtys}::int[]) AS qty) AS u
        WHERE sl.id = u.id`
      // Step 3 cases — a sheet that lowered units opens sealed cases (loose first, then a case: the clamp); one that
      // raised them changes no count. Under the chunk's product lock (applyProducts). New levels have no case row.
      await keepCasesInTx(tx, slUpdates.map((p) => ({ stockLevelId: p.stockLevelId as string, quantityAfter: p.finalQty })))
    }
    const slCreates = chunk.filter((p) => p.movements.length > 0 && !p.stockLevelId)
    if (slCreates.length > 0) {
      await tx.stockLevel.createMany({
        data: slCreates.map((p) => ({
          locationId: location.id,
          productId: p.productId,
          variationId: null,
          quantity: p.finalQty,
          reserved: 0,
          available: p.finalQty,
          syncStatus: 'SYNCED',
          lastSyncedAt: new Date(),
        })),
      })
    }

    // 2. StockMovement audit rows — one per applied row, chain preserved
    const movementRows = chunk.flatMap((p) =>
      p.movements.map((m) => ({
        productId: p.productId,
        variationId: null,
        warehouseId: null,
        locationId: location.id,
        change: m.change,
        balanceAfter: m.balanceAfter,
        quantityBefore: m.quantityBefore,
        reason: 'MANUAL_ADJUSTMENT' as const,
        referenceType: 'BulkImport',
        referenceId: jobId,
        notes: m.notes,
        actor: 'bulk-import',
      })),
    )
    if (movementRows.length > 0) await tx.stockMovement.createMany({ data: movementRows })

    // 3. Product.totalStock (recomputed in memory — WAREHOUSE-only sum)
    const totals = chunk.filter((p) => p.movements.length > 0 && p.newTotalStock != null)
    if (totals.length > 0) {
      const ids = totals.map((p) => p.productId)
      const values = totals.map((p) => p.newTotalStock as number)
      await tx.$executeRaw`
        UPDATE "Product" AS p
        SET "totalStock" = u.total, "updatedAt" = now()
        FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${values}::int[]) AS total) AS u
        WHERE p.id = u.id`
    }

    // 4. ChannelListing writes — cascade / snapshot-only / explicit
    const cascades = chunk.flatMap((p) => p.cascadeWrites)
    if (cascades.length > 0) {
      const ids = cascades.map((c) => c.listingId)
      const mqs = cascades.map((c) => c.masterQuantity)
      const qtys = cascades.map((c) => c.quantity)
      await tx.$executeRaw`
        UPDATE "ChannelListing" AS cl
        SET "masterQuantity" = u.mq,
            quantity = u.qty,
            "lastSyncStatus" = 'PENDING',
            "lastSyncedAt" = NULL,
            version = cl.version + 1,
            "updatedAt" = now()
        FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${mqs}::int[]) AS mq, unnest(${qtys}::int[]) AS qty) AS u
        WHERE cl.id = u.id`
    }
    const snapshots = chunk.flatMap((p) => p.snapshotWrites)
    if (snapshots.length > 0) {
      const ids = snapshots.map((s) => s.listingId)
      const mqs = snapshots.map((s) => s.masterQuantity)
      await tx.$executeRaw`
        UPDATE "ChannelListing" AS cl
        SET "masterQuantity" = u.mq, "updatedAt" = now()
        FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${mqs}::int[]) AS mq) AS u
        WHERE cl.id = u.id`
    }
    const explicits = chunk.flatMap((p) => p.explicitWrites)
    if (explicits.length > 0) {
      const ids = explicits.map((e) => e.listingId)
      const qtys = explicits.map((e) => e.quantity)
      const mqs = explicits.map((e) => e.masterQuantity)
      if (pinOverride) {
        await tx.$executeRaw`
          UPDATE "ChannelListing" AS cl
          SET quantity = u.qty,
              "masterQuantity" = COALESCE(u.mq, cl."masterQuantity"),
              "quantityOverride" = u.qty,
              "followMasterQuantity" = false,
              "lastSyncStatus" = 'PENDING',
              "lastSyncedAt" = NULL,
              version = cl.version + 1,
              "updatedAt" = now()
          FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${qtys}::int[]) AS qty, unnest(${mqs}::int[]) AS mq) AS u
          WHERE cl.id = u.id`
      } else {
        await tx.$executeRaw`
          UPDATE "ChannelListing" AS cl
          SET quantity = u.qty,
              "masterQuantity" = COALESCE(u.mq, cl."masterQuantity"),
              "lastSyncStatus" = 'PENDING',
              "lastSyncedAt" = NULL,
              version = cl.version + 1,
              "updatedAt" = now()
          FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${qtys}::int[]) AS qty, unnest(${mqs}::int[]) AS mq) AS u
          WHERE cl.id = u.id`
      }
    }

    // 5. Coalesce superseded PENDING quantity pushes, then insert fresh rows.
    // Queue-row ids are pre-generated so no read-back query is needed.
    const queueRows = chunk.flatMap((p) => p.queueRows)
    const coalesceIds = queueRows
      .map((q) => q.data.channelListingId)
      .filter((id): id is string => Boolean(id))
    if (coalesceIds.length > 0) await coalescePendingQuantityRows(tx, coalesceIds)
    if (queueRows.length > 0) {
      await createOutboundRows(tx, {
        data: queueRows.map((q) => ({ ...q.data, id: q.id })),
      })
    }
  }

  // AE.1 — lock, read, plan and write one set of products in ONE transaction. The lock is
  // the same one every stock writer takes first (stock-lock.ts), so a sale for a product in
  // this chunk either commits before the chunk reads its stock or waits until it commits.
  const applyProducts = async (tx: Prisma.TransactionClient, ids: string[]): Promise<ProductPlan[]> => {
    await lockProductStock(tx, ids)
    const chunkPlans = await planProducts(tx, ids)
    await writeChunk(tx, chunkPlans)
    return chunkPlans
  }

  const skippedCount = slots.filter((s) => s.skipped).length
  // Rows rejected by the integer precheck never reach a product plan, so the chunk
  // loop can't count them — fold them into the baseline so progress reaches total.
  // (Planning-stage errors are counted with their product's chunk.)
  const precheckFailed = slots.filter((s) => !s.skipped && s.error).length
  let processedRows = skippedCount + precheckFailed
  let doneSucceeded = 0
  let doneFailed = precheckFailed
  const report = async () => {
    if (!onProgress) return
    try {
      await onProgress({
        total: rows.length,
        processed: processedRows,
        succeeded: doneSucceeded,
        failed: doneFailed,
        skipped: skippedCount,
      })
    } catch {
      /* progress must never affect the apply */
    }
  }
  await report()

  let cancelled = false
  const committedPlans: ProductPlan[] = []
  const doneProducts = new Set<string>()
  for (let i = 0; i < productIds.length; i += CHUNK_PRODUCTS) {
    if (shouldAbort?.()) {
      cancelled = true
      break
    }
    const chunkIds = productIds.slice(i, i + CHUNK_PRODUCTS)
    try {
      committedPlans.push(...await prisma.$transaction((tx) => applyProducts(tx, chunkIds), { timeout: 30_000, maxWait: 10_000 }))
    } catch (chunkErr) {
      // Isolate: retry each product alone so one bad product fails alone and
      // per-row error reporting survives (the batch tx rolled back atomically).
      logger.warn('stock-import: chunk write failed — retrying per product', {
        products: chunkIds.length,
        error: chunkErr instanceof Error ? chunkErr.message : String(chunkErr),
      })
      for (const productId of chunkIds) {
        try {
          committedPlans.push(...await prisma.$transaction((tx) => applyProducts(tx, [productId]), { timeout: 15_000, maxWait: 10_000 }))
        } catch (productErr) {
          const msg = productErr instanceof Error ? productErr.message : String(productErr)
          failedProducts.add(productId)
          const productSlots = slotsByProduct.get(productId) ?? []
          for (const slot of productSlots) {
            if (!slot.error) {
              slot.error = msg
              slot.warehouseApplied = false
              slot.channelApplied = false
            }
          }
          logger.error('stock-import: product write failed', { productId, sku: productSlots[0]?.row.resolvedSku ?? '?', error: msg })
        }
      }
    }
    for (const productId of chunkIds) {
      doneProducts.add(productId)
      const productSlots = slotsByProduct.get(productId) ?? []
      processedRows += productSlots.length
      doneSucceeded += productSlots.filter((s) => !s.error).length
      doneFailed += productSlots.filter((s) => Boolean(s.error)).length
    }
    await report()
    // Durable live progress — the poll endpoint reads this row when the
    // in-memory registry has no entry (different process, or post-restart).
    await prisma.stockImportJob
      .update({
        where: { id: jobId },
        data: { processedRows, succeeded: doneSucceeded, failed: doneFailed, skipped: skippedCount, progressAt: new Date() },
      })
      .catch(() => {})
  }
  if (cancelled) {
    // Committed chunks stay committed; unwritten rows are closed honestly.
    for (const productId of productIds) {
      if (doneProducts.has(productId)) continue
      failedProducts.add(productId)
      for (const slot of slotsByProduct.get(productId) ?? []) {
        if (!slot.error) {
          slot.error = 'Cancelled before write'
          slot.warehouseApplied = false
          slot.channelApplied = false
        }
      }
    }
  }

  // ── After: BullMQ enqueue (bounded + circuit-broken adds; DB rows stay
  // PENDING for the drain cron when Redis is down — work is never lost) ──────
  const enqueueable = committedPlans
    .filter((p) => !failedProducts.has(p.productId))
    .flatMap((p) => p.queueRows)
  const ENQUEUE_BATCH = 25
  for (let i = 0; i < enqueueable.length; i += ENQUEUE_BATCH) {
    await Promise.all(
      enqueueable.slice(i, i + ENQUEUE_BATCH).map((q) =>
        q.kind === 'IMPORT'
          ? addJobSafely(
              outboundSyncQueue,
              'sync-job',
              { queueId: q.id, productId: q.productId, syncType: 'QUANTITY_UPDATE', source: 'STOCK_IMPORT' },
              withOutboundPriority({ delay: IMPORT_HOLD_MS, jobId: q.id }, 'QUANTITY_UPDATE'),
            )
          : addJobSafely(
              outboundSyncQueue,
              'sync-job',
              { queueId: q.id, productId: q.productId, syncType: 'QUANTITY_UPDATE', source: 'STOCK_MOVEMENT', reason: 'MANUAL_ADJUSTMENT' },
              withOutboundPriority({ delay: CASCADE_HOLD_MS, jobId: q.id }, 'QUANTITY_UPDATE', 'MANUAL_ADJUSTMENT'),
            ),
      ),
    )
  }

  // ── After: 1.8 (2026-10-13) — the listings the import wrote moved their version (each write bumps it): open screens
  // are told, so an open Matrix re-reads them instead of writing over them on its old read. ─────────────────────────
  {
    const written = committedPlans.filter((p) => !failedProducts.has(p.productId))
    const followed = written.flatMap((p) => p.cascadeWrites.map((w) => w.listingId))
    const explicit = written.flatMap((p) => p.explicitWrites.map((w) => w.listingId))
    if (followed.length) announceListingValues(followed, ['quantity'], 'stock-import')
    if (explicit.length) announceListingValues(explicit, pinOverride ? ['quantityMode', 'quantity'] : ['quantity'], 'stock-import')
  }

  // ── After: stockout transitions — once per product (initial → final
  // available); a momentary mid-file dip no longer opens a phantom stockout.
  for (const plan of committedPlans) {
    if (failedProducts.has(plan.productId) || plan.movements.length === 0) continue
    try {
      await handleMovementStockoutTransition({
        productId: plan.productId,
        sku: plan.sku,
        locationId: location.id,
        prevAvailable: plan.baseQty - plan.reserved,
        nextAvailable: plan.finalQty - plan.reserved,
      })
    } catch (err) {
      logger.warn('stock-import: stockout hook failed', {
        productId: plan.productId,
        err: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // ── After: read-cache refresh — once per product, bounded concurrency,
  // fire-and-forget (ES.4 parity: the reconcile cron heals any miss). ────────
  const refreshIds = committedPlans
    .filter((p) => !failedProducts.has(p.productId) && p.movements.length > 0)
    .map((p) => p.productId)
  if (refreshIds.length > 0) {
    void (async () => {
      const pending = [...refreshIds]
      await Promise.all(
        Array.from({ length: Math.min(4, pending.length) }, async () => {
          for (let id = pending.shift(); id !== undefined; id = pending.shift()) {
            await productReadCacheService.refresh(id).catch((err) =>
              logger.warn('stock-import: read-cache refresh failed (reconcile cron will heal)', {
                productId: id,
                err: err instanceof Error ? err.message : String(err),
              }),
            )
          }
        }),
      )
    })()
  }

  // ── Finalize ────────────────────────────────────────────────────────────────
  let succeeded = 0
  let failed = 0
  let skipped = 0
  const results: ApplyResult['results'] = slots.map((s) => {
    const inputs = {
      quantity: s.row.quantity,
      ...(s.row.channel ? { channel: s.row.channel } : {}),
      ...(s.row.marketplace ? { marketplace: s.row.marketplace } : {}),
    }
    if (s.skipped) {
      skipped++
      return { sku: s.row.resolvedSku ?? '?', raw: s.row.raw, applied: false, error: s.error, ...inputs }
    }
    if (s.error) {
      failed++
      return {
        sku: s.row.resolvedSku as string,
        raw: s.row.raw,
        applied: false,
        warehouseApplied: s.warehouseApplied,
        channelApplied: s.channelApplied,
        error: s.error,
        ...inputs,
      }
    }
    succeeded++
    return {
      sku: s.row.resolvedSku as string,
      raw: s.row.raw,
      applied: true,
      warehouseApplied: s.warehouseApplied,
      channelApplied: s.channelApplied,
      ...inputs,
    }
  })

  // Close job
  await prisma.stockImportJob.update({
    where: { id: jobId },
    data: {
      succeeded,
      failed,
      skipped,
      status: cancelled ? 'CANCELLED' : failed === 0 ? 'APPLIED' : succeeded > 0 ? 'PARTIAL' : 'FAILED',
      appliedAt: new Date(),
      processedRows,
      progressAt: new Date(),
      ...(cancelled ? { errorSummary: 'Cancelled by operator — rows not yet written were left unapplied.' } : {}),
      results: results as any,
    },
  })

  // SC.4 — apply sync-control columns (follow/buffer) AFTER stock writes, so
  // control changes act on the post-import pool state. Same primitives +
  // audit semantics as the Sync Control tab; FBA always skipped.
  let controls: ApplyResult['controls']
  try {
    controls = await applyControlColumns(rows, jobId)
  } catch (err) {
    logger.warn('stock-import: control-column pass failed (stock writes unaffected)', {
      jobId,
      error: err instanceof Error ? err.message : String(err),
    })
  }

  return { jobId, succeeded, failed, skipped, total: rows.length, results, ...(controls ? { controls } : {}) }
}

/** SC.4 — apply follow/buffer columns from an import sheet. Row scope: the
 *  row's channel+marketplace listing when given, else ALL of the product's
 *  listings on AMAZON+EBAY. Values route through the same primitives as the
 *  Sync Control tab (correct write shapes, FBA fail-closed, enqueue) and land
 *  in SyncControlAudit with actor import:<jobId>. */
export async function applyControlColumns(
  rows: PreviewRow[],
  jobId: string,
): Promise<ApplyResult['controls'] | undefined> {
  const actor = `import:${jobId}`
  const out: { followSet: number; pinned: number; paused: number; buffered: number; skippedFba: number; invalid: number; skippedInactive?: number; partialError?: string } =
    { followSet: 0, pinned: 0, paused: 0, buffered: 0, skippedFba: 0, invalid: 0 }
  const withControls = rows.filter((r) => (r.follow !== undefined && r.follow !== null && String(r.follow).trim() !== '') || r.buffer !== undefined)
  if (withControls.length === 0) return undefined

  const { setFollowMasterQuantity, setStockBuffer } = await import('./follow-master.service.js')
  const resumeProducts = new Set<string>()
  // Build shape v2 (P13) — a listing whose selling is paused (Inactive: the product sheet's Pause offer, or Amazon's
  // market close) takes no quantity from a sheet: Follow, Pinned and Buffer write the exact listings that sell, and the
  // paused ones are counted. Resuming is the product sheet's Status column, never an import side effect.
  const counted = new Set<string>()
  const sellingCoordinates = async (productIds: string[], channel: string, markets: string[] | 'ALL') => {
    const listings = await prisma.channelListing.findMany({
      where: { productId: { in: productIds }, channel: channel as never, ...(markets === 'ALL' ? {} : { marketplace: { in: markets } }), listingStatus: { not: 'ENDED' } },
      select: { id: true, productId: true, channel: true, marketplace: true, channelConnectionId: true, aliasKey: true, offerClosedAt: true },
    })
    for (const l of listings) if (sellingPaused(l)) counted.add(l.id)
    out.skippedInactive = counted.size || undefined
    return listings.filter((l) => !sellingPaused(l)).map(({ productId, channel: ch, marketplace, channelConnectionId, aliasKey }) => ({ productId, channel: ch, marketplace, channelConnectionId, aliasKey }))
  }

  type Group = { productIds: Set<string>; markets: Set<string> }
  const groups = new Map<string, Group>() // `${mode}|${channel}` → group
  const pauseTargets: Array<{ productId: string; channel?: string; marketplace?: string }> = []
  const bufferGroups = new Map<string, Group & { buffer: number }>()

  for (const r of withControls) {
    if (!r.productId) continue
    const mode = parseFollowCell(r.follow)
    if (mode === undefined) {
      out.invalid++
      continue
    }
    const channels = r.channel ? [r.channel.toUpperCase()] : ['AMAZON', 'EBAY']
    if (mode === 'PAUSED') {
      pauseTargets.push({ productId: r.productId, channel: r.channel?.toUpperCase(), marketplace: r.marketplace })
    } else if (mode === 'FOLLOW' || mode === 'PINNED') {
      for (const ch of channels) {
        const key = `${mode}|${ch}`
        const g = groups.get(key) ?? { productIds: new Set(), markets: new Set() }
        g.productIds.add(r.productId)
        if (r.marketplace) g.markets.add(r.marketplace)
        groups.set(key, g)
      }
      resumeProducts.add(r.productId)
    }
    if (r.buffer !== undefined && Number.isFinite(r.buffer) && r.buffer >= 0) {
      for (const ch of channels) {
        const key = `buf|${ch}|${Math.trunc(r.buffer)}`
        const g = bufferGroups.get(key) ?? { productIds: new Set(), markets: new Set(), buffer: Math.trunc(r.buffer) }
        g.productIds.add(r.productId)
        if (r.marketplace) g.markets.add(r.marketplace)
        bufferGroups.set(key, g)
      }
    }
  }

  // Explicit FOLLOW/PINNED clears a pause (the sheet states the desired mode).
  if (resumeProducts.size > 0) {
    // 1.8 — the resume moves the version, and open screens are told (an open Matrix re-reads it).
    const resuming = (await prisma.channelListing.findMany({ where: { productId: { in: [...resumeProducts] }, syncPaused: true }, select: { id: true } }).catch(() => [])).map((l) => l.id)
    await prisma.channelListing.updateMany({
      where: { productId: { in: [...resumeProducts] }, syncPaused: true },
      data: { syncPaused: false, version: { increment: 1 } },
    }).catch(() => {})
    if (resuming.length) announceListingValues(resuming, ['syncState'], 'stock-import')
    // Round 5 (2026-10-01) — a resume like Sync Control's: the prices held while those listings were paused are sent
    // once now, at the price each carries (the price door's `sendHeldPrices`; it never throws).
    try {
      const { sendHeldPrices } = await import('./pim/channel-price-write.service.js')
      await sendHeldPrices({ productIds: [...resumeProducts], actor, cause: 'resume' })
    } catch (error) {
      logger.warn('stock import: held prices not sent after the resume; the next resume or price change sends them', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  for (const [key, g] of groups) {
    const [mode, channel] = key.split('|')
    const markets = g.markets.size > 0 ? [...g.markets] : 'ALL' as const
    const coordinates = await sellingCoordinates([...g.productIds], channel, markets)
    if (coordinates.length === 0) continue
    const r = await setFollowMasterQuantity({
      productIds: [...g.productIds],
      channel: channel as never,
      markets,
      follow: mode === 'FOLLOW',
      actor,
      coordinates,
    })
    if (mode === 'FOLLOW') out.followSet += r.updated
    else out.pinned += r.updated
    out.skippedFba += r.skippedFba
    // SCT.3 — the chunked service can stop mid-bulk after commits; the import
    // summary must not report a half-applied Follow as clean.
    if (r.error) out.partialError = out.partialError ? `${out.partialError} · ${r.error}` : `${mode} ${channel}: ${r.error}`
  }

  for (const g of bufferGroups.values()) {
    const markets = g.markets.size > 0 ? [...g.markets] : 'ALL' as const
    const coordinates = await sellingCoordinates([...g.productIds], 'AMAZON', markets)
    if (coordinates.length === 0) continue
    const r = await setStockBuffer({
      productIds: [...g.productIds],
      channel: 'AMAZON' as never,
      markets,
      buffer: g.buffer,
      actor,
      coordinates,
    })
    out.buffered += (r as { updated?: number }).updated ?? 0
    out.skippedFba += (r as { skippedFba?: number }).skippedFba ?? 0
    const be = (r as { error?: string }).error
    if (be) out.partialError = out.partialError ? `${out.partialError} · ${be}` : `BUFFER: ${be}`
  }

  if (pauseTargets.length > 0) {
    const listings = await prisma.channelListing.findMany({
      where: { OR: pauseTargets.map((t) => ({
        productId: t.productId,
        ...(t.channel ? { channel: t.channel } : {}),
        ...(t.marketplace ? { marketplace: t.marketplace } : {}),
      })) },
      select: { id: true, productId: true, channel: true, marketplace: true, fulfillmentMethod: true, syncPaused: true, product: { select: { fulfillmentMethod: true, sku: true } } },
    })
    const eligible = listings.filter((l) => {
      const fba = l.fulfillmentMethod === 'FBA' || (l.fulfillmentMethod == null && l.product?.fulfillmentMethod === 'FBA') || l.product?.fulfillmentMethod === 'FBA'
      if (fba) out.skippedFba++
      return !fba && !l.syncPaused
    })
    if (eligible.length > 0) {
      const u = await prisma.channelListing.updateMany({ where: { id: { in: eligible.map((l) => l.id) } }, data: { syncPaused: true, version: { increment: 1 } } })
      out.paused += u.count
      if (u.count) announceListingValues(eligible.map((l) => l.id), ['syncState'], 'stock-import')
    }
    await prisma.syncControlAudit.createMany({
      data: eligible.map((l) => ({
        actor, scopeType: 'LISTING', scopeId: l.id,
        scopeName: `${l.product?.sku}@${l.channel}:${l.marketplace}`,
        field: 'syncPaused', after: { syncPaused: true } as object,
      })),
    }).catch(() => {})
  }

  logger.info('stock-import: sync-control columns applied', { jobId, ...out })
  return out
}

/**
 * IM.3.2 — close any StockImportJob stuck in APPLYING (server restarted or
 * crashed mid-apply). Committed chunks are already durable; the row is
 * finalized as PARTIAL with an honest summary. Called at API boot and lazily
 * from the progress endpoint when it polls a stale APPLYING row.
 */
export async function recoverStuckImportJobs(staleMs = 5 * 60_000): Promise<number> {
  const cutoff = new Date(Date.now() - staleMs)
  const stuck = await prisma.stockImportJob.findMany({
    where: {
      status: 'APPLYING',
      OR: [
        { progressAt: { lt: cutoff } },
        { progressAt: null, createdAt: { lt: cutoff } },
      ],
    },
    select: { id: true },
  })
  let healed = 0
  for (const job of stuck) {
    const res = await prisma.stockImportJob.updateMany({
      where: { id: job.id, status: 'APPLYING' },
      data: {
        status: 'PARTIAL',
        errorSummary:
          'Interrupted — the server restarted mid-apply. Counts reflect rows recorded before the interruption.',
        appliedAt: new Date(),
      },
    })
    healed += res.count
  }
  if (healed > 0) logger.warn('stock-import: healed stuck APPLYING jobs', { healed })
  return healed
}

// ── Batch revert (IM.3.4) ────────────────────────────────────────────────────

export class RevertNotAllowedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RevertNotAllowedError'
  }
}

export interface RevertResult {
  revertJobId: string
  warehouse: { products: number; succeeded: number; failed: number }
  channel: { restored: number; skippedNoPrior: number }
}

/**
 * IM.3.4 — one-click revert of an applied import.
 *
 * Warehouse side is EXACT: the net change per product is read back from the
 * movement ledger (referenceType=BulkImport, referenceId=jobId) and inverted
 * through the normal apply engine — full audit trail, cascade, outbound
 * sync, stockout + read-cache handling for free. The revert shows up in
 * history as its own job ("↩ revert of …").
 *
 * Channel side restores each explicitly-written listing from the import's
 * own queue-row payloads: `prior` (IM.3.4+ imports — exact, incl. pin
 * state) or `oldQuantity` (older imports). Listings without recorded
 * before-state are skipped and reported, never guessed.
 *
 * Guards: only finished jobs; at most once (atomic claim on
 * revertedByJobId); a product whose inverse would drive stock negative
 * fails its row through the engine's normal guard (honest partial revert).
 */
export async function revertImport(jobId: string, actor?: string | null): Promise<RevertResult> {
  const job = await prisma.stockImportJob.findUnique({ where: { id: jobId } })
  if (!job) throw new RevertNotAllowedError('Import not found')
  if (!['APPLIED', 'PARTIAL', 'CANCELLED'].includes(job.status)) {
    throw new RevertNotAllowedError('Only finished imports can be reverted')
  }

  // Atomic claim — two concurrent reverts can never both run.
  const claim = await prisma.stockImportJob.updateMany({
    where: { id: jobId, revertedByJobId: null },
    data: { revertedByJobId: 'PENDING' },
  })
  if (claim.count !== 1) throw new RevertNotAllowedError('This import was already reverted')

  try {
    // ── Warehouse: exact net per product from the ledger ──
    const movements = await prisma.stockMovement.findMany({
      where: { referenceType: 'BulkImport', referenceId: jobId },
      select: { productId: true, change: true },
    })
    const netByProduct = new Map<string, number>()
    for (const m of movements) {
      netByProduct.set(m.productId, (netByProduct.get(m.productId) ?? 0) + m.change)
    }
    for (const [pid, net] of [...netByProduct]) if (net === 0) netByProduct.delete(pid)

    const productMeta = netByProduct.size > 0
      ? await prisma.product.findMany({
          where: { id: { in: [...netByProduct.keys()] } },
          select: { id: true, sku: true, name: true },
        })
      : []
    const metaById = new Map(productMeta.map((p) => [p.id, p] as const))

    // ── Channel: explicit writes recorded by the import itself ──
    const queueRows = await prisma.outboundSyncQueue.findMany({
      where: { syncType: 'QUANTITY_UPDATE', payload: { path: ['referenceId'], equals: jobId } },
      select: {
        channelListingId: true, targetChannel: true, targetRegion: true,
        externalListingId: true, payload: true, productId: true,
      },
      orderBy: { createdAt: 'asc' },
    })
    interface ExplicitRestore {
      listingId: string
      prior: { quantity: number | null; quantityOverride: number | null; followMasterQuantity: boolean } | null
      oldQuantity: number | null
      channel: string
      region: string | null
      externalListingId: string | null
      productId: string | null
    }
    const explicitRestores = new Map<string, ExplicitRestore>()
    for (const q of queueRows) {
      const payload = q.payload as Record<string, unknown> | null
      // Cascade rows also carry referenceId — only explicit channel writes
      // (source STOCK_IMPORT) are restored; the warehouse inverse re-runs
      // the cascade for followed listings anyway.
      if (payload?.source !== 'STOCK_IMPORT' || !q.channelListingId) continue
      if (!explicitRestores.has(q.channelListingId)) {
        explicitRestores.set(q.channelListingId, {
          listingId: q.channelListingId,
          prior: (payload.prior as ExplicitRestore['prior']) ?? null,
          oldQuantity: (payload.oldQuantity as number | null) ?? null,
          channel: String(q.targetChannel),
          region: q.targetRegion,
          externalListingId: q.externalListingId,
          productId: q.productId,
        })
      }
    }

    if (netByProduct.size === 0 && explicitRestores.size === 0) {
      throw new RevertNotAllowedError('Nothing to revert — the import recorded no stock or listing changes')
    }

    const revertName = `↩ revert of ${job.filename ?? jobId.slice(-8)}`
    let revertJobId: string | null = null
    let warehouse = { products: 0, succeeded: 0, failed: 0 }

    if (netByProduct.size > 0) {
      const rows: PreviewRow[] = [...netByProduct].map(([productId, net]) => ({
        raw: metaById.get(productId)?.sku ?? productId,
        quantity: -net,
        productId,
        productName: metaById.get(productId)?.name ?? null,
        resolvedSku: metaById.get(productId)?.sku ?? '?',
        tier: 'EXACT' as const,
        candidates: [],
        currentWarehouseQty: null,
        wouldBeWarehouseQty: null,
        currentChannelQty: null,
        wouldBeChannelQty: null,
        channelListings: [],
        warnings: [],
        error: null,
        notes: `[REVERT ${jobId}]`,
      }))
      const res = await applyImport({
        rows,
        locationCode: job.locationCode,
        mode: 'ADJUST',
        target: 'WAREHOUSE',
        filename: revertName,
        actor,
      })
      revertJobId = res.jobId
      warehouse = { products: rows.length, succeeded: res.succeeded, failed: res.failed }
    }

    // ── Channel restore writes ──
    let restored = 0
    let skippedNoPrior = 0
    if (explicitRestores.size > 0) {
      if (!revertJobId) {
        const rj = await prisma.stockImportJob.create({
          data: {
            filename: revertName,
            locationCode: job.locationCode,
            mode: 'ADJUST',
            target: 'CHANNEL',
            totalRows: 0,
            status: 'APPLYING',
            startedAt: new Date(),
            progressAt: new Date(),
            ...(actor ? { createdBy: actor } : {}),
          },
          select: { id: true },
        })
        revertJobId = rj.id
      }
      const holdUntil = new Date(Date.now() + IMPORT_HOLD_MS)
      const restoreResults: ApplyResult['results'] = []
      const restoreQueue: Array<{ id: string; productId: string | null }> = []
      const restoredIds: string[] = []
      for (const r of explicitRestores.values()) {
        const targetQty = r.prior ? r.prior.quantity : r.oldQuantity
        if (targetQty == null) {
          skippedNoPrior++
          restoreResults.push({ sku: r.externalListingId ?? r.listingId, raw: `listing:${r.channel}`, applied: false, error: 'No before-state recorded (pre-IM.3.4 import) — restore manually' })
          continue
        }
        const qid = randomUUID()
        try {
          await prisma.$transaction(async (tx) => {
            await coalescePendingQuantityRows(tx, [r.listingId])
            await tx.channelListing.update({
              where: { id: r.listingId },
              data: {
                quantity: targetQty,
                lastSyncStatus: 'PENDING',
                lastSyncedAt: null,
                version: { increment: 1 },
                ...(r.prior
                  ? { quantityOverride: r.prior.quantityOverride, followMasterQuantity: r.prior.followMasterQuantity }
                  : {}),
              },
            })
            await createOutboundRow(tx, {
              data: {
                id: qid,
                productId: r.productId,
                channelListingId: r.listingId,
                targetChannel: r.channel as any,
                targetRegion: r.region,
                syncStatus: 'PENDING' as any,
                syncType: 'QUANTITY_UPDATE',
                holdUntil,
                externalListingId: r.externalListingId,
                maxRetries: 3,
                payload: {
                  source: 'STOCK_IMPORT',
                  productId: r.productId,
                  channel: r.channel,
                  quantity: targetQty,
                  reason: 'MANUAL_ADJUSTMENT',
                  referenceType: 'BulkImportRevert',
                  referenceId: revertJobId,
                },
              },
            })
          })
          restoreQueue.push({ id: qid, productId: r.productId })
          restoredIds.push(r.listingId)
          restored++
          restoreResults.push({ sku: r.externalListingId ?? r.listingId, raw: `listing:${r.channel}`, applied: true, channelApplied: true, quantity: targetQty })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          restoreResults.push({ sku: r.externalListingId ?? r.listingId, raw: `listing:${r.channel}`, applied: false, error: msg })
        }
      }
      for (const q of restoreQueue) {
        await addJobSafely(
          outboundSyncQueue,
          'sync-job',
          { queueId: q.id, productId: q.productId ?? undefined, syncType: 'QUANTITY_UPDATE', source: 'STOCK_IMPORT' },
          withOutboundPriority({ delay: IMPORT_HOLD_MS, jobId: q.id }, 'QUANTITY_UPDATE'),
        )
      }
      // 1.8 — each restore bumped its listing's version: open screens are told.
      if (restoredIds.length) announceListingValues(restoredIds, ['quantityMode', 'quantity'], 'stock-import-revert')
      // Fold channel outcomes into the revert job row honestly.
      const existing = await prisma.stockImportJob.findUnique({
        where: { id: revertJobId },
        select: { results: true, succeeded: true, failed: true, skipped: true, totalRows: true, processedRows: true },
      })
      const channelFailed = restoreResults.filter((r) => !r.applied && !/No before-state/.test(r.error ?? '')).length
      const succeededAll = (existing?.succeeded ?? 0) + restored
      const failedAll = (existing?.failed ?? 0) + channelFailed
      await prisma.stockImportJob.update({
        where: { id: revertJobId },
        data: {
          results: ([...((existing?.results as ApplyResult['results']) ?? []), ...restoreResults]) as any,
          succeeded: succeededAll,
          failed: failedAll,
          skipped: (existing?.skipped ?? 0) + skippedNoPrior,
          totalRows: (existing?.totalRows ?? 0) + restoreResults.length,
          processedRows: (existing?.processedRows ?? 0) + restoreResults.length,
          status: failedAll === 0 ? 'APPLIED' : succeededAll > 0 ? 'PARTIAL' : 'FAILED',
          appliedAt: new Date(),
          progressAt: new Date(),
        },
      })
    }

    await prisma.stockImportJob.update({
      where: { id: jobId },
      data: { revertedByJobId: revertJobId! },
    })
    return { revertJobId: revertJobId!, warehouse, channel: { restored, skippedNoPrior } }
  } catch (err) {
    // Release the claim so a failed revert attempt can be retried.
    await prisma.stockImportJob
      .updateMany({ where: { id: jobId, revertedByJobId: 'PENDING' }, data: { revertedByJobId: null } })
      .catch(() => {})
    throw err
  }
}

// ── Alias CRUD ────────────────────────────────────────────────────────────────

export async function bulkCreateAliases(
  entries: Array<{ productId: string; raw: string; source?: string }>,
): Promise<number> {
  let created = 0
  for (const e of entries) {
    const alias = normalizeAlias(e.raw)
    if (!alias) continue
    try {
      await prisma.skuAlias.upsert({
        where: { workspace_alias: workspaceKey({ alias: alias }) },
        create: { alias, raw: e.raw, productId: e.productId, source: e.source ?? 'IMPORT' },
        update: { productId: e.productId, source: e.source ?? 'IMPORT' },
      })
      created++
    } catch {
      // skip duplicates silently
    }
  }
  // New aliases must be visible to the next resolve/preview immediately.
  if (created > 0) invalidateResolutionIndex()
  return created
}
