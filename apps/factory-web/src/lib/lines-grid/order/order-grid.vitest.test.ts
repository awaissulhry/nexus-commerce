import { describe, expect, it } from 'vitest'
import type { CellInput, RowWrite } from '../model'
import { AS_ORDER, MTM_VALUE, TYPED_ADDRESS } from '../draft/model'
import { askRefusalOf, asksOf, reviewRowsOf } from './asks'
import { backStep, isTypedOut, outStep, rowsWithTyped, saysTheSame, stepOf, typedCellsOf, typedCount, undoTyped, withoutRows, type Typed } from './typed'
import { changeOf, copiedCellsOf, nowWordsOf, toneOf } from './cells'
import { createRowProducts } from '../draft/row-product'
import { materialChoicesOf, productLineOf } from './OrderLinesGrid'
import { orderCountsOf, orderGridLinesOf, type LineStatus, type OrderAskIn, type OrderLineIn } from './model'

const words = (en: string) => ({ en, it: en })
const facts = { product: { id: 'st-1', name: 'Race suit No. 27', code: 'RS27', own: true }, words: null, kind: null, kindName: null, picture: null, colour: { id: 'c-red', name: 'Red' }, colourText: null, material: 'Kangaroo', madeToMeasure: false, person: null, note: 'Logo back', shipTo: null, shipToAddressId: null, filesCount: 1 }
const line = (over: Partial<OrderLineIn> = {}): OrderLineIn => ({ ...facts, id: 'L1', seq: 1, sizes: [{ size: '48', pieces: 2 }], pieces: 2, sizeText: null, status: undefined, takenOut: false, ...over })
const ask = (over: Partial<OrderAskIn> = {}): OrderAskIn => ({ ...facts, id: 'A1', version: 3, status: 'ASKED', said: words('New, waits for the factory'), size: 'XS', pieces: 5, lineId: null, againOfId: null, canAskAgain: false, refuseReason: null, createdAt: '2026-12-17T10:00:00Z', missing: [], choices: [], ...over })
const nothing = { cancel: false, sizes: [], colourway: null, note: null, materialText: null, shipTo: null }
const waits = (asked: Partial<NonNullable<LineStatus['asked']>>, code: LineStatus['code'] = 'CHANGE_ASKED'): LineStatus => ({ code, words: words('Change asked, waits for the factory'), request: { id: 'R1', kind: 'CHANGE', status: 'OPEN', version: 1 }, reason: null, asked: { ...nothing, ...asked } })
const rowsOf = (lines: OrderLineIn[], asks: OrderAskIn[] = []) => orderGridLinesOf({ lines, asks }).rows

