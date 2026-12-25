import { workspaceKey } from '@nexus/database/workspace-context'
import { createOutboundRows } from './outbound-rows.js'
import prisma from '../db.js'
import type { Prisma } from '@prisma/client'
import { outboundSyncQueue, addJobSafely } from '../lib/queue.js'
import { logger } from '../utils/logger.js'
import { handleMovementStockoutTransition } from './stockout-detector.service.js'
import { consumeLayersInTx, receiveLayerInTx } from './cost-layers.service.js'
import { computeAvailableToPublish } from './available-to-publish.service.js'
import { enqueueSharedTradingFanout } from './ebay-shared-fanout.service.js'
// EV.2 — the stock fact, published inside the movement's own transaction.
import { publishEvent } from '../lib/events/publish.js'
import { QUANTITY_PUSH_CHANNELS, resolveIntendedQuantity } from './sync-control-core.js'
import { loadChannelPolicies, policyFor } from './sync-control-policy.service.js'
import { coalescePendingQuantityRows } from './sync-coalesce.js'
import { withOutboundPriority } from './sync-priority.js'
import { productReadCacheService } from './product-read-cache.service.js'
import { announceListingValues } from './listing-values-events.js'
import { lockProductStock } from './stock-lock.js'
import { keepCasesInTx } from './stock/stock-cases.service.js'
import { backIntoLotInTx, binsDownInTx, layersDownInTx, layerStepOf, layerUpInTx, lotsDownInTx, noReceiptNote, type TakesBack } from './stock/stock-follow.js'
import type { CaseChange } from '@nexus/shared/stock-cases'
import { ledgerInputs, loadSyncLedgers } from './stock-pool/sync-ledgers.js'
import { pooledNow, PooledProductError } from './stock-pool/pool-guard.js'
import { StockLocationUnresolved } from './default-stock-location.js'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import { recheckSupply } from './supply/supply-change.service.js'

// S.20 — reasons that consume cost layers (decrease quantity AND
// realise COGS). Manual-adjustment subtractions also consume; the
// audit row carries the WRITE_OFF tag in those flows.
// Stock breach #21 (2026-12-09): a move between our own locations (TRANSFER_OUT)
// is NOT here. The units are still ours, and cost layers belong to the product,
// not to a location (cost-layers.service.ts consumes by productId only), so a
// move needs no layer work and books no COGS.
// FBA_TRANSFER_OUT stays here on purpose: FBA sales reach Nexus only as the FBA
// sweep's SYNC_RECONCILIATION, which consumes no layer. Without the consume at the
// send, units sold through FBA would stay in the layer valuation forever.
// TRANSIT_LOST (Stock W2-3) IS here: units of a transfer that never arrived and are
// written off when the transfer closes as lost (stock/stock-transfer.service.ts). They
// left the shelf at TRANSFER_OUT without COGS, so the write-off is the moment their
// cost layers are consumed and the COGS booked, as a WRITE_OFF would.
const CONSUME_REASONS = new Set([
  'ORDER_PLACED', 'ORDER_REFUNDED', 'WRITE_OFF', 'RESERVATION_CONSUMED',
  'FBA_TRANSFER_OUT', 'TRANSIT_LOST',
])
// S.20 — reasons that should create a fresh cost layer (a receive
// event of some kind). RETURN_RESTOCKED uses the original
// orderItem unit cost — caller handles that explicitly via
// receiveLayer; here we only flag pure receives so the post-tx
// hook auto-layers PO inbounds without operator intervention.
// TRANSFER_IN is not here (breach #21): the arriving units keep the layers
// they already had, so a new layer would count them twice.
const RECEIVE_AUTO_LAYER_REASONS = new Set([
  'INBOUND_RECEIVED', 'SUPPLIER_DELIVERY', 'MANUFACTURING_OUTPUT',
])
// FCF.2 — channels whose published quantity follows the OWN-warehouse (FBM)
// pool. Amazon resolves per listing/offer; it defaults to FBM only when no FBA
// signal is present (an explicit ChannelListing.fulfillmentMethod always wins).
const MERCHANT_CHANNELS = new Set(['EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY'])

/**
 * SC.1b — recascade after a Sync Control mutation (routing / pause / follow /
 * buffer / policy). Chunked ≤5 sequentially: setFollowMasterQuantity's P2028
 * lesson — big interactive batches time out on Neon. Fire from every SC.3
 * mutation endpoint so a control change becomes marketplace truth within
 * seconds, not at the next organic movement.
 */
