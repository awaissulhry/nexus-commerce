import { describe, expect, it } from 'vitest'
import { GRID_LIMITS, GRID_ROW_CODES } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { lineLayoutSchema, rowsAnswerSchema, type GridRowInput, type RowVerdict } from '../../order-draft/schema'
import { lineRowsOfDraft, type ModelStyle } from '../../order-lines/model'
import { catalogueFor, createTranslator } from '../../i18n/messages'
import { describedLine, kindsRecord, mtmLine } from '../../../portal/customer/neworder/design-data'
import { attachPartOf } from '../../order-draft/view/files'
import { attach } from '../../order-draft/view/OrderTop'
import { START_LAYOUT, type GridLayout } from '../labels'
import type { CellInput, RowWrite } from '../model'
import { lineAddressOf, missingPartOf } from './DeliverWindow'
import { AS_ORDER, CELL_OF_CODE, cellOfVerdict, choicesWithMaterial, copyOfRow, draftGridLinesOf, inputOfWrite, layoutForDraft, layoutOfDraft, materialOptionsOf, MTM_VALUE, productFaceOfLine, TYPED_ADDRESS, writeDraftRows, type DraftGridLine, type RowInputContext } from './model'

const record = kindsRecord()
const request = record.request
const STYLES: ModelStyle[] = request.lines.map((line) => ({ id: line.style.id, code: line.style.code, name: line.style.name, ownLabel: true, productType: 'SUIT', sizes: line.offered }))
const linesOf = (over: Partial<typeof request> = {}) => {
  const now = { ...request, ...over }
  return draftGridLinesOf(now, lineRowsOfDraft(now, { styles: STYLES, kinds: [] }), STYLES)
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
  it('a line by person: a row per person, one piece each', () => {
    const line = mtmLine()
    const rows = linesOf({ lines: [], customLines: [line] })
    expect(rows.map((row) => row.person?.name ?? null)).toEqual(line.people.length > 0 ? line.people.map((person) => person.name) : [null])
    for (const row of rows) if (row.person) expect(row.pieces).toBe(1)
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
    expect(rowOf(inputOfWrite(write({ size: pick(MTM_VALUE, 'Made to measure') }), null, context()))).toEqual({ key: 'r-1', madeToMeasure: true, size: null, pieces: null })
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
      { key: 'r-bad', ok: false, cell: 'pieces', words: 'Scrivete quanti pezzi.' },
      { key: 'r-local', ok: false, cell: 'pieces', words: 'draft.pieces' },
      { key: 'r-z', ok: true },
    ])
  })
  it('the whole call failed: no row is saved, no cell is wrong', async () => {
    expect(await writeDraftRows([write({ note: words('x') })], seam(async () => null))).toEqual([{ key: 'r-1', ok: false, cell: null, words: 'draft.notSaved' }])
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
  it('say the same keys in both languages, and the local refusals have theirs', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, catalogueFor(locale, 'lines-grid', 'outside'))
      for (const key of ['draft.pieces', 'draft.tooLong', 'draft.addressFromList', 'draft.number', 'draft.fromList', 'draft.price', 'draft.notSaved', 'draft.otherMaterial']) expect(t(key, { max: 9 }), `${locale} ${key}`).not.toContain('draft.')
    }
  })
})
