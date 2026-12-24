import { PDFDict, PDFDocument, PDFName, PDFObjectCopier, PDFPage, type PDFPageLeaf, PDFRef } from 'pdf-lib'

/** What a PDF says once for all its pages and a page is drawn with: its layers (which are off), and the colours it was made for. */
const OF_ALL_PAGES = ['OCProperties', 'OutputIntents']

/** The PDF is locked by a password, or damaged: no page can be taken out of it. */
export class PageNotCut extends Error {}

/** Of the form: the list of all its fields, and the older form some programs keep beside it. */
const NOT_COPIED = ['/Fields', '/XFA']

/** No form nests its fields so deep. In a damaged one a field can be its own grandparent: without an end the way up would hold the whole server. */
const DEEPEST_FIELD = 100

/** The fields of the form that stand on this page, each by its root. */
function fieldsOf(page: PDFPage): PDFRef[] {
  const roots = new Map<string, PDFRef>()
  for (const annot of page.node.Annots()?.asArray() ?? []) {
    let ref = annot instanceof PDFRef ? annot : null
    let field = page.node.context.lookupMaybe(annot, PDFDict)
    if (field?.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue
    let up = field?.get(PDFName.of('Parent'))
    for (let steps = 0; up instanceof PDFRef && steps < DEEPEST_FIELD; steps += 1) {
      ref = up
      field = page.node.context.lookupMaybe(up, PDFDict)
      up = field?.get(PDFName.of('Parent'))
    }
    if (ref) roots.set(ref.toString(), ref)
  }
  return [...roots.values()]
}

/**
 * One page of a PDF as a PDF of its own, as it is (its size, its lines, its letters), and how many pages the whole one has. A layer that is off stays off: the page
 * and the list of layers are copied by one copier, so both speak of the same layer. A field somebody typed into (a name, a size) keeps its letters.
 */
export async function cutPage(bytes: Uint8Array, page: number): Promise<{ readonly body: Uint8Array | null; readonly of: number }> {
  try {
    const whole = await PDFDocument.load(bytes, { updateMetadata: false })
    const of = whole.getPageCount()
    if (page < 1 || page > of) return { body: null, of }
    const one = await PDFDocument.create({ updateMetadata: false })
    const copier = PDFObjectCopier.for(whole.context, one.context)
    const ref = copier.copy(whole.getPage(page - 1).ref)
    one.addPage(PDFPage.of(one.context.lookup(ref) as PDFPageLeaf, ref, one))
    for (const name of OF_ALL_PAGES) {
      const said = whole.catalog.get(PDFName.of(name))
      if (said) one.catalog.set(PDFName.of(name), copier.copy(said))
    }
    const form = whole.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
    if (form) {
      // What the fields are drawn with stands once in the form: their letters, and that the reader draws them. Of its fields only the ones of this page.
      const own = PDFDict.withContext(one.context)
      for (const [name, said] of form.entries()) if (!NOT_COPIED.includes(name.asString())) own.set(name, copier.copy(said))
      own.set(PDFName.of('Fields'), one.context.obj(fieldsOf(whole.getPage(page - 1)).map((field) => copier.copy(field))))
      one.catalog.set(PDFName.of('AcroForm'), own)
    }
    return { body: await one.save(), of }
  } catch {
    throw new PageNotCut('This PDF is locked or damaged.')
  }
}

/** Whether pages can be taken out of this PDF at all: a password on it, or a damaged file, says no. */
export const opensForCutting = async (bytes: Uint8Array): Promise<boolean> =>
  PDFDocument.load(bytes, { updateMetadata: false }).then(
    () => true,
    () => false,
  )
