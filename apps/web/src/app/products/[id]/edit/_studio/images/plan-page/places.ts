import { AMAZON_SLOTS, projectMediaDestination, type ChannelMediaLayout, type MediaCheck } from '@nexus/shared/media-plan-channels'

import { CHANNEL_LABEL, amazonMarketKey, assetMap, viewStack, type LayerView, type MediaChannel, type MediaDestinationRow, type MediaRead } from './model'

/**
 * The places of the Images page (2026-12-24): Shared, each Amazon account and market, each eBay listing, each shop. The list
 * and every board come from the ONE family read, so a click on a place waits for nothing; the server adds what only it knows
 * (`GET /media/places`, `/media/place`): the state words, the photos on sale, the dot. Pure: tested without a browser.
 */

// ── What the server says ────────────────────────────────────────────────────────────────────────────────────────

export type PhotoTone = 'live' | 'changed' | 'sending' | 'failed' | 'draft' | 'unknown' | 'neutral'
export interface PlaceSummary {
  key: string; market: string | null; channel: MediaChannel; name: string; account: string | null; mark: number | null; photo: string | null
  photos: { tone: PhotoTone; words: string; changed: number }; ownPhotos: boolean; canSend: boolean; why: string | null; readAt: string | null
}
export interface PlacesRead { rootId: string; shared: { photo: string | null; words: string }; places: PlaceSummary[]; canPublish: number }
/** `EXTRA`: the channel has a photo here and my plan has none. A publish leaves it there unless a person takes it off. */
export type SlotMatch = 'SAME' | 'DIFFERENT' | 'NOT_KNOWN' | 'EXTRA'
/** `extra`: the channel has this photo and the plan does not know it (Amazon: an empty slot of mine; a gallery: no photo of the library). */
export interface LiveSlot { slot: string; url: string | null; match: SlotMatch | null; words: string | null; extra?: true }
export interface LiveRow { row: string; label: string; productId?: string | null; sku?: string | null; value: string | null; error: string | null; slots: LiveSlot[] }
export interface PlaceRow { row: string; label: string; productId?: string | null; sku?: string | null; value: string | null; slots: Array<{ slot: string; assetId: string }> }
export interface PlaceDotItem { productId?: string | null; sku?: string | null; label?: string | null; text: string }
export interface PlaceRead extends PlaceSummary {
  dot: { state: string; summary: string; headline: string; details: string[]; items: PlaceDotItem[]; more: number }
  language: string; revisions: string[]; checks: MediaCheck[]; rows: PlaceRow[]
  live: { state: 'NEVER' | 'READING' | 'OK' | 'FAILED'; readAt: string | null; error: string | null; digest: string | null; different: number; rows: LiveRow[] }
  failed: Array<{ sku: string; status: string; message: string | null }>
}

// ── Which place ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `key: null` = the Shared photos. `market` = one Amazon market alone ("Only DE"). */
export interface PlaceRef { key: string | null; market: string | null }
export const SHARED_PLACE: PlaceRef = { key: null, market: null }
export const placeId = (at: PlaceRef) => at.key === null ? 'shared' : `${at.key}|${at.market ?? ''}`
export const samePlace = (a: PlaceRef, b: PlaceRef) => placeId(a) === placeId(b)
export const viewOf = (at: PlaceRef): LayerView => at.key === null ? { layer: 'SHARED' } : { layer: 'LISTING', destination: at.key, ...(at.market ? { market: at.market } : {}) }

/** The layer a server address names (an upload that waits for its slot says where it was dropped). */
export function placeOfAddress(address: { layer?: string; channel?: string; marketplace?: string; accountId?: string; aliasKey?: string; marketOnly?: boolean } | null | undefined): PlaceRef {
  if (!address || address.layer !== 'LISTING' || !address.channel) return SHARED_PLACE
  const { channel, marketplace = 'GLOBAL', accountId = '', aliasKey = '' } = address
  return address.marketOnly ? { key: `LISTING:${channel}:GLOBAL:${accountId}:`, market: marketplace } : { key: `LISTING:${channel}:${marketplace}:${accountId}:${aliasKey}`, market: null }
}

// ── Layouts ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PlaceLayout { at: PlaceRef; d: MediaDestinationRow; layout: ChannelMediaLayout; /** The languages its buyers see, best first. */ languages: string[] }
export const hasOwnMarket = (read: MediaRead, d: Pick<MediaDestinationRow, 'channel' | 'key'>, market: string) => d.channel === 'AMAZON' && read.layers.some(l => l.key === amazonMarketKey(d.key, market))

