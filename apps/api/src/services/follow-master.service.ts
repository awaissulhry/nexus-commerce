import { whereCoordinate, type ListingCoordinate } from '../lib/listing-coordinate.js'
/**
 * Follow-Master quantity primitive (Phase 0 of the per-market inventory control
 * plan, docs/superpowers/plans/2026-07-08-follow-master-bulk-tool.md).
 *
 * Sets a set of ChannelListings to FOLLOW the shared warehouse pool or to PIN a
 * fixed per-market quantity — per (product × channel × market).
 *
 * Two hard invariants, enforced here:
 *   A. NEVER writes StockLevel / Product.totalStock — only per-listing columns.
 *      (The AIRMESH clobber came from a flat-file save writing the pool.)
 *   B. NEVER touches an Amazon FBA listing's quantity — FBA is Amazon-managed.
 *      FBA listings are skipped fail-closed via isFbaListing(). The push layer
 *      (buildAmazonListingPatch) is the final backstop and is untouched.
 *
 * Correct write shape (the "column hazard": different push paths read different
 * quantity columns, so we write all three coherently):
 *   FOLLOW: { followMasterQuantity: true,  quantityOverride: null, quantity: followNumber }
 *   PIN:    { followMasterQuantity: false, quantityOverride: v,    quantity: v }   (v = snapshot)
 * Then enqueue a QUANTITY_UPDATE so the marketplace reflects it. Mirrors the
 * proven stock-import pinOverride path.
 *
 * The number (2026-12-15): `resolveIntendedQuantity` over the product's one ledger, the same rule the cascade, the Sync
 * Control page and the send limit use, so only the warehouses that feed THIS listing count. Before, every warehouse of
 * the product was added up: the page said 6, 10 was stored and queued, and a later Pin could fix the 10. When NO warehouse
 * feeds the listing its number is unknown, never 0: the mode (or the buffer) is written, the number stays, nothing is
 * queued, and the row comes back with `notCounted`, as the cascade leaves such a listing alone.
 */

import type { Prisma } from '@prisma/client'
import { createOutboundRowsAndReturn } from './outbound-rows.js'
import prisma from '../db.js'
import { isFbaListing } from './outbound-sync.service.js'
import { coalescePendingQuantityRows } from './sync-coalesce.js'
import { outboundSyncQueue, addJobSafely } from '../lib/queue.js'
import { withOutboundPriority } from './sync-priority.js'
import { logger } from '../utils/logger.js'
import { ledgerInputs, loadSyncLedgers, type ProductLedger } from './stock-pool/sync-ledgers.js'
import { QUANTITY_PUSH_CHANNELS, resolveIntendedQuantity } from './sync-control-core.js'
import { loadChannelPolicies, policyFor } from './sync-control-policy.service.js'
import { announceListingValues } from './listing-values-events.js'

const FOLLOW_HOLD_MS = 30 * 1000

/** One OutboundSyncQueue row of a chunk, held until the whole chunk is written at once. */
type QueueRowData = Prisma.OutboundSyncQueueCreateManyInput

/** P2028 guard — bulk calls run MANY SMALL transactions, never one giant one.
 *  The single interactive tx timed out above ~10 products (first hit in
 *  RT.5.1, 2026-07-20, worked around only in the calling script; the Sync
 *  Control 500/page bulk UI then handed this service hundreds of targets and
 *  every large FOLLOW/PIN died with a bare 500). 25 rows × ~2 queries ≈ 50
 *  round-trips per tx — far inside the explicit 15s ceiling. */
const BULK_TX_CHUNK = 25
const BULK_TX_OPTS = { timeout: 15_000, maxWait: 5_000 }

export type FollowMasterChannel = 'AMAZON' | 'EBAY'

/** What the number of a listing is worked out from. */
export interface NumberedListing {
  channel: string
  marketplace: string
  channelConnectionId?: string | null
  quantity: number | null
  quantityOverride: number | null
  followMasterQuantity: boolean | null
  stockBuffer?: number | null
  sourceLocationCodes?: string[] | null
  syncPaused?: boolean | null
  offerClosedAt?: Date | null
}

/**
 * PURE — the number this listing publishes when it follows the stock, with `stockBuffer` held back; null = no warehouse
 * feeds it, so the number is not known. The gates (hold, closed offer, channel hold) are left out on purpose: they decide
 * whether a number is SENT, and the send step asks them; they never change the number itself.
 */
function followNumberOf(listing: NumberedListing, stockBuffer: number, ledger: ProductLedger | undefined): number | null {
  const r = resolveIntendedQuantity({
    channel: listing.channel, marketplace: listing.marketplace, isFba: false, offerClosed: false, followMasterQuantity: true,
    syncPaused: false, pinnedQuantity: null, stockBuffer, channelPolicy: null, ...ledgerInputs(ledger, listing.sourceLocationCodes ?? []),
  })
  return r.kind === 'FOLLOW' ? r.quantity : null
}

