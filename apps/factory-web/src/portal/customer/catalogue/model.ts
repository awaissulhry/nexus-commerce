import type { Locale } from '../../../lib/i18n/locales'
import { isRange, type CatalogueRead, type CataloguePicture, type RangeFilter, type StyleCard, type StyleDetail } from './api'
import { storeUrl } from '../../../record-panels/store'
// ---- B-TH-276 (P-CUS-CAT.lists): "Ask about this style" is New order's request like an e-mail with the style carried in.
import { newOrderHref } from '../neworder/model'
// ---- end B-TH-276

/**
 * The Catalogue (B-W2b-194; design portal.customer.catalogue, SCR-226), pure: the page's address and its filters, the
 * chips in use, a style's name in the page's language, its PPE category and product type as keys of our catalogue (the
 * API's English words are dropped), why "Add to order" or "Start an order" cannot act, and the J / K walk of the detail.
 */

export const NS = 'portal-ordering'

export const VIEWS = ['cards', 'list'] as const
export type CatalogueViewMode = (typeof VIEWS)[number]

export interface CatalogueFilters {
  q: string
  category: string | null
  season: string | null
  ppe: string | null
  range: RangeFilter
}

export const NO_FILTERS: CatalogueFilters = { q: '', category: null, season: null, ppe: null, range: 'ALL' }

/** The filters an address holds (`?q=&category=&season=&ppe=&range=`). */
export function filtersOf(search: { get: (name: string) => string | null } | null): CatalogueFilters {
  const text = (name: string) => {
    const value = search?.get(name)?.trim() ?? ''
    return value === '' ? null : value.slice(0, 80)
  }
  const range = search?.get('range')
  return { q: text('q') ?? '', category: text('category'), season: text('season'), ppe: text('ppe'), range: isRange(range) ? range : 'ALL' }
}

/** `/p/<party>/catalogue?…` with the filters, the view and the style on show. */
export function catalogueHref(prefix: string, filters: CatalogueFilters, extra: { view?: CatalogueViewMode | null; style?: string | null } = {}): string {
  const search = new URLSearchParams()
  if (filters.q.trim() !== '') search.set('q', filters.q.trim())
  if (filters.category) search.set('category', filters.category)
  if (filters.season) search.set('season', filters.season)
  if (filters.ppe) search.set('ppe', filters.ppe)
  if (filters.range !== 'ALL') search.set('range', filters.range)
  if (extra.view && extra.view !== 'cards') search.set('view', extra.view)
  if (extra.style) search.set('style', extra.style)
  const text = search.toString()
  return `${prefix}/catalogue${text ? `?${text}` : ''}`
}

/** How many filters are on (the phone's "Filters (n)"; the search is its own field). */
export const filterCount = (filters: CatalogueFilters): number => [filters.category, filters.season, filters.ppe].filter(Boolean).length + (filters.range !== 'ALL' ? 1 : 0)

/** The style's name in the page's language (its translation when it has one). */
export const styleName = (style: Pick<StyleCard, 'name' | 'nameI18n'>, locale: Locale): string => style.nameI18n?.[locale]?.trim() || style.name

const PPE_KEYS: Readonly<Record<string, string>> = {
  NOT_PPE: 'ppe.none',
  NONE: 'ppe.none',
  CATEGORY_I: 'ppe.cat1',
  CAT_I: 'ppe.cat1',
  CATEGORY_II: 'ppe.cat2',
  CAT_II: 'ppe.cat2',
  CATEGORY_III: 'ppe.cat3',
  CAT_III: 'ppe.cat3',
}
/** The PPE category's key in our catalogue (an unknown code: the generic "PPE"). */
export const ppeKey = (category: string): string => PPE_KEYS[category] ?? 'ppe.other'
export const isPpe = (category: string): boolean => ppeKey(category) !== 'ppe.none'

const TYPES = new Set(['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST', 'OTHER'])
/** The product type's key in our catalogue. */
export const typeKey = (type: string): string => (TYPES.has(type) ? `type.${type}` : 'type.OTHER')

