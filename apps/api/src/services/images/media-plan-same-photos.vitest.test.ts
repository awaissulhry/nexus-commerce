import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

/**
 * The one rule of the move to the photo plan (2026-12-25): what each channel, market, listing and size would get right after
 * the move is exactly what it would get right before: the same photos, order, main photo, swatches, own lists. Each product
 * shape is really moved, and the lists that would go out are read with the publishers' own code on both sides:
 * eBay `publicationImages` + `ebayVariationPhotoSets`, Amazon `desiredAmazonImages` / `publicationImages`, Shopify the content
 * document (`readContent` → `resolveShopifyContent`), Etsy the listing's own list. Where a shape cannot be kept, the move
 * leaves it alone and names the place, old → new. PGlite, real schema; no channel is called.
 */
const state = vi.hoisted(() => ({ db: null as any, web: 0 }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../pim/catalog-source-fetch.js', () => ({ fetchCatalogSource: async (url: string) => ({ buffer: await sharp({ create: { width: 800, height: 800, channels: 3,
  background: '#' + [...url].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(6, '0').slice(-6) } }).png().toBuffer() }) }))
vi.mock('../pim/channel-specs/shopify.js', async importOriginal => ({ ...await importOriginal<object>(), readShopifyMappingSchema: async () => ({ locales: [{ locale: 'it', primary: true, published: true }], definitions: [], native: null }) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { resolveMediaCollection } from '@nexus/shared/product-media'
import { amazonSlotsFor, type AmazonMediaLayout, type EbayMediaLayout, type EtsyMediaLayout } from '@nexus/shared/media-plan-channels'
import { resolveShopifyContent } from '@nexus/shared/shopify-content'
import { ebayVariationPhotoSets, legacyImageUrls, rowHasOwnPhotos } from '../pim/ebay-variation-photos.js'
import { publicationImages } from '../pim/studio-publication-media.js'
import { contentDestination, readContent } from '../shopify/content-workspace.service.js'
import { amazonMediaDestination, desiredAmazonImages, readAmazonMedia } from './amazon-media-workspace.service.js'
import { mediaLayoutFor } from './media-plan.service.js'
import { isOnMediaPlan } from './media-plan-switch.js'
import { previewMediaSwitch } from './media-plan-seed.service.js'
import { runPlanMove, startMediaPlan, undoPlanMove } from './media-plan-move.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const url = (name: string) => `https://cdn.example/${name}.jpg`
const nameOf = (address: string) => address.split('/').pop()!.replace(/\.\w+$/, '')
const list = (ids: string[]) => ({ _productMedia: { version: 1, items: ids.map(assetId => ({ assetId })) } })
const accounts: Record<string, string> = {}
const SIZES = [['N48', 'Nero', '48'], ['N50', 'Nero', '50'], ['G48', 'Giallo', '48']] as const

beforeAll(() => scoped(async () => {
  vi.stubGlobal('fetch', async () => { state.web++; throw new Error('a channel was called') })
  for (const [channel, code, language] of [['EBAY', 'IT', 'it'], ['EBAY', 'DE', 'de'], ['AMAZON', 'IT', 'it'], ['AMAZON', 'DE', 'de'], ['SHOPIFY', 'GLOBAL', 'it'], ['ETSY', 'GLOBAL', 'it']])
    await prisma.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language, languages: [language], marketplaceId: channel === 'AMAZON' ? `A-${code}` : null } as never })
  const group = await prisma.attributeGroup.create({ data: { code: 'variation', label: 'Variation' } as never })
  for (const [code, label, options] of [['color', 'Colore', [['black', 'Nero'], ['yellow', 'Giallo']]], ['size', 'Taglia', [['48', '48'], ['50', '50']]]] as const) {
    const attribute = await prisma.customAttribute.create({ data: { code, label, groupId: group.id, type: 'select', semanticKey: code } as never })
    for (const [i, [option, text]] of options.entries()) await prisma.attributeOption.create({ data: { attributeId: attribute.id, code: option, label: text, synonyms: [], sortOrder: i } as never })
  }
  for (const channelType of ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']) accounts[channelType] = (await prisma.channelConnection.create({ data: { channelType, accountLabel: `Test ${channelType}`, isActive: true, externalAccountId: `${channelType}-1`, authStatus: 'connected', managedBy: 'oauth', region: channelType === 'SHOPIFY' ? 'test-shop' : 'EU' } as never })).id
}), 120_000)
afterAll(async () => { vi.unstubAllGlobals(); await state.db?.close() })

type At = 'AMAZON:IT' | 'AMAZON:DE' | 'EBAY:IT' | 'EBAY:DE' | 'SHOPIFY:GLOBAL' | 'ETSY:GLOBAL'
interface Shape {
  /** Photo names per product: `main`, `N48`, `N50`, `G48`; `v-…` is a video. */
  photos: Partial<Record<'main' | typeof SIZES[number][0], string[]>>
  single?: true; places?: At[]; draft?: At[]; photo?: Record<string, Record<string, unknown>>
  /** After the photos: what the older pages saved. `id(name)` = the photo's row. */
  saved?: (tool: { root: string; id(name: string): string; put(product: string, at: At, attributes: Record<string, unknown>): Promise<void>; listing(product: string, at: At): Promise<{ id: string }> }) => Promise<unknown>
}
let made = 0
async function make(shape: Shape) {
  const sku = `SHAPE${++made}`, places = shape.places ?? ['AMAZON:IT', 'AMAZON:DE', 'EBAY:IT', 'SHOPIFY:GLOBAL', 'ETSY:GLOBAL']
  const root = (await prisma.product.create({ data: { sku, name: sku, basePrice: 10, ...(shape.single ? {} : { isParent: true, variationAxes: ['Colore', 'Taglia'], variationAxisCodes: ['color', 'size'] }) } as never })).id
  const of: Record<string, string> = { main: root }
  if (!shape.single) for (const [key, colour, size] of SIZES) of[key] = (await prisma.product.create({ data: { sku: `${sku}-${key}`, name: `${sku}-${key}`, basePrice: 10, parentId: root, categoryAttributes: { variations: { Colore: colour, Taglia: size } } } as never })).id
  const ids = new Map<string, string>()
  for (const [key, names] of Object.entries(shape.photos)) for (const [sortOrder, name] of names.entries()) {
    const video = name.startsWith('v-')
    const id = (await prisma.productImage.create({ data: { productId: of[key], url: video ? `https://cdn.example/${sku}-${name}.mp4` : url(`${sku}-${name}`), alt: `${name}.jpg`, type: 'ALT', sortOrder, width: 1600, height: 1600, mediaType: video ? 'VIDEO' : 'IMAGE', mimeType: 'image/jpeg', ...shape.photo?.[name] } as never })).id
    if (!ids.has(name)) ids.set(name, id)
  }
  let n = 0
  for (const [product, productId] of Object.entries(of)) for (const at of places) {
    const [channel, marketplace] = at.split(':'); n++
    const live = !shape.draft?.includes(at)
    await prisma.channelListing.create({ data: { productId, channel, marketplace, channelMarket: `${channel}_${marketplace}`, region: marketplace, channelConnectionId: accounts[channel], listingStatus: live ? 'ACTIVE' : 'DRAFT', isPublished: live,
      ...(live ? { externalListingId: channel === 'AMAZON' ? `B0${sku}${product}` : `${700000 + made * 100 + marketplace.charCodeAt(0)}` } : {}), platformAttributes: channel === 'SHOPIFY' && product !== 'main' ? { variantId: String(9000 + made * 100 + n) } : {} } as never })
  }
  const where = (product: string, at: At) => { const [channel, marketplace] = at.split(':'); return { productId: of[product], channel, marketplace } }
  await shape.saved?.({ root, id: name => ids.get(name)!, listing: (product, at) => prisma.channelListing.findFirstOrThrow({ where: where(product, at), select: { id: true } }),
    put: async (product, at, attributes) => { const row = await prisma.channelListing.findFirstOrThrow({ where: where(product, at) }); await prisma.channelListing.update({ where: { id: row.id }, data: { platformAttributes: { ...(row.platformAttributes as object), ...attributes } } as never }) } })
  return root
}

/** What would go out now, per place and size, by the publishers' own code. Names of photos, in order. */
async function outgoing(root: string): Promise<Record<string, unknown>> {
  const products = await prisma.product.findMany({ where: { OR: [{ id: root }, { parentId: root }] }, orderBy: { sku: 'asc' }, include: { images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } } })
  const ids = products.map(p => p.id), parent = products.find(p => p.id === root)!, children = products.filter(p => p.id !== root), onPlan = await isOnMediaPlan(root)
  const all = await prisma.channelListing.findMany({ where: { productId: { in: ids } } }), out: Record<string, unknown> = {}
  const short = (p: { sku: string; id: string }) => p.id === root ? 'main' : p.sku.split('-').pop()!, names = (urls: readonly string[]) => urls.map(nameOf)
  const imageUrl = new Map(products.flatMap(p => p.images.map(i => [i.id, i.url] as const)))
  // eBay and Amazon take no video: Publish refuses a gallery with one until it is taken out, so the photos are compared.
  const photosOnly = <P extends { images: Array<{ mediaType: string | null }> }>(p: P) => ({ ...p, images: p.images.filter(i => i.mediaType !== 'VIDEO') })
  for (const place of new Set(all.map(l => `${l.channel}|${l.marketplace}`))) {
    const [channel, marketplace] = place.split('|'), listings = all.filter(l => l.channel === channel && l.marketplace === marketplace)
    const language = marketplace === 'DE' ? 'de' : 'it', accountId = accounts[channel]
    const facts = { languages: [language], parent: photosOnly(parent), products, listings } as any, at = (p: { id: string }) => listings.find(l => l.productId === p.id)
    const layout = onPlan ? (await mediaLayoutFor({ productId: root, channel: channel as never, marketplace, accountId }))! : null
    if (channel === 'EBAY') {
      if (layout) {
        const l = layout.layout as unknown as EbayMediaLayout
        out[place] = { gallery: names(l.gallery.map(layout.url)), ...Object.fromEntries(children.map(c => [short(c), names(((l.axisName ? l.sets.find(s => s.productIds.includes(c.id))?.items : undefined) ?? l.gallery).map(layout.url))])) }
        continue
      }
      const photos = (p: (typeof products)[number]) => legacyImageUrls(at(p)?.platformAttributes) ?? publicationImages(facts, photosOnly(p) as never)
      const gallery = photos(parent), option = (c: (typeof children)[number]) => (c.categoryAttributes as any).variations as Record<string, string>
      const sets = ebayVariationPhotoSets({ names: ['Colore', 'Taglia'], gallery, chosen: null, rows: children.map(c => ({ sku: c.sku, specifics: option(c), urls: photos(c), own: rowHasOwnPhotos({ listingAttributes: at(c)?.platformAttributes, productContent: c.localizedContent, ownFileCount: c.images.length, locale: language }) })) }).sets
      out[place] = { gallery: names(gallery), ...Object.fromEntries(children.map(c => [short(c), names(sets?.byValue[option(c)[sets.axisName]] ?? gallery)])) }
    } else if (channel === 'AMAZON') {
      const row: Record<string, unknown> = {}, rootRow = at(parent)
      const tool = !layout && (rootRow?.platformAttributes as any)?._amazonMediaWorkspace ? await readAmazonMedia(await amazonMediaDestination({ productId: root, accountId, market: marketplace, listingId: rootRow!.id })) : null
      for (const p of products) {
        const l = at(p)!
        const slots: Record<string, string> | null = layout ? Object.fromEntries(Object.entries(amazonSlotsFor(layout.layout as unknown as AmazonMediaLayout, p.id) ?? {}).map(([slot, id]) => [slot, layout.url(id!)])) : tool ? desiredAmazonImages(tool, l.id).desired : null
        if (slots) { const { SWCH, ...rest } = slots; row[short(p)] = { photos: names(['MAIN', ...Array.from({ length: 8 }, (_, i) => `PT0${i + 1}`)].flatMap(code => rest[code] ? [rest[code]] : [])), swatch: SWCH ? nameOf(SWCH) : null } }
        // A live size without a list of its own: Nexus sends no photo (studio-publication-amazon.ts), so there is nothing to keep.
        else row[short(p)] = l.externalListingId && !(l.platformAttributes as any)?._productMediaLocales ? 'nothing sent' : { photos: names(publicationImages(facts, photosOnly(p) as never)), swatch: null }
      }
      out[place] = row
    } else if (channel === 'SHOPIFY') {
      const destination = await contentDestination(root, { accountId, market: marketplace })
      const read = await readContent(prisma as never, destination, [{ locale: 'it', primary: true, published: true }] as never)
      out[place] = Object.fromEntries([['main', resolveShopifyContent(read.draft, null)] as const, ...read.variants.filter(v => v.id !== root).map(v => [short(products.find(p => p.id === v.id)!), resolveShopifyContent(read.draft, v)] as const)]
        .map(([key, r]) => [key, { photos: names(r.assetIds.map(id => imageUrl.get(id)!)), first: r.featuredId ? nameOf(imageUrl.get(r.featuredId)!) : null }]))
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
const known = (before: any, after: any): any => before === 'nothing sent' ? before : before && typeof before === 'object' && !Array.isArray(before) ? Object.fromEntries(Object.entries(before).map(([k, v]) => [k, known(v, after?.[k])])) : after

const toolGallery = (id: (name: string) => string, common: Record<string, string>, items: Record<string, Record<string, string>>) => {
  const slots = (names: Record<string, string>) => Object.fromEntries(Object.entries(names).map(([slot, name]) => [slot, { assetId: `product:${id(name)}`, language: 'und' }]))
  return { _amazonMediaWorkspace: { version: 1, assets: [], draft: { common: slots(common), items: Object.fromEntries(Object.entries(items).map(([row, names]) => [row, slots(names)])) } } }
}

/** Shapes that move by themselves: the same lists before and after, at every place. */
const KEPT: Record<string, Shape> = {
  'all photos on the main product, each with a colour in its name': { photos: { main: ['nero-1', 'giallo-1', 'nero-2', 'giallo-2'] } },
  'the same, not on Amazon and Shopify yet': { photos: { main: ['nero-1', 'giallo-1', 'nero-2'] }, draft: ['AMAZON:IT', 'AMAZON:DE', 'SHOPIFY:GLOBAL'] },
  'photos without a colour': { photos: { main: ['front', 'back', 'chart'] }, draft: ['AMAZON:IT'] },
  'photos only on the sizes': { photos: { N48: ['a1', 'a2'], N50: ['a1', 'a2'], G48: ['b1'] }, draft: ['AMAZON:IT'], places: ['AMAZON:IT', 'SHOPIFY:GLOBAL'] },
  'the main product and the sizes have photos of their own': { photos: { main: ['cover', 'chart', 'a1'], N48: ['a1', 'a2'], N50: ['a1', 'a2'], G48: ['b1'] }, draft: ['AMAZON:IT', 'AMAZON:DE'] },
  'two sizes of one colour show different photos': { photos: { main: ['cover'], N48: ['a1'], N50: ['a2'], G48: ['b1'] }, draft: ['AMAZON:IT'] },
  'one size only': { photos: { main: ['front', 'back'] }, single: true, draft: ['AMAZON:DE'] },
  'a video among the photos': { photos: { main: ['front', 'v-clip', 'back'] } },
  'no photo at all': { photos: {} },
  'a saved Shared list: fewer photos, another order': { photos: { main: ['p1', 'p2', 'p3'] }, draft: ['AMAZON:IT'], saved: ({ root, id }) => prisma.product.update({ where: { id: root }, data: { localizedContent: { und: list([id('p3'), id('p1')]) } } as never }) },
  'swatches and photos of the older Amazon photo tool': { photos: { main: ['nero-1', 'nero-2', 'giallo-1', 'dot-n', 'dot-g', 'safe'] }, saved: async t => {
    for (const at of ['AMAZON:IT', 'AMAZON:DE'] as const) {
      const items: Record<string, Record<string, string>> = {}
      for (const [key, colour] of SIZES) items[(await t.listing(key, at)).id] = colour === 'Nero' ? { MAIN: 'nero-2', PT01: 'nero-1', SWCH: 'dot-n' } : { MAIN: 'giallo-1', SWCH: 'dot-g' }
      await t.put('main', at, toolGallery(t.id, { MAIN: 'nero-1', PS01: 'safe' }, items))
    } } },
  'own list on Shopify': { photos: { main: ['s1', 's2', 's3'] }, saved: t => t.put('main', 'SHOPIFY:GLOBAL', { _productMediaLocales: { it: list([t.id('s3'), t.id('s1')]) } }) },
  'own list on Shopify, with a video, and one photo of its own for a size': { photos: { main: ['s1', 's2', 's3', 'v-clip'] }, saved: async t => {
    await t.put('main', 'SHOPIFY:GLOBAL', { _productMediaLocales: { und: list([t.id('s3'), t.id('v-clip'), t.id('s1')]) } }); await t.put('G48', 'SHOPIFY:GLOBAL', { _productMediaLocales: { it: list([t.id('s2')]) } }) } },
  'own lists on Amazon': { photos: { main: ['p1', 'p2', 'p3'] }, saved: async t => { for (const at of ['AMAZON:IT', 'AMAZON:DE'] as const) for (const key of ['main', 'N48', 'N50', 'G48']) await t.put(key, at, { _productMediaLocales: { und: list(key === 'G48' ? [t.id('p3')] : [t.id('p2'), t.id('p1')]) } }) } },
  'own list on Etsy': { photos: { main: ['nero-1', 'giallo-1', 'e3'] }, saved: t => t.put('main', 'ETSY:GLOBAL', { _productMediaLocales: { it: list([t.id('e3'), t.id('nero-1')]) } }) },
  'own list of one eBay market, and of one colour there': { photos: { main: ['nero-1', 'giallo-1', 'e3'] }, places: ['EBAY:IT', 'EBAY:DE', 'SHOPIFY:GLOBAL'], saved: async t => {
    await t.put('main', 'EBAY:DE', { _productMediaLocales: { de: list([t.id('e3')]) } }); await t.put('G48', 'EBAY:DE', { _productMediaLocales: { de: list([t.id('giallo-1')]) } }) } },
  'an old Image URLs list with an address the library does not hold': { photos: { main: ['nero-1', 'giallo-1'] }, saved: t => t.put('main', 'EBAY:IT', { imageUrls: [url('outside'), url(`SHAPE${made}-nero-1`)] }) },
}
/** Shapes that no plan can keep: the move leaves them, and the preview names the place with the old and the new photos. */
const ASKED: Record<string, Shape & { place: RegExp; before?: string[] }> = {
  'Amazon markets with different own lists (one set serves all markets)': { photos: { main: ['p1', 'p2'] }, place: /^LISTING:AMAZON/, before: ['p2'], saved: async t => {
    for (const key of ['N48', 'N50', 'G48']) { await t.put(key, 'AMAZON:IT', { _productMediaLocales: { und: list([t.id('p1')]) } }); await t.put(key, 'AMAZON:DE', { _productMediaLocales: { und: list([t.id('p2')]) } }) } } },
  'a size on Shopify with a list of several photos': { photos: { main: ['p1', 'p2', 'p3'] }, place: /^LISTING:SHOPIFY/, before: ['p2', 'p3'], saved: t => t.put('G48', 'SHOPIFY:GLOBAL', { _productMediaLocales: { it: list([t.id('p2'), t.id('p3')]) } }) },
  'photos arranged on the older eBay photo page': { photos: { main: ['p1', 'p2'] }, place: /^LISTING:EBAY/, before: ['p1', 'p2'], saved: t => prisma.listingImage.create({ data: { productId: t.root, platform: 'EBAY', scope: 'PLATFORM', role: 'GALLERY', url: url(`SHAPE${made}-p2`), position: 0 } as never }) },
  'a photo that is too small for eBay': { photos: { main: ['p1', 'p2'] }, photo: { p2: { width: 300, height: 200 } }, places: ['EBAY:IT'], place: /^LISTING:EBAY/ },
}

describe('the move to the photo plan: every place and size gets after it what it got before', () => {
  for (const [name, shape] of Object.entries(KEPT)) it(name, () => scoped(async () => {
    const root = await make(shape), before = await outgoing(root)
    const preview = await previewMediaSwitch(root) as any
    expect(preview.decide).toEqual([])
    await startMediaPlan(root, { revision: preview.revision }, null)
    expect(await isOnMediaPlan(root)).toBe(true)
    expect(known(before, await outgoing(root))).toEqual(before)
    // And the way back gives the same lists again; a family that a person put back does not start by itself.
    await undoPlanMove(root)
    expect(await outgoing(root)).toEqual(before)
    expect((await previewMediaSwitch(root) as any).undone).toBe(true)
  }))
  for (const [name, shape] of Object.entries(ASKED)) it(`${name}: not moved, a person decides`, () => scoped(async () => {
    const root = await make(shape), before = await outgoing(root)
    const preview = await previewMediaSwitch(root) as any
    expect(preview.decide.map((p: any) => p.key)).toEqual([expect.stringMatching(shape.place)])
    const [place] = preview.decide
    if (shape.before) expect(place.changes.map((c: any) => c.before.map((id: string) => nameOf(preview.assets[id].url).replace(/^SHAPE\d+-/, '')))).toContainEqual(shape.before)
    else expect(place.stops.join()).toMatch(/px/)
    const run = await runPlanMove({ ids: [root] })
    expect(run).toMatchObject({ moved: 0, failed: 1 }); expect(run.rows[0].error).toMatch(/other photos than today/)
    expect(await isOnMediaPlan(root)).toBe(false)
    expect(await outgoing(root)).toEqual(before)
  }))
  it('called no channel', () => expect(state.web).toBe(0))
})
