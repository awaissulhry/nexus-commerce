/**
 * E.3 — eBay Markdown Manager push.
 *
 * The EbayMarkdown table (schema.prisma:5480) carries operator-defined
 * promotional discounts on individual listings — discountType
 * (PERCENTAGE / FIXED_PRICE), discountValue, original / markdown prices,
 * start / end dates. Until this commit the table was a draft store
 * with no upstream wiring; rows lived as DRAFT or SCHEDULED but never
 * landed in eBay's Marketing API.
 *
 * pushMarkdownToEbay(prisma, markdownId) builds the eBay
 * createItemPriceMarkdownPromotion payload, dispatches it via the eBay
 * Selling APIs, and updates the EbayMarkdown row with externalPromotionId
 * + lastSyncStatus + lastSyncError. The mirror to MasterPriceService:
 * one centralized writer; everything else routes through here.
 *
 * Safety model:
 *
 *   1. NEXUS_EBAY_MARKDOWN_LIVE !== '1' → dry-run.
 *      Logs the would-be POST body + updates EbayMarkdown.lastSyncStatus
 *      to 'PENDING' with a marker. No outbound HTTP. The operator can
 *      validate the payload shape against eBay's docs before flipping
 *      the env flag.
 *
 *   2. ChannelConnection lookup. eBay OAuth is per-site (one token per
 *      .it / .de / .fr / .es / .uk seller account). Without a matching
 *      ChannelConnection row, dispatch fails fast with
 *      'no eBay connection for marketplace X' — no silent no-op.
 *
 *   3. Status guard. Markdowns in ACTIVE / ENDED / CANCELLED state are
 *      refused. Only DRAFT or SCHEDULED rows can be pushed (the
 *      operator's intent for "push to eBay" is "activate"). Re-pushes
 *      would create duplicate eBay promotions.
 *
 *   4. originalPrice consistency check. If the listing's current price
 *      moved since the markdown row was drafted, we surface a warning
 *      so the operator can decide whether to re-draft. We don't refuse
 *      — eBay accepts a markdown against the current price as long as
 *      markdownPrice < currentPrice.
 *
 * NOT CONFIRMED (24 December 2026: eBay's reference pages cannot be opened from here; one live test with one product and
 * the Owner comes before NEXUS_EBAY_MARKDOWN_LIVE=1). Confirmed: the address, POST /item_price_markdown. Not confirmed:
 *   - that a markdown needs a picture of at least 500 x 500 (`promotionImageUrl`). It is sent, and without one it is refused here;
 *   - that `inventoryCriterion.listingIds` with INVENTORY_BY_VALUE is how one listing is named, and `ruleOrder` 1 for one rule;
 *   - that a running markdown takes a new end (`endOnEbay` pauses it when eBay says no);
 *   - `autoSelectFutureInventory` and `blockPriceIncreaseInItemRevision` are left out: eBay's own defaults count.
 */

import type { PrismaClient } from '@prisma/client'
import { logger } from '../utils/logger.js'
import { assertPushAllowed } from '@nexus/shared/push-lock'
import { changeEbayMarketing, endOnEbay, endsNow, postEbayMarketing, readEbayPromotionPushControls } from './ebay-marketing-dispatch.service.js'
import { ebayMarketplaceId } from './ebay-account-defaults.js'
import { BEING_SENT, isOpen, lookForOffer, NO_CLEAR_ANSWER, ON_EBAY, SENDING, UNKNOWN } from './ebay-offer-once.js'
import { ebayMarkdownBenefit, type EbayMarkdownBenefit } from './ebay-markdown-benefit.js'
import { offerMoments } from './pricing/sale-days.js'

export interface PushMarkdownResult {
  ok: boolean
  markdownId: string
  liveMode: boolean
  externalPromotionId?: string
  warnings: string[]
  error?: string
  /** Nobody knows if eBay took it: it is no "no". `settleMarkdown` finds it out. */
  unknown?: boolean
  durationMs: number
}

/**
 * eBay's address of a markdown (createItemPriceMarkdownPromotion). It was `item_price_markdown_promotion`, which is the
 * name of the call and not its address, so no markdown could ever arrive.
 */
