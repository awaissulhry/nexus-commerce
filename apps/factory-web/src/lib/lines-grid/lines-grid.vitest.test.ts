import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../i18n/messages'
import type { Locale } from '../i18n/locales'
import { ADD_ROWS, START_ROWS, addEmpties, emptiesAfterUse, gridRowsOf, inputOfEdit, newValue, numberOf, pickValue, startEmpties, wordsValue, writesSomething, type LinesGridColumn } from './model'
import { filterChoices, matchChoice, parseTsv, pastePlan, writesOfPaste, type PasteColumn } from './paste'
import { hiddenCount, isHidden, labelMapOf, layoutOfJson, layoutOfPreferences, preferencesOfLayout, shownColumns, START_LAYOUT, type GridLayout } from './labels'
import { gridMoney, lineTotalOf, priceCheckCounts, priceCheckOf, priceCheckWords, stateFaceOf, LINE_STATES } from './prices'
import { MONEY_DOTS, maskText } from '../money-privacy/mask'

const words = (locale: Locale, reader: 'office' | 'outside' = 'office') => createTranslator(locale, catalogueFor(locale, 'lines-grid', reader))

describe('the empty rows (N3)', () => {
  const minter = () => {
    let n = 0
    return () => `new:${++n}`
  }
  it('a new order starts with 6 empty rows; a draft with lines fills up to 6, at least one', () => {
    expect(startEmpties(0, minter())).toHaveLength(START_ROWS)
    expect(startEmpties(4, minter())).toHaveLength(2)
    expect(startEmpties(9, minter())).toHaveLength(1)
  })
  it('using the last empty row makes a new one; using another one does not', () => {
    const mint = minter()
    expect(emptiesAfterUse(['new:a', 'new:b'], ['new:a'], mint)).toEqual(['new:b'])
    expect(emptiesAfterUse(['new:b'], ['new:b'], mint)).toEqual(['new:1'])
  })
  it('Add lines adds 6', () => {
    expect(addEmpties(['new:a'], minter())).toHaveLength(1 + ADD_ROWS)
  })
  it('a line keeps the client key of the empty row it came from', () => {
    const rows = gridRowsOf([{ id: 'L1' }, { id: 'L2' }], (line) => line.id, new Map([['L2', 'new:3']]), ['new:4'])
    expect(rows.map((row) => row.key)).toEqual(['L1', 'new:3', 'new:4'])
    expect(rows[2]!.line).toBeNull()
  })
  it('an empty row with nothing in it is never sent', () => {
    expect(writesSomething({ key: 'new:1', lineId: null, cells: { note: { kind: 'clear' } } })).toBe(false)
    expect(writesSomething({ key: 'new:1', lineId: null, cells: { pieces: { kind: 'number', value: null } } })).toBe(false)
    expect(writesSomething({ key: 'new:1', lineId: null, cells: { note: { kind: 'words', text: 'Logo back' } } })).toBe(true)
  })
})

describe("what an editor reports becomes the write's input", () => {
  const options = [{ value: 'S1', label: 'Race suit No. 27' }]
  it('a pick, own words, New…, a number, a clear', () => {
    expect(inputOfEdit(pickValue('S1'), { kind: 'list', options: () => options }, options)).toEqual({ kind: 'pick', value: 'S1', label: 'Race suit No. 27' })
    expect(inputOfEdit(wordsValue('cardboard tags 5 × 9 cm'), { kind: 'list', options: () => options, words: true }, options)).toEqual({ kind: 'words', text: 'cardboard tags 5 × 9 cm' })
    expect(inputOfEdit(newValue('suit t'), { kind: 'list', options: () => options }, options)).toEqual({ kind: 'new', typed: 'suit t' })
    expect(inputOfEdit('12', { kind: 'number' }, [])).toEqual({ kind: 'number', value: 12 })
    expect(inputOfEdit('', { kind: 'text' }, [])).toEqual({ kind: 'clear' })
  })
  it('a typed number: a comma or a point; words are not a number', () => {
    expect(numberOf('9,50')).toBe(9.5)
    expect(numberOf('')).toBeNull()
    expect(numberOf('two')).toBeNaN()
  })
})

