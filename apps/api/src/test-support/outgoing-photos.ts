import { resolveMediaCollection } from '@nexus/shared/product-media'
import { amazonSlotsFor, type AmazonMediaLayout, type EbayMediaLayout, type EtsyMediaLayout } from '@nexus/shared/media-plan-channels'
import { resolveShopifyContent } from '@nexus/shared/shopify-content'
import prisma from '../db.js'
import { amazonMediaDestination, desiredAmazonImages, readAmazonMedia } from '../services/images/amazon-media-workspace.service.js'
import { mediaLayoutFor } from '../services/images/media-plan.service.js'
import { isOnMediaPlan } from '../services/images/media-plan-switch.js'
import { ebayVariationPhotoSets, legacyImageUrls, rowHasOwnPhotos } from '../services/pim/ebay-variation-photos.js'
import { publicationImages } from '../services/pim/studio-publication-media.js'
import { contentDestination, readContent } from '../services/shopify/content-workspace.service.js'
import { pictureKeys } from '../services/images/media-library-identity.js'
import { readExcludedListingIds } from '../services/pim/variation-excluded.js'
import { storedVariationValues } from '../services/pim/stored-variation-projection.js'

export const nameOf = (address: string) => address.split('/').pop()!.replace(/\.\w+$/, '')

