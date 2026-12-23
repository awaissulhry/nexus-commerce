import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GRID_LIMITS, GRID_ROW_CODES } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { lineLayoutSchema, rowsAnswerSchema, type GridRowInput, type RowVerdict } from '../../order-draft/schema'
import type { ModelStyle } from '../../order-lines/model'
import { catalogueFor, createTranslator } from '../../i18n/messages'
import { describedLine, kindsRecord, MTM_TYPES, mtmLine, personOf } from '../../../portal/customer/neworder/design-data'
import { lineHoldsOf, personCalled } from '../../order-draft/model'
import { attachPartOf } from '../../order-draft/view/files'
import { attach } from '../../order-draft/view/OrderTop'
import { START_LAYOUT, type GridLayout } from '../labels'
import { gridRowsOf, type CellInput, type LinesGridColumn, type RowWrite } from '../model'
import { parseTsv, pastePlan, writesOfPaste } from '../paste'
import { lineAddressOf, missingPartOf } from './DeliverWindow'
import { liveFiles, removedFiles } from '../../files-cell/model'
import { AS_ORDER, CELL_OF_CODE, cellFilesOf, cellOfVerdict, choicesWithMaterial, copyOfRow, copyWayOf, draftGridLinesOf, gridFilesOf, takenOutBy, inputOfWrite, layoutForDraft, layoutOfDraft, marksOf, materialOptionsOf, MTM_VALUE, MTM_WORDS, productFaceOfLine, refusedWordsOf, sizesOutOf, takeOutOf, TYPED_ADDRESS, writeDraftRows, writeWithFactoryPrices, type DraftGridLine, type RowInputContext } from './model'
import { createRowProducts } from './row-product'

const record = kindsRecord()
const request = record.request
const STYLES: ModelStyle[] = request.lines.map((line) => ({ id: line.style.id, code: line.style.code, name: line.style.name, ownLabel: true, productType: 'SUIT', sizes: line.offered }))
const linesOf = (over: Partial<typeof request> = {}) => {
  const now = { ...request, ...over }
  return draftGridLinesOf(now, STYLES, 'en')
}
const context = (over: Partial<RowInputContext> = {}): RowInputContext => ({ door: 'portal', own: [], materials: [], otherMaterial: 'Another material', ...over })
const write = (cells: Readonly<Record<string, CellInput>>, key = 'r-1'): RowWrite => ({ key, cells })
const rowOf = (made: ReturnType<typeof inputOfWrite>): GridRowInput => {
  if (!('row' in made)) throw new Error(`refused: ${JSON.stringify(made.refusal)}`)
  return made.row
}
const words = (text: string): CellInput => ({ kind: 'words', text })
const pick = (value: string, label = value): CellInput => ({ kind: 'pick', value, label })
const number = (value: number | null): CellInput => ({ kind: 'number', value })

describe('the draft’s rows: one product in ONE size per row (O3)', () => {
  const catalogue = request.lines[0]!
  const several = { ...catalogue, sizes: [{ size: '48', quantity: 1, offered: true }, { size: '50', quantity: 2, offered: true }, { size: '52', quantity: 3, offered: true }] }

  it('an old line with several sizes shows a row per size, each with its own pieces', () => {
    const rows = linesOf({ lines: [several], customLines: [] })
    expect(rows.map((row) => [row.lineSize, row.size, row.pieces, row.rowsOfLine])).toEqual([
      ['48', '48', 1, 3],
      ['50', '50', 2, 3],
      ['52', '52', 3, 3],
    ])
    expect(new Set(rows.map((row) => row.id)).size).toBe(3)
    expect(new Set(rows.map((row) => row.lineId))).toEqual(new Set([several.id]))
  })
  it('EVERY such row names its size (`lineSize`) when its size or its pieces change; other cells do not', () => {
    for (const row of linesOf({ lines: [several], customLines: [] })) {
      expect(rowOf(inputOfWrite(write({ pieces: number(9) }, row.id), row, context()))).toEqual({ key: row.id, lineId: several.id, lineSize: row.size, pieces: 9 })
      expect(rowOf(inputOfWrite(write({ size: words('54') }, row.id), row, context()))).toEqual({ key: row.id, lineId: several.id, lineSize: row.size, size: '54' })
      expect(rowOf(inputOfWrite(write({ note: words('Logo back') }, row.id), row, context()))).toEqual({ key: row.id, lineId: several.id, note: 'Logo back' })
    }
  })
  it('a line with one size is one row and sends no `lineSize`; it keeps the key it was typed under', () => {
    const [row] = linesOf({ lines: [{ ...catalogue, key: 'r-first', sizes: [{ size: '50', quantity: 2, offered: true }] }], customLines: [] })
    expect(row).toMatchObject({ id: 'r-first', lineSize: null, size: '50', pieces: 2 })
    expect(rowOf(inputOfWrite(write({ pieces: number(3) }, 'r-first'), row!, context()))).toEqual({ key: 'r-first', lineId: catalogue.id, pieces: 3 })
  })
  it('a line in the customer’s words reads as Other with the words', () => {
    const [row] = linesOf({ lines: [], customLines: [describedLine({ style: null, description: 'Cardboard tags 5 × 9 cm' })] })
    expect(productFaceOfLine(row!)).toMatchObject({ kind: 'other', words: 'Cardboard tags 5 × 9 cm' })
  })
  it('a line with a kind and no words says the kind in the page’s language; its small picture and the customer’s own values come with it', () => {
    const line = mtmLine({ style: null, description: null, people: [], picture: { small: { url: 'https://files.example.com/l-1.webp', expiresAt: '2026-12-17T10:01:00Z' } } })
    const now = { ...request, lines: [], customLines: [line], ownColumns: { used: [], values: { [line.id]: { 'c-team': { columnId: 'c-team', value: 'Home', version: 1 } } } } }
    const said = (locale: 'en' | 'it') => draftGridLinesOf(now, STYLES, locale)[0]!
    expect([said('en').words, said('it').words]).toEqual([line.garmentType!.words.en, line.garmentType!.words.it])
    expect(said('en')).toMatchObject({ picture: 'https://files.example.com/l-1.webp', ownValues: { 'c-team': 'Home' } })
  })
  it('a line by person: a row per person, one piece each', () => {
    const line = mtmLine()
    const rows = linesOf({ lines: [], customLines: [line] })
    expect(rows.map((row) => row.person?.name ?? null)).toEqual(line.people.length > 0 ? line.people.map((person) => person.name) : [null])
    for (const row of rows) if (row.person) expect(row.pieces).toBe(1)
  })
  it('"3" typed on a made-to-measure row is ONE row of 3 until somebody is filled in; then each has a row, who has no name by the place', () => {
    const [rider] = mtmLine().people
    const open = (seq: number) => ({ ...rider!, id: `p-${seq}`, seq, name: '', number: null, measureBy: 'LATER' as const, size: null, sheet: null, note: null })
    const three = mtmLine({ key: 'r-3', sizing: 'MADE_TO_MEASURE', people: [open(1), open(2), open(3)] })
    const [row, ...more] = linesOf({ lines: [], customLines: [three] })
    expect(more).toEqual([])
    expect(row).toMatchObject({ id: 'r-3', rowsOfLine: 1, person: null, size: null, pieces: 3, peopleOpen: true })
    expect(rowOf(inputOfWrite(write({ pieces: number(5) }, 'r-3'), row!, context()))).toEqual({ key: 'r-3', lineId: three.id, pieces: 5 })
    expect(copyOfRow(row!, 'r-copy', { door: 'office', price: null })).toMatchObject({ madeToMeasure: true, pieces: 3 })
    const named = linesOf({ lines: [], customLines: [{ ...three, people: [open(1), { ...open(2), name: 'Anna Esempio' }, open(3)] }] })
    expect(named.map((entry) => [entry.person?.name, entry.person?.place, entry.pieces, entry.peopleOpen])).toEqual([['', 1, 1, false], ['Anna Esempio', 2, 1, false], ['', 3, 1, false]])
    expect(personCalled([open(1), open(2)], 'p-2', 'en')).toBe('Person 2')
    expect(personCalled([open(1), open(2)], 'p-2', 'it')).toBe('Persona 2')
  })
})