describe('the paste from Excel (N4)', () => {
  it('reads tabs, line breaks and quoted cells', () => {
    expect(parseTsv('a\tb\r\nc\t"d\te"\n')).toEqual([
      ['a', 'b'],
      ['c', 'd\te'],
    ])
    expect(parseTsv('"x ""y"""\t1')).toEqual([['x "y"', '1']])
  })

  const shown: PasteColumn[] = [
    { id: 'product', label: 'Product', pasteable: true },
    { id: 'colour', label: 'Colour', pasteable: true },
    { id: 'size', label: 'Size', pasteable: true },
    { id: 'pieces', label: 'Pieces', aliases: ['Qty'], pasteable: true },
    { id: 'files', label: 'Files', pasteable: false },
    { id: 'price', label: 'Your price', pasteable: true, money: true },
  ]

  it('without names: the block lands from the focused cell, column after column', () => {
    const plan = pastePlan(parseTsv('Race suit No. 27\tRed\t48\t2\nCardboard tags\t\t5 × 9 cm\t500'), { shown, startColumn: 'product', startRow: 3, prices: true })
    expect(plan.header).toBe(false)
    expect(plan.rows).toEqual([
      { at: 3, cells: { product: 'Race suit No. 27', colour: 'Red', size: '48', pieces: '2' } },
      { at: 4, cells: { product: 'Cardboard tags', size: '5 × 9 cm', pieces: '500' } },
    ])
  })
  it('a first row of column names places each column by its name (and an other name)', () => {
    const plan = pastePlan(parseTsv('Qty\tProduct\tSomething\n3\tRace suit No. 27\tx'), { shown, startColumn: 'size', startRow: 0, prices: true })
    expect(plan.header).toBe(true)
    expect(plan.rows).toEqual([{ at: 0, cells: { pieces: '3', product: 'Race suit No. 27' } }])
  })
  it('MONEY WALL: a price column is never written for a person without the price right', () => {
    const plan = pastePlan(parseTsv('Product\tYour price\nRace suit\t560'), { shown: shown.filter((column) => !column.money), all: shown, startColumn: 'product', startRow: 0, prices: false })
    expect(plan.rows).toEqual([{ at: 0, cells: { product: 'Race suit' } }])
    expect(plan.leftOut).toEqual(['Your price'])
  })
  it('a column that takes no paste (Files) and a blank row are left out', () => {
    const plan = pastePlan(parseTsv('2\ta.pdf\n\t\n4\t'), { shown, startColumn: 'pieces', startRow: 0, prices: true })
    expect(plan.rows).toEqual([
      { at: 0, cells: { pieces: '2' } },
      { at: 1, cells: { pieces: '4' } },
    ])
    expect(plan.leftOut).toEqual(['Files'])
  })

  type Line = { id: string; product: string }
  const products = [
    { value: 'S27', label: 'Race suit No. 27', searchText: 'SR-27' },
    { value: 'TS', label: 'Team T-shirt 2027' },
  ]
  const columns: LinesGridColumn<Line>[] = [
    { colId: 'product', band: 'what', label: 'Product', text: (line) => line?.product ?? '', edit: { kind: 'list', options: () => products, words: true } },
    { colId: 'pieces', band: 'howMany', label: 'Pieces', text: () => '', edit: { kind: 'number' } },
    { colId: 'note', band: 'howMany', label: 'Note', text: () => '', edit: { kind: 'text' } },
  ]
  it('words that match a product pick it; other words become Other; rows past the end are new rows; ONE write', () => {
    const rows = gridRowsOf<Line>([{ id: 'L1', product: 'x' }], (line) => line.id, new Map(), ['new:1'])
    const plan = pastePlan(parseTsv('race suit no. 27\t2\nSR-27\t3\ncardboard tags\t500'), { shown: columns.map((column) => ({ id: column.colId, label: column.label, pasteable: true })), startColumn: 'product', startRow: 0, prices: true })
    let n = 9
    const { writes, added } = writesOfPaste(plan, rows, columns, (line) => line.id, () => `new:${++n}`)
    expect(added).toEqual(['new:10'])
    expect(writes).toEqual([
      { key: 'L1', lineId: 'L1', cells: { product: { kind: 'pick', value: 'S27', label: 'Race suit No. 27' }, pieces: { kind: 'number', value: 2 } } },
      { key: 'new:1', lineId: null, cells: { product: { kind: 'pick', value: 'S27', label: 'Race suit No. 27' }, pieces: { kind: 'number', value: 3 } } },
      { key: 'new:10', lineId: null, cells: { product: { kind: 'words', text: 'cardboard tags' }, pieces: { kind: 'number', value: 500 } } },
    ])
  })
  it('the list search finds by every typed word, in its groups', () => {
    expect(filterChoices('suit tag', [{ value: 'a', label: 'Race suit No. 27', group: 'Your designs' }, { value: 'b', label: 'Suit tag · woven', group: 'Factory' }, { value: 'c', label: 'Gloves' }]).map((option) => option.value)).toEqual(['b'])
    expect(matchChoice('team t-shirt 2027', products)?.value).toBe('TS')
    expect(matchChoice('Team', products)).toBeNull()
  })
})