describe('the rows of a confirmed order (PR 4)', () => {
  it('one row is one product in one size: a line with several sizes has a row per size, a row keeps its key when another size comes', () => {
    const rows = rowsOf([line({ id: 'L2', seq: 2, sizes: [{ size: '48', pieces: 1 }, { size: '50', pieces: 3 }], pieces: 4 }), line()])
    expect(rows.map((row) => [row.id, row.seq, row.size, row.pieces, row.lineSize, row.rowsOfLine, row.state])).toEqual([
      ['L1~48', 1, '48', 2, null, 1, 'CONFIRMED'],
      ['L2~48', 2, '48', 1, '48', 2, 'CONFIRMED'],
      ['L2~50', 2, '50', 3, '50', 2, 'CONFIRMED'],
    ])
  })
  it('pieces whose sizes come later are a row without a size; a made-to-measure unit is one row', () => {
    expect(rowsOf([line({ pieces: 6 })]).map((row) => [row.id, row.size, row.pieces])).toEqual([['L1~48', '48', 2], ['L1', null, 4]])
    expect(rowsOf([line({ madeToMeasure: true, sizes: [{ size: null, pieces: 1 }], pieces: 1 })]).map((row) => [row.id, row.size, row.pieces, row.madeToMeasure])).toEqual([['L1', null, 1, true]])
  })

  it('a change that waits stands beside what the line says now, on the row it is about only', () => {
    const rows = rowsOf([line({ sizes: [{ size: '48', pieces: 2 }, { size: '50', pieces: 3 }], pieces: 5, status: waits({ sizes: [{ size: '50', now: 3, asked: 5 }] }) })])
    expect(rows.map((row) => [row.size, row.pieces, row.asked, row.state, row.request?.id ?? null])).toEqual([['48', 2, {}, 'CONFIRMED', null], ['50', 3, { pieces: 5 }, 'CHANGE', 'R1']])
  })
  it('a change of the line as a whole (colour, note, material, address) is on every row of it', () => {
    const to = { line1: 'Via Roma 12', postalCode: '20121', city: 'Milano', country: 'IT' }
    const rows = rowsOf([line({ sizes: [{ size: '48', pieces: 2 }, { size: '50', pieces: 3 }], pieces: 5, status: waits({ colourway: { id: 'c-navy', code: 'NVY', name: 'Navy' }, note: { asked: '' }, materialText: 'Cordura', shipTo: { asked: to, addressId: null } }) })])
    expect(rows.map((row) => row.state)).toEqual(['CHANGE', 'CHANGE'])
    for (const row of rows) expect(row.asked).toEqual({ colour: 'Navy', note: '', material: 'Cordura', deliver: to })
    expect(rowsOf([line({ shipTo: to, status: waits({ shipTo: { asked: null, addressId: null } }) })])[0]!.asked).toEqual({ deliver: null })
  })
  it('a size asked to change is one row ("48 ⧗ 50"); a size more is a row of its own, with no pieces on the order yet', () => {
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 0 }, { size: '50', now: 0, asked: 2 }] }) })]).map((row) => [row.id, row.size, row.pieces, row.asked])).toEqual([['L1~48', '48', 2, { size: '50' }]])
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 0 }, { size: '50', now: 0, asked: 3 }] }) })])[0]!.asked).toEqual({ size: '50', pieces: 3 })
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '52', now: 0, asked: 1 }] }) })]).map((row) => [row.size, row.pieces, row.asked, row.state])).toEqual([['48', 2, {}, 'CONFIRMED'], ['52', null, { pieces: 1 }, 'CHANGE']])
  })
  it('a line asked to be cancelled asks all its pieces away; a counter-offer waits for the customer', () => {
    expect(rowsOf([line({ status: waits({ cancel: true }) })])[0]).toMatchObject({ state: 'CHANGE', pieces: 2, asked: { pieces: 0 } })
    expect(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 4 }] }, 'COUNTER_OFFER') })])[0]!.state).toBe('COUNTER')
  })
  it('a refused change leaves the line on the order: it is not a refused line, and it says why', () => {
    const status: LineStatus = { code: 'REFUSED', words: words('Change refused'), request: { id: 'R1', kind: 'CHANGE', status: 'REFUSED', version: 2 }, reason: 'It is cut already.', asked: null }
    expect(rowsOf([line({ status })])[0]).toMatchObject({ state: 'CHANGE_REFUSED', reason: 'It is cut already.', pieces: 2, asked: {} })
  })

  it('the new lines asked come after the order’s, the first asked first; a confirmed one is its order line, never both', () => {
    const read = { lines: [line()], asks: [ask({ id: 'A2', createdAt: '2026-12-17T11:00:00Z', status: 'REFUSED', refuseReason: 'XS is not made.', canAskAgain: true }), ask(), ask({ id: 'A3', status: 'CONFIRMED', lineId: 'L1' })] }
    const { rows, out } = orderGridLinesOf(read)
    expect(rows.map((row) => [row.id, row.state, row.lineId, row.reason])).toEqual([['L1~48', 'CONFIRMED', 'L1', null], ['A1', 'NEW', null, null], ['A2', 'REFUSED', null, 'XS is not made.']])
    expect(out).toEqual([])
    // Read a moment before its line: the ask stays on the page, never a gap.
    expect(orderGridLinesOf({ lines: [], asks: [ask({ status: 'CONFIRMED', lineId: 'L1' })] }).rows.map((row) => [row.id, row.state])).toEqual([['A1', 'CONFIRMED']])
  })
  it('nothing is deleted: lines taken out, asks taken back and refused ones asked again are in the fold, each with its way back', () => {
    const { rows, out } = orderGridLinesOf({
      lines: [line({ takenOut: true }), line({ id: 'L2', seq: 2, status: { code: 'TAKEN_OUT', words: words('Taken out'), request: null, reason: null, asked: null } })],
      asks: [ask({ status: 'WITHDRAWN', canAskAgain: true }), ask({ id: 'A2', status: 'REFUSED' }), ask({ id: 'A3', againOfId: 'A2' }), ask({ id: 'A4', status: 'WITHDRAWN' })],
    })
    expect(rows.map((row) => row.id)).toEqual(['A3'])
    expect(out.map((entry) => [entry.row.id, entry.row.state, entry.back])).toEqual([['L1~48', 'TAKEN_OUT', 'REOPEN'], ['L2~48', 'TAKEN_OUT', 'REOPEN'], ['A1', 'TAKEN_BACK', 'ASK_AGAIN'], ['A2', 'REFUSED', null], ['A4', 'TAKEN_BACK', null]])
  })

  it('the counts are the order’s own: what is asked counts as a line that waits, a line taken out nowhere', () => {
    const rows = rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 9 }, { size: '52', now: 0, asked: 1 }] }) }), line({ id: 'L2', seq: 2, takenOut: true })], [ask(), ask({ id: 'A2', status: 'REFUSED' })])
    expect(orderCountsOf(rows)).toEqual({ confirmed: 1, pieces: 2, waiting: 1 })
  })
  it('an address this reader is not told is never read as "as the order"', () => {
    expect(rowsOf([line({ shipTo: undefined })])[0]!.shipTo).toBeUndefined()
  })
})

