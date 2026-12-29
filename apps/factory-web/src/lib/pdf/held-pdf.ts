import { queueOf } from '../record-thread/files-view/use-file-previews'
import { pdfPageImage } from './pdf-page'

/**
 * The first page of a PDF whose address a read already gave (StoreImage draws it; a basket's design on a phone: the floor asks for no file by its own).
 * Drawn once per file and width while the app stays, two at a time; one that did not open is not kept, so the next address is tried.
 * A file that the store does not have is another thing: no address helps. That answer is kept for a while, and nobody asks again by themselves (each
 * page of a tablet asked twice for it); a person who asks for the design (floor/basket/design) always asks.
 */
export interface DrawnPage {
  readonly src: string
  readonly pages: number
}

/** A list draws small, a design to work from large. */
export const PDF_IN_A_LIST = 480
export const PDF_TO_WORK_FROM = 1600

/** The store has no such file. */
export class FileNotHere extends Error {
  override readonly name = 'FileNotHere'
}
export const isNotHere = (error: unknown): boolean => error instanceof Error && error.name === 'FileNotHere'

/** Reads a file of the store by its address. */
export async function storeBytes(url: string): Promise<Uint8Array> {
  const answer = await fetch(url, { credentials: url.startsWith('/') ? 'same-origin' : 'omit', cache: 'no-store' })
  if (answer.status === 404 || answer.status === 410) throw new FileNotHere('The file store has no such file.')
  if (!answer.ok) throw new Error(`The file store answered ${answer.status}.`)
  return new Uint8Array(await answer.arrayBuffer())
}

const KEPT = 80
/** How long "not here" is believed. */
export const NOT_HERE_MS = 10 * 60_000
const notHere = new Map<string, number>()
/** Somebody asked for it and it was there: the lists ask again too. */
export const nowHere = (file: string | undefined): void => void (file && notHere.delete(file))
const queue = queueOf(2)
const pages = new Map<string, Promise<DrawnPage>>()

/** `file`: what stays the same from one address of the file to the next (store-address `identity`). */
export function heldPdfPage(file: string, url: string, width: number): Promise<DrawnPage> {
  const key = `${file}:${width}`
  const known = pages.get(key)
  if (known) return known
  if (Date.now() - (notHere.get(file) ?? -Infinity) < NOT_HERE_MS) return Promise.reject(new FileNotHere('The file store had no such file a moment ago.'))
  const page = queue(async () => {
    const { src, pages: count } = await pdfPageImage(await storeBytes(url), 1, width)
    return { src, pages: count }
  })
  pages.set(key, page)
  page.catch((error: unknown) => {
    pages.delete(key)
    if (!isNotHere(error)) return
    notHere.set(file, Date.now())
    if (notHere.size > KEPT) notHere.delete(notHere.keys().next().value!)
  })
  if (pages.size > KEPT) pages.delete(pages.keys().next().value!)
  return page
}
