import { describe, expect, it } from 'vitest'
import { isEmptyChange, cellsAsNow, changeOfCells, joinedNote, lineFieldCell, lineFieldsLeft, lineFieldsOf, lineHasOpenAskWords, mergedChange, NO_LINE_FIELDS, sameAddress, type LineFieldAsk, type LineFieldsNow } from './line-fields'
import { amendmentLinesOf, askedChange, changeCellsOf, changeProblems, colourKeepsTotal, NO_CUTOFFS, rulesOf, type ChangeAsk, type ChangeFacts, type RuleLine, type RuleOrder } from './rules'

// s2-lines-tabs (session 2 PR 3, plan item 8; reviews 8 and 17).

const TODAY = '2026-12-18'
const MILANO = { name: 'Rider 7', line1: 'Via Roma 1', postalCode: '20100', city: 'Milano', country: 'IT' }
const TORINO = { line1: 'Via Po 2', postalCode: '10100', city: 'Torino', country: 'IT' }
const line = (over: Partial<RuleLine> = {}): RuleLine => ({ id: 'l1', seq: 1, kind: 'SIZE_GRID', closedShort: false, sizes: [{ size: '52', quantity: 4 }, { size: '54', quantity: 2 }], cut: null, ...over })
const order = (over: Partial<RuleOrder> = {}): RuleOrder => ({ status: 'CONFIRMED', promiseDate: '2027-02-01', lines: [line(), line({ id: 'l2', seq: 2, sizes: [{ size: 'M', quantity: 10 }] })], openRequestDay: null, ...over })
const now = (entries: Record<string, Partial<LineFieldsNow>> = {}) => new Map(Object.entries(entries).map(([id, value]) => [id, { ...NO_LINE_FIELDS, ...value }]))
const facts = (over: Partial<ChangeFacts> = {}): ChangeFacts => ({ order: order(), cutoffs: NO_CUTOFFS, today: TODAY, requestedDate: '2027-01-20', offered: new Map([['l1', new Set(['52', '54', '56'])], ['l2', new Set(['M', 'L'])]]), addressOk: null, ...over })
const ask = (over: Partial<ChangeAsk> = {}): ChangeAsk => ({ cells: [], ...over })

