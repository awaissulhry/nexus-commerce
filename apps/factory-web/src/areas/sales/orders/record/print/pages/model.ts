import { allPages, filledPages, pagesThatName, type PageOf } from '@nexus/factory-domain/production/print-start/pages'
import type { DrawingPages, SaidPages } from '../api'
import type { DrawnPage } from '../page-image'
import type { Said } from '../model'

/** Which page is which product, pure: what is chosen when the window opens, what is still open, and what a save sends. */

export interface DrawingPage extends PageOf {
  /** Its number for a person: the pages of the customer's drawings in a row; of a product's own design, in that file. */
  readonly number: number
  readonly file: DrawingPages['files'][number]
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
  const fileOf = new Map(read.files.map((file) => [file.fileId, file]))
  const ofCustomer = allPages(counts.filter(({ fileId }) => fileOf.get(fileId)!.yesAt !== null))
  return allPages(counts).map((page) => {
    const file = fileOf.get(page.fileId)!
    return { ...page, file, number: file.yesAt === null ? page.page : ofCustomer.findIndex((one) => samePage(one, page)) + 1, drawn: drawn.get(pageKeyOf(page)) ?? null }
  })
}
/** The pages that this product can get. */
export const pagesFor = (pages: readonly DrawingPage[], lineId: string): readonly DrawingPage[] => pages.filter(({ file }) => file.for.includes(lineId))
/** The products that get a page of a drawing here though a newer one has the customer's yes, and had not that very page before: a person says that it is right. */
export const olderChosen = (read: DrawingPages, choice: PageChoice): readonly Line[] =>
  linesToSay(read).filter((line) => {
    const now = choice[line.salesOrderLineId]
    return typeof now === 'object' && !samePage(now, line.page) && read.files.some((file) => file.fileId === now.fileId && file.olderFor.includes(line.salesOrderLineId))
  })

/** What a product prints that is no page of this drawing: it can stay. From before the last change a person says so; what they said already stands. */
export const keepsOf = (line: Line): Line['has'] => (line.has && (line.has.before || (line.page === null && !line.own)) ? line.has : null)

/** What stands in the window when it opens (factory-domain filledPages), and whether it was filled in now: then a person looks before they save. */
export function openingOf(read: DrawingPages, counts: Counts): { readonly choice: PageChoice; readonly filled: boolean } {
  const fillFor = new Map(read.files.map((file) => [file.fileId, file.fillFor]))
  const filled = filledPages(counts.map((count) => ({ ...count, fillFor: fillFor.get(count.fileId) })), read.lines.map((line) => ({ id: line.salesOrderLineId, page: line.page, own: line.own || line.which, none: line.none !== null })))
  const kept = read.lines.flatMap((line) => (keepsOf(line) && !line.has!.before ? [[line.salesOrderLineId, 'KEEP' as const] as const] : []))
  const without = read.lines.flatMap((line) => (line.none === 'SAID' ? [[line.salesOrderLineId, 'NONE' as const] as const] : []))
  const choice = { ...Object.fromEntries(filled), ...Object.fromEntries(kept), ...Object.fromEntries(without) }
  return { choice, filled: read.lines.some((line) => filled.has(line.salesOrderLineId) && choice[line.salesOrderLineId] !== 'KEEP' && !samePage(filled.get(line.salesOrderLineId), line.page)) }
}

/** The page that names the product itself, by line: a hint under its picture, never a choice. */
export const hintsOf = (read: DrawingPages, texts: readonly (PageOf & { readonly text: string })[]): ReadonlyMap<string, { readonly page: PageOf; readonly name: string }> =>
  pagesThatName(texts, read.lines.map((line) => ({ id: line.salesOrderLineId, names: line.own ? [] : [line.name, line.code] })))

/** Whether there is anything to press for this product: a page to give it, or one to take away. Where there is none (all drawings are for other products, or locked), nobody waits for it here, and the print asks. */
const canSay = (read: DrawingPages, line: Line): boolean => line.has !== null || line.page !== null || read.files.some((file) => !file.locked && file.for.includes(line.salesOrderLineId))
/** The products that a person says something about here. One with a design of its own is none of them, as long as nothing could have changed that since. */
export const linesToSay = (read: DrawingPages): readonly Line[] => read.lines.filter((line) => (!line.own || line.has?.before === true) && canSay(read, line))
export const chosenCount = (read: DrawingPages, choice: PageChoice): number => linesToSay(read).filter((line) => choice[line.salesOrderLineId] !== undefined).length

/** What a save sends: only what is another thing than what stands. */
export function toSaveOf(read: DrawingPages, choice: PageChoice): Omit<SaidPages, 'seen'> {
  const lines = linesToSay(read).map((line) => ({ line, id: line.salesOrderLineId, now: choice[line.salesOrderLineId] }))
  return {
    pages: lines.flatMap(({ line, id, now }) => (typeof now === 'object' && !samePage(now, line.page) ? [{ salesOrderLineId: id, fileId: now.fileId, page: now.page }] : [])),
    keep: lines.flatMap(({ line, id, now }) => (now === 'KEEP' && line.has?.before ? [id] : [])),
    older: olderChosen(read, choice).map((line) => line.salesOrderLineId),
    none: lines.flatMap(({ line, id, now }) => (now === 'NONE' && line.none !== 'SAID' ? [id] : [])),
  }
}

/**
 * Why "Save" waits; null: it does not. Each product is said once, by a press on its picture: with two of three chosen nothing is saved, so that no product is
 * forgotten in silence. Where nothing is another thing than before, there is nothing to save either, but the window may be closed with the same button.
 */
export function savesHeldOf(read: DrawingPages, choice: PageChoice, olderSaid = false): Said | null {
  const of = linesToSay(read).length
  const chosen = chosenCount(read, choice)
  if (chosen < of) return { key: 'pages.chosen', params: { chosen, of } }
  return olderChosen(read, choice).length > 0 && !olderSaid ? { key: 'pages.olderHeld' } : null
}

/** The products with no page: they start without one on paper. Only the ones a person said it of. */
export const withoutPage = (read: DrawingPages, choice: PageChoice): readonly Line[] => linesToSay(read).filter((line) => choice[line.salesOrderLineId] === 'NONE')

/** The products nobody spoke for yet that may go without a page: "No page here" for all of them is one press. One of them alone has its own press. */
export const openForNone = (read: DrawingPages, choice: PageChoice): readonly Line[] => {
  const open = linesToSay(read).filter((line) => choice[line.salesOrderLineId] === undefined && !line.own && !line.which)
  return open.length > 1 ? open : []
}

/** The other products this page is chosen for: seen on its picture, so that two products do not get one page by mistake. */
export const alsoFor = (read: DrawingPages, choice: PageChoice, page: PageOf, lineId: string): readonly Line[] =>
  linesToSay(read).filter((line) => line.salesOrderLineId !== lineId && samePage(choice[line.salesOrderLineId], page))
