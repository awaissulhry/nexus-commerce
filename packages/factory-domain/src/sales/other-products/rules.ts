import { designFactsOfType, NEW_DESIGN_FACTS, NEW_DESIGN_KINDS, type NewDesignFacts } from '../../product/portal-designs/rules'
import type { PPE_CATEGORIES, PRODUCT_TYPES } from '../../product/styles/rules'
import type { Words } from '../change-requests/rules'
import { SIZE_WORDS_MAX } from './custom-size'
import { lineNameIn } from './size-not-named'
import { sizeShown } from '../../product/sizes/shown'
import { sizeRead } from '../../product/sizes/read'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan of 2026-12-17: D3, D7, N13) — an "Other" row at Confirm, the pure rules:
 *
 *   a new product    the office makes the row a product of THIS customer and picks its kind. A protective kind (suit, jacket, gloves…) is PPE
 *                    category II and its certificate stop at print stays (the law); other goods (a tag, a label, a box) are not PPE
 *                    (newProductFacts). Rows with equal words of one kind are ONE product (productWordsKey); a product the customer already
 *                    has with close words is offered, "Did you mean …?" (closeProducts).
 *   its code         the brand's letters and random digits ("VIO-482913"): never the name's code with "-2", which would tell a brand that
 *                    another one has a product of that name (the brand wall).
 *   a new colour     a colour in words a product does not have: added to it (its code: the words' letters and random digits, for the same
 *                    reason); on a product of our range it is made for this customer only.
 *   a size           one row is one size. A size in the customer's words that the product's scale does not have ("54 long") is made as ONE
 *                    size of the product, the words stay on the line and are said as a warning; nothing stops (sizeOnLine).
 */

// ---- the kind of a new product -------------------------------------------------------------------------------------------

/** The kinds the Confirm window offers: the portal's six, and goods that are no garment (a tag, a label, a bag, a box). */
export const OTHER_PRODUCT_KINDS = [...NEW_DESIGN_KINDS, 'goods'] as const
export type OtherProductKind = (typeof OTHER_PRODUCT_KINDS)[number]
export const OTHER_PRODUCT_NAME_MAX = 200

export type OtherProductFacts = NewDesignFacts

const GOODS: OtherProductFacts = Object.freeze({ productType: 'OTHER', typeName: 'Other goods', ppeCategory: 'NOT_PPE', mtmAllowed: false })

/** What a product of this kind is made as: the portal's rule for its six kinds, "not PPE" for goods. */
export const newProductFacts = (kind: OtherProductKind): OtherProductFacts => (kind === 'goods' ? GOODS : NEW_DESIGN_FACTS[kind])

/** The same for one of the factory's OWN product types (the portal's rule: its PPE category, else protective by its type). */
export const factsOfFactoryType = (type: { readonly productType: (typeof PRODUCT_TYPES)[number]; readonly defaultPpeCategory: (typeof PPE_CATEGORIES)[number] | null }) => designFactsOfType(type)

/** The kind a row's garment type names ("Race suit", "gloves"), offered first in the window; null: the office picks. */
export function kindOfGarment(garmentType: string | null): OtherProductKind | null {
  const key = garmentType === null ? '' : productWordsKey(garmentType)
  return key === '' ? null : (OTHER_PRODUCT_KINDS.find((kind) => kind === key || productWordsKey(newProductFacts(kind).typeName) === key) ?? null)
}

/** Pieces of cloth, and goods that are no garment, as people write them in both languages (whole words, the plural too). */
const NO_LEATHER = /\b(t ?shirts?|tees?|polos?|hoodies?|sweat ?shirts?|sweaters?|beanies?|caps?|socks?|maglie|maglietta|magliette|felpa|felpe|cappellin[oi]|berrett[oi]|calz[ei]|calzini|labels?|hang ?tags?|stickers?|etichett[ae]|adesiv[oi])\b/

