import { AMAZON_SLOTS } from '@nexus/shared/media-plan-channels'

import { valueLabel, viewAxis, viewStack, type MediaRead } from './model'
import { serverSlot, viewOf, type PlaceLayout, type SaleRow } from './places'

/** "What buyers see" (2026-12-24): the galleries a buyer can get at one place, in the order of the channel. Pure. */
export interface BuyerView { id: string; label: string; photos: string[]; note: string | null }

export function buyerViews(read: MediaRead, at: PlaceLayout): BuyerView[] {
  const { layout } = at
  if ('items' in layout) {
    const axis = viewAxis(read, viewStack(read, viewOf(at.at))).axis
    // Sizes that get the same photos are one gallery; one that differs is one of its own.
    const groups = new Map<string, { label: string; photos: string[]; skus: string[] }>()
    for (const item of layout.items) {
      const photos = AMAZON_SLOTS.flatMap(slot => item.slots[slot] ?? []), value = axis ? read.family.variants.find(v => v.productId === item.productId)?.values[axis] : undefined, key = `${value ?? ''}|${photos.join('|')}`
      groups.set(key, { label: value ? valueLabel(read, value) : item.sku, photos, skus: [...(groups.get(key)?.skus ?? []), item.sku] })
    }
    if (!layout.items.length && layout.parent) groups.set('one', { label: 'Photos', photos: AMAZON_SLOTS.flatMap(slot => layout.parent!.slots[slot] ?? []), skus: [layout.parent.sku] })
    const list = [...groups.entries()], times = (label: string) => list.filter(([, g]) => g.label === label)
    return list.filter(([, g]) => g.photos.length).map(([id, g]) => {
      const same = times(g.label), most = same.reduce((a, b) => b[1].skus.length > a[1].skus.length ? b : a)
      return { id, label: same.length > 1 && most[0] !== id ? `${g.label} · ${g.skus.length === 1 ? g.skus[0] : `${g.skus.length} SKUs`}` : g.label, photos: g.photos, note: null }
    })
  }
  if ('gallery' in layout) return [
    ...(layout.gallery.length ? [{ id: 'common', label: 'The listing', photos: layout.gallery, note: 'The first one is the photo in the search.' }] : []),
    ...layout.sets.filter(x => x.items.length).map(x => ({ id: x.valueKey, label: x.value, photos: x.items, note: layout.axisName ? `A buyer who picks ${layout.axisName} ${x.value} sees these.` : null })),
  ]
  if ('media' in layout) {
    if (layout.products?.length) return layout.products.map(p => ({ id: p.valueKey, label: p.label, photos: p.media, note: p.managed ? 'This colour is a product of its own in the shop.' : 'This colour has no photos of its own here, so the shop keeps the photos it has.' }))
    const chosen = Object.entries(layout.variantImages).flatMap(([id, photo]) => photo ? [{ photo, sku: read.family.variants.find(v => v.productId === id)?.sku ?? id }] : [])
    return [...(layout.media.length ? [{ id: 'gallery', label: 'The gallery', photos: layout.media, note: null }] : []), ...(chosen.length ? [{ id: 'variants', label: 'Chosen variant', photos: [...new Set(chosen.map(c => c.photo))], note: 'The photo the shop jumps to when a buyer picks a variant.' }] : [])]
  }
  return layout.images.length ? [{ id: 'gallery', label: 'The gallery', photos: layout.images, note: layout.variationImages.length ? `Photos of the options: ${layout.variationImages.map(v => v.value).join(', ')}.` : null }] : []
}

/** My photo in the slot of a row "on sale", when it is the same: a press opens it. */
export function photoInSlot(at: PlaceLayout, row: Pick<SaleRow, 'id' | 'members'>, index: number): string | null {
  const { layout } = at, slot = serverSlot(at.d.channel, index)
  if ('items' in layout) { const item = row.id === 'common' ? layout.parent : layout.items.find(i => row.members.includes(`sku:${i.productId}`)); return item?.slots[slot as 'MAIN'] ?? null }
  if ('gallery' in layout) return (row.id === 'common' ? layout.gallery : layout.sets.find(x => `value:${x.valueKey}` === row.id)?.items ?? [])[index] ?? null
  if ('media' in layout) return (row.id === 'gallery' ? layout.media : layout.products?.find(p => `value:${p.valueKey}` === row.id)?.media ?? [])[index] ?? null
  return layout.images[index] ?? null
}
