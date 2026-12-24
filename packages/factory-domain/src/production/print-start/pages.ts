/**
 * Which page of the approved drawing belongs to which product (pure). The customer says yes to one drawing of the whole order; a page on paper belongs to a
 * line. A person says it once, and where the numbers fit it is filled in already.
 */
export interface DrawingFile {
  readonly fileId: string
  /** How many pages it has; a picture is one page. */
  readonly pages: number
  /** The products it can be chosen for; left out: all of the order. */
  readonly only?: readonly string[] | undefined
  /** The products it came for: the customer put it on them. */
  readonly cameFor?: readonly string[] | undefined
}
export interface PageOf {
  readonly fileId: string
  /** 1: the first. */
  readonly page: number
}

/** The history's word for the press that says it, and for each page that is cut out by it. */
export const DRAWING_PAGES_ACTION = 'production.drawingPages'

/** What a person said in the window, for the order's history: by the line's number, in both languages. `drawing`: the how-many-th, where there are several (its file's name is not for everybody who reads the history). */
export function pagesSaid(said: { readonly pages: readonly { readonly line: number; readonly name: string; readonly page: number; readonly drawing: number | null }[]; readonly kept: readonly { readonly line: number; readonly name: string }[]; readonly none: readonly { readonly line: number; readonly name: string }[] }): { readonly en: string; readonly it: string } {
  const parts = [
    ...said.pages.map(({ line, name, page, drawing }) => [line, `line ${line} · ${name}: page ${page}${drawing ? ` of drawing ${drawing}` : ''}`, `riga ${line} · ${name}: pagina ${page}${drawing ? ` del disegno ${drawing}` : ''}`] as const),
    ...said.kept.map(({ line, name }) => [line, `line ${line} · ${name}: keeps what it has`, `riga ${line} · ${name}: tiene quello che ha`] as const),
    ...said.none.map(({ line, name }) => [line, `line ${line} · ${name}: no page`, `riga ${line} · ${name}: nessuna pagina`] as const),
  ].sort((a, b) => a[0] - b[0])
  const sentence = (words: readonly string[]) => (words.length === 0 ? '' : `${words.join(', ').replace(/^./, (letter) => letter.toUpperCase())}.`)
  return { en: sentence(parts.map((part) => part[1])), it: sentence(parts.map((part) => part[2])) }
}

/** Every page, in the order a person reads them. */
export const allPages = (files: readonly DrawingFile[]): PageOf[] => files.flatMap((file) => Array.from({ length: file.pages }, (_, index) => ({ fileId: file.fileId, page: index + 1 })))

/**
 * What is chosen when the window opens, by line: what was said before stays, the ONE page of an order of ONE product, and the ONE page of what came for this very
 * product. Nothing else, however well the numbers fit: the pages can lie in another order than the products, and a page that is filled in is saved unread. A person
 * says it, product by product.
 */
export function filledPages(files: readonly DrawingFile[], lines: readonly { readonly id: string; readonly page: PageOf | null; readonly own: boolean }[]): Map<string, PageOf> {
  const pages = allPages(files.filter((file) => file.only === undefined))
  const every = allPages(files)
  const known = (page: PageOf | null): boolean => page !== null && every.some((one) => one.fileId === page.fileId && one.page === page.page)
  const said = new Map(lines.flatMap((line) => (known(line.page) ? [[line.id, line.page!] as const] : [])))
  const [only] = lines
  if (lines.length === 1 && pages.length === 1 && !only!.own) said.set(only!.id, pages[0]!)
  for (const line of lines) {
    const came = allPages(files.filter((file) => file.cameFor?.includes(line.id) === true))
    if (!line.own && !said.has(line.id) && came.length === 1) said.set(line.id, came[0]!)
  }
  return said
}

/**
 * What a page says itself: the product it names, by line; the page is a hint and never a choice. Only where nothing is in doubt: the name or the code of exactly
 * one product stands on it, as whole words, and on no other page. Two lines of one product are never told apart by it.
 */
export function pagesThatName(pages: readonly (PageOf & { readonly text: string })[], lines: readonly { readonly id: string; readonly names: readonly string[] }[]): Map<string, { readonly page: PageOf; readonly name: string }> {
  const plain = (text: string): string => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  const on = pages.map((page) => {
    const text = plain(page.text)
    // The longest name wins: "Touring jacket" names the touring jacket, not the jacket.
    const found = lines.flatMap((line) => line.names.filter((name) => plain(name).trim().length > 2 && text.includes(plain(name))).map((name) => ({ line, name })))
    const longest = found.filter(({ line, name }) => !found.some((other) => other.line !== line && plain(other.name) !== plain(name) && plain(other.name).includes(plain(name))))
    const ids = new Set(longest.map(({ line }) => line.id))
    return ids.size === 1 ? { page: { fileId: page.fileId, page: page.page }, id: longest[0]!.line.id, name: longest.map(({ name }) => name).sort((a, b) => b.length - a.length)[0]! } : null
  })
  return new Map(on.flatMap((one) => (one && on.filter((other) => other?.id === one.id).length === 1 ? [[one.id, { page: one.page, name: one.name }] as const] : [])))
}

/** "suit-and-jacket.pdf", page 2, for the jacket → "Jacket · suit-and-jacket · 2.pdf": in a list of files a mix-up is seen by its name. */
export const pageFileName = (name: string, page: number, product: string): string => `${product.replace(/[\\/:*?"<>|\s]+/g, ' ').trim()} · ${name.replace(/(\.pdf)?$/i, ` · ${page}.pdf`)}`
