import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFOperator, PDFString, PDFTextField, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { cutPage } from './cut-page'

const name = PDFName.of
/** Two pages (300 and 500 wide) that share a layer that is off: on paper nobody sees it. */
async function layered(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const off = pdf.context.register(pdf.context.obj({ Type: 'OCG' }))
  for (const width of [300, 500]) {
    const page = pdf.addPage([width, 400])
    page.drawText(`Test page ${width}`, { size: 12 })
    page.node.normalizedEntries().Resources.set(name('Properties'), pdf.context.obj({ Old: off }))
    page.pushOperators(PDFOperator.of('BDC' as never, [name('OC'), name('Old')]))
    page.drawRectangle({ x: 10, y: 10, width: 50, height: 50 })
    page.pushOperators(PDFOperator.of('EMC' as never))
  }
  pdf.catalog.set(name('OCProperties'), pdf.context.obj({ OCGs: [off], D: { OFF: [off] } }))
  return pdf.save()
}

describe('one page taken out of a drawing', () => {
  it('is that page alone, as large as it was', async () => {
    const { body, of } = await cutPage(await layered(), 2)
    expect(of).toBe(2)
    const one = await PDFDocument.load(body!)
    expect(one.getPages().map((page) => page.getSize())).toEqual([{ width: 500, height: 400 }])
  })
  it('a layer that is off stays off: the page and the list of layers speak of the same one', async () => {
    const one = await PDFDocument.load((await cutPage(await layered(), 2)).body!)
    const layers = one.catalog.lookup(name('OCProperties'), PDFDict)
    const off = layers.lookup(name('D'), PDFDict).lookup(name('OFF'), PDFArray).get(0)
    const used = one.getPage(0).node.Resources()!.lookup(name('Properties'), PDFDict).get(name('Old'))
    expect(used).toBeDefined()
    expect(used).toBe(off)
  })
  it('what somebody typed into a field keeps the letters it is drawn with', async () => {
    const pdf = await PDFDocument.create()
    const form = pdf.getForm()
    for (const [index, said] of ['Made-up 46', 'Made-up 52'].entries()) {
      const field = form.createTextField(`size.${index + 1}`)
      field.addToPage(pdf.addPage([300, 400]), { x: 20, y: 300, width: 200, height: 30 })
      field.setText(said)
    }
    // The reader draws them itself, with the letters the form names: no picture of the field is in the file.
    const letters = await pdf.embedFont(StandardFonts.Helvetica)
    form.acroForm.dict.set(name('NeedAppearances'), PDFBool.True)
    form.acroForm.dict.set(name('DA'), PDFString.of('/Helv 12 Tf 0 g'))
    form.acroForm.dict.set(name('DR'), pdf.context.obj({ Font: { Helv: letters.ref } }))
    for (const field of form.getFields()) for (const widget of field.acroField.getWidgets()) widget.dict.delete(name('AP'))
    const one = await PDFDocument.load((await cutPage(await pdf.save({ updateFieldAppearances: false }), 2)).body!)
    const own = one.catalog.lookup(name('AcroForm'), PDFDict)
    expect(own.lookup(name('NeedAppearances'))).toBe(PDFBool.True)
    expect(own.lookup(name('DR'), PDFDict).lookup(name('Font'), PDFDict).lookup(name('Helv'), PDFDict).get(name('BaseFont'))).toBe(name('Helvetica'))
    expect(own.get(name('DA'))?.toString()).toBe('(/Helv 12 Tf 0 g)')
    expect(one.getForm().getFields().filter((field) => field instanceof PDFTextField).map((field) => (field as PDFTextField).getText())).toContain('Made-up 52')
    expect(one.getPages()).toHaveLength(1)
  })
  /** One page with one typed field, and above it so many fields; `ring`: the last one stands under the first again. */
  async function fieldUnder(depth: number, ring: boolean): Promise<Uint8Array> {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([300, 400])
    const above = Array.from({ length: depth }, () => pdf.context.register(pdf.context.obj({ T: 'made-up' })))
    above.forEach((ref, index) => { const up = above[index + 1] ?? (ring ? above[0] : undefined); if (up) pdf.context.lookup(ref, PDFDict).set(name('Parent'), up) })
    page.node.set(name('Annots'), pdf.context.obj([pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [10, 10, 90, 40], Parent: above[0]! }))]))
    pdf.catalog.set(name('AcroForm'), pdf.context.obj({ Fields: [above[0]!] }))
    return pdf.save()
  }
  it('a damaged form ends: a field that is its own grandparent is cut all the same, and one without an end upwards holds nobody', async () => {
    // Without a limit on the way up this case never ends, and in the server nobody else is served: a test that hangs here says that.
    const { body, of } = await cutPage(await fieldUnder(2, true), 1)
    expect(of).toBe(1)
    expect((await PDFDocument.load(body!)).getPages().map((one) => one.getWidth())).toEqual([300])
    const long = await cutPage(await fieldUnder(5_000, false), 1).then(() => 'cut', (error: Error) => error.message)
    expect(long === 'cut' || long.includes('locked or damaged'), long).toBe(true)
  })
  it('a page that is not there gives none; a damaged file is refused in words', async () => {
    expect(await cutPage(await layered(), 3)).toEqual({ body: null, of: 2 })
    await expect(cutPage(new TextEncoder().encode('%PDF-1.7 nothing'), 1)).rejects.toThrow('locked or damaged')
  })
})