/**
 * What every place shows, by the same rules the publishers send with. An Amazon market without photos of its own shows what the
 * account sends to all markets, so it is not computed again. `languagesOf`: a market's languages, from the marketplace list.
 */
export function placeLayouts(read: MediaRead, languagesOf: (channel: string, market: string) => string[]): Map<string, PlaceLayout> {
  const assets = assetMap(read), out = new Map<string, PlaceLayout>()
  const project = (d: MediaDestinationRow, at: PlaceRef, languages: string[], market?: string) => projectMediaDestination({ stack: viewStack(read, viewOf(at)), family: read.family, axes: read.family.axes, assets,
    target: { ...d, ...(market ? { marketplace: market } : {}), languages }, mainLanguage: read.mainLanguage })
  for (const d of read.destinations) {
    const all: PlaceRef = { key: d.key, market: null }
    const base: PlaceLayout = { at: all, d, layout: project(d, all, d.languages), languages: d.languages }
    out.set(placeId(all), base)
    if (d.channel !== 'AMAZON' || !d.targetable) continue
    for (const market of d.markets) {
      const at: PlaceRef = { key: d.key, market }, own = hasOwnMarket(read, d, market), languages = own ? languagesOf('AMAZON', market) : []
      out.set(placeId(at), own ? { at, d, layout: project(d, at, languages.length ? languages : d.languages, market), languages: languages.length ? languages : d.languages } : { ...base, at })
    }
  }
  return out
}

/** The photo a place is known by in the list: the main photo of its first colour, else the first one of its gallery. */
export function firstPhoto(layout: ChannelMediaLayout | undefined): string | null {
  if (!layout) return null
  if ('items' in layout) return layout.items.find(i => i.slots.MAIN)?.slots.MAIN ?? layout.parent?.slots.MAIN ?? null
  if ('gallery' in layout) return layout.sets.find(s => s.items.length)?.items[0] ?? layout.gallery[0] ?? null
  if ('media' in layout) return Object.values(layout.variantImages).find(Boolean) ?? layout.media[0] ?? layout.products?.find(p => p.media.length)?.media[0] ?? null
  return layout.variationImages[0]?.assetId ?? layout.images[0] ?? null
}

// ── The list on the left ────────────────────────────────────────────────────────────────────────────────────────

export interface PlaceLine {
  id: string; at: PlaceRef; d: MediaDestinationRow | null; channel: MediaChannel | null
  /** The heading it stands under; '' for Shared. */
  group: string
  label: string; title: string; mark: number | null; indent: boolean
  /** Library id of its first photo. */
  photo: string | null
  /** null = the server did not answer yet. */
  state: { tone: PhotoTone; words: string } | null
  summary: PlaceSummary | null
}
const CHANNELS: MediaChannel[] = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']

/** Every place in the order of the list. The names and photos stand at once; the states follow when the server answers. */
export function placeLines(read: MediaRead, places: PlacesRead | null, layouts: ReadonlyMap<string, PlaceLayout>): PlaceLine[] {
  const said = new Map(places?.places.map(p => [placeId({ key: p.key, market: p.market }), p]))
  const shared = read.layers.find(l => l.key === 'SHARED')?.plan.sets, values = shared?.values ?? {}
  const first = Object.values(read.family.valueOrder).flat().map(key => values[key]?.[0]).find(Boolean) ?? Object.values(values).find(v => v.length)?.[0] ?? shared?.common?.[0]
  const lines: PlaceLine[] = [{ id: 'shared', at: SHARED_PLACE, d: null, channel: null, group: '', label: 'Shared photos', title: 'Shared photos', mark: null, indent: false,
    photo: first?.assetId ?? null, state: { tone: 'neutral', words: 'For every place' }, summary: null }]
  for (const channel of CHANNELS) {
    const rows = read.destinations.filter(d => d.channel === channel)
    const accounts = new Set(rows.map(d => d.accountId)).size
    // Accounts of one channel stand together, in the order the server names them.
    for (const accountId of new Set(rows.map(d => d.accountId))) for (const d of rows.filter(x => x.accountId === accountId)) {
      const group = accounts > 1 ? `${CHANNEL_LABEL[channel]} · ${d.accountLabel ?? 'Unknown account'}` : CHANNEL_LABEL[channel]
      const add = (at: PlaceRef, label: string, title: string, indent = false) => {
        const id = placeId(at), summary = said.get(id) ?? null
        lines.push({ id, at, d, channel, group, label, title: accounts > 1 ? `${title} · ${d.accountLabel ?? 'Unknown account'}` : title, mark: indent ? null : d.listingMark ?? null, indent,
          photo: firstPhoto(layouts.get(id)?.layout), state: summary ? { tone: summary.photos.tone, words: summary.photos.words } : null, summary })
      }
      if (channel === 'AMAZON') {
        add({ key: d.key, market: null }, 'All markets', 'Amazon · all markets')
        if (d.targetable) for (const market of d.markets) add({ key: d.key, market }, market, `Amazon · ${market}`, true)
      } else if (channel === 'EBAY') {
        const label = [d.marketplace, d.alias?.label].filter(Boolean).join(' · ')
        add({ key: d.key, market: null }, label, `eBay · ${label}`)
      } else {
        const label = d.alias?.label ?? d.accountLabel ?? 'Shop'
        add({ key: d.key, market: null }, label, `${CHANNEL_LABEL[channel]} · ${label}`)
      }
    }
  }
  return lines
}