/** Whether these words name a piece that has no leather, so nobody is asked which one. "Leather cap" says itself that it has. */
export function hasNoLeather(words: string | null, garmentType: string | null = null): boolean {
  const kind = kindOfGarment(garmentType)
  if (kind === 'tee' || kind === 'hoodie' || kind === 'goods') return true
  const key = productWordsKey(`${garmentType ?? ''} ${words ?? ''}`)
  return NO_LEATHER.test(key) && !/\b(leather|pelle|cuoio|suede)\b/.test(key)
}

// ---- equal and close words -------------------------------------------------------------------------------------------------

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** The words of a product as one key: letters and digits only, the case, the accents, the spaces and the signs do not count. */
export const productWordsKey = (words: string): string => plain(words).split(/[^a-z0-9]+/).filter(Boolean).join(' ')

const pairsOf = (key: string): Map<string, number> => {
  const text = key.replaceAll(' ', '')
  const pairs = new Map<string, number>()
  for (let at = 0; at < text.length - 1; at += 1) pairs.set(text.slice(at, at + 2), (pairs.get(text.slice(at, at + 2)) ?? 0) + 1)
  return pairs
}

/** How alike two products' words are, 0 to 1 (pairs of letters they share; the same words in another order are alike too). */
export function wordsAlike(one: string, other: string): number {
  const a = productWordsKey(one)
  const b = productWordsKey(other)
  if (a === '' || b === '') return 0
  if (a === b) return 1
  if ([...a.split(' ')].sort().join(' ') === [...b.split(' ')].sort().join(' ')) return 0.99
  const pairsA = pairsOf(a)
  const pairsB = pairsOf(b)
  const total = [...pairsA.values(), ...pairsB.values()].reduce((sum, count) => sum + count, 0)
  if (total === 0) return 0
  let shared = 0
  for (const [pair, count] of pairsA) shared += Math.min(count, pairsB.get(pair) ?? 0)
  return (2 * shared) / total
}

/** From here a product is offered as "Did you mean …?". */
export const CLOSE_FROM = 0.7

export interface OwnProduct {
  readonly styleId: string
  readonly code: string
  readonly name: string
}
export interface CloseProduct extends OwnProduct {
  /** The same words (the case and the signs do not count): picked by itself; a close one is only offered. */
  readonly same: boolean
}

/** The customer's OWN products whose name is the row's words, or close to them: the closest first, at most `limit`. */
export function closeProducts(words: string, own: readonly OwnProduct[], limit = 3): CloseProduct[] {
  return own
    .map((product) => ({ product, alike: wordsAlike(words, product.name) }))
    .filter((entry) => entry.alike >= CLOSE_FROM)
    .sort((a, b) => b.alike - a.alike || a.product.name.localeCompare(b.product.name, 'en') || a.product.code.localeCompare(b.product.code, 'en'))
    .slice(0, limit)
    .map(({ product, alike }) => ({ ...product, same: alike === 1 }))
}

/** One new product the Confirm makes: rows asked with equal words and the same kind are ONE product, the first one's name. */
export interface NewProductAsk {
  readonly name: string
  readonly kind?: OtherProductKind | undefined
  readonly productTypeId?: string | undefined
}
export const newProductKey = (ask: NewProductAsk): string => `${ask.productTypeId ?? ask.kind ?? ''}|${productWordsKey(ask.name)}`

// ---- codes -------------------------------------------------------------------------------------------------------------------

/** The brand's letters a new product's code starts with: the first three letters of its name ("Viorev Racing" → VIO); none: NEW. */
export function brandLetters(name: string): string {
  const letters = plain(name)
    .replace(/[^a-z]/g, '')
    .toUpperCase()
    .slice(0, 3)
  return letters.length < 2 ? 'NEW' : letters
}
/** How many random digits a code holds, and how many codes are tried before the answer says so. */
export const PRODUCT_CODE_DIGITS = 6
export const COLOUR_CODE_DIGITS = 3
export const CODE_DRAWS = 20

const digitsOf = (draw: number, digits: number): string => String(Math.abs(Math.trunc(draw)) % 10 ** digits).padStart(digits, '0')