describe('what a change asks of a line as a whole', () => {
  it('is one row of the line: no size, its pieces as they are; read back as it was asked', () => {
    const asked: LineFieldAsk = { lineId: 'l1', note: ' Name on the back ', materialText: 'Kangaroo', shipTo: { copy: MILANO, addressId: null } }
    const cells = changeCellsOf(ask({ lines: [asked] }), order())
    expect(cells).toEqual([{ orderLineId: 'l1', size: null, quantityBefore: 6, quantity: 6, note: 'Name on the back', materialText: 'Kangaroo', shipTo: MILANO, shipToAddressId: null }])
    expect(lineFieldsOf(cells[0]!)).toEqual({ lineId: 'l1', note: 'Name on the back', materialText: 'Kangaroo', shipTo: { copy: MILANO, addressId: null } })
  })
  it('a note taken off is asked as an empty note, the order\'s address as "as the order"', () => {
    const cell = lineFieldCell({ lineId: 'l1', note: null, shipTo: 'AS_ORDER' }, line())
    expect(cell).toMatchObject({ note: '', shipToAsOrder: true })
    expect(lineFieldsOf(cell)).toEqual({ lineId: 'l1', note: null, shipTo: 'AS_ORDER' })
  })
  it('a cell of a size, and a whole line cancelled, ask no field', () => {
    expect(lineFieldsOf({ orderLineId: 'l1', size: '52', quantityBefore: 4, quantity: 6 })).toBeNull()
    expect(lineFieldsOf({ orderLineId: 'l1', size: null, quantityBefore: 6, quantity: 0 })).toBeNull()
  })
  it('changes no line of the amendment and moves no money', () => {
    const cells = changeCellsOf(ask({ lines: [{ lineId: 'l1', note: 'x' }] }), order())
    expect(amendmentLinesOf(cells, order().lines)).toEqual({ lines: [{ id: 'l1' }, { id: 'l2' }], changed: false })
    expect(colourKeepsTotal([...cells, { orderLineId: 'l2', size: 'M', quantityBefore: 10, quantity: 10, colourwayId: 'c2' }])).toBe(true)
    expect(colourKeepsTotal(cells)).toBe(false)
  })
  it('the same as the line says now is refused in words; nothing named too', () => {
    const problems = changeProblems(ask({ lines: [{ lineId: 'l1', note: 'As now' }, { lineId: 'l2' }, { lineId: 'lx', note: 'x' }] }), facts({ lineFields: now({ l1: { note: 'As now' } }) }))
    expect(problems.map((issue) => issue.path)).toEqual(['body/lineFields/0/note', 'body/lineFields/1', 'body/lineFields/2/lineId'])
    expect(problems[0]!.message).toBe('Line 1 already has this note.')
  })
  it('a cut line still takes a note and an address, never another material; a closed line takes none', () => {
    const cut = facts({ order: order({ lines: [line({ cut: { day: '2026-12-10', leather: true } }), line({ id: 'l2', seq: 2, closedShort: true })] }) })
    expect(changeProblems(ask({ lines: [{ lineId: 'l1', note: 'Soft box', shipTo: { copy: MILANO, addressId: null } }] }), cut)).toEqual([])
    expect(changeProblems(ask({ lines: [{ lineId: 'l1', materialText: 'Kangaroo' }] }), cut)[0]).toMatchObject({ path: 'body/lineFields/0/materialText/LEATHER_CUT' })
    expect(changeProblems(ask({ lines: [{ lineId: 'l2', note: 'x' }] }), cut)[0]).toMatchObject({ path: 'body/lineFields/0/note/CLOSED_SHORT' })
  })
  it('an order with a made-to-measure garment takes a note and an address, its sizes not', () => {
    const mtm = facts({ order: order({ lines: [line(), line({ id: 'm1', seq: 2, kind: 'MADE_TO_MEASURE', sizes: [{ size: '', quantity: 1 }] })] }) })
    expect(changeProblems(ask({ lines: [{ lineId: 'm1', note: 'Longer sleeves' }] }), mtm)).toEqual([])
    expect(changeProblems(ask({ cells: [{ lineId: 'l1', size: '52', quantity: 5 }], lines: [{ lineId: 'm1', note: 'x' }] }), mtm)[0]!.path).toBe('body/MADE_TO_MEASURE')
    expect(rulesOf(mtm.order, NO_CUTOFFS, TODAY).lines[1]).toMatchObject({ change: { code: 'MADE_TO_MEASURE' }, note: { possible: true }, address: { possible: true } })
  })
  it('an address is the same place whatever empty parts say', () => {
    expect(sameAddress(MILANO, { ...MILANO, line2: '' } as never)).toBe(true)
    expect(sameAddress(MILANO, TORINO)).toBe(false)
    expect(sameAddress(null, null)).toBe(true)
    expect(lineFieldsLeft({ lineId: 'l1', shipTo: 'AS_ORDER' }, NO_LINE_FIELDS)).toBeNull()
  })
})

