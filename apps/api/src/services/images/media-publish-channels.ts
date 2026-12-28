import { blockedChanges, isPhotoChangeId, leftOutReason, type StudioPublishResult, type StudioPublishScope } from '@nexus/shared/studio-publication'
import { amazonImageSlots, buildImagePatches } from '@nexus/shared/amazon-media'
import { assertPushAllowed, isStillDraftListing } from '@nexus/shared/push-lock'
import type { ShopifySheetGallery } from '@nexus/shared/shopify-linked-products'
import prisma from '../../db.js'
import { GatewayRefusal } from '../gateway/gateway.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { isGatewayRateRefusal, sendWithRateRetry } from '../sp-api-rate-retry.js'
import { readAltTexts, altTextFor } from './media-library-edit.service.js'

/**
 * Images server (2026-12-24) — "Publish photos" for one line: one SKU on Amazon, one listing on eBay or Shopify. Photos only.
 * Each sender reads the channel first and sends only what differs, so a second try never sends twice. `beforeWrite` runs just
 * before the first change on the channel: what fails before it was not sent; what fails after it, without an answer, is UNKNOWN.
 */

export interface LineOutcome { status: 'SENT' | 'SAME' | 'FAILED' | 'UNKNOWN'; message: string | null; reference?: Record<string, unknown> }
/** `reference.takeOff`: the person ticked "Take them off" for the photos the channel has and the plan does not. */
export interface SendLine { id: string; productId: string; placeKey: string; marketplace: string; accountId: string; aliasKey: string; lineKey: string; sku: string; photos: Record<string, string>; reference: Record<string, unknown> }
export interface SendContext { actorId: string | null; beforeWrite(reference?: Record<string, unknown>): Promise<void>; checkpoint(reference: Record<string, unknown>): Promise<void> }

const failed = (message: string): LineOutcome => ({ status: 'FAILED', message })
const words = (error: unknown) => error instanceof Error ? error.message : String(error)
/** The gateway or Nexus refused before anything left: not sent. */
const notSent = (error: unknown) => error instanceof GatewayRefusal || error instanceof WorkspaceScopeError || isGatewayRateRefusal(error)

/** Paused, held or ended listings, and Nexus drafts that are not on the channel yet, are not sent photos. */
async function listingRefusal(id: string, channel: string): Promise<string | null> {
  // The whole row: the lock reads columns that a later migration brings (`presenceIntent`, `endedAt`) as soon as they exist.
  const listing = await prisma.channelListing.findFirst({ where: { id } })
  return listing ? listingStop(listing, channel) : 'This listing is not in Nexus any more. Reload the page.'
}
/** The same for a row that is read already: the plan for many products says it before the press. */
export function listingStop(listing: Parameters<typeof assertPushAllowed>[0] & Parameters<typeof isStillDraftListing>[0], channel: string): string | null {
  if (isStillDraftListing(listing)) return `This is still a draft: it is not on ${channel} yet. Its photos go with its first publish.`
  // Drafts are out already, so the strict lock is the publish lock here.
  return assertPushAllowed(listing)?.sentence ?? null
}

const listed = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
/** "Publish photos" takes nothing off that the plan does not know: it names it, and it stays (a person can tick it off). */
export const staysThere = (slots: readonly string[]) => slots.length ? `Amazon has ${listed(slots.map(slot => slot === 'SWCH' ? 'a colour swatch' : `a photo in slot ${Number(slot.slice(2)) || 'MAIN'}`))} here, your plan has none. ${slots.length === 1 ? 'It stays' : 'They stay'} on sale.` : null

// ── Amazon ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Amazon shows one photo set in every market: a market where a person paused the sync would change too. */
async function pausedElsewhere(line: SendLine): Promise<string | null> {
  const own = await prisma.channelListing.findFirst({ where: { id: line.lineKey }, select: { productId: true } })
  const held = own && await prisma.channelListing.findFirst({ where: { productId: own.productId, channel: 'AMAZON', channelConnectionId: line.accountId, aliasKey: '', syncPaused: true, externalListingId: { not: null } }, orderBy: { marketplace: 'asc' }, select: { marketplace: true } })
  return held ? `Listing sync is paused on Amazon ${held.marketplace}, and Amazon shows one photo set in every market. Resume sync there first.` : null
}

