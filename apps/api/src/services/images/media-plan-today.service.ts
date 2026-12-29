import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { mediaPlanSchema, type MediaPlan } from '@nexus/shared/media-plan'
import type { AmazonMediaLayout, ChannelMediaLayout, EbayMediaLayout, EtsyMediaLayout, ShopifyMediaLayout } from '@nexus/shared/media-plan-channels'
import { AMAZON_SLOTS } from '@nexus/shared/media-plan-channels'
import { followsMainListingPhotos, mediaObject, readMediaCollection } from '@nexus/shared/product-media'
import { resolveShopifyContent } from '@nexus/shared/shopify-content'
import { axisSynonymKey } from '../ebay-theme-axes.js'
import { EBAY_PHOTOS_PER_VALUE, rowHasOwnPhotos } from '../pim/ebay-variation-photos.js'
import { canonicalVariantAxis } from '../pim/variant-attribute-keys.js'
import { withCachedSchemas } from '../pim/cached-schema-context.js'
import { ebayListingPhotos } from './listing-photos.pure.js'
import { planValueKey, type Destination, type loadFamily } from './media-plan.service.js'

/**
 * The move to the photo plan changes nothing that a buyer sees: what each place (channel, market, account, listing) and
 * each size gets after the move is what it gets today. This file holds both sides of that rule:
 * - `photosToday`: what every place gets from Nexus while the family is not on the plan, read the way each publisher reads
 *   it (eBay and Amazon: `studio-publication-*.ts`; Shopify: the content document itself, `readContent`; Etsy: the own list);
 * - `sameAsToday`: a layout of the plan next to it. The seed gives a place a layer of its own when Shared would change
 *   it (`plansLikeToday`), and names what no layer can keep: then the family does not move by itself.
 * It writes nothing. Pictures are compared, not rows: one picture stored on several sizes is one picture.
 */

/** What buyers of one place see. `null` or a missing key: Nexus sends nothing there today, so nothing can change. */
export interface Shown {
  /** The listing's own photos: eBay's gallery, Shopify's product gallery, Etsy's photos, Amazon's main product. */
  gallery: string[] | null
  /** Per size (product id): the photos its buyers see. */
  rows: Record<string, string[] | null>
  /** Per size: Amazon's swatch, or Shopify's one photo of the variant. */
  marks: Record<string, string | null>
}
export interface PlaceToday {
  /** Amazon: one entry per market (one set of photos serves them all). Else null. */
  market: string | null
  today: Shown
  after(layout: ChannelMediaLayout): Shown
  /** Today's photos cannot be read or kept, in words. */
  note?: string
  /** Shopify: the photos of each colour's own product. */
  products?: { today: Record<string, string[]>; after(layout: ChannelMediaLayout): Record<string, string[] | null>; valueKey: Record<string, string> }
  /** The listing's own list without the photos that only a size holds (they stand in the gallery behind it). */
  base?: string[]
  /** The whole own list of a size when `today.rows` can show only a part of it (Etsy: one photo per value). */
  lists?: Record<string, string[]>
  /** Amazon: the product-safety photos of the older photo tool, and how a photo of the plan is named as a picture. */
  safety?: string[]
  picture?(assetId: string): string
  /** The plan's own errors stop a publish here: always (eBay, Shopify), or only for sizes that are not on the channel yet (Amazon). */
  stoppedByErrors: boolean
}

type Family = Awaited<ReturnType<typeof loadFamily>>
interface File { id: string; productId: string; url: string; mediaType: string | null }
export interface TodayInput {
  rootId: string; fam: Family; destinations: Destination[]; files: File[]; contentOf: ReadonlyMap<string, unknown>; imageAxis: string | null; mainLanguage: string
  ebayRows: Array<{ id: string; productId: string; marketplace: string; channelConnectionId: string | null; aliasKey: string; externalListingId?: string | null; platformAttributes: unknown }>
  excluded: ReadonlySet<string>
  /** The picture at an address, and of a library row or an import: the library card's id, else the address itself. */
  pictureAt(url: string): string
  pictureOf(assetId: string): string
}
const unique = (list: string[]) => [...new Set(list)]
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])
const digits = (value: unknown) => typeof value === 'string' ? /(\d+)$/.exec(value)?.[1] ?? null : null

