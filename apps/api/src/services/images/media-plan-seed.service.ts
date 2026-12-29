import { createHash } from 'node:crypto'
import sharp from 'sharp'
import prisma from '../../db.js'
import { mediaLayerKey, mediaPlanSchema, planAssetIds, type MediaLayer, type MediaPlan, type MediaPlanStack } from '@nexus/shared/media-plan'
import { projectMediaDestination, type ChannelMediaLayout, type MediaAsset } from '@nexus/shared/media-plan-channels'
import { parseMediaFileName } from '@nexus/shared/media-plan-files'
import { canonicalVariantAxis } from '../pim/variant-attribute-keys.js'
import { axisSynonymKey } from '../ebay-theme-axes.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { fetchCatalogSource } from '../pim/catalog-source-fetch.js'
import { publishListingEvent } from '../listing-events.service.js'
import { aHashBuffer, dHash256Buffer, sha256Buffer } from './image-hash.service.js'
import { familyRoot, loadDestinations, loadFamily, loadLibrary, planValueKey, withColourProducts, type Destination } from './media-plan.service.js'
import { libraryEntries } from './media-library-identity.js'
import { normalizeAmazonImageUrl } from './normalize-amazon-image-url.js'
import { ebayListingPhotos, legacyImageUrls } from './listing-photos.pure.js'
import { EBAY_PHOTOS_PER_VALUE, rowHasOwnPhotos } from '../pim/ebay-variation-photos.js'
import { readExcludedListingIds } from '../pim/variation-excluded.js'
import { isStorePhotoId, mediaObject, readMediaCollection } from '@nexus/shared/product-media'
import { photosToday, plansLikeToday, sameAsToday, type PhotoChange, type PlaceToday } from './media-plan-today.service.js'

/**
 * Images rebuild P3a (docs/images-studio-rebuild/P3-PLAN.md) — move ONE family onto the media plan, explicitly.
 *
 * The seed copies the family's current curation, in this order: the previous edit page's eBay builder rows, else the
 * eBay media draft of the primary listing, else the library order. Every adopted shell alias (and any other listing with
 * its own draft) gets a Listing layer holding exactly its photos, their URLs imported into the family library. An eBay
 * alias or main listing with neither keeps its own Product media (or its old Image URLs list) the same way (Owner 2026-10-05).
 *
 * The one rule (2026-12-25): what each place and each size gets after the move is what it gets today. So every place is
 * compared with today (media-plan-today.service.ts); one that the Shared photos would change gets a layer of its own that
 * shows its photos of today, and what no layer can keep is named (`decide`): that family does not move by itself.
 * `previewMediaSwitch` writes nothing; `switchToMediaPlan` writes only when the preview's revision still holds. Nothing
 * is sent to any channel — publishing stays its own click.
 */

type Source = 'old eBay builder' | 'eBay media draft' | 'library' | 'Product media' | 'its photos of today'
/** `common` null = the layer owns no Common set (it follows). A value's `key` is its plan key when it is known already.
 *  `noAxis`: the layer shows one gallery for every variation (plan `axis: null`), as eBay does when no axis fits. */
interface Curation { source: Source; axisLabel: string | null; common: string[] | null; values: Array<{ text: string; urls: string[]; key?: string }>; noAxis?: true }
interface SeedLayer { address: { layer: MediaLayer; channel: string; marketplace: string; accountId: string; aliasKey: string }; plan: MediaPlan; source: Source; label: string }
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const unique = (list: string[]) => [...new Set(list)]
const CHANNEL_NAME: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
/** A place the move would change, whatever its own row holds: old → new photos, what would stop a publish, what cannot be read. */
export interface PlaceToDecide { key: string; changes: PhotoChange[]; stops: string[]; notes: string[] }

