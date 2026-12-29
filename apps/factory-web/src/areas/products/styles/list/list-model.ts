import type { AskedProduct } from '../../../../record-panels/protection/view/ManyProtection'
import type { ReactNode } from 'react'
import type { ProductRow, StyleRow } from '../api'
import { PROTECTION_GROUPS, protectionGroup } from '@nexus/factory-domain/product/styles/protects-by-name'
import { storeUrl } from '../../../../record-panels/store'
import type { LooksState } from '../gallery/gallery-model'
import { moneyText, viewOf, type Grains, type StyleAbilities, type StyleListView } from '../model'
// B-W2b-237 (SCR-343): the release column's completeness and Set season.
import type { ListGate, SeasonResult } from './depth/model'
import type { GateSummaryRow } from '../record/overview/api'
// B-TH-251: "Add to project" (the bulk bar's button and its dialog).
import type { AddToListPart, AddToProjectActions, AddToRecord } from '../../projects/add-to/model'
import { isOneSize } from '@nexus/factory-domain/product/sheet/paper'
// N33: the filter bar above the list.
import { STYLE_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { addressBar, termOfAddress, valuesIn, withoutField } from '../../../../list-frame/filters/model'
import { sized } from '../../../../lib/size'

export interface StyleFilters {
  view: StyleListView
  q: string
  /** A product type (JACKET …) or '' for every type. */
  type: string
  /** A PPE category or '' for every one. */
  ppe: string
  /** owb-pd4 (step 4.1): the family "Made for ⟨customer⟩" — the customer's party id, or '' (absent) for every product. */
  brand?: string
  /** owb-pd5 (step 5.0; pd4s `family=`): "Our range" or "Made for a customer"; '' (absent): both. */
  family?: '' | Family
  /** N33: the filter bar's term (`?f=`). */
  f: string
}

export type Family = 'OUR_RANGE' | 'FOR_CUSTOMER'
export const FAMILIES: readonly Family[] = ['OUR_RANGE', 'FOR_CUSTOMER']
export const isFamily = (value: string | null | undefined): value is Family => (FAMILIES as readonly string[]).includes(value ?? '')

const PPE_CATEGORIES = ['NOT_PPE', 'CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III']

/** The filters in the address (`?view=waiting&type=<product type id>&ppe=CATEGORY_II&brand=<customer>&q=…&f=…`), so a filtered list can be shared. */
export function filtersOf(params: { get(name: string): string | null } | null): StyleFilters {
  const type = params?.get('type') ?? ''
  const ppe = params?.get('ppe') ?? ''
  // owb-pd4 (step 4.1): the family "Made for ⟨customer⟩" — a party id (the API checks it; another brand's answers nothing).
  const brand = (params?.get('brand') ?? '').trim().slice(0, 64)
  // owb-pd5 (step 5.0): our range or made for a customer (pd4s `family=`).
  const family = params?.get('family')
  return { view: viewOf(params?.get('view')), q: params?.get('q') ?? '', type: isTypeId(type) ? type : '', ppe: PPE_CATEGORIES.includes(ppe) ? ppe : '', brand, family: !brand && isFamily(family) ? family : '', f: termOfAddress(params) }
}

export function searchOf(filters: StyleFilters): string {
  const search = new URLSearchParams()
  if (filters.view !== 'open') search.set('view', filters.view)
  if (filters.type) search.set('type', filters.type)
  if (filters.ppe) search.set('ppe', filters.ppe)
  if (filters.brand) search.set('brand', filters.brand)
  else if (filters.family) search.set('family', filters.family)
  if (filters.q.trim()) search.set('q', filters.q.trim())
  if (filters.f) search.set('f', filters.f)
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** N33: the bar beside the older terms: ONE type, protection, customer stays its own address term (the chips read them), ONE status its own chip. */
export const STYLE_BAR = addressBar<typeof STYLE_FILTERS, StyleFilters>(STYLE_FILTERS, {
  single: { type: 'type', ppe: 'ppe', customer: 'brand' },
  views: { key: 'view', field: 'status', states: { drafts: 'DRAFT', waiting: 'READY', active: 'ACTIVE', archived: 'ARCHIVED' }, all: 'all', base: 'open', excludes: { orders: ['READY', 'ACTIVE', 'ARCHIVED'] } },
  older: { family: (filters) => filters.family },
  cleared: { family: '' },
})

/** What the rows are read with: every filter in the bar's one term; a status asked looks in every product, not only in the open ones. */
export function rowsQuery(filters: StyleFilters): { status: 'OPEN' | 'ALL'; q: string; f: string | undefined; fromOrders?: boolean } {
  const f = STYLE_BAR.term(filters)
  if (filters.view === 'orders') return { status: 'ALL', q: filters.q, f: f || undefined, fromOrders: true }
  return { status: filters.view === 'all' || valuesIn(STYLE_FILTERS, f, 'status').length > 0 ? 'ALL' : 'OPEN', q: filters.q, f: f || undefined }
}

// ---- owb-pd-lm1 (look match A1, prototype prodList): the card's two chip rows — the saved views WITH their counts, then ONE type choice
/** The status chips, in the prototype's order (each with its own count read). */
export const CHIP_VIEWS = ['open', 'orders', 'drafts', 'waiting', 'active', 'archived'] as const satisfies readonly StyleListView[]
/**
 * owr-s4-f1 (finish row 1; prototype prod.js:55 + :157, core.js:201 KIND_WORD "Race suit · Jacket · Gloves · Hoodie · T-shirt · Molded
 * part"): the type chips — of the list and of "A new product" — are the factory's OWN product types (B-W2b-221: its ACTIVE product type
 * profiles, data), never a fixed list of kinds. One chip: the type's id, its name and its kind (the API's product type).
 */
export interface TypeChip {
  readonly id: string
  readonly name: string
  readonly productType: StyleRow['productType']
  /** What its products are by the factory's own word (their protection); left out or null: nobody said. */
  readonly says?: ProductRow['ppeCategory'] | null
}
/** The API's kinds: "A new product" offers them only while the factory has no product type of its own (a new factory). */
export const KIND_CHIPS: readonly StyleRow['productType'][] = ['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST', 'OTHER']
/** A product type's id in the address (`type=<id>`). */
export const isTypeId = (value: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
/** The one pressed chip of the type row: 'all' · `family:OUR_RANGE` · `family:FOR_CUSTOMER` · `type:<type id>` (a customer from the address counts as "made for a customer"). */
export function typeChoiceOf(filters: StyleFilters): string {
  // N33: what the bar asks counts too; several values at once are no chip ('': none is pressed).
  const term = STYLE_BAR.term(filters)
  const [types, customers, families] = (['type', 'customer', 'family'] as const).map((key) => valuesIn(STYLE_FILTERS, term, key)) as [readonly string[], readonly string[], readonly string[]]
  if (types.length > 0) return types.length === 1 ? `type:${types[0]}` : ''
  if (customers.length > 0) return 'family:FOR_CUSTOMER'
  return families.length === 0 ? 'all' : families.length === 1 ? `family:${families[0]}` : ''
}
/** The filters after a chip of the type row: one choice at a time, as the prototype's row (a type clears the family, and back). */
export function withTypeChoice(filters: StyleFilters, choice: string): StyleFilters {
  const f = ['type', 'family', 'customer'].reduce(withoutField, filters.f) // N33: the chip takes the place of what the bar asked of these
  if (choice.startsWith('type:')) return { ...filters, type: choice.slice(5), family: '', brand: '', f }
  const family = choice.startsWith('family:') ? choice.slice(7) : ''
  return { ...filters, type: '', brand: '', family: isFamily(family) ? family : '', f }
}
/** The status chip of a product: its tone and icon (prototype PROD_ST: active ✓✓ green, draft a file, archived a lock).
 *  owb-pd-wf2 (W10): the DS success pill is blue in this theme, so Active also takes the grid's emerald tone (`emerald`), as the
 *  order sheet's life chips do (owr-s2-5); the tone stays `success` for its meaning. */
export type StatusLook = { tone: 'success' | 'neutral'; icon: 'checks' | 'check' | 'file' | 'lock'; emerald?: true; violet?: true }
export const STATUS_LOOK: Record<StyleRow['status'], StatusLook> = {
  ACTIVE: { tone: 'success', icon: 'checks', emerald: true },
  DRAFT: { tone: 'neutral', icon: 'file' },
  ARCHIVED: { tone: 'neutral', icon: 'lock' },
}
/** owr-s4-14b (look SP-1 a; prototype prod.js:15 PROD_ST.ready = ['violet', 'Ready for release', 'check'], :37 a draft with no gap): a
 *  DRAFT product with nothing before release (the ONE count is 0) wears ONE violet "✓ Ready for release" chip, on the list, the phone
 *  card and the band. */
export const READY_LOOK: StatusLook = { tone: 'neutral', icon: 'check', violet: true }
/** "Rev 1 released · Rev 2 draft" — plain words, as the prototype's revision column and band chip. */
export function revisionWords(row: Pick<StyleRow, 'releasedRevision' | 'draftRevision'>): ListWords[] {
  return [
    ...(row.releasedRevision !== null ? [{ key: 'list.rev.released', params: { revision: row.releasedRevision } }] : []),
    ...(row.draftRevision !== null ? [{ key: 'list.rev.draft', params: { revision: row.draftRevision } }] : []),
  ]
}
// owr-s4-f8: ONE rule with the portal's "A new design" — it lives in factory-domain now.
export { codeFromName } from '@nexus/factory-domain/product/styles/code'
// ---- end owb-pd-lm1

// ---- owb-pd-wf1 (walk O11): "A new product" has no Code field — the code is made from the name, and stays the server's rule ----
export { CODE_TRIES, codeTry, isStyleCode } from '@nexus/factory-domain/product/styles/code'
// ---- end owb-pd-wf1

/** The kinds "A new product" offers: the factory's own, by name; the API's only while it has none (their id is no id of the library). */
export const kindsOffered = (types: readonly TypeChip[] | null, word: (kind: StyleRow['productType']) => string): TypeChip[] => (types && types.length > 0 ? [...types] : types === null ? [] : KIND_CHIPS.map((kind) => ({ id: `kind:${kind}`, name: word(kind), productType: kind })))
export const isOwnKind = (kind: Pick<TypeChip, 'id'>): boolean => !kind.id.startsWith('kind:')

// ---- owb-pd4 (step 4.1; design § 5q "Office › Products", prototype prod.js prodList) — the Products list, pure ----------------------

/**
 * The list's columns, in the design's order: the picture first; the agreed price only with the price grain, the margin only with the
 * margin grain (pd1 marks `marginPct` money.margin, as price lists and margins do today: a cost grain alone would give the price away).
 */
export type ProductColumn = 'picture' | 'product' | 'type' | 'status' | 'revision' | 'sizes' | 'protection' | 'orders' | 'price' | 'margin'
export function productColumns(grains: Pick<Grains, 'price' | 'margin'>): ProductColumn[] {
  // owb-pd-lm1 (look match A1): no ⋯ column — the prototype's table has none (the name opens the product; a copy starts from its own ⋯ › Duplicate).
  return ['picture', 'product', 'type', 'status', 'revision', 'sizes', 'protection', 'orders', ...(grains.price ? (['price'] as const) : []), ...(grains.margin ? (['margin'] as const) : [])]
}

/** A key of the products catalogue and its params. */
export interface ListWords {
  key: string
  params?: Record<string, string | number>
}

/** The family: the row's own word when the API sends it (pd1), else the customer it is made for (empty: our range). */
export const familyOf = (row: Pick<ProductRow, 'family' | 'brand'>): Family => row.family ?? (row.brand ? 'FOR_CUSTOMER' : 'OUR_RANGE')

/** "Our range" / "Made for ⟨customer⟩". */
export function familyWords(row: Pick<ProductRow, 'family' | 'brand'>): ListWords {
  return familyOf(row) === 'FOR_CUSTOMER' ? { key: 'family.madeFor', params: { customer: row.brand?.name ?? '—' } } : { key: 'family.ourRange' }
}

/** The type: the product type profile's name when set (S4 settle 1: "Hoodie", "Molded part"), else the kind's word. */
export function typeWords(row: Pick<ProductRow, 'typeName' | 'productType'>): { text: string } | ListWords {
  return row.typeName?.trim() ? { text: row.typeName.trim() } : { key: `productType.${row.productType}` }
}

/** The agreed price range (price grain; lowest–highest over every customer's agreed price), or null: none, or not in the role. */
export function agreedText(range: { readonly low: string; readonly high: string; readonly currency: string } | null | undefined, locale: 'it' | 'en'): string | null {
  if (!range) return null
  const low = moneyText(range.low, range.currency, locale)
  return Number(range.low) === Number(range.high) ? low : `${low} – ${moneyText(range.high, range.currency, locale)}`
}

/**
 * Where the margin comes from (margin grain): the kept standard cost; owr-s4-6 (owr-s4-5 step 2, C11): the rough standard of its kind
 * (typed in Products › Settings › Types); else the middle of the kept costs of its kind. Null: no margin.
 */
export const marginHintKey = (row: Pick<ProductRow, 'marginPct' | 'marginFrom'>): string | null =>
  row.marginPct == null ? null : row.marginFrom === 'ROUGH' ? 'list.margin.fromRough' : row.marginFrom === 'KIND' ? 'list.margin.fromKind' : 'list.margin.fromKept'

/** "S–XXL, base L" / its one size / "Made to measure" / "—" (owb-pd-lm1: one line, as the prototype's Sizes column). */
/** owr-s4-11 (look SP-1; prototype prodList "One size"): the codes a one-size scale names its only size with — owr-s4-15b (C4): the
 *  domain's ONE rule (product/sheet/paper isOneSize), the Overview's and the PDF's too. */

export function sizesWords(row: Pick<ProductRow, 'sizes' | 'mtmAllowed'> & { readonly baseSize?: string | null }): ListWords | { text: string } {
  if (row.sizes.length === 1) return isOneSize(row.sizes[0]!) ? { key: 'list.oneSize' } : { text: sized(row.sizes[0]!) }
  if (row.sizes.length > 1) {
    const range = `${row.sizes[0]}–${row.sizes[row.sizes.length - 1]}`
    return row.baseSize ? { key: 'list.sizesBase', params: { range: sized(range), base: sized(row.baseSize) } } : { text: sized(range) }
  }
  return row.mtmAllowed ? { key: 'list.mtm' } : { text: '—' }
}

/** Nobody said yet if it protects, or a "no" waits to be looked at once more: it is asked in the window. */
export const waitsForAnswer = (row: Pick<ProductRow, 'protectionSaid' | 'unsureNo' | 'status'>): boolean => (!row.protectionSaid || row.unsureNo === true) && row.status !== 'ARCHIVED'

/** Protection: "Not said yet", "CE AA" (the class of a PPE product), "No class" (owr-s4-f11 W9: P prod.js:52), or none for a product that is not PPE. */
/** A product as "Does it protect the rider?" asks about it. */
export const askedOf = (row: Pick<ProductRow, 'id' | 'code' | 'name' | 'ppeCategory' | 'productType' | 'alsoCalled' | 'unsureNo'>): AskedProduct => ({
  id: row.id,
  code: row.code,
  name: row.alsoCalled ? `${row.name} (${row.alsoCalled})` : row.name,
  began: row.ppeCategory === 'NOT_PPE' && !row.unsureNo,
  ...(row.unsureNo ? { saidNo: true } : {}),
  group: protectionGroup({ productType: row.productType, name: row.name, description: row.alsoCalled ?? null }),
})
/**
 * Those that are asked together: riding clothing, then protectors, boots and what else protects by its words, then what nobody can tell from its
 * name, and last what is surely harmless. One answer fits each window, and only the harmless ones stand ticked for a "no".
 */
export const askedFirst = (products: readonly AskedProduct[]): AskedProduct[] =>
  PROTECTION_GROUPS.map((group) => products.filter((product) => product.group === group)).find((together) => together.length > 0) ?? []
export const waitsForWord = (words: ListWords): boolean => 'key' in words && (words.key === 'list.protection.noClass' || words.key === 'list.protection.notSaid' || words.key === 'list.protection.unsureNo')
export function protectionWords(row: Pick<ProductRow, 'ppeCategory' | 'ppeClass' | 'protectionSaid' | 'unsureNo'>): ListWords | null {
  if (!row.protectionSaid) return { key: 'list.protection.notSaid' }
  if (row.unsureNo) return { key: 'list.protection.unsureNo' }
  if (row.ppeCategory === 'NOT_PPE') return null
  return row.ppeClass ? { key: 'list.protection.ce', params: { class: row.ppeClass } } : { key: 'list.protection.noClass' }
}

/** The main picture of a row from the looks read (the gallery's addresses through this app), or null: none, or not read yet. */
export function pictureSrcOf(looks: LooksState | undefined, styleId: string): string | null {
  const url = looks?.status === 'ready' ? looks.byStyle[styleId]?.picture?.look?.url : undefined
  if (!url) return null
  if (url.startsWith('data:image/')) return url
  try {
    return storeUrl(url)
  } catch {
    return null
  }
}

/**
 * owr-s4-14b (look SP-1 c / C4; design prod.js:35 prodGaps, read by :52 the list, :64 the band, :84 the Overview): THE ONE count of "n
 * things before release" — the list, the band and the Overview each read it, never a count of their own. It is the release gate's
 * blockers of the newest draft (the gate summary): what holds the release (a warning never does: the domain's `releasable` = no
 * blocker), so 0 = "Ready for release" (the server's list filter reads the same gate). Null: no draft checked, or not read yet.
 */
export function thingsBeforeRelease(summary: Pick<GateSummaryRow, 'checked' | 'blockers' | 'revision'> | null | undefined): number | null {
  if (!summary || !summary.checked || summary.revision?.status !== 'DRAFT') return null
  return summary.blockers
}

/** "n things before release" of a list row: the ONE count above, of its gate summary (null: no draft, or not read yet). */
export function thingsBefore(row: Pick<ProductRow, 'id' | 'draftRevision'>, gate: ListGate | undefined): number | null {
  return row.draftRevision === null ? null : thingsBeforeRelease(gate?.byStyle[row.id])
}

/** One card of the phone list (under 720 px; 375 px with no sideways scroll): money only with its grain. */
export interface ProductCard {
  id: string
  code: string
  name: string
  picture: string | null
  family: ListWords
  type: { text: string } | ListWords
  sizes: ListWords | { text: string }
  protection: ListWords | null
  orders: number | null
  price: string | null
  margin: { pct: string; hint: string | null } | null
}
export function productCardOf(row: ProductRow, options: { grains: Pick<Grains, 'price' | 'margin'>; looks?: LooksState; locale: 'it' | 'en' }): ProductCard {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    picture: pictureSrcOf(options.looks, row.id),
    family: familyWords(row),
    type: typeWords(row),
    sizes: sizesWords(row),
    protection: protectionWords(row),
    orders: row.orders ?? null, // owr-s5-f5a (row 7; prod.js:34 + :52)
    price: options.grains.price ? agreedText(row.agreedRange ?? null, options.locale) : null,
    margin: options.grains.margin && row.marginPct != null ? { pct: row.marginPct, hint: marginHintKey(row) } : null,
  }
}
// ---- end owb-pd4

export interface StylesListViewModel {
  prefix: string
  can: StyleAbilities
  /** Money grains (A1 §2.6): owb-pd4 — the agreed price needs `price`, the margin (from the kept cost) `cost`. */
  grains: Grains
  /** owb-pd4 (step 4.1): the main picture of each row on screen (the gallery's looks read); absent: no picture column yet. */
  looks?: LooksState
  filters: StyleFilters
  /** owr-s4-f1: the factory's own product types (ACTIVE), the type chips; null or absent while unread (no type chip then). */
  types?: readonly TypeChip[] | null
  rows: { items: ProductRow[] | null; more: boolean; count: number | null; problem: string | null }
  /** The status chips' counts (owb-pd-lm1: the tiles' counts, Open too): null while unknown (drawn "—", never 0). */
  tiles: Partial<Record<StyleListView, number | null>>
  /** Live changes waiting behind "N updates · Show". */
  updates: number
  /** "A new product", drawn by its own container (../new) while it is open. */
  newWindow?: ReactNode
  busy: boolean
  notice: { key: string; tone: 'info' | 'success' | 'warning' | 'danger'; params?: Record<string, string | number> } | null
  /** Design cases: the rows already selected, the focused row. */
  selected?: string[]
  focusRow?: number
  /** Design cases: the phone card list (below 720 px) drawn whatever the width. */
  phone?: boolean
  /** B-W2b-237 (SCR-343): the release gate summed up per row (absent: W1's readiness only). */
  gate?: ListGate
  /** B-W2b-237: Set season's outcome (the pop-up says it), and the design cases' pop-up already open. */
  season?: { result: SeasonResult | null; open?: boolean }
  /** B-TH-251: "Add to project" on the selected styles (absent: no button). */
  addToProject?: AddToListPart
}

export interface StylesListActions {
  onFilters?: (filters: StyleFilters) => void
  onRetry?: () => void
  onMore?: () => void
  onShowUpdates?: () => void
  onOpen?: (id: string) => void
  onExport?: (ids: string[]) => void
  onArchiveMany?: (ids: string[], reason: string) => Promise<boolean>
  onNewStyle?: () => void
  /** "New from orders": fill this empty draft from a product like it. */
  onFill?: (id: string) => void
  onDismissNotice?: () => void
  /** "Does it protect the rider?" for the ticked products nobody spoke about yet: the window with their names. */
  onProtection?: (products: readonly AskedProduct[]) => void
  /** "Bring in your shop's products…"; absent: not this person's. */
  onShop?: () => void
  /** B-W2b-237: Set season on the selected styles (null clears it); the pop-up closing clears the outcome. */
  onSetSeason?: (ids: string[], season: string | null) => Promise<void>
  onSeasonClosed?: () => void
  /** B-TH-251: "Add to project" on the selected styles (each by its code), and its dialog. */
  onAddToProject?: (records: AddToRecord[]) => void
  addToProject?: AddToProjectActions
}