/**
 * PURE — the number a Pin without a typed number fixes: the one the channel has now. A listing that follows the stock is
 * sent its stored number, never more than the warehouses that feed it hold (the send step's limit, the number the page
 * shows), so an older, too high stored number is not what gets fixed, and a Pin never raises a number. A held, closed,
 * uncounted or already fixed listing keeps the number it has. null = there is no number to fix.
 */
function pinNumberOf(listing: NumberedListing, ledger: ProductLedger | undefined, channelPolicy: { pushesPaused: boolean } | null): number | null {
  const buffer = listing.stockBuffer ?? 0
  const r = resolveIntendedQuantity({
    channel: listing.channel, marketplace: listing.marketplace, isFba: false, offerClosed: !!listing.offerClosedAt,
    followMasterQuantity: listing.followMasterQuantity !== false, syncPaused: !!listing.syncPaused, pinnedQuantity: null, stockBuffer: buffer,
    channelPolicy, ...ledgerInputs(ledger, listing.sourceLocationCodes ?? []),
  })
  const stored = listing.quantity ?? listing.quantityOverride
  if (r.kind === 'FOLLOW') return Math.min(stored ?? r.quantity, r.quantity)
  return stored ?? followNumberOf(listing, buffer, ledger)
}

/** `pinNumberOf` for many listings, by listing id: what the checks and previews before a Pin must read. */
export async function pinNumbers(listings: ReadonlyArray<NumberedListing & { id: string; productId: string }>): Promise<Map<string, number | null>> {
  if (listings.length === 0) return new Map()
  const ledgers = await loadSyncLedgers(prisma, listings.map((l) => l.productId))
  const policies = await loadChannelPolicies()
  return new Map(listings.map((l) => [l.id, pinNumberOf(l, ledgers.get(l.productId), policyFor(policies, l.channel, l.marketplace, l.channelConnectionId))]))
}

export interface FollowMasterWrite {
  quantity: number | null
  quantityOverride: number | null
  followMasterQuantity: boolean
}

/**
 * PURE — the exact per-listing column write for a follow/pin. Unit-tested.
 *  - follow=true  → rejoin the pool: clear the override, publish `followNumber`
 *    (null: no warehouse feeds the listing, so it keeps the number it has).
 *  - follow=false → pin: snapshot the current effective quantity into ALL
 *    quantity columns so every push path agrees. Nothing changes at pin time.
 */
export function computeFollowMasterWrite(
  listing: { quantity: number | null; quantityOverride: number | null },
  follow: boolean,
  followNumber: number | null,
): FollowMasterWrite {
  if (follow) {
    return { quantity: followNumber === null ? listing.quantity : Math.max(0, followNumber), quantityOverride: null, followMasterQuantity: true }
  }
  // Pin: snapshot the current effective PUBLISHED quantity. Prefer base
  // `quantity` (what the operator sees + what most push paths send, and — in the
  // save flow — the value the flat-file save just wrote) over a possibly-stale
  // `quantityOverride`. Fall back to override, then the follow number.
  const v = Math.max(0, listing.quantity ?? listing.quantityOverride ?? followNumber ?? 0)
  return { quantity: v, quantityOverride: v, followMasterQuantity: false }
}

/** True when the listing already matches the desired write (nothing to do). */
function isNoOp(
  current: { followMasterQuantity: boolean | null; quantityOverride: number | null; quantity: number | null },
  write: FollowMasterWrite,
): boolean {
  const currentFollow = current.followMasterQuantity !== false
  return (
    currentFollow === write.followMasterQuantity &&
    current.quantityOverride === write.quantityOverride &&
    current.quantity === write.quantity
  )
}

export interface FollowMasterResult {
  updated: number
  skippedFba: number
  unchanged: number
  matched: number
  /** Rows no warehouse feeds: their number stayed as it was and nothing was queued. Only present when > 0. */
  notCounted?: number
  /** Set when a mid-bulk chunk failed AFTER earlier chunks committed: the
   *  message of the failure. Committed chunks stand (idempotent re-run
   *  continues). A FIRST-chunk failure throws instead — nothing was written. */
  error?: string
  /** Rows not attempted because a chunk failed (see error). */
  remaining?: number
  results: Array<{
    listingId: string
    sku: string | null
    channel: string
    marketplace: string
    action: 'FOLLOW' | 'PIN' | 'SKIPPED_FBA' | 'UNCHANGED'
    quantity: number | null
    /** No warehouse feeds this listing: its number was not worked out and nothing was queued. */
    notCounted?: true
    /** A row this call wrote AND bumped: its version after the write (the write moved it from `version - 1`). */
    version?: number
  }>
}

