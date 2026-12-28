import type { ChannelMediaLayout } from '@nexus/shared/media-plan-channels'

import { cardOf, libraryUsage, valueLabel, viewAxis, viewStack, type LibraryAsset, type MediaChannel, type MediaRead } from './model'
import { slotName, type PlaceLayout, type PlaceRef } from './places'

/**
 * The library of the Images page (2026-12-24): where each photo is shown, whose colour it is, and the filters. A photo that one
 * place or one country shows is used; a language version nobody shows now says so. Pure: tested without a browser.
 */

export interface PhotoUse { place: string; at: PlaceRef; channel: MediaChannel; /** "Black", "Common", "Safety", "Black 3XL". */ row: string; slot: string }

/** Every slot of one place that shows a photo. The sizes of a colour that show the same are one line. */
function usesIn(read: MediaRead, at: PlaceLayout, layout: ChannelMediaLayout): Array<[string, { row: string; slot: string }]> {
  const out: Array<[string, { row: string; slot: string }]> = [], seen = new Set<string>()
  const add = (id: string | null | undefined, row: string, slot: string) => { if (id && !seen.has(`${id}|${row}|${slot}`)) { seen.add(`${id}|${row}|${slot}`); out.push([id, { row, slot }]) } }
  if ('items' in layout) {
    const axis = viewAxis(read, viewStack(read, { layer: 'LISTING', destination: at.d.key, ...(at.at.market ? { market: at.at.market } : {}) })).axis
    const names = ['MAIN', 'PT01', 'PT02', 'PT03', 'PT04', 'PT05', 'PT06', 'PT07', 'PT08']
    const colours = new Map<string, typeof layout.items>()
    for (const item of layout.items) { const value = axis ? read.family.variants.find(v => v.productId === item.productId)?.values[axis] ?? '' : ''; colours.set(value, [...(colours.get(value) ?? []), item]) }
    for (const [value, items] of colours) {
      const label = value ? valueLabel(read, value) : 'Common'
      const signs = items.map(i => JSON.stringify(i.slots)), most = signs.reduce((a, b) => signs.filter(x => x === b).length > signs.filter(x => x === a).length ? b : a, signs[0])
      for (const [i, item] of items.entries()) {
        const usual = items[signs.indexOf(most)].slots, alone = signs[i] !== most
        names.forEach((slot, n) => { const id = item.slots[slot as 'MAIN']; if (!alone || usual[slot as 'MAIN'] !== id) add(id, alone ? item.sku : label, slotName(n)) })
        if (item.slots.SWCH) add(item.slots.SWCH, `${label} swatch`, '')
      }
    }
    if (!layout.items.length && layout.parent) names.forEach((slot, n) => add(layout.parent!.slots[slot as 'MAIN'], 'Common', slotName(n)))
    layout.safety.forEach((id, i) => add(id, 'Safety', `PS${i + 1}`))
  } else if ('gallery' in layout) {
    layout.gallery.forEach((id, i) => add(id, 'Common', slotName(i)))
    for (const set of layout.sets) set.items.forEach((id, i) => add(id, valueLabel(read, set.valueKey), slotName(i)))
  } else if ('media' in layout) {
    if (layout.products?.length) for (const p of layout.products) p.media.forEach((id, i) => add(id, p.label, slotName(i)))
    else layout.media.forEach((id, i) => add(id, 'Gallery', slotName(i)))
  } else layout.images.forEach((id, i) => add(id, 'Gallery', slotName(i)))
  return out
}

/** Library photo → every place that shows it now. "All markets" of Amazon is not counted beside its markets. */
export function photoUses(read: MediaRead, layouts: ReadonlyMap<string, PlaceLayout>): Map<string, PhotoUse[]> {
  const card = cardOf(read), out = new Map<string, PhotoUse[]>(), shown = new Map<ChannelMediaLayout, ReturnType<typeof usesIn>>()
  for (const [place, at] of layouts) {
    if (!at.d.targetable || (at.d.channel === 'AMAZON' && !at.at.market && at.d.markets.length)) continue
    // Five markets that show the same set are looked at once.
    const uses = shown.get(at.layout) ?? usesIn(read, at, at.layout)
    shown.set(at.layout, uses)
    for (const [id, use] of uses) { const key = card(id); out.set(key, [...(out.get(key) ?? []), { place, at: at.at, channel: at.d.channel, ...use }]) }
  }
  return out
}
export const placesOf = (uses: readonly PhotoUse[]) => [...new Set(uses.map(u => u.place))]