const MARKDOWN_PATH = '/sell/marketing/v1/item_price_markdown'

/** What eBay takes for a markdown: `promotionStatus` and `inventoryCriterion`, as its other offers have them. */
function markdownPayload(
  markdown: { id: string; startDate: Date; endDate: Date | null; channelListing: { marketplace: string; externalListingId: string | null } },
  benefit: EbayMarkdownBenefit,
  photo: string | null,
) {
  return {
    name: nameOf(markdown.id),
    ...(photo ? { promotionImageUrl: photo } : {}),
    marketplaceId: ebayMarketplaceId(markdown.channelListing.marketplace),
    promotionStatus: 'SCHEDULED' as const,
    startDate: markdown.startDate.toISOString(),
    endDate: offerMoments({ startDate: null, endDate: markdown.endDate }, markdown.channelListing.marketplace).endDate?.toISOString() ?? null,
    selectedInventoryDiscounts: [{
      ruleOrder: 1,
      discountBenefit: benefit,
      inventoryCriterion: { inventoryCriterionType: 'INVENTORY_BY_VALUE' as const, listingIds: [markdown.channelListing.externalListingId] },
    }],
  }
}

const PHOTO = { select: { url: true }, orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }], take: 1 }
const LISTING_PHOTO = { select: { images: PHOTO, parent: { select: { images: PHOTO } } } }
const photoOf = (product: { images: Array<{ url: string }>; parent: { images: Array<{ url: string }> } | null } | null | undefined) =>
  [product?.images[0]?.url, product?.parent?.images[0]?.url].find((url) => url?.startsWith('https://')) ?? null

// Each side names the other's fields as absent: apps/api is not strict, so `!ended.ok` alone does not narrow.
export type EndOnEbay = { ok: true; onEbay: boolean; status?: undefined; error?: undefined } | { ok: false; status: 404 | 409 | 502; error: string; onEbay?: undefined }

/**
 * Ended in Nexus, and eBay was never told (until 24 December 2026 "End" changed only the row here): buyers still get it.
 * When eBay ends one through Nexus, its last moment is written down as over.
 */
export const stillOnEbay = (o: { status: string; externalPromotionId: string | null; endDate: Date | null }, now = new Date()) =>
  ['ENDED', 'CANCELLED'].includes(o.status) && !!o.externalPromotionId && (o.endDate === null || o.endDate > now)

/** Its name on eBay holds our id: nobody else has it. */
const nameOf = (id: string) => `Markdown ${id}`
/**
 * A discount whose answer was lost, looked up on eBay by its name. FOUND: its number is written down, so it can be ended. CLEAR: it is
 * not there, or it never left. WAIT: nobody knows yet; nothing may be sent again, and nobody may call it over.
 */
export async function settleMarkdown(prisma: PrismaClient, row: { id: string; status: string; startDate: Date; channelListingId: string; externalPromotionId: string | null; lastSyncStatus: string | null; lastSyncedAt: Date | null }, now = new Date()): Promise<{ state: 'CLEAR'; words?: undefined; promotionId?: undefined } | { state: 'FOUND'; promotionId: string; words?: undefined } | { state: 'WAIT'; words: string; promotionId?: undefined }> {
  if (!isOpen(row)) return { state: 'CLEAR' }
  const { marketplace } = await prisma.channelListing.findUniqueOrThrow({ where: { id: row.channelListingId }, select: { marketplace: true } })
  const seen = await lookForOffer(row, { marketplaceId: ebayMarketplaceId(marketplace), name: nameOf(row.id) }, now)
  if (seen.state === 'FOUND') await prisma.ebayMarkdown.updateMany({ where: { id: row.id, externalPromotionId: null }, data: { externalPromotionId: seen.promotionId, ...(['ENDED', 'CANCELLED'].includes(row.status) ? {} : { status: row.startDate <= now ? 'ACTIVE' : 'SCHEDULED' }), lastSyncStatus: 'OK', lastSyncedAt: now, lastSyncError: null } })
  if (seen.state === 'NOT_THERE') {
    await prisma.ebayMarkdown.updateMany({ where: { id: row.id, externalPromotionId: null }, data: { lastSyncStatus: 'FAILED', lastSyncError: 'It did not arrive at eBay.' } })
    return { state: 'CLEAR' }
  }
  return seen
}

