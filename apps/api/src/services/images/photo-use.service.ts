import { AMAZON_SLOTS, type AmazonMediaLayout, type EbayMediaLayout, type EtsyMediaLayout, type ShopifyMediaLayout } from '@nexus/shared/media-plan-channels'
import type { MediaPlan, MediaSetRef } from '@nexus/shared/media-plan'
import prisma from '../../db.js'
import { marketLanguages } from '../pim/market-languages.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { amazonMarketKey, familyRoot, loadFamily, loadMediaContext, projectDestination, readPlan, type Destination, type MediaContext } from './media-plan.service.js'
import { pictureKeys } from './media-library-identity.js'
import { photoHome, photoInUse } from './photo-from-url.service.js'

/**
 * Images server (2026-12-24) — where a photo is used: the photo sets that hold it (every layer, not only Shared), and what
 * each place shows of it, slot by slot. The library's delete, the photo window and "Replace everywhere" read this.
 */

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }

/** A place's name for a person: "Amazon · all markets", "Amazon · DE", "eBay · IT · Winter". */
export function placeWords(place: { channel: string; marketplace: string; market?: string | null; alias?: { label: string } | null }): string {
  const market = place.market ?? (place.marketplace && place.marketplace !== 'GLOBAL' ? place.marketplace : place.channel === 'AMAZON' ? 'all markets' : '')
  return [CHANNEL[place.channel] ?? place.channel, market, place.alias?.label ?? ''].filter(Boolean).join(' · ')
}

export interface LayerUse { layer: string; name: string; set: MediaSetRef | `swatch:${string}`; label: string; position: number | null }

/** The sets of one stored layer that hold any of `ids`, with the position (1 = first). */
export function usesInPlan(plan: MediaPlan, ids: ReadonlySet<string>, labelOf: (set: string) => string): Array<Pick<LayerUse, 'set' | 'label' | 'position'>> {
  const out: Array<Pick<LayerUse, 'set' | 'label' | 'position'>> = []
  const look = (set: MediaSetRef, items?: Array<{ assetId: string }>) => items?.forEach((item, i) => { if (ids.has(item.assetId)) out.push({ set, label: labelOf(set), position: i + 1 }) })
  look('common', plan.sets.common); look('safety', plan.sets.safety)
  for (const [key, items] of Object.entries(plan.sets.values ?? {})) look(`value:${key}`, items)
  for (const [key, items] of Object.entries(plan.sets.skus ?? {})) look(`sku:${key}`, items)
  for (const [key, item] of Object.entries(plan.sets.swatches ?? {})) if (item && ids.has(item.assetId)) out.push({ set: `swatch:${key}`, label: `${labelOf(`value:${key}`)} swatch`, position: null })
  return out
}

/** A set's name for a person: Common, Safety, the colour, or the SKU. */
export function setLabels(family: { variants: ReadonlyArray<{ productId: string; sku: string }>; valueLabels: Record<string, string> }) {
  return (set: string) => set === 'common' ? 'Common' : set === 'safety' ? 'Safety'
    : set.startsWith('value:') ? family.valueLabels[set.slice(6)] ?? set.split(':').slice(2).join(':')
    : family.variants.find(v => v.productId === set.slice(4))?.sku ?? 'one SKU'
}

/** Which photo sets of the family (any layer) hold this photo itself. */
export async function layersWithPhoto(rootId: string, photoIds: ReadonlySet<string>): Promise<LayerUse[]> {
  const rows = await prisma.productMediaPlan.findMany({ where: { productId: rootId }, select: { layer: true, channel: true, marketplace: true, aliasKey: true, plan: true } })
  const holding = rows.filter(row => [...photoIds].some(id => JSON.stringify(row.plan).includes(`"assetId":"${id}"`)))
  if (!holding.length) return []
  const aliases = new Map((await prisma.productListingAlias.findMany({ where: { id: { in: holding.map(r => r.aliasKey).filter(Boolean) } }, select: { id: true, label: true } })).map(a => [a.id, a]))
  const label = setLabels((await loadFamily(rootId)).family)
  return holding.flatMap(row => {
    const name = row.layer === 'SHARED' ? 'Shared photos' : row.layer === 'CHANNEL' ? CHANNEL[row.channel] ?? row.channel : placeWords({ channel: row.channel, marketplace: row.marketplace, alias: aliases.get(row.aliasKey) ?? null })
    return usesInPlan(readPlan(row.plan), photoIds, label).map(use => ({ layer: row.layer, name, ...use }))
  })
}

const list = (words: string[], max = 4) => words.length <= max ? words.join(', ') : `${words.slice(0, max).join(', ')} and ${words.length - max} more`