/** The plan's errors that would stop a publish which nothing stops today. */
function newErrors(places: PlaceToday[], layout: ChannelMediaLayout): string[] {
  const photos = places.flatMap(p => [p.today.gallery ?? [], ...Object.values(p.today.rows).map(r => r ?? []), ...Object.values(p.products?.today ?? {})])
  // No photo at all today: the channel refuses a new listing then as now.
  if (!places.some(p => p.stoppedByErrors) || !photos.some(list => list.length)) return []
  const many = (n: number) => photos.some(list => list.length > n)
  // Neither eBay nor Amazon is sent a photo without a public https address today; the Shopify document leaves it out.
  return unique(layout.checks.filter(c => c.severity === 'error' && !(c.code === 'not-https' && !('media' in layout)) && !(c.code === 'over-limit' && many('gallery' in layout ? 24 : 50))).map(c => c.message))
}
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** The previous edit page's eBay builder rows of one product (the family root or an old shell). */
async function builderCuration(productId: string, preferredAxis: string | null, report: string[], label: string): Promise<Curation | null> {
  const rows = await prisma.listingImage.findMany({ where: { productId, platform: 'EBAY', variationId: null, mediaType: 'IMAGE' },
    orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { url: true, variantGroupKey: true, variantGroupValue: true } })
  if (!rows.length) return null
  // The builder showed ONE axis spelling (the product's preference), but the old eBay publisher sent every row whose axis
  // is a synonym of the listing's ("Color", "Colore"), merged per value in position order with repeated photos dropped
  // (ebay-shared-image-publish.service.ts). The plan takes exactly that, so the switch keeps what eBay was sent; rows
  // under a different axis were never sent as that axis — they are left out and named.
  const keys = rows.map(r => r.variantGroupKey).filter((k): k is string => !!k)
  const counts = new Map<string, number>(); for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
  const axisLabel = (preferredAxis && counts.has(preferredAxis) ? preferredAxis : [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]) ?? null
  const sameAxis = (key: string | null) => !!key && !!axisLabel && axisSynonymKey(key) === axisSynonymKey(axisLabel)
  const spellings = [...new Set(keys.filter(k => k !== axisLabel && sameAxis(k)))]
  const taken = keys.filter(k => k !== axisLabel && sameAxis(k)).length
  if (taken) report.push(`${label}: ${taken} photo${taken > 1 ? 's' : ''} saved under ${spellings.map(k => `"${k}"`).join(', ')} (the same axis as "${axisLabel}") ${taken > 1 ? 'were' : 'was'} taken in, as the old eBay publisher sent ${taken > 1 ? 'them' : 'it'}; repeats were dropped.`)
  const skipped = keys.filter(k => !sameAxis(k)).length
  if (skipped) report.push(`${label}: ${skipped} older photo${skipped > 1 ? 's' : ''} saved under another axis (${[...new Set(keys.filter(k => !sameAxis(k)))].map(k => `"${k}"`).join(', ')}) ${skipped > 1 ? 'were' : 'was'} left out.`)
  const values: Curation['values'] = []
  for (const row of rows.filter(r => sameAxis(r.variantGroupKey) && r.variantGroupValue)) {
    const found = values.find(v => v.text === row.variantGroupValue)
    if (found) found.urls.push(row.url); else values.push({ text: row.variantGroupValue!, urls: [row.url] })
  }
  return { source: 'old eBay builder', axisLabel, common: unique(rows.filter(r => !r.variantGroupKey).map(r => r.url)), values }
}

/** The eBay media draft stored on one listing (`_mediaGalleryDraft`). */
function draftCuration(platformAttributes: unknown): Curation | null {
  const draft = obj(obj(platformAttributes)._mediaGalleryDraft)
  if (!Array.isArray(draft.galleries)) return null
  const axis = typeof draft.axis === 'string' ? draft.axis : null
  const galleries = (draft.galleries as unknown[]).map(obj)
  const urls = (g: Record<string, unknown>) => (Array.isArray(g.images) ? g.images : []).map(i => String(obj(i).url ?? '')).filter(Boolean)
  return { source: 'eBay media draft', axisLabel: axis, common: unique(galleries.filter(g => g.axis === null).flatMap(urls)),
    values: galleries.filter(g => axis && g.axis === axis && typeof g.value === 'string').map(g => ({ text: String(g.value), urls: urls(g) })) }
}

/**
 * An eBay listing row's own photo list, as Product media shows and Publish sends it: its old Image URLs list while that is
 * still the list sent, else its own Product media in the market's language (or for every language). `urls` undefined = it
 * has none (it shows the listing's gallery): no list, an unreadable one (`unreadable`), or one with no photo in the library
 * (only videos or missing files). Photos only — eBay takes no video; `dropped` counts what was left out.
 */
function ownPhotoUrls(platformAttributes: unknown, language: string, urlOf: ReadonlyMap<string, string>): { urls?: string[]; dropped: number; unreadable?: true } {
  const legacy = legacyImageUrls(platformAttributes)
  if (legacy) return { urls: legacy, dropped: 0 }
  const own = mediaObject(platformAttributes)._productMediaLocales
  let collection: ReturnType<typeof readMediaCollection>
  try { collection = own === undefined ? undefined : readMediaCollection(own, language) ?? readMediaCollection(own, 'und') }
  catch { return { dropped: 0, unreadable: true } }
  if (!collection) return { dropped: 0 }
  const urls = collection.items.flatMap(item => urlOf.has(item.assetId) ? [urlOf.get(item.assetId)!] : [])
  const dropped = collection.items.length - urls.length
  return collection.items.length && !urls.length ? { dropped } : { urls, dropped }
}

