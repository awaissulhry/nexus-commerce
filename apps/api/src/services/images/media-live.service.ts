import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { MediaPlanStack } from '@nexus/shared/media-plan'
import { resolveAxis } from '@nexus/shared/media-plan'
import prisma from '../../db.js'
import { captureWorkspace, workspaceContext } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { ebayXmlList, ebayXmlObject, ebayXmlText, parseEbayItemDocument } from '../channel-drift/ebay-content-compare.js'
import { publishListingEvent } from '../listing-events.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { sendWithRateRetry } from '../sp-api-rate-retry.js'
import { printOf, type LivePhoto } from './live-photo-match.js'
import { familyRoot, loadMediaContext, planValueKey, type Destination, type MediaContext } from './media-plan.service.js'
import { readPhotoBytes } from './photo-derive.service.js'

/**
 * Images server (2026-12-24) — the photos a channel shows now, read from the channel through its gateway (its rate limits,
 * the account's state and the call list live there), kept with the time of the read. Read when somebody asks, never on a
 * clock. A read that fails keeps the last good one and says why; what was never read is "Not known", never "Same".
 */

export interface LiveRow { row: string; label: string; productId: string | null; sku: string | null; slots: LivePhoto[]; /** The channel's own words when this row could not be read. */ error?: string }
export interface LiveRead { state: 'READING' | 'OK' | 'FAILED'; askedAt: string; readAt: string | null; error: string | null; rows: LiveRow[]; digest: string | null }

/** The same place is not read again within this time: the answer of a moment ago is the answer. */
const AGAIN_MS = 60_000
const READING_DEAD_MS = 5 * 60_000
/** The photos' prints are kept once for the family, beside its reads. */
const PRINTS = 'PRINTS'
const PHOTO_MAX = 20 * 1024 * 1024
const pool = async <T, R>(items: readonly T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> => {
  const out = new Array<R>(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await work(items[i]) } }))
  return out
}
const words = (error: unknown) => error instanceof Error ? error.message : String(error)
export const digestOf = (rows: readonly LiveRow[]) => createHash('sha256').update(JSON.stringify(rows.map(r => [r.row, r.error ?? null, r.slots.map(s => [s.slot, s.url])]))).digest('hex')

async function listingsOf(d: Destination, family: string[], market?: string) {
  return prisma.channelListing.findMany({ where: { productId: { in: family }, channel: d.channel, channelConnectionId: d.accountId, aliasKey: d.alias?.id ?? '', ...(d.channel === 'EBAY' ? { marketplace: d.marketplace } : {}), ...(market ? { marketplace: market } : {}) },
    select: { id: true, productId: true, externalListingId: true, platformAttributes: true } })
}

async function readAmazon(ctx: MediaContext, d: Destination, market: string): Promise<LiveRow[]> {
  const [{ amazonMediaDestination, readAmazonMedia }, { amazonMediaClient }] = await Promise.all([import('./amazon-media-workspace.service.js'), import('./amazon-media-client.js')])
  const workspace = await readAmazonMedia(await amazonMediaDestination({ productId: ctx.root.id, accountId: d.accountId, market }))
  const items = workspace.items.filter(i => i.asin)
  if (!items.length) throw new WorkspaceScopeError(`No SKU of this product has an ASIN on Amazon ${market} yet, so there is nothing on sale to read.`, 422)
  const client = await amazonMediaClient(d.accountId, market)
  // Three SKUs at a time inside the account's rate bucket; one SKU that Amazon cannot answer does not stop the others.
  return pool(items, 3, async (item): Promise<LiveRow> => {
    const row = { row: item.productId === ctx.root.id ? 'common' : `sku:${item.productId}`, label: item.sku || item.label, productId: item.productId, sku: item.sku || null }
    try {
      const seen = await sendWithRateRetry(() => client.observe(item), { retries: 4 })
      if (seen.catalogError) return { ...row, slots: [], error: seen.catalogError }
      // The swatch is not among the photos Amazon shows; it stands in what the seller gave, so a page can name it.
      return { ...row, slots: [...seen.catalog.filter(p => p.slot !== 'SWCH').map(p => ({ slot: p.slot, url: p.url, width: p.width || null, height: p.height || null })), ...(seen.slots?.SWCH ? [{ slot: 'SWCH', url: seen.slots.SWCH, width: null, height: null }] : [])] }
    } catch (error) { return { ...row, slots: [], error: words(error) } }
  })
}