export async function photosToday(input: TodayInput): Promise<Map<string, PlaceToday[]>> {
  const out = new Map<string, PlaceToday[]>()
  for (const d of input.destinations) if (d.targetable) out.set(d.key,
    d.channel === 'EBAY' ? [ebayToday(input, d)] : d.channel === 'AMAZON' ? await amazonToday(input, d) : d.channel === 'SHOPIFY' ? await shopifyToday(input, d) : await etsyToday(input, d))
  return out
}

const variantsOf = (input: TodayInput, d: Destination) => input.fam.family.variants.filter(v => d.productIds.includes(v.productId))
/** One row's photos as Publish resolves them (its listing's list, its product's, its files, the main product's). Photos only. */
function rowPhotos(input: TodayInput, productId: string, attributes: unknown, locale: string): string[] | null {
  const found = ebayListingPhotos({ listingAttributes: attributes, locale, product: { id: productId, localizedContent: input.contentOf.get(productId) },
    parent: productId === input.rootId ? null : { id: input.rootId, localizedContent: input.contentOf.get(input.rootId) }, files: input.files })
  return found ? unique(found.urls.map(input.pictureAt)) : null
}

// ── eBay ──────────────────────────────────────────────────────────────────────────────────────────────────

/** `prepareEbayPublication`, off the plan: the listing's eBay media draft, else the main row's list and each size's own. */
function ebayToday(input: TodayInput, d: Destination): PlaceToday {
  const { rootId, fam } = input, locale = d.languages[0] ?? 'und', variants = variantsOf(input, d)
  const rows = input.ebayRows.filter(l => l.marketplace === d.marketplace && l.channelConnectionId === d.accountId && l.aliasKey === (d.alias?.id ?? '') && !input.excluded.has(l.id))
  const main = rows.find(l => l.productId === rootId)
  const place = (gallery: string[], shown: Record<string, string[]>, note?: string): PlaceToday => ({ market: null, today: { gallery, rows: shown, marks: {} }, stoppedByErrors: true, ...(note ? { note } : {}),
    after: layout => {
      const l = layout as EbayMediaLayout, all = l.gallery.map(input.pictureOf)
      return { gallery: all, marks: {}, rows: Object.fromEntries(variants.map(v => {
        const set = l.axisName ? l.sets.find(s => s.productIds.includes(v.productId)) : undefined
        return [v.productId, set ? set.items.map(input.pictureOf) : all]
      })) }
    } })
  const draft = mediaObject(mediaObject(main?.platformAttributes)._mediaGalleryDraft)
  if (Array.isArray(draft.galleries)) {
    const sets = (draft.galleries as unknown[]).map(mediaObject), photos = (g: Record<string, unknown>) => (Array.isArray(g.images) ? g.images : []).map(i => String(mediaObject(i).url ?? '')).filter(Boolean).map(input.pictureAt)
    const gallery = unique(sets.filter(g => g.axis === null).flatMap(photos))
    const axis = typeof draft.axis === 'string' ? fam.axes.find(a => a.code === draft.axis || canonicalVariantAxis(a.label) === canonicalVariantAxis(draft.axis as string) || axisSynonymKey(a.label) === axisSynonymKey(draft.axis as string)) : undefined
    const byValue = new Map<string, string[]>()
    if (axis) for (const g of sets) if (g.axis === draft.axis && typeof g.value === 'string') {
      const key = planValueKey(axis.code, g.value, fam.attributes.find(a => a.code === axis.code)).key
      byValue.set(key, unique([...(byValue.get(key) ?? []), ...photos(g)]))
    }
    return place(gallery, Object.fromEntries(variants.map(v => { const own = axis ? byValue.get(v.values[axis.code]) : undefined; return [v.productId, own?.length ? own : gallery] })))
  }
  const own = rowPhotos(input, rootId, main?.platformAttributes, locale)
  // A list that cannot be read, or that holds only videos, is no list for eBay: Publish refuses it today, and the page shows
  // the Shared photos for it. An empty list that a person saved stays empty.
  let unread = own === null
  const onlyVideos = own?.length === 0 && (ownList(input, main?.platformAttributes, locale)?.length ?? 0) > 0
  const gallery = own && !onlyVideos ? own : rowPhotos(input, rootId, {}, locale) ?? []
  const shown = new Map(variants.map((v): [string, string[]] => {
    const row = rows.find(l => l.productId === v.productId)
    try {
      if (!rowHasOwnPhotos({ listingAttributes: row?.platformAttributes, productContent: input.contentOf.get(v.productId), ownFileCount: input.files.filter(f => f.productId === v.productId).length, locale })) return [v.productId, gallery]
    } catch { unread = true; return [v.productId, gallery] }
    const own = rowPhotos(input, v.productId, row?.platformAttributes, locale)
    if (own === null) unread = true
    return [v.productId, own?.length ? own : gallery]
  }))
  const note = unread ? 'A saved photo list of this listing cannot be read.' : undefined
  // eBay groups photos by one variation name (`ebayVariationPhotoSets`): the chosen one, else the first where every size of
  // a value shows the same photos; when none fits, no photos by variation are sent and every size shows the gallery.
  const oneGallery = Object.fromEntries(variants.map(v => [v.productId, gallery]))
  if (variants.every(v => same(shown.get(v.productId)!, gallery))) return place(gallery, oneGallery, note)
  const wanted = [mediaObject(main?.platformAttributes)._imageAxis, input.imageAxis].find((a): a is string => typeof a === 'string' && !!a.trim())?.trim()
  const chosen = wanted ? fam.axes.find(a => a.code === wanted || canonicalVariantAxis(a.label) === canonicalVariantAxis(wanted)) : undefined
  const fits = (chosen ? [chosen] : fam.axes).some(axis => {
    const held = new Map<string, string[]>()
    return variants.every(v => {
      const value = v.values[axis.code], photos = shown.get(v.productId)!
      if (!value) return false
      if (!held.has(value)) held.set(value, photos)
      return same(held.get(value)!, photos)
    })
  })
  return place(gallery, fits ? Object.fromEntries(variants.map(v => { const photos = shown.get(v.productId)!; return [v.productId, same(photos, gallery) ? gallery : photos.slice(0, EBAY_PHOTOS_PER_VALUE)] })) : oneGallery, note)
}