/** Rows of "Where it is used": one line per place, "Black 6 · Yellow 5". */
export function useLines(uses: readonly PhotoUse[]): Array<{ place: string; at: PlaceRef; channel: MediaChannel; words: string; slots: number }> {
  return placesOf(uses).map(place => {
    const mine = uses.filter(u => u.place === place), rows = [...new Set(mine.map(u => u.row))]
    return { place, at: mine[0].at, channel: mine[0].channel, slots: mine.length, words: rows.map(row => `${row} ${mine.filter(u => u.row === row).map(u => u.slot).filter(Boolean).join(', ')}`.trim()).join(' · ') }
  })
}

/** The colour (value of the picture axis) a photo belongs to, or null when it is for all: by the rows that hold it, then by
 *  the sizes it is stored on, then by its name. */
export function photoValues(read: MediaRead): Map<string, string> {
  const card = cardOf(read), { axis, values } = viewAxis(read, viewStack(read, { layer: 'SHARED' })), out = new Map<string, string>()
  if (!axis) return out
  const seen = new Map<string, Set<string>>(), note = (id: string, value: string) => seen.set(id, (seen.get(id) ?? new Set()).add(value))
  for (const layer of read.layers) {
    for (const item of layer.plan.sets.common ?? []) note(card(item.assetId), '*')
    for (const [key, items] of Object.entries(layer.plan.sets.values ?? {})) if (key.startsWith(`${axis}:`)) for (const item of items) note(card(item.assetId), key)
    for (const [key, item] of Object.entries(layer.plan.sets.swatches ?? {})) if (item && key.startsWith(`${axis}:`)) note(card(item.assetId), key)
    for (const [id, items] of Object.entries(layer.plan.sets.skus ?? {})) { const value = read.family.variants.find(v => v.productId === id)?.values[axis]; if (value) for (const item of items) note(card(item.assetId), value) }
  }
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  for (const a of read.library) {
    const used = seen.get(a.id)
    if (used) { if (used.size === 1 && !used.has('*')) out.set(a.id, [...used][0]); continue }
    const named = values.filter(value => [valueLabel(read, value), value.slice(value.indexOf(':') + 1).replace(/^text:/, '')].some(name => words(a.label).includes(words(name))))
    if (named.length === 1) out.set(a.id, named[0])
  }
  return out
}

export type LibraryChip = 'all' | 'unused' | 'channel' | 'nosize' | 'small' | 'alike' | 'words' | 'video'
export interface LibraryFacts {
  uses: Map<string, PhotoUse[]>
  /** Sets that hold it, in words, also when no buyer sees it now. */
  sets: Map<string, string[]>
  values: Map<string, string>
}
export const libraryFacts = (read: MediaRead, layouts: ReadonlyMap<string, PlaceLayout>): LibraryFacts => ({ uses: photoUses(read, layouts), sets: libraryUsage(read), values: photoValues(read) })

/** Amazon buyers can zoom from 1,000 px. */
const ZOOM = 1000
const side = (a: LibraryAsset) => Math.max(a.width ?? 0, a.height ?? 0)
export const isVideo = (a: Pick<LibraryAsset, 'mediaType'>) => a.mediaType === 'VIDEO'
const photo = (a: LibraryAsset) => (a.mediaType ?? 'IMAGE') === 'IMAGE'
export const sizeUnknown = (a: LibraryAsset) => photo(a) && (a.width == null || a.height == null)
export const tooSmall = (a: LibraryAsset) => photo(a) && !sizeUnknown(a) && side(a) < ZOOM
export const hasWords = (a: LibraryAsset) => a.languageTag !== 'zxx'

/** The place filter's "In use": any place at all. */
export const ANYWHERE = '*'
export interface LibraryQuery { chip: LibraryChip; text: string; value?: string | null; language?: string | null; place?: string | null }
export const EVERYTHING: LibraryQuery = { chip: 'all', text: '' }

/** The channel of the chip "Used on eBay": the one beside Amazon where most sellers keep other photos. */
export const chipChannel = (read: MediaRead): MediaChannel | null => (['EBAY', 'SHOPIFY', 'ETSY'] as const).find(c => read.destinations.some(d => d.channel === c)) ?? null

function passes(read: MediaRead, facts: LibraryFacts, a: LibraryAsset, chip: LibraryChip): boolean {
  switch (chip) {
    case 'unused': return !facts.uses.has(a.id) && !facts.sets.has(a.id)
    case 'channel': return !!facts.uses.get(a.id)?.some(u => u.channel === chipChannel(read))
    case 'nosize': return sizeUnknown(a)
    case 'small': return tooSmall(a)
    case 'alike': return !!a.lookalikes?.length
    case 'words': return hasWords(a)
    case 'video': return isVideo(a)
    default: return true
  }
}

