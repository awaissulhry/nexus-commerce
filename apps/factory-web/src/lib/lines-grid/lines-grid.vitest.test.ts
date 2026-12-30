import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator, messagesFor } from '../i18n/messages'
import type { Locale } from '../i18n/locales'
import { ADD_ROWS, START_ROWS, addEmpties, afterAnswers, cardsAfterUse, emptiesAfterUse, gridRowsOf, inputOfEdit, keepValue, newRowKey, newValue, pickValue, startEmpties, typedInto, withRefused, wordsValue, writesSomething, type GridRow, type GridRowActions, type LinesGridColumn, type RowWrite, type Unsaved } from './model'
import { enterTakes, filterChoices, isCurrent, matchChoice, takesRow } from './choices'
import { parseTsv, pastePlan, writesOfPaste, type PasteColumn } from './paste'
import { plainNumber, unclearIn } from './numbers'
import { hiddenCount, isHidden, labelOf, layoutOfPreferences, preferencesOfLayout, shownColumns, START_LAYOUT, type GridLayout } from './labels'
import { gridMoney, lineTotalOf, priceCheckCounts, priceCheckOf, priceCheckWords, stateFaceOf, LINE_STATES } from './prices'
import { MONEY_DOTS, maskText } from '../money-privacy/mask'
import { GridCell, markOf, refusalOf, savedSeen, typedSeen } from './view/cells'
import { ChangesBar } from './view/ChangesBar'
import { LineCards, rowMenuOf } from './view/LineCards'
import { ListCellEditor } from './view/ListCellEditor'
import { TickedBar } from './view/TickedBar'
import { SaveWords } from './view/LinesGrid'
import { I18nProvider } from '../i18n/provider'
import { sums } from '../testing/sums'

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
    // A phone: one empty card waits; after a paste all stand until its last row is a line, then one again.
    expect([cardsAfterUse(1, 1, false), cardsAfterUse(3, 1, false)]).toEqual([1, 2])
    expect([cardsAfterUse(Number.POSITIVE_INFINITY, 1, true), cardsAfterUse(Number.POSITIVE_INFINITY, 1, false)]).toEqual([Number.POSITIVE_INFINITY, 1])
  })
  it('Add lines adds 6', () => {
    expect(addEmpties(['new:a'], minter())).toHaveLength(1 + ADD_ROWS)
  })
  it('an empty row whose line came back is that line now: one row, the same key, never redrawn', () => {
    const rows = gridRowsOf([{ id: 'L1' }, { id: 'r-3' }], (line) => line.id, ['r-3', 'r-4'])
    expect(rows.map((row) => [row.key, row.line !== null])).toEqual([
      ['L1', true],
      ['r-3', true],
      ['r-4', false],
    ])
  })
  it('an empty row’s own key is one the batch route takes', () => {
    expect(newRowKey()).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    expect(newRowKey()).not.toBe(newRowKey())
  })
  it('an empty row with nothing in it is never sent', () => {
    expect(writesSomething({ key: 'r-1', cells: { note: { kind: 'clear' } } })).toBe(false)
    expect(writesSomething({ key: 'r-1', cells: { pieces: { kind: 'number', value: null } } })).toBe(false)
    expect(writesSomething({ key: 'r-1', cells: { note: { kind: 'words', text: 'Logo back' } } })).toBe(true)
  })
})