// ── Amazon ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `prepareAmazonPublication`, off the plan, per market: the gallery saved in the older Amazon photo tool, else (a size that
 * is not on Amazon yet, or whose listing holds its own list) the row's list. A live size with neither is sent no photo
 * today, so nothing is said about it.
 */
async function amazonToday(input: TodayInput, d: Destination): Promise<PlaceToday[]> {
  const { rootId, fam } = input, ids = [rootId, ...fam.family.variants.map(v => v.productId)]
  const listings = (await prisma.$queryRaw<Array<{ id: string; productId: string; marketplace: string; aliasKey: string; asin: string | null; media: unknown; tool: boolean }>>(Prisma.sql`
    SELECT id, "productId", marketplace, "aliasKey", "externalListingId" AS asin, "platformAttributes"->'_productMediaLocales' AS media, ("platformAttributes"->'_amazonMediaWorkspace') IS NOT NULL AS tool
    FROM "ChannelListing" WHERE channel = 'AMAZON' AND "channelConnectionId" = ${d.accountId} AND "productId" IN (${Prisma.join(ids)}) ORDER BY marketplace, id`)).filter(l => !input.excluded.has(l.id))
  const languages = await marketLanguage('AMAZON')
  const after = (layout: ChannelMediaLayout): Shown => {
    const l = layout as AmazonMediaLayout, list = (slots: Record<string, string | undefined>) => AMAZON_SLOTS.flatMap(slot => slots[slot] ? [input.pictureOf(slots[slot]!)] : [])
    return { gallery: l.parent ? list(l.parent.slots) : [], rows: Object.fromEntries(l.items.map(i => [i.productId, list(i.slots)])), marks: Object.fromEntries(l.items.map(i => [i.productId, i.slots.SWCH ? input.pictureOf(i.slots.SWCH) : null])) }
  }
  const out: PlaceToday[] = []
  // One set serves all markets: when two markets say something else, the one of the main language is asked first, never the alphabet.
  const main = (code: string) => Number(languages.get(code) === input.mainLanguage)
  for (const market of unique(listings.map(l => l.marketplace)).sort((a, b) => main(b) - main(a))) {
    const here = listings.filter(l => l.marketplace === market && !l.aliasKey), root = here.find(l => l.productId === rootId)
    const today: Shown = { gallery: null, rows: {}, marks: {} }
    let note: string | undefined
    const safety: string[] = []
    const put = (productId: string, photos: string[]) => { const first = photos.slice(0, AMAZON_SLOTS.length); if (productId === rootId) today.gallery = first; else today.rows[productId] = first }
    if (root?.tool) {
      const [{ amazonMediaDestination, readAmazonMedia }, { effectiveImageSlots }] = await Promise.all([import('./amazon-media-workspace.service.js'), import('@nexus/shared/amazon-media')])
      const workspace = await amazonMediaDestination({ productId: rootId, accountId: d.accountId, market, listingId: root.id }).then(at => readAmazonMedia(at)).catch(() => null)
      if (!workspace) note = `The photos saved for Amazon ${market} cannot be read.`
      else for (const item of workspace.items.filter(i => here.some(l => l.id === i.id))) {
        const slots = effectiveImageSlots(workspace.draft, item.id), at = (code: string) => { const a = slots[code as keyof typeof slots], url = a && workspace.assets.find(x => x.id === a.assetId)?.url; return url ? [input.pictureAt(url)] : [] }
        const photos = AMAZON_SLOTS.flatMap(at)
        safety.push(...Array.from({ length: 6 }, (_, i) => `PS0${i + 1}`).flatMap(at))
        if (!photos.length) continue
        put(item.productId, photos)
        if (item.productId !== rootId) today.marks[item.productId] = at('SWCH')[0] ?? null
      }
    } else for (const row of here) {
      if (row.asin && !row.media) continue
      const photos = rowPhotos(input, row.productId, row.media ? { _productMediaLocales: row.media } : {}, languages.get(market) ?? 'und')
      if (photos === null) note = `A photo list saved for Amazon ${market} cannot be read.`
      else put(row.productId, photos)
    }
    // An extra listing on its own product page (its own ASIN) keeps photos of its own today; the plan has one set per account.
    const others = listings.filter(l => l.marketplace === market && l.aliasKey), aliasRoot = (key: string) => others.find(l => l.aliasKey === key && l.productId === rootId)?.asin
    const apart = others.filter(l => (l.media || l.tool) && !followsMainListingPhotos({ channel: 'AMAZON', aliasKey: l.aliasKey, asin: l.asin, mainAsin: here.find(m => m.productId === l.productId)?.asin, aliasRootAsin: aliasRoot(l.aliasKey), mainRootAsin: root?.asin }))
    if (apart.length) note = `An extra listing on Amazon ${market} has photos of its own. The photo plan has one set of photos for the whole Amazon account, so that listing would get the photos of the main listing.`
    if (note || today.gallery || safety.length || Object.keys(today.rows).length) out.push({ market, today, after, stoppedByErrors: here.some(l => !l.asin), ...(safety.length ? { safety: unique(safety).slice(0, 6), picture: input.pictureOf } : {}), ...(note ? { note } : {}) })
  }
  return out
}

