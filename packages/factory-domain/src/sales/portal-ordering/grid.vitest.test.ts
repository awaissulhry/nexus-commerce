import { describe, expect, it } from 'vitest'
import { gridRowKind, gridRowSizes, lineLayoutOf, lineLayoutProblems, lineShipToOf, lineShipToProblems, repeatedKeys, rowHasValue, ROW_KEY_PATTERN, sizesAfter, type GridRowFacts, type RowValueFacts } from './grid'

const STYLE = '11111111-1111-4111-8111-111111111111'
const COLOUR = '22222222-2222-4222-8222-222222222222'
const facts = (over: Partial<GridRowFacts> = {}): GridRowFacts => ({ styleId: STYLE, colourwayId: COLOUR, size: '48', pieces: 2, madeToMeasure: false, offered: ['46', '48', '50'], words: false, byPerson: false, ...over })

describe('s2-grid: one row = one product in ONE size (the Owner, O3)', () => {
  it('a product and colour of the catalogue in a size of its scale, with its pieces, is a catalogue line', () => {
    expect(gridRowKind(facts())).toEqual({ ok: true, kind: 'CATALOGUE' })
  })
  it('the customer’s own size words make a described line (never refused)', () => {
    expect(gridRowKind(facts({ size: '54 long' }))).toEqual({ ok: true, kind: 'DESCRIBED' })
  })
  it('words alone ("Other") are a described line', () => {
    expect(gridRowKind(facts({ styleId: null, colourwayId: null, size: null, pieces: 300, offered: [] }))).toEqual({ ok: true, kind: 'DESCRIBED' })
  })
  it('pieces with no size yet are a described line (its total); a catalogue line asked so is refused in words', () => {
    expect(gridRowKind(facts({ size: null }))).toEqual({ ok: true, kind: 'DESCRIBED' })
    expect(gridRowKind(facts({ size: null, asked: 'CATALOGUE' }))).toEqual({ ok: false, refusal: 'PIECES_NEED_SIZE' })
  })
  it('a size needs its pieces (a line keeps a size only with 1 piece or more)', () => {
    expect(gridRowKind(facts({ pieces: null }))).toEqual({ ok: false, refusal: 'SIZE_NEEDS_PIECES' })
  })
  it('"Made to measure" in the Size cell is a made-to-measure line: its pieces are its people', () => {
    expect(gridRowKind(facts({ madeToMeasure: true, size: null, pieces: null }))).toEqual({ ok: true, kind: 'MADE_TO_MEASURE' })
    expect(gridRowKind(facts({ madeToMeasure: true, size: null, pieces: 3 }))).toEqual({ ok: false, refusal: 'MTM_PIECES' })
  })
  it('the kind follows the row both ways as its cells fill (product, colour, then size and pieces)', () => {
    expect(gridRowKind(facts({ colourwayId: null, size: null, pieces: null }))).toEqual({ ok: true, kind: 'DESCRIBED' })
    expect(gridRowKind(facts())).toEqual({ ok: true, kind: 'CATALOGUE' })
    expect(gridRowKind(facts({ size: 'XXL custom' }))).toEqual({ ok: true, kind: 'DESCRIBED' })
  })
  it('a row with its own words, or by person, is described even in a size of the scale', () => {
    expect(gridRowKind(facts({ words: true }))).toEqual({ ok: true, kind: 'DESCRIBED' })
    expect(gridRowKind(facts({ byPerson: true }))).toEqual({ ok: true, kind: 'DESCRIBED' })
  })
  it('a product not sold to the customer (no scale known) is described, or refused when asked as catalogue', () => {
    expect(gridRowKind(facts({ offered: [] }))).toEqual({ ok: true, kind: 'DESCRIBED' })
    expect(gridRowKind(facts({ offered: [], asked: 'CATALOGUE' }))).toEqual({ ok: false, refusal: 'NOT_FROM_CATALOGUE' })
  })
  it('the line keeps its ONE size with the pieces as its quantity; a described line’s total is its pieces', () => {
    expect(gridRowSizes('CATALOGUE', '48', 2)).toEqual({ sizes: [{ size: '48', quantity: 2 }], quantity: null })
    expect(gridRowSizes('DESCRIBED', '54 long', 3)).toEqual({ sizes: [{ size: '54 long', quantity: 3 }], quantity: 3 })
    expect(gridRowSizes('DESCRIBED', null, 300)).toEqual({ sizes: [], quantity: 300 })
    expect(gridRowSizes('MADE_TO_MEASURE', null, null)).toEqual({ sizes: [], quantity: null })
  })
  it('an old line with several sizes changes only the size its row stands for', () => {
    const old = [{ size: '48', quantity: 2 }, { size: '50', quantity: 3 }]
    expect(sizesAfter(old, null, '48', 4)).toBe('NAME_THE_SIZE')
    expect(sizesAfter(old, '48', '48', 4)).toEqual([{ size: '50', quantity: 3 }, { size: '48', quantity: 4 }])
    expect(sizesAfter([{ size: '48', quantity: 2 }], null, '50', 1)).toEqual([{ size: '50', quantity: 1 }])
  })
})