async function readEbay(ctx: MediaContext, d: Destination, family: string[]): Promise<LiveRow[]> {
  const itemId = (await listingsOf(d, family)).map(l => l.externalListingId).find(Boolean)
  if (!itemId) throw new WorkspaceScopeError('This listing is not on eBay yet, so there is nothing on sale to read.', 422)
  const { requestLiveItem } = await import('../pim/studio-publication-ebay.js')
  const got = await sendWithRateRetry(() => requestLiveItem(itemId, d.accountId, d.marketplace))
  if (!got.raw || !['Success', 'Warning'].includes(got.ack)) throw new Error('eBay did not answer the read of this listing.')
  const item = parseEbayItemDocument(got.raw)
  const texts = (value: unknown) => ebayXmlList(value).map(ebayXmlText).filter((t): t is string => !!t)
  // eBay shows its own copy; when it still names the seller's address of each photo, that address is the proof.
  const photos = (holder: Record<string, unknown>): LivePhoto[] => { const own = texts(holder.PictureURL), source = texts(holder.ExternalPictureURL); return own.map((url, i) => ({ slot: String(i + 1), url, width: null, height: null, ...(source.length === own.length ? { source: source[i] } : {}) })) }
  const rows: LiveRow[] = [{ row: 'common', label: 'Common', productId: null, sku: null, slots: photos(ebayXmlObject(item.PictureDetails)) }]
  const stack: MediaPlanStack = { shared: ctx.byKey.get('SHARED')?.plan ?? null, channel: ctx.byKey.get('CHANNEL:EBAY')?.plan ?? null, listing: ctx.byKey.get(d.key)?.plan ?? null }
  const { axis } = resolveAxis(stack, ctx.family.defaultAxis)
  const { loadFamily } = await import('./media-plan.service.js')
  const { attributes, valueTexts } = await loadFamily(ctx.root.id)
  for (const set of ebayXmlList(ebayXmlObject(ebayXmlObject(item.Variations).Pictures).VariationSpecificPictureSet).map(ebayXmlObject)) {
    const text = ebayXmlText(set.VariationSpecificValue) ?? ''
    // The value as eBay names it: a dictionary word, or exactly the text the products store.
    const known = axis ? planValueKey(axis, text, attributes.find(a => a.code === axis)) : null
    const key = known?.mapped ? known.key : Object.entries(valueTexts).find(([k, t]) => (!axis || k.startsWith(`${axis}:`)) && t.trim().toLowerCase() === text.trim().toLowerCase())?.[0] ?? known?.key ?? text
    rows.push({ row: `value:${key}`, label: text, productId: null, sku: null, slots: photos(set) })
  }
  return rows
}

