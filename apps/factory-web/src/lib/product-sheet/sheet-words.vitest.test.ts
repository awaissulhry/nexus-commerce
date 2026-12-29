import { describe, expect, it } from 'vitest'
import { sheetFactsOf, sheetPaper, type SheetFacts } from '@nexus/factory-domain/product/sheet/paper'
import { CATALOGUE } from '../i18n/messages'
import { sheetFootOf, sheetRowsOf, type SheetValue, type SheetWords } from './sheet-words'

/** The product's page and its paper (the PDF) are one sheet: in each language they say the same words. Every name is made up. */
const suit: SheetFacts = {
  name: 'Seed race suit',
  code: 'SEED-SUIT-01',
  productType: 'SUIT',
  typeName: null,
  customerName: 'Seed Brand',
  sizes: ['48', '50'],
  madeToMeasure: false,
  materials: ['Seed kangaroo'],
  ppeCategory: 'CATEGORY_II',
  ppeStandard: 'EN 17092-2:2020',
  ppeClass: 'AA',
  released: 1,
  draft: 2,
  companyName: 'Seed Factory',
}
const CASES: readonly SheetFacts[] = [
  suit,
  { ...suit, customerName: null, sizes: ['ONE'], materials: [], ppeClass: null, released: null, draft: null },
  { ...suit, sizes: [], madeToMeasure: true, productType: 'JACKET', released: null },
  { ...suit, sizes: [], productType: 'GLOVES', companyName: null },
  { ...suit, productType: 'TROUSERS' },
  { ...suit, productType: 'VEST' },
  { ...suit, productType: 'OTHER' },
]

describe.each(['it', 'en'] as const)('the sheet of the page and of the PDF, in %s', (language) => {
  const say = ({ key, params }: SheetWords): string => {
    const text = CATALOGUE[language].products?.[key] ?? CATALOGUE[language]['products-overview']?.[key]
    if (text === undefined) throw new Error(`no words for ${key}`)
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name]))
  }
  const value = (given: SheetValue): string => ('all' in given ? given.all.map((one) => ('text' in one ? one.text : say(one))).join(' · ') : 'text' in given ? given.text : say(given))

  it.each(['office', 'portal'] as const)('%s: each row, the foot and the words of the pictures', (door) => {
    for (const facts of CASES) {
      const paper = sheetPaper(facts, door, language)
      expect(sheetRowsOf(sheetFactsOf(facts, door)).map((row) => ({ label: say({ key: row.label }), value: value(row.value) }))).toEqual(paper.rows)
      expect(say(sheetFootOf(facts.companyName))).toBe(paper.foot)
      expect([say({ key: 'sheet.front' }), say({ key: 'sheet.back' }), say({ key: 'sheet.noPicture' })]).toEqual([paper.front, paper.back, paper.noPicture])
    }
    expect(say({ key: 'sheet.subtitle', params: { code: suit.code } })).toBe(sheetPaper(suit, 'office', language).subtitle)
  })
})