export async function buildMediaSeed(productId: string) {
  const rootId = await familyRoot(productId)
  const fam = await loadFamily(rootId)
  const ids = [rootId, ...fam.root.children.map(c => c.id)]
  const [library, { destinations: loaded, mainLanguage }, switched, root, aliases, ebayRoots] = await Promise.all([
    loadLibrary(ids), loadDestinations(ids),
    prisma.productMediaPlan.count({ where: { productId: rootId, layer: 'SHARED' } }),
    prisma.product.findUniqueOrThrow({ where: { id: rootId }, select: { imageAxisPreference: true } }),
    prisma.productListingAlias.findMany({ where: { productId: rootId, status: 'ACTIVE' }, orderBy: { position: 'asc' },
      select: { id: true, label: true, channel: true, marketplace: true, channelConnectionId: true, adoptedFromProductId: true } }),
    prisma.channelListing.findMany({ where: { productId: rootId, channel: 'EBAY' }, orderBy: { id: 'asc' },
      select: { marketplace: true, channelConnectionId: true, aliasKey: true, platformAttributes: true } }),
  ])
  const destinations = await withColourProducts(rootId, fam.family, loaded)
  // Owner 2026-10-05 — every eBay row of the family (each listing's main row and its variations): their own Product media is
  // kept. With it, what #355's Publish reads for a variation row's own photos: its product's saved list and files (by sortOrder
  // then id, as `readPublicationFacts` reads them), and which rows the listing leaves out.
  const [ebayRows, contents, files] = await Promise.all([
    prisma.channelListing.findMany({ where: { productId: { in: ids }, channel: 'EBAY' }, orderBy: { id: 'asc' },
      select: { id: true, productId: true, marketplace: true, channelConnectionId: true, aliasKey: true, externalListingId: true, platformAttributes: true } }),
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, localizedContent: true } }),
    prisma.productImage.findMany({ where: { productId: { in: ids } }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true, productId: true, url: true, mediaType: true } }),
  ])
  const excluded = await readExcludedListingIds((await prisma.channelListing.findMany({ where: { productId: { in: ids } }, select: { id: true } })).map(l => l.id))
  const contentOf = new Map(contents.map(p => [p.id, p.localizedContent]))
  const report: string[] = []
  // One picture stored on several SKUs is one photo: the plan points at its library card (the root's own row first).
  const pictures = libraryEntries(library, rootId, new Set())
  const card = new Map(pictures.flatMap(p => [[p.id, p.id] as const, ...p.copies.map(c => [c, p.id] as const)]))
  const byUrl = new Map(library.map(a => [normalizeAmazonImageUrl(a.url), card.get(a.id)!]))
  const imports = new Map<string, string>()
  const assetFor = (url: string) => byUrl.get(normalizeAmazonImageUrl(url)) ?? imports.get(url) ?? (imports.set(url, `import:${sha(url).slice(0, 20)}`), imports.get(url)!)

  const axisOf = (label: string | null) => label ? fam.axes.find(a => a.code === label || canonicalVariantAxis(a.label) === canonicalVariantAxis(label)) : undefined
  /** `perValue`: the most photos a value set may hold (eBay: 12, `EBAY_PHOTOS_PER_VALUE`); the first ones are kept, named. */
  const toPlan = (curation: Curation, label: string, perValue?: number): MediaPlan => {
    const axis = axisOf(curation.axisLabel)
    if (curation.values.length && !axis) report.push(`${label}: photos were grouped by "${curation.axisLabel}", which is not a variation axis of this family; those sets were left out.`)
    const values: Record<string, string[]> = {}
    if (axis) for (const value of curation.values) {
      const key = value.key ?? planValueKey(axis.code, value.text, fam.attributes.find(a => a.code === axis.code)).key
      values[key] = unique([...(values[key] ?? []), ...value.urls.map(assetFor)])
    }
    // Owner 2026-10-05 — #355 sends a value's first 12 photos with a note, never a refusal: a set never holds more.
    if (perValue) for (const [key, list] of Object.entries(values)) if (list.length > perValue) {
      values[key] = list.slice(0, perValue)
      report.push(`${label}: ${fam.family.valueLabels[key] ?? curation.values.find(v => v.key === key)?.text ?? key}: eBay shows ${perValue} photos per value; the first ${perValue} are used.`)
    }
    const item = (ids: string[]) => ids.map(assetId => ({ assetId }))
    return mediaPlanSchema.parse({ version: 1, ...(curation.noAxis ? { axis: null } : axis ? { axis: axis.code } : {}), sets: { ...(curation.common ? { common: item(unique(curation.common.map(assetFor))) } : {}),
      ...(Object.keys(values).length ? { values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, item(v)])) } : {}) } })
  }

  /**
   * Owner 2026-10-05 — an eBay listing's own photos off the plan (Product media is the one photo source, #355), for an alias
   * or a Main listing (`aliasKey` ''), laid out the way #355's Publish lays them out (`ebayVariationPhotoSets`):
   * - the Main row's own list is the listing's Common set (its gallery); without one, the gallery is the Shared Common;
   * - a variation row's own photos are #355's (`rowHasOwnPhotos`, resolved as `ebayListingPhotos` resolves them: its listing
   *   list, its product's saved list, its product's files); one with none (or none that is a photo) shows the gallery;
   * - a variation the listing leaves out (excluded) is not part of it;
   * - every variation showing the gallery → one gallery for all (`axis: null`), as eBay shows today;
   * - else, under the chosen photo axis (`_imageAxis`, else the product's choice; else each axis in turn), when every
   *   variation of a value shows the same photos: that axis, and a set for EVERY value (its photos, or the gallery; the
   *   first 12, `toPlan`);
   * - else no axis fits, or a value of it is not a known option (the plan names values by the axis dictionary; #355 sent
   *   the text): one gallery for all (`axis: null`), named in the report — never a layer the projection blocks.
   * Null when no row of the listing has photos of its own (it follows the Shared photos, before and after).
   */
  const urlOf = new Map(library.filter(a => (a.mediaType ?? 'IMAGE') === 'IMAGE').map(a => [a.id, a.url]))
  /** One photo, whatever its address: its library card, else the address (never imports anything). */
  const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((url, i) => (byUrl.get(normalizeAmazonImageUrl(url)) ?? url) === (byUrl.get(normalizeAmazonImageUrl(b[i])) ?? b[i]))
  const productMediaCuration = (listing: { marketplace: string; accountId: string; aliasKey: string; label: string }, sharedCommon: string[]): Curation | null => {
    // An alias id names one account and market; a Main listing is the account's and market's row with no alias.
    const rows = ebayRows.filter(l => l.aliasKey === listing.aliasKey && (listing.aliasKey !== '' || (l.marketplace === listing.marketplace && l.channelConnectionId === listing.accountId)))
    if (!rows.length) return null
    const key = mediaLayerKey({ layer: 'LISTING', channel: 'EBAY', marketplace: listing.marketplace, accountId: listing.accountId, aliasKey: listing.aliasKey })
    const language = destinations.find(d => d.key === key)?.languages[0] ?? mainLanguage
    let dropped = 0, unreadable = 0
    const mainRow = rows.find(l => l.productId === rootId)
    const mainFound = mainRow ? ownPhotoUrls(mainRow.platformAttributes, language, urlOf) : undefined
    dropped += mainFound?.dropped ?? 0; if (mainFound?.unreadable) unreadable++
    const mainOwn = mainFound?.urls
    // Without a list of its own the main row shows the Shared product's photos, whatever the plan's Common row holds.
    const gallery = mainOwn ?? ebayListingPhotos({ listingAttributes: {}, locale: language, product: { id: rootId, localizedContent: contentOf.get(rootId) }, files })?.urls ?? sharedCommon
    /** #355's own photos of a variation row: `rowHasOwnPhotos`, then the list Publish resolves; undefined = it shows the gallery. */
    const variationOwn = (row: (typeof rows)[number]): string[] | undefined => {
      try {
        if (!rowHasOwnPhotos({ listingAttributes: row.platformAttributes, productContent: contentOf.get(row.productId), locale: language,
          ownFileCount: files.filter(f => f.productId === row.productId).length })) return undefined
      } catch { unreadable++; return undefined }
      const sent = ebayListingPhotos({ listingAttributes: row.platformAttributes, locale: language, product: { id: row.productId, localizedContent: contentOf.get(row.productId) },
        parent: { id: rootId, localizedContent: contentOf.get(rootId) }, files })
      if (!sent) { unreadable++; return undefined }
      return sent.urls.length ? sent.urls : undefined
    }
    const variants = fam.family.variants.flatMap(variant => {
      const row = rows.find(l => l.productId === variant.productId)
      if (!row || excluded.has(row.id)) return []
      const urls = variationOwn(row)
      return [{ variant, own: !!urls, shown: urls ?? gallery }]
    })
    if (dropped) report.push(`${listing.label}: ${dropped} saved item${dropped > 1 ? 's' : ''} of its Product media ${dropped > 1 ? 'are' : 'is'} not a photo in the library and ${dropped > 1 ? 'were' : 'was'} left out.`)
    if (unreadable) report.push(`${listing.label}: ${unreadable} saved Product media list${unreadable > 1 ? 's' : ''} could not be read and ${unreadable > 1 ? 'were' : 'was'} left out; ${unreadable > 1 ? 'those rows show' : 'that row shows'} the listing's photos.`)
    if (mainOwn === undefined && !variants.some(v => v.own)) return null
    const common = mainOwn ?? (sameList(gallery, sharedCommon) ? null : gallery)
    const oneGallery: Curation = { source: 'Product media', axisLabel: null, common, values: [], noAxis: true }
    if (variants.every(v => sameList(v.shown, gallery))) return oneGallery
    const chosenText = [mediaObject(mainRow?.platformAttributes)._imageAxis, root.imageAxisPreference].find((a): a is string => typeof a === 'string' && !!a.trim())?.trim() ?? null
    const chosen = axisOf(chosenText)
    for (const axis of chosen ? [chosen] : fam.axes) {
      const byValue = new Map<string, string[]>()
      const fits = variants.every(({ variant, shown }) => {
        const value = variant.values[axis.code]
        if (!value) return false
        const held = byValue.get(value)
        if (!held) { byValue.set(value, shown); return true }
        return sameList(held, shown)
      })
      if (!fits) continue
      const unknown = [...byValue.keys()].filter(value => value.includes(':text:')).map(value => fam.family.valueLabels[value] ?? value)
      if (unknown.length) {
        report.push(`${listing.label}: ${unknown.map(v => `"${v}"`).join(', ')} ${unknown.length > 1 ? 'are' : 'is'} not a known option of ${axis.label}, so it shows its gallery for every variation. Map ${unknown.length > 1 ? 'them' : 'it'} in the variation theme to give each ${axis.label} its photos.`)
        return oneGallery
      }
      return { source: 'Product media', axisLabel: axis.code, common, values: [...byValue].map(([value, urls]) => ({ text: fam.family.valueLabels[value] ?? value, key: value, urls })) }
    }
    const name = chosen?.label ?? fam.axes.map(a => a.label).join(' or ')
    report.push(`${listing.label}: variations with the same ${name || 'value'} show different photos, so it shows its gallery for every variation — as eBay does today.`)
    return oneGallery
  }

  /**
   * All products to the photo plan (2026-12-24) — the family's own library, when nobody arranged its photos for eBay. The
   * library of the main product holds the photos of every colour; all of them in Common would show the black jacket on the
   * yellow one. So a photo goes to a colour when that colour's variants hold it, or when its name says exactly one colour;
   * every other photo stays in Common, where all colours show it, in the library's order.
   */
  function libraryCuration(): Curation {
    // A photo linked from a Shopify store's files is for that store only: it never joins a list for every place.
    const photos = library.filter(a => (a.mediaType ?? 'IMAGE') === 'IMAGE' && !isStorePhotoId(a.id))
    const own = photos.filter(a => a.productId === rootId)
    const axis = fam.axes.find(a => a.code === fam.family.defaultAxis)
    if (!axis || axis.values.length < 2) return { source: 'library', axisLabel: null, values: [], common: own.map(a => a.url) }
    const valueOf = new Map(fam.family.variants.map(v => [v.productId, v.values[axis.code]]))
    const holders = new Map<string, Set<string>>() // picture → the values whose variants hold it
    const values = new Map<string, string[]>(axis.values.map(v => [v.key, []]))
    const put = (key: string, url: string) => { const list = values.get(key); if (list && !list.some(u => assetFor(u) === assetFor(url))) list.push(url) }
    for (const photo of photos) { const value = valueOf.get(photo.productId); if (value) { const id = card.get(photo.id)!; holders.set(id, (holders.get(id) ?? new Set()).add(value)) } }
    const names = { values: axis.values.map(v => ({ key: v.key, label: v.label, names: [v.key.slice(v.key.indexOf(':') + 1).replace(/^text:/, ''), v.label, ...(fam.attributes.find(a => a.code === axis.code)?.options.find(o => `${axis.code}:${o.code}` === v.key)?.synonyms ?? [])] })), skus: [] }
    const named = (photo: (typeof photos)[number]) => {
      for (const text of [photo.alt ?? '', photo.url.split('?')[0].split('/').pop() ?? '']) { const parsed = text ? parseMediaFileName(text, names) : null; if (parsed?.certain && parsed.set.startsWith('value:')) return parsed.set.slice(6) }
      return null
    }
    // The variants' own photos first, in their order (their first photo is the colour's main photo), then the main product's.
    for (const photo of photos) { const held = holders.get(card.get(photo.id)!); if (photo.productId !== rootId && held?.size === 1) put([...held][0], photo.url) }
    const common: string[] = []
    let byName = 0
    for (const photo of own) {
      const held = holders.get(card.get(photo.id)!)
      if (held?.size === 1) continue
      const value = held && held.size > 1 ? null : named(photo)
      if (value) { put(value, photo.url); byName++ } else common.push(photo.url)
    }
    if (byName) report.push(`Shared: ${byName} photo${byName > 1 ? 's' : ''} went to a ${axis.label} because ${byName > 1 ? 'their names say' : 'its name says'} it.`)
    // A photo that variants of several values hold, and the main product does not, is every colour's.
    for (const photo of photos) if (photo.productId !== rootId && (holders.get(card.get(photo.id)!)?.size ?? 0) > 1 && !common.some(u => assetFor(u) === assetFor(photo.url))) common.push(photo.url)
    const filled = [...values].filter(([, urls]) => urls.length)
    if (!filled.length) return { source: 'library', axisLabel: null, values: [], common }
    const empty = [...values].filter(([, urls]) => !urls.length).map(([key]) => fam.family.valueLabels[key] ?? key)
    if (empty.length) report.push(`Shared: ${empty.join(', ')} ${empty.length > 1 ? 'have' : 'has'} no photos of ${empty.length > 1 ? 'their' : 'its'} own.`)
    return { source: 'library', axisLabel: axis.code, common, values: filled.map(([key, urls]) => ({ text: fam.family.valueLabels[key] ?? key, key, urls })) }
  }

  const primary = ebayRoots.find(l => l.aliasKey === '' && draftCuration(l.platformAttributes))
  const sharedCuration = await builderCuration(rootId, root.imageAxisPreference, report, 'Shared')
    ?? (primary ? draftCuration(primary.platformAttributes) : null)
    ?? libraryCuration()
  const sharedCommon = sharedCuration.common ?? []
  const layers: SeedLayer[] = [{ address: { layer: 'SHARED', channel: '', marketplace: '', accountId: '', aliasKey: '' }, plan: toPlan(sharedCuration, 'Shared'), source: sharedCuration.source, label: 'Shared' }]
  const add = (listing: { channel: string; marketplace: string; accountId: string; aliasKey: string }, curation: Curation, label: string) => {
    const global = listing.channel !== 'EBAY'
    layers.push({ address: { layer: 'LISTING', channel: listing.channel, marketplace: global ? 'GLOBAL' : listing.marketplace, accountId: listing.accountId, aliasKey: listing.channel === 'AMAZON' ? '' : listing.aliasKey },
      plan: toPlan(curation, label, listing.channel === 'EBAY' ? EBAY_PHOTOS_PER_VALUE : undefined), source: curation.source, label })
  }
  for (const alias of aliases) {
    const own = ebayRoots.find(l => l.aliasKey === alias.id)
    // What Publish sends off the plan (studio-publication-ebay.ts): the alias's eBay media draft over its Product media (or old
    // Image URLs list); the adopted shell's old builder rows, which nothing sends any more, come last (Owner 2026-10-05).
    const curation = (own ? draftCuration(own.platformAttributes) : null)
      ?? (alias.channel === 'EBAY' ? productMediaCuration({ marketplace: alias.marketplace, accountId: alias.channelConnectionId ?? '', aliasKey: alias.id, label: alias.label }, sharedCommon) : null)
      ?? (alias.adoptedFromProductId ? await builderCuration(alias.adoptedFromProductId, root.imageAxisPreference, report, alias.label) : null)
    if (!curation) continue
    if (!alias.channelConnectionId) { report.push(`${alias.label}: this alias has no account, so its photos were left out.`); continue }
    add({ channel: alias.channel, marketplace: alias.marketplace, accountId: alias.channelConnectionId, aliasKey: alias.id }, curation, alias.label)
  }
  // Each other eBay main listing: its eBay media draft (what Publish sends over its Product media), else (Owner 2026-10-05) its
  // own Product media or old Image URLs list. Its own list is its market's Listing layer (LISTING:EBAY:<market>:<account>:''),
  // never Shared: it was that one eBay listing's only — Shared also feeds every other channel and market, which keep
  // following the Shared photos as they did. The primary listing's draft is Shared already.
  for (const listing of ebayRoots.filter(l => l.aliasKey === '' && l !== primary)) {
    if (!listing.channelConnectionId) continue
    const label = `eBay ${listing.marketplace}`
    const curation = draftCuration(listing.platformAttributes) ?? productMediaCuration({ marketplace: listing.marketplace, accountId: listing.channelConnectionId, aliasKey: '', label }, sharedCommon)
    if (curation) add({ channel: 'EBAY', marketplace: listing.marketplace, accountId: listing.channelConnectionId, aliasKey: '' }, curation, label)
  }

  // The one rule: each place next to today. A place whose own row or the Shared photos would change it gets its photos of today.
  const assets = () => new Map<string, MediaAsset>([
    ...library.map(a => [a.id, { id: a.id, url: a.url, mediaType: a.mediaType, width: a.width, height: a.height, mimeType: a.mimeType, fileSize: a.fileSize, languageTag: a.languageTag, versionGroupId: a.versionGroupId, label: a.label }] as const),
    ...[...imports].map(([url, id]) => [id, { id, url, mediaType: 'IMAGE', width: null, height: null, mimeType: null, fileSize: null, languageTag: 'zxx', versionGroupId: null, label: decodeURIComponent(url.split('/').pop()?.split('?')[0] ?? 'Photo') }] as const),
  ])
  const pictureAt = (url: string) => byUrl.get(normalizeAmazonImageUrl(url)) ?? url
  const today = await photosToday({ rootId, fam, destinations, files, contentOf, imageAxis: root.imageAxisPreference, mainLanguage, ebayRows, excluded, pictureAt,
    pictureOf: id => card.get(id) ?? [...imports].find(([, given]) => given === id)?.[0] ?? id })
  const keyOf = (layer: SeedLayer) => mediaLayerKey({ ...layer.address })
  const project = (d: Destination, listing: MediaPlan | null) => projectMediaDestination({ stack: { shared: layers[0].plan, channel: null, listing }, family: fam.family, axes: fam.axes, assets: assets(), target: d, mainLanguage })
  const decide: PlaceToDecide[] = []
  for (const d of destinations) {
    const places = today.get(d.key)
    if (!places?.length) continue
    const held = layers.find(l => keyOf(l) === d.key)
    const judge = (plan: MediaPlan | null) => { const layout = project(d, plan); return { plan, changes: places.flatMap(p => sameAsToday(p, layout)), stops: newErrors(places, layout) } }
    let best = judge(held?.plan ?? null)
    // Photos arranged on the older eBay photo page were sent from there: they are the listing's, and Publish sends others today. A person says which.
    const arranged = d.channel === 'EBAY' && (held ? held.source : sharedCuration.source) === 'old eBay builder'
    if (!arranged && (best.changes.length || best.stops.length)) for (const plan of plansLikeToday({ places, channel: d.channel, fam, rootId, assetFor: picture => library.some(a => a.id === picture) ? picture : assetFor(picture) })) {
      const next = judge(plan)
      if (next.changes.length + next.stops.length < best.changes.length + best.stops.length) best = next
      if (!best.changes.length && !best.stops.length) break
    }
    if (best.plan && best.plan !== held?.plan) {
      const layer: SeedLayer = { address: { layer: 'LISTING', channel: d.channel, marketplace: d.marketplace, accountId: d.accountId, aliasKey: d.alias?.id ?? '' }, plan: best.plan, source: held?.source ?? 'its photos of today',
        label: held?.label ?? d.alias?.label ?? `${CHANNEL_NAME[d.channel]}${d.marketplace === 'GLOBAL' ? '' : ` ${d.marketplace}`}` }
      if (held) layers[layers.indexOf(held)] = layer; else layers.push(layer)
    }
    const notes = unique(places.flatMap(p => p.note ? [p.note] : []))
    if (best.changes.length || best.stops.length || notes.length) decide.push({ key: d.key, changes: best.changes, stops: best.stops, notes })
  }
  // Only what a layer shows is added to the library.
  const placedNow = new Set(layers.flatMap(l => planAssetIds(l.plan)))
  for (const [url, id] of [...imports]) if (!placedNow.has(id)) imports.delete(url)
  return { decide, rootId, switched: switched > 0, fam, library, destinations, mainLanguage, layers, imports: [...imports].map(([url, id]) => ({ url, id })), report }
}

