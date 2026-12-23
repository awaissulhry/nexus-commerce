import { allPages, filledPages, type PageOf } from '@nexus/factory-domain/production/print-start/pages'
import type { DrawingPages } from '../api'
import type { DrawnPage } from '../page-image'

/** Which page is which product, pure: what is filled in, what is still open, and what a save sends. */

export interface DrawingPage extends PageOf {
  /** Its number for a person: the pages of all files in a row. */
  readonly number: number
  readonly drawn: Pick<DrawnPage, 'src'> | null
}
/** The page of each product, by line; null: a person said that it has none here. */
export type PageChoice = Readonly<Record<string, PageOf | null>>

export const pageKeyOf = (page: PageOf): string => `${page.fileId}:${page.page}`
export const samePage = (a: PageOf | null | undefined, b: PageOf | null | undefined): boolean => (a ?? null) === (b ?? null) || (a != null && b != null && a.fileId === b.fileId && a.page === b.page)

export const pagesInARow = (counts: readonly { readonly fileId: string; readonly pages: number }[], drawn: ReadonlyMap<string, Pick<DrawnPage, 'src'>>): DrawingPage[] =>
  allPages(counts).map((page, index) => ({ ...page, number: index + 1, drawn: drawn.get(pageKeyOf(page)) ?? null }))

/** What stands in the window when it opens (factory-domain filledPages), and whether it was filled in now: then a person looks before they save. */
export function openingOf(read: DrawingPages, counts: readonly { readonly fileId: string; readonly pages: number }[]): { readonly choice: PageChoice; readonly filled: boolean } {
  const filled = filledPages(counts, read.lines.map((line) => ({ id: line.salesOrderLineId, page: line.page, own: line.own })))
  return { choice: Object.fromEntries(filled), filled: read.lines.some((line) => filled.has(line.salesOrderLineId) && !samePage(filled.get(line.salesOrderLineId), line.page)) }
}

/** The products that have a page now and did not have this one before: what a save sends. */
export const toSaveOf = (read: DrawingPages, choice: PageChoice): { readonly salesOrderLineId: string; readonly fileId: string; readonly page: number }[] =>
  read.lines.flatMap((line) => {
    const page = choice[line.salesOrderLineId]
    return page && !samePage(page, line.page) ? [{ salesOrderLineId: line.salesOrderLineId, fileId: page.fileId, page: page.page }] : []
  })

/** The products with no page: they start without one on paper. */
export const withoutPage = (read: DrawingPages, choice: PageChoice): DrawingPages['lines'] => read.lines.filter((line) => !line.own && !choice[line.salesOrderLineId])