export async function recascadeAfterSyncControlChange(
  productIds: string[],
  actor: string,
): Promise<{ ok: number; noLedger: number; failed: number; heldPricesSent: number }> {
  const out = { ok: 0, noLedger: 0, failed: 0, heldPricesSent: 0 }
  const unique = [...new Set(productIds)].filter(Boolean)
  for (const pid of unique) {
    try {
      const r = await recascadeProduct(pid, {
        reason: 'SYNC_RECONCILIATION',
        referenceType: 'SYNC_CONTROL',
        referenceId: actor,
        actor,
      })
      if (r.ok) out.ok++
      else out.noLedger++
    } catch (err) {
      out.failed++
      logger.warn('recascadeAfterSyncControlChange: product failed', {
        productId: pid,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  // Round 5 (2026-10-01) — the price half of "a control change becomes marketplace truth": a price, pin or sale changed
  // while a listing was paused was kept in Nexus as a held row; now that it may be sent (a Resume, the Matrix's resume, a
  // pause's end time), it is sent ONCE, at the price the listing carries now (the price door's `sendHeldPrices`). A
  // listing still paused keeps waiting. Imported here: the door's module is not on the stock cascade's own path.
  if (unique.length) {
    const { sendHeldPrices } = await import('./pim/channel-price-write.service.js')
    out.heldPricesSent = (await sendHeldPrices({ productIds: unique, actor, cause: 'resume' })).sent.length
    await (await import('./pim/amazon-fulfilment-settings.service.js')).reassertAmazonFulfilment(unique, actor)
  }
  return out
}

/**
 * FCF.2 — resolve the pool that backs a listing. Explicit method wins; else
 * merchant channels are FBM; else (Amazon) infer FBA from an FBA signal
 * (stock in the AMAZON_FBA bucket, or Product.fulfillmentMethod=FBA).
 * Exported so batched writers (stock-import apply engine) share the exact
 * cascade semantics instead of re-deriving them.
 */
export function resolveListingFulfillmentMethod(args: {
  listingFulfillmentMethod: string | null
  channel: string
  fbaBucket: number
  productFulfillmentMethod: string | null
}): 'FBA' | 'FBM' {
  if (args.listingFulfillmentMethod === 'FBA' || args.listingFulfillmentMethod === 'FBM') {
    return args.listingFulfillmentMethod
  }
  if (MERCHANT_CHANNELS.has(args.channel)) return 'FBM'
  return args.fbaBucket > 0 || args.productFulfillmentMethod === 'FBA' ? 'FBA' : 'FBM'
}

/**
 * AS.5 — cascade-side method with dispatch-guard alignment. outbound-sync's
 * isFbaListing is fail-closed on ANY FBA signal, so an AMAZON listing
 * explicitly marked FBM on a product carrying FBA signals (product method
 * FBA, or FBA stock on hand) would enqueue quantity rows the dispatcher then
 * guard-skips forever — pure churn that also fed fba-flip-guard's candidate
 * set (the GALE listing.fm=FBM / product.fm=FBA residuals). Cascade writers
 * use THIS resolver so those listings stay snapshot-only; the dispatch guard
 * remains authoritative for its rarer signals (active FBA offer,
 * platform-attribute channel code). Import-eligibility filters deliberately
 * keep the plain resolver.
 */
export function resolveCascadePushMethod(args: {
  listingFulfillmentMethod: string | null
  channel: string
  fbaBucket: number
  productFulfillmentMethod: string | null
}): 'FBA' | 'FBM' {
  const resolved = resolveListingFulfillmentMethod(args)
  if (
    resolved === 'FBM' &&
    args.channel === 'AMAZON' &&
    (args.productFulfillmentMethod === 'FBA' || args.fbaBucket > 0)
  ) {
    return 'FBA'
  }
  return resolved
}

// B.1/B.2 — single entrypoint for every stock change.
// Anyone touching Product.totalStock or ProductVariation.stock MUST go
// through here so the StockMovement audit log captures balanceAfter,
// reason, reference, and (in B.2) the cross-channel push fans out.
//
// H.1/H.2 — multi-location StockLevel ledger.
//
// Resolution order for the location of a movement:
//   1. explicit `locationId` argument
//   2. `warehouseId` argument → joined to StockLocation.warehouseId
//   3. fallback: IT-MAIN (Riccione) — physical Xavia warehouse
//
// Once resolved, the write targets the StockLevel row for
// (location, product, variation) and Product.totalStock is
// recomputed as SUM(StockLevel.quantity). The legacy variationId
// branch (no locationId, no warehouseId, has variationId) remains
// for the unlikely case a caller targets a single variant directly
// without specifying a location; current production has zero
// ProductVariation rows so this path is dormant.
//
// Phase 13 (master-data cascade) — symmetric with MasterPriceService.
//   After the stock write commits, every ChannelListing tied to the
//   product gets:
//     masterQuantity := newTotal               (always — snapshot for drift)
//     if followMasterQuantity = true:
//        quantity := max(0, newTotal - stockBuffer)  (Phase 23.2 oversell guard)
//        lastSyncStatus := PENDING
//     OutboundSyncQueue row enqueued with syncType='QUANTITY_UPDATE',
//     holdUntil = NOW + 5min (matches PHASE 12a undo grace).
//   Listings whose quantity didn't change (followMasterQuantity=false, or
//   bufferless qty already correct) only get the masterQuantity snapshot.
//   Cascade runs in the same transaction as the stock write; cascade
//   failures roll the entire mutation back (data corruption beats
//   silent drift). BullMQ enqueue happens after commit; Redis failures
//   leave the DB row PENDING for the next drain pass.

// IS.2b — reduced from 5 min to 30s. The original 5-min window was an
// "undo grace" for manual edits, but stock changes from orders need to
// reach channels within ~1 minute to prevent oversells. Manual edits
// from the edit page have their own debounce at the route layer.
const DEFAULT_HOLD_MS = 30 * 1000

// RT.12 — order-driven movements (ORDER_PLACED / ORDER_CANCELLED /
// ORDER_REFUNDED / RETURN_RESTOCKED) fan out IMMEDIATELY. The 30s
// grace existed for manual operator edits where "I changed my mind"
// was the dominant use case; for orders + returns the urgency is
// the opposite — every second of lag is overselling risk on the
// other channels. We carve those reasons out to zero delay.
const ORDER_DRIVEN_REASONS = new Set([
  'ORDER_PLACED',
  'ORDER_CANCELLED',
  'ORDER_REFUNDED',
  'RETURN_RESTOCKED',
  'RETURN_RECEIVED',
])

type MovementReason =
  | 'ORDER_PLACED'
  | 'ORDER_CANCELLED'
  | 'ORDER_REFUNDED'
  | 'RETURN_RECEIVED'
  | 'RETURN_RESTOCKED'
  | 'INBOUND_RECEIVED'
  | 'SUPPLIER_DELIVERY'
  | 'MANUFACTURING_OUTPUT'
  | 'FBA_TRANSFER_OUT'
  | 'FBA_TRANSFER_IN'
  | 'MANUAL_ADJUSTMENT'
  | 'INVENTORY_COUNT'
  | 'WRITE_OFF'
  | 'RESERVATION_RELEASED'
  // H.1 additions
  | 'SYNC_RECONCILIATION'
  | 'RESERVATION_CREATED'
  | 'RESERVATION_CONSUMED'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  // Stock W2-3 — transfer units lost on the way, written off when the transfer closes.
  | 'TRANSIT_LOST'
  | 'PARENT_PRODUCT_CLEANUP'
  | 'STOCKLEVEL_BACKFILL'
  // CS.1 — channel pushed authoritative stock back; operator
  // (or auto-apply threshold) confirms → snap local to channel.
  | 'CHANNEL_STOCK_RECONCILIATION'

export type StockMovementInput = {
  productId: string
  variationId?: string
  warehouseId?: string
  /** H.1: when set, write goes via StockLevel ledger; totalStock is
   *  recomputed as SUM(StockLevel.quantity). When omitted, legacy
   *  direct-Product.totalStock path is used. */
  locationId?: string
  change: number
  reason: MovementReason
  referenceType?: string
  referenceId?: string
  notes?: string
  actor?: string
  /** H.1: source-tracking foreign keys (optional) */
  orderId?: string
  shipmentId?: string
  returnId?: string
  reservationId?: string
  /** L.2: lot reference. When set on a consume (change < 0), the
   *  lot's unitsRemaining is decremented atomically. When set on a
   *  receive (change > 0), the StockMovement row carries the lotId
   *  but the lot's unitsRemaining is NOT incremented (lots track
   *  receives separately via createLot). */
  lotId?: string
  /**
   * Step 3 cases — whole sealed cases that move with these units, per case size (Step 4's Send to FBA:
   * [{ unitsPerCase: 12, change: −2 }] = two cases of 12 leave sealed). Without it a decrease takes loose units first,
   * then opens the smallest case (the clamp in keepCasesInTx). Refused (CaseCountError, the movement rolls back) when
   * more cases of a size leave than are sealed, the SKU has no such case size, or the location is not a warehouse.
   */
  casesChange?: CaseChange[]
  /**
   * Stock breach #16 — a receive whose unit cost the caller knows (the stock import's unit-cost column), in cents.
   * When set on an increase, the movement creates a cost layer at this cost through the same receive-layer path as
   * the receive reasons below, whatever the reason (the import books MANUAL_ADJUSTMENT, so the manual-reason guard
   * still applies). Unset: only the receive reasons make a layer, at Product.costPrice, as before.
   */
  receiveLayerUnitCostCents?: number
  /** The cost of these pieces is not sure (supply/goods-cost.ts): the layer keeps why, so that it is found and set right later. */
  receiveLayerUnsure?: string
  /** A receipt that is taken back (change < 0): its movements, lots and bins, so that exactly they get smaller (stock/stock-follow.ts). */
  takesBack?: TakesBack
  /**
   * P0/B4 — caller's outer transaction. When set, the stock write,
   * StockLevel ledger update, totalStock recompute, ChannelListing
   * cascade, audit row, and OutboundSyncQueue inserts all run in
   * the supplied transaction instead of opening a new one. Mirrors
   * MasterPriceService.update's `ctx.tx` so endpoints that touch
   * basePrice + totalStock + other fields can keep all three writes
   * atomic. The BullMQ post-commit enqueue is suppressed when an
   * outer tx is supplied — the caller is responsible for adding
   * BullMQ jobs after their own commit completes.
   */
  tx?: Prisma.TransactionClient
}

/**
 * Recompute Product.totalStock = SUM(StockLevel.quantity) over WAREHOUSE
 * (own-shippable / FBM) locations only, inside the supplied transaction.
 * Called after any StockLevel mutation so the cached totalStock cannot drift.
 *
 * FCF / split-inventory: totalStock is the MERCHANT pool that FBM channels
 * (eBay, Shopify, Amazon-FBM) follow via followMasterQuantity. Channel-side
 * mirror locations — AMAZON_FBA (Amazon-managed) and any future
 * SHOPIFY_LOCATION / CHANNEL_RESERVED — MUST be excluded, or their stock
 * leaks into the merchant pool and inflates FBM listing quantities (the
 * "eBay tracks Amazon FBA" bleed). This mirrors the
 * `location.type === 'AMAZON_FBA'` bucketing used in every read/display path
 * (e.g. products.routes fbmLevels). WAREHOUSE-only is deliberately the
 * narrowest, oversell-safe definition.
 */
export async function recomputeProductTotalStock(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<number> {
  const sum = await tx.stockLevel.aggregate({
    where: { productId, location: { type: 'WAREHOUSE' } },
    _sum: { quantity: true },
  })
  const total = sum._sum.quantity ?? 0
  await tx.product.update({
    where: { id: productId },
    data: { totalStock: total },
  })
  return total
}

/**
 * Resolve the StockLocation for a movement using the H.2 precedence:
 *   explicit locationId > warehouseId-derived > IT-MAIN fallback.
 *
 * Cached at module level for IT-MAIN since it's the hot path.
 */
async function resolveLocationId(
  tx: Prisma.TransactionClient,
  args: { locationId?: string; warehouseId?: string },
): Promise<string> {
  if (args.locationId) return args.locationId
  if (args.warehouseId) {
    const sl = await tx.stockLocation.findUnique({
      where: { warehouseId: args.warehouseId },
      select: { id: true },
    })
    if (sl) return sl.id
    // Shared stock step 4 — a copy of another business's lent warehouse is an address, never stock.
    // Without this the write would silently land on the default location.
    const copy = await tx.warehouse.findUnique({ where: { id: args.warehouseId }, select: { sharedFromLocationId: true } })
    if (copy?.sharedFromLocationId) {
      throw new Error('This warehouse is the address of another business\'s shared stock. Its stock changes only through the shared stock itself.')
    }
  }
  const itMain = await (await import('./default-stock-location.js')).defaultStockLocation(tx) ?? await tx.stockLocation.findUnique({
    where: { workspace_code: workspaceKey({ code: 'IT-MAIN' }) },
    select: { id: true },
  })
  if (!itMain) throw new StockLocationUnresolved('default_location_missing')
  return itMain.id
}

/**
 * Apply a stock change atomically:
 *  1. Update Product.totalStock (or ProductVariation.stock) by `change`.
 *     For variants, also recompute parent Product.totalStock from the
 *     sum of children so the parent reflects reality.
 *  2. Insert a StockMovement row capturing balanceAfter for audit.
 *  3. Enqueue an immediate cross-channel inventory push (via existing
 *     OutboundSyncQueue with PRIORITY=high — workers pick it up next
 *     tick, but consumers can also flush() inline for true realtime).
 *
 * Returns the StockMovement row.
 */
/**
 * Not enough stock for what was asked — the ONE shortfall class (R7): a movement that would drive a
 * level negative, or a hold beyond what is available (`forHold`, raised by stock-level.service). A
 * caller tells a shortfall from a failure with `instanceof`, whichever primitive refused. Raised after
 * reads and locks only, before anything is written, so a caller that owns the transaction may record
 * the shortfall and continue; any other failure must roll that transaction back. Each message is the
 * one that path always threw.
 */
export class InsufficientStockError extends Error {
  readonly code = 'insufficient_stock'
  /** Units asked for. */
  readonly need: number
  /** What there was: the on-hand quantity for a movement, the available units for a hold. */
  readonly have: number
  constructor(readonly productId: string, readonly locationId: string, readonly quantityBefore: number, readonly change: number, readonly what: 'movement' | 'hold' = 'movement') {
    super(what === 'hold'
      ? `reserveStock: insufficient available (need=${-change} have=${quantityBefore} productId=${productId} locationId=${locationId})`
      : `applyStockMovement: would drive StockLevel quantity negative (product=${productId} location=${locationId} before=${quantityBefore} change=${change})`)
    this.name = 'InsufficientStockError'
    this.need = -change
    this.have = quantityBefore
  }

  /** A hold of `need` units where only `available` are free. */
  static forHold(need: number, available: number, productId: string, locationId: string): InsufficientStockError {
    return new InsufficientStockError(productId, locationId, available, -need, 'hold')
  }
}

/**
 * MCP full control 08 S2 (F7) — a location another system owns. AMAZON_FBA mirrors Amazon: only the FBA inventory
 * sync (SYNC_RECONCILIATION) writes it, because FBA quantity is untouchable. SHOPIFY_LOCATION holds Shopify's own
 * number. A person's change (adjust, count, write-off, transfer) never lands on either, and no channel stock event
 * changes the FBA mirror. Raised before anything is written.
 */
export class ProtectedLocationError extends Error {
  readonly code = 'PROTECTED_LOCATION'
  constructor(readonly locationId: string, readonly locationType: string, what: string, message?: string) {
    super(message ?? (locationType === 'AMAZON_FBA'
      ? `FBA stock cannot be changed by ${what}: Amazon is the source of truth, and only the FBA inventory sync writes it.`
      : `Shopify location stock cannot be changed by ${what}: it is Shopify's own number.`))
    this.name = 'ProtectedLocationError'
  }
}

/** The reasons a person chooses (adjust, count, write-off, transfer; a transfer closed as lost, Stock W2-3). */
export const MANUAL_STOCK_REASONS: ReadonlySet<string> = new Set(['MANUAL_ADJUSTMENT', 'INVENTORY_COUNT', 'WRITE_OFF', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSIT_LOST'])
const MANUAL_REASON_WORDS: Record<string, string> = {
  MANUAL_ADJUSTMENT: 'an adjustment', INVENTORY_COUNT: 'a stock count', WRITE_OFF: 'a write-off', TRANSFER_OUT: 'a transfer', TRANSFER_IN: 'a transfer',
  TRANSIT_LOST: 'a transfer written off as lost',
}

/**
 * Step 4 Send to FBA — the reasons of units sent into FBA. The Shipped movement leaves the From WAREHOUSE
 * (FBA_TRANSFER_OUT); Nexus never writes the FBA quantity, so neither reason may land on the FBA mirror (Amazon's
 * number, written only by the FBA inventory sync) or on a Shopify location (Shopify's own number).
 */
export const FBA_TRANSFER_REASONS: ReadonlySet<string> = new Set(['FBA_TRANSFER_OUT', 'FBA_TRANSFER_IN'])

/** F7 — the refusal for a movement of `reason` at a location of `locationType`, or null when it may be written. */
export function protectedLocationRefusal(reason: string, locationId: string, locationType: string | null | undefined): ProtectedLocationError | null {
  if (MANUAL_STOCK_REASONS.has(reason) && (locationType === 'AMAZON_FBA' || locationType === 'SHOPIFY_LOCATION')) {
    return new ProtectedLocationError(locationId, locationType, MANUAL_REASON_WORDS[reason] ?? 'a manual change')
  }
  if (FBA_TRANSFER_REASONS.has(reason) && (locationType === 'AMAZON_FBA' || locationType === 'SHOPIFY_LOCATION')) {
    return new ProtectedLocationError(locationId, locationType, 'an FBA transfer')
  }
  if (reason === 'CHANNEL_STOCK_RECONCILIATION' && locationType === 'AMAZON_FBA') {
    return new ProtectedLocationError(locationId, locationType, 'a channel stock event')
  }
  return null
}

export interface StockMovementTxResult {
  movement: any
  cascade: CascadeResult
  /** R.12 — stockout transition snapshot for the post-commit hook. */
  stockout: { resolvedLocationId: string; prevAvailable: number; nextAvailable: number }
}

/**
 * The movement itself, inside a transaction the caller owns: lock, level, audit row, totalStock,
 * cost layers, lot, cascade and the `inventory.stock_changed` fact. Nothing leaves the database.
 *
 * A caller that owns the transaction runs `afterStockMovementCommit` with the result once its
 * own transaction has committed — otherwise the cascade's queue rows wait for the drain cron.
 */
export async function applyStockMovementInTx(
  tx: Prisma.TransactionClient,
  input: StockMovementInput,
): Promise<StockMovementTxResult> {
  const {
    productId,
    variationId,
    warehouseId,
    locationId,
    change,
    reason,
    referenceType,
    referenceId,
    notes,
    actor,
    orderId,
    shipmentId,
    returnId,
    reservationId,
    lotId,
  } = input
  if (change === 0) throw new Error('applyStockMovement: change must be non-zero')

  // AE.1 — lock the product BEFORE reading its stock. Every stock writer takes this lock first,
  // so two writers can never read the same level and both write it (see stock-lock.ts).
  await lockProductStock(tx, [productId])

  // H.2 — every movement now resolves to a StockLocation. Legacy
  // (no locationId, no warehouseId) callers transparently land on
  // IT-MAIN.
  const resolvedLocationId = await resolveLocationId(tx, {
    locationId,
    warehouseId,
  })

  // 08 S2 (F7) — a person's change never lands on the FBA mirror or a Shopify location; no channel event changes FBA.
  // Step 4 — neither does an FBA transfer (the Send to FBA movement leaves the From warehouse only).
  if (MANUAL_STOCK_REASONS.has(reason) || FBA_TRANSFER_REASONS.has(reason) || reason === 'CHANNEL_STOCK_RECONCILIATION') {
    const target = await tx.stockLocation.findUnique({ where: { id: resolvedLocationId }, select: { type: true } })
    const refusal = protectedLocationRefusal(reason, resolvedLocationId, target?.type)
    if (refusal) throw refusal
  }

  // Shared stock step 4 — a sale of a product that sells from a pool is taken from the pool
  // (stock-pool/order-routing.ts). One that reaches this business's own warehouse anyway came through
  // a path nobody routed: refuse it rather than sell stock no listing shows.
  if (reason === 'ORDER_PLACED' && change < 0) {
    const location = await tx.stockLocation.findUnique({ where: { id: resolvedLocationId }, select: { type: true } })
    if (location?.type === 'WAREHOUSE' && (await pooledNow(tx, [productId])).has(productId)) {
      throw new PooledProductError(productId, 'a sale')
    }
  }

  const existing = await tx.stockLevel.findFirst({
    where: {
      locationId: resolvedLocationId,
      productId,
      variationId: variationId ?? null,
    },
    select: { id: true, quantity: true, reserved: true },
  })

  const quantityBefore = existing?.quantity ?? 0
  const newQuantity = quantityBefore + change
  if (newQuantity < 0) {
    throw new InsufficientStockError(productId, resolvedLocationId, quantityBefore, change)
  }
  const reserved = existing?.reserved ?? 0
  const newAvailable = newQuantity - reserved

  let stockLevelId = existing?.id ?? null
  if (existing) {
    await tx.stockLevel.update({
      where: { id: existing.id },
      data: {
        quantity: newQuantity,
        available: newAvailable,
        lastSyncedAt: new Date(),
      },
    })
  } else {
    stockLevelId = (await tx.stockLevel.create({
      data: {
        locationId: resolvedLocationId,
        productId,
        variationId: variationId ?? null,
        quantity: newQuantity,
        reserved: 0,
        available: newAvailable,
        syncStatus: 'SYNCED',
        lastSyncedAt: new Date(),
      },
      select: { id: true },
    })).id
  }

  // Step 3 cases — loose units leave first, then a sealed case opens: after a decrease the sealed count is clamped to
  // what the units still fill. Units that arrive (receives, returns, transfers in) arrive loose and change no count,
  // and a new level has no case row. Whole cases moved say so (`casesChange`). Under the product lock taken above.
  if (stockLevelId && ((existing && change < 0) || input.casesChange !== undefined)) {
    await keepCasesInTx(tx, [{ stockLevelId, quantityAfter: newQuantity, casesChange: input.casesChange }])
  }

  const balanceAfter = newQuantity

  // P.1 — ProductVariation writes deprecated. The canonical variant
  // mechanism is Product.parentId; the PV table has zero rows and
  // the wizard / catalog edit paths that produced mirror rows are
  // also disabled in this commit. If a caller still passes a
  // variationId, log a warning so we can find them — but do not
  // attempt the update (would fail since no PV rows exist anyway).
  if (variationId) {
    logger.warn(
      'applyStockMovement: variationId supplied but ProductVariation writes are deprecated (P.1)',
      { productId, variationId, change },
    )
  }

  // Product.totalStock as cached SUM(StockLevel.quantity) over WAREHOUSE
  // (FBM / own-shippable) locations only — the merchant pool. FBA and other
  // channel-mirror locations are excluded (see recomputeProductTotalStock).
  const newTotalStock = await recomputeProductTotalStock(tx, productId)

  // S.20 — cost-layer hook. Subtractive movements consume layers
  // (FIFO/LIFO/WAC per Product.costingMethod) and capture COGS on
  // the audit row. Additive movements that represent receives
  // create a fresh layer using Product.costPrice as the unit cost
  // (operator can edit later via the drawer). Variant-only paths
  // and pure ledger ops (RESERVATION_*, SYNC_RECONCILIATION,
  // STOCKLEVEL_BACKFILL, PARENT_PRODUCT_CLEANUP) are skipped —
  // they don't represent real receive/consume events.
  let cogsCents: number | null = null
  if (change < 0 && CONSUME_REASONS.has(reason as string)) {
    try {
      const r = await consumeLayersInTx(tx, { productId, units: -change })
      cogsCents = r.cogsCents
    } catch (err) {
      logger.warn('applyStockMovement: cost-layer consume failed (continuing without COGS)', {
        productId, change, reason,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // Everything else that changes our own shelf: the layers, lots and bins follow (stock/stock-follow.ts says how). A mirror of
  // Amazon's or Shopify's number holds none of them.
  const followed = { productId, locationId: resolvedLocationId, change, reason: reason as string, referenceType, referenceId, orderId, notes }
  const layerStep = layerStepOf(followed.reason, change)
  const ownShelf = (layerStep !== 'none' || change < 0)
    && (await tx.stockLocation.findUnique({ where: { id: resolvedLocationId }, select: { type: true } }))?.type === 'WAREHOUSE'
  if (ownShelf && change < 0) {
    if (layerStep !== 'none') cogsCents = await layersDownInTx(tx, followed, input.takesBack)
    if (stockLevelId) await binsDownInTx(tx, stockLevelId, newQuantity, input.takesBack?.bins)
    if (!lotId) await lotsDownInTx(tx, followed, newTotalStock, input.takesBack?.lots)
  }
  const comesBack = ownShelf && change > 0 && input.receiveLayerUnitCostCents === undefined ? await layerUpInTx(tx, followed, input.takesBack) : null
  const backLotId = comesBack?.lotId && (await backIntoLotInTx(tx, comesBack.lotId, change)) ? comesBack.lotId : null

  // T.5 part 1 — stop writing the legacy warehouseId column on new
  // movements. The argument is still accepted (and used above to
  // resolve a StockLocation), but the on-row column is set to NULL
  // so the field can eventually be dropped without a backfill.
  // Historical rows preserve their warehouseId for audit continuity.
  const movement = await tx.stockMovement.create({
    data: {
      productId,
      variationId: variationId ?? null,
      warehouseId: null,
      locationId: resolvedLocationId,
      change,
      balanceAfter,
      quantityBefore,
      reason,
      referenceType: referenceType ?? null,
      referenceId: referenceId ?? null,
      notes: notes ?? null,
      actor: actor ?? null,
      orderId: orderId ?? null,
      shipmentId: shipmentId ?? null,
      returnId: returnId ?? null,
      reservationId: reservationId ?? null,
      cogsCents,
      // L.2 — lot linkage on the audit row. When change < 0 we ALSO
      // decrement the lot's unitsRemaining below (atomic with the
      // movement insert).
      lotId: lotId ?? backLotId,
    },
  })

  // L.2 — when a consume movement carries a lotId, decrement that
  // lot's unitsRemaining inside the same tx. Throws (rolling back
  // the movement) if the decrement would breach the CHECK or exceed
  // remaining. Receives don't decrement — the lot is created
  // separately via createLot which sets unitsRemaining = unitsReceived.
  if (lotId && change < 0) {
    const { decrementLotInTx } = await import('./lot.service.js')
    await decrementLotInTx(tx, lotId, Math.abs(change))
  }

  // S.20 — receive auto-layer. Fires after the movement row
  // exists so the layer can carry the stockMovementId backref.
  // Cost source: Product.costPrice snapshot at receive time.
  const statedUnitCostCents = input.receiveLayerUnitCostCents ?? comesBack?.unitCostCents
  if (change > 0 && (RECEIVE_AUTO_LAYER_REASONS.has(reason as string) || statedUnitCostCents !== undefined)) {
    try {
      const product = statedUnitCostCents !== undefined ? null : await tx.product.findUnique({
        where: { id: productId },
        select: { costPrice: true },
      })
      const unitCostCents = statedUnitCostCents !== undefined
        ? statedUnitCostCents
        : product?.costPrice == null
          ? 0
          : Math.round(Number(product.costPrice) * 100)
      await receiveLayerInTx(tx, {
        productId,
        variationId: variationId ?? undefined,
        locationId: resolvedLocationId,
        unitsReceived: change,
        unitCostCents,
        // No cost anywhere: the layer says so, else 0 would read as free of charge.
        costUnsure: input.receiveLayerUnsure ?? comesBack?.unsure ?? (statedUnitCostCents === undefined && product?.costPrice == null ? 'NO_COST' : undefined),
        stockMovementId: movement.id,
        notes: comesBack ? noReceiptNote(reason as string) : `auto-layer: ${reason}`,
      })
    } catch (err) {
      logger.warn('applyStockMovement: cost-layer receive failed (continuing)', {
        productId, change, reason,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // Phase 13 — atomic cascade to ChannelListing.
  //
  // The product's totalStock just changed; every linked ChannelListing
  // needs its masterQuantity snapshot updated, and listings that follow
  // the master need their `quantity` (after stockBuffer subtraction)
  // updated and flagged for marketplace re-push. We do all of this in
  // the same transaction as the stock write — failures roll back the
  // whole movement rather than leaving listings out of date with the
  // ledger. The previous best-effort/swallow approach masked exactly
  // the silent-drift bug TECH_DEBT #42 flagged.
  const cascadeResult = await cascadeQuantityToListings(tx, {
    productId,
    newTotalStock,
    reason,
    change,
    referenceType,
    referenceId,
    actor,
  })

  // EV.2 — the fact, recorded in the SAME transaction as the movement it
  // describes. Not after the commit: a crash in that window would leave the
  // stock changed with nothing anywhere recording that it had. Rolls back
  // with the movement, so a failed cascade publishes nothing.
  //
  // This does NOT replace the OutboundSyncQueue push path — that stays
  // exactly as it is. It adds the fact that anything else can subscribe to,
  // which is what did not exist: every consumer until now had to be wired
  // into cascadeQuantityToListings by hand.
  await publishEvent(tx, 'inventory.stock_changed', {
    productId,
    locationId: resolvedLocationId,
    movementId: movement.id,
    change,
    quantityBefore,
    quantityAfter: newQuantity,
    available: newAvailable,
    poolTotal: newTotalStock,
    reason: String(reason),
    orderId: orderId ?? null,
  })

  return {
    movement,
    cascade: cascadeResult,
    // R.12 — stockout transition snapshot for the post-tx hook
    stockout: {
      resolvedLocationId,
      prevAvailable: quantityBefore - reserved,
      nextAvailable: newAvailable,
    },
  }
}

/**
 * A first count of 0 (2026-10-16): a person sets on-hand to 0 at an own location where the product has NO level yet
 * (never counted there). No unit moves, so applyStockMovementInTx cannot book it (change must be non-zero); yet the
 * count is news for the listings: with no level the product's ledger is empty, its listings resolve UNCOUNTED and are
 * never sent a number (the P0 guard in cascadeQuantityToListings), so a channel keeps what it showed — on Shopify the
 * store's own placeholder stock. Here, under the same lock: the level at 0, a 0-unit audit movement (as a case-only
 * count writes), the same cascade (the listings now FOLLOW 0) and the same fact. A level that already exists is
 * refused: that is an ordinary 0 → 0, nothing to book. The caller runs `afterStockMovementCommit` after its commit.
 */
export async function recordFirstZeroCountInTx(
  tx: Prisma.TransactionClient,
  input: { productId: string; locationId: string; reason: MovementReason; notes?: string; actor?: string },
): Promise<StockMovementTxResult> {
  const { productId, locationId, reason, notes, actor } = input
  await lockProductStock(tx, [productId])
  const target = await tx.stockLocation.findUnique({ where: { id: locationId }, select: { type: true } })
  const refusal = protectedLocationRefusal(reason, locationId, target?.type)
  if (refusal) throw refusal
  if (target?.type !== 'WAREHOUSE') throw new Error('recordFirstZeroCount: a first count is booked at an own warehouse only')
  const existing = await tx.stockLevel.findFirst({ where: { locationId, productId, variationId: null }, select: { id: true } })
  if (existing) throw new Error('recordFirstZeroCount: the product already has a level at this location')

  await tx.stockLevel.create({
    data: { locationId, productId, variationId: null, quantity: 0, reserved: 0, available: 0, syncStatus: 'SYNCED', lastSyncedAt: new Date() },
  })
  const newTotalStock = await recomputeProductTotalStock(tx, productId)
  const movement = await tx.stockMovement.create({
    data: {
      productId, variationId: null, warehouseId: null, locationId, change: 0, balanceAfter: 0, quantityBefore: 0, reason,
      notes: notes ? `First count: 0 · ${notes}` : 'First count: 0', actor: actor ?? null,
    },
  })
  const cascade = await cascadeQuantityToListings(tx, { productId, newTotalStock, reason, change: 0, actor })
  await publishEvent(tx, 'inventory.stock_changed', {
    productId, locationId, movementId: movement.id, change: 0, quantityBefore: 0, quantityAfter: 0, available: 0,
    poolTotal: newTotalStock, reason: String(reason), orderId: null,
  })
  return { movement, cascade, stockout: { resolvedLocationId: locationId, prevAvailable: 0, nextAvailable: 0 } }
}

export async function applyStockMovement(input: StockMovementInput) {
  if (input.change === 0) throw new Error('applyStockMovement: change must be non-zero')
  // P0/B4 — run inside the caller's tx if supplied; otherwise open our own.
  // When using the outer tx, the BullMQ enqueue is suppressed — the
  // caller is responsible for adding sync jobs after their own
  // commit completes (otherwise we'd post jobs for a transaction
  // that may roll back). Same shape MasterPriceService uses.
  if (input.tx) {
    const { movement } = await applyStockMovementInTx(input.tx, input)
    // No afterStockMovementCommit follows here. The recheck only collects the id and reads some seconds later, outside this
    // transaction (as fba_plan does); without it the SKU kept its old supply level until the night.
    recheckSupply([input.productId], 'movement')
    return movement
  }
  const transactionResult = await prisma.$transaction((tx) => applyStockMovementInTx(tx, input))
  await afterStockMovementCommit(input, transactionResult)
  return transactionResult.movement
}

/**
 * Post-commit work for one movement: the instant-lane BullMQ push, the stockout hook and the
 * read-cache refresh. Call it only after the transaction that wrote the movement has committed.
 */
export async function afterStockMovementCommit(
  input: Pick<StockMovementInput, 'productId' | 'reason'>,
  transactionResult: StockMovementTxResult,
): Promise<void> {
  const { productId, reason } = input

  // Step 6: BullMQ enqueue happens AFTER the DB transaction commits. If
  // Redis is down, the OutboundSyncQueue rows stay PENDING and the next
  // drain pass picks them up — work is never lost. Same pattern as
  // MasterPriceService; see master-price.service.ts.
  //
  // RT.12 — order/return-driven cascades fire IMMEDIATELY (delay 0)
  // because the 30s grace window is overselling risk on the other
  // channels. Manual + system-adjusted edits keep the DEFAULT_HOLD_MS
  // grace for operator "undo" patterns.
  const enqueueDelay = ORDER_DRIVEN_REASONS.has(reason) ? 0 : DEFAULT_HOLD_MS
  if (transactionResult.cascade.queuedSyncIds.length > 0) {
    for (const queueId of transactionResult.cascade.queuedSyncIds) {
      // addJobSafely can never hang the movement (bounded + circuit-broken);
      // a timed-out/failed add leaves the DB row PENDING for the drain cron.
      await addJobSafely(
        outboundSyncQueue,
        'sync-job',
        {
          queueId,
          productId,
          syncType: 'QUANTITY_UPDATE',
          source: 'STOCK_MOVEMENT',
          reason,
        },
        // A sale's stock push first (1), then every other stock push (2): `sync-priority.ts`.
        withOutboundPriority({ delay: enqueueDelay, jobId: queueId }, 'QUANTITY_UPDATE', reason),
      )
    }
  }

  // R.12 — stockout detection hook. Runs AFTER the transaction
  // commits so we don't open events for movements that get rolled
  // back. Failures must not block the movement; logged + ignored.
  try {
    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { sku: true },
    })
    if (product) {
      await handleMovementStockoutTransition({
        productId,
        sku: product.sku,
        locationId: transactionResult.stockout.resolvedLocationId,
        prevAvailable: transactionResult.stockout.prevAvailable,
        nextAvailable: transactionResult.stockout.nextAvailable,
      })
    }
  } catch (err) {
    logger.warn('applyStockMovement: stockout hook failed', {
      productId,
      err: err instanceof Error ? err.message : String(err),
    })
  }

  // FBA v3 FB-4 — supply.status_changed if the SKU's level or next step moved (debounced; never throws).
  recheckSupply([productId], 'movement')

  // Shared stock — wake the pool worker: if this product is lent, the database queued work for the
  // borrowers' listings in the same transaction (stock-pool.sql). One cheap query when nothing waits;
  // coalesced when many movements commit at once. Dynamic import: pool-tasks imports this module.
  void import('./stock-pool/pool-tasks.js')
    .then(({ afterPoolChange }) => afterPoolChange())
    .catch(() => { /* the poller is the backstop */ })

  // ES.4 — refresh the ProductReadCache so the product LIST reflects the new
  // stock. This is the ONLY place every stock change funnels through (bulk
  // import, orders, returns, manual adjustments), and it was missing: stock
  // movements never emitted a cache-refresh, so the /products list showed
  // stock frozen at the last product *edit* — a SET-import looked like it did
  // nothing. refresh() is a direct DB upsert (no Redis/worker dependency), so
  // it can't be silently dropped like the BullMQ readCacheQueue path. Fire-
  // and-forget + fail-open so it never blocks or breaks the movement; the
  // read-cache reconcile cron is the backstop for any refresh that still fails.
  void productReadCacheService
    .refresh(productId)
    .catch((err) =>
      logger.warn('applyStockMovement: read-cache refresh failed (reconcile cron will heal)', {
        productId,
        err: err instanceof Error ? err.message : String(err),
      }),
    )
}

interface CascadeArgs {
  productId: string
  newTotalStock: number
  reason: MovementReason
  change: number
  referenceType?: string
  referenceId?: string
  actor?: string
}

interface CascadeResult {
  cascadedListingIds: string[]
  snapshottedListingIds: string[]
  queuedSyncIds: string[]
}

/**
 * Cascade a new totalStock value to every ChannelListing linked to the
 * product. Mirrors MasterPriceService.computeListingPrice / cascade —
 * runs inside the caller's transaction.
 *
 * Cascade rules (FCF.2 — pool-aware):
 *   masterQuantity := newTotalStock         (always — drift snapshot)
 *   if followMasterQuantity = true AND listing pool = FBM:
 *      newListingQty := available-to-publish(warehouse available − stockBuffer)
 *      if newListingQty != current listing.quantity:
 *         update listing.quantity + lastSyncStatus=PENDING
 *         enqueue OutboundSyncQueue (syncType='QUANTITY_UPDATE')
 *   FBA listings are Amazon-managed: master snapshot only, no quantity push.
 *
 * Only a listing on a QUANTITY_PUSH_CHANNELS channel (sync-control-core.ts — the one set every quantity producer
 * shares, Etsy included since 2026-10-01) gets a queue row; any other channel still has its quantity and
 * masterQuantity written, but no marketplace push is enqueued.
 */
async function cascadeQuantityToListings(
  tx: Prisma.TransactionClient,
  args: CascadeArgs,
): Promise<CascadeResult> {
  const { productId, newTotalStock, reason, change, referenceType, referenceId } = args

  const listings = await tx.channelListing.findMany({
    where: { productId },
    select: {
      id: true,
      channel: true,
      region: true,
      marketplace: true,
      externalListingId: true,
      quantity: true,
      masterQuantity: true,
      stockBuffer: true,
      followMasterQuantity: true,
      fulfillmentMethod: true,
      // SC.1 — Sync Control inputs
      syncPaused: true,
      offerClosedAt: true,
      sourceLocationCodes: true,
      channelConnectionId: true,
      // A still-draft is held like a paused listing (below).
      listingStatus: true,
      isPublished: true,
    },
  })

  // FCF.2 — resolve the merchant (FBM) warehouse pool ONCE for this product.
  // The cascade publishes reserved-adjusted AVAILABLE (StockLevel.available
  // over WAREHOUSE locations), not gross totalStock, so FBM listings never list
  // the last `reserved`+`buffer` units. Runs inside the caller's tx, so it sees
  // the just-written stock state.
  // Shared stock — the ledger comes from loadSyncLedgers: this business's own WAREHOUSE rows, or,
  // for a product that sells from another business's pool, the pool's lent locations.
  const productLedger = (await loadSyncLedgers(tx, [productId])).get(productId)!
  const pooled = productLedger.source.kind === 'pool'
  // SC.1 — routed-ledger shape for the derivation core + channel policies.
  const scLedger = productLedger.ledger
  // The drift snapshot: a pooled product's listings follow the pool, not this business's own total.
  const snapshotQuantity = pooled ? productLedger.quantity : newTotalStock
  const scPolicies = await loadChannelPolicies(tx as never)
  // P0 guard (2026-07-20) — an EMPTY ledger (zero WAREHOUSE rows) means the
  // product was never counted, NOT that stock is zero. Pushing 0 over a
  // positive live quantity from that state is exactly the zero-inventory
  // incident. Counted-to-zero pools (rows exist, sum 0) still cascade 0 —
  // that's honest. A product that left a shared pool is the exception: there
  // an uncounted own stock IS 0 (loadSyncLedgers' uncountedIsZero).
  const ledgerUncounted = scLedger.length === 0 && !productLedger.uncountedIsZero
  let uncountedSkips = 0
  let pausedSkips = 0
  const fbaBucket = productLedger.fbaBucket
  const cascadeProduct = await tx.product.findUnique({
    where: { id: productId },
    select: { fulfillmentMethod: true },
  })
  const productFulfillment = cascadeProduct?.fulfillmentMethod ?? null

  const cascadedListingIds: string[] = []
  const snapshottedListingIds: string[] = []
  const queueRowsToCreate: Prisma.OutboundSyncQueueCreateManyInput[] = []
  // RT.12 — order/return-driven cascades skip the 30s grace window so
  // cross-channel pushes go out within ~5s of the inbound trigger.
  // Manual edits keep the grace for operator "undo" patterns.
  const isOrderDriven = ORDER_DRIVEN_REASONS.has(reason)
  const holdUntil = new Date(
    Date.now() + (isOrderDriven ? 0 : DEFAULT_HOLD_MS),
  )

  for (const listing of listings) {
    // AS.5 — resolveCascadePushMethod = plain resolver + dispatch-guard
    // alignment (FBA-signal veto for AMAZON); see its doc comment.
    const method = resolveCascadePushMethod({
      listingFulfillmentMethod: listing.fulfillmentMethod,
      channel: listing.channel,
      fbaBucket,
      productFulfillmentMethod: productFulfillment,
    })

    // SC.1 — the derivation core is THE definition of intended quantity
    // (FBA_EXCLUDED → policy PAUSED → listing PAUSED → PINNED → routed
    // FOLLOW / UNCOUNTED). FBA and PAUSED and PINNED all land in the
    // snapshot-only branch below (masterQuantity recorded, no write, no row).
    const resolution = resolveIntendedQuantity({
      channel: listing.channel,
      marketplace: listing.marketplace,
      isFba: method === 'FBA',
      offerClosed: !!(listing as { offerClosedAt?: Date | null }).offerClosedAt,
      followMasterQuantity: listing.followMasterQuantity,
      // A still-draft (never published, no channel id) is held like a paused listing even when it is
      // not paused: it is not on the channel, and only Publish sends it. Every published listing's
      // quantity is worked out exactly as before.
      syncPaused: ((listing as { syncPaused?: boolean }).syncPaused ?? false) || isStillDraftListing(listing),
      pinnedQuantity: listing.quantity,
      stockBuffer: listing.stockBuffer ?? 0,
      channelPolicy: policyFor(scPolicies, listing.channel, listing.marketplace, listing.channelConnectionId),
      ...ledgerInputs(productLedger, (listing as { sourceLocationCodes?: string[] }).sourceLocationCodes ?? []),
    })
    const uncountedSkip = resolution.kind === 'UNCOUNTED' && (listing.quantity ?? 0) > 0
    if (uncountedSkip) uncountedSkips++
    if (resolution.kind === 'PAUSED') pausedSkips++
    // Legacy-compat (pre-SC identity, proven by the shadow diff): an
    // UNCOUNTED listing already at qty ≤0/null still cascades 0 — routed
    // available there IS 0 and writing it is value-neutral; only a positive
    // live qty is protected (the P0 zero-inventory guard).
    const newListingQty =
      resolution.kind === 'FOLLOW'
        ? resolution.quantity
        : resolution.kind === 'UNCOUNTED' && !uncountedSkip
          ? 0
          : null

    if (newListingQty != null && newListingQty !== listing.quantity) {
      await tx.channelListing.update({
        where: { id: listing.id },
        data: {
          masterQuantity: snapshotQuantity,
          quantity: newListingQty,
          lastSyncStatus: 'PENDING',
          lastSyncedAt: null,
          version: { increment: 1 },
        },
      })
      cascadedListingIds.push(listing.id)
      if (QUANTITY_PUSH_CHANNELS.has(listing.channel)) {
        queueRowsToCreate.push({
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
            masterQuantity: snapshotQuantity,
            stockBuffer: listing.stockBuffer ?? 0,
            reason,
            change,
            referenceType: referenceType ?? null,
            referenceId: referenceId ?? null,
          },
        })
      }
    } else {
      // Snapshot-only path. Either followMasterQuantity=false (drift
      // signal preserved) or computed quantity equals existing (no-op).
      if (listing.masterQuantity !== snapshotQuantity) {
        await tx.channelListing.update({
          where: { id: listing.id },
          data: { masterQuantity: snapshotQuantity },
        })
      }
      snapshottedListingIds.push(listing.id)
    }
  }

  let queuedSyncIds: string[] = []
  if (queueRowsToCreate.length > 0) {
    // P1 — the listings that actually receive a fresh queue row this cascade.
    // Scope cancel + re-query to exactly these (cancel-scope == replace-scope)
    // so coalesce can never cancel a pending row for a channel that isn't
    // getting a replacement — e.g. a cascaded listing on a non-syncable channel
    // (outside QUANTITY_PUSH_CHANNELS) is in cascadedListingIds but has no fresh row.
    const replacedListingIds = queueRowsToCreate
      .map((r) => r.channelListingId)
      .filter((id): id is string => Boolean(id))
    // P1 — cancel stale PENDING quantity rows for these listings before
    // inserting the fresh ones, so an older snapshot can't dispatch after the
    // new value. Same tx → atomic. Kill-switch: NEXUS_SYNC_ORDERING_V2=0.
    if (process.env.NEXUS_SYNC_ORDERING_V2 !== '0') {
      await coalescePendingQuantityRows(tx, replacedListingIds)
    }
    await createOutboundRows(tx, { data: queueRowsToCreate })
    const justEnqueued = await tx.outboundSyncQueue.findMany({
      where: {
        channelListingId: { in: replacedListingIds },
        syncType: 'QUANTITY_UPDATE',
        syncStatus: 'PENDING',
      },
      orderBy: { createdAt: 'desc' },
      take: replacedListingIds.length,
      select: { id: true },
    })
    queuedSyncIds = justEnqueued.map((r) => r.id)
  }

  // Phase 3 — shared-SKU eBay fan-out. Every SharedListingMembership for this
  // product (one row per ItemID that contains the variant SKU) gets a Trading-API
  // quantity push enqueued in THIS tx, so a single stock change updates all the
  // shared eBay listings via the existing queue+worker. channelListingId is null
  // on these rows (the shared SKU is not a ChannelListing); the worker routes
  // them by payload.pushVia:'TRADING'. Best-effort: a failure here must not roll
  // back the stock movement — the ChannelListing cascade above is the source of
  // truth and these rows are also healed by the next backstop drain.
  try {
    // P0 guard (2026-07-20) — empty ledger = uncounted, not zero; never fan
    // a 0 out to shared eBay listings from that state (mirrors the FBM
    // listing guard above).
    if (ledgerUncounted) {
      logger.warn('cascadeQuantityToListings: ledger uncounted — shared eBay fan-out skipped', { productId })
    } else {
      const sharedIds = await enqueueSharedTradingFanout(
        tx as unknown as Parameters<typeof enqueueSharedTradingFanout>[0],
        {
          productId,
          holdUntil,
          // SC.1 — per-membership derivation (routing + followPool + buffer)
          scLedger,
          uncountedIsZero: productLedger.uncountedIsZero,
          scPolicies,
        },
      )
      if (sharedIds.length > 0) queuedSyncIds = [...queuedSyncIds, ...sharedIds]
    }
  } catch (err) {
    logger.warn('cascadeQuantityToListings: shared eBay fan-out enqueue failed (non-fatal)', {
      productId,
      err: err instanceof Error ? err.message : String(err),
    })
  }

  if (uncountedSkips > 0) {
    logger.warn('cascadeQuantityToListings: uncounted-ledger guard skipped listings (load stock via import to activate)', {
      productId, skipped: uncountedSkips,
    })
  }
  if (pausedSkips > 0) {
    logger.info('cascadeQuantityToListings: sync-paused listings and still-drafts snapshot-only (SC)', {
      productId, paused: pausedSkips,
    })
  }
  return { cascadedListingIds, snapshottedListingIds, queuedSyncIds }
}

/**
 * Bulk variant of applyStockMovement — same semantics, fewer round trips.
 * Used by inbound shipment "receive all" + return "restock all" actions.
 */
export async function applyStockMovementBatch(inputs: StockMovementInput[]) {
  const results = []
  for (const input of inputs) {
    results.push(await applyStockMovement(input))
  }
  return results
}

/**
 * Read the movement history for a product (or single variant) with paging.
 * Used by /fulfillment/stock drawer + the audit viewer.
 */
export async function listStockMovements(opts: {
  productId?: string
  variationId?: string
  /** Legacy filter — still supported via StockLocation.warehouseId
   *  join so historical + new rows are both visible. T.5 will drop
   *  the column eventually. */
  warehouseId?: string
  limit?: number
  before?: Date
}) {
  const where: any = {}
  if (opts.productId) where.productId = opts.productId
  if (opts.variationId) where.variationId = opts.variationId
  if (opts.warehouseId) {
    // T.5 part 1 — match either the legacy column (old rows) OR a
    // current location whose StockLocation.warehouseId matches (new
    // rows that no longer write the column directly).
    where.OR = [
      { warehouseId: opts.warehouseId },
      { location: { warehouseId: opts.warehouseId } },
    ]
  }
  if (opts.before) where.createdAt = { lt: opts.before }

  return prisma.stockMovement.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: Math.min(500, opts.limit ?? 100),
  })
}

export type RecascadeOptions = {
  /** Drives holdUntil + instant-lane delay + priority via ORDER_DRIVEN_REASONS.
   *  Default SYNC_RECONCILIATION (30s grace). Order paths (RT.2) pass
   *  ORDER_PLACED / ORDER_CANCELLED → 0-hold, priority-1 instant dispatch. */
  reason?: MovementReason
  referenceType?: string
  referenceId?: string
  actor?: string
}
export type RecascadeOutcome =
  | { ok: true; cascade: CascadeResult; newTotalStock: number }
  | { ok: false; reason: 'NO_LEDGER'; totalStock: number }

/**
 * RT.0 — re-run the quantity cascade for a product WITHOUT a stock movement.
 *
 * Used to materialize listing quantities after ledger repairs: a Following
 * FBM listing created before any movement ever ran has `quantity = null`
 * and has never been pushed (75 such ACTIVE listings measured on prod,
 * 2026-07-19). This recomputes totalStock from the ledger, fans out
 * pool−buffer to Following FBM listings, and enqueues pushes — exactly the
 * applyStockMovement pipeline minus the movement row (which requires a
 * non-zero change).
 *
 * Fail-closed guard: a product whose totalStock is NOT ledger-backed
 * (legacy direct write — totalStock > 0 with zero WAREHOUSE StockLevel
 * rows) is REFUSED, because the warehouse-only recompute would zero it.
 * Backfill the ledger first (see _rt0-ledger-backfill.mts).
 */
export async function recascadeProduct(productId: string, opts?: RecascadeOptions): Promise<RecascadeOutcome> {
  const outcome = await prisma.$transaction((tx) => recascadeProductInTx(tx, productId, opts))
  if (outcome.ok) await afterRecascadeCommit(productId, outcome, opts?.reason)
  return outcome
}

/**
 * recascadeProduct's work inside a transaction the caller owns (Stock W2-1: a hold lowers `available` with no movement,
 * so the hold and its listing quantities commit together). The caller runs `afterRecascadeCommit` once it has committed.
 */
export async function recascadeProductInTx(tx: Prisma.TransactionClient, productId: string, opts?: RecascadeOptions): Promise<RecascadeOutcome> {
  const reason: MovementReason = opts?.reason ?? 'SYNC_RECONCILIATION'
  // AE.1 — the cascade reads stock and writes listing quantities; without the lock a
  // recascade racing a sale can publish the quantity from before the sale.
  await lockProductStock(tx, [productId])
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { totalStock: true },
  })
  // Shared stock — a product that sells from a pool follows the pool's rows, and one that left a
  // pool follows its own stock or 0; neither is the unledgered legacy case this guard protects.
  const productLedger = (await loadSyncLedgers(tx, [productId])).get(productId)
  const ledgerRows = productLedger?.source.kind === 'pool' || productLedger?.uncountedIsZero ? 1 : productLedger?.ledger.length ?? 0
  if ((product?.totalStock ?? 0) > 0 && ledgerRows === 0) {
    return { ok: false, reason: 'NO_LEDGER', totalStock: product?.totalStock ?? 0 }
  }
  const newTotalStock = await recomputeProductTotalStock(tx, productId)
  const cascade = await cascadeQuantityToListings(tx, {
    productId,
    newTotalStock,
    reason,
    change: 0,
    referenceType: opts?.referenceType ?? 'RECASCADE',
    referenceId: opts?.referenceId,
    actor: opts?.actor ?? 'system:recascade',
  })
  return { ok: true, cascade, newTotalStock }
}

/** Post-commit work of a recascade: same instant-lane + read-cache pattern as applyStockMovement. */
export async function afterRecascadeCommit(
  productId: string,
  result: { cascade: CascadeResult },
  reasonIn?: MovementReason,
): Promise<void> {
  const reason: MovementReason = reasonIn ?? 'SYNC_RECONCILIATION'
  const enqueueDelay = ORDER_DRIVEN_REASONS.has(reason) ? 0 : DEFAULT_HOLD_MS
  for (const queueId of result.cascade.queuedSyncIds) {
    await addJobSafely(
      outboundSyncQueue,
      'sync-job',
      {
        queueId,
        productId,
        syncType: 'QUANTITY_UPDATE',
        source: 'RECASCADE',
        reason,
      },
      withOutboundPriority({ delay: enqueueDelay, jobId: queueId }, 'QUANTITY_UPDATE', reason),
    )
  }
  // 1.8 (2026-10-13) — the listings this cascade wrote moved their version (the cascade bumps it): open screens are told,
  // after commit, so an open Matrix re-reads them. A stock movement says it with `inventory.stock_changed`; a recascade
  // (a Sync Control change, a resume, a sells-from change, a repair) has no movement to say it.
  if (result.cascade.cascadedListingIds.length) announceListingValues(result.cascade.cascadedListingIds, ['quantity'], 'recascade')
  void productReadCacheService
    .refresh(productId)
    .catch((err) =>
      logger.warn('recascadeProduct: read-cache refresh failed (reconcile cron will heal)', {
        productId,
        err: err instanceof Error ? err.message : String(err),
      }),
    )
}