/** The colour of a state: the dot in the list, the pill above the board. */
export const TONE: Record<PhotoTone, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = { live: 'success', changed: 'warning', sending: 'info', failed: 'danger', draft: 'neutral', unknown: 'neutral', neutral: 'neutral' }

/** The channel's name in a sentence: "Read from Amazon". */
export const channelOf = (line: Pick<PlaceLine, 'channel'>) => line.channel ? CHANNEL_LABEL[line.channel] : 'Shared'

// ── Mine beside "on sale" ───────────────────────────────────────────────────────────────────────────────────────

/** A slot's name on the page, on every channel: MAIN, 1, 2, … */
export const slotName = (index: number) => index === 0 ? 'MAIN' : String(index)
/** The name the server gives the same slot: Amazon's own (PT03), else a number from 1. */
export const serverSlot = (channel: MediaChannel, index: number) => channel === 'AMAZON' ? AMAZON_SLOTS[index] ?? String(index + 1) : String(index + 1)
/** "PT03" or "4" → 3. The swatch and a variant's own photo have no number. */
export function slotIndex(channel: MediaChannel, slot: string): number | null {
  if (channel === 'AMAZON') { const at = (AMAZON_SLOTS as readonly string[]).indexOf(slot); return at < 0 ? null : at }
  const n = Number(slot)
  return Number.isInteger(n) && n > 0 ? n - 1 : null
}

export interface SlotState { match: SlotMatch; words: string; url: string | null }
/**
 * One slot as the page must show it NOW. The server compared the photos it knew; a photo changed since then on this page is
 * new until the next answer, never "Same" by itself — unless it is the very photo the server proved to be on sale.
 */
export function slotState(live: LiveSlot | undefined, compared: string | null, now: string | null, bySlot = false): SlotState | null {
  if (!live?.match) return null
  if (compared === now) return { match: live.match, words: live.words ?? (live.match === 'SAME' ? 'Same' : live.match === 'NOT_KNOWN' ? 'Not known' : 'Other photo'), url: live.url }
  if (live.match === 'NOT_KNOWN') return { match: 'NOT_KNOWN', words: 'Not known', url: live.url }
  if (!now) return live.url ? { match: bySlot || live.extra ? 'EXTRA' : 'DIFFERENT', words: 'Only on sale', url: live.url } : null
  return { match: 'DIFFERENT', words: live.url ? 'Old photo' : 'Not on sale yet', url: live.url }
}

export interface SaleSlot { index: number | null; name: string; state: SlotState | null }
export interface SaleRow { id: string; /** The server's rows that show exactly this. */ members: string[]; label: string; detail: string; value: string | null; error: string | null; different: number; unknown: number; slots: SaleSlot[] }

/** What my photos are in each row of the server's answer, now. */
function mineNow(d: MediaDestinationRow, layout: ChannelMediaLayout, row: Pick<LiveRow, 'row' | 'productId'>, slot: string): string | null {
  const at = slotIndex(d.channel, slot)
  if ('items' in layout) {
    const item = row.row === 'common' ? layout.parent : layout.items.find(i => `sku:${i.productId}` === row.row)
    return item?.slots[slot as keyof typeof item.slots] ?? null
  }
  if ('gallery' in layout) return at === null ? null : (row.row === 'common' ? layout.gallery : layout.sets.find(s => `value:${s.valueKey}` === row.row)?.items ?? [])[at] ?? null
  if ('media' in layout) {
    if (row.row.startsWith('sku:')) return layout.variantImages[row.row.slice(4)] ?? null
    return at === null ? null : (row.row === 'gallery' ? layout.media : layout.products?.find(p => `value:${p.valueKey}` === row.row)?.media ?? [])[at] ?? null
  }
  return at === null ? null : layout.images[at] ?? null
}

