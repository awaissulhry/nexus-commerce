import type { BrandRow, ProductRow, ScaleRow, StyleRow } from '../api'
import { storeUrl } from '../../../../record-panels/store'
import type { LooksState } from '../gallery/gallery-model'
import type { PpeValue, RangeValue } from '../forms'
import { moneyText, type Grains, type StyleAbilities, type StyleListView } from '../model'
// B-W2b-237 (SCR-343): the release column's completeness and Set season.
import type { ListGate, SeasonResult } from './depth/model'
import type { GateSummaryRow } from '../record/overview/api'
// B-TH-251: "Add to project" (the bulk bar's button and its dialog).
import type { AddToListPart, AddToProjectActions, AddToRecord } from '../../projects/add-to/model'
import { isOneSize } from '@nexus/factory-domain/product/sheet/paper'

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
}

export type Family = 'OUR_RANGE' | 'FOR_CUSTOMER'
export const FAMILIES: readonly Family[] = ['OUR_RANGE', 'FOR_CUSTOMER']
export const isFamily = (value: string | null | undefined): value is Family => (FAMILIES as readonly string[]).includes(value ?? '')

export const NO_FILTERS: StyleFilters = { view: 'open', q: '', type: '', ppe: '', brand: '', family: '' }

/** The filters beyond the saved view (the chips in the toolbar). */
export const extraFilterCount = (filters: StyleFilters): number => (filters.q.trim() ? 1 : 0) + (filters.type ? 1 : 0) + (filters.ppe ? 1 : 0) + (filters.brand || filters.family ? 1 : 0)

// ---- owb-pd5 (step 5.0): who it is for — our range, made for a customer (`family=`), or one customer (`brandPartyId`, from the address)
/** What the list read sends: `brandPartyId` for one customer, else `family=` (pd4s) — never both. */
export const whoQuery = (filters: Pick<StyleFilters, 'brand' | 'family'>): { brandPartyId?: string; family?: Family } =>
  filters.brand ? { brandPartyId: filters.brand } : filters.family ? { family: filters.family } : {}
// ---- end owb-pd5

// ---- owb-pd-lm1 (look match A1, prototype prodList): the card's two chip rows — the saved views WITH their counts, then ONE type choice
/** The status chips, in the prototype's order (each with its own count read). */
export const CHIP_VIEWS = ['open', 'drafts', 'waiting', 'active', 'archived'] as const satisfies readonly StyleListView[]
/**
 * owr-s4-f1 (finish row 1; prototype prod.js:55 + :157, core.js:201 KIND_WORD "Race suit · Jacket · Gloves · Hoodie · T-shirt · Molded
 * part"): the type chips — of the list and of "A new product" — are the factory's OWN product types (B-W2b-221: its ACTIVE product type
 * profiles, data), never a fixed list of kinds. One chip: the type's id, its name and its kind (the API's product type).
 */
export interface TypeChip {
  readonly id: string
  readonly name: string
  readonly productType: StyleRow['productType']
}
/** The API's kinds: "A new product" offers them only while the factory has no product type of its own (a new factory). */
export const KIND_CHIPS: readonly StyleRow['productType'][] = ['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST', 'OTHER']
/** A product type's id in the address (`type=<id>`). */
export const isTypeId = (value: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
/** The one pressed chip of the type row: 'all' · `family:OUR_RANGE` · `family:FOR_CUSTOMER` · `type:<type id>` (a customer from the address counts as "made for a customer"). */
export function typeChoiceOf(filters: StyleFilters): string {
  if (filters.type) return `type:${filters.type}`
  if (filters.brand) return 'family:FOR_CUSTOMER'
  return filters.family ? `family:${filters.family}` : 'all'
}
/** The filters after a chip of the type row: one choice at a time, as the prototype's row (a type clears the family, and back). */
export function withTypeChoice(filters: StyleFilters, choice: string): StyleFilters {
  if (choice.startsWith('type:')) return { ...filters, type: choice.slice(5), family: '', brand: '' }
  const family = choice.startsWith('family:') ? choice.slice(7) : ''
  return { ...filters, type: '', brand: '', family: isFamily(family) ? family : '' }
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
/** A product's code made from its name while the person has not typed one: letters and digits, words joined by "-", at most 24. */
export function codeFromName(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
  let code = ''
  for (const word of words) {
    const next = code ? `${code}-${word}` : word
    if (next.length > 24) break
    code = next
  }
  return code || (words[0] ?? '').slice(0, 24)
}
// ---- end owb-pd-lm1

// ---- owb-pd-wf1 (walk O11): "A new product" has no Code field — the code is made from the name, and stays the server's rule ----
/** A product code the server takes: 1 to 24 capital letters or digits, with . _ - inside. */
export const isStyleCode = (code: string): boolean => /^[A-Z0-9](?:[A-Z0-9._-]{0,22}[A-Z0-9])?$/.test(code)
/** How many codes "Make the draft" tries when one made from the name is taken already (the name's code, then -2 … -9). */
export const CODE_TRIES = 9
/** The code of try `n` (1 = the name's code; then the name's code cut to room for "-n"), never past 24 characters. */
export function codeTry(base: string, n: number): string {
  if (n <= 1) return base
  const tail = `-${n}`
  return `${base.slice(0, 24 - tail.length).replace(/[-._]+$/, '')}${tail}`
}
// ---- end owb-pd-wf1

export interface NewStyleDraft {
  companyId: string | null
  name: string
  productType: StyleRow['productType']
  /** owr-s4-f1: the factory's own product type picked (its kind is `productType`); null: none (a factory without types). */
  productTypeProfileId: string | null
  season: string
  brandPartyId: string | null
  range: RangeValue
  ppe: PpeValue
  mtmAllowed: boolean
}

export interface NewStyleModel {
  draft: NewStyleDraft
  scales: ScaleRow[] | null
  brands: BrandRow[] | null
  busy: boolean
  problem: string | null
  /** The fields the API refused (their paths). */
  refused: string[]
}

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
  if (row.sizes.length === 1) return isOneSize(row.sizes[0]!) ? { key: 'list.oneSize' } : { text: row.sizes[0]! }
  if (row.sizes.length > 1) {
    const range = `${row.sizes[0]}–${row.sizes[row.sizes.length - 1]}`
    return row.baseSize ? { key: 'list.sizesBase', params: { range, base: row.baseSize } } : { text: range }
  }
  return row.mtmAllowed ? { key: 'list.mtm' } : { text: '—' }
}

/** Protection: "CE AA" (the class of a PPE product), "No class yet", or none for a product that is not PPE. */
export function protectionWords(row: Pick<ProductRow, 'ppeCategory' | 'ppeClass'>): ListWords | null {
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
    orders: row.openOrders ?? null,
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
  newStyle: NewStyleModel | null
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
  onNewStyle?: (open: boolean) => void
  onNewDraft?: (draft: NewStyleDraft) => void
  onCreate?: () => void
  onDismissNotice?: () => void
  /** B-W2b-237: Set season on the selected styles (null clears it); the pop-up closing clears the outcome. */
  onSetSeason?: (ids: string[], season: string | null) => Promise<void>
  onSeasonClosed?: () => void
  /** B-TH-251: "Add to project" on the selected styles (each by its code), and its dialog. */
  onAddToProject?: (records: AddToRecord[]) => void
  addToProject?: AddToProjectActions
}