describe('s2-grid: the row key and the batch', () => {
  it('a row key is letters, digits, - and _ (1 to 64), as the database checks', () => {
    expect(ROW_KEY_PATTERN.test('row-1_a')).toBe(true)
    expect(ROW_KEY_PATTERN.test('')).toBe(false)
    expect(ROW_KEY_PATTERN.test('a b')).toBe(false)
    expect(ROW_KEY_PATTERN.test('x'.repeat(65))).toBe(false)
  })
  it('names a key given twice in one write', () => {
    expect(repeatedKeys(['a', 'b', 'a', 'c', 'b'])).toEqual(['a', 'b'])
  })
})

describe('s2-grid: a row with no value is never sent (N3)', () => {
  const empty: RowValueFacts = { styleId: null, colourwayId: null, description: null, colourText: null, garmentType: null, quantity: null, sizes: 0, note: null, choices: null, materialValueId: null, brandUnitPrice: null, handUnitPrice: null, shipTo: null, shipToAddressId: null, sourceOrderLineId: null, files: 0, ownValues: 0, people: 0 }
  it('an empty line has none', () => expect(rowHasValue(empty)).toBe(false))
  it('any cell, a file, an own value or a person is a value', () => {
    expect(rowHasValue({ ...empty, note: 'x' })).toBe(true)
    expect(rowHasValue({ ...empty, files: 1 })).toBe(true)
    expect(rowHasValue({ ...empty, ownValues: 1 })).toBe(true)
    expect(rowHasValue({ ...empty, people: 1 })).toBe(true)
    expect(rowHasValue({ ...empty, brandUnitPrice: '0.00' })).toBe(true)
    expect(rowHasValue({ ...empty, shipTo: { line1: 'Via Roma 1' } })).toBe(true)
  })
})

describe('s2-grid: the layout (hidden, order, labels — one label map)', () => {
  it('takes built-in and own column keys, each once, and labels of 1 to 40', () => {
    expect(lineLayoutProblems({ hidden: ['note'], order: ['product', 'own:33333333-3333-4333-8333-333333333333'], labels: { product: 'Model', 'own:33333333-3333-4333-8333-333333333333': 'Rider' } })).toEqual([])
    expect(lineLayoutProblems({ hidden: ['note', 'note'] })).toEqual(['Name each column once in hidden.'])
    expect(lineLayoutProblems({ order: ['Product'] })).toEqual(['A column in order is a column\'s key.'])
    expect(lineLayoutProblems({ labels: { product: ' x' } })).toHaveLength(1)
    expect(lineLayoutProblems({ labels: { product: 'x'.repeat(41) } })).toHaveLength(1)
  })
  it('keeps nothing empty', () => {
    expect(lineLayoutOf({ hidden: [], order: [], labels: {} })).toBeNull()
    expect(lineLayoutOf({ hidden: ['note'], labels: { size: 'Taglia', product: 'Modello' } })).toEqual({ hidden: ['note'], labels: { product: 'Modello', size: 'Taglia' } })
  })
})

describe('s2-grid: a line’s own delivery address (the order’s shipTo shape)', () => {
  it('needs street, postal code, city and a two-letter country', () => {
    expect(lineShipToProblems({ line1: 'Via Roma 1', postalCode: '20100', city: 'Milano', country: 'IT' })).toEqual([])
    expect(lineShipToProblems({ line1: ' ', postalCode: '20100', city: 'Milano', country: 'Italy' })).toHaveLength(2)
  })
  it('is copied trimmed, empty parts left out', () => {
    expect(lineShipToOf({ name: ' Rider 7 ', line1: 'Via Roma 1 ', line2: '', postalCode: '20100', city: 'Milano', country: 'IT', phone: null })).toEqual({ name: 'Rider 7', line1: 'Via Roma 1', postalCode: '20100', city: 'Milano', country: 'IT' })
  })
})