export interface FollowMasterOpts {
  /** Explicit coordinate mode used by Sync Control; omission preserves legacy callers. */
  coordinates?: ListingCoordinate[]
  productIds: string[]
  channel: FollowMasterChannel
  markets: string[] | 'ALL'
  follow: boolean
  actor?: string
  /**
   * Bump `ChannelListing.version` on every row written (default). The Matrix and every screen that keeps a version read
   * it as "this listing changed" (`listing.values_changed` carries the new one). `false` only for a caller that already
   * bumped the row under its own compare-and-set (the Matrix door) or whose own save owns the version it hands back (the
   * legacy flat-file save flow, `POST /api/listings/follow-master-quantity`).
   */
  bumpVersion?: boolean
  /**
   * PIN only (`follow: false`): the number to pin at, written with the pin and its QUANTITY_UPDATE row in the same
   * transaction. Without it a PIN keeps the number the channel has now (`pinNumberOf`). A whole number, 0 or more.
   */
  pinQuantity?: number
  /**
   * PIN only: fix the number STORED on the listing. Only for the legacy flat-file save flow, whose content save has just
   * written the person's typed number there. Any other caller with a typed number gives `pinQuantity`.
   */
  pinStored?: boolean
}

/**
 * Invariant B's evidence and verdict, in ONE place for the two primitives below and for any caller that must refuse an
 * Amazon-managed listing BEFORE it writes (the Studio matrix stages a typed quantity first). FBA exists only on
 * Amazon; eBay/Shopify/Woo are always merchant-fulfilled, so a product's Amazon-FBA status never makes a non-Amazon
 * listing Amazon-managed. Fail-closed: any FBA signal counts. READ-ONLY — StockLevel is never written here.
 */
async function fbaStockByProduct(productIds: readonly string[]): Promise<Map<string, number>> {
  const stockRows = await prisma.stockLevel.findMany({
    where: { productId: { in: [...productIds] }, location: { type: 'AMAZON_FBA' } },
    select: { productId: true, quantity: true },
  })
  const byProduct = new Map<string, number>()
  for (const s of stockRows) byProduct.set(s.productId, (byProduct.get(s.productId) ?? 0) + s.quantity)
  return byProduct
}

type ManagedCandidate = {
  productId: string
  channel: string
  fulfillmentMethod: string | null
  platformAttributes: unknown
  product?: { fulfillmentMethod: string | null } | null
}
export function isAmazonManaged(cl: ManagedCandidate, fbaQtyByProduct: Map<string, number>): boolean {
  return cl.channel === 'AMAZON' && isFbaListing(
    { fulfillmentMethod: cl.fulfillmentMethod, platformAttributes: cl.platformAttributes },
    { fulfillmentMethod: cl.product?.fulfillmentMethod },
    { fbaStockQty: fbaQtyByProduct.get(cl.productId) ?? 0 },
  )
}

/** The listings among `listingIds` that the primitives below would skip as Amazon-managed (FBA) — same evidence. */
export async function amazonManagedListingIds(listingIds: readonly string[]): Promise<Set<string>> {
  if (listingIds.length === 0) return new Set()
  const rows = await prisma.channelListing.findMany({
    where: { id: { in: [...listingIds] } },
    select: { id: true, productId: true, channel: true, fulfillmentMethod: true, platformAttributes: true, product: { select: { fulfillmentMethod: true } } },
  })
  const fba = await fbaStockByProduct([...new Set(rows.map((r) => r.productId))])
  return new Set(rows.filter((r) => isAmazonManaged(r, fba)).map((r) => r.id))
}

