import { COLOUR_AS_ASKED, COLOUR_NAME_MAX, colourOfWords, factsOfFactoryType, newProductFacts, ONE_SIZE_SCALE, OTHER_PRODUCT_KINDS, OTHER_PRODUCT_NAME_MAX, productWordsKey, type CloseProduct, type OtherProductKind } from '@nexus/factory-domain/sales/other-products/rules'
import type { Locale } from '../../../../lib/i18n/locales'
import type { StyleDetail } from '../../inquiries/api'

/**
 * Session 2 PR 4 (D3, D7, N13) — ONE line as a Confirm asks it, pure: a row of a draft or sent order, and a new line asked after Confirm,
 * are the same part in both windows (draft/ConfirmOrderWindow, record/confirm-new-lines).
 *
 *   its product   one that is there ("did you mean …?" picked by itself when its words are the same), or "Make it a new product for
 *                 <brand>" with its kind; lines of equal words are ONE new product (`groupOf`);
 *   its colour    the product's own, the customer's words added to it, or "as asked"; only who may add none to the product picks one of its
 *                 own before the Confirm. A design of the customer's
 *                 own that has none yet gets it from the Confirm itself, so nothing is sent for it (`DESIGN`);
 *   its size      one size and its pieces; a draft's line of several sizes, or of people, keeps its size run.
 */
export interface LineAsk {
  readonly id: string
  /** A draft's line number; null: a new line asked after Confirm. */
  readonly seq: number | null
  /** The product in the customer's own words; null: it names one, or says nothing. */
  readonly words: string | null
  /** The kind its garment type names (the server's read). */
  readonly kind: OtherProductKind | null
  /** The product it names. */
  readonly style: NamedProduct | null
  readonly colourwayId: string | null
  readonly colourText: string | null
  /** "Did you mean …?": this customer's own products of the same or close words. */
  readonly close: readonly CloseProduct[]
  readonly madeToMeasure: boolean
  readonly size: string | null
  readonly pieces: number | null
  /** A draft's line of several sizes. */
  readonly run: readonly SizePieces[]
  /** A draft's line by person: how many (0: they are in the attached sheet); null: not by person. */
  readonly people: number | null
  /** It may go without its sizes (a draft's line with its count: the server asks why, once). */
  readonly sizesMayFollow: boolean
  /** Every part is there: the window asks nothing of its product and colour. */
  readonly ready: boolean
  /** Its product and colour can be asked here (a whole catalogue line of a draft is changed in the grid). */
  readonly mayChange: boolean
}
export interface NamedProduct {
  readonly id: string
  readonly code: string
  readonly name: string
}
export interface SizePieces {
  readonly size: string
  readonly quantity: number
}

export type LineColour = { readonly by: 'ID'; readonly id: string } | { readonly by: 'WORDS'; readonly words: string } | { readonly by: 'ASKED' }
/** What is typed on one line. `colour` null: not touched, so `colourNowOf` says it. */
export interface LineEntry {
  readonly make: 'NEW' | 'OLD'
  readonly styleId: string | null
  readonly colour: LineColour | null
  readonly size: string
  readonly pieces: string
  /** Pieces by size as typed: "48:2 50:3" (`shapeOf` RUN). */
  readonly sizesText: string
  /** The price right only; blank: the agreed price, else the list's. */
  readonly unitPrice: string
  /** Its product and colour are asked here. */
  readonly open: boolean
  /** Its product was picked on this very line, or this line was answered since it has one: another line's pick leaves it alone. */
  readonly picked?: boolean
  /** The line whose pick it took its product from. */
  readonly follows?: string
}
/** One new product of this customer: the lines of its group are made with it. */
export interface NewProductEntry {
  readonly name: string
  /** null: not touched, so `kindNowOf` says it from what its lines say (`said`). */
  readonly kind: string | null
  readonly said: Pick<LineAsk, 'kind' | 'words'>
}
export interface LinesEntry {
  readonly lines: Readonly<Record<string, LineEntry>>
  readonly products: Readonly<Record<string, NewProductEntry>>
}

