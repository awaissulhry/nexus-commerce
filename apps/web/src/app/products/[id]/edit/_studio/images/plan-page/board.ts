import { AMAZON_SAFETY_SLOTS, AMAZON_SLOTS, MEDIA_LIMITS, pickVersion, type MediaAsset } from '@nexus/shared/media-plan-channels'
import { resolveSet, type MediaOp, type MediaSetRef } from '@nexus/shared/media-plan'
import { sortGarmentSizes } from '@nexus/shared/garment-size-order'

import { aliasMarkGlyph } from '@/design-system/primitives'
import { CHANNEL_LABEL, assetMap, cardOf, listingName, rowReset, sameGroupOf, setRows, siblingListings, swatchRows, valueLabel, viewAxis, viewStack, type LayerView, type LibraryAsset, type MediaChannel, type MediaDestinationRow, type MediaRead, type SetRow } from './model'
import { saleRows, serverSlot, slotName, slotState, viewOf, type PlaceLayout, type PlaceRead, type PlaceRef, type SlotState } from './places'

/**
 * The slot board of one place (2026-12-24): a row for Common, each colour, the sizes and Safety; a column for each slot. It is
 * computed from the family read alone, so another place stands at once. A photo of Common shows again in each colour's row,
 * faded, in the slot where buyers get it — on the channels that show it there. Pure: tested without a browser.
 */

/** The columns: MAIN, 1 … 8 (Amazon's nine). A row that holds more goes on in a second line. */
export const COLUMNS = AMAZON_SLOTS.length

export interface BoardTile {
  /** The photo the set holds. */
  id: string
  /** The version this place shows of it. */
  shown: string
  /** Its slot's name, or null when the channel does not get it here; `why` says it in a few words. */
  slot: string | null
  why?: string
  /** Its position in this row's own set; null = it stands here because it is a Common photo. */
  index: number | null
  /** The language of its words, when it has any; `exact` = the language of this place. */
  language: string | null; exact: boolean
  /** The photo beside it "on sale": DIFFERENT = "New", buyers do not see it yet. */
  sale: SlotState | null
}
export interface BoardRow {
  ref: MediaSetRef; kind: 'common' | 'value' | 'sku' | 'safety'; label: string; value: string | null
  /** "Every colour", "6 sizes". */
  line: string
  tiles: BoardTile[]
  /** The photos of the row's own set. */
  own: number
  capacity: number
  /** "9 of 9 slots", "3 photos". */
  count: string
  /** "Own for DE": this place changed the row. */
  mark: string | null
  /** "Same as Shared". */
  from: string | null
  reset: { view: LayerView; text: string } | null
  /** Why the row cannot be changed here. */
  held: string | null
}
export interface BoardSwatch { value: string; assetId: string | null; own: boolean }
export interface BoardSku { productId: string; sku: string; label: string; short: string; value: string | null; own: boolean; photo: string | null; /** Slots where it is not as its colour. */ differs: Array<{ index: number; tile: BoardTile }> }
export interface Board {
  at: PlaceRef; channel: MediaChannel | null
  /** The word for the picture axis: "colour", "size"; null = one gallery for all. */
  axis: { code: string; word: string } | null
  common: BoardRow; values: BoardRow[]; safety: BoardRow | null
  /** Where the Common photos stand in the row of a colour (0 = the first column). */
  commonStart: number
  swatches: BoardSwatch[]
  skus: BoardSku[]
}

const AXIS_WORDS: Record<string, [string, string]> = { color: ['colour', 'colours'], size: ['size', 'sizes'], material: ['material', 'materials'], style: ['style', 'styles'], length: ['length', 'lengths'], fit: ['fit', 'fits'], gender: ['gender', 'genders'] }
/** An axis in the page's words ("colour"), or the shop's own word for one Nexus has no word for. */
export function axisWord(axis: { code: string; label: string }, n = 1): string {
  const known = AXIS_WORDS[axis.code]
  return known ? known[n === 1 ? 0 : 1] : axis.label.toLowerCase()
}
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "12 variants · 2 colours · 6 sizes". */
export function familyWords(read: MediaRead): string {
  const used = (code: string) => new Set(read.family.variants.map(v => v.values[code]).filter(Boolean)).size
  const n = read.family.variants.length
  return [n ? plural(n, 'variant') : 'One product, no sizes', ...read.family.axes.filter(a => used(a.code) > 0).map(a => `${used(a.code)} ${axisWord(a, used(a.code))}`)].join(' · ')
}

