import { isOneSize } from '@nexus/factory-domain/product/sheet/paper'
import type { Locale } from '../../../lib/i18n/locales'
import { isRange, type CataloguePicture, type RangeFilter, type StyleCard } from './api'
import { storeUrl } from '../../../record-panels/store'

/**
 * The Catalogue (B-W2b-194; design portal.customer.catalogue, SCR-226), pure: the page's address and its filters, the
 * chips in use, a style's name in the page's language, its PPE category and product type as keys of our catalogue (the
 * API's English words are dropped), why "Add to order" or "Start an order" cannot act. owr-s4-19: no J / K walk (the style window went).
 * owr-f1-b: no address writer (`catalogueHref` and its view list had no caller; the page only reads its filters).
 */

export const NS = 'portal-ordering'

/**
 * owr-s4-33 (plan row 13; the Owner's 4A of 2026-12-02: "a portal product with no agreed price shows NO price"; design prod.js:42
 * `priceWord = (r) => r[0] === r[1] ? eur(r[0]) : \`${eur(r[0])} – ${eur(r[1])}\``, :82 "Your price", :148 the card's green flag): the
 * customer's AGREED price as the design says it — one price, or the lowest – the highest (`range`); null: nothing agreed, or not in the
 * person's grain — then no price is drawn at all (never the price list's "from €"). ONE rule for the Products cards, the picker's cards
 * and the product page.
 */
export function agreedPriceText(agreed: { readonly low: string; readonly high: string } | null | undefined, currency: string, price: (value: string, currency: string) => string | null): { readonly text: string; readonly range: boolean } | null {
  if (!agreed) return null
  const low = price(agreed.low, currency)
  if (low === null) return null
  const range = Number(agreed.low) !== Number(agreed.high)
  const high = range ? price(agreed.high, currency) : null
  return range && high !== null ? { text: `${low} – ${high}`, range: true } : { text: low, range: false }
}

export interface CatalogueFilters {
  q: string
  category: string | null
  season: string | null
  ppe: string | null
  range: RangeFilter
}

/** The filters an address holds (`?q=&category=&season=&ppe=&range=`). */
export function filtersOf(search: { get: (name: string) => string | null } | null): CatalogueFilters {
  const text = (name: string) => {
    const value = search?.get(name)?.trim() ?? ''
    return value === '' ? null : value.slice(0, 80)
  }
  const range = search?.get('range')
  return { q: text('q') ?? '', category: text('category'), season: text('season'), ppe: text('ppe'), range: isRange(range) ? range : 'ALL' }
}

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
export function ppeWords(ppe: NonNullable<StyleCard['ppe']>, t: (key: string, params?: Readonly<Record<string, string | number>>) => string): string {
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

// owr-s4-34 (full list row 12): B-TH-276's "Ask about this style" (New order with the style carried in) went: the product page's
// "Ask for the change" is a real product change request now (product/use-change-asks).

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

/** Every word of the search in the product's name, code, kind or colours, as the page says them; and only its kind, when one is picked. */
export function productsFound(styles: readonly StyleCard[], ask: { readonly q: string; readonly kind: string | null }, words: { readonly locale: Locale; readonly kindWord: (type: string) => string }): StyleCard[] {
  const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const asked = plain(ask.q).split(/\s+/).filter((word) => word !== '')
  return styles.filter((style) => {
    if (ask.kind !== null && style.productType !== ask.kind) return false
    const hay = plain([styleName(style, words.locale), style.name, style.code, words.kindWord(style.productType), ...style.colours.map((colour) => colour.name)].join(' '))
    return asked.every((word) => hay.includes(word))
  })
}

/** The kinds the list has, to filter by; one kind alone is no choice. */
export const kindsOf = (styles: readonly StyleCard[]): string[] => {
  const kinds = [...new Set(styles.map((style) => style.productType))].sort()
  return kinds.length > 1 ? kinds : []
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
// owr-s4-f8: ONE rule with the server's "A new design" (factory-domain product/portal-designs).
import { NEW_DESIGN_KINDS, NEW_DESIGN_NAME_MAX, type NewDesignKind } from '@nexus/factory-domain/product/portal-designs/rules'
import { sized } from '../../../lib/size'
export { NEW_DESIGN_KINDS, NEW_DESIGN_NAME_MAX, type NewDesignKind }

/** The sizes a card says: "sizes 48–56", or "one size" (never the code of a scale with one). */
export const sizesWords = (range: string): [string, Readonly<Record<string, string>>] => (isOneSize(range) ? ['list.oneSize', {}] : ['list.sizes', { range: sized(range) }])