/** What would go out now, per place and size, by the publishers' own code. Names of photos, in order. */
export async function outgoing(root: string): Promise<Record<string, unknown>> {
  const products = await prisma.product.findMany({ where: { OR: [{ id: root }, { parentId: root }] }, orderBy: { sku: 'asc' }, include: { images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } } })
  const ids = products.map(p => p.id), parent = products.find(p => p.id === root)!, children = products.filter(p => p.id !== root), onPlan = await isOnMediaPlan(root)
  const every = await prisma.channelListing.findMany({ where: { productId: { in: ids } } }), excluded = await readExcludedListingIds(every.map(l => l.id)), all = every.filter(l => !excluded.has(l.id)), out: Record<string, unknown> = {}
  const short = (p: { sku: string; id: string }) => p.id === root ? 'main' : p.sku.startsWith(`${parent.sku}-`) ? p.sku.slice(parent.sku.length + 1) : p.sku
  // One picture that several sizes hold is one picture, whatever row or address a place names.
  const images = products.flatMap(p => p.images), keys = pictureKeys(images), byId = new Map(images.map(i => [i.id, i.url])), first = new Map(images.map(i => [i.url, byId.get(keys.get(i.id)!)!]))
  const nameIn = (address: string) => nameOf(first.get(address) ?? address), names = (urls: readonly string[]) => urls.map(nameIn), axes = parent.variationAxes
  const languages = new Map((await prisma.marketplace.findMany({ select: { channel: true, code: true, language: true, languages: true } })).map(m => [`${m.channel}|${m.code}`, m.languages[0] ?? m.language]))
  const imageUrl = new Map(products.flatMap(p => p.images.map(i => [i.id, i.url] as const)))
  // eBay and Amazon take no video: Publish refuses a gallery with one until it is taken out, so the photos are compared.
  const photosOnly = <P extends { images: Array<{ mediaType: string | null }> }>(p: P) => ({ ...p, images: p.images.filter(i => i.mediaType !== 'VIDEO') })
  for (const place of new Set(all.map(l => `${l.channel}|${l.marketplace}|${l.channelConnectionId}|${l.aliasKey}`))) {
    const [channel, marketplace, accountId, aliasKey] = place.split('|'), listings = all.filter(l => l.channel === channel && l.marketplace === marketplace && l.channelConnectionId === accountId && l.aliasKey === aliasKey)
    const language = languages.get(`${channel}|${marketplace}`) ?? 'it'
    const held = children.filter(c => listings.some(l => l.productId === c.id))
    const facts = { languages: [language], parent: photosOnly(parent), products, listings } as any, at = (p: { id: string }) => listings.find(l => l.productId === p.id)
    const layout = onPlan ? (await mediaLayoutFor({ productId: root, channel: channel as never, marketplace, accountId, aliasKey }))! : null
    if (channel === 'EBAY') {
      if (layout) {
        const l = layout.layout as unknown as EbayMediaLayout
        out[place] = { gallery: names(l.gallery.map(layout.url)), ...Object.fromEntries(held.map(c => [short(c), names(((l.axisName ? l.sets.find(s => s.productIds.includes(c.id))?.items : undefined) ?? l.gallery).map(layout.url))])) }
        continue
      }
      const photos = (p: (typeof products)[number]) => legacyImageUrls(at(p)?.platformAttributes) ?? publicationImages(facts, photosOnly(p) as never)
      const gallery = photos(parent), option = (c: (typeof children)[number]) => storedVariationValues(c, axes) as Record<string, string>
      const chosen = [(at(parent)?.platformAttributes as any)?._imageAxis, parent.imageAxisPreference].find((a): a is string => typeof a === 'string' && !!a.trim()) ?? null
      const sets = ebayVariationPhotoSets({ names: axes, gallery, chosen, rows: held.map(c => ({ sku: c.sku, specifics: option(c), urls: photos(c), own: rowHasOwnPhotos({ listingAttributes: at(c)?.platformAttributes, productContent: c.localizedContent, ownFileCount: c.images.length, locale: language }) })) }).sets
      out[place] = { gallery: names(gallery), ...Object.fromEntries(held.map(c => [short(c), names(sets?.byValue[option(c)[sets.axisName]] ?? gallery)])) }
    } else if (channel === 'AMAZON') {
      const row: Record<string, unknown> = {}, rootRow = at(parent)
      const tool = !layout && (rootRow?.platformAttributes as any)?._amazonMediaWorkspace ? await readAmazonMedia(await amazonMediaDestination({ productId: root, accountId, market: marketplace, listingId: rootRow!.id })) : null
      for (const p of products) {
        const l = at(p)
        if (!l) continue
        const slots: Record<string, string> | null = layout ? Object.fromEntries(Object.entries(amazonSlotsFor(layout.layout as unknown as AmazonMediaLayout, p.id) ?? {}).map(([slot, id]) => [slot, layout.url(id!)])) : tool ? desiredAmazonImages(tool, l.id).desired : null
        if (slots) { const { SWCH, ...rest } = slots; row[short(p)] = { photos: names(['MAIN', ...Array.from({ length: 8 }, (_, i) => `PT0${i + 1}`)].flatMap(code => rest[code] ? [rest[code]] : [])), swatch: SWCH ? nameIn(SWCH) : null } }
        // A live size without a list of its own: Nexus sends no photo (studio-publication-amazon.ts), so there is nothing to keep.
        else row[short(p)] = l.externalListingId && !(l.platformAttributes as any)?._productMediaLocales ? 'nothing sent' : { photos: names(publicationImages(facts, photosOnly(p) as never)), swatch: null }
      }
      out[place] = row
    } else if (channel === 'SHOPIFY') {
      const destination = await contentDestination(root, { accountId, market: marketplace, ...(aliasKey ? { listingId: aliasKey } : {}) })
      const read = await readContent(prisma as never, destination, [{ locale: 'it', primary: true, published: true }] as never)
      out[place] = Object.fromEntries([['main', resolveShopifyContent(read.draft, null)] as const, ...read.variants.filter(v => v.id !== root).map(v => [short(products.find(p => p.id === v.id)!), resolveShopifyContent(read.draft, v)] as const)]
        .map(([key, r]) => [key, { photos: names(r.assetIds.map(id => imageUrl.get(id)!)), first: r.featuredId ? nameIn(imageUrl.get(r.featuredId)!) : null }]))
    } else {
      // Nexus sends Etsy nothing off the plan; a list saved for the Etsy listing is what that listing shows in the sheet.
      const own = (at(parent)?.platformAttributes as any)?._productMediaLocales
      out[place] = layout ? names((layout.layout as unknown as EtsyMediaLayout).images.map(layout.url)) : !own ? 'nothing sent'
        : names(resolveMediaCollection({ locale: language, own, shared: parent.localizedContent, ownIds: [], parentIds: [] }).collection.items.map(i => imageUrl.get(i.assetId)!))
    }
  }
  return out
}
/** Where nothing is sent before, nothing is compared. */
export const sentBefore = (before: any, after: any): any => before === 'nothing sent' ? before : before && typeof before === 'object' && !Array.isArray(before) ? Object.fromEntries(Object.entries(before).map(([k, v]) => [k, sentBefore(v, after?.[k])])) : after
