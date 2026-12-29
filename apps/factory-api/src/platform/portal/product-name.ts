import { ownHeadIn, ownHeadOf, unwrittenWordsOf, wordsMovedTo, type LineWordsOf } from '@nexus/factory-domain/sales/orders/line-words'
import { colourSaid } from '@nexus/factory-domain/sales/other-products/rules'
import { resolveText, type StoredText } from '@nexus/factory-domain/product/style-texts/rules'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { namesOf, resolvedTextsOf } from '../../modules/product/style-texts/texts'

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

/** Every name of these products, in any language and the factory's own (it stands on papers): what a customer may type to find one, never shown. */
export async function everyNameOf(db: Reader, styleIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  if (styleIds.length === 0) return new Map()
  return namesOf(db, await db.style.findMany({ where: { id: { in: [...new Set(styleIds)] } }, select: { id: true, name: true, nameI18n: true } }))
}

/** The language of a customer who reads a page behind a link: nobody signed in there. */
export async function languageOfParty(db: Reader, partyId: string): Promise<ReaderLocale> {
  return (await db.party.findUnique({ where: { id: partyId }, select: { language: true } }))?.language === 'it' ? 'it' : 'en'
}

/** What a read that already holds the product must take to name it without another read (`productNameOf`). */
export const PRODUCT_NAME = { name: true, nameI18n: true, company: { select: { locale: true } }, texts: { select: { language: true, name: true, shortDescription: true, longDescription: true } } } as const

/** The same name, of a product read with PRODUCT_NAME. */
export const productNameOf = (style: { readonly name: string; readonly nameI18n: unknown; readonly company: { readonly locale: string } | null; readonly texts: readonly StoredText[] }, locale: ReaderLocale): string =>
  resolveText(style.texts, { name: style.name, nameI18n: (style.nameI18n as Record<string, string> | null) ?? null, description: null }, locale, style.company?.locale ?? 'it').name.trim() || style.name

/** The names of the products with these codes (a code is one product of the factory), for what holds only the code. */
export async function productNamesByCode(db: Reader, codes: readonly string[], locale: ReaderLocale): Promise<ReadonlyMap<string, string>> {
  if (codes.length === 0) return new Map()
  const rows = await namedFor(db, await db.style.findMany({ where: { code: { in: [...new Set(codes)] } }, select: { id: true, code: true, name: true } }), locale)
  return new Map(rows.map((row) => [row.code, row.name]))
}

