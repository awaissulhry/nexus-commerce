/**
 * RT.2 — instant-lane enqueue helper for OutboundSyncQueue creators.
 *
 * Before RT.2, a dozen row-creation sites (flat-file saves, listing
 * activation, bulk actions, catalog routes…) inserted PENDING rows and relied
 * solely on the 60s autopilot drain — even with the BullMQ lane live, their
 * pushes waited for the next cron tick. This helper pairs every created row
 * with an instant-lane job whose delay honors the row's OWN holdUntil (so
 * each site's grace-window semantics are preserved exactly), falling back to
 * the drain cron when workers are off or Redis is unreachable (addJobSafely
 * is bounded + circuit-broken and never hangs the caller).
 *
 * Two shapes:
 *   - enqueueOutboundRowsInstant(db, rows)  — createMany + fire (non-tx callers)
 *   - fireOutboundJobs(entries)             — fire-only, for callers that
 *     already created rows (and hold their ids), or that must fire post-commit.
 *
 * createMany cannot return ids, so rows are stamped with a per-call
 * payload.enqueueBatch tag and re-read by it. Batch-tag re-read is exact
 * (unique uuid per call), unlike ordering heuristics.
 */

import { randomUUID } from 'crypto'
import type { Prisma } from '@prisma/client'
import { sellingRisk } from '@nexus/shared/listing-risk'
import { whereCoordinate, type ListingCoordinate } from '../lib/listing-coordinate.js'
import { outboundSyncQueue, addJobSafely } from '../lib/queue.js'
import { logger } from '../utils/logger.js'
import { afterDatabaseCommit } from '../lib/database-context.js'
import { reserveSharedCoordinates, type BlockedCoordinate } from './outbound-rows.js'
import { liveChannelSku, type ChannelSkuListing } from './listings/channel-sku.pure.js'
// P1.3 — the claim check and the one way to create a queue row live in outbound-rows.ts (no queue import).
export { reserveSharedCoordinates, createOutboundRow, createOutboundRows, createOutboundRowsAndReturn, type BlockedCoordinate } from './outbound-rows.js'
import { noteCreatedRows } from './outbound-tally.js'
import { withOutboundPriority } from './sync-priority.js'

/**
 * Capture before deletion: Listings Items is keyed by seller SKU, never ASIN.
 *
 * S8 — the SKU the channel HOLDS for this listing (`liveChannelSku`, listings/channel-sku.pure.ts): the confirmed
 * `liveChannelSku`, else the old stores' one value (active offers in `offerScope`, the Amazon mirror keys, the flat-file
 * snapshot; an extra listing's own SKU), else the product SKU. Null when it has no single SKU (two on record: naming a
 * coordinate cannot choose one of two seller identities) or when it is still a Nexus draft (nothing on the channel).
 * A listing without its own SKU and without old-store values gets the product SKU, as before.
 */
export function sellerSkuForDelist(
  listing: Omit<ChannelSkuListing, 'channel' | 'offers'> & {
    channel?: string | null
    product: { sku: string | null }
    offers?: ReadonlyArray<{ sku: string; fulfillmentMethod: string; isActive: boolean }> | null
  },
  offerScope: 'FBM' | 'FBA' | 'all' = 'all',
): string | null {
  const offers = (listing.offers ?? []).filter(offer => offerScope === 'all' || offer.fulfillmentMethod === offerScope)
  // A delete without a channel is an Amazon delete (the only one keyed by seller SKU).
  return liveChannelSku({ ...listing, channel: listing.channel ?? 'AMAZON', offers }, listing.product.sku)?.sku ?? null
}

/** S8 — the listing facts `sellerSkuForDelist` reads, for a delete that captures its targets before deletion. */
export const DELIST_SKU_SELECT = {
  channelSku: true, liveChannelSku: true, listingStatus: true, isPublished: true,
  platformAttributes: true, flatFileSnapshot: true, overrideData: true,
  alias: { select: { sku: true, productId: true } },
} as const satisfies Prisma.ChannelListingSelect

export type DelistSkippedCoordinate = ListingCoordinate & { externalListingId: string | null; reason: string }

/**
 * 🔴 PLAN Step 1.2 — the ONE predicate for "a listing this delete has to reckon with".
 *
 * It was inline in `enqueueDelistCascade` below. The hard-delete route now has to ask the same
 * question BEFORE deleting, so that it can refuse a delete that would orphan a live listing — and
 * two hand-written copies of a `where` clause one file apart is precisely how a write's routing
 * predicate stops matching its readers. One export, two callers, no second copy.
 *
 * Pair it with `sellingRisk()` on the rows it returns: this narrows in SQL, that decides per row.
 */