/** "VIO-482913": `draw` is a random whole number (the caller draws it; another one when the code is taken). */
export const productCode = (brandName: string, draw: number): string => `${brandLetters(brandName)}-${digitsOf(draw, PRODUCT_CODE_DIGITS)}`

/** A new colour's code: the letters of its words and random digits ("Rosso Viorev" → ROSSO482): never one that tells of another's. */
export function colourCode(words: string, draw: number): string {
  const letters = plain(words).replace(/[^a-z]/g, '').toUpperCase().slice(0, 5)
  return `${letters === '' ? 'C' : letters}${digitsOf(draw, COLOUR_CODE_DIGITS)}`
}
export const COLOUR_NAME_MAX = 120
/** The one colour of a product made from a row that says none. */
export const COLOUR_AS_ASKED = 'As asked'
/** A colour's name as its reader reads it: the colour nobody named is said in their language, every other one is its own name. */
export const colourSaid = (name: string, locale: string | null | undefined): string => (locale === 'it' && name === COLOUR_AS_ASKED ? 'Come richiesto' : name)

/** The colour of a product whose name is these words (the case and the signs do not count); none: null. */
export function colourOfWords<Colour extends { readonly name: string; readonly code: string }>(words: string, colours: readonly Colour[]): Colour | null {
  const key = productWordsKey(words)
  if (key === '') return null
  return colours.find((colour) => productWordsKey(colour.name) === key) ?? colours.find((colour) => productWordsKey(colour.code) === key) ?? null
}

// ---- a size in words ------------------------------------------------------------------------------------------------------------

export interface SizeFacts {
  /** The product's own range, in order. */
  readonly range: readonly string[]
  /** Every size of its scale, in order. */
  readonly scale: readonly string[]
  readonly baseSize: string | null
}
export interface SizeOnLine {
  /** The size the order line is made in (one of the range or of the scale). */
  readonly size: string
  /** The customer's words, when that size does not say them ("54 long"); null: it does. */
  readonly words: string | null
  /** The words name no size of the product, so this one is nobody's choice: its base size, or the first of its range (./size-not-named.ts). */
  readonly guessed?: 'BASE' | 'FIRST'
}

const same = (one: string, other: string): boolean => one.trim().toLocaleLowerCase('en') === other.trim().toLocaleLowerCase('en')

/**
 * The one size a row's size is made in: the range's or the scale's own size of that name; else the size its words begin with or hold
 * ("54 long" → 54, "tall XL" → XL); else the product's base size, or the first of its range. The words stay on the line. Null: the
 * product has no size at all.
 */
export function sizeOnLine(asked: string | null, facts: SizeFacts): SizeOnLine | null {
  const sizes = [...facts.range, ...facts.scale.filter((size) => !facts.range.includes(size))]
  if (sizes.length === 0) return null
  const typed = asked?.trim() ?? ''
  // As the pages say it ("39-42" of 39_42, "S/M" of S_M) comes before its parts: an "S/M" is never made as an S.
  const exact = sizes.find((size) => same(size, typed)) ?? sizeRead(typed, sizes) ?? undefined
  if (exact !== undefined) return { size: exact, words: null }
  const guessed = facts.baseSize !== null && sizes.includes(facts.baseSize) ? 'BASE' : 'FIRST'
  const base = guessed === 'BASE' ? facts.baseSize! : sizes[0]!
  if (typed === '') return { size: base, words: null }
  for (const part of typed.split(/[\s,;:()+]+/).filter(Boolean)) {
    const found = sizeRead(part, sizes)
    if (found !== null) return { size: found, words: typed }
  }
  const parts = typed.split(/[\s,;:/()+]+/).filter(Boolean)
  for (const part of parts) {
    const found = sizes.find((size) => same(size, part))
    if (found !== undefined) return { size: found, words: typed }
  }
  return { size: base, words: typed, guessed }
}