describe('a refused row (the words stand in the row; the typed value stays; the next good write clears it)', () => {
  const size: RowWrite = { key: 'r-1', cells: { size: { kind: 'words', text: '48' } } }
  const refused = { key: 'r-1', ok: false, cell: 'pieces', words: 'Type how many pieces of this size.' } as const
  const none: Unsaved = new Map()
  const context = (unsaved: Unsaved, shown = ['product', 'size', 'pieces']) => ({ unsaved, shown: new Set(shown), firstChoice: 'product' })

  it('the words stand in the cell they are about, on no other cell and no other row', () => {
    const unsaved = afterAnswers(typedInto(none, [size]), [size], [refused])
    expect(refusalOf({ key: 'r-1' }, 'pieces', context(unsaved))).toBe(refused.words)
    expect(refusalOf({ key: 'r-1' }, 'size', context(unsaved))).toBeNull()
    expect(refusalOf({ key: 'r-2' }, 'pieces', context(unsaved))).toBeNull()
    expect(unsaved.get('r-1')!.cells).toEqual(size.cells) // what was typed stays
  })
  it('a hidden column’s refusal stands in Product', () => {
    const unsaved = afterAnswers(typedInto(none, [size]), [size], [{ ...refused, cell: 'deliver' }])
    expect(refusalOf({ key: 'r-1' }, 'product', context(unsaved))).toBe(refused.words)
  })
  it('the whole call failed: every typed cell of the row says it', () => {
    const unsaved = afterAnswers(typedInto(none, [size]), [size], [{ ...refused, cell: null }])
    expect(refusalOf({ key: 'r-1' }, 'size', context(unsaved))).toBe(refused.words)
    expect(refusalOf({ key: 'r-1' }, 'product', context(unsaved))).toBeNull()
  })
  it('the row’s next write takes the refused cells along, and its good answer clears the row', () => {
    const before = afterAnswers(typedInto(none, [size]), [size], [refused])
    const pieces: RowWrite = { key: 'r-1', cells: { pieces: { kind: 'number', value: 2 } } }
    const typed = typedInto(before, [pieces])
    const [sent] = withRefused([pieces], typed)
    expect(sent).toEqual({ key: 'r-1', cells: { ...size.cells, ...pieces.cells } })
    expect(afterAnswers(typed, [sent!], [{ key: 'r-1', ok: true }]).size).toBe(0)
  })
  it('a cell typed while the write was out stays, without the old words', () => {
    const before = typedInto(none, [size])
    const note: RowWrite = { key: 'r-1', cells: { note: { kind: 'words', text: 'Logo back' } } }
    const after = afterAnswers(typedInto(before, [note]), [size], [{ key: 'r-1', ok: true }])
    expect(after.get('r-1')).toEqual({ cells: note.cells, refusal: null })
  })
  it('a row without a refusal sends only what was typed', () => {
    expect(withRefused([size], typedInto(none, [size]))).toEqual([size])
  })
  it('a size before its pieces: quiet while the person is in the row, red once the row is left; it is never said to be saved', () => {
    const unsaved = afterAnswers(typedInto(none, [size]), [size], [{ ...refused, waits: true }])
    expect(refusalOf({ key: 'r-1' }, 'pieces', { ...context(unsaved), waitsHere: 'r-1' })).toBeNull()
    expect(refusalOf({ key: 'r-1' }, 'pieces', { ...context(unsaved), waitsHere: null })).toBe(refused.words)
    const bar = (waitsHere: string | null) => renderToStaticMarkup(createElement(SaveWords, { save: { kind: 'idle' }, unsaved, waitsHere, saved: 'Saved 14:02', t: words('en') }))
    for (const [here, look] of [['r-1', 'is-waits'], [null, 'is-refused']] as const) {
      expect(bar(here)).toContain(look)
      expect(bar(here)).toContain(refused.words)
      expect(bar(here)).not.toContain('Saved')
    }
  })
  it('the bar says the refused rows over a note of a paste, and counts them', () => {
    const two = afterAnswers(none, [size], [refused, { ...refused, key: 'r-2' }])
    const bar = renderToStaticMarkup(createElement(SaveWords, { save: { kind: 'note', words: 'Pasted, without: Files' }, unsaved: two, waitsHere: null, saved: null, t: words('en') }))
    expect(bar).toContain('2 rows not saved')
  })
  it('the host’s words on a saved cell (what holds Send): in that cell, in Product when its column is hidden, away while it is typed anew', () => {
    const marks = [{ key: 'r-1', cell: 'colour', words: 'Red is no longer made.' }]
    const at = (unsaved: Unsaved, shown?: string[]) => ({ ...context(unsaved, shown), marks })
    expect(markOf({ key: 'r-1' }, 'colour', at(none, ['product', 'colour']))).toBe('Red is no longer made.')
    expect(markOf({ key: 'r-1' }, 'product', at(none, ['product', 'colour']))).toBeNull()
    expect(markOf({ key: 'r-2' }, 'colour', at(none, ['product', 'colour']))).toBeNull()
    expect(markOf({ key: 'r-1' }, 'product', at(none))).toBe('Red is no longer made.')
    expect(markOf({ key: 'r-1' }, 'colour', at(typedInto(none, [{ key: 'r-1', cells: { colour: { kind: 'words', text: 'Blue' } } }]), ['product', 'colour']))).toBeNull()
  })
})