export function whereDelistTargets(productIds: string[]) {
  return {
    productId: { in: productIds },
    // D6: do not widen this predicate until the Wave 4 approval.
    listingStatus: { in: ['ACTIVE', 'INACTIVE'] },
    externalListingId: { not: null },
  } satisfies Prisma.ChannelListingWhereInput
}

/** The cascade captures its targets BEFORE deletion; only its jobs have no FKs. */
export async function enqueueDelistCascade(
  tx: Prisma.TransactionClient,
  productIds: string[],
  channelAction: 'unpublish' | 'delete',
  actor: string,
) {
  const liveListings = await tx.channelListing.findMany({
    where: whereDelistTargets(productIds),
    select: {
      id: true, productId: true, channel: true, region: true, marketplace: true,
      channelConnectionId: true, aliasKey: true, externalListingId: true, externalParentId: true,
      fulfillmentMethod: true, product: { select: { sku: true, parentId: true } },
      offers: { select: { sku: true, fulfillmentMethod: true, isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      ...DELIST_SKU_SELECT,
    },
  })
  const holdUntil = new Date(Date.now() + 5 * 60_000)
  const syncType = channelAction === 'unpublish' ? 'UNPUBLISH_LISTING' : 'DELETE_LISTING'
  const channelSkipped: DelistSkippedCoordinate[] = []
  const data: Prisma.OutboundSyncQueueCreateManyInput[] = []
  const ebayTargets = new Map<string, { coordinates: ListingCoordinate[] }>()
  for (const listing of liveListings) {
    const coordinate: ListingCoordinate = {
      productId: listing.productId, channel: listing.channel, marketplace: listing.marketplace,
      channelConnectionId: listing.channelConnectionId, aliasKey: listing.aliasKey,
    }
    whereCoordinate(coordinate) // Missing is refused; explicit nullable account stays null.
    const skip = (reason: string) => channelSkipped.push({ ...coordinate, externalListingId: listing.externalListingId, reason })
    if (!['AMAZON', 'EBAY', 'SHOPIFY'].includes(listing.channel)) {
      skip(listing.channel === 'ETSY' ? 'Etsy presence is read-only through Wave 4. The listing stays live.'
        : 'This channel has no delist adapter. The listing stays live.')
      continue
    }
    if (!sellingRisk(listing)) continue
    // Removing one variation cannot end its entire shared ItemID. These guards
    // must run while the products/listings still exist, never after FK cascade.
    if (listing.channel === 'EBAY' && listing.product.parentId) {
      skip('This is a variation child. Ending the shared eBay ItemID is refused; the listing stays live.')
      continue
    }
    let sharedItemIdRefs: string[] = []
    if (listing.channel === 'EBAY') {
      const refs = await tx.channelListing.findMany({
        where: { channel: 'EBAY', externalListingId: listing.externalListingId, productId: { notIn: productIds } },
        select: { id: true },
      })
      const members = await tx.sharedListingMembership.findMany({
        where: { itemId: listing.externalListingId, status: 'ACTIVE', OR: [{ productId: null }, { productId: { notIn: productIds } }] },
        select: { id: true },
      })
      sharedItemIdRefs = [...refs.map(row => row.id), ...members.map(row => row.id)]
      if (sharedItemIdRefs.length) {
        skip('Other local coordinates still reference this eBay ItemID. Ending the shared listing is refused; it stays live.')
        continue
      }
    }
    const coordinates = [{ ...coordinate }]
    if (listing.channel === 'EBAY') {
      const key = JSON.stringify([listing.externalListingId, listing.channelConnectionId, listing.marketplace === 'UK' ? 'GB' : listing.marketplace])
      const existing = ebayTargets.get(key)
      if (existing) { existing.coordinates.push(coordinate); continue }
      ebayTargets.set(key, { coordinates })
    }
    data.push({
      productId: null, channelListingId: null,
      targetChannel: listing.channel as 'AMAZON' | 'EBAY' | 'SHOPIFY',
      targetRegion: listing.region ?? listing.marketplace,
      externalListingId: listing.externalListingId, syncStatus: 'PENDING', syncType, holdUntil,
      payload: {
        ...coordinate, channelListingId: listing.id, source: 'products-bulk-hard-delete', actor, channelAction,
        region: listing.region, externalListingId: listing.externalListingId, externalParentId: listing.externalParentId,
        sellerSku: sellerSkuForDelist(listing), fulfillmentMethod: listing.fulfillmentMethod,
        isVariationChild: Boolean(listing.product.parentId), sharedItemIdRefs, coordinates,
      },
    })
  }
  // P1.3 — the delist rows already name their account (payload.channelConnectionId); stamped as the column.
  const entries = data.length ? await tx.outboundSyncQueue.createManyAndReturn({
    data: data.map((row) => ({ ...row, channelConnectionId: ((row.payload as Record<string, unknown>)?.channelConnectionId as string | null) ?? null })),
    select: { id: true, productId: true, syncType: true, holdUntil: true },
  }) : []
  return { entries, channelCascadeEnqueued: entries.length, channelSkipped }
}


/** Cancel only held cascade jobs; the same CAS competes with the worker. */
export async function cancelDelistCascade(
  db: { $transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> },
  queueIds: string[],
  actor: string,
): Promise<string[]> {
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    const now = new Date()
    const where = {
      id: { in: queueIds }, syncStatus: 'PENDING' as const,
      retryCount: 0, createdAt: { gt: new Date(now.getTime() - 5 * 60_000) },
      syncType: { in: ['UNPUBLISH_LISTING', 'DELETE_LISTING'] },
      holdUntil: { gt: now }, payload: { path: ['source'], equals: 'products-bulk-hard-delete' },
    }
    const candidates = await tx.outboundSyncQueue.findMany({ where })
    const ids: string[] = []
    for (const row of candidates) {
      const changed = await tx.outboundSyncQueue.updateMany({
        where: { ...where, id: row.id },
        data: { syncStatus: 'CANCELLED', nextRetryAt: null },
      })
      if (!changed.count) continue
      ids.push(row.id)
      const payload = row.payload as Record<string, unknown>
      await tx.productEvent.create({ data: {
        aggregateId: String(payload.channelListingId ?? row.id), aggregateType: 'ChannelListing',
        eventType: 'CHANNEL_DELIST_CANCELLED',
        data: { ...payload, queueId: row.id, delistOutcome: 'NOT_SENT', reason: 'Cancelled during grace period' },
        metadata: { source: 'OPERATOR', userId: actor },
      } })
    }
    return ids
  })
}

