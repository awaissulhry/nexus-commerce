import { queueOf } from '../record-thread/files-view/use-file-previews'
import { pdfPageImage } from './pdf-page'

/**
 * The first page of a PDF whose address a read already gave (StoreImage draws it; a basket's design on a phone: the floor asks for no file by its own).
 * Drawn once per file and width while the app stays, two at a time; one that did not open is not kept, so the next address is tried.
 */
export interface DrawnPage {
  readonly src: string
  readonly pages: number
}

/** A list draws small, a design to work from large. */
export const PDF_IN_A_LIST = 480
export const PDF_TO_WORK_FROM = 1600

const KEPT = 80
const queue = queueOf(2)
const pages = new Map<string, Promise<DrawnPage>>()

/** `file`: what stays the same from one address of the file to the next (store-address `identity`). */
export function heldPdfPage(file: string, url: string, width: number): Promise<DrawnPage> {
  const key = `${file}:${width}`
  const known = pages.get(key)
  if (known) return known
  const page = queue(async () => {
    const answer = await fetch(url, { credentials: url.startsWith('/') ? 'same-origin' : 'omit', cache: 'no-store' })
    if (!answer.ok) throw new Error(`The file store answered ${answer.status}.`)
    const { src, pages: count } = await pdfPageImage(new Uint8Array(await answer.arrayBuffer()), 1, width)
    return { src, pages: count }
  })
  pages.set(key, page)
  page.catch(() => pages.delete(key))
  if (pages.size > KEPT) pages.delete(pages.keys().next().value!)
  return page
}
