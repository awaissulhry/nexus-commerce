/**
 * MasterPriceService — single entrypoint for every master-price (Product.basePrice)
 * mutation. Mirrors stock-movement.service.ts (H.1/H.2): one service that all
 * writers route through, so the cascade to ChannelListing + audit log + outbound
 * sync push happens in one atomic transaction, regardless of caller.
 *
 * The bug class this closes: any code path that writes Product.basePrice without
 * going through here leaves ChannelListing rows out of date (their masterPrice
 * snapshot stales, their cascaded price doesn't recompute), and the marketplace
 * keeps showing the pre-edit value until something else triggers a sync. At
 * 3,200 SKUs × multiple marketplaces this drift is invisible, expensive, and
 * compounds. The fix is structural: centralize the mutation, fan out
 * deterministically, persist everything in one transaction.
 *
 * Cascade rules (per ChannelListing):
 *
 *   followMasterPrice = true:
 *     pricingRule = FIXED              → price := newMasterPrice (treat as match-master,
 *                                         since the user opted into following)
 *     pricingRule = MATCH_AMAZON       → price untouched (Amazon-driven, separate flow
 *                                         handles it via PricingSnapshot)
 *     pricingRule = PERCENT_OF_MASTER  → price := newMasterPrice * (1 + adj/100)
 *     Always: masterPrice := newMasterPrice
 *
 *   followMasterPrice = false:
 *     price untouched (drift signal — masterPrice ≠ price means seller has set
 *     a marketplace-specific override)
 *     Always: masterPrice := newMasterPrice (snapshot)
 *
 * Currency (CX review 2026-09-26 — refuse, don't convert):
 *   The master is a number in the master currency (NEXUS_MASTER_CURRENCY, EUR). A listing whose market
 *   sells in another currency — or whose currency is not configured — is NOT sent a master price: its
 *   price stays, its masterPrice snapshot moves, nothing is queued, and the refusal is recorded (result,
 *   audit metadata, and a MASTER_PRICE_CURRENCY_REFUSED sync-health conflict once the transaction is ours
 *   and committed). It used to send the EUR number to a GBP market as pounds.
 *
 * Amazon's own bounds (SAFE-2, Bulk Operations): an Amazon listing whose follower price is outside the seller's minimum
 *   or maximum price on Amazon is not stored or queued either (Amazon deactivates such an offer and the send refuses it,
 *   not retried): it keeps its price and the refusal is recorded (`amazonBoundsRefused`), as for the product's bounds.
 *
 * Outbound push:
 *   When a listing's `price` actually changes, we enqueue an OutboundSyncQueue row
 *   with syncType='PRICE_UPDATE' and a holdUntil grace window of DEFAULT_HOLD_MS
 *   (30 seconds; IS.2b shortened it from the 5 minutes of the PHASE 12a pattern in
 *   outbound-sync-phase9.service.ts). The
 *   bullmq-sync.worker.ts consumer picks the row up after the grace window and
 *   dispatches to pricing-outbound.service.ts → marketplace API. Listings whose
 *   price didn't change (followMasterPrice=false, or MATCH_AMAZON) get only the
 *   masterPrice snapshot update — no marketplace push needed. A paused listing
 *   (syncPaused) keeps the cascaded price but gets no queue row, as in the stock
 *   cascade: the push lock refused that row at dispatch anyway. A still-draft
 *   (`isStillDraftListing`: DRAFT, never published, no channel id) is treated the
 *   same even when it is not paused: it is not on the channel, and only Publish
 *   sends it — with the price stored here. Round 5 (2026-10-01): such a price is
 *   recorded as a HELD row (SKIPPED, never dispatched; `pim/follower-price.ts`) and
 *   sent once when the listing resumes or is published (`sendHeldPrices`).
 *   SAFE-2 (Bulk Operations): the new row REPLACES the listing's older price rows in the same transaction — the one
 *   waiting in its hold, a held one, and one waiting for a retry (`priceRowsReplacedBy`, the price door's rule) — so a
 *   change and its undo inside the 30 s hold send ONE price, the last one.
 *
 * Audit:
 *   AuditLog row written with slim before/after diff (changed fields only — not
 *   full row dumps, per the model's docstring). Metadata captures the affected
 *   listing IDs + idempotency key + caller-supplied reason so the audit viewer
 *   can answer "who changed this price, when, from what value, and what
 *   propagated where."
 *
 * Idempotency:
 *   ctx.idempotencyKey, when supplied, is recorded on AuditLog.metadata so a
 *   retry can be detected at the audit layer. We do NOT use it to short-circuit
 *   inside the service — the no-op check below (newBasePrice === current) is
 *   the cheap correctness guard.
 *
 * Transactional guarantees:
 *   Product update + ChannelListing fan-out + OutboundSyncQueue inserts +
 *   AuditLog write all run in a single Prisma $transaction. Either everything
 *   commits or nothing does. The BullMQ enqueue (Redis) happens *after* the
 *   transaction commits — if Redis is down, the DB row remains PENDING and a
 *   future drain can pick it up; we never lose work.
 */

