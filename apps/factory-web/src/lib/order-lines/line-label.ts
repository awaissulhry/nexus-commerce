import { useMemo } from 'react'
import { typeWordOf } from '@nexus/factory-domain/product/sheet/paper'
import type { ProductType } from '@nexus/factory-domain/product/styles/rules'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { sheetPartWords } from '../product-sheet/sheet-words'
import { readsLists } from '../i18n/program-lists'

readsLists('products')

/**
 * owr-a-f15b (F15 W10; prototype rec.js:61 `lineLabel = (it, i) => KIND_WORD[it.kind] + ' ' + (i + 1)`) — THE name of an order's line
 * on the office order page and the office orders sheet: its kind word and its place among the order's goods lines, "Race suit 1",
 * "Tuta 1". The kind word is the products' ONE type rule (factory-domain product/sheet/paper `typeWordOf`) said in the `products`
 * catalogue's productType words (lib/product-sheet `sheetPartWords`), read straight from the catalogue as lib/order-lines/words.ts reads
 * its own (a page says it without loading the namespace). n counts the goods lines in line order (seq), 1-based; a fee line is no
 * piece: never counted, never named here. A line whose kind is not known (an older answer, a line in words with no style yet) has no
 * label: its place keeps the words it said before. P's " · No. 27" (the race number painted on its design) is no fact of our data: left out.
 */

/** A line as the label reads it: the order read's line (`style.productType`) or the orders sheet's piece line (`product.productType`). */
export interface LabelLine {
  readonly id: string
  readonly seq: number
  /** 'FEE' (the order read): a fee line, never a piece. */
  readonly kind?: string
  /** A fee line's kind (the order read); null on goods. */
  readonly feeKind?: string | null
  readonly style?: { readonly productType?: ProductType | null; readonly name?: string | null } | null
  readonly product?: { readonly productType?: ProductType | null; readonly name?: string | null } | null
}

/** Each line's label by its id. */
export type LineLabels = ReadonlyMap<string, string>

const isFee = (line: LabelLine): boolean => line.kind === 'FEE' || !!line.feeKind

/** The `products` catalogue's translator in a language, as `reader` reads it (built once per language and reader). */
const CACHE = new Map<string, Translate>()
export function kindWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, 'products', reader))
    CACHE.set(key, words)
  }
  return words
}

/** The kind's word: the products' type rule, in the `products` catalogue's words ("Race suit" · "Tuta"). */
function kindWordOf(kind: ProductType, products: Translate): string {
  const words = sheetPartWords(typeWordOf({ productType: kind, typeName: null }))
  return 'text' in words ? words.text : products(words.key, words.params)
}

/** Every goods line's label whose kind is known ("Race suit 1"); the n is its place among the goods lines, in seq order. */
export function lineLabelsOf(lines: readonly LabelLine[], products: Translate): LineLabels {
  const out = new Map<string, string>()
  const goods = lines.filter((line) => !isFee(line)).sort((a, b) => a.seq - b.seq)
  goods.forEach((line, index) => {
    const kind = line.style?.productType ?? line.product?.productType ?? null
    // A product of no kind of ours (a T-shirt, a knee slider) is called by its own name: "Other 1" says nothing.
    const name = kind === 'OTHER' ? (line.style?.name ?? line.product?.name ?? '').trim() : ''
    if (kind) out.set(line.id, `${name || kindWordOf(kind, products)} ${index + 1}`)
  })
  return out
}

/** ONE line's label among its order's lines; null: a fee line, a line not on the order, or a line whose kind is not known. */
export const lineLabelOf = (lines: readonly LabelLine[], lineId: string, products: Translate): string | null => lineLabelsOf(lines, products).get(lineId) ?? null

/** The order's line labels in the page's language. */
export function useLineLabels(lines: readonly LabelLine[]): LineLabels {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => lineLabelsOf(lines, kindWordsFor(locale, reader)), [lines, locale, reader])
}