describe('a typed cell as the batch route’s row', () => {
  it('a product of the list, or the customer’s own words (Other)', () => {
    expect(rowOf(inputOfWrite(write({ product: pick('S27', 'Race suit No. 27') }), null, context()))).toEqual({ key: 'r-1', styleId: 'S27', description: null, garmentType: null })
    expect(rowOf(inputOfWrite(write({ product: words('Cardboard tags') }), null, context()))).toEqual({ key: 'r-1', description: 'Cardboard tags', styleId: null, colourwayId: null, garmentType: null })
  })
  it('size and pieces typed together go in ONE row', () => {
    expect(rowOf(inputOfWrite(write({ size: words('5 × 9 cm'), pieces: number(500) }), null, context()))).toEqual({ key: 'r-1', size: '5 × 9 cm', pieces: 500 })
  })
  it('Made to measure in the Size list', () => {
    expect(rowOf(inputOfWrite(write({ size: pick(MTM_VALUE, 'Made to measure') }), null, context()))).toEqual({ key: 'r-1', madeToMeasure: true, size: null, pieces: 1 })
    // The number typed with it is how many people it is for; none typed, the people stay.
    expect(rowOf(inputOfWrite(write({ size: pick(MTM_VALUE, 'Made to measure'), pieces: number(3) }), null, context()))).toEqual({ key: 'r-1', madeToMeasure: true, size: null, pieces: 3 })
  })
  it('a material: picked on the line’s own Material choice, else a new choice of two options at least', () => {
    const line = { choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }, { topic: 'Lining', options: ['Mesh'], picked: 'Mesh' }] } as unknown as DraftGridLine
    expect(choicesWithMaterial(line, 'kangaroo', [], 'Another material')).toEqual([{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: 'Kangaroo' }, { topic: 'Lining', options: ['Mesh'], picked: 'Mesh' }])
    expect(choicesWithMaterial(null, 'Cotton 180 g', ['Cowhide'], 'Another material')).toEqual([{ topic: 'Material', options: ['Cotton 180 g', 'Cowhide', 'Another material'], picked: 'Cotton 180 g' }])
    expect(choicesWithMaterial(line, null, [], 'Another material')![0]).toEqual({ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null })
  })
  it('the Material list: the line’s options, the customer’s materials, the ones other rows of the order name — each once', () => {
    const line = { choices: [{ topic: 'Leather', options: ['Cowhide'], picked: null }], material: null } as unknown as DraftGridLine
    expect(materialOptionsOf(line, ['cowhide', 'Kangaroo'], [{ material: 'Cotton' }, { material: 'Kangaroo' }] as unknown as DraftGridLine[])).toEqual(['Cowhide', 'Kangaroo', 'Cotton'])
  })
  it('Deliver to: an address of the customer, one typed for this line only, or as the order', () => {
    const typed = lineAddressOf({ name: ' Team hotel ', line1: 'Via Esempio 1', postalCode: '40100', city: 'Bologna', country: 'IT' })
    expect(rowOf(inputOfWrite(write({ deliver: pick('A1', 'Warehouse') }), null, context()))).toEqual({ key: 'r-1', shipToAddressId: 'A1' })
    expect(rowOf(inputOfWrite(write({ deliver: { kind: 'pick', value: TYPED_ADDRESS, label: 'Team hotel', data: typed } }), null, context()))).toEqual({ key: 'r-1', shipTo: { name: 'Team hotel', line1: 'Via Esempio 1', postalCode: '40100', city: 'Bologna', country: 'IT' } })
    expect(rowOf(inputOfWrite(write({ deliver: pick(AS_ORDER) }), null, context()))).toEqual({ key: 'r-1', shipTo: null, shipToAddressId: null })
    expect(missingPartOf({ name: '', line1: 'Via Esempio 1', postalCode: '', city: '', country: 'IT' })).toBe('postalCode')
    expect(missingPartOf({ name: '', line1: 'Via Esempio 1', postalCode: '40100', city: 'Bologna', country: 'IT' })).toBeNull()
  })
  it('the customer’s own columns: text, number, yes / no', () => {
    const own = [
      { id: 'c1', name: 'Rider', kind: 'TEXT', choices: [], closed: false, version: 0 },
      { id: 'c2', name: 'Reflective', kind: 'YES_NO', choices: [], closed: false, version: 0 },
      { id: 'c3', name: 'Number', kind: 'NUMBER', choices: [], closed: false, version: 0 },
    ] as RowInputContext['own']
    expect(rowOf(inputOfWrite(write({ 'own:c1': words('Rossi'), 'own:c2': pick('yes', 'Yes'), 'own:c3': number(27) }), null, context({ own })))).toEqual({ key: 'r-1', ownValues: [{ columnId: 'c1', value: 'Rossi' }, { columnId: 'c2', value: true }, { columnId: 'c3', value: 27 }] })
  })
  it('MONEY WALL: the customer’s own price goes through the portal’s door only', () => {
    expect(rowOf(inputOfWrite(write({ 'price:brand': number(545.5) }), null, context()))).toEqual({ key: 'r-1', brandUnitPrice: '545.5' })
    expect(rowOf(inputOfWrite(write({ 'price:brand': number(545.5) }), null, context({ door: 'office' })))).toEqual({ key: 'r-1' })
  })
  it('what the route’s shape would refuse for the WHOLE call is said in that row’s cell', () => {
    const refusal = (cells: Readonly<Record<string, CellInput>>) => {
      const made = inputOfWrite(write(cells), null, context())
      return 'refusal' in made ? made.refusal.cell : null
    }
    expect(refusal({ pieces: number(2.5) })).toBe('pieces')
    expect(refusal({ pieces: number(Number.NaN) })).toBe('pieces')
    expect(refusal({ size: words('x'.repeat(41)) })).toBe('size')
    expect(refusal({ note: words('x'.repeat(1001)) })).toBe('note')
    expect(refusal({ deliver: words('the usual place') })).toBe('deliver')
    expect(refusal({ 'price:brand': number(Number.NaN) })).toBe('price:brand')
  })
  it('⌘D: the copy says everything the row says, as a new row', () => {
    const [row] = linesOf({ lines: [{ ...request.lines[0]!, sizes: [{ size: '48', quantity: 1, offered: true }, { size: '50', quantity: 2, offered: true }] }], customLines: [] })
    expect(copyOfRow(row!, 'r-copy', { door: 'portal', price: '545.00' })).toMatchObject({ key: 'r-copy', styleId: row!.product!.id, size: '48', pieces: 1, brandUnitPrice: '545.00' })
    expect(copyOfRow(row!, 'r-copy', { door: 'office', price: '545.00' })).not.toHaveProperty('brandUnitPrice')
  })
})

