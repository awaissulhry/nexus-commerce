/**
 * IS.2b — Content auto-publish.
 *
 * When a ChannelListing has _autoPublishContent=true in platformAttributes,
 * any save of content fields (title, description, images, bullets) enqueues
 * a FULL_SYNC row so the autopilot worker pushes the change to the channel
 * within ~60s — no manual publish needed.
 *
 * Called from:
 *   - POST /api/amazon/flat-file/sync-rows  (after syncRowsToPlatform)
 *   - POST /api/ebay/flat-file/rows         (after saving eBay rows)
 *   - PATCH /api/products/:id               (when name/description changes)
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { assertListingContentReviewed } from './pim/publish-review-gate.js'
import { NOT_STORE_PHOTO } from './images/store-photos.js'
import { takeOlderTextsAway } from './pim/newest-text.js'

/**
 * For each listing in `listingIds` that has _autoPublishContent=true,
 * enqueue a FULL_SYNC carrying the current title/description/images.
 * Safe to call with an empty array.
 */
export async function enqueueContentSyncIfEnabled(listingIds: string[]): Promise<void> {
  if (!listingIds.length) return

  try {
    const listings = await prisma.channelListing.findMany({
      where: { id: { in: listingIds } },
      select: {
        id: true,
        productId: true,
        channel: true,
        marketplace: true,
        region: true,
        externalListingId: true,
        title: true,
        description: true,
        isPublished: true,
        offerActive: true,
        platformAttributes: true,
        product: {
          select: {
            id: true,
            name: true,
            description: true,
            images: { where: NOT_STORE_PHOTO, select: { url: true }, orderBy: { createdAt: 'asc' }, take: 10 },
          },
        },
      },
    })

    const rows = []
    for (const l of listings) {
      const attrs = (l.platformAttributes as Record<string, unknown> | null) ?? {}
      if (!attrs._autoPublishContent) continue
      if (!l.productId || !l.isPublished) continue
      if (!(['AMAZON', 'EBAY', 'SHOPIFY'] as string[]).includes(l.channel)) continue

      const title = l.title ?? l.product?.name ?? null
      const description = l.description ?? l.product?.description ?? null
      const images = (l.product?.images ?? []).map((i) => i.url).filter(Boolean)

      // D7 / R-LX-7 — an unreviewed machine draft is not auto-published. The
      // drain refuses it too; refusing at enqueue keeps the queue honest and
      // names the language in the log instead of a dead-lettered row later.
      try {
        await assertListingContentReviewed({ productId: l.productId, channel: l.channel, listingId: l.id, fields: ['title', 'description'] })
      } catch (err: any) {
        if ((err as { code?: string })?.code !== 'content_review_required') throw err
        logger.warn('[content-auto-publish] listing skipped — content awaiting review', { listingId: l.id, reason: err.message })
        continue
      }

      rows.push({
        productId: l.productId,
        channelListingId: l.id,
        targetChannel: l.channel as any,
        targetRegion: l.region ?? l.marketplace ?? undefined,
        syncType: 'FULL_SYNC' as const,
        syncStatus: 'PENDING' as const,
        payload: {
          title,
          description,
          images,
          source: 'CONTENT_AUTO_PUBLISH',
        },
        externalListingId: l.externalListingId ?? undefined,
        retryCount: 0,
        maxRetries: 3,
        holdUntil: new Date(Date.now() + 10 * 60 * 1000), // 10-min grace: batch rapid edits
      })
    }

    if (rows.length > 0) {
      // RT.2 — instant lane (10-min content-batch grace honored as job delay).
      const { enqueueOutboundRowsInstant } = await import('./outbound-enqueue.js')
      await enqueueOutboundRowsInstant(prisma, rows as any, {
        source: 'CONTENT_AUTO_PUBLISH',
        skipDuplicates: true,
      })
      // Only the newest text leaves: an older row that waits would bring the old one back.
      await takeOlderTextsAway(prisma, rows.map((r) => r.channelListingId))
      logger.info('[content-auto-publish] enqueued FULL_SYNC (instant lane)', { count: rows.length })
    }
  } catch (err) {
    logger.warn('[content-auto-publish] enqueue failed (non-fatal)', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * For all active listings of `productId` that have _autoPublishContent=true
 * and followMasterTitle=true (or not set), enqueue FULL_SYNC.
 * Used when the master product name/description changes.
 */
export async function enqueueContentSyncForProduct(productId: string): Promise<void> {
  try {
    const listings = await prisma.channelListing.findMany({
      where: {
        productId,
        isPublished: true,
        offerActive: true,
      },
      select: { id: true, followMasterTitle: true, platformAttributes: true },
    })

    const eligible = listings
      .filter((l) => {
        const attrs = (l.platformAttributes as Record<string, unknown> | null) ?? {}
        if (!attrs._autoPublishContent) return false
        // Only push if the listing follows master title (not overridden)
        return l.followMasterTitle !== false
      })
      .map((l) => l.id)

    await enqueueContentSyncIfEnabled(eligible)
  } catch (err) {
    logger.warn('[content-auto-publish] product-level enqueue failed', {
      productId,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