/** What the window reads beside the lines. */
export interface LineFacts {
  /** The reader may make a product or a colour (product.styles.manage over the company). */
  readonly mayMake: boolean
  readonly details: Readonly<Record<string, StyleDetail>>
  readonly kinds: readonly KindOption[]
}

// ---- the kinds of a new product --------------------------------------------------------------------------------------------------------
export interface KindOption {
  /** One of the general kinds, or the id of the factory's own product type: what the body sends. */
  readonly value: string
  readonly words: string
  /** PPE category II: its print waits for its certificate (the law). */
  readonly protective: boolean
  /** Goods of one size (a tag, a box). */
  readonly oneSize: boolean
  /** Its names in both languages, as `productWordsKey` reads them. */
  readonly keys: readonly string[]
}
export interface FactoryType {
  readonly id: string
  readonly name: string
  readonly nameI18n: Readonly<Record<string, string>> | null
  readonly productType: Parameters<typeof factsOfFactoryType>[0]['productType']
  readonly status: string
  readonly own: { readonly defaultPpeCategory: Parameters<typeof factsOfFactoryType>[0]['defaultPpeCategory'] }
}

/** The factory's own product types, A → Z, then the general kinds it has no type for (all of them while the types are not read). */
export function kindOptionsOf(types: readonly FactoryType[], generalWords: (kind: OtherProductKind) => string, locale: Locale): KindOption[] {
  const own = types
    .filter((type) => type.status === 'ACTIVE')
    .map((type): KindOption => {
      const facts = factsOfFactoryType({ productType: type.productType, defaultPpeCategory: type.own.defaultPpeCategory })
      const protective = facts.ppeCategory !== 'NOT_PPE'
      return { value: type.id, words: type.nameI18n?.[locale] ?? type.name, protective, oneSize: facts.productType === 'OTHER' && !protective, keys: [type.name, ...Object.values(type.nameI18n ?? {})].map(productWordsKey) }
    })
    .sort((a, b) => a.words.localeCompare(b.words, locale))
  const general = OTHER_PRODUCT_KINDS.filter((kind) => !own.some((type) => type.keys.includes(productWordsKey(newProductFacts(kind).typeName)))).map((kind): KindOption => {
    const facts = newProductFacts(kind)
    return { value: kind, words: generalWords(kind), protective: facts.ppeCategory !== 'NOT_PPE', oneSize: kind === 'goods', keys: [productWordsKey(facts.typeName), productWordsKey(generalWords(kind))] }
  })
  return [...own, ...general]
}

/** The kind a new product starts with: the one its garment type names, else the longest name its words hold ("Lanyards with logo" → Lanyard). */
function kindStartOf(ask: Pick<LineAsk, 'kind' | 'words'>, kinds: readonly KindOption[]): string {
  if (ask.kind) {
    const key = productWordsKey(newProductFacts(ask.kind).typeName)
    return kinds.find((option) => option.value === ask.kind || option.keys.includes(key))?.value ?? ''
  }
  const words = ` ${productWordsKey(ask.words ?? '')}`
  const held = kinds.flatMap((option) => option.keys.filter((key) => key !== '' && words.includes(` ${key}`)).map((key) => ({ value: option.value, length: key.length })))
  return held.sort((a, b) => b.length - a.length)[0]?.value ?? ''
}
export const kindNowOf = (product: NewProductEntry | undefined, kinds: readonly KindOption[]): KindOption | null => {
  const value = product ? (product.kind ?? kindStartOf(product.said, kinds)) : ''
  return kinds.find((option) => option.value === value) ?? null
}
const isGeneralKind = (value: string): value is OtherProductKind => (OTHER_PRODUCT_KINDS as readonly string[]).includes(value)