async function marketLanguage(channel: string) {
  const rows = await prisma.marketplace.findMany({ where: { channel }, select: { code: true, language: true, languages: true } })
  return new Map(rows.map(r => [r.code, (r.languages[0] ?? r.language ?? 'und').toLowerCase().split(/[-_]/)[0]]))
}

/** The rows of one own-list channel (Shopify, Etsy) at one place, the main product's first. */
const placeRows = (d: Destination, channel: string, ids: string[]) => prisma.channelListing.findMany({ where: { productId: { in: ids }, channel, channelConnectionId: d.accountId, aliasKey: d.alias?.id ?? '' }, orderBy: { id: 'asc' },
  select: { id: true, productId: true, marketplace: true, externalListingId: true, platformAttributes: true } })
/** A listing's own saved list in `locale` (or for every language), as pictures; `undefined` = it holds none. */
function ownList(input: TodayInput, attributes: unknown, locale: string): string[] | undefined {
  const saved = mediaObject(attributes)._productMediaLocales
  const collection = saved === undefined ? undefined : readMediaCollection(saved, locale) ?? readMediaCollection(saved, 'und')
  return collection?.items.map(i => input.pictureOf(i.assetId))
}

// ── Shopify ───────────────────────────────────────────────────────────────────────────────────────────────