export async function setFollowMasterQuantity(opts: FollowMasterOpts): Promise<FollowMasterResult> {
  const { productIds, channel, follow, actor } = opts
  const bump = opts.bumpVersion !== false
  const pinAt = !follow && opts.pinQuantity !== undefined ? opts.pinQuantity : undefined
  if (pinAt !== undefined && (!Number.isSafeInteger(pinAt) || pinAt < 0)) throw new Error('A pinned quantity is a whole number, zero or more')
  const result: FollowMasterResult = { updated: 0, skippedFba: 0, unchanged: 0, matched: 0, results: [] }
  const coordinateWhere = opts.coordinates?.map(whereCoordinate)
  if (productIds.length === 0 || coordinateWhere?.length === 0) return result

  // Resolve the exact listings by (productId, channel, marketplace).
  const listings = await prisma.channelListing.findMany({
    where: {
      productId: { in: productIds },
      channel,
      ...(opts.markets === 'ALL' ? {} : { marketplace: { in: opts.markets } }),
      listingStatus: { not: 'ENDED' },
      ...(coordinateWhere ? { OR: coordinateWhere } : {}),
    },
    select: {
      id: true, productId: true, channel: true, region: true, marketplace: true, channelConnectionId: true, aliasKey: true,
      quantity: true, quantityOverride: true, followMasterQuantity: true, stockBuffer: true,
      sourceLocationCodes: true, syncPaused: true, offerClosedAt: true, externalListingId: true, fulfillmentMethod: true, platformAttributes: true,
      product: { select: { sku: true, fulfillmentMethod: true } },
    },
  })
  result.matched = listings.length
  if (listings.length === 0) return result

  // FBA stock (fail-closed FBA evidence). READ-ONLY — StockLevel is never written here. The FOLLOW
  // number is read per chunk, inside its transaction, from the product's ledger (below).
  const fbaQtyByProduct = await fbaStockByProduct(productIds)

  const applicable = listings.filter((cl) => {
    // Invariant B: skip FBA (fail-closed — any FBA signal ⇒ leave it alone; `isAmazonManaged`).
    const fba = isAmazonManaged(cl, fbaQtyByProduct)
    if (fba) {
      result.skippedFba++
      result.results.push({ listingId: cl.id, sku: cl.product?.sku ?? null, channel: cl.channel, marketplace: cl.marketplace, action: 'SKIPPED_FBA', quantity: null })
    }
    return !fba
  })

  if (applicable.length === 0) return result

  // Chunked transactions (P2028 fix — see BULK_TX_CHUNK). Each chunk commits
  // atomically; counts/queue-follow-ups are merged only AFTER a chunk commits,
  // so a rolled-back chunk can never inflate the response or enqueue a BullMQ
  // job for a queue row that no longer exists. NEVER touches StockLevel/totalStock.
  const queued: Array<{ queueId: string; productId: string }> = []
  let processed = 0
  for (let i = 0; i < applicable.length; i += BULK_TX_CHUNK) {
    const chunk = applicable.slice(i, i + BULK_TX_CHUNK)
    // Chunk-local accumulators — merged into result ONLY on commit.
    const acc = {
      updated: 0,
      unchanged: 0,
      notCounted: 0,
      results: [] as FollowMasterResult['results'],
      queued: [] as Array<{ queueId: string; productId: string }>,
    }
    try {
      await prisma.$transaction(async (tx) => {
        acc.updated = 0; acc.unchanged = 0; acc.notCounted = 0; acc.results.length = 0; acc.queued.length = 0
        const holdUntil = new Date(Date.now() + FOLLOW_HOLD_MS)
        // FB-S4 — re-read stockBuffer INSIDE the tx (a concurrent bulk-buffer
        // write must win), but in ONE query for the whole chunk: the per-row
        // findUnique here is exactly what pushed the old giant tx past the 5s
        // interactive-transaction timeout. The listing's "Sells from" list comes with it, for the same reason.
        const freshRows = new Map<string, { stockBuffer: number | null; sourceLocationCodes?: string[] }>(
          (
            await tx.channelListing.findMany({
              where: { id: { in: chunk.map((c) => c.id) }, ...(coordinateWhere ? { OR: chunk.map(whereCoordinate) } : {}) },
              select: { id: true, stockBuffer: true, sourceLocationCodes: true },
            })
          ).map((r) => [r.id, r]),
        )
        // Same freshness rule for the POOL: a late chunk must not write a
        // request-start snapshot — a sale mid-bulk would have its cascade row
        // coalesced away and replaced with a STALE quantity. One query/chunk.
        const chunkPids = [...new Set(chunk.map((c) => c.productId))]
        // Shared stock — the product's ledger: its own warehouses, or the pool it sells from.
        const ledgers = await loadSyncLedgers(tx, chunkPids)
        // A Pin without a number fixes what the channel has now; under a channel hold that is the stored number.
        const policies = follow || pinAt !== undefined || opts.pinStored ? null : await loadChannelPolicies(tx as never)
        // Compute EVERY row's write first, then coalesce ONLY the rows that
        // will actually change. Coalescing the whole chunk cancelled the
        // pending pushes of NO-OP rows without enqueuing a replacement — which
        // both dropped fresher concurrent cascade rows and broke the partial
        // "re-run to continue" promise (the re-run's no-ops silently killed
        // the first run's still-pending pushes).
        const plans = chunk.map((cl) => {
          const ledger = ledgers.get(cl.productId)
          const fresh = freshRows.get(cl.id)
          const now = { ...cl, stockBuffer: fresh?.stockBuffer ?? cl.stockBuffer ?? 0, sourceLocationCodes: fresh?.sourceLocationCodes ?? cl.sourceLocationCodes }
          const followNumber = followNumberOf(now, now.stockBuffer, ledger)
          if (follow) {
            const write = computeFollowMasterWrite(cl, true, followNumber)
            return { cl, write, noOp: isNoOp(cl, write), push: followNumber !== null, notCounted: followNumber === null }
          }
          // Stock #19 — a PIN at a given number pins at it (the snapshot rule reads it as the listing's number).
          const at = pinAt ?? (opts.pinStored ? cl.quantity ?? cl.quantityOverride ?? followNumber
            : pinNumberOf(now, ledger, policies && policyFor(policies, cl.channel, cl.marketplace, cl.channelConnectionId)))
          // Nothing to fix: the listing never had a number and no warehouse feeds it. A fixed 0 would be made up.
          if (at === null) return { cl, write: { quantity: null, quantityOverride: null, followMasterQuantity: cl.followMasterQuantity !== false }, noOp: true, push: false, notCounted: true }
          const write = computeFollowMasterWrite({ quantity: at, quantityOverride: null }, false, followNumber)
          return { cl, write, noOp: isNoOp(cl, write), push: true, notCounted: false }
        })
        const writeIds = plans.filter((p) => !p.noOp && p.push).map((p) => p.cl.id)
        if (writeIds.length) await coalescePendingQuantityRows(tx, writeIds)

        /*
         * P2028 — the queue rows of a chunk are created in ONE call, not one per row.
         * `createOutboundRow` runs the BP.S3 shared-account preflight before the row
         * exists, and that preflight reads the listing table; per-row it put a read
         * back inside the interactive transaction — exactly the shape this chunking
         * exists to keep out of it. Batched, the preflight costs one read per chunk.
         */
        const toQueue: Array<{ cl: (typeof plans)[number]['cl']; data: QueueRowData }> = []
        for (const { cl, write, noOp, push, notCounted } of plans) {
          if (notCounted) acc.notCounted++
          // Skip true no-ops so a routine save never fires a needless push.
          if (noOp) {
            acc.unchanged++
            acc.results.push({
              listingId: cl.id, sku: cl.product?.sku ?? null, channel: cl.channel,
              marketplace: cl.marketplace, action: 'UNCHANGED', quantity: write.quantity, ...(notCounted ? { notCounted: true as const } : {}),
            })
            continue
          }

          const written = await tx.channelListing.update({
            where: { id: cl.id, ...(coordinateWhere ? whereCoordinate(cl) : {}) },
            select: { version: true },
            data: {
              quantity: write.quantity,
              quantityOverride: write.quantityOverride,
              followMasterQuantity: write.followMasterQuantity,
              // No number was worked out: nothing is on its way to the channel, so the row does not say PENDING.
              ...(push ? { lastSyncStatus: 'PENDING', lastSyncedAt: null } : {}),
              // 1.8 (2026-10-13): the version moves with the mode and the number, so an open Matrix cell edited on the
              // old read is checked against them (its field stamp) instead of overwriting them. Not for a caller that
              // bumped the row itself or owns the version it returns (`bumpVersion: false`, see FollowMasterOpts).
              ...(bump ? { version: { increment: 1 } } : {}),
            },
          })
          acc.updated++
          acc.results.push({
            listingId: cl.id, sku: cl.product?.sku ?? null, channel: cl.channel,
            marketplace: cl.marketplace, action: follow ? 'FOLLOW' : 'PIN', quantity: write.quantity,
            ...(notCounted ? { notCounted: true as const } : {}),
            ...(bump && typeof written?.version === 'number' ? { version: written.version } : {}),
          })

          if (push && QUANTITY_PUSH_CHANNELS.has(cl.channel)) {
            toQueue.push({
              cl,
              data: {
                productId: cl.productId,
                channelListingId: cl.id,
                channelConnectionId: cl.channelConnectionId, // P1.3 — the listing's own account (no extra read)
                targetChannel: cl.channel as any,
                targetRegion: cl.region,
                syncStatus: 'PENDING' as any,
                syncType: 'QUANTITY_UPDATE',
                holdUntil,
                externalListingId: cl.externalListingId,
                maxRetries: 3,
                payload: {
                  source: 'FOLLOW_MASTER',
                  productId: cl.productId,
                  channel: cl.channel,
                  marketplace: cl.marketplace,
                  quantity: write.quantity,
                  oldQuantity: cl.quantity,
                  follow,
                  actor: actor ?? null,
                },
              },
            })
          }
        }
        if (toQueue.length) {
          // Zipped by the listing each row names, never by position: a returned order
          // is not a promise, and a chunk holds each listing at most once.
          const created = await createOutboundRowsAndReturn(tx, {
            data: toQueue.map((q) => q.data),
            select: { id: true, channelListingId: true },
          })
          const queueIdOf = new Map<string, string>(created.map((r: { id: string; channelListingId: string | null }) => [String(r.channelListingId), r.id]))
          for (const { cl } of toQueue) {
            const queueId = queueIdOf.get(cl.id)
            if (queueId) acc.queued.push({ queueId, productId: cl.productId })
          }
        }
      }, BULK_TX_OPTS)
      // Commit succeeded — NOW the chunk's work is real.
      result.updated += acc.updated
      result.unchanged += acc.unchanged
      if (acc.notCounted) result.notCounted = (result.notCounted ?? 0) + acc.notCounted
      result.results.push(...acc.results)
      queued.push(...acc.queued)
      processed += chunk.length
    } catch (e) {
      // First chunk failing = nothing written → clean throw (small callers,
      // e.g. the flat-file save flow, keep their existing failure semantics).
      if (processed === 0) throw e
      result.error = e instanceof Error ? e.message : String(e)
      result.remaining = applicable.length - processed
      logger.error('follow-master: bulk stopped mid-way', {
        channel, follow, processed, remaining: result.remaining, error: result.error,
      })
      break
    }
  }

  // Enqueue BullMQ jobs AFTER commit (bounded + circuit-broken; a dropped add
  // just leaves the DB row PENDING for the drain cron).
  for (const { queueId, productId } of queued) {
    await addJobSafely(
      outboundSyncQueue,
      'sync-job',
      { queueId, productId, syncType: 'QUANTITY_UPDATE', source: 'FOLLOW_MASTER' },
      withOutboundPriority({ delay: FOLLOW_HOLD_MS, jobId: queueId }, 'QUANTITY_UPDATE'),
    )
  }
  // Open sheets and Matrix tabs re-read the rows this wrote (committed chunks only; inside a caller's transaction the
  // hint waits for its commit). Every caller is covered: Matrix, sheet, listings screens, Sync Control, stock import.
  const moded = result.results.filter((r) => r.action === 'FOLLOW' || r.action === 'PIN').map((r) => r.listingId)
  if (moded.length) announceListingValues(moded, ['quantityMode', 'quantity'])

  logger.info('follow-master: applied', {
    channel, follow, updated: result.updated, skippedFba: result.skippedFba, notCounted: result.notCounted ?? 0, matched: result.matched, actor: actor ?? null,
  })
  return result
}