describe('ONE label map and the layout (N6, D4)', () => {
  type Line = Record<string, never>
  const col = (id: string, label: string, extra: Partial<LinesGridColumn<Line>> = {}): LinesGridColumn<Line> => ({ colId: id, band: 'what', label, text: () => '', ...extra })
  const columns = [col('product', 'Product', { alwaysShown: true }), col('material', 'Material'), col('colour', 'Colour'), col('person', 'Person', { hiddenAtFirst: true }), col('own:rider', 'Rider name', { own: true }), col('price', 'Your price', { money: true })]
  it('a rename names our column and an own column alike; the rest keep their names', () => {
    const layout: GridLayout = { hidden: null, order: [], labels: { material: 'Fabric', 'own:rider': 'Rider' } }
    expect(labelMapOf(columns, layout)).toEqual({ product: 'Product', material: 'Fabric', colour: 'Colour', person: 'Person', 'own:rider': 'Rider', price: 'Your price' })
  })
  it('Person starts hidden; Product can never be hidden; money only with the price data', () => {
    expect(isHidden(columns[3]!, START_LAYOUT)).toBe(true)
    expect(isHidden(columns[0]!, { hidden: ['product'], order: [], labels: {} })).toBe(false)
    expect(shownColumns(columns, START_LAYOUT, false).map((column) => column.colId)).toEqual(['product', 'material', 'colour', 'own:rider'])
    expect(hiddenCount(columns, START_LAYOUT, true)).toBe(1)
  })
  it('the Customise window round trip: hide Colour, rename Material to Fabric, move the own column first', () => {
    const value = preferencesOfLayout(columns, START_LAYOUT)
    const next = layoutOfPreferences(columns, { ...value, visibleColumns: value.visibleColumns.filter((id) => id !== 'colour'), columnOrder: ['own:rider', ...value.columnOrder!.filter((id) => id !== 'own:rider')] }, { material: 'Fabric', colour: 'Colour' })
    expect(next.hidden).toEqual(['colour', 'person'])
    expect(next.labels).toEqual({ material: 'Fabric' })
    expect(shownColumns(columns, next, true).map((column) => column.colId)).toEqual(['own:rider', 'product', 'material', 'price'])
    expect(layoutOfJson(JSON.stringify(next))).toEqual(next)
    expect(layoutOfJson('nonsense')).toEqual(START_LAYOUT)
  })
})