const pick = (value: string, label = value): CellInput => ({ kind: 'pick', value, label })
const typedWords = (wordsTyped: string): CellInput => ({ kind: 'words', text: wordsTyped })
const number = (value: number | null): CellInput => ({ kind: 'number', value })
const context = { door: 'office', own: [], materials: ['Kangaroo', 'Cowhide'], otherMaterial: 'Other' } as const
const typing = (rows: ReturnType<typeof rowsOf>, ...writes: RowWrite[][]): Typed => writes.map((step) => stepOf(step, rows))
const two = () => rowsOf([line({ sizes: [{ size: '48', pieces: 2 }, { size: '50', pieces: 3 }], pieces: 5 })])
const to = { line1: 'Via Roma 12', postalCode: '20121', city: 'Milano', country: 'IT' }

describe('what is typed and not sent yet (N10)', () => {
  it('a typed cell is one change, a new row is one; a cell typed back is none; Undo takes the last step back', () => {
    const rows = rowsOf([line()])
    const typed = typing(rows, [{ key: 'L1~48', cells: { pieces: number(5) } }], [{ key: 'r-1', cells: { product: pick('st-2', 'T-shirt'), size: pick('L'), pieces: number(15) } }])
    expect(typedCount(typedCellsOf(typed, rows), rows)).toBe(2)
    expect(typedCount(typedCellsOf(undoTyped(typed), rows), rows)).toBe(1)
    expect(typedCount(typedCellsOf([...typed, ...typing(rows, [{ key: 'L1~48', cells: { pieces: number(2) } }])], rows), rows)).toBe(1)
    expect(typedCellsOf(withoutRows(typed, new Set(['L1~48', 'r-1'])), rows).size).toBe(0)
  })
  it('a cell that says what the row says already is no change: size, colour, material, note, address', () => {
    const rows = rowsOf([line({ shipToAddressId: 'ad-1', shipTo: to })])
    const same = { size: pick('48'), colour: pick('c-red', 'Red'), material: typedWords('Kangaroo'), note: typedWords('Logo back'), deliver: pick('ad-1', 'Milano') }
    expect(typedCellsOf(typing(rows, [{ key: 'L1~48', cells: same }]), rows).size).toBe(0)
    expect(typedCellsOf(typing(rowsOf([line()]), [{ key: 'L1~48', cells: { deliver: pick(AS_ORDER) } }]), rowsOf([line()])).size).toBe(0)
  })
  it('the colour, material, note and address are the line’s: typed on one size, they stand on all its rows; its pieces do not', () => {
    const rows = two()
    const cells = typedCellsOf(typing(rows, [{ key: 'L1~48', cells: { note: typedWords('Logo front'), pieces: number(9) } }]), rows)
    expect(cells.get('L1~50')).toEqual({ note: typedWords('Logo front') })
    expect(Object.keys(cells.get('L1~48')!)).toEqual(['note', 'pieces'])
    // The bar counts what a person did: the note is one change on however many sizes it stands.
    expect(typedCount(cells, rows)).toBe(2)
  })
  it('a price is the line’s too: typed on one size, it is one change on every row', () => {
    const rows = two()
    const cells = typedCellsOf(typing(rows, [{ key: 'L1~50', cells: { 'price:factory': number(575) } }]), rows)
    expect([...cells.keys()].sort()).toEqual(['L1~48', 'L1~50'])
    expect(typedCount(cells, rows)).toBe(1)
  })
  it('the host says what its own value is: what the customer asks is no value of the office’s', () => {
    const rows = rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 5 }] }) })])
    const typed = typing(rows, [{ key: 'L1~48', cells: { pieces: number(5) } }])
    expect(typedCellsOf(typed, rows).size).toBe(0)
    expect(typedCellsOf(typed, rows, (row, cell, input) => saysTheSame({ ...row, asked: {} }, cell, input)).size).toBe(1)
  })
  it('a line keeps its values with the typed ones beside them, and says that nothing is asked yet; a new row comes after the last', () => {
    const rows = rowsOf([line(), line({ id: 'L2', seq: 2 })], [ask()])
    const typed = typedCellsOf(typing(rows, [{ key: 'L1~48', cells: { pieces: number(5) } }, { key: 'r-1', cells: { product: typedWords('Lanyards'), pieces: number(100), deliver: { kind: 'pick', value: TYPED_ADDRESS, label: 'Milano', data: to } } }]), rows)
    const shown = rowsWithTyped(rows, typed, 'NOT_ASKED', () => null)
    expect(shown.map((row) => [row.id, row.state, row.pieces])).toEqual([['L1~48', 'NOT_ASKED', 2], ['L2~48', 'CONFIRMED', 2], ['A1', 'NEW', 5], ['r-1', 'NOT_ASKED', 100]])
    expect(shown[3]).toMatchObject({ words: 'Lanyards', product: null, shipTo: to, lineId: null })
    // The office: a typed cell says it itself, the line stays confirmed; a new row is not saved yet.
    expect(rowsWithTyped(rows, typed, 'NOT_SAVED', () => null).map((row) => row.state)).toEqual(['CONFIRMED', 'CONFIRMED', 'NEW', 'NOT_SAVED'])
  })
  it('rows taken out are ONE step: the order’s row is typed to 0, the row typed here goes; one Undo brings both back as they were', () => {
    const rows = rowsOf([line()])
    const before = typing(rows, [{ key: 'r-1', cells: { product: typedWords('Lanyards') } }], [{ key: 'r-1', cells: { pieces: number(100) } }])
    const after: Typed = [...before, outStep(['r-1', 'L1~48'])]
    expect([...typedCellsOf(after, rows)]).toEqual([['L1~48', { pieces: number(0) }]])
    expect([...typedCellsOf(undoTyped(after), rows)]).toEqual([['r-1', { product: typedWords('Lanyards'), pieces: number(100) }]])
    // Typed anew after it was taken out: only what is typed since.
    expect(typedCellsOf([...after, ...typing(rows, [{ key: 'r-1', cells: { product: typedWords('T-shirt') } }])], rows).get('r-1')).toEqual({ product: typedWords('T-shirt') })
    // What went (asked, saved) does not come back with Undo.
    expect(withoutRows(after, new Set(['r-1', 'L1~48']))).toEqual([])
  })
  it('"Put it back": the pieces typed before, else the row’s own; Undo takes the row out again', () => {
    const rows = two()
    const typed: Typed = [...typing(rows, [{ key: 'L1~48', cells: { pieces: number(9) } }]), outStep(['L1~48', 'L1~50'])]
    expect(rowsWithTyped(rows, typedCellsOf(typed, rows), 'NOT_SAVED', () => null).map(isTypedOut)).toEqual([true, true])
    const back: Typed = [...typed, backStep(typed, ['L1~48', 'L1~50'], rows)]
    expect([...typedCellsOf(back, rows)]).toEqual([['L1~48', { pieces: number(9) }]])
    expect([...typedCellsOf(undoTyped(back), rows).keys()]).toEqual(['L1~48', 'L1~50'])
  })
  it('"Put it back" on a row whose pieces the customer asks to change: the customer’s ask again, the office’s own number', () => {
    const rows = rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 5 }] }) })])
    const typed: Typed = [outStep(['L1~48'])]
    const office = (row: (typeof rows)[number], cell: string, input: CellInput) => saysTheSame({ ...row, asked: {} }, cell, input)
    expect(backStep(typed, ['L1~48'], rows)).toEqual([{ key: 'L1~48', cells: { pieces: number(5) } }])
    expect(backStep(typed, ['L1~48'], rows, office)).toEqual([{ key: 'L1~48', cells: { pieces: number(2) } }])
    expect(typedCellsOf([...typed, backStep(typed, ['L1~48'], rows, office)], rows, office).size).toBe(0)
  })
  it('a row that is gone takes its typed cells with it', () => {
    const rows = rowsOf([line()])
    expect(typedCellsOf(typing(rows, [{ key: 'L1~48', cells: { pieces: number(5) } }]), []).size).toBe(0)
  })
})