/** Reads Amazon, checks the change with Amazon's own test send, then sends it. One SKU. */
export async function sendAmazonLine(line: SendLine, ctx: SendContext): Promise<LineOutcome> {
  const [{ amazonMediaClient, amazonMediaWriteRefusal }, { amazonMediaDestination, readAmazonMedia }] = await Promise.all([import('./amazon-media-client.js'), import('./amazon-media-workspace.service.js')])
  const refusal = await listingRefusal(line.lineKey, 'Amazon') ?? await pausedElsewhere(line) ?? amazonMediaWriteRefusal()
  if (refusal) return failed(refusal)
  const older = await prisma.amazonMediaRun.count({ where: { productId: line.productId, accountId: line.accountId, status: { in: ['QUEUED', 'READY', 'SUBMITTING'] } } })
  if (older) return failed('Another Amazon photo send of this product is running. Wait until it is done, then try again.')
  let written = false
  try {
    const workspace = await readAmazonMedia(await amazonMediaDestination({ productId: line.productId, accountId: line.accountId, market: line.marketplace }))
    const item = workspace.items.find(i => i.id === line.lineKey)
    if (!item?.sku) return failed('This SKU has no clear Amazon seller SKU. Set it in the product sheet first.')
    const client = await amazonMediaClient(line.accountId, line.marketplace)
    const seen = await sendWithRateRetry(() => client.observe(item))
    const unsupported = Object.keys(line.photos).filter(slot => !seen.supported.includes(slot))
    if (unsupported.length) return failed(`Amazon does not take these photo slots for this product type: ${unsupported.join(', ')}.`)
    const left = line.reference.takeOff ? [] : amazonImageSlots.map(s => s.code as string).filter(slot => seen.slots[slot] && !line.photos[slot] && seen.supported.includes(slot)), stays = staysThere(left)
    const { patches } = buildImagePatches(line.photos, seen.slots, seen.supported.filter(slot => !left.includes(slot)), client.marketplaceId)
    if (!patches.length) return { status: 'SAME', message: ['Amazon has these photos already. Nothing was sent.', stays].filter(Boolean).join(' ') }
    const said = (answer: { issues?: Array<{ severity: string; message: string }> }, only?: string) => (answer.issues ?? []).filter(i => !only || i.severity === only).map(i => i.message).join(' ')
    const test = await sendWithRateRetry(() => client.patch(item.sku, seen.productType!, patches, true))
    if (test.status !== 'VALID' || said(test as never, 'ERROR')) return failed(said(test as never, 'ERROR') || 'Amazon did not accept these photos in its test.')
    await ctx.beforeWrite()
    written = true
    // A rate refusal of the gateway left nothing: the same request may go later. Any other error after this point is unknown.
    const answer = await sendWithRateRetry(() => client.patch(item.sku, seen.productType!, patches, false))
    const reference = typeof answer.submissionId === 'string' ? { submissionId: answer.submissionId } : undefined
    if (answer.status === 'ACCEPTED') return { status: 'SENT', message: [said(answer as never), stays].filter(Boolean).join(' ') || null, reference }
    if (answer.status === 'INVALID') return { ...failed(said(answer as never) || 'Amazon refused these photos.'), reference }
    return { status: 'UNKNOWN', message: 'Amazon gave no clear answer. Read again to see what is on sale.', reference }
  } catch (error) {
    if (!written || notSent(error)) return failed(words(error))
    return { status: 'UNKNOWN', message: `The answer of Amazon got lost (${words(error)}). Read again to see what is on sale.` }
  }
}

// ── eBay ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const ebayOutcome = (result: StudioPublishResult, reviewId: string): LineOutcome => {
  const reference = { reviewId }
  if (result.status === 'VERIFIED' || result.status === 'ACCEPTED') return { status: 'SENT', message: null, reference }
  // Sent, and eBay's last word is not there yet: asked again at the next look (`confirmSentPhotos`).
  if (['UNVERIFIED', 'PUBLISHING', 'SUBMITTED'].includes(result.status)) return { status: 'SENT', message: 'Sent. eBay still checks it.', reference: { ...reference, pending: true } }
  return { status: 'FAILED', message: result.results.filter(r => r.status === 'FAILED').map(r => r.message).filter(Boolean).join(' ') || result.message || 'eBay refused the photos.', reference: { ...reference, pending: false } }
}