export interface OutboundJobEntry {
  id: string
  productId?: string | null
  syncType?: string | null
  holdUntil?: Date | null
}

// Structural typing matching the repo's SharedFanoutDeps precedent — accepts
// PrismaClient or a TransactionClient without fighting Prisma's generics.
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
interface OutboundEnqueueDb {
  outboundSyncQueue: { createMany: Function; findMany: Function }
}

/** Read AFTER the purge committed: only surviving queue IDs may be dispatched. */
export async function dispatchCommittedDelistRows(
  db: Pick<OutboundEnqueueDb, 'outboundSyncQueue'>,
  expected: OutboundJobEntry[],
): Promise<{ channelCascadeDispatched: number | null; channelCascadeRetained: number | null; channelCascadePartial: boolean; channelCascadeQueueIds: string[]; channelCascadeDispatchError?: string }> {
  let survivors: Array<OutboundJobEntry & { syncStatus: string }>
  try {
    survivors = expected.length ? await db.outboundSyncQueue.findMany({
      where: { id: { in: expected.map(row => row.id) }, syncType: { in: ['UNPUBLISH_LISTING', 'DELETE_LISTING'] } },
      select: { id: true, productId: true, syncType: true, holdUntil: true, syncStatus: true },
    }) : []
  } catch (error) {
    logger.error('Delist post-commit queue read unavailable', { error: error instanceof Error ? error.message : String(error) })
    return {
      channelCascadeDispatched: null, channelCascadeRetained: null, channelCascadePartial: true,
      channelCascadeQueueIds: expected.map(row => row.id),
      channelCascadeDispatchError: 'DELIST_DISPATCH_EVIDENCE_UNAVAILABLE: Local deletion committed. Delist queue status could not be read; channel removal is not confirmed. You can still cancel using these queue IDs.',
    }
  }
  const pending = survivors.filter(row => row.syncStatus === 'PENDING')
  await fireOutboundJobs(pending, { source: 'products-bulk-hard-delete' })
  return {
    // This is the post-commit pending-row count, never a channel acknowledgement.
    channelCascadeDispatched: pending.length,
    channelCascadeRetained: survivors.length,
    channelCascadePartial: pending.length !== expected.length,
    channelCascadeQueueIds: survivors.map(row => row.id),
  }
}

