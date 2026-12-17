import { describe, expect, it } from 'vitest'
import { looksPriced, nameWords } from './priced-name'

// s3-files (contract § 6): an office upload named like a price paper is born priced, on the safe side.
describe('priced by its name', () => {
  it('finds every word of the list, in either language, in any case, plural or compound', () => {
    for (const name of [
      'listino.pdf',
      'Listino prezzi 2026.xlsx',
      'listino_prezzi.pdf',
      'PriceList-2026.pdf',
      'prices.csv',
      'Our price.pdf',
      'Prezzo finale.docx',
      'offerta 12.pdf',
      'Offerte autunno.pdf',
      'quote-1043.pdf',
      'Quotation_Seed.pdf',
      'quotazione.pdf',
      'INVOICE 2026-11.pdf',
      'proforma-invoice.pdf',
      'Fattura 144.xml',
      'fatture Q3.zip',
      'Proforma.pdf',
      'preventivo_giacca.pdf',
      'Preventivi.pdf',
      'C:\\tmp\\listino.pdf',
      'Prézzi.pdf',
    ]) {
      expect(looksPriced(name), name).toBe(true)
    }
  })

  it('leaves the rest unpriced (the extension alone never counts)', () => {
    for (const name of ['logo.png', 'Front design v3.ai', 'measurements Rossi.pdf', 'listing photos.pdf', 'tech pack.zip', 'price', 'IMG_2041.HEIC', 'cover.pricelist']) {
      // "price" alone is a stem-only name with no extension: it IS priced; the others are not.
      expect(looksPriced(name), name).toBe(name === 'price')
    }
  })

  it('splits a name into its words', () => {
    expect(nameWords('PriceList_2026-final.v2.pdf')).toEqual(['price', 'list', 'final', 'v'])
    expect(nameWords('.hidden')).toEqual(['hidden'])
    expect(nameWords('')).toEqual([])
  })
})