const revisionOf = (seed: Awaited<ReturnType<typeof buildMediaSeed>>) => sha({ layers: seed.layers.map(l => [l.address, l.plan]), imports: seed.imports, decide: seed.decide })

/** What each destination would send once the family is on the plan, next to where its photos come from today. Writes nothing. */
export async function previewMediaSwitch(productId: string) {
  const seed = await buildMediaSeed(productId)
  if (seed.switched) return { rootId: seed.rootId, switched: true as const }
  const assets = new Map<string, MediaAsset>([
    ...seed.library.map(a => [a.id, { id: a.id, url: a.url, mediaType: a.mediaType, width: a.width, height: a.height, mimeType: a.mimeType, fileSize: a.fileSize, languageTag: a.languageTag, versionGroupId: a.versionGroupId, label: a.label }] as const),
    ...seed.imports.map(i => [i.id, { id: i.id, url: i.url, mediaType: 'IMAGE', width: null, height: null, mimeType: null, fileSize: null, languageTag: 'zxx', versionGroupId: null, label: decodeURIComponent(i.url.split('/').pop()?.split('?')[0] ?? 'Photo') }] as const),
  ])
  const byKey = new Map(seed.layers.map(l => [mediaLayerKey({ ...l.address }), l]))
  const shared = byKey.get('SHARED')!
  const destinations = seed.destinations.filter(d => d.targetable).map(d => {
    const own = byKey.get(d.key)
    const stack: MediaPlanStack = { shared: shared.plan, channel: null, listing: own?.plan ?? null }
    const layout = projectMediaDestination({ stack, family: seed.fam.family, axes: seed.fam.axes, assets, target: d, mainLanguage: seed.mainLanguage })
    const checks = [...new Map(layout.checks.map(c => [`${c.severity}|${c.message}`, c])).values()]
    return { key: d.key, channel: d.channel, marketplace: d.marketplace, markets: d.markets, accountLabel: d.accountLabel, alias: d.alias,
      source: own ? `${own.source} (${own.label})` : `${shared.source} (Shared)`, layout, checks }
  })
  // Old → new, for the person who decides: which place, which sizes, the photos of today and the ones it would get.
  const { variants, valueLabels, defaultAxis } = seed.fam.family
  const who = (change: PhotoChange) => {
    if (change.product) return valueLabels[change.product] ?? change.product
    if (!change.productIds) return null
    const of = variants.filter(v => change.productIds!.includes(v.productId))
    if (of.length === variants.length) return null
    const values = unique(of.map(v => (defaultAxis && v.values[defaultAxis]) || ''))
    const whole = values.every(value => value && variants.every(v => v.values[defaultAxis!] !== value || of.includes(v)))
    return whole ? values.map(v => valueLabels[v] ?? v).join(', ') : `${of.slice(0, 3).map(v => v.sku).join(', ')}${of.length > 3 ? ` +${of.length - 3}` : ''}`
  }
  const decide = seed.decide.map(place => ({ key: place.key, stops: place.stops, notes: place.notes,
    changes: place.changes.map(c => ({ market: c.market, who: who(c), whole: !c.productIds && !c.product, kind: c.kind, before: c.before, after: c.after })) }))
  for (const url of decide.flatMap(p => p.changes.flatMap(c => [...c.before, ...c.after]))) if (!assets.has(url)) assets.set(url, { id: url, url, mediaType: 'IMAGE', width: null, height: null, mimeType: null, fileSize: null, languageTag: 'zxx', versionGroupId: null, label: 'Photo' })
  const undone = await prisma.mediaPlanMove.count({ where: { productId: seed.rootId, state: 'UNDONE' } }) > 0
  // What a person asks before the move: is every photo in a place? A picture on several SKUs counts once.
  const placed = new Set(seed.layers.flatMap(l => planAssetIds(l.plan)))
  const cards = libraryEntries(seed.library, seed.rootId, placed)
  const unplaced = cards.filter(c => ![c.id, ...c.copies].some(id => placed.has(id)))
  const numbers = { photos: cards.filter(c => c.mediaType === 'IMAGE').length, videos: cards.filter(c => c.mediaType === 'VIDEO').length, added: seed.imports.length,
    placed: cards.length - unplaced.length, notPlaced: unplaced.filter(c => c.mediaType === 'IMAGE').length, layers: seed.layers.length, places: destinations.length,
    placesWithProblem: destinations.filter(d => d.checks.some(c => c.severity === 'error')).length }
  return { rootId: seed.rootId, switched: false as const, revision: revisionOf(seed), sharedSource: shared.source, numbers,
    notPlaced: unplaced.map(c => ({ id: c.id, label: c.label, url: c.url, mediaType: c.mediaType })),
    layers: seed.layers.map(l => ({ key: mediaLayerKey({ ...l.address }), label: l.label, source: l.source, plan: l.plan })),
    imports: seed.imports.length, report: seed.report,
    /** Places the move would change (a person decides); `undone`: a person put this family back, so it does not start again by itself. */
    decide, undone, destinations, assets: Object.fromEntries(assets) }
}