/** Common photos stand behind the colour's own ones on Amazon (and where each colour is its own shop product). eBay and a
 *  shop gallery show them once, for the whole listing. */
export const commonFollows = (channel: MediaChannel | null, d: Pick<MediaDestinationRow, 'shopifyProducts'> | null) => channel === null || channel === 'AMAZON' || (channel === 'SHOPIFY' && !!d?.shopifyProducts?.length)

const LIMIT: Record<MediaChannel, { common: number; value: number }> = {
  AMAZON: { common: AMAZON_SLOTS.length, value: AMAZON_SLOTS.length }, EBAY: { common: MEDIA_LIMITS.EBAY.gallery, value: MEDIA_LIMITS.EBAY.perValue },
  SHOPIFY: { common: MEDIA_LIMITS.SHOPIFY.storefrontGallery, value: MEDIA_LIMITS.SHOPIFY.storefrontGallery }, ETSY: { common: MEDIA_LIMITS.ETSY.images, value: MEDIA_LIMITS.ETSY.images },
}

/** The words lie on a small picture (58 px on a small screen): two short ones. The check below the board says the whole sentence. */
const NO_SLOT = 'No slot'
const onlyFor = (language: string) => `Only ${language.toUpperCase()}`
/** Amazon, eBay and Etsy take photos in these slots; a video there is not sent, so it has no slot name. */
const notTaken = (channel: MediaChannel | null, photo: Pick<MediaAsset, 'mediaType'> | undefined) => channel && channel !== 'SHOPIFY' && (photo?.mediaType ?? 'IMAGE') !== 'IMAGE' ? 'No video' : undefined

/** Who owns a row that is not Shared, in a few letters. */
function markOf(read: MediaRead, row: Pick<SetRow, 'source'>, d: MediaDestinationRow | null, market: string | null): string | null {
  if (!d) return null
  if (row.source === 'MARKET') return `Own for ${market}`
  if (row.source === 'LISTING' && !market) return `Own for ${d.channel === 'AMAZON' ? 'Amazon' : d.alias || siblingListings(read, d).length > 1 ? d.listingMark != null ? aliasMarkGlyph(d.listingMark) : listingName(d) : `${CHANNEL_LABEL[d.channel]}${d.marketplace === 'GLOBAL' ? '' : ` ${d.marketplace}`}`}`
  if (row.source === 'CHANNEL') return `Own for ${CHANNEL_LABEL[d.channel]}`
  return null
}

