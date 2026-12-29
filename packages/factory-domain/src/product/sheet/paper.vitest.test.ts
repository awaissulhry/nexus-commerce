import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { englishPart, isOneSize, lacksLeather, mainMaterialNamesOf, paperTexts, sheetFactsOf, sheetFileName, sheetPaper, sheetPicturesOf, standardWord, typeWordOf, type SheetFacts } from './paper'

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
      { label: 'Version', value: 'Version 2 released · Version 3 draft' },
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

  it('in Italian every word is Italian; the names, the sizes and the standard stay as they are', () => {
    const paper = sheetPaper(suit, 'office', 'it')
    expect(paper).toMatchObject({ language: 'it', kind: 'Scheda prodotto', title: 'Race suit 2027, blue', subtitle: 'RS-27-BLU · scheda prodotto', front: 'Davanti', back: 'Dietro', noPicture: 'Nessuna immagine', foot: 'Seed Factory A · nessun prezzo in questa pagina' })
    expect(paper.rows).toEqual([
      { label: 'Tipo', value: 'Tuta' },
      { label: 'Famiglia', value: 'Fatto per Rossi Moto' },
      { label: 'Taglie', value: '48 · 50 · 52' },
      { label: 'Materiale', value: 'Kangaroo · Cowhide' },
      { label: 'Protezione', value: 'Classe CE AA · EN 17092' },
      { label: 'Versione', value: 'Versione 2 rilasciata · Versione 3 bozza' },
    ])
    expect(sheetPaper({ ...suit, companyName: null }, 'portal', 'it')).toMatchObject({ subtitle: 'Scheda prodotto', foot: 'Nessun prezzo in questa pagina' })
    // No language given: English, as the paper was.
    expect(sheetPaper(suit, 'office')).toEqual(sheetPaper(suit, 'office', 'en'))
  })

  it('a non-protective kind has no Protection row; its material is "Not chosen yet" when none is named, never a guess', () => {
    const hoodie = sheetPaper({ ...suit, productType: 'OTHER', typeName: 'Hoodie', ppeCategory: 'NOT_PPE', materials: [] }, 'office')
    expect(hoodie.rows.map((row) => row.label)).toEqual(['Type', 'Family', 'Sizes', 'Material', 'Version'])
    expect(hoodie.rows[0]!.value).toBe('Hoodie')
    expect(hoodie.rows[3]!.value).toBe('Not chosen yet')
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
    const row = (facts: Partial<SheetFacts>, label: string) => sheetPaper({ ...suit, ...facts }, 'office').rows.find((entry) => entry.label === label)!.value
    expect(row({ ppeClass: null, ppeStandard: 'EN 17092-2:2020' }, 'Protection')).toBe('Not chosen yet')
    expect(row({ ppeClass: 'A', ppeStandard: null }, 'Protection')).toBe('CE class A')
    expect(row({ released: null, draft: 1 }, 'Version')).toBe('Version 1 draft')
    expect(row({ released: null, draft: null }, 'Version')).toBe('No version yet')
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

// owr-s4-15b (look round 3 SP-4, SP-7 / W80, C4): ONE facts function for the page and the PDF, ONE main material, ONE type word.
describe('owr-s4-15b — one paper, one main material, one type word', () => {
  it('SP-4: the PDF says the facts function\'s parts in English — the page says the SAME parts (web sheet-model)', () => {
    const facts = sheetFactsOf(suit, 'office')
    expect(facts.map((fact) => fact.label)).toEqual(['type', 'family', 'sizes', 'material', 'protection', 'revision'])
    expect(facts.find((fact) => fact.label === 'protection')!.parts).toEqual([{ word: 'ceClass', ppeClass: 'AA' }, { text: 'EN 17092' }])
    expect(facts.find((fact) => fact.label === 'revision')!.parts).toEqual([{ word: 'released', revision: 2 }, { word: 'draft', revision: 3 }])
    expect(sheetPaper(suit, 'office').rows.map((row) => row.value)).toEqual(facts.map((fact) => fact.parts.map(englishPart).join(' · ')))
    // design prod.js:142: "CE class AA · EN 17092" — the standard without its part and edition, on the page as in the PDF.
    expect(facts.find((fact) => fact.label === 'protection')!.parts.map(englishPart).join(' · ')).toBe('CE class AA · EN 17092')
    const web = readSource('../../../../../apps/factory-web/src/areas/products/styles/sheet/sheet-model.ts')
    expect(web).toContain('sheetFactsOf(')
  })
  it('C4: the type word — the product type\'s name, else the kind (list, Overview, sheet, PDF, Tech pack cover alike)', () => {
    expect(typeWordOf({ productType: 'OTHER', typeName: 'Molded part' })).toEqual({ text: 'Molded part' })
    expect(typeWordOf({ productType: 'JACKET', typeName: null })).toEqual({ word: 'kind', kind: 'JACKET' })
    expect(typeWordOf({ productType: 'JACKET', typeName: '  ' })).toEqual({ word: 'kind', kind: 'JACKET' })
    expect(englishPart(typeWordOf({ productType: 'SUIT', typeName: null }))).toBe('Race suit')
  })
  it('C4: one size is "One size" on the paper (design prod.js:243), never the scale\'s code "ONE"', () => {
    expect(sheetPaper({ ...suit, sizes: ['ONE'] }, 'office').rows[2]!.value).toBe('One size')
    expect(sheetFactsOf({ ...suit, sizes: ['OS'] }, 'office')[2]!.parts).toEqual([{ word: 'oneSize' }])
    expect(sheetPaper({ ...suit, sizes: ['52'] }, 'office').rows[2]!.value).toBe('52')
    expect(isOneSize(' One size ')).toBe(true)
    expect(isOneSize('ONE-2')).toBe(false)
  })
  it('SP-7 / W80: the main material — the leathers, else the main line, else the leather lines of the list; each once', () => {
    const line = (name: string, kind: string, isMain = false) => ({ name, kind, isMain })
    expect(mainMaterialNamesOf([{ name: 'Kangaroo' }, { name: 'Cowhide' }], [line('Seed cowhide 1.2 mm', 'LEATHER', true)])).toEqual(['Kangaroo', 'Cowhide'])
    expect(mainMaterialNamesOf([], [line('Mesh lining', 'FABRIC'), line('Cordura 500D', 'FABRIC', true)])).toEqual(['Cordura 500D'])
    // the seed's jacket: a leather line that is not marked main — it names the product's leather
    expect(mainMaterialNamesOf([], [line('Seed cowhide 1.2 mm', 'LEATHER'), line('Mesh lining', 'FABRIC'), line('Seed cowhide 1.2 mm', 'LEATHER')])).toEqual(['Seed cowhide 1.2 mm'])
    expect(mainMaterialNamesOf([{ name: ' ' }], [line('Mesh lining', 'FABRIC'), line('Protector', 'COMPONENT')])).toEqual([])
  })
  it('SP-7: the leather check — a protective product with no main material; a hoodie never', () => {
    expect(lacksLeather({ productType: 'JACKET', ppeCategory: 'CATEGORY_II' }, [])).toBe(true)
    expect(lacksLeather({ productType: 'GLOVES', ppeCategory: null }, [])).toBe(true)
    expect(lacksLeather({ productType: 'JACKET', ppeCategory: 'CATEGORY_II' }, ['Seed cowhide 1.2 mm'])).toBe(false)
    expect(lacksLeather({ productType: 'OTHER', ppeCategory: 'NOT_PPE' }, [])).toBe(false)
    // the same test that makes the sheet say "Not chosen yet" (not "Fabric")
    expect(sheetPaper({ ...suit, materials: [] }, 'office').rows[3]!.value).toBe('Not chosen yet')
  })
  it('the server reads ONE rule: the gate, the sheet and the leathers read call it', () => {
    const leathers = readSource('../../../../../apps/factory-api/src/modules/product/leathers/leathers.ts')
    const facts = readSource('../../../../../apps/factory-api/src/modules/product/release/facts.ts')
    const sheet = readSource('../../../../../apps/factory-api/src/modules/product/sheet/sheet.ts')
    expect(leathers).toContain('mainMaterialNamesOf(')
    expect(facts).toContain('mainMaterialOf(db, style.id, revision.id)')
    expect(sheet).toContain('mainMaterialOf(db, styleId, revisionId)')
  })
})

function readSource(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}