describe('"Review and ask…" (N10, O1)', () => {
  const asksFor = (rows: ReturnType<typeof rowsOf>, ...writes: RowWrite[]) => asksOf(rows, typedCellsOf(typing(rows, writes), rows), context)

  it('a change of pieces, of a size, of the line as a whole: one request, only what is new', () => {
    const rows = rowsOf([line(), line({ id: 'L2', seq: 2 })])
    expect(asksFor(rows, { key: 'L1~48', cells: { pieces: number(5), note: { kind: 'clear' }, colour: pick('c-navy', 'Navy') } }, { key: 'L2~48', cells: { size: pick('50'), material: typedWords('Cordura'), deliver: pick('ad-7', 'Rider 7') } })).toEqual({
      change: {
        cells: [{ lineId: 'L1', size: '48', quantity: 5 }, { lineId: 'L2', size: '50', quantity: 2 }, { lineId: 'L2', size: '48', quantity: 0 }],
        colourways: [{ lineId: 'L1', colourwayId: 'c-navy' }],
        lineFields: [{ lineId: 'L1', note: null }, { lineId: 'L2', materialText: 'Cordura', shipToAddressId: 'ad-7' }],
      },
      rows: [],
    })
  })
  it('the line of several sizes is named once for its note; "As the order" takes its own address away', () => {
    const rows = rowsOf([line({ sizes: [{ size: '48', pieces: 2 }, { size: '50', pieces: 3 }], pieces: 5, shipTo: to })])
    expect(asksFor(rows, { key: 'L1~50', cells: { note: typedWords('Logo front'), deliver: pick(AS_ORDER) } }).change).toEqual({ cells: [], colourways: [], lineFields: [{ lineId: 'L1', note: 'Logo front', shipToAddressId: null }] })
  })
  it('on a change that waits: only what is new goes, and a value asked back says so', () => {
    const waiting = rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 0 }, { size: '50', now: 0, asked: 2 }], colourway: { id: 'c-navy', code: 'NVY', name: 'Navy' } }) })])
    expect(asksFor(waiting, { key: 'L1~48', cells: { pieces: number(4) } }).change!.cells).toEqual([{ lineId: 'L1', size: '50', quantity: 4 }])
    expect(asksFor(waiting, { key: 'L1~48', cells: { size: pick('48'), colour: pick('c-red', 'Red') } }).change).toEqual({ cells: [{ lineId: 'L1', size: '48', quantity: 2 }, { lineId: 'L1', size: '50', quantity: 0 }], colourways: [{ lineId: 'L1', colourwayId: null }], lineFields: [] })
    expect(asksFor(waiting, { key: 'L1~48', cells: { size: pick('52') } }).change!.cells).toEqual([{ lineId: 'L1', size: '52', quantity: 2 }, { lineId: 'L1', size: '50', quantity: 0 }])
  })
  it('pieces whose size comes later go to the size that is picked', () => {
    const rows = rowsOf([line({ sizes: [], pieces: 6 })])
    expect(asksFor(rows, { key: 'L1', cells: { size: pick('50') } }).change!.cells).toEqual([{ lineId: 'L1', size: '50', quantity: 6 }])
  })
  it('a new row is an ask of its own, a waiting one is changed by its id and version; never a price', () => {
    const rows = rowsOf([line()], [ask({ choices: [{ topic: 'Collar', options: ['High', 'Low'], picked: 'High' }] })])
    const { change, rows: asked } = asksFor(rows, { key: 'r-1', cells: { product: typedWords('Lanyards'), size: typedWords('One size'), pieces: number(100), 'price:brand': number(1) } }, { key: 'A1', cells: { pieces: number(7), material: typedWords('Cowhide') } })
    expect(change).toBeNull()
    expect(asked).toEqual([
      { key: 'r-1', description: 'Lanyards', styleId: null, colourwayId: null, garmentType: null, size: 'One size', pieces: 100 },
      { key: 'A1', pieces: 7, choices: [{ topic: 'Collar', options: ['High', 'Low'], picked: 'High' }, { topic: 'Material', options: ['Cowhide', 'Kangaroo', 'Other'], picked: 'Cowhide' }], askId: 'A1', version: 3 },
    ])
    expect(JSON.stringify(asked)).not.toContain('rice')
  })

  it('what cannot be asked is said in its cell at once, with the way on', () => {
    const rows = two()
    const rules = { sizes: ['48', '50', '52'], colours: [{ id: 'c-navy', name: 'Navy' }] }
    const why = (cells: RowWrite['cells'], row: (typeof rows)[number] | null = rows[0]!) => askRefusalOf(cells, row, rows, rules, context)
    expect(why({ size: pick('52') })).toBeNull()
    expect(why({ size: pick('50') })).toMatchObject({ cell: 'size', words: { en: 'This line already has size 50: change its pieces there.' } })
    expect(why({ size: typedWords('54 long') })).toEqual({ cell: 'size', key: 'order.sizeNotMade', params: { size: '54 long' } })
    expect(why({ size: pick(MTM_VALUE) })).toMatchObject({ cell: 'size' })
    expect(why({ product: pick('st-2') })).toMatchObject({ cell: 'product' })
    expect(why({ colour: typedWords('Petrol') })).toEqual({ cell: 'colour', key: 'order.colourFromList' })
    expect(why({ colour: pick('c-navy', 'Navy') })).toBeNull()
    expect(why({ colour: pick('c-red', 'Red') })).toBeNull()
    expect(why({ pieces: number(null) })).toEqual({ cell: 'pieces', key: 'order.piecesStay' })
    expect(why({ pieces: number(0) })).toMatchObject({ cell: 'pieces', key: 'draft.pieces' })
    // One garment to measure is one person's.
    const measured = { ...rows[0]!, size: MTM_VALUE, pieces: 1 }
    expect([why({ pieces: number(3) }, measured), why({ pieces: number(1) }, measured)]).toMatchObject([{ cell: 'pieces', words: { en: expect.stringContaining('one row for each person') } }, null])
    expect(why({ material: { kind: 'clear' } })).toEqual({ cell: 'material', key: 'order.materialStays' })
    expect(why({ note: { kind: 'clear' } })).toBeNull()
  })
  it('a new row’s size waits quietly for its pieces; a product in own words, no colour, no size: all asked', () => {
    const why = (cells: RowWrite['cells'], row: ReturnType<typeof rowsOf>[number] | null = null) => askRefusalOf(cells, row, [], null, context)
    expect(why({ size: pick('48') })).toMatchObject({ cell: 'pieces', waits: true })
    expect(why({ size: pick('48'), pieces: number(1) })).toBeNull()
    expect(why({ size: pick(MTM_VALUE) })).toBeNull()
    // Made to measure after Confirm: one ask is one person.
    expect(why({ size: pick(MTM_VALUE), pieces: number(1) })).toBeNull()
    expect(why({ size: pick(MTM_VALUE), pieces: number(3) })).toMatchObject({ cell: 'pieces', words: { en: 'Made to measure, one row for each person: type 1 and add a row for each of the others.' } })
    expect(why({ product: typedWords('Lanyards') })).toBeNull()
    expect(why({ size: typedWords('54 long') }, rowsOf([], [ask()])[0]!)).toBeNull()
  })
  it('the review says each change once, before and after, then the new lines', () => {
    const rows = two()
    const typed = typedCellsOf(typing(rows, [{ key: 'L1~50', cells: { pieces: number(5), note: typedWords('Logo front') } }, { key: 'r-1', cells: { product: typedWords('Lanyards'), pieces: number(100) } }]), rows)
    const shown = reviewRowsOf(rowsWithTyped(rows, typed, 'NOT_ASKED', () => null), (row, cell) => (cell === 'pieces' ? String(row.pieces) : (row.note ?? '')), (input) => (input.kind === 'words' ? input.text : input.kind === 'number' ? String(input.value) : ''))
    expect(shown.map((row) => [row.seq, row.name, row.cell, row.before, row.after])).toEqual([[1, 'Race suit No. 27', 'note', 'Logo back', 'Logo front'], [1, 'Race suit No. 27 · 50', 'pieces', '3', '5'], [null, 'Lanyards', null, '', '100']])
  })
})