/** The whole board of a place. `place`: the server's answer for it, when it came (what is on sale). */
export function boardOf(read: MediaRead, at: PlaceLayout | null, place: PlaceRead | null): Board {
  const d = at?.d ?? null, channel = d?.channel ?? null, market = at?.at.market ?? null, view = viewOf(at?.at ?? { key: null, market: null })
  const stack = viewStack(read, view), axis = viewAxis(read, stack), assets = assetMap(read), card = cardOf(read)
  const languages = at?.languages ?? null
  const live = channel ? saleOf(read, at!, place) : () => null
  const show = (id: string): Pick<BoardTile, 'shown' | 'language' | 'exact' | 'why'> => {
    if (!languages) { const a = assets.get(id); return { shown: id, language: worded(a?.languageTag), exact: true } }
    const picked = pickVersion(id, assets, languages, read.mainLanguage)
    return { shown: picked?.assetId ?? id, language: worded(picked?.language), exact: picked?.exact ?? true, ...(picked?.elsewhere ? { why: onlyFor(picked.language) } : {}) }
  }
  const slots = channel === 'AMAZON' ? AMAZON_SLOTS.length : Number.POSITIVE_INFINITY
  const rows = setRows(read, view)
  const common = rows.find(r => r.kind === 'common')!, follows = commonFollows(channel, d)
  /** A row's own photos, then the Common ones it does not hold: the order buyers get. */
  const tilesOf = (row: string, items: readonly string[], linked: readonly string[]): BoardTile[] => {
    const out: BoardTile[] = [], seen = new Set<string>()
    let slot = 0
    const add = (id: string, index: number | null) => {
      const version = show(id)
      if (index === null && seen.has(version.shown)) return
      seen.add(version.shown)
      const why = version.why ?? notTaken(channel, assets.get(version.shown)) ?? (slot < slots ? undefined : NO_SLOT), fits = !why
      out.push({ id, ...version, index, slot: fits ? slotName(slot) : null, ...(why ? { why } : {}), sale: fits ? live(row, slot, version.shown) : null })
      if (fits) slot++
    }
    items.forEach((id, i) => add(id, i))
    linked.forEach(id => add(id, null))
    return out
  }
  const from = (row: SetRow) => !d ? null : row.source === 'SHARED' || row.source === null ? 'Same as Shared' : market && row.source === 'LISTING' ? 'Same as All markets' : null
  const others = read.family.axes.filter(a => a.code !== axis.axis && read.family.variants.some(v => v.values[a.code]))
  // Safety photos are ONE set for all Amazon markets: on one market alone the row is still the row of all of them.
  const make = (row: SetRow, only: string | null = row.kind === 'safety' ? null : market): BoardRow => {
    const limit = channel ? LIMIT[channel][row.kind === 'common' ? 'common' : 'value'] : Number.POSITIVE_INFINITY
    const tiles = row.kind === 'safety' ? row.items.map((id, i) => ({ id, ...show(id), exact: true, index: i, slot: i < AMAZON_SAFETY_SLOTS.length ? `PS${i + 1}` : null, sale: null }))
      : tilesOf(row.ref, row.items, row.kind === 'value' && follows ? common.items : [])
    const filled = tiles.filter(t => t.slot).length, mark = markOf(read, row, d, only), reset = mark && d ? rowReset(read, only ? view : viewOf({ key: d.key, market: null }), row, d) : null
    const capacity = row.kind === 'safety' ? AMAZON_SAFETY_SLOTS.length : limit
    return { ref: row.ref, kind: row.kind, label: row.kind === 'safety' ? 'Safety' : row.label, value: row.ref.startsWith('value:') ? row.ref.slice(6) : null, tiles, own: row.items.length, capacity,
      line: row.kind === 'common' ? axis.info ? `Every ${axisWord(axis.info)}` : read.family.variants.length > 1 ? 'For every size' : 'All photos' : row.kind === 'safety' ? 'Labels, warnings' : others.length === 1 ? plural(row.skus.length, axisWord(others[0]), axisWord(others[0], 2)) : plural(row.skus.length, 'SKU'),
      count: Number.isFinite(capacity) ? `${filled} of ${capacity} slots` : plural(filled, 'photo'), mark, reset, from: mark ? null : from(row),
      held: null }
  }
  /** The order of an axis. Sizes that are no words of the dictionary have none of their own (they come A to Z: L, M, S): then S, M, L, XL. */
  const valuesOf = (code: string): string[] => { const list = read.family.valueOrder[code] ?? []; return list.length && list.every(key => key.startsWith(`${code}:text:`)) ? sortGarmentSizes(list, key => valueLabel(read, key)) : list }
  const keys = axis.axis ? valuesOf(axis.axis) : [], placeOf = (ref: string) => { const i = keys.indexOf(ref.slice('value:'.length)); return i < 0 ? keys.length : i }
  const values = rows.filter(r => r.kind === 'value').sort((a, b) => placeOf(a.ref) - placeOf(b.ref)).map(row => make(row))
  const longest = Math.max(0, ...values.map(v => v.own))
  // The Common photos stand in the columns where buyers get them; many of them need the room more than that.
  const commonStart = !values.length ? 0 : follows ? Math.max(0, Math.min(longest, COLUMNS - Math.max(1, common.items.length))) : 0
  const safety = rows.find(r => r.kind === 'safety') ?? (market ? { ref: 'safety' as const, kind: 'safety' as const, label: 'Safety', skus: [], ...resolveSet(viewStack(read, { layer: 'LISTING', destination: d!.key }), 'safety') } : null)
  const swatches = channel === null || channel === 'AMAZON' ? swatchRows(read, view).map(s => ({ value: s.value, assetId: s.assetId ? card(s.assetId) : null, own: s.source === (market ? 'MARKET' : channel ? 'LISTING' : 'SHARED') })) : []
  const skus = read.family.variants.map((variant): BoardSku => {
    const set = resolveSet(stack, `sku:${variant.productId}`), value = axis.axis ? variant.values[axis.axis] ?? null : null, own = set.source !== null
    const colour = values.find(v => v.value === value)?.tiles ?? tilesOf('common', common.items, [])
    const tiles = own ? tilesOf(`sku:${variant.productId}`, set.items, follows ? common.items : []) : colour
    const words = Object.entries(variant.values).map(([code, key]) => ({ code, text: valueLabel(read, key) }))
    return { productId: variant.productId, sku: variant.sku, value, own, photo: tiles[0]?.shown ?? null, label: words.map(w => w.text).join(' ') || variant.sku, short: words.filter(w => w.code !== axis.axis).map(w => w.text).join(' ') || variant.sku,
      differs: own ? tiles.flatMap((tile, index) => tile.shown !== colour[index]?.shown && tile.index !== null ? [{ index, tile }] : []) : [] }
  })
  const order = (id: string) => { const v = read.family.variants.find(x => x.productId === id)!; return [axis.axis, ...others.map(o => o.code)].map(code => code ? valuesOf(code).indexOf(v.values[code]) : 0) }
  skus.sort((a, b) => { const x = order(a.productId), y = order(b.productId); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0 })
  return { at: at?.at ?? { key: null, market: null }, channel, axis: axis.info ? { code: axis.info.code, word: axisWord(axis.info) } : null, common: make(common), values, safety: safety && (channel === null || channel === 'AMAZON') ? make(safety as SetRow) : null, commonStart, swatches, skus }
}