/** Why this photo must not be deleted here, in words, or null. A person may delete a product's main photo that nothing shows. */
export async function photoInUseWords(productId: string, photoId: string): Promise<string | null> {
  const home = await photoHome(productId)
  if (!home) return null
  const uses = await layersWithPhoto(home.rootId, new Set([photoId]))
  if (uses.length) return `This photo is in use: ${list(uses.map(u => `${u.name} · ${u.label}${u.position ? ` ${u.position}` : ''}`))}. Take it out there first, then delete it.`
  const other = await photoInUse(home, photoId, true)
  return other ? `This photo cannot be deleted: ${other}.` : null
}

export interface PhotoPlaceUse {
  /** The place's key and, for Amazon, the market with its own photos. */
  key: string; channel: string; market: string | null; name: string
  slots: Array<{ row: string; label: string; slot: string }>
}

const slotName = (channel: string, index: number) => channel === 'AMAZON' ? AMAZON_SLOTS[index] ?? String(index + 1) : String(index + 1)

/** What one place shows of these photos: rows (a colour, Common, a SKU) and slots. */
export function placeUse(ctx: Pick<MediaContext, 'family'>, d: Destination, layout: unknown, ids: ReadonlySet<string>): PhotoPlaceUse['slots'] {
  const label = setLabels(ctx.family)
  const out = new Map<string, PhotoPlaceUse['slots'][number]>()
  const add = (row: string, name: string, slot: string) => out.set(`${row}|${slot}`, { row, label: name, slot })
  if (d.channel === 'AMAZON') {
    const l = layout as AmazonMediaLayout
    // Sizes of one colour show the same photos: one line per colour, not one per SKU.
    const { defaultAxis } = ctx.family
    for (const item of [...(l.parent ? [l.parent] : []), ...l.items]) {
      const value = defaultAxis ? ctx.family.variants.find(v => v.productId === item.productId)?.values[defaultAxis] : undefined
      const row = value ? `value:${value}` : item === l.parent ? 'common' : `sku:${item.productId}`
      for (const [slot, id] of Object.entries(item.slots)) if (id && ids.has(id)) add(row, label(row), slot)
    }
    l.safety.forEach((id, i) => { if (ids.has(id)) add('safety', 'Safety', `PS0${i + 1}`) })
  } else if (d.channel === 'EBAY') {
    const l = layout as EbayMediaLayout
    l.gallery.forEach((id, i) => { if (ids.has(id)) add('common', 'Common', slotName('EBAY', i)) })
    for (const set of l.sets) set.items.forEach((id, i) => { if (ids.has(id)) add(`value:${set.valueKey}`, label(`value:${set.valueKey}`), slotName('EBAY', i)) })
  } else {
    const photos = d.channel === 'SHOPIFY' ? (layout as ShopifyMediaLayout).media : (layout as EtsyMediaLayout).images
    photos.forEach((id, i) => { if (ids.has(id)) add('gallery', 'Gallery', String(i + 1)) })
    if (d.channel === 'SHOPIFY') for (const product of (layout as ShopifyMediaLayout).products ?? []) product.media.forEach((id, i) => { if (ids.has(id)) add(`value:${product.valueKey}`, product.label, String(i + 1)) })
  }
  return [...out.values()]
}

/** The photo with its copies on other SKUs: one picture. */
export function pictureOf(ctx: Pick<MediaContext, 'library'>, photoId: string): Set<string> {
  const keys = pictureKeys(ctx.library)
  const key = keys.get(photoId)
  return new Set(key ? ctx.library.filter(r => keys.get(r.id) === key).map(r => r.id) : [photoId])
}

/** Every place that shows this photo now, by the same layouts the publishers send. */
export async function photoUse(productId: string, photoId: string): Promise<{ photoId: string; places: PhotoPlaceUse[]; sets: LayerUse[] }> {
  const rootId = await familyRoot(productId)
  const ctx = await loadMediaContext(rootId)
  if (!ctx.library.some(r => r.id === photoId)) throw new WorkspaceScopeError('This photo is not in this product\'s library any more. Reload the page.', 404)
  const ids = pictureOf(ctx, photoId)
  const places: PhotoPlaceUse[] = []
  for (const d of ctx.destinations.filter(x => x.targetable)) {
    const slots = placeUse(ctx, d, projectDestination(ctx, d), ids)
    if (slots.length) places.push({ key: d.key, channel: d.channel, market: null, name: placeWords(d), slots })
    if (d.channel !== 'AMAZON') continue
    // A market with photos of its own shows other photos than "all markets" (they go by its ZIP).
    for (const market of d.markets.filter(m => ctx.byKey.has(amazonMarketKey(d.accountId, m)))) {
      const languages = await marketLanguages('AMAZON', market).catch(() => [] as string[])
      const own = placeUse(ctx, d, projectDestination(ctx, d, {}, { market, languages }), ids)
      if (own.length) places.push({ key: d.key, channel: d.channel, market, name: placeWords({ ...d, market }), slots: own })
    }
  }
  return { photoId, places, sets: await layersWithPhoto(rootId, ids) }
}