/** The studio's own publication with only its photo changes ticked: its review, its locks, its journal. */
export async function sendEbayLine(line: SendLine, ctx: SendContext): Promise<LineOutcome> {
  const { previewStudioPublication, previewStudioPublicationSelection, submitStudioPublication, studioPublicationResult } = await import('../pim/studio-publication.service.js')
  // A restart after the send: ask for the answer of that send, never send again.
  if (typeof line.reference.reviewId === 'string') return ebayOutcome(await studioPublicationResult(line.productId, line.reference.reviewId, ctx.actorId), line.reference.reviewId)
  const listing = await prisma.channelListing.findFirst({ where: { productId: line.productId, channel: 'EBAY', marketplace: line.marketplace, channelConnectionId: line.accountId, aliasKey: line.aliasKey }, select: { id: true } })
  if (!listing) return failed('This listing is not in Nexus any more. Reload the page.')
  const refusal = await listingRefusal(listing.id, 'eBay')
  if (refusal) return failed(refusal)
  let reviewId: string | null = null
  try {
    const scope: StudioPublishScope = { channel: 'EBAY', marketplace: line.marketplace, accountId: line.accountId, ...(line.aliasKey ? { listingId: line.aliasKey } : {}) }
    const review = await previewStudioPublication(line.productId, scope, ctx.actorId)
    const errors = review.issues.filter(i => i.severity === 'error')
    if (!review.id) return failed((errors.find(i => !i.field) ?? errors[0])?.message ?? 'eBay could not check this listing.')
    const photos = (review.changes ?? []).filter(c => isPhotoChangeId(c.id))
    if (!photos.length) return failed('eBay gave no photos of this listing to compare. Read again, then try again.')
    const differ = photos.filter(c => c.status !== 'SAME')
    if (!differ.length) return { status: 'SAME', message: 'eBay has these photos already. Nothing was sent.' }
    const left = blockedChanges(review), send = differ.filter(c => c.selectable && !left.has(c.id))
    const why = (changes: typeof differ) => [...new Set(changes.map(c => left.has(c.id) ? leftOutReason(left.get(c.id)!) : c.reason).filter(Boolean))].join(' ')
    if (!send.length) return failed(why(differ) || 'eBay does not take this photo change.')
    // A part that eBay does not take is named: "Sent" alone would say that everything went.
    const held = differ.filter(c => !send.includes(c)), missed = held.length ? `Not sent: ${held.map(c => c.label).join(', ')}. ${why(held)}`.trim() : null
    const { token } = await previewStudioPublicationSelection(line.productId, review.id, { selectedIds: send.map(c => c.id) }, ctx.actorId)
    reviewId = review.id
    await ctx.beforeWrite({ reviewId })
    const outcome = ebayOutcome(await submitStudioPublication(line.productId, reviewId, { selectionToken: token }, ctx.actorId), reviewId)
    return missed ? { ...outcome, message: [outcome.message, missed].filter(Boolean).join(' ') } : outcome
  } catch (error) {
    if (!reviewId || notSent(error)) return failed(words(error))
    return { status: 'UNKNOWN', message: `The answer of eBay got lost (${words(error)}). Read again to see what is on sale.`, reference: { reviewId } }
  }
}

// ── Shopify ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ShopifyTarget { /** `gallery`, `value:<key>` (a colour's own product) or `sku:<product id>`. */ row: string; label: string; listingId: string; nexusProductId: string; productGid: string; variantGid?: string; assetIds: string[]
  /** Photos of the shop that are none of the family's own (Shopify media ids): they stay, after the plan's photos. */
  keep?: string[] }