describe('a change added to one that waits (review 8)', () => {
  const waiting = ask({ cells: [{ lineId: 'l1', size: '52', quantity: 6 }, { lineId: 'l2', size: 'M', quantity: 8 }], lines: [{ lineId: 'l1', note: 'First words', materialText: 'Kangaroo' }], requestedDate: '2027-01-10', note: 'Our season starts earlier.' })
  const waits = (over: Partial<ChangeFacts> = {}) => facts({ order: order({ openRequestDay: '2026-12-17', openTakesChange: true }), waiting, ...over })

  it('is asked while the change waits, and refused as before while a cancel or a counter-offer does', () => {
    expect(changeProblems(ask({ cells: [{ lineId: 'l1', size: '56', quantity: 1 }] }), waits())).toEqual([])
    expect(changeProblems(ask({ cells: [{ lineId: 'l1', size: '56', quantity: 1 }] }), facts({ order: order({ openRequestDay: '2026-12-17' }) }))[0]!.path).toBe('body/OPEN_REQUEST')
    const rules = rulesOf(waits().order, NO_CUTOFFS, TODAY)
    expect([rules.change.code, rules.cancel.code]).toEqual(['FREE', 'OPEN_REQUEST'])
  })
  it('holds everything asked: the newer answer per size and field, the words of both', () => {
    const merged = askedChange(ask({ cells: [{ lineId: 'l1', size: '52', quantity: 7 }, { lineId: 'l1', size: '56', quantity: 1 }], lines: [{ lineId: 'l1', note: 'Newer words' }, { lineId: 'l2', shipTo: { copy: TORINO, addressId: 'a1' } }], note: 'And one more.' }), waits())
    expect(merged).toEqual({
      cells: [{ lineId: 'l1', size: '52', quantity: 7 }, { lineId: 'l2', size: 'M', quantity: 8 }, { lineId: 'l1', size: '56', quantity: 1 }],
      colourways: [],
      lines: [{ lineId: 'l1', note: 'Newer words', materialText: 'Kangaroo' }, { lineId: 'l2', shipTo: { copy: TORINO, addressId: 'a1' } }],
      requestedDate: '2027-01-10',
      shipToTyped: null, shipToAddressId: null,
      note: 'Our season starts earlier.\nAnd one more.',
    })
  })
  it('a value asked back to what the order says is asked no more; with nothing left, the words say withdraw', () => {
    const back = ask({ cells: [{ lineId: 'l1', size: '52', quantity: 4 }], requestedDate: '2027-01-20' })
    expect(changeProblems(back, waits())).toEqual([])
    expect(askedChange(back, waits())).toMatchObject({ cells: [{ lineId: 'l2', size: 'M', quantity: 8 }], requestedDate: null })
    const one = ask({ cells: [{ lineId: 'l1', size: '52', quantity: 6 }] })
    expect(changeProblems(ask({ cells: [{ lineId: 'l1', size: '52', quantity: 4 }] }), waits({ waiting: one }))[0]!.path).toBe('body/NOTHING_LEFT')
    expect(changeProblems(ask({ cells: [{ lineId: 'l1', size: '52', quantity: 4 }] }), facts())[0]!.path).toBe('body/cells/0/quantity')
  })
  it('the two asks together never take every piece of a line', () => {
    const problems = changeProblems(ask({ cells: [{ lineId: 'l1', size: '54', quantity: 0 }] }), waits({ waiting: ask({ cells: [{ lineId: 'l1', size: '52', quantity: 0 }] }) }))
    expect(problems).toEqual([{ path: 'body/cells', message: 'Every piece of line 1 is asked away: ask to cancel that line instead.', words: { en: 'Every piece of line 1 is asked away: ask to cancel that line instead.', it: 'Così nella riga 1 non resta nessun pezzo: chiedete di annullare la riga.' } }])
  })
  it('a colour that waits keeps its sizes as both asks say; its own colour again takes it back', () => {
    const colourways = new Map([['l1', new Map([['blue', new Set(['52', '54', '56'])]])]])
    const coloured = waits({ waiting: ask({ colourways: [{ lineId: 'l1', colourwayId: 'blue' }] }), colourways })
    const added = ask({ cells: [{ lineId: 'l1', size: '52', quantity: 5 }] })
    expect(changeCellsOf(askedChange(added, coloured), coloured.order)).toEqual([
      { orderLineId: 'l1', size: '52', quantityBefore: 4, quantity: 5, colourwayId: 'blue' },
      { orderLineId: 'l1', size: '54', quantityBefore: 2, quantity: 2, colourwayId: 'blue' },
    ])
    const own = ask({ cells: [{ lineId: 'l2', size: 'L', quantity: 1 }], colourways: [{ lineId: 'l1', colourwayId: null }] })
    expect(changeProblems(own, coloured)).toEqual([])
    expect(askedChange(own, coloured).colourways).toEqual([])
    expect(changeProblems(own, facts({ colourways }))[0]).toMatchObject({ path: 'body/colourways/0/colourwayId' })
  })
  it('an address of the whole order: the newer one is the one, typed or picked; it alone is a change', () => {
    const typed = { line1: 'Seed road 9', postalCode: '00000', city: 'Seedville', country: 'DE' }
    const now = { order: order(), requestedDate: null, lines: new Map() }
    const picked = ask({ shipToAddressId: 'a1' })
    expect(mergedChange(picked, ask({ shipToTyped: typed }), now)).toMatchObject({ shipToAddressId: null, shipToTyped: typed })
    expect(mergedChange(ask({ shipToTyped: typed }), picked, now)).toMatchObject({ shipToAddressId: 'a1', shipToTyped: null })
    expect(mergedChange(ask({ shipToTyped: typed }), ask({ requestedDate: '2027-02-01' }), now)).toMatchObject({ shipToTyped: typed, requestedDate: '2027-02-01' })
    expect(isEmptyChange(ask({ shipToTyped: typed }))).toBe(false)
    expect(changeOfCells([], { requestedDate: null, shipToAddressId: null, shipToTyped: typed, note: null })).toMatchObject({ shipToTyped: typed })
  })

  it('a stored change reads back as the ask it was', () => {
    const cells = changeCellsOf(waiting, order())
    expect(changeOfCells(cells, { requestedDate: '2027-01-10', shipToAddressId: null, note: 'Our season starts earlier.' })).toEqual({ ...waiting, colourways: [], shipToAddressId: null, shipToTyped: null })
  })
  it('the same merge whatever order the lines are named in', () => {
    const one = mergedChange(waiting, ask({ lines: [{ lineId: 'l1', materialText: 'Cowhide' }] }), { order: order(), requestedDate: null, lines: now() })
    expect(one.lines).toEqual([{ lineId: 'l1', note: 'First words', materialText: 'Cowhide' }])
  })
  it('the words: the earlier first, the same words once', () => {
    expect([joinedNote('a', 'b'), joinedNote('a', ' a '), joinedNote(null, 'b'), joinedNote('a', undefined), joinedNote('', null)]).toEqual(['a\nb', 'a', 'b', 'a', null])
  })
})