/** The layer an edit of a row goes to: safety photos are one set for all Amazon markets, whatever market is on the page. */
export const rowView = (at: PlaceRef, row: Pick<BoardRow, 'kind'>): LayerView => viewOf(row.kind === 'safety' ? { ...at, market: null } : at)

/** The row of ONE SKU: its own photos, or its colour's until somebody changes it here. */
export function skuRow(read: MediaRead, at: PlaceLayout | null, board: Board, productId: string, place: PlaceRead | null = null): BoardRow | null {
  const sku = board.skus.find(s => s.productId === productId)
  if (!sku) return null
  const d = at?.d ?? null, view = viewOf(board.at), set = setRows(read, view, { skus: true }).find(r => r.ref === `sku:${productId}`)!
  const colour = board.values.find(v => v.value === sku.value) ?? board.common
  const assets = assetMap(read), languages = at?.languages ?? null
  const show = (id: string): Pick<BoardTile, 'shown' | 'language' | 'exact' | 'why'> => { const picked = languages ? pickVersion(id, assets, languages, read.mainLanguage) : null; return { shown: picked?.assetId ?? id, language: worded(picked?.language ?? assets.get(id)?.languageTag), exact: picked?.exact ?? true, ...(picked?.elsewhere ? { why: onlyFor(picked.language) } : {}) } }
  // The Common photos the size does not hold itself, also one that stands in the row of its colour: the size is sent it.
  const linked = commonFollows(board.channel, d) ? board.common.tiles : []
  const live = at && d ? saleOf(read, at, place) : () => null
  let slot = 0
  const placed = (tile: BoardTile): BoardTile => {
    const { why: _why, ...rest } = tile, why = show(tile.id).why ?? notTaken(board.channel, assets.get(tile.shown)) ?? (slot < colour.capacity ? undefined : NO_SLOT)
    if (why) return { ...rest, why, slot: null, sale: null }
    const here = slot++
    return { ...rest, slot: slotName(here), sale: live(`sku:${productId}`, here, tile.shown) }
  }
  const own = set.items.map((id, i): BoardTile => ({ id, ...show(id), index: i, slot: null, sale: null }))
  const tiles = (sku.own ? [...own, ...linked.filter(l => !own.some(o => o.shown === l.shown)).map(l => ({ ...l, index: null }))] : colour.tiles.map(t => ({ ...t, index: null }))).map(placed)
  const mark = sku.own ? `Own for ${sku.short}` : null
  const reset = set.source === null ? null : set.source === 'SHARED' ? { view: { layer: 'SHARED' as const }, text: 'Show the photos of its colour again' } : d ? rowReset(read, view, set, d) : null
  return { ref: `sku:${productId}`, kind: 'sku', label: sku.label, value: sku.value, line: sku.sku, tiles, own: sku.own ? set.items.length : 0, capacity: colour.capacity, count: Number.isFinite(colour.capacity) ? `${tiles.filter(t => t.slot).length} of ${colour.capacity} slots` : plural(tiles.length, 'photo'), mark, from: mark ? null : `Same as ${colour.label}`, reset, held: null }
}