/**
 * "On sale now", row by row. Amazon answers per SKU: the sizes of one colour that show the same are one line ("Black"), and a
 * size that differs is a line of its own, so nothing is hidden behind a colour. `labelOf`: a colour's name.
 */
export function saleRows(read: MediaRead, place: PlaceRead, at: PlaceLayout): SaleRow[] {
  const compared = new Map(place.rows.map(r => [r.row, new Map(r.slots.map(s => [s.slot, s.assetId]))]))
  const lines = place.live.rows.map(row => {
    const slots = row.slots.flatMap((live): SaleSlot[] => {
      if (live.slot === 'SWCH') return []
      const index = slotIndex(at.d.channel, live.slot)
      return [{ index, name: index === null ? live.slot : slotName(index), state: slotState(live, compared.get(row.row)?.get(live.slot) ?? null, mineNow(at.d, at.layout, row, live.slot), at.d.channel === 'AMAZON') }]
    })
    return { row, slots, sign: JSON.stringify([row.error, slots.map(s => [s.name, s.state?.match, s.state?.words])]) }
  })
  const size = (slots: SaleSlot[], match: SlotMatch) => slots.filter(s => s.state?.match === match).length
  const out: SaleRow[] = []
  const make = (group: typeof lines, label: string, detail: string): SaleRow => ({ id: group[0].row.row, members: group.map(l => l.row.row), label, detail, value: group[0].row.value, error: group[0].row.error, different: size(group[0].slots, 'DIFFERENT'), unknown: size(group[0].slots, 'NOT_KNOWN'), slots: group[0].slots })
  if (at.d.channel !== 'AMAZON') {
    for (const line of lines.filter(l => !l.row.row.startsWith('sku:'))) out.push(make([line], line.row.row === 'common' ? 'Common' : line.row.row === 'gallery' ? 'Gallery' : line.row.value ? read.family.valueLabels[line.row.value] ?? line.row.label : line.row.label, ''))
    return out
  }
  const values = [...new Set(lines.map(l => l.row.value))], apart = new Set<SaleRow>()
  for (const value of values) {
    const members = lines.filter(l => l.row.value === value)
    const groups = [...new Set(members.map(l => l.sign))].map(sign => members.filter(l => l.sign === sign)).sort((a, b) => b.length - a.length)
    for (const [i, group] of groups.entries()) {
      const parent = group.length === 1 && group[0].row.row === 'common'
      const colour = value ? read.family.valueLabels[value] ?? value : null
      const names = group.map(l => l.row.sku ?? l.row.label)
      const line = make(group, parent ? 'The product itself' : colour ? i === 0 ? colour : `${colour} · ${group.length === 1 ? shortSku(read, group[0].row) : `${group.length} SKUs`}` : names[0], group.length > 1 && i > 0 ? names.slice(0, 3).join(', ') : '')
      if (colour && i > 0) apart.add(line)
      out.push(line)
    }
  }
  // The colours first, then the sizes that differ from their colour, then the parent page that no buyer opens.
  const rank = (r: SaleRow) => r.id === 'common' ? 2 : apart.has(r) ? 1 : 0
  return out.sort((a, b) => rank(a) - rank(b))
}

/** "3XL" for a size of a colour, else its SKU. */
export function shortSku(read: MediaRead, row: { productId?: string | null; sku?: string | null; label: string }): string {
  const variant = read.family.variants.find(v => v.productId === row.productId)
  const rest = variant ? Object.entries(variant.values).filter(([axis]) => axis !== read.family.defaultAxis).map(([, key]) => read.family.valueLabels[key] ?? key.split(':').pop()!) : []
  return rest.join(' ') || row.sku || row.label
}

/** "Read 08:52", with the day when it was not today. */
export function readTime(iso: string | null, now = new Date()): string {
  if (!iso) return ''
  const at = new Date(iso), clock = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (at.toDateString() === now.toDateString()) return clock
  return `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })} ${clock}`
}