// ---- how a line starts -------------------------------------------------------------------------------------------------------------------
/** The lines of one new product: those of equal words (the case and the signs do not count); a line that says none is alone. */
export const groupOf = (ask: Pick<LineAsk, 'id' | 'words'>): string => productWordsKey(ask.words ?? '') || `line:${ask.id}`

/** The same words as one of the customer's products: that one, picked by itself. Close words are only offered. */
export function startOf(ask: LineAsk, mayMake: boolean): LineEntry {
  const same = ask.close.find((product) => product.same) ?? null
  const styleId = ask.style?.id ?? same?.styleId ?? null
  return {
    make: styleId === null && mayMake ? 'NEW' : 'OLD',
    styleId,
    colour: null,
    size: ask.size ?? '',
    pieces: ask.pieces === null ? '' : String(ask.pieces),
    sizesText: sizesTextOf(Object.fromEntries(ask.run.map((row) => [row.size, row.quantity]))),
    unitPrice: '',
    open: !ask.ready,
  }
}
export function linesStartOf(asks: readonly LineAsk[], mayMake: boolean): LinesEntry {
  const products: Record<string, NewProductEntry> = {}
  for (const ask of asks) {
    const { name, said } = products[groupOf(ask)] ?? { name: (ask.words ?? '').slice(0, OTHER_PRODUCT_NAME_MAX), said: { kind: null, words: ask.words } }
    products[groupOf(ask)] = { name, kind: null, said: { ...said, kind: said.kind ?? ask.kind } }
  }
  return { lines: Object.fromEntries(asks.map((ask) => [ask.id, startOf(ask, mayMake)])), products }
}

/** The first line of the same new product above this one; null: this one is the first (it asks the name and the kind). */
export function sameProductAs(ask: LineAsk, asks: readonly LineAsk[], entries: LinesEntry): LineAsk | null {
  const first = asks.find((other) => groupOf(other) === groupOf(ask) && entries.lines[other.id]?.make === 'NEW')
  return first && first.id !== ask.id ? first : null
}

/** The code of the product the line has now: the one it names, or the one picked for it. */
export function codeNowOf(ask: LineAsk, entries: LinesEntry, facts: Pick<LineFacts, 'details'>): string | null {
  const styleId = entries.lines[ask.id]?.styleId ?? null
  if (ask.style && ask.style.id === styleId) return ask.style.code
  return ask.close.find((product) => product.styleId === styleId)?.code ?? (styleId ? facts.details[styleId]?.code : null) ?? null
}

// ---- its colour --------------------------------------------------------------------------------------------------------------------------
/** The colours a line may be made in: the product's active ones; of a design still being drawn, every one it has. */
export const coloursOf = (detail: StyleDetail | undefined): StyleDetail['colourways'] => (detail?.colourways ?? []).filter((colour) => colour.status === 'ACTIVE' || (detail!.status === 'DRAFT' && colour.status !== 'ARCHIVED'))
/** The customer's own design without any colour yet: the Confirm gives it this line's. */
const gainsItsColour = (detail: StyleDetail): boolean => detail.status === 'DRAFT' && !!detail.brand && detail.colourways.length === 0

export type ColourNow = LineColour | { readonly by: 'DESIGN' }
/** The line's colour as the window has it now; null: its product's colours are being read. */
export function colourNowOf(ask: LineAsk, entry: LineEntry, facts: Pick<LineFacts, 'mayMake' | 'details'>): ColourNow | null {
  const asked = ask.colourText?.trim().slice(0, COLOUR_NAME_MAX) || null
  if (entry.make === 'NEW') return entry.colour ?? (asked ? { by: 'WORDS', words: asked } : { by: 'ASKED' })
  if (entry.colour) return entry.colour
  if (ask.colourwayId && ask.style?.id === entry.styleId) return { by: 'ID', id: ask.colourwayId }
  const detail = entry.styleId ? facts.details[entry.styleId] : undefined
  if (!detail) return null
  if (gainsItsColour(detail)) return { by: 'DESIGN' }
  const offered = coloursOf(detail)
  const found = colourOfWords(asked ?? COLOUR_AS_ASKED, offered) ?? (asked === null && offered.length === 1 ? offered[0]! : null)
  if (found) return { by: 'ID', id: found.id }
  return asked && facts.mayMake ? { by: 'WORDS', words: asked } : { by: 'ASKED' }
}

