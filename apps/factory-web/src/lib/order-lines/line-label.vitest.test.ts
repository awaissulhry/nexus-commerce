import { describe, expect, it } from 'vitest'
import { PRODUCT_TYPES, type ProductType } from '@nexus/factory-domain/product/styles/rules'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE } from '../i18n/messages'
import { kindWordsFor, lineLabelOf, lineLabelsOf, type LabelLine } from './line-label'

/**
 * owr-a-f15b (F15 W10; prototype rec.js:61 `lineLabel = (it, i) => KIND_WORD[it.kind] + ' ' + (i + 1)`) — THE name of an order's line:
 * its kind word (the products' type rule, the `products` catalogue's words) and its place among the order's goods lines.
 */

const en = kindWordsFor('en', 'office')
const it_ = kindWordsFor('it', 'office')
const goods = (id: string, seq: number, productType: ProductType | null): LabelLine => ({ id, seq, kind: 'SIZE_GRID', feeKind: null, style: productType ? { productType } : null })

describe('owr-a-f15b: a line\'s label (P rec.js:61 lineLabel)', () => {
  it('the kind word and the line\'s place among the goods lines, 1-based, in seq order; a fee never counts and has none', () => {
    const lines: LabelLine[] = [
      goods('jacket', 30, 'JACKET'),
      { id: 'fee', seq: 5, kind: 'FEE', feeKind: 'DEVELOPMENT', style: { productType: 'SUIT' } },
      goods('suit', 10, 'SUIT'),
      { id: 'charge', seq: 15, kind: 'SIZE_GRID', feeKind: 'CHARGE', style: { productType: 'SUIT' } },
      goods('gloves', 20, 'GLOVES'),
    ]
    expect([...lineLabelsOf(lines, en)]).toEqual([
      ['suit', 'Race suit 1'],
      ['gloves', 'Gloves 2'],
      ['jacket', 'Jacket 3'],
    ])
    expect(lineLabelOf(lines, 'jacket', en)).toBe('Jacket 3')
    expect(lineLabelOf(lines, 'fee', en)).toBeNull()
    expect(lineLabelOf(lines, 'charge', en)).toBeNull()
    expect(lineLabelOf(lines, 'not-on-the-order', en)).toBeNull()
  })

  it('in the page\'s language: the products catalogue\'s kind words (Tuta, Guanti, Giacca)', () => {
    const lines = [goods('a', 1, 'SUIT'), goods('b', 2, 'GLOVES'), goods('c', 3, 'JACKET'), goods('d', 4, 'TROUSERS'), goods('e', 5, 'VEST'), goods('f', 6, 'OTHER')]
    expect([...lineLabelsOf(lines, it_).values()]).toEqual(['Tuta 1', 'Guanti 2', 'Giacca 3', 'Pantaloni 4', 'Gilet 5', 'Altro 6'])
    expect([...lineLabelsOf(lines, en).values()]).toEqual(['Race suit 1', 'Gloves 2', 'Jacket 3', 'Trousers 4', 'Vest 5', 'Other 6'])
  })

  it('a line whose kind is not known (an older answer, a line in words) has no label, and still holds its place', () => {
    const lines = [goods('words', 1, null), { id: 'old', seq: 2, style: { productType: undefined } }, goods('suit', 3, 'SUIT')]
    expect([...lineLabelsOf(lines, en)]).toEqual([['suit', 'Race suit 3']])
  })

  it('the orders sheet\'s piece lines (product.productType; no fee among them) read the same rule', () => {
    const lines: LabelLine[] = [
      { id: 'l1', seq: 1, kind: 'CATALOGUE', product: { productType: 'SUIT' } },
      { id: 'l2', seq: 2, kind: 'DESCRIBED', product: null },
      { id: 'l3', seq: 3, kind: 'CATALOGUE', product: { productType: 'SUIT' } },
    ]
    expect([...lineLabelsOf(lines, en)]).toEqual([
      ['l1', 'Race suit 1'],
      ['l3', 'Race suit 3'],
    ])
  })

  it('a product of no kind of ours is called by its own name, once it is picked; before that it keeps "Other"', () => {
    const line = (id: string, seq: number, name: string | null) => ({ id, seq, kind: 'SIZE_GRID', style: { productType: 'OTHER' as const, name } })
    expect([...lineLabelsOf([line('a', 1, 'Team T-shirt'), line('b', 2, null)], en).values()]).toEqual(['Team T-shirt 1', 'Other 2'])
  })

  it('every kind has its word in every language (the products catalogue; no word of its own here)', () => {
    for (const locale of LOCALES) for (const kind of PRODUCT_TYPES) expect(CATALOGUE[locale]['products']?.[`productType.${kind}`], `${locale} ${kind}`).toBeTruthy()
  })
})
