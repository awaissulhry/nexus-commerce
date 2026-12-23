import { resolveText, type StoredText } from '@nexus/factory-domain/product/style-texts/rules'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { resolvedTextsOf } from '../../modules/product/style-texts/texts'

/**
 * A PRODUCT'S NAME AS A CUSTOMER READS IT: the one read for every page, mail and list of the portal. The rule is the product's own
 * (factory-domain product/style-texts resolveText, the same as in the catalogue): its text in the reader's language, else its name in that
 * language, else the text in the company's language, else the name the factory keeps it by.
 *
 * It names what the caller already found for this customer: it opens no product to anybody.
 */
export type ReaderLocale = 'it' | 'en'

type Reader = FactoryClient | CommandTx

/** The names of these products in the reader's language, by product. */
export async function productNamesIn(db: Reader, styleIds: readonly string[], locale: ReaderLocale): Promise<ReadonlyMap<string, string>> {
  const texts = await resolvedTextsOf(db, styleIds, locale)
  return new Map([...texts].flatMap(([id, text]) => (text.name.trim() ? [[id, text.name.trim()] as const] : [])))
}

/** The same rows, each with the name its reader knows it by; no language: the office reads them, by the factory's name. */
export async function namedFor<Row extends { readonly id: string; readonly name: string }>(db: Reader, rows: readonly Row[], locale: ReaderLocale | null | undefined): Promise<Row[]> {
  if (!locale || rows.length === 0) return [...rows]
  const names = await productNamesIn(db, rows.map((row) => row.id), locale)
  return rows.map((row) => ({ ...row, name: names.get(row.id) ?? row.name }))
}

/** What a read that already holds the product must take to name it without another read (`productNameOf`). */
export const PRODUCT_NAME = { name: true, nameI18n: true, company: { select: { locale: true } }, texts: { select: { language: true, name: true, shortDescription: true, longDescription: true } } } as const

/** The same name, of a product read with PRODUCT_NAME. */
export const productNameOf = (style: { readonly name: string; readonly nameI18n: unknown; readonly company: { readonly locale: string } | null; readonly texts: readonly StoredText[] }, locale: ReaderLocale): string =>
  resolveText(style.texts, { name: style.name, nameI18n: (style.nameI18n as Record<string, string> | null) ?? null, description: null }, locale, style.company?.locale ?? 'it').name.trim() || style.name

interface BoxesView {
  readonly boxes: { contents: { products: { styleCode: string; styleName: string }[] }[] }[]
}
/** What lies in each box, each product by the name its reader knows it by (its code, printed on the box too, stands beside it). */
export async function boxesNamedFor<View extends BoxesView>(db: Reader, views: ReadonlyMap<string, View>, locale: ReaderLocale): Promise<Map<string, View>> {
  const codes = new Set([...views.values()].flatMap((view) => view.boxes.flatMap((box) => box.contents.flatMap((part) => part.products.map((product) => product.styleCode)))))
  if (codes.size === 0) return new Map(views)
  const rows = await namedFor(db, await db.style.findMany({ where: { code: { in: [...codes] } }, select: { id: true, code: true, name: true } }), locale)
  const nameOf = new Map(rows.map((row) => [row.code, row.name]))
  const named = (view: View): View => ({ ...view, boxes: view.boxes.map((box) => ({ ...box, contents: box.contents.map((part) => ({ ...part, products: part.products.map((product) => ({ ...product, styleName: nameOf.get(product.styleCode) ?? product.styleName })) })) })) })
  return new Map([...views].map(([id, view]) => [id, named(view)]))
}

/** What a read must take of a leather (an option's value) to name it. */
export const LEATHER_NAME = { id: true, name: true, nameI18n: true } as const

/** A leather's name as its reader reads it: its name in their language, else the factory's; no language: the office's reader. */
export const leatherNameIn = (value: { readonly name: string; readonly nameI18n: unknown }, locale: ReaderLocale | null | undefined): string => {
  const words = locale && value.nameI18n && typeof value.nameI18n === 'object' ? (value.nameI18n as Record<string, unknown>)[locale] : undefined
  return typeof words === 'string' && words.trim() !== '' ? words.trim() : value.name
}