/**
 * End a markdown, on eBay too. Until 24 December 2026 "End now" and "Cancel" changed only the row in Nexus, and buyers kept
 * the discount. One that waits for its first day is deleted at eBay; a running one gets "now" as its last moment. When
 * eBay does not take it, the row stays as it is and says eBay's words: a discount that runs is never shown as ended.
 */
export async function endMarkdownOnEbay(prisma: PrismaClient, id: string, status: 'ENDED' | 'CANCELLED' = 'ENDED', now = new Date()): Promise<EndOnEbay> {
  const read = () => prisma.ebayMarkdown.findUnique({ where: { id }, include: { channelListing: { select: { marketplace: true, externalListingId: true, product: LISTING_PHOTO } } } })
  let markdown = await read()
  if (!markdown) return { ok: false, status: 404, error: 'markdown not found' }
  if (isOpen(markdown)) {
    const seen = await settleMarkdown(prisma, markdown, now)
    if (seen.state === 'WAIT') return { ok: false, status: 409, error: seen.words }
    markdown = (await read())!
  }
  if (['ENDED', 'CANCELLED'].includes(markdown.status) && !stillOnEbay(markdown, now)) return { ok: true, onEbay: false }
  if (markdown.externalPromotionId) {
    if (process.env.NEXUS_EBAY_MARKDOWN_LIVE !== '1') return { ok: false, status: 409, error: 'This discount is on eBay, and sending discounts to eBay is switched off here. Nothing was ended. End it in the eBay Seller Hub.' }
    const benefit = ebayMarkdownBenefit({ discountType: markdown.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_PRICE', discountValue: Number(markdown.discountValue), price: Number(markdown.originalPrice), currency: markdown.currency })
    const sent = await endOnEbay(MARKDOWN_PATH, markdown.externalPromotionId, { startsAt: markdown.startDate, endsAt: markdown.endDate }, now,
      () => markdownPayload({ ...markdown, endDate: endsNow(now) }, benefit.benefit ?? { percentageOffItem: String(Math.round(Number(markdown.discountValue))) }, photoOf(markdown.channelListing.product)))
    if (!sent.ok) {
      const words = `${sent.errorId ?? sent.status}: ${sent.errorMessage ?? 'eBay did not answer'}`
      await prisma.ebayMarkdown.update({ where: { id }, data: { lastSyncStatus: 'FAILED', lastSyncedAt: now, lastSyncError: words } })
      return { ok: false, status: 502, error: `eBay did not end it (${words}). Buyers still get this price.` }
    }
  }
  await prisma.ebayMarkdown.update({ where: { id }, data: { status, ...(markdown.startDate <= now || markdown.externalPromotionId ? { endDate: now } : {}), ...(markdown.externalPromotionId ? { lastSyncStatus: 'OK', lastSyncedAt: now, lastSyncError: null } : {}) } })
  return { ok: true, onEbay: !!markdown.externalPromotionId }
}
/** A new last moment for a markdown that stands on eBay. When eBay does not take it, nothing changes here either. */
export async function moveMarkdownEnd(prisma: PrismaClient, id: string, endDate: Date, now = new Date()): Promise<EndOnEbay> {
  const markdown = await prisma.ebayMarkdown.findUnique({ where: { id }, include: { channelListing: { select: { marketplace: true, externalListingId: true, product: LISTING_PHOTO } } } })
  if (!markdown?.externalPromotionId) return { ok: false, status: 404, error: 'This discount is not on eBay.' }
  if (process.env.NEXUS_EBAY_MARKDOWN_LIVE !== '1') return { ok: false, status: 409, error: 'Sending discounts to eBay is switched off here.' }
  const benefit = ebayMarkdownBenefit({ discountType: markdown.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_PRICE', discountValue: Number(markdown.discountValue), price: Number(markdown.originalPrice), currency: markdown.currency })
  if (benefit.ok === false) return { ok: false, status: 409, error: `eBay was not asked: ${benefit.reason}.` }
  const sent = await changeEbayMarketing('PUT', `${MARKDOWN_PATH}/${encodeURIComponent(markdown.externalPromotionId)}`, markdownPayload({ ...markdown, endDate }, benefit.benefit, photoOf(markdown.channelListing.product)))
  if (!sent.ok) return { ok: false, status: 502, error: `eBay did not take the new last day (${sent.errorId ?? sent.status}: ${sent.errorMessage ?? 'no answer'}).` }
  await prisma.ebayMarkdown.update({ where: { id }, data: { endDate, lastSyncStatus: 'OK', lastSyncedAt: now, lastSyncError: null } })
  return { ok: true, onEbay: true }
}

export async function pushMarkdownToEbay(
  prisma: PrismaClient,
  markdownId: string,
): Promise<PushMarkdownResult> {
  const startedAt = Date.now()
  const liveMode = process.env.NEXUS_EBAY_MARKDOWN_LIVE === '1'
  const warnings: string[] = []

  const markdown = await prisma.ebayMarkdown.findUnique({
    where: { id: markdownId },
    include: {
      channelListing: {
        select: {
          id: true,
          marketplace: true,
          channel: true,
          externalListingId: true,
          price: true,
          product: LISTING_PHOTO,
        },
      },
    },
  })
  if (!markdown) {
    return {
      ok: false,
      markdownId,
      liveMode,
      warnings,
      error: 'markdown not found',
      durationMs: Date.now() - startedAt,
    }
  }
  if (markdown.channelListing.channel !== 'EBAY') {
    return {
      ok: false,
      markdownId,
      liveMode,
      warnings,
      error: `channelListing.channel is "${markdown.channelListing.channel}", not EBAY`,
      durationMs: Date.now() - startedAt,
    }
  }

  const refuse = (error: string): PushMarkdownResult => ({ ok: false, markdownId, liveMode, warnings, error, durationMs: Date.now() - startedAt })
  const onEbay = (id: string): PushMarkdownResult => ({ ok: true, markdownId, liveMode: true, externalPromotionId: id, warnings, durationMs: Date.now() - startedAt })

  // Status guard — refuse re-pushes. One that waits on eBay for its first day is SCHEDULED too: its number says that it is there.
  if (markdown.externalPromotionId) return refuse(ON_EBAY)
  if (!['DRAFT', 'SCHEDULED'].includes(markdown.status)) {
    return {
      ok: false,
      markdownId,
      liveMode,
      warnings,
      error: `cannot push markdown in status "${markdown.status}" — only DRAFT or SCHEDULED`,
      durationMs: Date.now() - startedAt,
    }
  }
  if (!markdown.channelListing.externalListingId) {
    return {
      ok: false,
      markdownId,
      liveMode,
      warnings,
      error: 'ChannelListing has no externalListingId — push the listing first',
      durationMs: Date.now() - startedAt,
    }
  }

  // originalPrice drift check.
  const currentListingPrice =
    markdown.channelListing.price != null
      ? Number(markdown.channelListing.price)
      : null
  const draftedOriginal = Number(markdown.originalPrice)
  if (
    currentListingPrice != null &&
    Math.abs(currentListingPrice - draftedOriginal) > 0.01
  ) {
    warnings.push(
      `Listing price ${currentListingPrice.toFixed(2)} ≠ drafted original ${draftedOriginal.toFixed(2)} — markdown will apply against current price`,
    )
  }

  // The discount eBay takes for a markdown (percentageOffItem / amountOffItem, from eBay's preset list), priced against
  // the listing's current price. A FIXED_PRICE value is the new price; eBay is sent the amount off. Refused before
  // the dry run too, so a dry run proves the payload eBay would accept.
  const discount = ebayMarkdownBenefit({
    discountType: markdown.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_PRICE',
    discountValue: Number(markdown.discountValue),
    price: currentListingPrice ?? draftedOriginal,
    currency: markdown.currency,
  })
  if (!discount.ok) {
    const error = `eBay would refuse this markdown: ${discount.reason}`
    await prisma.ebayMarkdown.update({ where: { id: markdownId }, data: { lastSyncStatus: 'FAILED', lastSyncedAt: new Date(), lastSyncError: error } })
    return { ok: false, markdownId, liveMode, warnings, error, durationMs: Date.now() - startedAt }
  }

  const photo = photoOf(markdown.channelListing.product)
  if (!photo) {
    const error = 'eBay shows a sale with a picture, and this product has no photo with a public address. Add a photo first.'
    await prisma.ebayMarkdown.update({ where: { id: markdownId }, data: { lastSyncStatus: 'FAILED', lastSyncedAt: new Date(), lastSyncError: error } })
    return { ok: false, markdownId, liveMode, warnings, error, durationMs: Date.now() - startedAt }
  }
  const payload = markdownPayload(markdown, discount.benefit, photo)

  if (!liveMode) {
    logger.info('E.3 eBay markdown dry-run: would push', {
      markdownId,
      marketplace: markdown.channelListing.marketplace,
      payload,
    })
    await prisma.ebayMarkdown.update({
      where: { id: markdownId },
      data: {
        lastSyncStatus: 'PENDING',
        lastSyncedAt: new Date(),
        lastSyncError: null,
      },
    })
    return {
      ok: true,
      markdownId,
      liveMode: false,
      warnings: [
        ...warnings,
        'Dry-run: payload logged. Set NEXUS_EBAY_MARKDOWN_LIVE=1 to dispatch.',
      ],
      durationMs: Date.now() - startedAt,
    }
  }

  // The answer of an earlier press was lost: what became of it comes first. Then one hand sends it (ebay-offer-once.ts).
  let mark = markdown.updatedAt
  if (isOpen(markdown)) {
    const seen = await settleMarkdown(prisma, markdown)
    if (seen.state === 'WAIT') return { ...refuse(seen.words), unknown: true }
    if (seen.state === 'FOUND') return onEbay(seen.promotionId)
    mark = (await prisma.ebayMarkdown.findUniqueOrThrow({ where: { id: markdownId } })).updatedAt
  }
  const { count: mine } = await prisma.ebayMarkdown.updateMany({ where: { id: markdownId, externalPromotionId: null, updatedAt: mark }, data: { lastSyncStatus: SENDING, lastSyncedAt: new Date(), lastSyncError: null } })
  if (!mine) return { ...refuse(BEING_SENT), unknown: true }

  try {
    const controls = await readEbayPromotionPushControls(payload)
    for (const listing of controls) {
      const refusal = assertPushAllowed(listing)
      if (refusal) throw new Error(`${refusal.code}: ${refusal.sentence}`)
    }
  } catch (error) {
    const message = (error as Error).message
    await prisma.ebayMarkdown.update({ where: { id: markdownId }, data: { lastSyncStatus: 'FAILED', lastSyncedAt: new Date(), lastSyncError: message } })
    return { ok: false, markdownId, liveMode, warnings, error: message, durationMs: Date.now() - startedAt }
  }

  // Live path — dispatch via the connection-aware Sell-Marketing client (VP.0).
  const result = await postEbayMarketing(
    MARKDOWN_PATH,
    payload,
  )
  if (result.unknown || (result.ok && !result.promotionId)) {
    const open = await prisma.ebayMarkdown.update({ where: { id: markdownId }, data: { lastSyncStatus: UNKNOWN, lastSyncError: NO_CLEAR_ANSWER } })
    const seen = await settleMarkdown(prisma, open)
    return seen.state === 'FOUND' ? onEbay(seen.promotionId) : { ...refuse(NO_CLEAR_ANSWER), unknown: true }
  }
  if (!result.ok) {
    const error = `eBay did not take it (${result.errorId ?? result.status}): ${result.errorMessage ?? 'it gave no reason'}`
    await prisma.ebayMarkdown.update({ where: { id: markdownId }, data: { lastSyncStatus: 'FAILED', lastSyncedAt: new Date(), lastSyncError: error } })
    return refuse(error)
  }
  await prisma.ebayMarkdown.update({
    where: { id: markdownId },
    data: {
      status: markdown.startDate <= new Date() ? 'ACTIVE' : 'SCHEDULED',
      externalPromotionId: result.promotionId!,
      lastSyncStatus: 'OK',
      lastSyncedAt: new Date(),
      lastSyncError: null,
    },
  })
  return onEbay(result.promotionId!)
}
