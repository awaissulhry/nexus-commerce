import type { AmazonMediaLayout, EbayMediaLayout, EtsyMediaLayout, ShopifyMediaLayout } from '@nexus/shared/media-plan-channels'
import { AMAZON_SLOTS } from '@nexus/shared/media-plan-channels'
import type { Destination, MediaContext } from './media-plan.service.js'
import { setLabels } from './photo-use.service.js'

/**
 * Images server (2026-12-24) — what one place shall show, as rows and slots: the one shape for the board, "On sale now" and
 * the send. Amazon: a row per SKU (Amazon keeps photos per ASIN); eBay: the gallery and a row per colour; Shopify and Etsy:
 * the gallery, and on Shopify each variant's own photo.
 */
export interface PlaceRow { row: string; label: string; productId: string | null; sku: string | null; /** The row's value of the picture axis (`color:black`), to show the sizes of one colour together. */ value: string | null
  slots: Array<{ slot: string; assetId: string }> }

const numbered = (ids: readonly string[]) => ids.map((assetId, i) => ({ slot: String(i + 1), assetId }))

export function placeRows(ctx: Pick<MediaContext, 'family' | 'root'>, d: Pick<Destination, 'channel'>, layout: unknown): PlaceRow[] {
  const label = setLabels(ctx.family), variant = (id: string) => ctx.family.variants.find(v => v.productId === id)
  const valueOf = (id: string) => (ctx.family.defaultAxis ? variant(id)?.values[ctx.family.defaultAxis] : undefined) ?? null
  if (d.channel === 'AMAZON') {
    const l = layout as AmazonMediaLayout
    return [...(l.parent ? [l.parent] : []), ...l.items].map(item => ({ row: item.productId === ctx.root.id ? 'common' : `sku:${item.productId}`, label: item.productId === ctx.root.id ? ctx.root.sku : item.sku, productId: item.productId,
      sku: item.productId === ctx.root.id ? ctx.root.sku : item.sku, value: valueOf(item.productId), slots: [...AMAZON_SLOTS, 'SWCH' as const].flatMap(slot => item.slots[slot] ? [{ slot, assetId: item.slots[slot]! }] : []) }))
  }
  if (d.channel === 'EBAY') {
    const l = layout as EbayMediaLayout
    return [{ row: 'common', label: 'Common', productId: null, sku: null, value: null, slots: numbered(l.gallery) },
      ...l.sets.map(set => ({ row: `value:${set.valueKey}`, label: label(`value:${set.valueKey}`), productId: null, sku: null, value: set.valueKey, slots: numbered(set.items) }))]
  }
  if (d.channel === 'SHOPIFY') {
    const l = layout as ShopifyMediaLayout
    // Each colour its own product: their galleries are the place. Else one gallery, and a photo per variant.
    if (l.products?.length) return l.products.filter(p => p.managed).map(p => ({ row: `value:${p.valueKey}`, label: p.label, productId: null, sku: null, value: p.valueKey, slots: numbered(p.media) }))
    return [{ row: 'gallery', label: 'Gallery', productId: null, sku: null, value: null, slots: numbered(l.media) },
      ...Object.entries(l.variantImages).flatMap(([id, assetId]) => assetId ? [{ row: `sku:${id}`, label: variant(id)?.sku ?? id, productId: id, sku: variant(id)?.sku ?? null, value: valueOf(id), slots: [{ slot: 'Variant', assetId }] }] : [])]
  }
  return [{ row: 'gallery', label: 'Gallery', productId: null, sku: null, value: null, slots: numbered((layout as EtsyMediaLayout).images) }]
}