describe('the product in a row now: its colours and sizes (the lead’s point 5)', () => {
  const SUIT = { id: 'S27', code: 'SR-27', name: 'Race suit No. 27', ownLabel: true, productType: 'SUIT', sizes: ['50', '52'] } as ModelStyle
  const columnsOf = (products: ReturnType<typeof createRowProducts>): LinesGridColumn<DraftGridLine>[] => [
    { colId: 'product', band: 'what', label: 'Product', text: () => '', edit: { kind: 'list', options: () => [{ value: 'S27', label: 'Race suit No. 27' }], words: true } },
    { colId: 'colour', band: 'what', label: 'Colour', text: () => '', edit: { kind: 'list', options: (line, cells) => products.colours(line, cells).map((colour) => ({ value: colour.id, label: colour.name })), ready: products.ready, words: true } },
    { colId: 'size', band: 'howMany', label: 'Size', text: () => '', edit: { kind: 'list', options: (line, cells) => (products.offered(line, cells)?.sizes ?? []).map((size) => ({ value: size, label: size })), words: true, chips: { title: () => '', more: () => [{ value: MTM_VALUE, label: 'Made to measure', searchText: MTM_WORDS }], own: '', ownHint: '', add: '' } as never } },
    { colId: 'pieces', band: 'howMany', label: 'Pieces', text: () => '', edit: { kind: 'number', whole: true } },
  ]
  const paste = (text: string, products: ReturnType<typeof createRowProducts>) => {
    const columns = columnsOf(products)
    const plan = pastePlan(parseTsv(text), { shown: columns.map((column) => ({ id: column.colId, label: column.label, pasteable: true })), startColumn: 'product', startRow: 0, prices: false })
    return writesOfPaste(plan, gridRowsOf<DraftGridLine>([], (line) => line.id, ['r-1']), columns, () => 'r-2')
  }
  const BLACK = { kind: 'pick', value: 'C1', label: 'Black' }
  const ROW = 'Race suit No. 27\tBlack\t52\t2'

  it('a row pasted into an EMPTY row: the product, its colour, its size and the pieces, all picked', () => {
    const made = paste(ROW, createRowProducts({ styles: () => [{ ...SUIT, colours: [{ id: 'C1', name: 'Black' }] }], read: () => undefined }))
    expect(made.waits).toEqual([])
    expect(made.writes).toEqual([{ key: 'r-1', cells: { product: pick('S27', 'Race suit No. 27'), colour: BLACK, size: pick('52'), pieces: number(2) } }])
  })
  it('the office has no colours before it reads the product: the paste waits for them (read once), then picks', async () => {
    const asked: string[] = []
    const products = createRowProducts({ styles: () => [SUIT], read: () => async (id) => (asked.push(id), [{ id: 'C1', name: 'Black' }]) })
    const first = paste(`${ROW}\n${ROW}`, products)
    expect(first.waits).toHaveLength(2)
    await Promise.all(first.waits)
    expect(asked).toEqual(['S27'])
    expect(paste(ROW, products).writes[0]!.cells.colour).toEqual(BLACK)
    expect(paste(ROW, products).waits).toEqual([])
  })
  it('the colours could not be read: the colour stays in words; BRAND WALL: a product that is not in the list is never read', async () => {
    const failing = createRowProducts({ styles: () => [SUIT], read: () => () => Promise.reject(new Error('offline')) })
    await Promise.all(paste(ROW, failing).waits)
    expect(paste(ROW, failing).writes[0]!.cells.colour).toEqual(words('Black'))
    const asked: string[] = []
    const products = createRowProducts({ styles: () => [SUIT], read: () => async (id) => (asked.push(id), []) })
    expect(products.ready(null, { product: pick('ANOTHER-BRAND') })).toBeNull()
    expect(products.colours(null, { product: pick('ANOTHER-BRAND') })).toEqual([])
    expect(asked).toEqual([])
  })
  it('a product just picked wins over the line’s; Other has no colours', () => {
    const line = { product: { id: 'OLD', name: 'Old' }, colours: [{ id: 'X', name: 'Red' }], offered: ['40'] } as unknown as DraftGridLine
    const products = createRowProducts({ styles: () => [{ ...SUIT, colours: [{ id: 'C1', name: 'Black' }] }], read: () => undefined })
    expect(products.colours(line).map((colour) => colour.name)).toEqual(['Red'])
    expect(products.colours(line, { product: pick('S27') }).map((colour) => colour.name)).toEqual(['Black'])
    expect(products.offered(line, { product: pick('S27') })?.sizes).toEqual(['50', '52'])
    expect(products.colours(line, { product: words('Cardboard tags') })).toEqual([])
  })
  it('“Made to measure”, “Su misura” and “MTM” in Size pick made to measure, never a size in words', () => {
    const products = createRowProducts({ styles: () => [SUIT], read: () => undefined })
    for (const word of ['Made to measure', 'made  to measure', 'Su misura', 'MTM', 'mtm']) expect(paste(`Race suit No. 27\t\t${word}`, products).writes[0]!.cells.size, word).toEqual(pick(MTM_VALUE, 'Made to measure'))
    expect(paste('Race suit No. 27\t\t52 long', products).writes[0]!.cells.size).toEqual(words('52 long'))
  })
})