import { createOutboundRows } from './outbound-rows.js'
import type { PrismaClient } from '@prisma/client'
import { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { outboundSyncQueue, addJobSafely } from '../lib/queue.js'
import { logger } from '../utils/logger.js'
import { announceListingValues } from './listing-values-events.js'
import { masterCurrency } from './fx-rate.service.js'
import { roundCents } from '@nexus/shared/listing-price'
import { type MarketCurrencyRow } from './pim/market-currency.js'
// The follower rules the channel price door applies too — one module, so the cascade and the door cannot drift.
import {
  FOLLOWER_PRICE_HOLD_MS, HELD_PRICE_ROWS, REPLACED_PRICE_MESSAGE, computeListingPrice, followerPricePayload, heldPriceCode, heldPriceRowData, holdsCascadedPrice,
  listingMarketCurrency, logAmazonBoundsRefusals, logFollowerBoundsRefusals, logMasterCurrencyRefusals, priceRowsReplacedBy,
  type FollowerBoundsRefusal, type MasterCurrencyRefusal,
} from './pim/follower-price.js'
import { carryStruck } from './pim/newest-price.js'
import { amazonSellerBoundsRefusal } from './amazon/offer-attributes.js'
import { readAmazonOfferFacts } from './amazon/offer-facts.js'
import { readSaleWindows } from './pim/sale-window.js'
import { noteRefusedListings } from './outbound-tally.js'
import { withOutboundPriority } from './sync-priority.js'
import { priceBoundsOf, storedPriceReason } from './price-bounds.service.js'
import { lockProductStock } from './stock-lock.js'
import { PRICE_PERMISSION_REASON } from './pim/matrix-cells.js'
export { computeListingPrice, holdsCascadedPrice }

// IS.2b — reduced from 5 min to 30s. Price changes from the edit page
// should reach channels within ~1 minute. The route layer debounces
// rapid consecutive edits before calling this service.
// Exported so a surface that states the hold (a preview, a note) reads it from here rather than retyping it.
export const DEFAULT_HOLD_MS = FOLLOWER_PRICE_HOLD_MS

export interface MasterPriceUpdateContext {
  /** Who initiated the change. Surfaces in AuditLog.userId; null for system writes. */
  actor?: string | null
  /** Free-form reason — e.g. 'inline-grid-edit', 'bulk-pricing-job', 'csv-import'. */
  reason?: string
  /** Idempotency key from the caller (HTTP request id, job id, etc.). */
  idempotencyKey?: string
  /**
   * Override the push grace window (DEFAULT_HOLD_MS, 30 seconds). Defaults to true (apply grace).
   * Set false for non-interactive callers (imports, scheduled repricing) where
   * an immediate push is the correct behavior.
   */
  applyGrace?: boolean
  /** Optional Prisma transactional client — when called inside an outer $transaction. */
  tx?: Prisma.TransactionClient
  /**
   * S1 (F5) — the acting person's permissions, from the request (`permissionCheckerFor`). Given, a person without
   * `products.price.edit` is refused before anything is read or written. Every route a person changes a master price
   * through passes it; jobs and the system's own writers (scheduled changes, assortment copy) pass none.
   */
  can?: (permission: string) => boolean
}

/** S1 (F5) — the price permission a person needs to change a master price, a listing price or a bulk price. */
export const PRICE_EDIT_PERMISSION = 'products.price.edit'
/** The sentence every price write answers a person without it: the matrix's own. */
export const PRICE_EDIT_REFUSAL = PRICE_PERMISSION_REASON

/** A person without `products.price.edit` asked for a master price. Nothing was written. */
export class MasterPricePermissionError extends Error {
  readonly statusCode = 403
  readonly code = 'PRICE_PERMISSION'
  constructor() {
    super(PRICE_EDIT_REFUSAL)
    this.name = 'MasterPricePermissionError'
  }
}

export interface MasterPriceUpdateResult {
  /** True when the price actually changed; false when it was a no-op. */
  changed: boolean
  oldBasePrice: number | null
  newBasePrice: number
  /** ChannelListings whose `price` column was rewritten as a result of the cascade. */
  cascadedListingIds: string[]
  /**
   * ChannelListings that had only their `masterPrice` snapshot updated (followMasterPrice=false
   * or pricingRule=MATCH_AMAZON). Tracks drift baselines without producing a marketplace push.
   */
  snapshottedListingIds: string[]
  /** OutboundSyncQueue row IDs enqueued for marketplace push. */
  queuedSyncIds: string[]
  /** Listings NOT sent the master price because their market's currency is not the master currency (null = not configured). */
  currencyRefused: MasterCurrencyRefusal[]
  /** Listings NOT sent the follower price because it is outside the product's floor or ceiling, or not above 0. */
  boundsRefused: FollowerBoundsRefusal[]
  /** SAFE-2 — Amazon listings NOT sent the follower price because it is outside the seller's minimum or maximum price on Amazon. */
  amazonBoundsRefused: FollowerBoundsRefusal[]
  /** AuditLog row id. */
  auditLogId: string | null
}

interface ChannelListingForCascade {
  id: string
  channel: string
  region: string
  marketplace: string
  externalListingId: string | null
  price: Prisma.Decimal | null
  masterPrice: Prisma.Decimal | null
  pricingRule: 'FIXED' | 'MATCH_AMAZON' | 'PERCENT_OF_MASTER'
  priceAdjustmentPercent: Prisma.Decimal | null
  followMasterPrice: boolean
  syncPaused: boolean
  listingStatus: string | null
  isPublished: boolean
}

// ChannelListing.price is Decimal(10, 2): the one cents rounding (`@nexus/shared/listing-price`), the same the price
// door, the agent tools and the screens use, so 1.005 is 1.01 everywhere.
const roundCurrency = roundCents

/** A master price the product's own rules refuse (not above 0, or outside its floor/ceiling). Nothing was written. */
export class MasterPriceRefusedError extends Error {
  readonly statusCode = 400
  readonly code = 'MASTER_PRICE_REFUSED'
  constructor(message: string) {
    super(message)
    this.name = 'MasterPriceRefusedError'
  }
}

export class MasterPriceService {
  constructor(private readonly client: PrismaClient = prisma) {}

  /**
   * Update Product.basePrice and cascade the change to every linked
   * ChannelListing per the rules documented at the top of this file.
   *
   * Throws if the product doesn't exist or if newBasePrice is negative.
   * Returns a no-op result (changed=false) when newBasePrice equals the
   * current value — by design, repeated identical writes are free and don't
   * generate audit / queue noise.
   */
  async update(
    productId: string,
    newBasePrice: number,
    ctx: MasterPriceUpdateContext = {},
  ): Promise<MasterPriceUpdateResult> {
    if (!Number.isFinite(newBasePrice) || newBasePrice < 0) {
      throw new Error(
        `MasterPriceService.update: invalid basePrice ${newBasePrice} (must be a non-negative finite number)`,
      )
    }
    if (ctx.can && !ctx.can(PRICE_EDIT_PERMISSION)) throw new MasterPricePermissionError()
    const rounded = roundCurrency(newBasePrice)
    const txFn = ctx.tx ?? this.client

    // Step 1: read current product + listings inside the (outer or inner)
    // transaction so we have a consistent snapshot to diff against.
    const runner = async (
      tx: Prisma.TransactionClient | PrismaClient,
    ): Promise<MasterPriceUpdateResult> => {
      // 2026-10-01 — the product row is locked FIRST (the lock every stock writer takes, `lockProductStock`), so the
      // master price, its floor and ceiling, and the listings read below cannot move under this cascade; the price door
      // reads them FOR SHARE inside its own transaction, so a door write and this cascade never interleave on a
      // product (a door write computed from the old master is re-done with the new one).
      await lockProductStock(tx as Prisma.TransactionClient, [productId])
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { id: true, basePrice: true, sku: true, minPrice: true, maxPrice: true },
      })
      if (!product) {
        throw new Error(`MasterPriceService.update: product ${productId} not found`)
      }
      const oldBasePrice =
        product.basePrice != null ? Number(product.basePrice) : null

      // No-op short-circuit. Saves an entire fan-out + queue write when a
      // caller submits the same value twice (e.g. a debounced auto-save firing
      // after a successful prior save).
      if (oldBasePrice != null && oldBasePrice === rounded) {
        return {
          changed: false,
          oldBasePrice,
          newBasePrice: rounded,
          cascadedListingIds: [],
          snapshottedListingIds: [],
          queuedSyncIds: [],
          currencyRefused: [],
          boundsRefused: [],
          amazonBoundsRefused: [],
          auditLogId: null,
        }
      }

      // 2026-10-01 — THE master price is above 0 and inside the product's own floor and ceiling (`storedPriceReason`, the
      // verdict the bulk PRICING_UPDATE preview, the agent price tools, the price door and the cascade share). Outside
      // them the whole edit is refused before anything is written: no master price, no listing, no queue row. Every
      // caller names it — the products grid and drawer, the product sheet, the bulk job (its "Not changed: …"), the
      // agent tools, the FF2 import, the scheduled changes and the assortment copy.
      const refusal = storedPriceReason(rounded, priceBoundsOf(product))
      if (refusal) throw new MasterPriceRefusedError(`Not changed: ${refusal}.`)

      const listings = (await tx.channelListing.findMany({
        where: { productId },
        select: {
          id: true,
          channel: true,
          region: true,
          marketplace: true,
          externalListingId: true,
          price: true,
          masterPrice: true,
          pricingRule: true,
          priceAdjustmentPercent: true,
          followMasterPrice: true,
          syncPaused: true,
          listingStatus: true,
          isPublished: true,
        },
      })) as unknown as ChannelListingForCascade[]

      // Step 2: write the master.
      await tx.product.update({
        where: { id: productId },
        data: { basePrice: rounded.toFixed(2) },
      })

      // Step 3: cascade. For each listing, compute the new price (or null when
      // we should only snapshot the master). Track which IDs got which treatment
      // so the result tells the caller exactly what propagated.
      const cascadedListingIds: string[] = []
      const snapshottedListingIds: string[] = []
      const currencyRefused: MasterPriceUpdateResult['currencyRefused'] = []
      const boundsRefused: MasterPriceUpdateResult['boundsRefused'] = []
      const amazonBoundsRefused: MasterPriceUpdateResult['amazonBoundsRefused'] = []
      const master = masterCurrency()
      let currencyRows: MarketCurrencyRow[] | null = null
      /** The listing market's configured currency, or null (not configured → never the master currency). */
      const currencyOf = async (listing: ChannelListingForCascade): Promise<string | null> => {
        currencyRows ??= await tx.marketplace.findMany({ select: { channel: true, code: true, currency: true } }) as MarketCurrencyRow[]
        return listingMarketCurrency(listing, currencyRows)
      }
      // SAFE-2 — the seller's own minimum and maximum price on Amazon, and the sale a price push carries, read as the send
      // reads them (`amazonJobOfferFacts` over the listing's live facts, the sale only with both dates): read once, for
      // the product's Amazon listings, the first time one would be sent a new price.
      let amazonBounds: Map<string, { min: number | null; max: number | null; sale: number | null }> | null = null
      const amazonRefusal = async (listing: ChannelListingForCascade, price: number): Promise<string | null> => {
        if (!amazonBounds) {
          const rows = await tx.channelListing.findMany({
            where: { productId, channel: 'AMAZON' },
            select: { id: true, marketplace: true, price: true, priceOverride: true, followMasterPrice: true, salePrice: true, platformAttributes: true },
          })
          const windows = await readSaleWindows(tx as never, rows.filter((row) => row.salePrice != null).map((row) => row.id))
          amazonBounds = new Map(rows.map((row) => {
            const values = readAmazonOfferFacts({ ...row, saleWindow: windows.get(row.id) ?? null }, 'job').values
            return [row.id, { min: values.minimum_seller_allowed_price, max: values.maximum_seller_allowed_price, sale: values.sale?.start && values.sale?.end ? values.sale.price : null }]
          }))
        }
        const bounds = amazonBounds.get(listing.id)
        return bounds ? amazonSellerBoundsRefusal({ price, salePrice: bounds.sale, min: bounds.min, max: bounds.max, sku: product.sku }) : null
      }
      const queueRowsToCreate: Prisma.OutboundSyncQueueCreateManyInput[] = []
      // Round 5 — the follower prices a paused listing (or a draft whose Publish does not carry them) keeps in Nexus:
      // held rows, never dispatched, sent once on resume or publish (`sendHeldPrices`, the price door's module).
      const heldRowsToCreate: Prisma.OutboundSyncQueueCreateManyInput[] = []
      const holdUntil =
        ctx.applyGrace === false
          ? null
          : new Date(Date.now() + DEFAULT_HOLD_MS)

      for (const listing of listings) {
        const newListingPrice = computeListingPrice(
          rounded,
          listing.pricingRule,
          listing.followMasterPrice,
          listing.priceAdjustmentPercent,
        )
        const oldListingPrice =
          listing.price != null ? Number(listing.price) : null
        // Refuse, don't convert: only a listing that sells in the master currency is sent the master number.
        const listingCurrency = newListingPrice != null && newListingPrice !== oldListingPrice ? await currencyOf(listing) : master
        if (listingCurrency !== master) {
          currencyRefused.push({ listingId: listing.id, channel: listing.channel, marketplace: listing.marketplace, currency: listingCurrency, masterCurrency: master })
        }
        // 2026-10-01 — as the channel price door refuses it at the edit: a follower price outside the product's own floor
        // or ceiling (master-currency numbers; this listing sells in the master currency here), or not above 0, is
        // neither stored nor queued. The listing keeps its price; the refusal is recorded like the currency refusal.
        const outOfBounds = newListingPrice != null && newListingPrice !== oldListingPrice && listingCurrency === master
          ? storedPriceReason(newListingPrice, priceBoundsOf(product)) : null
        if (outOfBounds) {
          boundsRefused.push({ listingId: listing.id, channel: listing.channel, marketplace: listing.marketplace, price: newListingPrice!, reason: outOfBounds })
        }
        // SAFE-2 — and, on Amazon, inside the seller's own minimum and maximum price: outside them it is neither stored nor
        // queued (the send would refuse it, not retried, and Nexus would then disagree with Amazon). Recorded the same way.
        const amazonOutside = newListingPrice != null && newListingPrice !== oldListingPrice && listingCurrency === master && !outOfBounds && listing.channel === 'AMAZON'
          ? await amazonRefusal(listing, newListingPrice) : null
        if (amazonOutside) {
          amazonBoundsRefused.push({ listingId: listing.id, channel: listing.channel, marketplace: listing.marketplace, price: newListingPrice!, reason: amazonOutside })
        }

        if (newListingPrice != null && newListingPrice !== oldListingPrice && listingCurrency === master && !outOfBounds && !amazonOutside) {
          // Real cascade: update both snapshot + computed price + flag for sync.
          await tx.channelListing.update({
            where: { id: listing.id },
            data: {
              masterPrice: rounded.toFixed(2),
              price: newListingPrice.toFixed(2),
              lastSyncStatus: 'PENDING',
              lastSyncedAt: null,
              version: { increment: 1 },
            },
          })
          cascadedListingIds.push(listing.id)
          // A paused listing (an operator's pause, or an inert draft) keeps the stored price but is
          // not queued, the way the stock cascade treats it. Dispatch refused its row anyway
          // (PUSH_SYNC_PAUSED, terminal). A still-draft is not queued either, paused or not. An unpaused
          // one passes the push lock, and only the BullMQ worker skips an unpublished listing: the cron
          // backstop, which dispatches every row that has no job (each row written inside a caller's
          // transaction), sent its price. Round 5 (2026-10-01): the price kept here is a HELD row (SKIPPED,
          // never dispatched), and the resume or the publish sends it once (`sendHeldPrices`) — before,
          // nothing replayed it.
          const payload = followerPricePayload({
            source: 'MASTER_PRICE_CHANGE',
            productId,
            productSku: product.sku,
            channel: listing.channel,
            marketplace: listing.marketplace,
            price: newListingPrice,
            oldPrice: oldListingPrice,
            masterPrice: rounded,
            oldMasterPrice: oldBasePrice,
            pricingRule: listing.pricingRule,
            priceAdjustmentPercent: listing.priceAdjustmentPercent,
            reason: ctx.reason ?? null,
            idempotencyKey: ctx.idempotencyKey ?? null,
          })
          if (holdsCascadedPrice(listing)) {
            const code = heldPriceCode(listing, { pin: false, sale: false, followerPrice: newListingPrice })
            if (code) heldRowsToCreate.push(heldPriceRowData({ ...listing, productId }, code, payload) as Prisma.OutboundSyncQueueCreateManyInput)
            continue
          }
          queueRowsToCreate.push({
            productId,
            channelListingId: listing.id,
            targetChannel: listing.channel as any,
            targetRegion: listing.region,
            syncStatus: 'PENDING' as any,
            syncType: 'PRICE_UPDATE',
            holdUntil,
            externalListingId: listing.externalListingId,
            payload: payload as Prisma.InputJsonValue,
          })
        } else {
          // Snapshot-only path: masterPrice tracks the new master so the
          // followMasterPrice=false drift signal (masterPrice ≠ price) stays
          // accurate. price column untouched.
          await tx.channelListing.update({
            where: { id: listing.id },
            data: { masterPrice: rounded.toFixed(2) },
          })
          snapshottedListingIds.push(listing.id)
        }
      }

      if (heldRowsToCreate.length > 0) {
        // Round 6 — ONE held row per listing, as the price door keeps it: the newer master price replaces the older held
        // row (so a listing paused for months does not pile up a row per master change), carrying forward an Amazon sale
        // removal that row recorded.
        const heldListingIds = heldRowsToCreate.map((row) => row.channelListingId as string)
        const removing = new Set((await tx.outboundSyncQueue.findMany({
          where: { ...HELD_PRICE_ROWS, channelListingId: { in: heldListingIds }, payload: { path: ['saleRemoved'], equals: true } },
          select: { channelListingId: true },
        })).map((row) => row.channelListingId))
        await carryStruck(tx, heldRowsToCreate)
        await tx.outboundSyncQueue.updateMany({ where: { ...HELD_PRICE_ROWS, channelListingId: { in: heldListingIds } }, data: { syncStatus: 'CANCELLED', errorMessage: 'Replaced by a newer price change for this listing' } })
        for (const row of heldRowsToCreate) if (removing.has(row.channelListingId ?? null)) row.payload = { ...(row.payload as Record<string, unknown>), saleRemoved: true } as Prisma.InputJsonValue
        await createOutboundRows(tx, { data: heldRowsToCreate })
      }

      // Step 4: enqueue all the OutboundSyncQueue rows in one createMany.
      // Note: createMany doesn't return ids, so we follow up with a findMany
      // filtered to just the listings we touched in this call to surface them
      // to the caller for observability.
      let queuedSyncIds: string[] = []
      if (queueRowsToCreate.length > 0) {
        // The queued listings only: a paused listing is cascaded but not queued.
        const queuedListingIds = queueRowsToCreate.map((row) => row.channelListingId as string)
        // SAFE-2 — the newest price replaces the listing's older price rows (`priceRowsReplacedBy`), as the price door does:
        // a change and its undo inside the hold send one price, and a retry of an older price can no longer land after
        // it. An Amazon sale removal one of them carried is carried forward (the push would otherwise leave the sale up), and so is a
        // crossed-out price that the Shopify store has not got yet (a sale that ended a moment ago).
        const replaced = priceRowsReplacedBy(queuedListingIds)
        const removing = new Set((await tx.outboundSyncQueue.findMany({
          where: { ...replaced, payload: { path: ['saleRemoved'], equals: true } },
          select: { channelListingId: true },
        })).map((row) => row.channelListingId))
        await carryStruck(tx, queueRowsToCreate)
        await tx.outboundSyncQueue.updateMany({ where: replaced, data: { syncStatus: 'CANCELLED', errorMessage: REPLACED_PRICE_MESSAGE } })
        for (const row of queueRowsToCreate) if (removing.has(row.channelListingId ?? null)) row.payload = { ...(row.payload as Record<string, unknown>), saleRemoved: true } as Prisma.InputJsonValue
        await createOutboundRows(tx, { data: queueRowsToCreate })
        const justEnqueued = await tx.outboundSyncQueue.findMany({
          where: {
            channelListingId: { in: queuedListingIds },
            syncType: 'PRICE_UPDATE',
            syncStatus: 'PENDING',
          },
          orderBy: { createdAt: 'desc' },
          take: queuedListingIds.length,
          select: { id: true },
        })
        queuedSyncIds = justEnqueued.map((r) => r.id)
      }

      // Step 5: audit. Slim before/after — only the field that actually changed.
      // metadata carries the propagation summary so the audit viewer can render
      // "→ 5 listings cascaded, 2 snapshot-only, 5 syncs queued."
      const audit = await tx.auditLog.create({
        data: {
          entityType: 'Product',
          entityId: productId,
          action: 'update',
          userId: ctx.actor ?? null,
          before: { basePrice: oldBasePrice },
          after: { basePrice: rounded },
          metadata: {
            field: 'basePrice',
            reason: ctx.reason ?? null,
            idempotencyKey: ctx.idempotencyKey ?? null,
            cascadedListingIds,
            snapshottedListingIds,
            queuedSyncIds,
            currencyRefusedListingIds: currencyRefused.map((r) => r.listingId),
            boundsRefusedListingIds: boundsRefused.map((r) => r.listingId),
            amazonBoundsRefusedListingIds: amazonBoundsRefused.map((r) => r.listingId),
            graceMs: holdUntil
              ? holdUntil.getTime() - Date.now()
              : 0,
          },
          createdAt: new Date(),
        },
        select: { id: true },
      })

      return {
        changed: true,
        oldBasePrice,
        newBasePrice: rounded,
        cascadedListingIds,
        snapshottedListingIds,
        queuedSyncIds,
        currencyRefused,
        boundsRefused,
        amazonBoundsRefused,
        auditLogId: audit.id,
      }
    }

    // Reuse the caller's transaction if provided; otherwise open a new one.
    // This lets PATCH /api/products/bulk wrap a multi-product service call
    // in a single transaction without blowing up on nested $transaction.
    const result = ctx.tx
      ? await runner(ctx.tx)
      : await this.client.$transaction(runner)

    // 1.8 (2026-10-13) — the listings this cascade re-priced moved their version (it bumps it): open screens are told,
    // so an open Matrix re-reads them. Inside a caller's content transaction the hint waits for that commit.
    if (result.cascadedListingIds.length > 0) announceListingValues(result.cascadedListingIds, ['price'], 'master-price')

    // Step 6: BullMQ enqueue happens AFTER the DB transaction commits. If
    // Redis is down, the DB row stays PENDING and the next drain pass picks
    // it up — we never lose work. We log on enqueue failure but don't throw,
    // because the user's edit already landed and the DB row is the source of
    // truth for "needs to be pushed."
    //
    // When ctx.tx is supplied we are running inside the caller's outer
    // transaction — that tx hasn't committed yet, and could roll back. The
    // cron worker drains the PENDING queue rows after the outer commit
    // completes, so the caller is responsible for any post-commit speedup
    // (typically: don't bother — cron is fine).
    if (!ctx.tx && result.queuedSyncIds.length > 0) {
      const delay =
        ctx.applyGrace === false ? 0 : DEFAULT_HOLD_MS
      for (const queueId of result.queuedSyncIds) {
        // Bounded + circuit-broken: unreachable Redis can't hang the request;
        // the DB row stays PENDING for the drain cron.
        await addJobSafely(
          outboundSyncQueue,
          'sync-job',
          {
            queueId,
            productId,
            syncType: 'PRICE_UPDATE',
            source: 'MASTER_PRICE_CHANGE',
          },
          withOutboundPriority({ delay, jobId: queueId }, 'PRICE_UPDATE'), // SAFE-3 — stock pushes go first (`sync-priority.ts`)
        )
      }
    }

    // Refusals are recorded once the transaction is ours and committed (inside a caller's transaction they
    // live in the result and the audit row, which commit or roll back with it). Best effort: never undoes the edit.
    if (result.currencyRefused.length > 0) {
      logger.warn('MasterPriceService.update: master price not sent to a different-currency market', { productId, refused: result.currencyRefused })
      if (!ctx.tx) await logMasterCurrencyRefusals(productId, result.newBasePrice, result.currencyRefused)
    }
    if (result.boundsRefused.length > 0) {
      logger.warn('MasterPriceService.update: a follower price outside the product\'s floor or ceiling was not sent', { productId, refused: result.boundsRefused })
      if (!ctx.tx) await logFollowerBoundsRefusals(productId, result.newBasePrice, result.boundsRefused)
    }
    if (result.amazonBoundsRefused.length > 0) {
      logger.warn('MasterPriceService.update: a follower price outside the seller\'s minimum or maximum price on Amazon was not sent', { productId, refused: result.amazonBoundsRefused })
      if (!ctx.tx) await logAmazonBoundsRefusals(productId, result.newBasePrice, result.amazonBoundsRefused)
    }
    // SAFE-2 — a bulk save says what it refused: counted into its tally (a no-op for every other caller).
    noteRefusedListings({ currency: result.currencyRefused.length, productBounds: result.boundsRefused.length, amazonBounds: result.amazonBoundsRefused.length })

    if (result.changed) {
      logger.info('MasterPriceService.update', {
        productId,
        oldBasePrice: result.oldBasePrice,
        newBasePrice: result.newBasePrice,
        cascaded: result.cascadedListingIds.length,
        snapshotted: result.snapshottedListingIds.length,
        queued: result.queuedSyncIds.length,
        actor: ctx.actor ?? null,
        reason: ctx.reason ?? null,
      })
    }

    return result
  }
}

/** Default singleton — most callers should import this. */
export const masterPriceService = new MasterPriceService()