describe('the keys of an open list', () => {
  it('Tab takes the marked row only when the person typed or moved in the list; Enter always, but never the value the cell has', () => {
    const passing = { meant: false, own: false }
    expect([takesRow('Tab', passing), takesRow('Tab', { meant: true, own: false }), takesRow('Tab', { meant: false, own: true })]).toEqual([false, true, false])
    expect([takesRow('Enter', passing), takesRow('Enter', { meant: false, own: true }), takesRow('Enter', { meant: true, own: true })]).toEqual([true, false, true])
    expect([isCurrent({ value: 'p1', label: 'Seed jacket' }, 'Seed jacket'), isCurrent({ value: 'p1', label: 'Seed jacket' }, 'p1'), isCurrent({ value: '', label: '' }, '')]).toEqual([true, true, false])
  })
  describe('Enter takes what a person typed in full, or the only one that fits; it never picks for them', () => {
    const suit = (no: string, code: string, group = 'Your designs') => ({ value: code, label: `Race suit No. ${no}`, sub: 'Race suit', searchText: code, group })
    const suits = [suit('46', 'ST-0008'), suit('8', 'ST-0007'), suit('27', 'ST-0011', 'The factory’s range'), suit('80', 'ST-0030', 'The factory’s range')]
    const taken = (query: string, options = suits): string | null => { const found = filterChoices(query, options); return found[enterTakes(query, found)]?.label ?? null }
    it('the name typed in full wins over a code that only holds its number, and stands first', () => {
      expect(filterChoices('Race suit No. 8', suits).map((option) => option.label)).toEqual(['Race suit No. 8', 'Race suit No. 46', 'Race suit No. 80'])
      expect([taken('Race suit No. 8'), taken('race suit no. 8 '), taken('Race suit No. 46')]).toEqual(['Race suit No. 8', 'Race suit No. 8', 'Race suit No. 46'])
    })
    it('a code typed in full; the only one that fits; several: none', () => {
      expect([taken('ST-0011'), taken('27'), taken('Race suit'), taken('ST-00'), taken('')]).toEqual(['Race suit No. 27', 'Race suit No. 27', null, null, null])
      expect(taken('', [suits[0]!])).toBe('Race suit No. 46')
    })
    it('a kind is shared: typed in full it takes nothing while several are of it', () => {
      expect([taken('Race suit', suits.slice(0, 2)), taken('race suit', [suits[0]!])]).toEqual([null, 'Race suit No. 46'])
    })
    it('two products of the very same name: none, the person picks', () => {
      expect(taken('Race suit No. 5', [suit('5', 'ST-0009'), suit('5', 'ST-0013'), suit('55', 'ST-0040')])).toBeNull()
    })
    it('a name that starts so stands before one that only holds it; the groups stay together, the best one on top', () => {
      const gloves = [{ value: 'a', label: 'Winter gloves', group: 'A' }, { value: 'b', label: 'Warm liner for gloves', group: 'A' }, { value: 'c', label: 'Gloves', group: 'B' }, { value: 'd', label: 'Gloves, short', group: 'B' }]
      expect(filterChoices('gloves', gloves).map((option) => option.value)).toEqual(['c', 'd', 'a', 'b'])
    })
  })
  it('a screen reader hears that a list is open, its marked row, and how to leave it', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = catalogueFor(locale, 'lines-grid', 'outside') as Record<string, string>
      const labels = { search: 'Search', keysHint: '', newLabel: '', newHint: '', other: '', otherHint: '', otherWords: () => '', none: '', ownWords: '', takeWords: '', backToList: '', reading: '', several: () => '', spoken: words['list.spoken']!, spokenSheet: words['list.spokenSheet']! }
      const html = renderToStaticMarkup(createElement(ListCellEditor, { value: 'Seed suit', options: [{ value: 'p1', label: 'Seed jacket' }, { value: 'p2', label: 'Seed suit' }], labels, label: 'Product' }))
      const marked = /aria-activedescendant="([^"]+)"/.exec(html)![1]!
      expect(html).toMatch(/role="combobox"[^>]*aria-expanded="true"|aria-expanded="true"[^>]*role="combobox"/)
      expect(html.slice(html.indexOf(`id="${marked}"`)), 'the list opens on the cell’s own value').toMatch(/^[^>]*>[\s\S]*?Seed suit/)
      expect(html).toContain(words['list.spoken']!.replace(/'/g, '&#x27;'))
      expect(words['list.spoken']).toMatch(/Tab/)
    }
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
    // The Factory price with its tick (design 4): the number, and that it is kept as the agreed price. No price: nothing to keep.
    expect(inputOfEdit(keepValue('575,00'), { kind: 'number' }, [])).toEqual({ kind: 'number', value: 575, keep: true })
    expect(inputOfEdit(keepValue(''), { kind: 'number' }, [])).not.toHaveProperty('keep')
  })
  it('a typed number: a comma or a point; words are not a number', () => {
    const typed = (text: string) => inputOfEdit(text, { kind: 'number' }, [])
    expect(typed('9,50')).toEqual({ kind: 'number', value: 9.5 })
    expect(typed('')).toEqual({ kind: 'number', value: null })
    expect(typed('two')).toEqual({ kind: 'number', value: Number.NaN, text: 'two' }) // the cell keeps what was typed
  })
})