describe('Take out n: the ticked rows in as few writes as the routes allow (the lead’s point 6)', () => {
  const sized = (lineId: string, size: string, of: number) => ({ id: `${lineId}-${size}`, lineId, lineSize: of > 1 ? size : null, size, rowsOfLine: of }) as unknown as DraftGridLine
  it('sizes of lines that keep others go in ONE write; a line goes whole when all its sizes are ticked (Put it back)', () => {
    const out = takeOutOf([sized('A', '48', 3), sized('A', '50', 3), sized('B', '48', 2), sized('B', '50', 2), sized('C', '52', 1)])
    expect(out.sizes).toEqual([
      { key: 'A-48', lineId: 'A', lineSize: '48', size: null, pieces: null },
      { key: 'A-50', lineId: 'A', lineSize: '50', size: null, pieces: null },
    ])
    expect(out.lines).toEqual(['B', 'C'])
    expect(out.rows).toBe(5)
  })
  it('a size taken out comes back as a row of its own, with all it said (the server keeps no row of it); one the server refused does not', () => {
    const line = { ...request.lines[0]!, sizes: [{ size: '48', quantity: 1, offered: true }, { size: '50', quantity: 2, offered: true }, { size: '52', quantity: 3, offered: true }] }
    const rows = linesOf({ lines: [line], customLines: [] })
    const back = sizesOutOf(rows.slice(0, 2), [rows[1]!.id], () => 'r-back', { door: 'portal', priceOf: () => '545.00' })
    expect(back).toHaveLength(1)
    expect(back[0]).toMatchObject({ lineId: line.id, words: `${rows[1]!.product!.name} · 50`, row: { key: 'r-back', styleId: line.style.id, size: '50', pieces: 2, brandUnitPrice: '545.00' } })
    expect(back[0]!.row).not.toHaveProperty('lineId')
  })
  it('one row of a line by person takes the line with all its people, and the count says so', () => {
    const person = { id: 'P1', lineId: 'A', lineSize: null, rowsOfLine: 4 } as unknown as DraftGridLine
    expect(takeOutOf([person])).toEqual({ sizes: [], lines: ['A'], rows: 4 })
  })
  it('a copy or a take-out of one size that is refused says why (the lead’s b)', () => {
    const no: RowVerdict = { key: 'r-1', ok: false, code: 'SIZE_TWICE', words: { it: 'Già qui.', en: 'Already here.' }, issues: [] } as unknown as RowVerdict
    const yes = { key: 'r-2', ok: true, lineId: 'L' } as unknown as RowVerdict
    expect(refusedWordsOf([yes, no], 'en', 'failed')).toBe('Already here.')
    expect(refusedWordsOf([yes], 'en', 'failed')).toBeNull()
    expect(refusedWordsOf(null, 'it', 'failed')).toBe('failed')
  })
})

