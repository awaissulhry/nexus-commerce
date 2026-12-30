import { describe, expect, it } from 'vitest'
import { GRID_ROW_CODES, gridLineAfter, gridRowKind, gridRowWords, lineLayoutOf, lineLayoutProblems, lineShipToOf, lineShipToProblems, repeatedKeys, rowHasValue, ROW_KEY_PATTERN, type GridLineCells, type GridRowCells, type GridRowFacts, type RowValueFacts } from './grid'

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
  it('"Made to measure" in the Size cell is a made-to-measure line: its pieces are its people, and it has no size of its own', () => {
    expect(gridRowKind(facts({ madeToMeasure: true, size: null, pieces: null }))).toEqual({ ok: true, kind: 'MADE_TO_MEASURE' })
    expect(gridRowKind(facts({ madeToMeasure: true, size: null, pieces: 3 }))).toEqual({ ok: true, kind: 'MADE_TO_MEASURE' })
    expect(gridRowKind(facts({ madeToMeasure: true, size: '48', pieces: 3 }))).toEqual({ ok: false, refusal: 'MTM_PIECES' })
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
  it('an old line with several sizes is of the catalogue only while all of them are', () => {
    expect(gridRowKind(facts({ others: ['50'] }))).toEqual({ ok: true, kind: 'CATALOGUE' })
    expect(gridRowKind(facts({ others: ['54 long'] }))).toEqual({ ok: true, kind: 'DESCRIBED' })
  })
})