describe('the fill handle (the lead’s point 3): a list cell’s plain text picks its choice, as a paste does', () => {
  const list = (options: { value: string; label: string; searchText?: string }[], words = true) => ({ kind: 'list' as const, options: () => options, words })
  const filled = (text: string, options: { value: string; label: string; searchText?: string }[], words = true) => inputOfEdit(text, list(options, words), options)
  it('Product and Colour dragged down are picked, never made into Other', () => {
    expect(filled('Race suit No. 27', [{ value: 'S27', label: 'Race suit No. 27', searchText: 'SR-27' }])).toEqual({ kind: 'pick', value: 'S27', label: 'Race suit No. 27' })
    expect(filled('Black', [{ value: 'C1', label: 'Black' }, { value: 'C2', label: 'Black and red' }])).toEqual({ kind: 'pick', value: 'C1', label: 'Black' })
  })
  it('own words go down as words; an own Yes / No or Choice column is picked; a cleared cell is cleared', () => {
    expect(filled('Cardboard tags', [{ value: 'S27', label: 'Race suit No. 27' }])).toEqual({ kind: 'words', text: 'Cardboard tags' })
    expect(filled('Yes', [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }], false)).toEqual({ kind: 'pick', value: 'yes', label: 'Yes' })
    expect(filled('', [{ value: 'yes', label: 'Yes' }])).toEqual({ kind: 'clear' })
  })
  it('two choices of the same name are not guessed: the cell says so', () => {
    expect(filled('Race suit', [{ value: 'S1', label: 'Race suit' }, { value: 'S2', label: 'Race suit' }])).toEqual({ kind: 'unclear', text: 'Race suit', say: { key: 'unclear.choice', params: { count: 2, name: 'Race suit' } } })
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
    const rows = gridRowsOf<Line>([{ id: 'L1', product: 'x' }], (line) => line.id, ['r-1'])
    const plan = pastePlan(parseTsv('race suit no. 27\t2\nSR-27\t3\ncardboard tags\t500'), { shown: columns.map((column) => ({ id: column.colId, label: column.label, pasteable: true })), startColumn: 'product', startRow: 0, prices: true })
    let n = 9
    const { writes, added, leftOut } = writesOfPaste(plan, rows, columns, () => `r-${++n}`)
    expect(added).toEqual(['r-10'])
    expect(leftOut).toEqual([])
    expect(writes).toEqual([
      { key: 'L1', cells: { product: { kind: 'pick', value: 'S27', label: 'Race suit No. 27' }, pieces: { kind: 'number', value: 2 } } },
      { key: 'r-1', cells: { product: { kind: 'pick', value: 'S27', label: 'Race suit No. 27' }, pieces: { kind: 'number', value: 3 } } },
      { key: 'r-10', cells: { product: { kind: 'words', text: 'cardboard tags' }, pieces: { kind: 'number', value: 500 } } },
    ])
  })
  it('a word a cell cannot take is said, never dropped quietly: a list without own words, a cell held in that row', () => {
    const yesNo: LinesGridColumn<Line> = { colId: 'own:c1', band: 'yours', label: 'Reflective', text: () => '', edit: { kind: 'list', options: () => [{ value: 'yes', label: 'Yes' }] } }
    const held: LinesGridColumn<Line> = { ...columns[1]!, editable: () => false }
    const rows = gridRowsOf<Line>([{ id: 'L1', product: 'x' }], (line) => line.id, [])
    const plan = pastePlan(parseTsv('maybe\t3'), { shown: [yesNo, held].map((column) => ({ id: column.colId, label: column.label, pasteable: true })), startColumn: 'own:c1', startRow: 0, prices: true })
    expect(writesOfPaste(plan, rows, [yesNo, held], () => 'r-9')).toEqual({ writes: [], added: [], leftOut: [{ column: 'own:c1', word: 'maybe' }, { column: 'pieces', word: '3' }], waits: [] })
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
    expect(Object.fromEntries(columns.map((column) => [column.colId, labelOf(column, layout)]))).toEqual({ product: 'Product', material: 'Fabric', colour: 'Colour', person: 'Person', 'own:rider': 'Rider', price: 'Your price' })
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
  })
  it('what the layout says of a column this reader does not have (a price column) stays as it was: the order’s layout is everybody’s', () => {
    const mine = columns.filter((column) => !column.money)
    const before: GridLayout = { hidden: ['price', 'person'], order: ['price', 'product'], labels: { price: 'Our price', material: 'Fabric' } }
    const next = layoutOfPreferences(mine, preferencesOfLayout(mine, before), { material: 'Leather' }, before)
    expect(next.hidden).toEqual(['person', 'price'])
    expect(next.order.at(-1)).toBe('price')
    expect(next.labels).toEqual({ price: 'Our price', material: 'Leather' })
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
    expect(gridMoney('560', 'EUR', 'en')).toBe(sums('€ 560.00'))
    expect(gridMoney(null, 'EUR', 'en')).toBe('')
    expect(lineTotalOf('560.00', 2)).toBe(1120)
    expect(gridMoney(lineTotalOf('54.55', 3), 'EUR', 'en')).toBe(sums('€ 163.65'))
  })
  it('the money eye (N18) hides the grid\'s amounts and the Same? difference, not the pieces', () => {
    expect(maskText(gridMoney('560', 'EUR', 'en'))).toBe(sums(`€ ${MONEY_DOTS}`))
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
  it('the one whose turn it is has the verb: Confirm… and Answer… in the office, Answer… to a counter-offer and Ask again on the portal', () => {
    expect(stateFaceOf('NEW', 'office')).toEqual({ words: 'state.NEW', tone: 'warning', verb: 'confirm' })
    expect(stateFaceOf('CHANGE', 'office').verb).toBe('answer')
    expect(stateFaceOf('COUNTER', 'office').verb).toBe('see')
    expect(stateFaceOf('NEW', 'portal').verb).toBeNull()
    expect(stateFaceOf('CHANGE', 'portal').verb).toBeNull()
    expect(stateFaceOf('COUNTER', 'portal').verb).toBe('answer')
    expect(stateFaceOf('REFUSED', 'portal').verb).toBe('again')
    for (const locale of ['en', 'it'] as const) for (const verb of ['confirm', 'answer', 'see', 'again']) expect(words(locale)(`state.verb.${verb}`)).not.toContain('state.')
    expect(words('it', 'outside')('state.verb.answer')).toBe('Rispondete…')
    expect(stateFaceOf('CONFIRMED', 'portal').tone).toBe('success')
    expect(words('it')('state.verb.confirm')).toBe('Conferma…')
  })
})

describe('a number opens with the mark of who types it', () => {
  const price = { colId: 'p', band: 'price', label: 'Price', edit: { kind: 'number' }, text: () => '1.250,50 €', editText: () => plainNumber('1250.5', 2) } as unknown as LinesGridColumn<{ id: string }>
  const note = { colId: 'n', band: 'howMany', label: 'Note', edit: { kind: 'text' }, text: () => 'Zip 5.5' } as unknown as LinesGridColumn<{ id: string }>
  const line = { id: 'l1' }

  it('a price of an Italian opens with a comma and is read back as the same price; words keep their point', () => {
    expect([savedSeen(price, line, 'it'), savedSeen(price, line, 'en'), savedSeen(note, line, 'it')]).toEqual(['1250,50', '1250.50', 'Zip 5.5'])
    // Three places are never read two ways: a fourth stands there, in either language.
    for (const [plain, value] of [['1250.5', 1250.5], ['1.125', 1.125], ['12.345', 12.345], ['1000', 1000], ['-3.5', -3.5]] as const)
      for (const locale of ['it', 'en'] as const) expect(inputOfEdit(savedSeen({ ...price, editText: () => plainNumber(plain, 2) }, line, locale), price.edit, []), `${plain} ${locale}`).toEqual({ kind: 'number', value })
  })

  it('what was typed and waits is seen as it was typed: its number with the reader\'s mark, what is no number as it stands', () => {
    expect(typedSeen({ kind: 'number', value: 1260.75 }, 'it')).toBe('1260,75')
    expect(typedSeen({ kind: 'number', value: 1260.75 }, 'en')).toBe('1260.75')
    expect(typedSeen({ kind: 'number', value: Number.NaN, text: '12.a' }, 'it')).toBe('12.a')
    expect(typedSeen({ kind: 'words', text: 'Zip 5.5' }, 'it')).toBe('Zip 5.5')
  })

  it('a number that can be read two ways is asked back in the reader\'s own way', () => {
    const read = { whole: '1240', decimal: '1.240' }
    expect(unclearIn(words('it'), read, 'it')).toBe('Non è chiaro. Scrivi 1240 oppure 1,24.')
    expect(unclearIn(words('en'), read, 'en')).toBe('Not clear. Write 1240 or 1.24.')
    expect(unclearIn(words('it'), read, 'it', true)).toBe('Non è chiaro. Scrivi 1240.')
  })

  it('only what is seen has the comma: what is compared, and what a colleague wrote meanwhile, stay plain words', () => {
    const grid = readFileSync(new URL('./view/LinesGrid.tsx', import.meta.url), 'utf8')
    expect(grid).toContain('return typedCell ? typedSeen(typedCell, locale) : savedSeen(now(), row.line, locale)')
    expect(grid).toContain("return row?.line && column ? (column.editText ?? column.text)(row.line) : ''")
    expect(grid).toContain('if (value.kind !== \'unclear\' && writtenMeanwhile(start, cell, now, typed)) {')
    expect(grid).toContain('heldBack(typedSeen(value, localeRef.current), seenIn(rowOf(key), colId), keep)')
  })
})

describe('typing goes on while a row is saved (the last look: letters were lost, the focus left the grid)', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const grid = read('./view/LinesGrid.tsx')

  it('a save never makes new column definitions: they hang on what a column IS, and read the newest column when they are asked', () => {
    // Next round 2026-12-18 (E5, Owner D4 = A; pin moved): + `room` — the price band's pin follows the grid's width (pin-fit.ts), never a save.
    expect(grid).toContain('}, [shape, hasRowActs, writes, editorWords, cellsOf, t, locale, room, passOn])') // the language changes with no save
    expect(grid).toContain('const now = () => byIdRef.current.get(column.colId) ?? column')
    expect(grid).toContain('cellRendererParams: () => ({ gridColumn: now() })')
  })

  it('an empty row stays until its line is back under its key, not only until the write is answered', () => {
    expect(grid).toContain('emptiesAfterUse(before, used, mint)')
    expect(grid.slice(grid.indexOf('onAnswers: (results)'), grid.indexOf('onAnswers: (results)') + 400)).not.toContain('setEmpties')
    expect(read('./draft/DraftLinesGrid.tsx')).toContain('idOf={lineIdOf}')
  })

  it('the host’s own cell is called in place: a new columns list does not draw it from nothing', () => {
    // called as a function (N22: its answer may be undefined: the line's words), never drawn as a component
    for (const file of ['./view/cells.tsx', './view/LineCards.tsx']) {
      expect(read(file)).toContain('column.renderer({ row, column })')
      expect(read(file)).not.toContain('<column.renderer')
    }
  })

  it('the reason’s floating bubble keeps its own size: the full-height rule is for the cell only', () => {
    expect(read('./lines-grid.css')).toContain('.fw-lg-reason:not(.nds-tooltip--portal) {')
  })
})