describe('what a waiting request changes from, read from the order as it is now (review 17)', () => {
  const sizes = (entries: Record<string, Record<string, number>>) => new Map(Object.entries(entries).map(([id, own]) => [id, new Map(Object.entries(own))]))
  it('the pieces asked stay, the ones before are the order\'s now; a whole line reads its total', () => {
    expect(cellsAsNow([{ orderLineId: 'l1', size: '52', quantityBefore: 4, quantity: 6 }, { orderLineId: 'l1', size: null, quantityBefore: 6, quantity: 6, note: 'x' }, { orderLineId: 'l2', size: null, quantityBefore: 10, quantity: 0 }], sizes({ l1: { '52': 5, '54': 2 }, l2: { M: 3 } }))).toEqual([
      { orderLineId: 'l1', size: '52', quantityBefore: 5, quantity: 6 },
      { orderLineId: 'l1', size: null, quantityBefore: 7, quantity: 7, note: 'x' },
      { orderLineId: 'l2', size: null, quantityBefore: 3, quantity: 0 },
    ])
  })
  it('another colour takes every size the line has now: none is lost, one gone is not made', () => {
    const asked = [{ orderLineId: 'l1', size: '52', quantityBefore: 4, quantity: 4, colourwayId: 'blue' }, { orderLineId: 'l1', size: '54', quantityBefore: 2, quantity: 3, colourwayId: 'blue' }, { orderLineId: 'l1', size: '56', quantityBefore: 1, quantity: 1, colourwayId: 'blue' }]
    expect(cellsAsNow(asked, sizes({ l1: { '52': 6, '54': 2, '58': 1 } }))).toEqual([
      { orderLineId: 'l1', size: '52', quantityBefore: 6, quantity: 6, colourwayId: 'blue' },
      { orderLineId: 'l1', size: '54', quantityBefore: 2, quantity: 3, colourwayId: 'blue' },
      { orderLineId: 'l1', size: '58', quantityBefore: 1, quantity: 1, colourwayId: 'blue' },
    ])
    expect(cellsAsNow(asked, new Map())).toEqual(asked)
  })
})

it('an office change of a line with an open ask says which lines (review 17)', () => {
  expect(lineHasOpenAskWords([2]).en).toContain('Line 2: the customer asked a change')
  expect(lineHasOpenAskWords([7, 2]).it).toContain('Righe 2, 7:')
})