/** A photo URL as a library photo of the family: reused by URL or by exact bytes, otherwise added (the URL is kept). */
async function importLibraryUrl(rootId: string, familyIds: string[], url: string): Promise<string> {
  const byUrl = await prisma.productImage.findFirst({ where: { productId: { in: familyIds }, url }, select: { id: true } })
  if (byUrl) return byUrl.id
  const { buffer } = await fetchCatalogSource(url).catch(error => { throw new WorkspaceScopeError(`A photo could not be downloaded for the library (${url}): ${(error as Error).message}. Nothing was switched.`, 422) })
  const contentHash = sha256Buffer(buffer)
  const same = await prisma.productImage.findFirst({ where: { productId: { in: familyIds }, contentHash }, select: { id: true } })
  if (same) return same.id
  const meta = await sharp(buffer, { limitInputPixels: 64_000_000 }).metadata()
  const last = await prisma.productImage.findFirst({ where: { productId: rootId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } })
  const mime: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', tiff: 'image/tiff' }
  const created = await prisma.productImage.create({ data: { productId: rootId, url, type: 'ALT', sortOrder: (last?.sortOrder ?? -1) + 1, contentHash,
    perceptualHash: await aHashBuffer(buffer), dhash256: await dHash256Buffer(buffer), width: meta.width ?? null, height: meta.height ?? null,
    mimeType: meta.format ? mime[meta.format] ?? null : null, fileSize: buffer.length } })
  return created.id
}

