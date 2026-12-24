import { allPages, filledPages, pagesThatName, type PageOf } from '@nexus/factory-domain/production/print-start/pages'
import type { DrawingPages, SaidPages } from '../api'
import type { DrawnPage } from '../page-image'
import type { Said } from '../model'

/** Which page is which product, pure: what is chosen when the window opens, what is still open, and what a save sends. */

export interface DrawingPage extends PageOf {
  /** Its number for a person: the pages of the order's drawings in a row; of a product's own file, in that file. */
  readonly number: number
  /** The products it can be chosen for; null: all. */
  readonly only: readonly string[] | null
  readonly drawn: Pick<DrawnPage, 'src'> | null
}
/** A page; `NONE`: this product has no page; `KEEP`: it keeps the one it has, of a drawing before. */
export type Chosen = PageOf | 'NONE' | 'KEEP'
/** By line; one that is left out waits for a person. */
export type PageChoice = Readonly<Record<string, Chosen | undefined>>
type Line = DrawingPages['lines'][number]

export const pageKeyOf = (page: PageOf): string => `${page.fileId}:${page.page}`
export const samePage = (a: Chosen | null | undefined, b: Chosen | null | undefined): boolean =>
  a === b || (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null && a.fileId === b.fileId && a.page === b.page)

type Counts = readonly { readonly fileId: string; readonly pages: number }[]
export function pagesInARow(read: Pick<DrawingPages, 'files'>, counts: Counts, drawn: ReadonlyMap<string, Pick<DrawnPage, 'src'>>): DrawingPage[] {
  const onlyOf = new Map(read.files.map((file) => [file.fileId, file.only]))
  const forAll = allPages(counts.filter(({ fileId }) => (onlyOf.get(fileId) ?? null) === null))
  return allPages(counts).map((page) => {
    const only = onlyOf.get(page.fileId) ?? null
    return { ...page, only, number: only === null ? forAll.findIndex((one) => samePage(one, page)) + 1 : page.page, drawn: drawn.get(pageKeyOf(page)) ?? null }
  })
}
/** The pages that this product can get. */
export const pagesFor = (pages: readonly DrawingPage[], lineId: string): readonly DrawingPage[] => pages.filter(({ only }) => only === null || only.includes(lineId))

/** What a product prints that is no page of this drawing: it can stay. From before the last change a person says so; what they said already stands. */
export const keepsOf = (line: Line): Line['has'] => (line.has && (line.has.before || (line.page === null && !line.own)) ? line.has : null)

/** What stands in the window when it opens (factory-domain filledPages), and whether it was filled in now: then a person looks before they save. */
export function openingOf(read: DrawingPages, counts: Counts): { readonly choice: PageChoice; readonly filled: boolean } {
  const fileOf = new Map(read.files.map((file) => [file.fileId, file]))
  const filled = filledPages(counts.map((count) => ({ ...count, only: fileOf.get(count.fileId)?.only ?? undefined, cameFor: fileOf.get(count.fileId)?.cameFor })), read.lines.map((line) => ({ id: line.salesOrderLineId, page: line.page, own: line.own || line.which })))
  const kept = read.lines.flatMap((line) => (keepsOf(line) && !line.has!.before ? [[line.salesOrderLineId, 'KEEP' as const] as const] : []))
  const choice = { ...Object.fromEntries(filled), ...Object.fromEntries(kept) }
  return { choice, filled: read.lines.some((line) => filled.has(line.salesOrderLineId) && choice[line.salesOrderLineId] !== 'KEEP' && !samePage(filled.get(line.salesOrderLineId), line.page)) }
}

/** The page that names the product itself, by line: a hint under its picture, never a choice. */
export const hintsOf = (read: DrawingPages, texts: readonly (PageOf & { readonly text: string })[]): ReadonlyMap<string, { readonly page: PageOf; readonly name: string }> =>
  pagesThatName(texts, read.lines.map((line) => ({ id: line.salesOrderLineId, names: line.own ? [] : [line.name, line.code] })))

/** Whether there is anything to press for this product. Its own design of several pages can be locked, or wait for the customer: then nobody waits for it here, and the print asks. */
const canSay = (read: DrawingPages, line: Line): boolean => !line.which || line.has?.before === true || read.files.some((file) => !file.locked && (file.only === null || file.only.includes(line.salesOrderLineId)))
/** The products that a person says something about here. One with a design of its own is none of them, as long as nothing could have changed that since. */
export const linesToSay = (read: DrawingPages): readonly Line[] => read.lines.filter((line) => (!line.own || line.has?.before === true) && canSay(read, line))
export const chosenCount = (read: DrawingPages, choice: PageChoice): number => linesToSay(read).filter((line) => choice[line.salesOrderLineId] !== undefined).length

/** What a save sends: only what is another thing than what stands. */
export function toSaveOf(read: DrawingPages, choice: PageChoice): Omit<SaidPages, 'seen'> {
  const lines = linesToSay(read).map((line) => ({ line, id: line.salesOrderLineId, now: choice[line.salesOrderLineId] }))
  return {
    pages: lines.flatMap(({ line, id, now }) => (typeof now === 'object' && !samePage(now, line.page) ? [{ salesOrderLineId: id, fileId: now.fileId, page: now.page }] : [])),
    keep: lines.flatMap(({ line, id, now }) => (now === 'KEEP' && line.has?.before ? [id] : [])),
    none: lines.flatMap(({ line, id, now }) => (now === 'NONE' && line.has ? [id] : [])),
  }
}

/**
 * Why "Save" waits; null: it does not. Each product is said once, by a press on its picture: with two of three chosen nothing is saved, so that no product is
 * forgotten in silence. Where nothing is another thing than before, there is nothing to save either, but the window may be closed with the same button.
 */
export function savesHeldOf(read: DrawingPages, choice: PageChoice): Said | null {
  const of = linesToSay(read).length
  const chosen = chosenCount(read, choice)
  return chosen < of ? { key: 'pages.chosen', params: { chosen, of } } : null
}

/** The products with no page: they start without one on paper. Only the ones a person said it of. */
export const withoutPage = (read: DrawingPages, choice: PageChoice): readonly Line[] => linesToSay(read).filter((line) => choice[line.salesOrderLineId] === 'NONE')

/** The other products this page is chosen for: seen on its picture, so that two products do not get one page by mistake. */
export const alsoFor = (read: DrawingPages, choice: PageChoice, page: PageOf, lineId: string): readonly Line[] =>
  linesToSay(read).filter((line) => line.salesOrderLineId !== lineId && samePage(choice[line.salesOrderLineId], page))
