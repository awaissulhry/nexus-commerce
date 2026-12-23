/**
 * Which page of the approved drawing belongs to which product (pure). The customer says yes to one drawing of the whole order; a page on paper belongs to a
 * line. A person says it once, and where the numbers fit it is filled in already.
 */
export interface DrawingFile {
  readonly fileId: string
  /** How many pages it has; a picture is one page. */
  readonly pages: number
}
export interface PageOf {
  readonly fileId: string
  /** 1: the first. */
  readonly page: number
}

/** The history's word for the press that says it, and for each page that is cut out by it. */
export const DRAWING_PAGES_ACTION = 'production.drawingPages'

/** Every page, in the order a person reads them. */
export const allPages = (files: readonly DrawingFile[]): PageOf[] => files.flatMap((file) => Array.from({ length: file.pages }, (_, index) => ({ fileId: file.fileId, page: index + 1 })))

/**
 * What is filled in when the window opens, by line: what was said before stays; as many pages as products: the first page is the first product, and so on;
 * ONE page: it shows every product. Any other number: nothing, a person says it.
 */
export function filledPages(files: readonly DrawingFile[], lines: readonly { readonly id: string; readonly page: PageOf | null; readonly own: boolean }[]): Map<string, PageOf> {
  const pages = allPages(files)
  const known = (page: PageOf | null): boolean => page !== null && pages.some((one) => one.fileId === page.fileId && one.page === page.page)
  const said = new Map(lines.flatMap((line) => (known(line.page) ? [[line.id, line.page!] as const] : [])))
  // A product with a design of its own keeps it: it takes no page by itself, and its page counts for nobody else.
  const open = lines.filter((line) => !line.own && !said.has(line.id))
  if (pages.length === 1) for (const line of open) said.set(line.id, pages[0]!)
  else if (said.size === 0 && pages.length === lines.length) lines.forEach((line, index) => (line.own ? null : said.set(line.id, pages[index]!)))
  return said
}

/** "suit-and-jacket.pdf", page 2 → "suit-and-jacket · 2.pdf". */
export const pageFileName = (name: string, page: number): string => name.replace(/(\.pdf)?$/i, ` · ${page}.pdf`)