/** The content document itself, with and without the plan: `publishContent` sends what `resolveShopifyContent` answers. */
async function shopifyToday(input: TodayInput, d: Destination): Promise<PlaceToday[]> {
  const { rootId, fam } = input, variants = variantsOf(input, d), unread = (note: string): PlaceToday[] => [{ market: null, today: { gallery: null, rows: {}, marks: {} }, after: () => ({ gallery: null, rows: {}, marks: {} }), stoppedByErrors: true, note }]
  const rows = await placeRows(d, 'SHOPIFY', [rootId, ...fam.family.variants.map(v => v.productId)])
  if (!rows.length) return []
  const [{ contentDestination, readContent }, { applyMediaPlanToShopifyContent }, { readShopifyMappingSchema }] = await Promise.all([import('../shopify/content-workspace.service.js'), import('../shopify/media-plan-content.js'), import('../pim/channel-specs/shopify.js')])
  // The store's languages as Nexus knows them: the shop is not asked here.
  const schema = await withCachedSchemas(() => readShopifyMappingSchema(d.accountId)).catch(() => null)
  const locale = schema?.locales.find(l => l.primary)?.locale ?? d.languages[0] ?? 'und'
  // Each colour is a product of its own in this store: the sheet sends the own list of the row that holds that product.
  const colours = new Map((d.shopifyProducts ?? []).map(p => [digits(p.productId), p]))
  try {
    if (colours.size) {
      const today: Record<string, string[]> = {}, valueKey: Record<string, string> = {}
      for (const row of rows) {
        const list = ownList(input, row.platformAttributes, locale), product = colours.get(digits(row.externalListingId) ?? digits(mediaObject(row.platformAttributes).shopifyProductId))
        if (list && product) { today[product.productId] = list; valueKey[product.productId] = product.valueKey }
      }
      for (const p of d.shopifyProducts!) valueKey[p.productId] = p.valueKey
      return [{ market: null, today: { gallery: null, rows: {}, marks: {} }, after: () => ({ gallery: null, rows: {}, marks: {} }), stoppedByErrors: true,
        products: { today, valueKey, after: layout => Object.fromEntries(((layout as ShopifyMediaLayout).products ?? []).map(p => [p.productId, p.managed ? p.media.map(input.pictureOf) : null])) } }]
    }
    const destination = await contentDestination(rootId, { accountId: d.accountId, market: rows[0].marketplace, ...(d.alias ? { listingId: d.alias.id } : {}) })
    const read = await readContent(prisma as unknown as Prisma.TransactionClient, destination, schema?.locales, schema ?? undefined, { withoutPlan: true })
    const shown = (draft: typeof read.draft): Shown => {
      const pictures = (ids: string[]) => unique(ids.map(input.pictureOf)), of = read.variants.map(v => [v.id, resolveShopifyContent(draft, v)] as const)
      const family = resolveShopifyContent(draft, null)
      // The product's own gallery and each size's: Shopify gets the first, then what only a size holds.
      return { gallery: pictures(family.assetIds), rows: Object.fromEntries(of.filter(([id]) => id !== rootId).map(([id, r]) => [id, pictures(r.assetIds)])),
        marks: Object.fromEntries(of.filter(([id]) => id !== rootId).map(([id, r]) => [id, r.featuredId ? input.pictureOf(r.featuredId) : null])) }
    }
    const files = input.files.map(f => ({ ...f, alt: null }))
    return [{ market: null, today: shown(read.draft), stoppedByErrors: true, after: layout => {
      // The plan's own errors are named apart (`stoppedByErrors`); an address that is still to be added is a file too.
      const l = { ...(layout as ShopifyMediaLayout), checks: [] }, known = new Set(files.map(f => f.id))
      const added = [...l.media, ...Object.values(l.variantImages)].filter((id): id is string => !!id && !known.has(id)).map(id => ({ id, productId: rootId, url: 'https://added', mediaType: 'IMAGE', alt: null }))
      return shown(applyMediaPlanToShopifyContent(read.draft, { ...l, variantImages: Object.fromEntries(Object.entries(l.variantImages).filter(([id]) => variants.some(v => v.productId === id))) }, [...files.map(f => ({ ...f, url: f.url.replace(/^http:/i, 'https:') })), ...added]))
    } }]
  } catch (error) {
    return unread(`The photos this shop gets today cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// ── Etsy ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Nexus sends Etsy no photos off the plan. A list somebody saved for the Etsy listing is that listing's own: it is kept. */
async function etsyToday(input: TodayInput, d: Destination): Promise<PlaceToday[]> {
  const { rootId, fam } = input, variants = variantsOf(input, d), locale = d.languages[0] ?? 'und'
  const rows = await placeRows(d, 'ETSY', [rootId, ...fam.family.variants.map(v => v.productId)])
  const after = (layout: ChannelMediaLayout): Shown => {
    const l = layout as EtsyMediaLayout
    return { gallery: l.images.map(input.pictureOf), marks: {}, rows: Object.fromEntries(variants.map(v => { const one = l.variationImages.find(i => Object.values(v.values).includes(i.valueKey)); return [v.productId, one ? [input.pictureOf(one.assetId)] : []] })) }
  }
  try {
    const lists = new Map(rows.flatMap(row => { const list = ownList(input, row.platformAttributes, locale); return list ? [[row.productId, list] as const] : [] }))
    if (!lists.size) return []
    const photos = new Set(input.files.filter(f => (f.mediaType ?? 'IMAGE') === 'IMAGE').map(f => input.pictureOf(f.id))), only = (list: string[]) => list.filter(p => photos.has(p))
    const main = only(lists.get(rootId) ?? rowPhotos(input, rootId, {}, locale) ?? [])
    // Etsy shows one photo per value; a size's own list beyond its first photo stands in the listing's gallery.
    return [{ market: null, after, stoppedByErrors: false, base: main, lists: Object.fromEntries(variants.flatMap(v => lists.has(v.productId) ? [[v.productId, only(lists.get(v.productId)!)]] : [])), today: { gallery: unique([...main, ...variants.flatMap(v => only(lists.get(v.productId) ?? []))]).slice(0, 20), marks: {},
      rows: Object.fromEntries(variants.flatMap(v => lists.has(v.productId) ? [[v.productId, only(lists.get(v.productId)!).slice(0, 1)]] : [])) } }]
  } catch { return [{ market: null, today: { gallery: null, rows: {}, marks: {} }, after, stoppedByErrors: false, note: 'A saved photo list of this listing cannot be read.' }] }
}

// ── The two sides ─────────────────────────────────────────────────────────────────────────────────────────

/** One difference a person must decide: `who` = the whole listing (null), sizes, or a Shopify colour product. */
export interface PhotoChange { market: string | null; productIds: string[] | null; product?: string; kind: 'photos' | 'mark' | 'safety'; before: string[]; after: string[] }

/** Every place where `layout` would show other photos than today. Empty = the move changes nothing here. */
export function sameAsToday(place: PlaceToday, layout: ChannelMediaLayout): PhotoChange[] {
  const { today } = place, then = place.after(layout), out: PhotoChange[] = []
  if (today.gallery && !same(today.gallery, then.gallery ?? [])) out.push({ market: place.market, productIds: null, kind: 'photos', before: today.gallery, after: then.gallery ?? [] })
  const group = (kind: PhotoChange['kind'], id: string, before: string[], after: string[]) => {
    const found = out.find(c => c.kind === kind && c.productIds && same(c.before, before) && same(c.after, after))
    if (found) found.productIds!.push(id); else out.push({ market: place.market, productIds: [id], kind, before, after })
  }
  for (const [id, photos] of Object.entries(today.rows)) if (photos && !same(photos, then.rows[id] ?? [])) group('photos', id, photos, then.rows[id] ?? [])
  for (const [id, mark] of Object.entries(today.marks)) if (mark !== (then.marks[id] ?? null)) group('mark', id, mark ? [mark] : [], then.marks[id] ? [then.marks[id]!] : [])
  if (place.safety) { const now = ((layout as AmazonMediaLayout).safety ?? []).map(place.picture ?? (id => id)); if (!place.safety.every(id => now.includes(id))) out.push({ market: place.market, productIds: null, kind: 'safety', before: place.safety, after: now }) }
  if (place.products) {
    const after = place.products.after(layout)
    for (const id of new Set([...Object.keys(place.products.today), ...Object.keys(after)])) {
      const before = place.products.today[id] ?? null, now = after[id] ?? null
      if (before === null ? now !== null : !now || !same(before, now)) out.push({ market: null, productIds: null, product: place.products.valueKey[id] ?? id, kind: 'photos', before: before ?? [], after: now ?? [] })
    }
  }
  return out
}

/** Plans for a layer of the place's own that show what it shows today, the simplest first. The caller tries them in turn. */
export function plansLikeToday(input: { places: PlaceToday[]; channel: string; fam: Family; rootId: string; assetFor(picture: string): string }): MediaPlan[] {
  const { fam, rootId, channel } = input, amazon = channel === 'AMAZON', out: MediaPlan[] = []
  const items = (list: string[]) => list.map(picture => ({ assetId: input.assetFor(picture) }))
  const valueOf = (id: string, axis: string) => fam.family.variants.find(v => v.productId === id)?.values[axis]
  const axes = [...fam.axes].sort((a, b) => Number(b.code === fam.family.defaultAxis) - Number(a.code === fam.family.defaultAxis))
  // Amazon's markets share one set: the market that says most is tried first, the others are compared with it.
  for (const place of [...input.places].sort((a, b) => Object.keys(b.today.rows).length - Object.keys(a.today.rows).length)) {
    const { today, products } = place
    const safety = place.safety?.length ? { safety: items(place.safety) } : {}
    const make = (axis: string | null | undefined, sets: Record<string, unknown>) => { const parsed = mediaPlanSchema.safeParse({ version: 1, ...(axis === undefined ? {} : { axis }), sets: { ...sets, ...safety } }); if (parsed.success) out.push(parsed.data) }
    if (products && Object.keys(products.today).length) make(Object.values(products.valueKey)[0].split(':')[0], { common: [], values: Object.fromEntries(Object.entries(products.today).map(([id, list]) => [products.valueKey[id], items(list)])) })
    const rows = Object.entries(place.lists ?? today.rows).filter((r): r is [string, string[]] => !!r[1]), marks = Object.entries(today.marks).filter((m): m is [string, string] => !!m[1])
    if (!today.gallery && !rows.length) { if (place.safety?.length) make(undefined, {}); continue }
    const gallery = today.gallery ?? []
    if (!amazon || !marks.length) make(null, { common: items(gallery.length ? gallery : rows[0]?.[1] ?? []) })
    // Photos that only a size holds come with their value, not in the Common row.
    const common = place.base ?? gallery
    // The main product of Amazon can have other photos than the sizes: a set of its own, so no size gets them.
    const main = amazon && today.gallery && fam.family.variants.length ? { [rootId]: items(gallery) } : null
    for (const axis of axes) {
      const values = new Map<string, string[]>(), swatches = new Map<string, string>()
      const agree = (map: Map<string, unknown>, id: string, value: unknown) => { const key = valueOf(id, axis.code); if (!key) return false; if (!map.has(key)) map.set(key, value); return JSON.stringify(map.get(key)) === JSON.stringify(value) }
      if (!rows.every(([id, list]) => agree(values, id, list)) || (amazon && !marks.every(([id, mark]) => agree(swatches, id, mark)))) continue
      // A value without photos of its own must not take the Shared ones: it gets an empty set where the channel allows one.
      if (channel === 'ETSY' || channel === 'SHOPIFY') for (const value of axis.values) if (!values.has(value.key) || same(values.get(value.key)!, common)) values.set(value.key, [])
      for (const own of common.length === gallery.length ? [gallery] : [common, gallery]) make(axis.code, { common: amazon ? [] : items(own), values: Object.fromEntries([...values].map(([key, list]) => [key, items(channel === 'EBAY' ? list.slice(0, EBAY_PHOTOS_PER_VALUE) : list)])),
        ...(main ? { skus: main } : {}), ...(swatches.size ? { swatches: Object.fromEntries([...swatches].map(([key, id]) => [key, items([id])[0]])) } : {}) })
    }
    if (!amazon && channel !== 'SHOPIFY') continue
    const axis = fam.family.defaultAxis, swatches: Record<string, { assetId: string }> = {}
    if (amazon && axis) for (const [id, mark] of marks) { const key = valueOf(id, axis); if (key) swatches[key] ??= items([mark])[0] }
    make(Object.keys(swatches).length ? axis : null, { common: amazon ? [] : items(common), skus: { ...Object.fromEntries(rows.filter(([, list]) => amazon || !same(list, common)).map(([id, list]) => [id, items(list)])), ...main }, ...(Object.keys(swatches).length ? { swatches } : {}) })
  }
  return out
}