// ── Stock buffer (Phase 4) ──────────────────────────────────────────────────
// Sets ChannelListing.stockBuffer per (product × channel × market). A FOLLOWING
// listing then republishes pool−buffer (computeAvailableToPublish subtracts it);
// a PINNED listing just stores the buffer — its fixed quantity is untouched, since
// a buffer only shapes what a following listing exposes. Same invariants as follow:
// never writes StockLevel/totalStock, skips FBA fail-closed; the version is bumped
// on every row written unless the caller bumped it itself (`bumpVersion: false`).

export interface StockBufferWrite {
  stockBuffer: number
  quantity: number | null
  quantityOverride: number | null
  followMasterQuantity: boolean
  /** Non-null only when a FOLLOWING listing's published quantity moved → push it. */
  pushQuantity: number | null
}

/** A buffer as it is stored: whole units, never below 0. */
const wholeBuffer = (buffer: number): number => Math.max(0, Math.floor(buffer || 0))

/**
 * PURE — the per-listing write for a stock-buffer change. Unit-tested. `followNumber` is the number the listing publishes
 * with the NEW buffer held back (`followNumberOf`); null = no warehouse feeds it: the buffer is stored, the number stays.
 */
export function computeStockBufferWrite(
  listing: { quantity: number | null; quantityOverride: number | null; followMasterQuantity: boolean | null; stockBuffer: number | null },
  buffer: number,
  followNumber: number | null,
): StockBufferWrite {
  const b = wholeBuffer(buffer)
  if (listing.followMasterQuantity !== false) {
    return { stockBuffer: b, quantity: followNumber ?? listing.quantity, quantityOverride: null, followMasterQuantity: true, pushQuantity: followNumber }
  }
  return { stockBuffer: b, quantity: listing.quantity, quantityOverride: listing.quantityOverride ?? null, followMasterQuantity: false, pushQuantity: null }
}