/** Fire an instant-lane job per entry; delay = max(0, holdUntil − now); its priority by sync type (`sync-priority.ts`). */
export async function fireOutboundJobs(
  entries: OutboundJobEntry[],
  opts?: { source?: string },
): Promise<void> {
  const now = Date.now()
  for (const e of entries) {
    try {
      await addJobSafely(
        outboundSyncQueue,
        'sync-job',
        {
          queueId: e.id,
          productId: e.productId ?? undefined,
          syncType: e.syncType ?? 'QUANTITY_UPDATE',
          source: opts?.source ?? 'INSTANT_ENQUEUE',
        },
        // SAFE-3b — every outbound job carries its priority (`sync-priority.ts`).
        withOutboundPriority({
          delay: Math.max(0, (e.holdUntil?.getTime() ?? now) - now),
          jobId: e.id,
        }, e.syncType ?? 'QUANTITY_UPDATE'),
      )
    } catch (err) {
      // The durable row remains. Ordinary pushes have a cron backstop;
      // lifecycle rows are explicitly refused by that dispatcher (D10).
      logger.warn('fireOutboundJobs: enqueue failed; durable row retained', {
        queueId: e.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
}

/**
 * createMany the rows + fire instant-lane jobs for them (after the commit, inside a transaction). Returns the created
 * entries. `rows` are OutboundSyncQueue create-inputs (payload may be absent).
 */
export async function enqueueOutboundRowsInstant(
  db: OutboundEnqueueDb,
  rows: Array<Record<string, unknown> & { payload?: Record<string, unknown> | null }>,
  opts?: { source?: string; skipDuplicates?: boolean; onBlocked?: (blocked: BlockedCoordinate[]) => void },
): Promise<OutboundJobEntry[]> {
  if (rows.length === 0) return []
  /*
   * BP.S3 — a coordinate another business already publishes never becomes a job.
   *
   * 🔴 If EVERY row was refused, this throws rather than returning an empty list.
   * The caller asked to publish and nothing will be published; returning `[]` would
   * make that indistinguishable from "there was nothing to do", and the operator
   * would watch a Publish button succeed and change nothing. A partial refusal
   * proceeds with the rest, reports through `onBlocked`, and is always logged.
   */
  const { allowed, blocked } = await reserveSharedCoordinates(db, rows)
  if (blocked.length > 0) {
    opts?.onBlocked?.(blocked)
    /*
     * Surfaced HERE, once, for all six callers. Several are background paths that
     * swallow errors (`content-auto-publish` logs them "non-fatal"), so a refusal that
     * only threw would reach nobody. The notice lands in the bell of this business's
     * owners and the actor; it is deduped per listing, so auto-publish re-firing on
     * every edit cannot flood it. Awaited, but it never throws.
     */
    const { notifyPublishRefused } = await import('./publish-refusal-notify.service.js')
    await notifyPublishRefused(blocked)
  }
  if (blocked.length > 0 && allowed.length === 0) {
    const { WorkspaceError } = await import('../lib/workspace-context.js')
    throw new WorkspaceError('listing_coordinate_claimed', blocked[0].reason, 409)
  }
  rows = allowed
  if (rows.length === 0) return []
  // P1.3 — the destination account of every row, fixed now.
  const { resolveDestinations } = await import('./outbound-destination.js')
  const destinations = await resolveDestinations(db as never, rows as never)
  const tag = randomUUID()
  const tagged = rows.map((r, i) => ({
    ...r,
    channelConnectionId: destinations[i].connectionId,
    payload: { ...((r.payload as Record<string, unknown> | null) ?? {}), enqueueBatch: tag },
  }))
  await db.outboundSyncQueue.createMany({
    data: tagged,
    ...(opts?.skipDuplicates ? { skipDuplicates: true } : {}),
  } as { data: unknown[] })
  noteCreatedRows(tagged) // SAFE-2 — counted into a running bulk save's tally (a no-op otherwise)
  const entries = (await db.outboundSyncQueue.findMany({
    where: { payload: { path: ['enqueueBatch'], equals: tag } },
    select: { id: true, productId: true, syncType: true, holdUntil: true },
  })) as OutboundJobEntry[]
  // Inside a transaction (`inDatabaseTransaction`) the jobs fire after its commit, and are dropped with a rollback or a
  // savepoint rollback: a job that fired first went looking for a row not committed yet — or never committed (a bulk
  // roll back's rehearsal, a refused unit). Outside a transaction they fire at once, as before. The PENDING row stays
  // the source of truth either way: the drain cron sends it if no job does.
  await afterDatabaseCommit(`outbound-instant:${tag}`, () => fireOutboundJobs(entries, { source: opts?.source }))
  return entries
}