// ---- FR-7 (fix round 2026-12-21, R2 #18; the hard review P2 § 5 R2-18): ⌘D of a person's row lost its size ---------------------------
describe('⌘D copies what the row shows — a person’s row of a roster keeps its size, never the person (FR-7)', () => {
  const SUIT = { id: 'style-roster', code: 'RS-09', name: 'Team jacket' }
  const RED = { id: 'colour-red', code: 'RED', name: 'Red' }
  const MATERIAL = [{ topic: 'Material', options: ['Cowhide', 'Kangaroo'], picked: 'Kangaroo' }]
  const HOTEL = { name: 'Team hotel', line1: 'Via Esempio 1', postalCode: '40100', city: 'Bologna', country: 'IT' }
  const mario = personOf(1, { name: 'Mario Esempio', number: '77', measureBy: 'SIZE', size: '50', note: 'Mancino' })
  // A roster: a line by person, not made to measure; its sizes live on its people (a line by person has no size rows of its own).
  const roster = describedLine({ key: 'r-roster', description: 'Giacca squadra, nome sul petto', colourText: null, style: SUIT, colourway: RED, garmentType: { ...MTM_TYPES[1]! }, quantity: null, sizes: [], byPerson: true, pieces: 1, people: [mario], note: 'Logo dietro', sizing: 'STANDARD', choices: MATERIAL, shipTo: HOTEL })
  const rowsOf = (line = roster) => draftGridLinesOf({ ...request, lines: [], customLines: [line], ownColumns: { used: [], values: { [line.id]: { 'c-team': { columnId: 'c-team', value: 'Home', version: 1 } } } } }, STYLES, 'en')

  it('people this reader may not read: one row for all of them, with how many they are; nothing in it is asked or typed', () => {
    const counted = { ...roster, pieces: 3, peopleHidden: true, people: [1, 2, 3].map((seq) => ({ ...mario, id: `p-${seq}`, seq, name: '', number: null, size: null, note: null })) }
    for (const sizing of ['STANDARD', 'MADE_TO_MEASURE'] as const) {
      const rows = rowsOf({ ...counted, sizing, people: counted.people.map((person) => ({ ...person, measureBy: sizing === 'STANDARD' ? ('SIZE' as const) : ('LATER' as const) })) })
      expect(rows.map((row) => [row.pieces, row.peopleHidden, row.person, row.peopleOpen, row.unnamed])).toEqual([[3, 3, null, false, []]])
    }
    expect(rowsOf().map((row) => row.peopleHidden)).toEqual([null])
  })

  it('the fault: a person’s row is copied as the ROW (its size and its piece), not as the line (the line’s copy has no people, so no size)', () => {
    const [row] = rowsOf()
    expect(row).toMatchObject({ byPerson: true, person: { name: 'Mario Esempio' }, size: '50', pieces: 1, lineSize: null })
    expect(copyWayOf(row!, false)).toBe('row')
  })

  it('EVERY field of the copy: product, colour, its own words, its garment type, size, piece, note, material, address, own values, the customer’s price — and nothing of the person', () => {
    const [row] = rowsOf()
    const copy = copyOfRow(row!, 'r-copy', { door: 'portal', price: '95.00' })
    expect(copy).toEqual({
      key: 'r-copy',
      styleId: SUIT.id,
      colourwayId: RED.id,
      description: 'Giacca squadra, nome sul petto',
      garmentType: MTM_TYPES[1]!.code,
      size: '50',
      pieces: 1,
      note: 'Logo dietro',
      choices: MATERIAL,
      shipTo: HOTEL,
      ownValues: [{ columnId: 'c-team', value: 'Home' }],
      brandUnitPrice: '95.00',
    })
    // Privacy: the person never goes along (name, number, their own note), and the copy is a new row (no line, no people, no kind asked).
    for (const word of ['Mario Esempio', '77', 'Mancino']) expect(JSON.stringify(copy)).not.toContain(word)
    for (const field of ['lineId', 'lineSize', 'madeToMeasure', 'people', 'person']) expect(copy).not.toHaveProperty(field)
    // The office never sends the customer's own price.
    const office = copyOfRow(row!, 'r-copy', { door: 'office', price: '95.00' })
    expect(office).not.toHaveProperty('brandUnitPrice')
    expect({ ...office, brandUnitPrice: '95.00' }).toEqual(copy)
  })

  it('a line’s words that are only its garment type go as the garment type, never as words of its own', () => {
    const [row] = rowsOf({ ...roster, description: null })
    expect(row!.words).toBe(MTM_TYPES[1]!.words.en) // the row still SAYS the kind
    const copy = copyOfRow(row!, 'r-copy', { door: 'office', price: null })
    expect(copy).toMatchObject({ garmentType: MTM_TYPES[1]!.code, size: '50' })
    expect(copy).not.toHaveProperty('description')
  })

  it('everything else keeps the draft’s own copy of the line (garment type, price shown, by person kept there): one size, made to measure, a person with no size yet', () => {
    const [one] = linesOf({ lines: [{ ...request.lines[0]!, sizes: [{ size: '50', quantity: 2, offered: true }] }], customLines: [] })
    expect(copyWayOf(one!, false)).toBe('line')
    // Made to measure: its size is its person's base size, and it has no size of its own (MTM_PIECES): the line's copy, still made to measure.
    const tailored = rowsOf(mtmLine({ sizing: 'MADE_TO_MEASURE' })).find((row) => row.person?.name === 'Luca Esempio')!
    expect(tailored).toMatchObject({ size: '50', sizing: 'MADE_TO_MEASURE' })
    expect(copyWayOf(tailored, false)).toBe('line')
    const later = rowsOf({ ...roster, people: [{ ...mario, measureBy: 'LATER', size: null }] })[0]!
    expect(copyWayOf(later, false)).toBe('line')
  })

  it('as before: one size of a line with several, and any row of a sent order, is copied as a row; a sent order’s person stays with theirs', () => {
    const [several] = linesOf({ lines: [{ ...request.lines[0]!, sizes: [{ size: '48', quantity: 1, offered: true }, { size: '50', quantity: 2, offered: true }] }], customLines: [] })
    expect(copyWayOf(several!, false)).toBe('row')
    const [one] = linesOf({ lines: [{ ...request.lines[0]!, sizes: [{ size: '50', quantity: 2, offered: true }] }], customLines: [] })
    expect(copyWayOf(one!, true)).toBe('row')
    expect(copyWayOf(rowsOf()[0]!, true)).toBe('people')
  })

  it('the grid’s ⌘D goes the way `copyWayOf` says (one rule for the grid and this test)', () => {
    const grid = readFileSync(new URL('./DraftLinesGrid.tsx', import.meta.url), 'utf8')
    expect(grid).toContain('copyWayOf(line, sent)')
    expect(grid).not.toMatch(/oneOfSizes\(line\) \|\| sent/)
  })
})