const LANGUAGE = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' })
/** "German" for `de`. */
export const languageWord = (tag: string) => tag === 'zxx' ? 'No words' : tag === 'mul' ? 'Several languages' : LANGUAGE.of(tag) ?? tag.toUpperCase()

/** Every word a person may type to find the photo: its name, colour (in the shop's word and in English), language, places. */
function searchText(read: MediaRead, facts: LibraryFacts, a: LibraryAsset): string {
  const value = facts.values.get(a.id)
  return [a.label, a.alt, value ? valueLabel(read, value) : '', value ? value.slice(value.indexOf(':') + 1) : '', hasWords(a) ? `${a.languageTag} ${languageWord(a.languageTag)}` : '', isVideo(a) ? 'video' : '', ...(facts.sets.get(a.id) ?? [])].filter(Boolean).join(' ').toLowerCase()
}

export function findPhotos(read: MediaRead, facts: LibraryFacts, query: LibraryQuery): LibraryAsset[] {
  const wanted = query.text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return read.library.filter(a => passes(read, facts, a, query.chip)
    && (!query.value || (query.value === 'none' ? !facts.values.has(a.id) : facts.values.get(a.id) === query.value))
    && (!query.language || a.languageTag === query.language)
    && (!query.place || !!facts.uses.get(a.id)?.some(u => query.place === ANYWHERE || u.place === query.place))
    && (!wanted.length || (text => wanted.every(w => text.includes(w)))(searchText(read, facts, a))))
}

/** The chips with their numbers; a chip that would show nothing is left out. */
export function libraryChips(read: MediaRead, facts: LibraryFacts, active: LibraryChip): Array<{ id: LibraryChip; label: string; count: number }> {
  const channel = chipChannel(read)
  const labels: Array<[LibraryChip, string]> = [['all', 'All'], ['unused', 'Not used'], ...(channel ? [['channel', `Used on ${channel === 'EBAY' ? 'eBay' : channel === 'SHOPIFY' ? 'Shopify' : 'Etsy'}`] as [LibraryChip, string]] : []),
    ['nosize', 'Missing size info'], ['small', 'Too small'], ['alike', 'Look the same'], ['words', 'Has words'], ['video', 'Video']]
  return labels.map(([id, label]) => ({ id, label, count: read.library.filter(a => passes(read, facts, a, id)).length })).filter(c => c.id === 'all' || c.count > 0 || c.id === active)
}

/** The line under a photo: "8 places", "Not used", or a version no country shows now. */
export function useWords(facts: LibraryFacts, id: string): { text: string; none: boolean } {
  const n = placesOf(facts.uses.get(id) ?? []).length
  return n ? { text: `${n} place${n === 1 ? '' : 's'}`, none: false } : facts.sets.has(id) ? { text: 'Not shown now', none: true } : { text: 'Not used', none: true }
}

/** "1.8 MB", "0.4 MB", "70 KB". */
export function sizeWords(bytes: number | null | undefined): string {
  if (bytes == null) return ''
  return bytes < 100_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`
}
/** "2,000 × 2,000 px". */
export const pixelWords = (a: Pick<LibraryAsset, 'width' | 'height'>) => a.width && a.height ? `${a.width.toLocaleString('en-US')} × ${a.height.toLocaleString('en-US')} px` : 'size not known'
/** "0:42". */
export const clipWords = (seconds: number | null | undefined) => seconds && seconds > 0 ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}` : 'Video'

/** The languages the photo's texts are written in: every language a place of this product shows, the shop's own first. */
export function textLanguages(read: MediaRead, photo?: LibraryAsset | null): string[] {
  const text = (tag: string) => tag !== 'zxx' && tag !== 'mul'
  return [...new Set([read.mainLanguage, ...read.destinations.flatMap(d => d.languages), ...Object.keys(photo?.altByLanguage ?? {})].filter(text))]
}
/** The countries that see each language version of a photo, and the languages that have none yet. */
export function versionStrip(read: MediaRead, photo: LibraryAsset): Array<{ language: string; photo: LibraryAsset | null }> {
  const group = photo.versionGroupId ? read.library.filter(a => a.versionGroupId === photo.versionGroupId) : [photo]
  if (group.length === 1 && !hasWords(photo)) return []
  const wanted = [...new Set([...textLanguages(read), ...group.map(a => a.languageTag).filter(t => t !== 'zxx')])]
  return [...group.filter(a => a.languageTag === 'zxx').map(a => ({ language: 'zxx', photo: a })), ...wanted.map(language => ({ language, photo: group.find(a => a.languageTag === language) ?? null }))]
}