describe('what a cell says (design 3 and 4)', () => {
  const t = (key: string) => key
  const typedOn = (rows: ReturnType<typeof rowsOf>, write: RowWrite) => rowsWithTyped(rows, typedCellsOf(typing(rows, [write]), rows), 'NOT_ASKED', () => null)
  it('what waits is amber with the old value struck; what the customer types is an ask too, what the office types is its own', () => {
    const waiting = typedOn(rowsOf([line({ status: waits({ sizes: [{ size: '48', now: 2, asked: 5 }] }) })]), { key: 'x', cells: {} })[0]!
    expect(changeOf(waiting, 'pieces', 'office', t)).toEqual({ tone: 'asked', before: '2', after: '5' })
    expect(changeOf(waiting, 'note', 'office', t)).toBeNull()
    const typed = typedOn(rowsOf([line()]), { key: 'L1~48', cells: { pieces: number(4) } })[0]!
    expect(changeOf(typed, 'pieces', 'portal', t)).toEqual({ tone: 'asked', before: '2', after: '4' })
    expect(changeOf(typed, 'pieces', 'office', t)).toEqual({ tone: 'mine', before: '2', after: '4' })
    expect(nowWordsOf(typed, 'pieces', 'portal', t)).toBe('4')
  })
  it('"as the order" is never struck; a note asked away reads empty', () => {
    const row = typedOn(rowsOf([line({ status: waits({ note: { asked: '' }, shipTo: { asked: to, addressId: null } }) })]), { key: 'x', cells: {} })[0]!
    expect(changeOf(row, 'deliver', 'portal', t)).toEqual({ tone: 'asked', before: '', after: 'Via Roma 12' })
    expect(changeOf(row, 'note', 'portal', t)).toEqual({ tone: 'asked', before: 'Logo back', after: '' })
  })
  it('a row’s colour: a new line asked, one refused, one typed here; a line of the order has none', () => {
    const rows = typedOn(rowsOf([line()], [ask(), ask({ id: 'A2', status: 'REFUSED' })]), { key: 'r-1', cells: { product: typedWords('Lanyards') } })
    expect(rows.map((row) => [row.id, toneOf(row)])).toEqual([['L1~48', null], ['A1', 'asked'], ['A2', 'struck'], ['r-1', 'mine']])
    // One just taken out here is struck, until it is put back.
    const taken = rowsWithTyped(rowsOf([line()]), typedCellsOf([outStep(['L1~48'])], rowsOf([line()])), 'NOT_SAVED', () => null)
    expect(taken.map(toneOf)).toEqual(['struck'])
    // A row typed here has only its own values: nothing is struck in it.
    expect(changeOf(rows[3]!, 'product', 'portal', t)).toBeNull()
  })
  it('a copy takes the product, its look, its size and its pieces along: never the person, a price or an own column', () => {
    const row = { ...typedOn(rowsOf([line({ madeToMeasure: true, person: 'Marco B.', sizes: [{ size: null, pieces: 1 }], pieces: 1 })]), { key: 'x', cells: {} })[0]!, typed: { 'own:c1': typedWords('x'), 'price:brand': number(9) } }
    const cells = copiedCellsOf(row, t)
    expect(cells).toMatchObject({ product: pick('st-1', 'Race suit No. 27'), size: pick(MTM_VALUE, 'draft.mtm'), material: typedWords('Kangaroo') })
    expect(Object.keys(cells).sort()).toEqual(['colour', 'material', 'note', 'pieces', 'product', 'size'])
    expect(JSON.stringify(cells)).not.toContain('Marco')
  })
})