async function readShopify(ctx: MediaContext, d: Destination, family: string[]): Promise<LiveRow[]> {
  const [{ shopifyAdmin }, { listingShopifyProductId }] = await Promise.all([import('../shopify/admin-client.js'), import('../shopify/product-owner-row.js')])
  const listings = await listingsOf(d, family)
  const root = listings.find(l => l.productId === ctx.root.id)
  const targets = d.shopifyProducts?.length ? d.shopifyProducts.map(p => ({ gid: p.productId, row: `value:${p.valueKey}`, label: p.label, variants: false }))
    : [{ gid: listingShopifyProductId(root) ?? listings.map(l => listingShopifyProductId(l)).find(Boolean) ?? null, row: 'gallery', label: 'Gallery', variants: true }]
  if (targets.some(t => !t.gid)) throw new WorkspaceScopeError('This product is not on Shopify yet, so there is nothing on sale to read.', 422)
  const { graphql } = await shopifyAdmin(d.accountId)
  const rows: LiveRow[] = []
  for (const target of targets) {
    const slots: LivePhoto[] = []; let after: string | null = null
    do {
      const { product }: any = await graphql(`query NexusLivePhotos($id:ID!,$after:String) { product(id:$id) { media(first:100,after:$after) { nodes { id mediaContentType preview { image { url width height } } ... on MediaImage { image { url width height } } } pageInfo { hasNextPage endCursor } } } }`, { id: target.gid, after })
      if (!product) throw new WorkspaceScopeError('This product is not in the Shopify store any more.', 404)
      for (const m of product.media.nodes) { const image = m.image ?? m.preview?.image; slots.push({ slot: String(slots.length + 1), url: image?.url ?? '', width: image?.width ?? null, height: image?.height ?? null, id: m.id }) }
      after = product.media.pageInfo.hasNextPage ? product.media.pageInfo.endCursor : null
    } while (after)
    rows.push({ row: target.row, label: target.label, productId: null, sku: null, slots })
    if (!target.variants) continue
    let next: string | null = null
    do {
      const { product }: any = await graphql(`query NexusLiveVariantPhotos($id:ID!,$after:String) { product(id:$id) { variants(first:100,after:$after) { nodes { id sku image { url width height } } pageInfo { hasNextPage endCursor } } } }`, { id: target.gid, after: next })
      for (const v of product?.variants.nodes ?? []) {
        const id = String(v.id).split('/').pop(), listing = listings.find(l => String((l.platformAttributes as { variantId?: unknown } | null)?.variantId ?? '').split('/').pop() === id)
        const variant = ctx.family.variants.find(x => x.productId === listing?.productId) ?? ctx.family.variants.find(x => x.sku === v.sku)
        if (variant && v.image?.url) rows.push({ row: `sku:${variant.productId}`, label: variant.sku, productId: variant.productId, sku: variant.sku, slots: [{ slot: 'Variant', url: v.image.url, width: v.image.width ?? null, height: v.image.height ?? null }] })
      }
      next = product?.variants.pageInfo.hasNextPage ? product.variants.pageInfo.endCursor : null
    } while (next)
  }
  return rows
}

async function readEtsy(d: Destination, family: string[]): Promise<LiveRow[]> {
  const id = (await listingsOf(d, family)).map(l => l.externalListingId).find(x => x && /^\d+$/.test(x))
  if (!id) throw new WorkspaceScopeError('This listing is not on Etsy yet, so there is nothing on sale to read.', 422)
  const { etsyReader } = await import('../etsy/read-client.js')
  const { get } = await etsyReader(d.accountId)
  const { results } = await sendWithRateRetry(() => get<{ results: Array<{ rank: number; url_fullxfull: string; full_width: number | null; full_height: number | null }> }>(`/listings/${id}/images`))
  return [{ row: 'gallery', label: 'Gallery', productId: null, sku: null, slots: [...results].sort((a, b) => a.rank - b.rank).map((p, i) => ({ slot: String(i + 1), url: p.url_fullxfull, width: p.full_width ?? null, height: p.full_height ?? null })) }]
}

/** Reads one place from its channel now. Throws the channel's own words. */
export async function readLivePlace(ctx: MediaContext, d: Destination, market: string): Promise<LiveRow[]> {
  const family = [ctx.root.id, ...ctx.root.children.map(c => c.id)]
  if (d.channel === 'AMAZON') return readAmazon(ctx, d, market)
  if (d.channel === 'EBAY') return readEbay(ctx, d, family)
  if (d.channel === 'SHOPIFY') return readShopify(ctx, d, family)
  return readEtsy(d, family)
}