export interface SizesOnLine {
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
  /** The customer's size words the line keeps ("54 long"; of several sizes each with its pieces); null: the sizes say them all. */
  readonly words: string | null
  /** Each size in words and the one it is made in (the warnings); `guessed`: the words name none (sizeOnLine). */
  readonly said: readonly { readonly words: string; readonly size: string; readonly guessed?: 'BASE' | 'FIRST' }[]
}

/**
 * A line's sizes as its product makes them (sizeOnLine for each; two that become one size are added). `more`: the line has more pieces than
 * these sizes (the rest follow), so a size in words says its pieces too.
 */
export function sizesOnLine(asked: readonly { readonly size: string; readonly quantity: number }[], facts: SizeFacts, more = false): SizesOnLine {
  const pieces = new Map<string, number>()
  const said: { words: string; size: string; guessed?: 'BASE' | 'FIRST' }[] = []
  const words: string[] = []
  for (const row of asked) {
    const made = sizeOnLine(row.size, facts)
    const size = made?.size ?? row.size
    pieces.set(size, (pieces.get(size) ?? 0) + row.quantity)
    if (made?.words != null) said.push({ words: made.words, size, ...(made.guessed ? { guessed: made.guessed } : {}) })
    words.push(asked.length === 1 && !more ? row.size.trim() : `${row.size.trim()} × ${row.quantity}`)
  }
  return { sizes: [...pieces].map(([size, quantity]) => ({ size, quantity })), words: said.length === 0 ? null : words.join(', ').slice(0, SIZE_WORDS_MAX), said }
}

export const sizeInWordsWarning = (line: string, words: string, size: string): Words => ({
  it: `${lineNameIn(line, 'it')}: la taglia “${words}” non è nella scala del prodotto. La riga si fa come taglia ${sizeShown(size, 'it')} e tiene le parole “${words}”.`,
  en: `${line}: the size “${words}” is not in the product’s scale. The line is made as size ${sizeShown(size, 'en')} and keeps the words “${words}”.`,
})

/** The words of what the Confirm cannot do with an Other row for this person, or at all. */
export const OTHER_PRODUCT_WORDS = Object.freeze({
  NO_RIGHT: { it: 'Per fare un nuovo prodotto o un nuovo colore serve il permesso di gestire i prodotti: scegliete un prodotto che c’è già, o chiedete a chi li gestisce.', en: 'Making a new product or colour needs the right to manage products: pick one that exists, or ask a person who manages them.' },
  KIND_NOT_FOUND: { it: 'Scegliete uno dei tipi di prodotto della fabbrica.', en: 'Choose one of the factory’s product types.' },
  NO_FREE_CODE: { it: 'Nessun codice libero per il nuovo prodotto: riprovate.', en: 'No free code for the new product: try again.' },
  KEY_UNKNOWN: { it: 'Questa riga nomina un nuovo prodotto che non è nell’elenco: rileggete la finestra.', en: 'This line names a new product that is not in the list: read the window again.' },
  NO_PRODUCT: { it: 'Dite con quale prodotto si fa, o fatene un nuovo prodotto.', en: 'Say which product it is made as, or make it a new product.' },
  NO_COLOUR: { it: 'Scegliete il colore, o aggiungetelo al prodotto.', en: 'Pick its colour, or add the colour to the product.' },
  OTHER_CUSTOMER: { it: 'Questo prodotto o colore è fatto per un altro cliente: non si fa per questo.', en: 'This product or colour is made for another customer: it is not made for this one.' },
} as const satisfies Readonly<Record<string, Words>>)

/** Said beside the order made: nothing stopped, this is what the Confirm did. */
export const sameProductWarning = (product: { readonly code: string; readonly name: string }): Words => ({
  it: `“${product.name}” è già un prodotto di questo cliente (${product.code}): la riga si fa con quello, senza farne un secondo.`,
  en: `“${product.name}” is already a product of this customer (${product.code}): the line is made with it, no second one was made.`,
})

/** The scale of goods that have one size only, made when the factory has none. */
export const ONE_SIZE_SCALE = Object.freeze({ code: 'ONE-SIZE', name: 'One size', size: 'ONE', label: 'One size' })