/** The reviewed gallery sync of the product sheet, for this place's galleries: photos, their order and their alt texts. */
export async function sendShopifyLine(line: SendLine, targets: ShopifyTarget[], ctx: SendContext): Promise<LineOutcome> {
  const [{ shopifyAdmin }, { reviewSheetGalleries, advanceSheetGallery, verifySheetGallery }, { readShopifyMappingSchema }, { shopifyStoreFiles }, { getShopifyPublishMode }] = await Promise.all([import('../shopify/admin-client.js'),
    import('../shopify/channel-sheet-media.js'), import('../pim/channel-specs/shopify.js'), import('../shopify/store-files.js'), import('../shopify-publish-gate.service.js')])
  if (getShopifyPublishMode() !== 'live') return failed('Sending to Shopify is turned off on this server. Nothing was sent.')
  for (const id of new Set(targets.map(t => t.listingId))) { const refusal = await listingRefusal(id, 'Shopify'); if (refusal) return failed(refusal) }
  let written = !!line.reference.shopify
  try {
    const { graphql } = await shopifyAdmin(line.accountId), schema = await readShopifyMappingSchema(line.accountId)
    const locale = schema.locales.find(l => l.primary)?.locale
    if (!locale) return failed('The main language of the Shopify store could not be read. Refresh the store in Channels.')
    const language = (tag: string) => tag.toLowerCase().split('-')[0], translate = !schema.native || schema.native.scopes.includes('write_translations')
    const ids = [...new Set(targets.flatMap(t => t.assetIds))]
    const files = new Map((await prisma.productImage.findMany({ where: { id: { in: ids } }, select: { id: true, url: true, alt: true, fileName: true, altByLanguage: true, mediaType: true } })).map(f => [f.id, f]))
    if (ids.some(id => !files.has(id))) return failed('A photo of this place was deleted from the library. Look at the place again.')
    if ([...files.values()].some(f => !f.url.startsWith('https://'))) return failed('Shopify takes a photo only from a public https address.')
    const stored = await shopifyStoreFiles(prisma, line.accountId, ids)
    // What each gallery already did (its files, its new order): a restart goes on from there.
    const done = { ...(line.reference.shopify as Record<string, { progress?: { mediaIds?: Record<string, string> }; gallery?: ShopifySheetGallery; ok?: boolean; mediaIds?: Record<string, string> }> | undefined) }
    // The product's gallery first; then the variants, whose photo must be in it.
    for (const target of [...targets].sort((a, b) => Number(!!a.variantGid) - Number(!!b.variantGid))) {
      if (done[target.row]?.ok) continue
      // A variant shows a file the gallery holds: named by its file, it is never uploaded a second time into the gallery.
      const inGallery = target.variantGid ? Object.assign({}, ...Object.values(done).map(d => d.mediaIds ?? {})) as Record<string, string> : {}
      const assets = target.assetIds.map(id => {
        const file = files.get(id)!, texts = readAltTexts(file.altByLanguage), type = file.mediaType === 'VIDEO' ? 'VIDEO' as const : file.mediaType === 'MODEL3D' || file.mediaType === 'MODEL_3D' ? 'MODEL_3D' as const : 'IMAGE' as const
        const translations = type === 'IMAGE' && translate && !inGallery[id] ? Object.fromEntries(schema.locales.filter(l => !l.primary && texts[language(l.locale)]).map(l => [l.locale, texts[language(l.locale)]])) : {}
        return { id, url: file.url, type, alt: altTextFor(file, language(locale)), translations }
      })
      let gallery = done[target.row]?.gallery
      if (!gallery) {
        const wanted: ShopifySheetGallery = { listingId: target.listingId, nexusProductId: target.nexusProductId, productId: target.productGid, ...(target.variantGid ? { variantId: target.variantGid } : {}), ownerLabel: target.label, locale, assets, signature: '', value: [], ...(target.keep?.length ? { keep: target.keep } : {}),
          storeFiles: Object.fromEntries(target.assetIds.flatMap(id => inGallery[id] ?? stored[id] ? [[id, inGallery[id] ?? stored[id]]] : [])) }
        gallery = (await reviewSheetGalleries(graphql, [wanted], schema))[0]
      }
      if (!written) { await ctx.beforeWrite(); written = true }
      let progress = done[target.row]?.progress
      const keep = async (state: { mediaIds?: Record<string, string> }) => { progress = state; done[target.row] = { progress: state, gallery }; await ctx.checkpoint({ shopify: done }) }
      let finished = false
      for (let i = 0; i < 60 && !finished; i++) {
        finished = await advanceSheetGallery(graphql, gallery, progress, keep)
        if (!finished) await new Promise(resolve => setTimeout(resolve, 1000))
      }
      if (!finished) return { status: 'UNKNOWN', message: `Shopify still sorts the photos of ${target.label}. Read again in a minute.`, reference: { shopify: done } }
      // A variant's photo is added to the gallery by itself: the gallery's own check runs on its own row.
      await verifySheetGallery(graphql, gallery, progress as never)
      done[target.row] = { ok: true, mediaIds: progress?.mediaIds ?? {} }
      await ctx.checkpoint({ shopify: done })
    }
    const kept = targets.reduce((n, t) => n + (t.keep?.length ?? 0), 0)
    return { status: 'SENT', message: kept ? `The shop has ${kept} photo${kept === 1 ? '' : 's'} that Nexus does not know. ${kept === 1 ? 'It stays' : 'They stay'} after your photos.` : null }
  } catch (error) {
    // Shopify's edits are named and checked one by one: a second try goes on from what was done.
    return failed(`${words(error)}${written ? ' A part may be sent already. Try again: it goes on from there.' : ''}`)
  }
}
