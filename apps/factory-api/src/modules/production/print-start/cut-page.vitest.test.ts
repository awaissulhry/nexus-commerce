import { PDFArray, PDFDict, PDFDocument, PDFName, PDFOperator } from 'pdf-lib'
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
  it('a page that is not there gives none; a damaged file is refused in words', async () => {
    expect(await cutPage(await layered(), 3)).toEqual({ body: null, of: 2 })
    await expect(cutPage(new TextEncoder().encode('%PDF-1.7 nothing'), 1)).rejects.toThrow('locked or damaged')
  })
})