/** The PPE line of a style: category, then the standard and class when it has them. */
export function ppeWords(ppe: StyleCard['ppe'], t: (key: string, params?: Readonly<Record<string, string | number>>) => string): string {
  const head = t(ppeKey(ppe.category))
  const tail = [ppe.standard, ppe.class ? t('ppe.class', { class: ppe.class }) : null].filter(Boolean).join(' · ')
  return tail ? `${head} · ${tail}` : head
}

export interface OrderFacts {
  /** The person may order (portal.orderRequests.manage). */
  mayOrder: boolean
  preview: boolean
  offline: boolean
}

/** Why "Add to order" / "Start an order" cannot act (a key), or null. */
export function orderHeld(facts: OrderFacts): string | null {
  if (!facts.mayOrder) return 'held.mayNotOrder'
  if (facts.preview) return 'held.preview'
  if (facts.offline) return 'held.offline'
  return null
}

// ---- B-TH-276 (P-CUS-CAT.lists; tree P-CUS-CAT "'Ask about this style' opens New order with the style as a line and the subject
// filled; 'Ask a question' opens the account conversation as a page, not a modal") ---------------------------------------------
/**
 * "Ask about this style": New order (`/orders/new?styles=<id>` — the request like an e-mail, not the catalogue door: only `way`,
 * `draft` or `reorder` open the door) carries the style in once — the subject "<code> <name>" and the message's line naming it
 * (neworder/request-model stylesText) — then the address forgets it. The style id is one the person's own catalogue listed: New
 * order reads it again through the portal's style read, so a style not open to this customer carries nothing (W12, W13).
 */
export const askStyleHref = (prefix: string, styleId: string): string => newOrderHref(prefix, { styles: [styleId] })

/** Why "Ask about this style" cannot open (a key), or null: it sends a request, so it needs the right to send one. */
export function askStyleHeld(facts: OrderFacts): string | null {
  if (!facts.mayOrder) return 'held.mayNotAsk'
  return orderHeld(facts)
}
// ---- end B-TH-276

/** The ids in the order shown (J / K in the detail walk the results). */
export const resultIds = (read: Pick<CatalogueRead, 'styles'> | null): string[] => (read ? read.styles.map((style) => style.id) : [])

/** The detail's size table: every size of the style's range a colour offers, a mark per colour. */
export function sizeMatrix(detail: StyleDetail['style']): { sizes: string[]; rows: { id: string; label: string; offered: boolean[] }[] } {
  const sizes: string[] = []
  for (const colourway of detail.colourways) for (const row of colourway.sizes) if (!sizes.includes(row.size)) sizes.push(row.size)
  return {
    sizes,
    rows: detail.colourways.map((colourway) => ({ id: colourway.id, label: `${colourway.name} (${colourway.code})`, offered: sizes.map((size) => colourway.sizes.some((row) => row.size === size && row.offered)) })),
  }
}

// ---- owb-pd-lm18 (look match A8 + A9, prototype prod.js prodCatalogue / prodSheetSvg): the cards' pictures, edge and words ----------

/** A picture's address through this app (the API's own path, or an inline image); null: an address this app does not show. */
export function pictureSrc(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.startsWith('data:image/')) return url
  try {
    return storeUrl(url)
  } catch {
    return null
  }
}

/**
 * The picture addresses the pictures read answered, KEPT ONLY where a style of this page's own read names that very file (the brand
 * wall in the web as well as the API's: a picture of another customer's style never lands in this page's model). `small` takes the
 * small copy when there. Keyed by file.
 */
export function picturesOf(styles: readonly Pick<StyleCard, 'id' | 'picture'>[], answer: readonly CataloguePicture[], small: boolean): Record<string, string> {
  const named = new Map(styles.flatMap((style) => (style.picture ? [[style.id, style.picture.fileId] as const] : [])))
  const out: Record<string, string> = {}
  for (const row of answer) {
    if (named.get(row.styleId) !== row.fileId) continue
    const src = pictureSrc(small ? (row.smallUrl ?? row.url) : row.url)
    if (src) out[row.fileId] = src
  }
  return out
}

