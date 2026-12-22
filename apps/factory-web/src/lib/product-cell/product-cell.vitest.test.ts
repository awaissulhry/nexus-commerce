import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import type { Locale } from '../i18n/locales'
import { faceWords, kindKeyOf, newProductHeld, productFaceOf, productOptionsOf, productsSummaryOf, PRODUCT_TYPES, type ProductChoice, type ProductType } from './model'
import { ProductCell } from './view/ProductCell'

const words = (locale: Locale, reader: 'office' | 'outside') => createTranslator(locale, catalogueFor(locale, 'product-cell', reader))
const kinds = (locale: Locale) => {
  const products = createTranslator(locale, catalogueFor(locale, 'products', 'outside'))
  return (type: ProductType) => products(kindKeyOf(type)!)
}

const CHOICES: ProductChoice[] = [
  { id: 'tag', name: 'Suit tag · woven', kind: 'OTHER', kindName: 'Suit tag', own: false },
  { id: 's27', name: 'Race suit No. 27', code: 'SEED-27', kind: 'SUIT', own: true },
  { id: 's3', name: 'Race suit No. 3', kind: 'SUIT', own: true },
  { id: 'tee', name: 'T-shirt tag · printed', kind: 'OTHER', own: false },
]

describe('the product list in the cell (N5, N13)', () => {
  it('groups: Your designs first, then the factory’s range; each with its kind; A → Z inside a group', () => {
    const options = productOptionsOf(CHOICES, words('en', 'outside'), kinds('en'))
    expect(options.map((option) => [option.group, option.label, option.sub])).toEqual([
      ['Your designs', 'Race suit No. 27', 'Race suit'],
      ['Your designs', 'Race suit No. 3', 'Race suit'],
      ['The factory’s range', 'Suit tag · woven', 'Suit tag'], // the factory's own name of the kind
      ['The factory’s range', 'T-shirt tag · printed', undefined], // "Other" says nothing of a product: no second word
    ])
    expect(options[0]!.searchText).toBe('SEED-27')
  })
  it('the office reads the customer’s designs; Italian too', () => {
    expect(productOptionsOf(CHOICES, words('en', 'office'), kinds('en'))[0]!.group).toBe('The customer’s designs')
    expect(productOptionsOf(CHOICES, words('it', 'outside'), kinds('it')).map((option) => option.group)).toEqual(['I vostri modelli', 'I vostri modelli', 'La gamma della fabbrica', 'La gamma della fabbrica'])
  })
  it('every factory kind has its word in both languages', () => {
    for (const locale of ['en', 'it'] as const) for (const type of PRODUCT_TYPES) expect(kinds(locale)(type)).not.toContain('productType.')
  })
})

describe('the cell: picture + name + kind, else Other + the words', () => {
  it('a product: its name over whose and its kind', () => {
    const face = productFaceOf({ product: { name: 'Race suit No. 27', type: 'SUIT', own: true } })
    expect(faceWords(face, words('en', 'outside'), kinds('en'))).toEqual({ name: 'Race suit No. 27', sub: 'Your design · Race suit' })
  })
  it('the office reads whose design it is: "Race suit · Seed Racing"; the factory’s range as the customer does', () => {
    const own = productFaceOf({ product: { name: 'Race suit No. 27', type: 'SUIT', own: true } })
    expect(faceWords(own, words('en', 'office'), kinds('en'), 'Seed Racing')).toEqual({ name: 'Race suit No. 27', sub: 'Race suit · Seed Racing' })
    const range = { kind: 'product', name: 'Team T-shirt 2027', type: 'OTHER', kindName: 'T-shirt', own: false, picture: null } as const
    expect(faceWords(range, words('en', 'outside'), kinds('en')).sub).toBe('Factory range · T-shirt')
  })
  it('the customer’s own words: Other', () => {
    const face = productFaceOf({ words: ' Cardboard tags 5 × 9 cm ' })
    expect(face).toEqual({ kind: 'other', words: 'Cardboard tags 5 × 9 cm', type: null, picture: null })
    expect(faceWords(face, words('en', 'outside'), kinds('en')).sub).toBe('Your words')
  })
  it('the "Other" tag keeps its word in a narrow column: the name beside it gives way', () => {
    expect(readFileSync(new URL('./product-cell.css', import.meta.url), 'utf8')).toMatch(/\.fw-prc-name > \.nds-tag \{\n {2}flex: none;\n\}/)
  })
  it('G9: the picture is a button only where the host opens it large; it says whose picture it is', () => {
    const face = productFaceOf({ product: { name: 'Race suit No. 27', type: 'SUIT', own: true } })
    const drawn = (onPicture?: () => void) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['product-cell', 'products']) }, createElement(ProductCell, { face, onPicture })))
    expect(drawn(() => undefined)).toContain('aria-label="The picture of Race suit No. 27, large"')
    expect(drawn()).not.toContain('<button')
  })
  it('nothing yet', () => {
    expect(productFaceOf({ words: '  ' })).toEqual({ kind: 'none' })
  })
  it('the orders sheet’s order row: "Race suit No. 27 +2 more" (was "Not decided · Cowhide leather")', () => {
    const t = createTranslator('en', catalogueFor('en', 'product-cell', 'office'))
    expect(productsSummaryOf(['Race suit No. 27', 'Team T-shirt 2027', 'Race suit No. 27', 'Cardboard tags'], t)).toEqual({ first: 'Race suit No. 27', more: '+2 more' })
    expect(productsSummaryOf(['Race suit No. 27'], t)).toEqual({ first: 'Race suit No. 27', more: null })
    expect(productsSummaryOf([], t)).toBeNull()
  })
  it('New…: a name and a kind are enough', () => {
    expect(newProductHeld({ name: '', kindId: 'k1' })).toBe('new.needName')
    expect(newProductHeld({ name: 'Club hoodie 2027', kindId: '' })).toBe('new.needKind')
    expect(newProductHeld({ name: 'Club hoodie 2027', kindId: 'k1' })).toBeNull()
  })
})
