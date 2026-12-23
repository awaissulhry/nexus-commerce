import { ValidationError } from '@nexus/factory-domain/core/errors'
import { PDFDocument, PDFName, PDFObjectCopier, PDFPage } from 'pdf-lib'

/** What a PDF says once for all its pages and a page is drawn with: its layers (which are off), and the colours it was made for. */
const OF_ALL_PAGES = ['OCProperties', 'OutputIntents']

const WORDS = 'This PDF is locked or damaged: its pages cannot be taken apart. Print the whole drawing instead.'

/**
 * One page of a PDF as a PDF of its own, as it is (its size, its lines, its letters), and how many pages the whole one has. A layer that is off stays off: the page
 * and the list of layers are copied by one copier, so both speak of the same layer.
 */
export async function cutPage(bytes: Uint8Array, page: number): Promise<{ readonly body: Uint8Array | null; readonly of: number }> {
  try {
    const whole = await PDFDocument.load(bytes, { updateMetadata: false })
    const of = whole.getPageCount()
    if (page < 1 || page > of) return { body: null, of }
    const one = await PDFDocument.create({ updateMetadata: false })
    const copier = PDFObjectCopier.for(whole.context, one.context)
    const sheet = copier.copy(whole.getPage(page - 1).node)
    one.addPage(PDFPage.of(sheet, one.context.register(sheet), one))
    for (const name of OF_ALL_PAGES) {
      const said = whole.catalog.get(PDFName.of(name))
      if (said) one.catalog.set(PDFName.of(name), copier.copy(said))
    }
    return { body: await one.save(), of }
  } catch {
    throw new ValidationError(WORDS, [{ path: 'body/pages', message: WORDS }])
  }
}