// ---- its sizes ---------------------------------------------------------------------------------------------------------------------------
const SIZE_AND_PIECES = /([^\s:×,;·][^:×,;·]*?)\s*[:×]\s*(\d+)/g
/** "48x2" is typed as often as "48:2"; the x of a size ("3XL") is never between two digits. */
const withSigns = (text: string): string => text.replace(/(\d)\s*x\s*(?=\d)/gi, '$1:')
/** Pieces by size as typed ("48:2 50:3", "54 long × 1 · XL × 2"); no pieces: left out. */
export function sizesOf(text: string): SizePieces[] {
  const out = new Map<string, number>()
  for (const found of withSigns(text).matchAll(SIZE_AND_PIECES)) if (Number(found[2]) > 0) out.set(found[1]!, Number(found[2]))
  return [...out].map(([size, quantity]) => ({ size, quantity }))
}
/** Every word of it reads as a size and its pieces. */
const runReads = (text: string): boolean => /^[\s,;·]*$/.test(withSigns(text).replace(SIZE_AND_PIECES, ''))
export const cellsOf = (text: string): Record<string, number> => Object.fromEntries(sizesOf(text).map((row) => [row.size, row.quantity]))
export const sizesTextOf = (cells: Readonly<Record<string, number>>): string =>
  Object.entries(cells)
    .filter(([, quantity]) => quantity > 0)
    .map(([size, quantity]) => `${size}:${Math.trunc(quantity)}`)
    .join(' ')

/** The sizes the product has in the line's colour (no colour picked: in any); a new product: none. */
export function offeredSizesOf(entry: LineEntry, colour: ColourNow | null, facts: Pick<LineFacts, 'details'>): readonly string[] {
  const detail = entry.make === 'OLD' && entry.styleId ? facts.details[entry.styleId] : undefined
  if (!detail) return []
  const own = colour?.by === 'ID' ? detail.colourways.find((entryColour) => entryColour.id === colour.id)?.offeredSizes : undefined
  return own && own.length > 0 ? own : detail.sizes
}
/** The one size of goods that have no other (a tag, a box): a line that says none is made in it. Null: the size is asked. */
export function onlySizeOf(ask: LineAsk, entry: LineEntry, entries: LinesEntry, facts: LineFacts): string | null {
  if (entry.make === 'NEW') return kindNowOf(entries.products[groupOf(ask)], facts.kinds)?.oneSize ? ONE_SIZE_SCALE.size : null
  const offered = offeredSizesOf(entry, colourNowOf(ask, entry, facts), facts)
  return offered.length === 1 ? offered[0]! : null
}
/** ONE: a size and its pieces. RUN: pieces by size (several sizes, people, or a count whose sizes may follow). */
export function shapeOf(ask: LineAsk, onlySize: string | null): 'ONE' | 'RUN' {
  if (ask.people !== null || ask.run.length > 1) return 'RUN'
  return ask.sizesMayFollow && (ask.madeToMeasure || (ask.size === null && ask.pieces !== null)) && onlySize === null ? 'RUN' : 'ONE'
}

export const wholeOf = (typed: string): number | null => (/^\d{1,7}$/.test(typed.trim()) && Number(typed) > 0 ? Number(typed) : null)
/** A price as typed ("18,50", "€ 1.20") as the body's decimal; null: it does not read as one. */
export function priceOf(typed: string): string | null {
  const text = typed.replace(/[\s€]/g, '').replace(',', '.')
  return /^\d{1,12}(\.\d{1,6})?$/.test(text) ? text : null
}