/** The shop's own ids of the media that Nexus put there or that are files of the family: they are known, also a video, whose picture cannot be compared. */
export async function knownShopifyMedia(ctx: Pick<MediaContext, 'root' | 'library'>, d: Pick<Destination, 'accountId' | 'key'>): Promise<Set<string>> {
  const { shopifyStoreFiles } = await import('../shopify/store-files.js')
  const [lines, root, files] = await Promise.all([
    prisma.mediaPublishLine.findMany({ where: { productId: ctx.root.id, placeKey: d.key, channel: 'SHOPIFY' }, orderBy: { createdAt: 'desc' }, take: 50, select: { reference: true } }),
    prisma.channelListing.findMany({ where: { productId: ctx.root.id, channel: 'SHOPIFY', channelConnectionId: d.accountId }, select: { platformAttributes: true } }),
    shopifyStoreFiles(prisma, d.accountId, ctx.library.map(p => p.id)),
  ])
  const ids = (value: unknown) => Object.values((value ?? {}) as Record<string, unknown>).filter((id): id is string => typeof id === 'string')
  return new Set([...ids(files), ...root.flatMap(l => ids(((l.platformAttributes as { _nexusContentPublish?: { mediaIds?: unknown } } | null)?._nexusContentPublish)?.mediaIds)),
    ...lines.flatMap(l => Object.values(((l.reference as { shopify?: Record<string, { mediaIds?: unknown; progress?: { mediaIds?: unknown } }> } | null)?.shopify) ?? {}).flatMap(row => [...ids(row.mediaIds), ...ids(row.progress?.mediaIds)]))])
}

// ── Prints ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The family's prints (address → print), as kept. */
export async function familyPrints(rootId: string): Promise<Record<string, string>> {
  const row = await prisma.mediaLiveRead.findFirst({ where: { productId: rootId, placeKey: PRINTS, market: '' }, select: { rows: true } })
  return (row?.rows ?? {}) as Record<string, string>
}

/** Looks at the pictures that have no print yet: the live ones and the family's own. One that cannot be read stays without. */
async function addPrints(ctx: MediaContext, rows: readonly LiveRow[]) {
  const have = await familyPrints(ctx.root.id)
  const mine = ctx.library.filter(p => (p.mediaType ?? 'IMAGE') === 'IMAGE').map(p => p.url)
  const missing = [...new Set([...rows.flatMap(r => r.slots.map(s => s.url)), ...mine])].filter(url => /^https:/i.test(url) && !have[url]).slice(0, 400)
  const made: Record<string, string> = {}
  await pool(missing, 4, async url => { try { made[url] = await printOf(await readPhotoBytes(url, PHOTO_MAX)) } catch { /* Not known, and tried again at the next read. */ } })
  if (!Object.keys(made).length) return
  const next = { ...await familyPrints(ctx.root.id), ...made }, data = { rows: next as Prisma.InputJsonValue, state: 'OK', askedAt: new Date(), readAt: new Date() }
  if (!(await prisma.mediaLiveRead.updateMany({ where: { productId: ctx.root.id, placeKey: PRINTS, market: '' }, data })).count)
    await prisma.mediaLiveRead.create({ data: { productId: ctx.root.id, placeKey: PRINTS, market: '', ...data } }).catch(() => undefined)
}

// ── Kept reads ──────────────────────────────────────────────────────────────────────────────────────────────────

type Kept = Awaited<ReturnType<typeof prisma.mediaLiveRead.findFirst>>
export function liveReadOf(row: Kept): LiveRead | null {
  if (!row) return null
  const dead = row.state === 'READING' && row.askedAt.getTime() < Date.now() - READING_DEAD_MS
  return { state: dead ? 'FAILED' : row.state as LiveRead['state'], askedAt: row.askedAt.toISOString(), readAt: row.readAt?.toISOString() ?? null,
    error: dead ? 'The read stopped before the channel answered. Read again.' : row.error, rows: (row.rows ?? []) as unknown as LiveRow[], digest: row.digest }
}
export const keptLiveReads = async (rootId: string) => (await prisma.mediaLiveRead.findMany({ where: { productId: rootId, placeKey: { not: PRINTS } } })).map(row => ({ key: row.placeKey, market: row.market, ...liveReadOf(row)! }))