interface BoxesView {
  readonly boxes: { contents: { products: { styleCode: string; styleName: string }[] }[] }[]
}
/** What lies in each box, each product by the name its reader knows it by (its code, printed on the box too, stands beside it). */
export async function boxesNamedFor<View extends BoxesView>(db: Reader, views: ReadonlyMap<string, View>, locale: ReaderLocale): Promise<Map<string, View>> {
  const nameOf = await productNamesByCode(db, [...views.values()].flatMap((view) => view.boxes.flatMap((box) => box.contents.flatMap((part) => part.products.map((product) => product.styleCode)))), locale)
  if (nameOf.size === 0) return new Map(views)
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

/**
 * Words of a line that nobody typed (factory-domain sales/orders/line-words), said again with the name the reader knows the product by, whatever it
 * was called when the line was made; what a person put behind the name stays. Null: a person typed them all.
 */
export function unwritten(words: string, line: LineWordsOf, name: string, locale: ReaderLocale): string | null {
  const parts = unwrittenWordsOf(words, line)
  const head = ownHeadOf(words)
  if (parts === null && head === '') return null
  const before = ownHeadIn(head, locale)
  // Behind our own beginning stand the words of a person: they stay.
  if (parts === null) return `${before}${words.trim().slice(head.length)}`
  const colour = colourSaid(line.colour, locale)
  const tail = locale === 'it' ? parts.tail.replace(/ - size ([^,]+) out of the chart/, ' - taglia $1 fuori misura').replace(', made to measure', ', su misura').replace(', size ', ', taglia ') : parts.tail
  return `${before}${parts.begins === 'CODE' ? `${line.code} ${name}${parts.added} - ${colour}` : `${name}, ${colour}`}${tail}`
}

interface Worded {
  readonly description: string | null
  readonly styleId: string | null
  readonly colourwayId: string | null
}
/** What each of these lines says to its reader: what a person typed as it is, words nobody typed with the product's name in the reader's language. */
export async function wordsSaidFor(db: Reader, lines: readonly Worded[], locale: ReaderLocale | null | undefined): Promise<(line: Worded) => string | null> {
  const of = (key: 'styleId' | 'colourwayId') => [...new Set(lines.flatMap((line) => (line.description ? (line[key] ?? []) : [])))]
  if (!locale || of('styleId').length === 0) return (line) => line.description
  const names = await everyNameOf(db, of('styleId'))
  const styles = new Map((await namedFor(db, await db.style.findMany({ where: { id: { in: of('styleId') } }, select: { id: true, code: true, name: true } }), locale)).map((row) => [row.id, row]))
  const colours = new Map((await db.colourway.findMany({ where: { id: { in: of('colourwayId') } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  return (line) => {
    const style = styles.get(line.styleId ?? '')
    if (!line.description || !style) return line.description
    return unwritten(line.description, { code: style.code, colour: colours.get(line.colourwayId ?? '') ?? '', names: names.get(style.id) ?? [] }, style.name, locale) ?? line.description
  }
}

/** The words of a line that takes another product or colour, in the language of its papers (factory-domain wordsMovedTo); a line without words: null. */
export async function lineWordsMoved(db: Reader, line: Worded, to: { readonly styleId: string; readonly colourwayId: string }, language: string | null | undefined): Promise<{ readonly words: string; readonly look: boolean } | null> {
  if (!line.description) return null
  const style = await db.style.findUnique({ where: { id: line.styleId ?? to.styleId }, select: { code: true } })
  const colourway = await db.colourway.findUnique({ where: { id: line.colourwayId ?? to.colourwayId }, select: { name: true } })
  const next = await db.style.findUnique({ where: { id: to.styleId }, select: { id: true, code: true, name: true } })
  const colour = await db.colourway.findUnique({ where: { id: to.colourwayId }, select: { name: true } })
  if (!style || !colourway || !next || !colour) return { words: line.description, look: true }
  const [named] = await namedFor(db, [next], language === 'it' ? 'it' : 'en')
  const names = (await everyNameOf(db, [line.styleId ?? to.styleId])).get(line.styleId ?? to.styleId) ?? []
  return wordsMovedTo(line.description, { code: style.code, colour: colourway.name, names }, { code: next.code, name: named?.name ?? next.name, colour: colour.name })
}

/** The same lines of a return, by the line of the order each came with. */
export async function linesWordedFor<Line extends { readonly description: string; readonly salesOrderLineId: string | null }>(db: Reader, lines: readonly Line[], locale: ReaderLocale | null | undefined): Promise<Line[]> {
  const ids = [...new Set(lines.flatMap((line) => line.salesOrderLineId ?? []))]
  if (!locale || ids.length === 0) return [...lines]
  const sold = new Map((await db.salesOrderLine.findMany({ where: { id: { in: ids } }, select: { id: true, styleId: true, colourwayId: true } })).map((row) => [row.id, row]))
  const worded = lines.map((line) => ({ line, of: { description: line.description, styleId: sold.get(line.salesOrderLineId ?? '')?.styleId ?? null, colourwayId: sold.get(line.salesOrderLineId ?? '')?.colourwayId ?? null } }))
  const said = await wordsSaidFor(db, worded.map((entry) => entry.of), locale)
  return worded.map(({ line, of }) => ({ ...line, description: said(of) ?? line.description }))
}