function isBufferNoOp(
  current: { stockBuffer: number | null; quantity: number | null; quantityOverride: number | null; followMasterQuantity: boolean | null },
  write: StockBufferWrite,
): boolean {
  return (
    (current.stockBuffer ?? 0) === write.stockBuffer &&
    current.quantity === write.quantity &&
    current.quantityOverride === write.quantityOverride &&
    (current.followMasterQuantity !== false) === write.followMasterQuantity
  )
}

export interface StockBufferResult {
  updated: number
  skippedFba: number
  unchanged: number
  matched: number
  /** As FollowMasterResult: following rows no warehouse feeds. Only present when > 0. */
  notCounted?: number
  /** Same partial-failure contract as FollowMasterResult. */
  error?: string
  remaining?: number
  results: Array<{
    listingId: string; sku: string | null; channel: string; marketplace: string
    action: 'BUFFER' | 'SKIPPED_FBA' | 'UNCHANGED'; buffer: number; quantity: number | null
    notCounted?: true
    /** As FollowMasterResult: a row this call wrote and bumped, at its version after the write. */
    version?: number
  }>
}

export interface StockBufferOpts {
  coordinates?: ListingCoordinate[]
  productIds: string[]
  channel: FollowMasterChannel
  markets: string[] | 'ALL'
  buffer: number
  actor?: string
  /** As `FollowMasterOpts.bumpVersion`: default true. */
  bumpVersion?: boolean
}