// ---- what still holds the Confirm ------------------------------------------------------------------------------------------------------
/** `colour`: only for who may add none to the product (the server would name the line). `run`: pieces by size that do not read. */
export type LineNeed = 'product' | 'colour' | 'name' | 'kind' | 'size' | 'pieces' | 'run' | 'price'
export function needsOf(ask: LineAsk, entries: LinesEntry, facts: LineFacts): LineNeed[] {
  const entry = entries.lines[ask.id]
  if (!entry) return []
  const out: LineNeed[] = []
  if (entry.open && entry.make === 'OLD' && !entry.styleId) out.push('product')
  if (entry.open && entry.make === 'NEW') {
    const product = entries.products[groupOf(ask)]
    if (productWordsKey(product?.name ?? '') === '') out.push('name')
    if (!kindNowOf(product, facts.kinds)) out.push('kind')
  }
  if (entry.make === 'OLD' && !facts.mayMake && colourNowOf(ask, entry, facts)?.by === 'ASKED') out.push('colour')
  const onlySize = onlySizeOf(ask, entry, entries, facts)
  if (shapeOf(ask, onlySize) === 'ONE') {
    if (entry.size.trim() === '' && onlySize === null && !ask.madeToMeasure) out.push('size')
    if (wholeOf(entry.pieces) === null) out.push('pieces')
  } else if (!runReads(entry.sizesText)) out.push('run')
  else if (sizesOf(entry.sizesText).length === 0 && ask.people === null && (ask.pieces ?? 0) === 0) out.push('pieces')
  if (entry.unitPrice.trim() !== '' && priceOf(entry.unitPrice) === null) out.push('price')
  return out
}

// ---- what is sent --------------------------------------------------------------------------------------------------------------------------
export interface NewProductBody {
  key: string
  name: string
  kind?: OtherProductKind
  productTypeId?: string
}
export interface LineTarget {
  styleId?: string
  newProductKey?: string
  colourwayId?: string
  newColour?: { name: string }
}

/** The new products the lines name, one for each group of equal words, with the lines made with it (the first one asks its name and kind). */
export function newProductsOf(asks: readonly LineAsk[], entries: LinesEntry, facts: LineFacts): { readonly body: NewProductBody; readonly lineIds: readonly string[] }[] {
  const groups = new Map<string, LineAsk[]>()
  for (const ask of asks) if (entries.lines[ask.id]?.make === 'NEW') groups.set(groupOf(ask), [...(groups.get(groupOf(ask)) ?? []), ask])
  return [...groups].map(([group, lines], index) => {
    const kind = kindNowOf(entries.products[group], facts.kinds)?.value ?? ''
    return { body: { key: `new-${index + 1}`, name: entries.products[group]!.name.trim(), ...(isGeneralKind(kind) ? { kind } : { productTypeId: kind }) }, lineIds: lines.map((line) => line.id) }
  })
}

/**
 * The line's product and colour as the body says them. "As asked" is the window's own word for a colour nobody said (the server makes one
 * only for a new product); a design that gains its colour at Confirm is sent without any, and so is what this reader may not add (403).
 */
export function targetOf(ask: LineAsk, entry: LineEntry, products: ReturnType<typeof newProductsOf>, facts: LineFacts): LineTarget {
  const colour = colourNowOf(ask, entry, facts)
  const named = (words: string): LineTarget => ({ newColour: { name: words.trim().slice(0, COLOUR_NAME_MAX) || COLOUR_AS_ASKED } })
  if (entry.make === 'NEW') return { newProductKey: products.find((product) => product.lineIds.includes(ask.id))!.body.key, ...named(colour?.by === 'WORDS' ? colour.words : '') }
  const product = entry.styleId ? { styleId: entry.styleId } : {}
  if (colour?.by === 'ID') return { ...product, colourwayId: colour.id }
  if (colour?.by === 'WORDS') return { ...product, ...named(colour.words) }
  return colour?.by === 'ASKED' && facts.mayMake ? { ...product, ...named('') } : product
}

