import { ValidationError } from '@nexus/factory-domain/core/errors'
import { PDFDocument } from 'pdf-lib'

const WORDS = 'This PDF is locked or damaged: its pages cannot be taken apart. Print the whole drawing instead.'

/** One page of a PDF as a PDF of its own, exactly as it is (its size, its lines, its letters), and how many pages the whole one has. */
export async function cutPage(bytes: Uint8Array, page: number): Promise<{ readonly body: Uint8Array | null; readonly of: number }> {
  try {
    const whole = await PDFDocument.load(bytes, { updateMetadata: false })
    const of = whole.getPageCount()
    if (page < 1 || page > of) return { body: null, of }
    const one = await PDFDocument.create()
    const [sheet] = await one.copyPages(whole, [page - 1])
    one.addPage(sheet!)
    return { body: await one.save(), of }
  } catch {
    throw new ValidationError(WORDS, [{ path: 'body/pages', message: WORDS }])
  }
}