const worded = (tag: string | null | undefined) => tag && tag !== 'zxx' && tag !== 'mul' ? tag : null

/** "Is the photo in this slot on sale?" for the rows of the board. */
function saleOf(read: MediaRead, at: PlaceLayout, place: PlaceRead | null): (row: string, slot: number, shown: string) => SlotState | null {
  if (!place?.live.readAt) return () => null
  const { d, layout } = at
  if (d.channel === 'AMAZON') {
    // One colour, many sizes: a photo is new when any of its sizes does not show it.
    const rows = saleRows(read, place, at), stack = viewStack(read, viewOf(at.at)), alone = new Set(read.family.variants.map(v => `sku:${v.productId}` as MediaSetRef).filter(ref => resolveSet(stack, ref).source !== null))
    return (row, slot) => {
      // A size with photos of its own says nothing about the row of its colour.
      const states = rows.filter(r => row === 'common' || row.startsWith('sku:') ? r.members.includes(row) : r.value !== null && `value:${r.value}` === row && r.members.some(m => !alone.has(m as MediaSetRef))).flatMap(r => r.slots.filter(s => s.index === slot).map(s => s.state)).filter((s): s is SlotState => !!s)
      return states.find(s => s.match === 'DIFFERENT') ?? states.find(s => s.match === 'NOT_KNOWN') ?? states[0] ?? null
    }
  }
  const state = (row: string, slot: number, shown: string) => slotState(place.live.rows.find(r => r.row === row)?.slots.find(s => s.slot === serverSlot(d.channel, slot)), place.rows.find(r => r.row === row)?.slots.find(s => s.slot === serverSlot(d.channel, slot))?.assetId ?? null, shown)
  if (d.channel === 'EBAY' || ('products' in layout && layout.products?.length)) return state
  // A shop shows one gallery: each photo is looked up where it stands there.
  const gallery = 'media' in layout ? layout.media : 'images' in layout ? layout.images : []
  return (_row, _slot, shown) => { const index = gallery.indexOf(shown); return index < 0 ? null : state('gallery', index, shown) }
}

// ── Edits ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The row of one SKU that shows its colour's photos gets them as its own first: a change there must not empty the row. */
export function ownFirst(row: Pick<BoardRow, 'ref' | 'kind' | 'mark' | 'tiles'>, colour: Pick<BoardRow, 'tiles'> | null): MediaOp[] {
  if (row.kind !== 'sku' || row.mark) return []
  return [{ op: 'replace', set: row.ref, assetIds: (colour?.tiles ?? row.tiles).filter(t => t.index !== null || !colour).map(t => t.id) }]
}

/** Photos into a row at a slot. The ones it holds already (or another language of) are left out and named. */
export function insertOps(read: MediaRead, row: BoardRow, ids: readonly string[], index: number, colour: BoardRow | null = null): { ops: MediaOp[]; added: string[]; there: string[] } {
  const same = sameGroupOf(read), before = ownFirst(row, colour), held = before.length ? (before[0] as { assetIds: string[] }).assetIds : row.tiles.filter(t => t.index !== null).map(t => t.id)
  const added: string[] = [], there: string[] = []
  for (const id of ids) (held.some(h => same(h, id)) || added.some(a => same(a, id)) ? there : added).push(id)
  if (!added.length) return { ops: [], added, there }
  return { ops: [...before, { op: 'insert', set: row.ref, assetIds: added, index: Math.min(index, held.length) }], added, there }
}

/** One photo from its slot to another one, in the same row or another. `index` = where it stands afterwards. */
export function moveOps(read: MediaRead, from: BoardRow, id: string, to: BoardRow, index: number, colours: { from: BoardRow | null; to: BoardRow | null } = { from: null, to: null }): MediaOp[] {
  if (from.ref === to.ref) {
    const before = ownFirst(from, colours.from), held = before.length ? (before[0] as { assetIds: string[] }).assetIds : from.tiles.filter(t => t.index !== null).map(t => t.id)
    const at = Math.min(index, held.length - 1)
    return held.indexOf(id) === at ? [] : [...before, { op: 'move', from: from.ref, to: to.ref, assetId: id, index: at }]
  }
  const same = sameGroupOf(read), before = [...ownFirst(from, colours.from), ...ownFirst(to, colours.to)]
  const held = to.kind === 'sku' && !to.mark ? (colours.to?.tiles ?? []).filter(t => t.index !== null).map(t => t.id) : to.tiles.filter(t => t.index !== null).map(t => t.id)
  if (held.some(h => same(h, id))) return []
  return [...before, { op: 'move', from: from.ref, to: to.ref, assetId: id, index: Math.min(index, held.length) }]
}