describe('a refused row: which cell it is about (the words stand there)', () => {
  const verdict = (code: string, issues: { path: string; message: string }[] = []) => ({ key: 'r-1', ok: false, code, words: { it: 'no', en: 'no' }, issues }) as unknown as Extract<RowVerdict, { ok: false }>
  const cells = ['product', 'material', 'colour', 'size', 'pieces', 'note', 'deliver', 'price:brand']
  it('every code of the route has its cell', () => {
    for (const code of GRID_ROW_CODES) expect(cells, code).toContain(cellOfVerdict(verdict(code), {}))
    expect(cellOfVerdict(verdict('SIZE_NEEDS_PIECES'), {})).toBe('pieces')
    expect(cellOfVerdict(verdict('PIECES_NEED_SIZE'), {})).toBe('size')
    expect(cellOfVerdict(verdict('NOT_FROM_CATALOGUE'), {})).toBe('product')
    expect(cellOfVerdict(verdict('ADDRESS_NOT_FOUND'), {})).toBe('deliver')
    expect(cellOfVerdict(verdict('SIZE_TWICE'), {})).toBe('size')
    // Only these two read their cell from the issue; a new code of the domain must be given its cell here.
    expect(GRID_ROW_CODES.filter((code) => !(code in CELL_OF_CODE))).toEqual(['INVALID', 'COLUMN_NOT_FOUND'])
  })
  it('INVALID and an own column read the cell from the issue’s path', () => {
    expect(cellOfVerdict(verdict('INVALID', [{ path: 'body/rows/3/note', message: '' }]), {})).toBe('note')
    expect(cellOfVerdict(verdict('INVALID', [{ path: '/shipTo/city', message: '' }]), {})).toBe('deliver')
    expect(cellOfVerdict(verdict('COLUMN_NOT_FOUND', [{ path: 'body/rows/0/ownValues/1/value', message: '' }]), { ownValues: [{ columnId: 'c1', value: null }, { columnId: 'c2', value: 'x' }] })).toBe('own:c2')
    expect(cellOfVerdict(verdict('INVALID'), {})).toBe('product')
  })
})

describe('writeDraftRows — THE seam: one call, one result per row', () => {
  const seam = (save: (rows: readonly GridRowInput[]) => Promise<readonly RowVerdict[] | null>, locale: 'en' | 'it' = 'en') => ({ ...context(), lines: [], save, locale, words: (key: string) => key })
  it('a typed cell is one call of one row; a paste of 450 rows goes in calls of at most 200, in order', async () => {
    const calls: number[] = []
    const save = async (rows: readonly GridRowInput[]): Promise<readonly RowVerdict[]> => {
      calls.push(rows.length)
      return rows.map((row) => ({ key: row.key, ok: true, lineId: `L-${row.key}` }) as unknown as RowVerdict)
    }
    await writeDraftRows([write({ note: words('x') })], seam(save))
    expect(calls).toEqual([1])
    const many = Array.from({ length: 450 }, (_, index) => write({ pieces: number(1), size: words('M') }, `r-${index}`))
    const results = await writeDraftRows(many, seam(save))
    expect(calls).toEqual([1, 200, 200, 50])
    expect(Math.max(...calls)).toBe(GRID_LIMITS.rowsPerWrite)
    expect(results.map((result) => result.key)).toEqual(many.map((row) => row.key))
  })
  it('one bad row never stops the others; the words are in the reader’s language, in their cell', async () => {
    const save = async (rows: readonly GridRowInput[]) =>
      rowsAnswerSchema.shape.rows.parse(rows.map((row) => (row.key === 'r-bad' ? { key: row.key, ok: false, lineId: null, code: 'SIZE_NEEDS_PIECES', words: { it: 'Scrivete quanti pezzi.', en: 'Type how many pieces.' }, issues: [] } : { key: row.key, ok: true, lineId: 'L1' })))
    const writes = [write({ note: words('x') }, 'r-a'), write({ size: words('48') }, 'r-bad'), write({ pieces: number(2.5) }, 'r-local'), write({ note: words('y') }, 'r-z')]
    const results = await writeDraftRows(writes, seam(save, 'it'))
    expect(results).toEqual([
      { key: 'r-a', ok: true },
      { key: 'r-bad', ok: false, cell: 'pieces', words: 'Scrivete quanti pezzi.', waits: true }, // for its pieces: quiet until the row is left
      { key: 'r-local', ok: false, cell: 'pieces', words: 'draft.pieces' },
      { key: 'r-z', ok: true },
    ])
  })
  it('the whole call failed: no row is saved, no cell is wrong', async () => {
    expect(await writeDraftRows([write({ note: words('x') })], seam(async () => null))).toEqual([{ key: 'r-1', ok: false, cell: null, words: 'draft.notSaved' }])
  })
})