describe('the lists of a new line: its product’s own choices (PR 4, G3)', () => {
  const t = (key: string) => key
  it('a product just picked in a new row: the Colour list has the colours the page read for it', () => {
    const [row] = rowsWithTyped([], new Map([['r-1', { product: pick('st-1', 'Race suit No. 27') }]]), 'NOT_SAVED', () => null)
    const list = [{ id: 'st-1', code: 'RS27', name: 'Race suit No. 27', ownLabel: true, sizes: ['48', '50'] }]
    const products = createRowProducts({ styles: () => list, read: () => undefined })
    expect(products.colours(productLineOf(row!, { colours: [{ id: 'c-red', name: 'Red' }], sizes: ['50'] }, list))).toEqual([{ id: 'c-red', name: 'Red' }])
    expect(productLineOf(row!, null, list)).toMatchObject({ colours: [], offered: ['48', '50'] })
  })
  it('the Material list: what the product is made in first, each by its id; a name of this order that is one of them stands once', () => {
    const product = { options: [{ id: 'v-1', name: 'Kangaroo', code: 'KAN-10' }, { id: 'v-2', name: 'Cowhide', code: 'COW-12' }], only: null }
    expect(materialChoicesOf(product, ['kangaroo', 'Cordura'], t)).toEqual([
      { value: 'v-1', label: 'Kangaroo', group: 'material.ofProduct' },
      { value: 'v-2', label: 'Cowhide', group: 'material.ofProduct' },
      { value: 'Cordura', label: 'Cordura', group: 'material.onOrder' },
    ])
    // Two of one name: the code says which.
    expect(materialChoicesOf({ options: [...product.options, { id: 'v-3', name: 'Cowhide', code: 'COW-14' }], only: null }, [], t).map((choice) => choice.sub)).toEqual([undefined, 'COW-12', 'COW-14'])
    expect(materialChoicesOf(null, ['Cordura'], t)).toEqual([{ value: 'Cordura', label: 'Cordura' }])
  })
})
