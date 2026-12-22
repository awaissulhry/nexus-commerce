import type { ApiClient } from '../api/client'
import { pdfPictureOf } from '../pdf/file-picture'
import { queueOf } from '../record-thread/files-view/use-file-previews'
import type { ReadPictures } from './cache'
import type { PictureAnswer } from './model'

/**
 * A design is often a PDF, and the server makes a small picture of photos only: a page about designs (the design desk) draws the first page of
 * a PDF itself, two at a time, once per file while the page stays. A PDF that does not open keeps the placeholder; so does one past the first
 * two dozen of a read (a desk is short; a list of hundreds does not use this).
 */
const DRAWN_PER_READ = 24
const WIDTH = 640
const HOUR_MS = 3_600_000
const isPdf = (answer: PictureAnswer): answer is PictureAnswer & { readonly fileId: string } => answer.fileId !== null && answer.small === null && /^application\/pdf\b/i.test(answer.contentType ?? '')

export function withPdfPages(api: ApiClient, read: ReadPictures, draw: (fileId: string) => Promise<string> = async (fileId) => (await pdfPictureOf(api, fileId, WIDTH)).src): ReadPictures {
  const queue = queueOf(2)
  const pages = new Map<string, Promise<string | null>>()
  const pageOf = (fileId: string): Promise<string | null> => {
    const known = pages.get(fileId)
    if (known) return known
    const page = queue(() => draw(fileId)).catch(() => {
      pages.delete(fileId) // asked again at the next read
      return null
    })
    pages.set(fileId, page)
    return page
  }
  return async (source, ids) => {
    const answers = await read(source, ids)
    const wanted = new Set([...new Set(answers.filter(isPdf).map((answer) => answer.fileId))].slice(0, DRAWN_PER_READ))
    return Promise.all(
      answers.map(async (answer) => {
        const src = isPdf(answer) && wanted.has(answer.fileId) ? await pageOf(answer.fileId) : null
        return src === null ? answer : { ...answer, contentType: 'image/png', small: { url: src, expiresAt: new Date(Date.now() + HOUR_MS).toISOString() } }
      }),
    )
  }
}
