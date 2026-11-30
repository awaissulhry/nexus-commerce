import { describe, expect, it } from 'vitest'
import { paperTexts, protectionWord, revisionWord, sheetFileName, sheetPaper, sheetPicturesOf, standardWord, type SheetFacts } from './paper'

/** owr-s4-5 step 3: the product sheet's rows, pure. Every name is made up. Written, not run (Owner rule: checks at the end). */
const suit: SheetFacts = {
  name: 'Race suit 2027, blue',
  code: 'RS-27-BLU',
  productType: 'SUIT',
  typeName: null,
  customerName: 'Rossi Moto',
  sizes: ['48', '50', '52'],
  madeToMeasure: false,
  materials: ['Kangaroo', 'Cowhide'],
  ppeCategory: 'CATEGORY_II',
  ppeStandard: 'EN 17092-2:2020',
  ppeClass: 'AA',
  released: 2,
  draft: 3,
  companyName: 'Seed Factory A',
}

describe('the product sheet (owr-s4-5 step 3, design prod.js prodSheetSvg)', () => {
  it('office: the code, every row in the design\'s order, the revision, the company in the foot', () => {
    const paper = sheetPaper(suit, 'office')
    expect(paper).toMatchObject({ title: 'Race suit 2027, blue', subtitle: 'RS-27-BLU · product sheet', front: 'Front', back: 'Back', noPicture: 'No picture', foot: 'Seed Factory A · no price on this page', fileName: 'Race-suit-2027-blue-product-sheet.pdf' })
    expect(paper.rows).toEqual([
      { label: 'Type', value: 'Race suit' },
      { label: 'Family', value: 'Made for Rossi Moto' },
      { label: 'Sizes', value: '48 · 50 · 52' },
      { label: 'Material', value: 'Kangaroo · Cowhide' },
      { label: 'Protection', value: 'CE class AA · EN 17092' },
      { label: 'Revision', value: 'Rev 2 released · Rev 3 draft' },
    ])
  })

  it('portal: no code, no revision; "Your design" or "The factory’s range"', () => {
    const paper = sheetPaper(suit, 'portal')
    expect(paper.subtitle).toBe('Product sheet')
    expect(paper.rows.map((row) => row.label)).toEqual(['Type', 'Family', 'Sizes', 'Material', 'Protection'])
    expect(paper.rows[1]).toEqual({ label: 'Family', value: 'Your design' })
    expect(JSON.stringify(paper)).not.toContain('RS-27-BLU')
    expect(sheetPaper({ ...suit, customerName: null }, 'portal').rows[1]!.value).toBe('The factory’s range')
    expect(sheetPaper({ ...suit, customerName: null }, 'office').rows[1]!.value).toBe('Our range')
  })

  it('a non-protective kind has no Protection row; its material is "Fabric" when none is named', () => {
    const hoodie = sheetPaper({ ...suit, productType: 'OTHER', typeName: 'Hoodie', ppeCategory: 'NOT_PPE', materials: [] }, 'office')
    expect(hoodie.rows.map((row) => row.label)).toEqual(['Type', 'Family', 'Sizes', 'Material', 'Revision'])
    expect(hoodie.rows[0]!.value).toBe('Hoodie')
    expect(hoodie.rows[3]!.value).toBe('Fabric')
    // A protective kind with no leather yet: "Not chosen yet".
    expect(sheetPaper({ ...suit, materials: [] }, 'office').rows[3]!.value).toBe('Not chosen yet')
    // Trousers made as PPE are protective too.
    expect(sheetPaper({ ...suit, productType: 'TROUSERS', ppeCategory: 'CATEGORY_II' }, 'office').rows.some((row) => row.label === 'Protection')).toBe(true)
  })

  it('sizes: made to measure, the range, or not chosen yet', () => {
    expect(sheetPaper({ ...suit, madeToMeasure: true, sizes: [] }, 'office').rows[2]!.value).toBe('Made to measure')
    expect(sheetPaper({ ...suit, sizes: [] }, 'office').rows[2]!.value).toBe('Not chosen yet')
  })

  it('the words of protection, revision and the file name', () => {
    expect(standardWord('EN 13594:2015')).toBe('EN 13594')
    expect(standardWord(null)).toBeNull()
    expect(protectionWord({ ppeClass: null, ppeStandard: 'EN 17092-2:2020' })).toBe('Not chosen yet')
    expect(protectionWord({ ppeClass: 'A', ppeStandard: null })).toBe('CE class A')
    expect(revisionWord({ released: null, draft: 1 })).toBe('Rev 1 draft')
    expect(revisionWord({ released: null, draft: null })).toBe('No revision yet')
    expect(sheetFileName('  Giacca «Touring» 2027 ')).toBe('Giacca-Touring-2027-product-sheet.pdf')
    expect(sheetFileName('***')).toBe('product-sheet.pdf')
    expect(sheetPaper({ ...suit, companyName: null }, 'office').foot).toBe('No price on this page')
  })

  it('never a price: no "€" and no figure with decimals on the page (the wall)', () => {
    for (const door of ['office', 'portal'] as const) {
      const texts = paperTexts(sheetPaper(suit, door))
      for (const text of texts) {
        expect(text).not.toContain('€')
        expect(text).not.toMatch(/\d+[.,]\d{2}\b/)
      }
    }
  })
})

// owr-s4-14b (look SP-4): the PDF drew "No picture" in both tiles while the page showed the front picture — the PDF took only pictures
// marked FRONT / BACK. ONE rule now for the page's preview and the PDF.
describe('the sheet\'s two pictures (sheetPicturesOf)', () => {
  const pic = (id: string, view: 'FRONT' | 'BACK' | 'DETAIL' | null, isMain = false) => ({ id, view, isMain })
  it('a picture of no view prints: the main one is the front, the next one of no view the back', () => {
    expect(sheetPicturesOf([pic('a', null), pic('b', null, true), pic('c', null)])).toEqual({ front: pic('b', null, true), back: pic('a', null) })
    expect(sheetPicturesOf([pic('a', null)])).toEqual({ front: pic('a', null), back: null })
  })
  it('the FRONT and BACK views win; a DETAIL picture is never on the sheet', () => {
    expect(sheetPicturesOf([pic('m', null, true), pic('f', 'FRONT'), pic('b', 'BACK')])).toEqual({ front: pic('f', 'FRONT'), back: pic('b', 'BACK') })
    expect(sheetPicturesOf([pic('d', 'DETAIL', true), pic('x', null)])).toEqual({ front: pic('x', null), back: null })
    expect(sheetPicturesOf([pic('d', 'DETAIL'), pic('b', 'BACK')])).toEqual({ front: null, back: pic('b', 'BACK') })
  })
  it('the front is never the back too; none: both null', () => {
    const one = pic('only', null, true)
    expect(sheetPicturesOf([one]).back).toBeNull()
    expect(sheetPicturesOf([])).toEqual({ front: null, back: null })
  })
  it('the page\'s preview and the PDF read the same rule', async () => {
    const { readFileSync } = await import('node:fs')
    const server = readFileSync(new URL('../../../../../apps/factory-api/src/modules/product/sheet/sheet.ts', import.meta.url), 'utf8')
    const web = readFileSync(new URL('../../../../../apps/factory-web/src/areas/products/styles/sheet/sheet-model.ts', import.meta.url), 'utf8')
    expect(server).toContain('sheetPicturesOf(ordered)')
    expect(server).not.toContain("view: { in: ['FRONT', 'BACK'] }")
    expect(web).toContain('sheetPicturesOf(')
  })
})