describe('writeWithFactoryPrices — the office types the factory’s price (O2: a draft and a sent order save at once)', () => {
  const seam = (over: Partial<Parameters<typeof writeWithFactoryPrices>[1]> = {}) => {
    const calls: unknown[] = []
    const lineOf = new Map([['L1', 'L1']])
    return {
      calls,
      door: {
        save: async (rows: readonly RowWrite[]) => {
          calls.push(['rows', rows])
          for (const row of rows) lineOf.set(row.key, `line-of-${row.key}`)
          return rows.map((row) => ({ key: row.key, ok: true as const }))
        },
        lineOf: (key: string) => lineOf.get(key) ?? null,
        price: async (lineId: string, price: string | null) => {
          calls.push(['price', lineId, price])
          return null
        },
        words: (key: string) => key,
        ...over,
      },
    }
  }
  it('a price alone never touches the row; a price and other cells: the row first, then its line’s price', async () => {
    const only = seam()
    expect(await writeWithFactoryPrices([write({ 'price:factory': number(560) }, 'L1')], only.door)).toEqual([{ key: 'L1', ok: true }])
    expect(only.calls).toEqual([['price', 'L1', '560']])
    const both = seam()
    await writeWithFactoryPrices([write({ product: pick('s-1'), 'price:factory': number(559.5) }, 'r-new')], both.door)
    expect(both.calls).toEqual([['rows', [{ key: 'r-new', cells: { product: pick('s-1') } }]], ['price', 'line-of-r-new', '559.5']])
  })
  it('cleared: none of ours, the customer’s agreed price counts again', async () => {
    const one = seam()
    await writeWithFactoryPrices([write({ 'price:factory': { kind: 'clear' } }, 'L1')], one.door)
    expect(one.calls).toEqual([['price', 'L1', null]])
  })
  it('never silent: an empty row, a price that is none, and a refusal of the route stand in the price cell; a refused row sends no price', async () => {
    expect(await writeWithFactoryPrices([write({ 'price:factory': number(10) }, 'r-empty')], seam().door)).toEqual([{ key: 'r-empty', ok: false, cell: 'price:factory', words: 'draft.priceNeedsLine', waits: true }])
    expect(await writeWithFactoryPrices([write({ 'price:factory': number(-1) }, 'L1')], seam().door)).toMatchObject([{ ok: false, cell: 'price:factory', words: 'draft.price' }])
    expect(await writeWithFactoryPrices([write({ 'price:factory': number(10) }, 'L1')], seam({ price: async () => 'Made-up: changed just now.' }).door)).toEqual([{ key: 'L1', ok: false, cell: 'price:factory', words: 'Made-up: changed just now.' }])
    const refused = seam({ save: async (rows) => rows.map((row) => ({ key: row.key, ok: false as const, cell: 'size', words: 'Made-up.' })) })
    expect(await writeWithFactoryPrices([write({ size: words('48'), 'price:factory': number(10) }, 'L1')], refused.door)).toEqual([{ key: 'L1', ok: false, cell: 'size', words: 'Made-up.' }])
    expect(refused.calls).toEqual([])
  })
})

describe('what holds Send stands on the line’s own cells', () => {
  const [line] = request.lines
  const kit = { t: (key: string) => key, price: () => null }
  const two = { ...line!, sizes: [{ size: '48', quantity: 1, offered: true }, { size: '50', quantity: 2, offered: true }] }
  const rows = linesOf({ lines: [two], customLines: [] })
  const holds = lineHoldsOf({ lines: [two], customLines: [], problems: [{ code: 'COLOUR_DISCONTINUED', lineId: two.id, size: null }, { code: 'PRICE_CHANGED', lineId: two.id, size: null }, { code: 'SIZE_NOT_OFFERED', lineId: two.id, size: '54 long' }, { code: 'DATE_PAST', lineId: null, size: null }] }, kit)

  it('each problem of a line on its cell, in every row of the line; what does not hold Send, or is not a line’s, on none', () => {
    expect(marksOf(holds, rows, true).map((mark) => [mark.key, mark.cell])).toEqual([...rows.map((row) => [row.id, 'colour']), ...rows.map((row) => [row.id, 'price:factory'])])
  })
  it('MONEY WALL: without the price right no cell says that a price changed', () => {
    expect(marksOf(holds, rows, false).map((mark) => mark.cell)).toEqual(['colour', 'colour'])
  })
})

describe('the columns’ layout on the draft (D4)', () => {
  it('hide, order and names round trip; the price columns by the server’s own keys', () => {
    const layout: GridLayout = { hidden: ['person', 'price:same'], order: ['price:brand', 'product'], labels: { material: 'Fabric', 'price:total': ' Sum ' } }
    const kept = layoutForDraft(layout)!
    expect(kept).toEqual({ hidden: ['person', 'priceSame'], order: ['priceBrand', 'product'], labels: { material: 'Fabric', priceTotal: 'Sum' } })
    expect(lineLayoutSchema.safeParse(kept).success).toBe(true)
    expect(layoutOfDraft(kept)).toEqual({ ...layout, labels: { material: 'Fabric', 'price:total': 'Sum' } })
  })
  it('as the columns start: nothing is kept; nothing kept: as they start', () => {
    expect(layoutForDraft(START_LAYOUT)).toBeNull()
    expect(layoutOfDraft(null)).toEqual(START_LAYOUT)
  })
})