describe('the phone’s ticks (PR 4, list point 16)', () => {
  const cards = (ticks: boolean) =>
    renderToStaticMarkup(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['lines-grid', 'ds-words']) }, createElement(LineCards<{ readonly words: string }>, {
        rows: [{ key: 'L1', line: { words: 'Race suit' } }, { key: 'r-1', line: null }], columns: [{ colId: 'product', band: 'what', label: 'Product', text: (line) => line?.words ?? '' }], labels: {}, writes: true,
        context: { firstChoice: 'product', placeholder: '', notSaved: (said) => said, changed: { was: (before) => before, spoken: () => '' }, unsaved: new Map(), shown: new Set(['product']), writes: true }, onInput: () => undefined, onNew: () => undefined, wordsOfList: () => ({}) as never, ...(ticks ? { ticks: { ticked: ['L1'], onTick: () => undefined } } : {}),
      })),
    )
  it('a line has a tick, an empty row has none; nothing to do with them: no ticks', () => {
    expect(cards(true).match(/type="checkbox"/g)).toHaveLength(1)
    expect(cards(true)).toContain('aria-label="Tick row 1"')
    expect(cards(false)).not.toContain('checkbox')
  })
})

describe('a row taken out here and not sent yet (PR 4, G1 and G2)', () => {
  type Line = { readonly gone: boolean }
  const row = (key: string, gone: boolean): GridRow<Line> => ({ key, line: { gone } })
  const actions: GridRowActions<Line> = { onTakeOut: () => undefined, onTakeOutMany: () => undefined, takeOutCount: (rows) => rows.length, out: { is: ({ line }) => line?.gone === true, putBack: () => undefined } }
  const drawn = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['lines-grid', 'ds-words']) }, node)).replace(/<[^>]*>/g, '|')
  it('its ⋯ offers "Put it back" in place of Take out', () => {
    const menu = (gone: boolean) => rowMenuOf(row('L1', gone), actions, (key) => key).map((item) => item.label)
    expect(menu(false)).toEqual(['row.takeOut'])
    expect(menu(true)).toEqual(['row.putBack'])
  })
  it('the ticked rows: each button counts only the rows it does something to', () => {
    const bar = (...rows: GridRow<Line>[]) => drawn(createElement(TickedBar<Line>, { rows, actions, untick: () => undefined }))
    expect(bar(row('L1', false), row('L2', false))).toMatch(/Take out 2/)
    expect(bar(row('L1', false), row('L2', false))).not.toMatch(/Put back/)
    expect(bar(row('L1', true), row('L2', false), row('L3', true))).toMatch(/Take out 1.*Put back 2/)
    expect(bar(row('L1', true))).not.toMatch(/Take out/)
  })
  it('G11: "Copy 6" beside them, where the host copies rows; a row taken out here is not copied', () => {
    const bar = (over: Partial<GridRowActions<Line>>, ...rows: GridRow<Line>[]) => drawn(createElement(TickedBar<Line>, { rows, actions: { ...actions, ...over }, untick: () => undefined }))
    expect(bar({ onCopyMany: () => undefined }, row('L1', false), row('L2', false), row('L3', true))).toMatch(/Copy 2.*Take out 2.*Put back 1/)
    expect(bar({}, row('L1', false))).not.toContain('Copy')
  })
  it('the bar with nothing to send any more still offers Undo, and no Review', () => {
    const bar = (act: string | null) => drawn(createElement(ChangesBar, { words: '1 new row taken out', act, held: null, onUndo: () => undefined, onDiscard: () => undefined, onReview: () => undefined }))
    expect(bar(null)).toMatch(/1 new row taken out.*Undo.*Discard/)
    expect(bar(null)).not.toContain('Review')
    expect(bar('Review and save…')).toContain('Review and save…')
  })
})

describe('a line without a product says what is missing, as an empty row does', () => {
  type Line = { readonly product: string }
  const column: LinesGridColumn<Line> = { colId: 'product', band: 'what', label: 'Product', text: (line) => line?.product ?? '', renderer: ({ row }) => createElement('b', null, row.line?.product), edit: { kind: 'list', options: () => [] } }
  const drawn = (line: Line | null, writes = true) =>
    renderToStaticMarkup(createElement(GridCell<Line>, { data: { key: 'r-1', line }, gridColumn: column, context: { firstChoice: 'product', placeholder: 'Choose or type…', notSaved: (said: string) => said, unsaved: new Map(), shown: new Set(['product']), writes } } as never))

  it('empty row and line without a product: "Choose or type…"; a product: the product cell; read only: nothing to choose', () => {
    expect(drawn(null)).toContain('Choose or type…')
    expect(drawn({ product: '' })).toContain('Choose or type…')
    expect(drawn({ product: 'Race suit No. 27' })).toBe('<b>Race suit No. 27</b>')
    expect(drawn({ product: '' }, false)).not.toContain('Choose or type…')
  })
})