/** Is this photo (or another language of it) in this set of this place? For the ticks of "Also use in …". */
export function holds(read: MediaRead, at: PlaceRef, ref: MediaSetRef, id: string): string | null {
  const same = sameGroupOf(read)
  return resolveSet(viewStack(read, viewOf(at)), ref).items.find(x => same(x, id)) ?? null
}

// ── What is on sale, as my photos ───────────────────────────────────────────────────────────────────────────────

/**
 * "Bring in live photos": the edits that make this place show exactly what is on sale. `photoOf` = the library photo of each
 * live address. Amazon keeps a list per SKU: what every colour shows at its end becomes Common, a colour whose sizes agree
 * becomes the colour's row, and a size that differs gets photos of its own. `axis`: what the photos of this place vary by now;
 * it changes when the channel shows it otherwise (one gallery for all, or a row for each colour).
 */
export function liveOps(at: PlaceLayout, place: PlaceRead, photoOf: (url: string) => string | null, axis?: string | null): MediaOp[] {
  const ops = liveRows(at, place, photoOf)
  if (axis === undefined || !['AMAZON', 'EBAY'].includes(at.d.channel) || !ops.length) return ops
  const varies = ops.flatMap(op => op.op === 'replace' && op.set.startsWith('value:') ? [op.set.slice(6).split(':')[0]] : [])[0] ?? null
  return varies === axis ? ops : [{ op: 'axis', axis: varies }, ...ops]
}
function liveRows(at: PlaceLayout, place: PlaceRead, photoOf: (url: string) => string | null): MediaOp[] {
  const list = (row: PlaceRead['live']['rows'][number]) => [...new Set(row.slots.filter(s => s.url && s.slot !== 'SWCH' && s.slot !== 'Variant').flatMap(s => photoOf(s.url!) ?? []))]
  const rows = place.live.rows.filter(r => !r.error)
  const ops: MediaOp[] = [], replace = (set: MediaSetRef, assetIds: string[]) => ops.push({ op: 'replace', set, assetIds })
  if (at.d.channel === 'AMAZON') {
    const skus = rows.filter(r => r.row.startsWith('sku:')), values = [...new Set(skus.map(r => r.value).filter((v): v is string => !!v))]
    const colours = values.map(value => {
      const members = skus.filter(r => r.value === value).map(r => ({ r, photos: list(r) }))
      const signs = members.map(m => m.photos.join('|')), most = signs.reduce((best, s) => signs.filter(x => x === s).length > signs.filter(x => x === best).length ? s : best, signs[0] ?? '')
      return { value, members, photos: members.find(m => m.photos.join('|') === most)?.photos ?? [] }
    })
    let tail = 0
    if (colours.length > 1) while (colours.every(c => c.photos.length > tail + 1 && c.photos.at(-1 - tail) === colours[0].photos.at(-1 - tail))) tail++
    const common = tail ? colours[0].photos.slice(-tail) : []
    const without = (photos: string[]) => common.length && common.every((id, i) => photos.at(i - common.length) === id) ? photos.slice(0, -common.length) : photos
    replace('common', values.length ? common : list(rows.find(r => r.row === 'common') ?? skus[0] ?? rows[0]))
    for (const c of colours) {
      replace(`value:${c.value}`, without(c.photos))
      for (const m of c.members) if (m.photos.join('|') !== c.photos.join('|')) replace(m.r.row as MediaSetRef, without(m.photos))
    }
    return ops
  }
  for (const row of rows) {
    if (row.row === 'gallery') replace('common', list(row))
    else if (!row.row.startsWith('sku:')) replace(row.row as MediaSetRef, list(row))
  }
  return ops
}

/** What a photo is called where only its id is known. */
export const photoLabel = (read: MediaRead, id: string) => { const card = cardOf(read)(id); return read.library.find(a => a.id === card)?.label ?? 'A deleted photo' }
export const photoOf = (read: MediaRead, id: string): LibraryAsset | null => { const card = cardOf(read)(id); return read.library.find(a => a.id === card) ?? null }
export type { MediaAsset }