describe('s2-grid: a row laid over its line', () => {
  const offeredOf = () => ['46', '48', '50', '52']
  const old: GridLineCells = { kind: 'CATALOGUE', styleId: STYLE, colourwayId: COLOUR, description: null, garmentType: null, colourText: null, sizing: 'STANDARD', quantity: null, byPerson: false, sizes: [{ size: '48', quantity: 2 }, { size: '50', quantity: 3 }], note: null }
  const sizesOf = (line: GridLineCells) => line.sizes.map((entry) => [entry.size, entry.quantity])
  /** The rows of one write over one line, each over what the one before it left; a refused row changes nothing. */
  const laid = (line: GridLineCells | null, rows: GridRowCells[], offered: () => readonly string[] = offeredOf) =>
    rows.reduce<{ line: GridLineCells | null; refused: (string | null)[] }>(
      (now, row) => {
        const after = gridLineAfter(now.line, row, offered)
        return after.ok ? { line: after.line, refused: [...now.refused, null] } : { line: now.line, refused: [...now.refused, after.refusal] }
      },
      { line, refused: [] },
    )

  it('a new row keeps its ONE size with the pieces as its quantity; a described line’s total is its pieces', () => {
    expect(gridLineAfter(null, { styleId: STYLE, colourwayId: COLOUR, size: '48', pieces: 2 }, offeredOf)).toMatchObject({ ok: true, line: { kind: 'CATALOGUE', sizes: [{ size: '48', quantity: 2 }], quantity: null } })
    expect(gridLineAfter(null, { styleId: STYLE, colourwayId: COLOUR, size: '54 long', pieces: 3 }, offeredOf)).toMatchObject({ ok: true, line: { kind: 'DESCRIBED', sizes: [{ size: '54 long', quantity: 3 }], quantity: 3 } })
    expect(gridLineAfter(null, { description: 'Tags', pieces: 300 }, offeredOf)).toMatchObject({ ok: true, line: { kind: 'DESCRIBED', sizes: [], quantity: 300 } })
    expect(gridLineAfter(null, { madeToMeasure: true }, offeredOf)).toMatchObject({ ok: true, line: { kind: 'MADE_TO_MEASURE', sizing: 'MADE_TO_MEASURE', sizes: [], quantity: null, byPerson: true } })
  })
  it('two rows of one old line in one write both count: 48→5 and 50→6, and the first row’s note', () => {
    const after = laid(old, [{ lineSize: '48', pieces: 5, note: 'Long sleeves' }, { lineSize: '50', pieces: 6 }])
    expect(after.refused).toEqual([null, null])
    expect(sizesOf(after.line!)).toEqual([['48', 5], ['50', 6]])
    expect(after.line).toMatchObject({ kind: 'CATALOGUE', note: 'Long sleeves' })
  })
  it('a refused row leaves the line as the row before it made it', () => {
    const after = laid(old, [{ lineSize: '48', pieces: 5 }, { lineSize: '50', pieces: null }])
    expect(after.refused).toEqual([null, 'SIZE_NEEDS_PIECES'])
    expect(sizesOf(after.line!)).toEqual([['48', 5], ['50', 3]])
  })
  it('a row names its size as it was when the write began', () => {
    const after = laid(old, [{ lineSize: '50', size: '52' }, { lineSize: '48', size: '50' }, { lineSize: '50', pieces: 9 }])
    expect(after.refused).toEqual([null, null, null])
    expect(sizesOf(after.line!)).toEqual([['50', 2], ['52', 9]])
  })
  it('a size the line already has in another row is refused, never laid over it', () => {
    const after = laid(old, [{ lineSize: '50', size: '48', pieces: 3 }])
    expect(after).toEqual({ line: old, refused: ['SIZE_TWICE'] })
    expect(gridLineAfter(old, { lineSize: '50', size: '48', pieces: 3 }, offeredOf)).toEqual({ ok: false, refusal: 'SIZE_TWICE', size: '48' })
  })
  it('no other size is lost: pieces with no size, or made to measure, on a line with other sizes are refused; a row emptied goes alone', () => {
    expect(laid(old, [{ lineSize: '48', size: null }]).refused).toEqual(['PIECES_NEED_SIZE'])
    expect(laid(old, [{ lineSize: '48', size: null, pieces: null, madeToMeasure: true }]).refused).toEqual(['KIND_CHANGE'])
    const after = laid(old, [{ lineSize: '48', size: null, pieces: null }])
    expect(after.line).toMatchObject({ kind: 'CATALOGUE', sizes: [{ size: '50', quantity: 3 }] })
  })
  it('PR-3 (B9): taking one size out of a line no longer sold keeps its kind and its other sizes (it turned DESCRIBED silently)', () => {
    const notSold = () => []
    const after = laid(old, [{ lineSize: '48', size: null, pieces: null }], notSold)
    expect(after.refused).toEqual([null])
    expect(after.line).toMatchObject({ kind: 'CATALOGUE', sizing: 'STANDARD', quantity: null, description: null, sizes: [{ size: '50', quantity: 3 }] })
    // A described line keeps its kind and its total follows the sizes left.
    const described: GridLineCells = { ...old, kind: 'DESCRIBED', description: 'Made-up race suit', quantity: 5 }
    expect(laid(described, [{ lineSize: '50', size: null, pieces: null }], notSold).line).toMatchObject({ kind: 'DESCRIBED', quantity: 2, sizes: [{ size: '48', quantity: 2 }] })
    // The line's own kind named again changes nothing (as `kept`); anything more on the same row (words, another kind) is decided as before.
    expect(gridLineAfter(old, { lineSize: '48', size: null, pieces: null, kind: 'CATALOGUE' }, notSold)).toMatchObject({ ok: true, line: { kind: 'CATALOGUE' } })
    expect(gridLineAfter(old, { lineSize: '48', size: null, pieces: null, description: 'Made-up words' }, notSold)).toMatchObject({ ok: true, line: { kind: 'DESCRIBED' } })
    expect(gridLineAfter(old, { lineSize: '48', size: null, pieces: null, kind: 'DESCRIBED' }, notSold)).toMatchObject({ ok: true, line: { kind: 'DESCRIBED' } })
  })
  it('the line’s kind follows all its sizes, whichever row came last', () => {
    expect(laid(old, [{ lineSize: '48', size: '54 long' }, { lineSize: '50', pieces: 6 }]).line).toMatchObject({ kind: 'DESCRIBED', quantity: 8 })
    expect(laid(old, [{ lineSize: '48', size: '54 long' }, { lineSize: '48', size: '46' }]).line).toMatchObject({ kind: 'CATALOGUE', quantity: null })
  })
  it('a new size or its pieces name the size they stand for; a product or note is the whole line’s', () => {
    expect(laid(old, [{ size: '52', pieces: 1 }]).refused).toEqual(['NAME_THE_SIZE'])
    expect(laid(old, [{ lineSize: '46', pieces: 1 }]).refused).toEqual(['NAME_THE_SIZE'])
    expect(laid(old, [{ colourwayId: STYLE, note: 'x' }]).line).toMatchObject({ kind: 'CATALOGUE', colourwayId: STYLE, sizes: old.sizes, note: 'x' })
  })
  it('a note alone never changes the kind of a line whose product, colour or size is no longer offered', () => {
    const gone = () => []
    expect(gridLineAfter(old, { note: 'Call first' }, gone)).toEqual({ ok: true, kept: true, line: { ...old, note: 'Call first' } })
    // the same cells sent again are no change either
    expect(gridLineAfter(old, { lineSize: '48', styleId: STYLE, colourwayId: COLOUR, size: '48', pieces: 2, note: 'Call first' }, gone)).toMatchObject({ ok: true, kept: true, line: { kind: 'CATALOGUE' } })
    expect(gridLineAfter(old, { lineSize: '48', pieces: 4 }, gone)).toMatchObject({ ok: true, kept: false, line: { kind: 'DESCRIBED' } })
  })
  it('a note alone keeps a line by person, or made to measure, as it is', () => {
    const mtm: GridLineCells = { ...old, kind: 'MADE_TO_MEASURE', sizing: 'MADE_TO_MEASURE', byPerson: true, sizes: [] }
    const people: GridLineCells = { ...old, kind: 'DESCRIBED', sizing: null, byPerson: true, sizes: [] }
    for (const line of [mtm, people]) expect(gridLineAfter(line, { note: 'x' }, offeredOf)).toEqual({ ok: true, kept: true, line: { ...line, note: 'x' } })
  })
  it('session 2 PR 4: the number typed on a made-to-measure row counts its people; the line itself holds no number', () => {
    const mtm: GridLineCells = { ...old, kind: 'MADE_TO_MEASURE', sizing: 'MADE_TO_MEASURE', byPerson: true, sizes: [] }
    expect(gridLineAfter(null, { styleId: STYLE, colourwayId: COLOUR, madeToMeasure: true, pieces: 3 }, offeredOf)).toMatchObject({ ok: true, people: 3, line: { kind: 'MADE_TO_MEASURE', byPerson: true, quantity: null, sizes: [] } })
    expect(gridLineAfter(mtm, { pieces: 5 }, offeredOf)).toEqual({ ok: true, kept: true, people: 5, line: mtm })
    expect(gridLineAfter(mtm, { pieces: 5, colourwayId: null }, offeredOf)).toMatchObject({ ok: true, kept: false, people: 5, line: { kind: 'MADE_TO_MEASURE', colourwayId: null, quantity: null } })
    // no number, or the cell the web sends with "Made to measure": its people stay
    for (const row of [{ note: 'x' }, { madeToMeasure: true, size: null, pieces: null }]) expect(gridLineAfter(mtm, row, offeredOf)).not.toHaveProperty('people')
  })
  it('session 2 PR 4: a described row of 3 pieces made to measure is for 3 people; a size typed takes a row off made to measure, pieces alone do not', () => {
    const tags = gridLineAfter(null, { description: 'Suits', pieces: 3 }, offeredOf)
    const turned = tags.ok ? gridLineAfter(tags.line, { madeToMeasure: true }, offeredOf) : tags
    expect(turned).toMatchObject({ ok: true, people: 3, line: { kind: 'MADE_TO_MEASURE', quantity: null } })
    const off = turned.ok ? gridLineAfter(turned.line, { size: '48', pieces: 2 }, offeredOf) : turned
    expect(off).toMatchObject({ ok: true, line: { kind: 'DESCRIBED', byPerson: false, sizes: [{ size: '48', quantity: 2 }] } })
    expect(off).not.toHaveProperty('people')
    expect(turned.ok && gridLineAfter(turned.line, { size: '48', madeToMeasure: true }, offeredOf)).toEqual({ ok: false, refusal: 'MTM_PIECES' })
  })
  it('why a row was refused is said in both languages; SIZE_TWICE names its size, PEOPLE_NAMED the people', () => {
    expect(gridRowWords('PEOPLE_NAMED', '', { it: 'Anna, Persona 2', en: 'Anna, Person 2' })).toEqual({
      it: 'Queste persone sono già compilate: Anna, Persona 2. Quelle che non servono si tolgono nella finestra delle persone; poi si scrive il numero.',
      en: 'These people are already filled in: Anna, Person 2. Take off the ones you do not need in the people window, then type the number.',
    })
    expect(gridRowWords('SIZE_TWICE', '48')).toEqual({ it: 'Questa riga ha già la taglia 48: i suoi pezzi si cambiano lì.', en: 'This line already has size 48: change its pieces there.' })
    for (const code of GRID_ROW_CODES) expect(gridRowWords(code, 'x').en).not.toMatch(/[{}]/)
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
  const empty: RowValueFacts = { kind: 'CATALOGUE', sizing: null, styleId: null, colourwayId: null, description: null, colourText: null, garmentType: null, quantity: null, sizes: 0, note: null, choices: null, materialValueId: null, brandUnitPrice: null, handUnitPrice: null, shipTo: null, shipToAddressId: null, sourceOrderLineId: null, files: 0, ownValues: 0, people: 0 }
  it('an empty line has none', () => expect(rowHasValue(empty)).toBe(false))
  it('any cell, a file, an own value or a person is a value', () => {
    expect(rowHasValue({ ...empty, note: 'x' })).toBe(true)
    expect(rowHasValue({ ...empty, files: 1 })).toBe(true)
    expect(rowHasValue({ ...empty, ownValues: 1 })).toBe(true)
    expect(rowHasValue({ ...empty, people: 1 })).toBe(true)
    expect(rowHasValue({ ...empty, brandUnitPrice: '0.00' })).toBe(true)
    expect(rowHasValue({ ...empty, shipTo: { line1: 'Via Roma 1' } })).toBe(true)
  })
  it('PR-3 (B10): a row that says only "Made to measure" has a value (it was dropped at Send and Confirm); a standard sizing alone has none', () => {
    const mtm = gridLineAfter(null, { madeToMeasure: true }, () => [])
    expect(mtm.ok).toBe(true)
    const line = mtm.ok ? mtm.line : null
    expect(rowHasValue({ ...empty, kind: line!.kind, sizing: line!.sizing, quantity: line!.quantity, sizes: line!.sizes.length })).toBe(true)
    expect(rowHasValue({ ...empty, kind: 'MADE_TO_MEASURE' })).toBe(true)
    expect(rowHasValue({ ...empty, sizing: 'MADE_TO_MEASURE' })).toBe(true)
    expect(rowHasValue({ ...empty, sizing: 'STANDARD' })).toBe(false)
    expect(rowHasValue({ ...empty, kind: 'DESCRIBED' })).toBe(false)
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