describe('the price check words (O5; lead 12-17: factory − brand on BOTH doors)', () => {
  it('the office: brand € 545.00 beside factory € 560.00 reads ≠ +15.00 (the design: no currency mark)', () => {
    const check = priceCheckOf('545.00', '560.00')
    expect(check).toEqual({ kind: 'differs', diff: 15 })
    expect(priceCheckWords(check, 'en', words('en', 'office'))).toBe('≠ +15.00')
  })
  it('the customer portal: the same two prices read the same sign, ≠ +15.00', () => {
    expect(priceCheckWords(priceCheckOf('545.00', '560.00'), 'en', words('en', 'outside'))).toBe('≠ +15.00')
    expect(priceCheckWords(priceCheckOf('545.00', '560.00'), 'it', words('it', 'outside'))).toBe('≠ +15,00')
  })
  it('a brand price above the factory price is a minus', () => {
    expect(priceCheckWords(priceCheckOf('600', '560'), 'en', words('en'))).toBe('≠ −40.00')
  })
  it('same, no brand price, no factory price', () => {
    expect(priceCheckWords(priceCheckOf('9.5', '9.50'), 'en', words('en'))).toBe('✓ same')
    expect(priceCheckWords(priceCheckOf(null, '610.00'), 'en', words('en'))).toBe('— no brand price')
    expect(priceCheckWords(priceCheckOf('0.10', null), 'it', words('it'))).toBe('— nessun prezzo della fabbrica')
    expect(priceCheckCounts([priceCheckOf('1', '1'), priceCheckOf('1', '2'), priceCheckOf(null, '2'), priceCheckOf('545', '560')])).toEqual({ same: 1, differ: 2, noBrand: 1 })
  })
  it('every amount goes through ONE writer; a line total is price × pieces', () => {
    expect(gridMoney('560', 'EUR', 'en')).toBe('€ 560.00')
    expect(gridMoney(null, 'EUR', 'en')).toBe('')
    expect(lineTotalOf('560.00', 2)).toBe(1120)
    expect(gridMoney(lineTotalOf('54.55', 3), 'EUR', 'en')).toBe('€ 163.65')
  })
  it('the money eye (N18) hides the grid\'s amounts and the Same? difference, not the pieces', () => {
    expect(maskText(gridMoney('560', 'EUR', 'en'))).toBe(`€ ${MONEY_DOTS}`)
    expect(maskText(priceCheckWords(priceCheckOf('545.00', '560.00'), 'en', words('en', 'outside')))).toBe(`≠ ${MONEY_DOTS}`)
    expect(maskText(priceCheckWords(priceCheckOf('600', '560'), 'it', words('it')))).toBe(`≠ ${MONEY_DOTS}`)
    expect(maskText('12')).toBeNull()
    expect(lineTotalOf(null, 2)).toBeNull()
  })
})

describe('the Status words (O1)', () => {
  it('every state has its words in both languages and both doors', () => {
    for (const locale of ['en', 'it'] as const)
      for (const reader of ['office', 'outside'] as const) {
        const t = words(locale, reader)
        for (const state of LINE_STATES) expect(t(stateFaceOf(state, 'portal').words)).not.toContain('state.')
      }
    expect(words('en')('state.NEW')).toBe('New · waits')
    expect(words('en', 'outside')('state.COUNTER')).toBe('Counter-offer · your turn')
  })
  it('the office adds Confirm… on a new line and Answer… on a change; the portal adds none', () => {
    expect(stateFaceOf('NEW', 'office')).toEqual({ words: 'state.NEW', tone: 'warning', verb: 'confirm' })
    expect(stateFaceOf('CHANGE', 'office').verb).toBe('answer')
    expect(stateFaceOf('NEW', 'portal').verb).toBeNull()
    expect(stateFaceOf('CONFIRMED', 'portal').tone).toBe('success')
    expect(words('it')('state.verb.confirm')).toBe('Conferma…')
  })
})