/** The styles of a catalogue read whose cards have a picture to ask for. */
export const cardStyleIds = (styles: readonly StyleCard[]): string[] => styles.flatMap((style) => (style.picture ? [style.id] : []))

/** A colour the card's edge may take: a six-digit hex of the colour library, else none (the card keeps its own border). */
export const edgeOf = (style: Pick<StyleCard, 'colours'>): string | null => {
  const hex = style.colours[0]?.hex ?? null
  return hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : null
}

/** A card's face: its picture (only its own file), its coloured edge, and "Order it again…" once this customer ordered it. */
export function cardFaceOf(style: StyleCard, pictures: Readonly<Record<string, string>>): { picture: string | null; edge: string | null; again: boolean } {
  return { picture: style.picture ? (pictures[style.picture.fileId] ?? null) : null, edge: edgeOf(style), again: (style.orders ?? 0) > 0 }
}

// ---- owr-s4-6b (P8, prototype prod.js:153-158 productModal 'pnew' + :165 prodNew): "A new design" -------------------------------------

/** The design's six kinds of a new design, in its order (Race suit · Jacket · Gloves · Hoodie · T-shirt · Molded part; owr-s4-11, look
 *  SP-P8: the prototype's PROD_SIZES has Molded part too). */
export const NEW_DESIGN_KINDS = ['suit', 'jacket', 'gloves', 'hoodie', 'tee', 'molded'] as const
export type NewDesignKind = (typeof NEW_DESIGN_KINDS)[number]
/** The name is cut at 60 characters, as the design's field. */
export const NEW_DESIGN_NAME_MAX = 60

/** The garment-type codes a kind may meet in the factory's list (a draft names the codes it accepts: `madeToMeasure.garmentTypes`). */
const KIND_CODES: Readonly<Record<NewDesignKind, readonly string[]>> = {
  suit: ['SUIT', 'RACE_SUIT', 'RACESUIT'],
  jacket: ['JACKET'],
  gloves: ['GLOVES', 'GLOVE'],
  hoodie: ['HOODIE'],
  tee: ['TSHIRT', 'T_SHIRT', 'T-SHIRT', 'TEE'],
  molded: ['MOLDED', 'MOLDED_PART', 'MOULDED', 'MOULDED_PART'],
}

/**
 * The factory's garment type a kind names, among the ones the draft offers: its code (one of the kind's codes) or its English or
 * Italian name equal to the kind's words (case not counted); null: none fits (made to measure closed, or the factory has no such
 * type) — the line then says the kind in its words.
 */
export function garmentTypeOf(types: readonly { readonly code: string; readonly words: { readonly it: string; readonly en: string } }[], kind: NewDesignKind, kindWords: readonly string[]): { readonly code: string } | null {
  const named = kindWords.map((word) => word.trim().toLowerCase()).filter(Boolean)
  return types.find((type) => KIND_CODES[kind].includes(type.code.trim().toUpperCase())) ?? types.find((type) => [type.words.en, type.words.it].some((word) => named.includes(word.trim().toLowerCase()))) ?? null
}

/**
 * What "Ask the factory" sends through today's new-design path (no new server command): a draft order whose subject is the name, with
 * ONE line in the customer's words — the name, one piece, and the factory's garment type when one fits (the New order window's
 * "New: <kind>" line), else the kind's words before the name. The factory makes the product from it (office "Make style draft").
 */
export function newDesignLineOf(name: string, kindWord: string, garment: { readonly code: string } | null): { readonly kind: 'DESCRIBED'; readonly quantity: 1; readonly description: string; readonly garmentType?: string } {
  const text = name.trim().slice(0, NEW_DESIGN_NAME_MAX)
  return garment ? { kind: 'DESCRIBED', quantity: 1, description: text, garmentType: garment.code } : { kind: 'DESCRIBED', quantity: 1, description: `${kindWord}: ${text}` }
}