/** What the office types over the line's own size and pieces (ONE); what stays as asked is not sent: the customer's words for a size are its own. */
export function typedOver(ask: LineAsk, entries: LinesEntry, facts: LineFacts): { readonly size?: string; readonly pieces?: number } {
  const entry = entries.lines[ask.id]!
  const size = entry.size.trim() || (ask.madeToMeasure ? null : onlySizeOf(ask, entry, entries, facts))
  const pieces = wholeOf(entry.pieces)
  return { ...(size !== null && size !== ask.size ? { size } : {}), ...(pieces !== null && pieces !== ask.pieces ? { pieces } : {}) }
}
/** The same for a draft's line, whose sizes go whole; null: they stay as asked. */
export function sizesTypedOf(ask: LineAsk, entries: LinesEntry, facts: LineFacts): SizePieces[] | null {
  const entry = entries.lines[ask.id]!
  if (shapeOf(ask, onlySizeOf(ask, entry, entries, facts)) === 'RUN') return entry.sizesText === startOf(ask, facts.mayMake).sizesText ? null : sizesOf(entry.sizesText)
  const typed = typedOver(ask, entries, facts)
  const [size, quantity] = [typed.size ?? ask.size, typed.pieces ?? ask.pieces]
  return (typed.size === undefined && typed.pieces === undefined) || size === null || quantity === null ? null : [{ size, quantity }]
}

// ---- what is typed -------------------------------------------------------------------------------------------------------------------------
/** The lines as they start, under what is typed on them: a line that arrives later starts by itself, one answered meanwhile is gone. */
export function entriesNowOf(asks: readonly LineAsk[], mayMake: boolean, typed: LinesEntry): LinesEntry {
  const start = linesStartOf(asks, mayMake)
  const over = <T,>(from: Readonly<Record<string, T>>, now: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(from).map(([id, entry]) => [id, now[id] ?? entry]))
  return { lines: over(start.lines, typed.lines), products: over(start.products, typed.products) }
}
export const NOTHING_TYPED: LinesEntry = Object.freeze({ lines: {}, products: {} })

/** Another product, or a new one: its colour is asked anew. "An existing product" takes the first one of close words. */
export const withMake = (entry: LineEntry, ask: LineAsk, make: LineEntry['make']): LineEntry => ({ ...entry, make, colour: null, styleId: make === 'OLD' ? (entry.styleId ?? ask.close[0]?.styleId ?? null) : entry.styleId })
export const withStyle = (entry: LineEntry, styleId: string): LineEntry => ({ ...entry, styleId: styleId || null, colour: null })
/**
 * The product of one line is picked: the lines after it with the same words, whose product nobody picked yet, go with it, so two sizes of one jacket
 * are answered once. A line that was picked or answered by hand stays, and so does one that follows another line, and the lines before; colour, size,
 * pieces and price are each line's own.
 */
export function pickedWith(asks: readonly LineAsk[], lines: LinesEntry['lines'], ask: LineAsk, change: (entry: LineEntry, ask: LineAsk) => LineEntry): Record<string, LineEntry> {
  const at = asks.findIndex((other) => other.id === ask.id)
  const out: Record<string, LineEntry> = { [ask.id]: { ...change(lines[ask.id]!, ask), picked: true } }
  for (const other of asks.slice(at + 1)) {
    const entry = lines[other.id]
    if (entry && entry.open && !entry.picked && (entry.follows ?? ask.id) === ask.id && groupOf(other) === groupOf(ask)) out[other.id] = { ...change(entry, other), follows: ask.id }
  }
  return out
}
/** A colour given to a line, or a size once it has its product, is an answer to that product: it stays as it is when another line is picked. */
export const answered = (entry: LineEntry, patch: Partial<Pick<LineEntry, 'colour' | 'size' | 'pieces' | 'sizesText' | 'unitPrice'>>): LineEntry => ({
  ...entry,
  ...patch,
  ...(patch.colour || (entry.styleId !== null && (patch.size !== undefined || patch.sizesText !== undefined)) ? { picked: true } : {}),
})