/** Put the family on the plan: import the photos the seed needs, then write every layer in one transaction. */
export async function switchToMediaPlan(productId: string, input: { revision: string }, actorId: string | null) {
  const seed = await buildMediaSeed(productId)
  if (seed.switched) throw new WorkspaceScopeError('This product already uses the photo plan.', 409)
  if (revisionOf(seed) !== input.revision) throw new WorkspaceScopeError('The photos changed since the preview. Review the preview again.', 409)
  const familyIds = [seed.rootId, ...seed.fam.root.children.map(c => c.id)]
  const real = new Map<string, string>()
  for (const { url, id } of seed.imports) real.set(id, await importLibraryUrl(seed.rootId, familyIds, url))
  // An imported URL can turn out to be a photo the library already holds (same bytes): after the swap a set keeps it once.
  const dedupe = (items?: Array<{ assetId: string }>) => items?.filter((item, i) => items.findIndex(other => other.assetId === item.assetId) === i)
  const swap = (plan: MediaPlan): MediaPlan => {
    const swapped = mediaPlanSchema.parse(JSON.parse(JSON.stringify(plan), (key, value) => key === 'assetId' && typeof value === 'string' && real.has(value) ? real.get(value) : value))
    const each = (sets?: Record<string, Array<{ assetId: string }>>) => sets && Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, dedupe(v)!]))
    const sets = { ...swapped.sets, common: dedupe(swapped.sets.common), ...(swapped.sets.values ? { values: each(swapped.sets.values) } : {}), ...(swapped.sets.skus ? { skus: each(swapped.sets.skus) } : {}) }
    if (!sets.common) delete sets.common
    return { ...swapped, sets }
  }
  await prisma.$transaction(async tx => {
    if (await tx.productMediaPlan.count({ where: { productId: seed.rootId, layer: 'SHARED' } })) throw new WorkspaceScopeError('This product already uses the photo plan.', 409)
    for (const layer of seed.layers) await tx.productMediaPlan.create({ data: { productId: seed.rootId, layer: layer.address.layer, channel: layer.address.channel,
      marketplace: layer.address.marketplace, channelConnectionId: layer.address.accountId, aliasKey: layer.address.aliasKey, plan: swap(layer.plan), updatedById: actorId } })
  })
  publishListingEvent({ type: 'product.media.changed', productId: seed.rootId, layer: 'SHARED', ts: Date.now() })
  return { rootId: seed.rootId, layers: seed.layers.length, imported: seed.imports.length, report: seed.report }
}
