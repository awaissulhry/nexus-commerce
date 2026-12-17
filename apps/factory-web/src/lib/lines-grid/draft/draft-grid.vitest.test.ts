import { describe, expect, it } from 'vitest'
import type { CustomLineFields, DraftRecord } from '../../order-draft/schema'
import type { LineRow } from '../../order-lines/model'
import { planOfWrite, writeDraftRows, type DraftGridDoor, type DraftGridLine } from './model'

const row = (over: Partial<LineRow['material']> = {}): LineRow => ({ id: 'x', seq: 1, model: { kind: null, value: '', words: null, styleId: null, garmentType: null, fixed: false }, material: { how: 'NONE', words: null, value: '', options: [], topic: null, ...over }, sizes: { mode: 'NONE', run: null, people: 0 }, pieces: { count: null, typed: true }, own: {}, ownVersions: { c1: 3 } })
const custom = (over: Partial<DraftGridLine> = {}): DraftGridLine => ({ id: 'L1', seq: 1, catalogue: false, row: row(), product: null, words: 'Cardboard tags', kind: null, colourText: null, sizes: [], offered: [], pieces: 500, byPerson: false, sizing: null, choices: [], files: [], picture: null, ...over })
const catalogue = (over: Partial<DraftGridLine> = {}): DraftGridLine => ({ ...custom(), id: 'C1', catalogue: true, product: { id: 'S27', name: 'Race suit No. 27', code: 'SR-27', own: true }, words: null, sizes: [{ size: '50', quantity: 2 }], offered: ['48', '50', '52'], pieces: 2, ...over })
const noDoor = {}

describe('one row’s write as the draft’s fields (the seam’s inside today)', () => {
  it('a product in the customer’s words, a size of their own and its pieces: ONE write', () => {
    const plan = planOfWrite({ key: 'new:1', lineId: null, cells: { product: { kind: 'words', text: 'Cardboard tags 5 × 9 cm' }, size: { kind: 'words', text: '5 × 9 cm' }, pieces: { kind: 'number', value: 500 } } }, null, noDoor, [])
    expect(plan.refusal).toBeNull()
    expect(plan.fields).toEqual({ description: 'Cardboard tags 5 × 9 cm', styleId: null, colourwayId: null, garmentType: null, byPerson: false, quantity: 500, sizes: [{ size: '5 × 9 cm', quantity: 500 }] })
  })
  it('a pick of the list names the product; a catalogue line keeps its product', () => {
    expect(planOfWrite({ key: 'L1', lineId: 'L1', cells: { product: { kind: 'pick', value: 'S27', label: 'Race suit No. 27' } } }, custom(), noDoor, []).fields).toEqual({ styleId: 'S27', garmentType: null })
    expect(planOfWrite({ key: 'C1', lineId: 'C1', cells: { product: { kind: 'pick', value: 'S3', label: 'x' } } }, catalogue(), noDoor, []).fields).toBeNull()
  })
  it('a catalogue line: one size of its own list with its pieces; a size it has not is refused in words', () => {
    expect(planOfWrite({ key: 'C1', lineId: 'C1', cells: { pieces: { kind: 'number', value: 4 } } }, catalogue(), noDoor, []).fields).toEqual({ sizes: [{ size: '50', quantity: 4 }] })
    expect(planOfWrite({ key: 'C1', lineId: 'C1', cells: { size: { kind: 'words', text: '54 long' } } }, catalogue(), noDoor, []).refusal).toEqual({ key: 'draft.notOffered', params: { size: '54 long', sizes: '48 · 50 · 52' } })
  })
  it('several sizes on one line stay in the sizes window; pieces must be a whole number', () => {
    expect(planOfWrite({ key: 'C1', lineId: 'C1', cells: { pieces: { kind: 'number', value: 3 } } }, catalogue({ sizes: [{ size: '48', quantity: 1 }, { size: '50', quantity: 1 }] }), noDoor, []).refusal?.key).toBe('draft.severalSizes')
    expect(planOfWrite({ key: 'L1', lineId: 'L1', cells: { pieces: { kind: 'number', value: 2.5 } } }, custom(), noDoor, []).refusal?.key).toBe('draft.pieces')
  })
  it('Made to measure in the Size list sets the line’s sizing', () => {
    expect(planOfWrite({ key: 'L1', lineId: 'L1', cells: { size: { kind: 'pick', value: 'MTM', label: 'Made to measure' } } }, custom(), noDoor, []).fields).toEqual({ sizing: 'MADE_TO_MEASURE' })
  })
  it('a Material option picked in the list: the line’s options with that one picked', () => {
    const line = custom({ row: row({ how: 'CHOICE', topic: 'Leather', options: [{ value: 'Kangaroo', words: 'Kangaroo' }] }), choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }, { topic: 'Lining', options: ['Mesh'], picked: 'Mesh' }] })
    expect(planOfWrite({ key: 'L1', lineId: 'L1', cells: { colour: { kind: 'pick', value: 'Kangaroo', label: 'Kangaroo' } } }, line, noDoor, []).fields).toEqual({ choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: 'Kangaroo' }, { topic: 'Lining', options: ['Mesh'], picked: 'Mesh' }] })
  })
})

describe('writeDraftRows — THE seam: rows in order, one result per row', () => {
  const record = (ids: string[]): DraftRecord => ({ request: { customLines: ids.map((id, index) => ({ id, seq: index + 1 })) } }) as unknown as DraftRecord
  it('a new row makes its line first, then its own value and price follow on the new line; a refused row never stops the next', async () => {
    const calls: string[] = []
    let made = ['L1']
    const door: DraftGridDoor = {
      writeRow: async (rowId: string | null, fields: CustomLineFields) => {
        calls.push(`write ${rowId ?? 'new'} ${JSON.stringify(fields)}`)
        if (rowId === 'BAD') return null
        if (rowId === null) made = [...made, `L${made.length + 1}`]
        return record(made)
      },
      onOwnValue: (rowId, columnId, value, version) => calls.push(`own ${rowId} ${columnId} ${String(value)} v${String(version)}`),
      onPrice: (rowId, text) => calls.push(`price ${rowId} ${text}`),
    }
    const lines = [custom(), custom({ id: 'BAD' })]
    const results = await writeDraftRows(
      [
        { key: 'new:1', lineId: null, cells: { product: { kind: 'words', text: 'Team T-shirt' }, 'own:c1': { kind: 'words', text: 'Rossi' }, 'price:brand': { kind: 'number', value: 12.5 } } },
        { key: 'BAD', lineId: 'BAD', cells: { pieces: { kind: 'number', value: 3 } } },
        { key: 'L1', lineId: 'L1', cells: { 'own:c1': { kind: 'words', text: 'Bianchi' } } },
      ],
      { lines, customIds: () => new Set(['L1']), door, own: [{ id: 'c1', name: 'Rider', kind: 'TEXT', choices: [], closed: false, version: 0 }], words: (key) => key },
    )
    expect(results).toEqual([
      { key: 'new:1', ok: true, lineId: 'L2' },
      { key: 'BAD', ok: false, words: 'draft.notSaved' },
      { key: 'L1', ok: true, lineId: 'L1' },
    ])
    expect(calls).toEqual(['write new {"description":"Team T-shirt","styleId":null,"colourwayId":null,"garmentType":null}', 'own L2 c1 Rossi vnull', 'price L2 12.5', 'write BAD {"byPerson":false,"quantity":3,"sizes":[]}', 'own L1 c1 Bianchi v3'])
  })
})