/** The place a request names, checked against the family; on Amazon the market whose buyers' photos are read. */
export function livePlace(ctx: MediaContext, key: string, market?: string | null): { d: Destination; market: string } {
  const d = ctx.destinations.find(x => x.key === key)
  if (!d) throw new WorkspaceScopeError('This place is not one of the product\'s places any more. Reload the page.', 404)
  if (!d.targetable) throw new WorkspaceScopeError(d.refusal ?? 'This place cannot be read.', 409)
  if (d.channel !== 'AMAZON') return { d, market: '' }
  const code = (market ?? d.markets[0] ?? '').toUpperCase()
  if (!d.markets.includes(code)) throw new WorkspaceScopeError(`This Amazon account has no listing of this product on ${code || 'this market'}.`, 404)
  return { d, market: code }
}

/** Reads the place and keeps the answer. A failed read keeps the photos and the time of the last good one. */
export async function refreshLivePlace(rootId: string, key: string, market: string): Promise<LiveRead> {
  const where = { productId: rootId, placeKey: key, market }
  const save = async (data: Prisma.MediaLiveReadUncheckedUpdateManyInput) => { await prisma.mediaLiveRead.updateMany({ where, data }) }
  try {
    const ctx = await loadMediaContext(rootId, { pictures: false })
    const rows = await readLivePlace(ctx, livePlace(ctx, key, market).d, market)
    const broken = rows.filter(r => r.error)
    if (broken.length && broken.length === rows.length) throw new Error(broken[0].error)
    await addPrints(ctx, rows).catch(error => logger.warn('live photos: prints were not made', { productId: rootId, error: words(error) }))
    await save({ state: 'OK', readAt: new Date(), error: broken.length ? `${broken.length} of ${rows.length} SKUs could not be read: ${broken[0].sku ?? broken[0].label}: ${broken[0].error}` : null, rows: rows as unknown as Prisma.InputJsonValue, digest: digestOf(rows) })
  } catch (error) { await save({ state: 'FAILED', error: words(error) }) }
  publishListingEvent({ type: 'product.media.changed', productId: rootId, layer: `LIVE:${key}:${market}`, ts: Date.now() })
  return liveReadOf(await prisma.mediaLiveRead.findFirst({ where }))!
}

/**
 * "Read again": marks the place as being read and answers at once; the read goes on behind the answer. Pressed again while it
 * runs, or within a minute after a good read, it starts nothing new.
 */
export async function askLiveRead(productId: string, input: { key: string; market?: string | null }): Promise<LiveRead & { started: boolean }> {
  const rootId = await familyRoot(productId)
  const { market } = livePlace(await loadMediaContext(rootId, { pictures: false }), input.key, input.market)
  const where = { productId: rootId, placeKey: input.key, market }
  const now = new Date(), kept = await prisma.mediaLiveRead.findFirst({ where }), read = liveReadOf(kept)
  if (read?.state === 'READING' || (read?.state === 'OK' && kept!.readAt && kept!.readAt.getTime() > now.getTime() - AGAIN_MS)) return { ...read, started: false }
  // One of two presses at the same moment takes the row; the other one sees it is being read.
  const taken = kept ? (await prisma.mediaLiveRead.updateMany({ where: { ...where, updatedAt: kept.updatedAt }, data: { state: 'READING', askedAt: now } })).count > 0
    : await prisma.mediaLiveRead.create({ data: { ...where, state: 'READING', askedAt: now } }).then(() => true, error => { if ((error as { code?: string }).code === 'P2002') return false; throw error })
  if (taken) {
    const run = () => refreshLivePlace(rootId, input.key, market).catch(error => logger.error('live photos could not be kept', { productId: rootId, error: words(error) }))
    void (workspaceContext() ? captureWorkspace()(run) : run())
  }
  return { ...liveReadOf(await prisma.mediaLiveRead.findFirst({ where }))!, started: taken }
}