export async function setStockBuffer(opts: StockBufferOpts): Promise<StockBufferResult> {
  const { productIds, channel, buffer, actor } = opts
  const bump = opts.bumpVersion !== false
  const result: StockBufferResult = { updated: 0, skippedFba: 0, unchanged: 0, matched: 0, results: [] }
  const coordinateWhere = opts.coordinates?.map(whereCoordinate)
  if (productIds.length === 0 || coordinateWhere?.length === 0) return result

  const listings = await prisma.channelListing.findMany({
    where: {
      productId: { in: productIds },
      channel,
      ...(opts.markets === 'ALL' ? {} : { marketplace: { in: opts.markets } }),
      listingStatus: { not: 'ENDED' },
      ...(coordinateWhere ? { OR: coordinateWhere } : {}),
    },
    select: {
      id: true, productId: true, channel: true, region: true, marketplace: true, channelConnectionId: true, aliasKey: true,
      quantity: true, quantityOverride: true, followMasterQuantity: true, stockBuffer: true,
      sourceLocationCodes: true, syncPaused: true, offerClosedAt: true, externalListingId: true, fulfillmentMethod: true, platformAttributes: true,
      product: { select: { sku: true, fulfillmentMethod: true } },
    },
  })
  result.matched = listings.length
  if (listings.length === 0) return result

  // FBA stock (fail-closed FBA evidence); the buffer write reads the ledger per chunk, below.
  const fbaQtyByProduct = await fbaStockByProduct(productIds)

  const applicable = listings.filter((cl) => {
    // Invariant B: skip FBA fail-closed (`isAmazonManaged`).
    const fba = isAmazonManaged(cl, fbaQtyByProduct)
    if (fba) {
      result.skippedFba++
      result.results.push({ listingId: cl.id, sku: cl.product?.sku ?? null, channel: cl.channel, marketplace: cl.marketplace, action: 'SKIPPED_FBA', buffer: cl.stockBuffer ?? 0, quantity: null })
    }
    return !fba
  })
  if (applicable.length === 0) return result

  // Chunked transactions — same P2028 fix as setFollowMasterQuantity: a bulk
  // buffer over hundreds of listings must never ride one giant interactive tx.
  const queued: Array<{ queueId: string; productId: string }> = []
  let processed = 0
  for (let i = 0; i < applicable.length; i += BULK_TX_CHUNK) {
    const chunk = applicable.slice(i, i + BULK_TX_CHUNK)
    const acc = {
      updated: 0,
      unchanged: 0,
      notCounted: 0,
      results: [] as StockBufferResult['results'],
      queued: [] as Array<{ queueId: string; productId: string }>,
    }
    try {
      await prisma.$transaction(async (tx) => {
        acc.updated = 0; acc.unchanged = 0; acc.notCounted = 0; acc.results.length = 0; acc.queued.length = 0
        const holdUntil = new Date(Date.now() + FOLLOW_HOLD_MS)
        // Per-chunk pool re-read + compute-first — same freshness and no-op
        // preservation rules as the FOLLOW path above.
        const chunkPids = [...new Set(chunk.map((c) => c.productId))]
        // Shared stock — the product's ledger: its own warehouses, or the pool it sells from.
        const ledgers = await loadSyncLedgers(tx, chunkPids)
        const plans = chunk.map((cl) => {
          const followNumber = followNumberOf(cl, wholeBuffer(buffer), ledgers.get(cl.productId))
          const write = computeStockBufferWrite(cl, buffer, followNumber)
          return { cl, write, noOp: isBufferNoOp(cl, write), notCounted: followNumber === null && write.followMasterQuantity }
        })
        const willPushIds = plans.filter((p) => !p.noOp && p.write.pushQuantity !== null).map((p) => p.cl.id)
        if (willPushIds.length) await coalescePendingQuantityRows(tx, willPushIds)

        // Same P2028 rule as setFollowMasterQuantity: ONE queue write per chunk, so the
        // BP.S3 preflight inside it reads once per chunk and never once per row.
        const toQueue: Array<{ cl: (typeof plans)[number]['cl']; data: QueueRowData }> = []
        for (const { cl, write, noOp, notCounted } of plans) {
          if (notCounted) acc.notCounted++
          if (noOp) {
            acc.unchanged++
            acc.results.push({ listingId: cl.id, sku: cl.product?.sku ?? null, channel: cl.channel, marketplace: cl.marketplace, action: 'UNCHANGED', buffer: write.stockBuffer, quantity: write.quantity, ...(notCounted ? { notCounted: true as const } : {}) })
            continue
          }

          const written = await tx.channelListing.update({
            where: { id: cl.id, ...(coordinateWhere ? whereCoordinate(cl) : {}) },
            select: { version: true },
            data: {
              stockBuffer: write.stockBuffer,
              quantity: write.quantity,
              quantityOverride: write.quantityOverride,
              followMasterQuantity: write.followMasterQuantity,
              ...(write.pushQuantity !== null ? { lastSyncStatus: 'PENDING', lastSyncedAt: null } : {}),
              // 1.8 — the same version rule as setFollowMasterQuantity.
              ...(bump ? { version: { increment: 1 } } : {}),
            },
          })
          acc.updated++
          acc.results.push({ listingId: cl.id, sku: cl.product?.sku ?? null, channel: cl.channel, marketplace: cl.marketplace, action: 'BUFFER', buffer: write.stockBuffer, quantity: write.quantity, ...(notCounted ? { notCounted: true as const } : {}), ...(bump && typeof written?.version === 'number' ? { version: written.version } : {}) })

          if (write.pushQuantity !== null && QUANTITY_PUSH_CHANNELS.has(cl.channel)) {
            toQueue.push({
              cl,
              data: {
                productId: cl.productId, channelListingId: cl.id, channelConnectionId: cl.channelConnectionId, targetChannel: cl.channel as any, targetRegion: cl.region,
                syncStatus: 'PENDING' as any, syncType: 'QUANTITY_UPDATE', holdUntil, externalListingId: cl.externalListingId, maxRetries: 3,
                payload: { source: 'STOCK_BUFFER', productId: cl.productId, channel: cl.channel, marketplace: cl.marketplace, quantity: write.pushQuantity, oldQuantity: cl.quantity, stockBuffer: write.stockBuffer, actor: actor ?? null },
              },
            })
          }
        }
        if (toQueue.length) {
          const created = await createOutboundRowsAndReturn(tx, {
            data: toQueue.map((q) => q.data),
            select: { id: true, channelListingId: true },
          })
          const queueIdOf = new Map<string, string>(created.map((r: { id: string; channelListingId: string | null }) => [String(r.channelListingId), r.id]))
          for (const { cl } of toQueue) {
            const queueId = queueIdOf.get(cl.id)
            if (queueId) acc.queued.push({ queueId, productId: cl.productId })
          }
        }
      }, BULK_TX_OPTS)
      result.updated += acc.updated
      result.unchanged += acc.unchanged
      if (acc.notCounted) result.notCounted = (result.notCounted ?? 0) + acc.notCounted
      result.results.push(...acc.results)
      queued.push(...acc.queued)
      processed += chunk.length
    } catch (e) {
      if (processed === 0) throw e
      result.error = e instanceof Error ? e.message : String(e)
      result.remaining = applicable.length - processed
      logger.error('stock-buffer: bulk stopped mid-way', {
        channel, buffer, processed, remaining: result.remaining, error: result.error,
      })
      break
    }
  }

  for (const { queueId, productId } of queued) {
    await addJobSafely(outboundSyncQueue, 'sync-job', { queueId, productId, syncType: 'QUANTITY_UPDATE', source: 'STOCK_BUFFER' }, withOutboundPriority({ delay: FOLLOW_HOLD_MS, jobId: queueId }, 'QUANTITY_UPDATE'))
  }
  // Same live hint as setFollowMasterQuantity: a buffer moves a following listing's quantity too.
  const buffered = result.results.filter((r) => r.action === 'BUFFER').map((r) => r.listingId)
  if (buffered.length) announceListingValues(buffered, ['stockBuffer', 'quantity'])

  logger.info('stock-buffer: applied', { channel, buffer, updated: result.updated, skippedFba: result.skippedFba, notCounted: result.notCounted ?? 0, matched: result.matched, actor: actor ?? null })
  return result
}