describe('a row’s files with session 3’s answers (s3-files)', () => {
  const line = { ...request.lines[0]!, sizes: [{ size: '50', quantity: 2, offered: true }] }
  const file = (id: string, over = {}) => ({ id, lineId: line.id, originalName: `${id}.pdf`, kind: 'DOCUMENT', contentType: 'application/pdf', sizeBytes: 10, status: 'AVAILABLE', version: 1, createdAt: '2026-12-17T10:00:00Z', ...over })
  const no = { rename: false, replace: false, remove: false }
  it('a file this reader may not remove (the factory’s, on the portal) has no Remove; its own has; a sheet goes by the draft’s own route', () => {
    const [row] = linesOf({ lines: [line], customLines: [], files: { logos: [], references: [file('mine', { canChange: { rename: true, replace: true, remove: true } }), file('theirs', { canChange: no }), file('older')], sheets: [file('sheet', { canChange: no })] } })
    expect(cellFilesOf(row!, true).map((entry) => [entry.id, entry.canChange?.remove])).toEqual([['mine', true], ['theirs', false], ['older', true], ['sheet', true]])
    // Where the draft's own route is closed (a sent order's line by size), only the file's own right is left.
    expect(cellFilesOf(row!, false).map((entry) => [entry.id, entry.canChange?.remove])).toEqual([['mine', true], ['theirs', false], ['older', false], ['sheet', false]])
  })
  it('each act is the server’s word for that file; a sheet is drawn by a press only and is changed in no other way', () => {
    const [row] = linesOf({ lines: [line], customLines: [], files: { logos: [file('logo', { canChange: { rename: true, replace: false, remove: false } })], references: [], sheets: [file('sheet', { canChange: { rename: true, replace: true, remove: true } })] } })
    expect(cellFilesOf(row!, true).map((entry) => [entry.id, entry.personal, entry.canChange])).toEqual([
      ['logo', false, { rename: true, replace: false, remove: false }],
      ['sheet', true, { rename: false, replace: false, remove: true }],
    ])
  })
  it('Remove on a draft is the draft’s own route (the file is kept, its saver is noted); on a sent order the file’s, its sheets still the draft’s', () => {
    const [mine] = gridFilesOf({ files: { logos: [], references: [file('mine', { canChange: { rename: true, replace: true, remove: true } })], sheets: [] } })
    const [sheet] = gridFilesOf({ files: { logos: [], references: [], sheets: [file('sheet', { canChange: no })] } })
    expect([takenOutBy(mine!, 'DRAFT'), takenOutBy(mine!, 'SENT'), takenOutBy(sheet!, 'SENT')]).toEqual(['draft', 'file', 'draft'])
  })
  it('a file taken out is not counted; its window shows it under Removed, with Put back where the server says so', () => {
    const removed = { id: 'gone', lineId: line.id, name: 'gone.pdf', kind: 'DOCUMENT', category: null, contentType: 'application/pdf', sizeBytes: 10, status: 'REMOVED', removedAt: '2026-12-17T10:00:00Z' }
    const [row] = linesOf({ lines: [line], customLines: [], files: { logos: [], references: [file('here')], sheets: [] }, removedFiles: [{ ...removed, canPutBack: true }, { ...removed, id: 'factorys' }, { ...removed, id: 'sheet', category: 'MEASUREMENTS' }, { ...removed, id: 'other-line', lineId: 'x' }] })
    const files = cellFilesOf(row!, true)
    expect(liveFiles(files).map((entry) => entry.id)).toEqual(['here'])
    expect(removedFiles(files).map((entry) => [entry.id, entry.canChange])).toEqual([['gone', { remove: true }], ['factorys', { remove: false }]])
  })
})

describe('Attach (the order’s files)', () => {
  it('an Excel or CSV file goes up as sizes, any other file as it is', () => {
    expect(attachPartOf('sizes.XLSX')).toBe('SHEET')
    expect(attachPartOf('sizes.csv')).toBe('SHEET')
    expect(attachPartOf('mockup.pdf')).toBe('REFERENCE')
    const calls: [string, string[]][] = []
    attach([new File([], 'mockup.pdf'), new File([], 'sizes.csv'), new File([], 'logo.ai')], (part, files) => calls.push([part, files.map((file) => file.name)]))
    expect(calls).toEqual([
      ['REFERENCE', ['mockup.pdf', 'logo.ai']],
      ['SHEET', ['sizes.csv']],
    ])
  })
})

describe('the grid’s words', () => {
  it('the Customise window says the portal’s own truth about what it keeps (the lead’s d)', () => {
    const kept = (reader: 'office' | 'outside') => createTranslator('en', catalogueFor('en', 'lines-grid', reader))('columns.keptHere')
    expect(kept('outside')).toBe('Kept on this order. Your next order starts with these columns. The factory sees your names.')
    expect(kept('office')).toContain('The customer sees your names')
    expect(createTranslator('it', catalogueFor('it', 'lines-grid', 'outside'))('columns.keptHere')).toContain('vostr')
  })
  it('say the same keys in both languages, and the local refusals have theirs', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, catalogueFor(locale, 'lines-grid', 'outside'))
      for (const key of ['draft.pieces', 'draft.tooLong', 'draft.addressFromList', 'draft.number', 'draft.fromList', 'draft.price', 'draft.notSaved', 'draft.otherMaterial']) expect(t(key, { max: 9 }), `${locale} ${key}`).not.toContain('draft.')
    }
  })
})
