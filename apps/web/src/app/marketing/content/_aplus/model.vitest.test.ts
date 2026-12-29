import { describe, expect, it } from 'vitest'
import { compareOf, copyFrom, countCells, docsThatFit, moved, paragraphOf, paragraphText, picturesOf, readAt, redo, startTrack, step, undo, withProduct, withRow, writeAt, type CellView, type DocLine, type Draft, type Field } from './model'

const cell = (state: CellView['state']): CellView => ({ id: state, state, at: null, revision: 0, words: [], note: null, seeUrl: null })
const line = (name: string, cells: Record<string, CellView>): DocLine => ({ id: name, name, brand: null, photo: null, premium: false, modules: 1, products: 1, productNames: '', asins: 1, cells })
const MARKETS = [{ code: 'IT' }, { code: 'DE' }, { code: 'FR' }]

describe('the list', () => {
  const docs = [line('Jacket', { IT: cell('live'), DE: cell('refused') }), line('Gloves', { DE: cell('sending') })]
  it('every chip counts cells, and together they are the whole table', () => { const n = countCells(docs, MARKETS); expect(n).toMatchObject({ live: 1, refused: 1, checking: 1, missing: 3 }); expect(Object.values(n).reduce((a, b) => a + b)).toBe(6) })
  it('a filter keeps the documents that have such a cell', () => { expect(docsThatFit(docs, MARKETS, 'refused', '').map(d => d.name)).toEqual(['Jacket']); expect(docsThatFit(docs, MARKETS, null, 'glo').map(d => d.name)).toEqual(['Gloves']) })
  it('a copy starts from a live country, never from itself', () => { expect(copyFrom(docs[0].cells, MARKETS)).toBe('IT'); expect(copyFrom(docs[0].cells, MARKETS, 'IT')).toBe('DE'); expect(copyFrom({}, MARKETS)).toBeNull() })
})

describe('places inside a module', () => {
  it('writes one place and leaves the first object as it was', () => { const a = { block: { headline: { value: 'A' } } }, b = writeAt(a, 'block.headline.value', 'B'); expect(a.block.headline.value).toBe('A'); expect(readAt(b, 'block.headline.value')).toBe('B') })
  it('makes what is missing on the way, and takes an item out', () => { expect(writeAt({}, 'block.list[0].value', 'x')).toEqual({ block: { list: [{ value: 'x' }] } }); expect(writeAt({ list: [1, 2, 3] }, 'list[1]', undefined)).toEqual({ list: [1, 3] }) })
  it('a paragraph is one text; a line nobody changed keeps its bold', () => { const old = { textList: [{ value: 'One', decoratorSet: ['b'] }, { value: 'Two' }] }; expect(paragraphText(old)).toBe('One\nTwo'); expect(paragraphOf('One\nTwo more', old)).toEqual({ textList: [{ value: 'One', decoratorSet: ['b'] }, { value: 'Two more' }] }) })
  it('finds every picture, also inside a wrapped list', () => {
    const image: Field = { name: 'image', kind: 'image', required: true }, fields: Field[] = [{ name: 'columns', kind: 'list', required: true, wrapper: 'imageColumn', of: { name: '', kind: 'object', required: true, fields: [image] } }]
    expect(picturesOf(fields, { columns: [{ imageColumn: { image: { assetId: 'a' } } }, { imageColumn: { image: { assetId: 'b' } } }] }).map(p => p.path)).toEqual(['columns[0].imageColumn.image', 'columns[1].imageColumn.image'])
  })
})

describe('the compare table', () => {
  const standard = { productColumns: [{ position: 1, title: 'A', metrics: [{ position: 1, value: 'yes' }] }, { position: 2, title: 'B', metrics: [{ position: 1, value: 'no' }] }], metricRowLabels: [{ position: 1, value: 'Dry' }] }
  it('one line more gives every product an empty cell', () => { const next = withRow('STANDARD_COMPARISON_TABLE', standard, null), t = compareOf('STANDARD_COMPARISON_TABLE', next)!; expect(t.rows).toHaveLength(2); expect(t.rows[1].cells.map(p => readAt(next, p))).toEqual(['', '']); expect(t.rows[0].cells.map(p => readAt(next, p))).toEqual(['yes', 'no']) })
  it('a line taken out goes from every product, and the others are counted again', () => { const two = withRow('STANDARD_COMPARISON_TABLE', standard, null), next = withRow('STANDARD_COMPARISON_TABLE', writeAt(two, 'productColumns[0].metrics[1].value', 'warm'), 0); expect(next.metricRowLabels).toEqual([{ position: 1, value: '' }]); expect(readAt(next, 'productColumns[0].metrics')).toEqual([{ position: 1, value: 'warm' }]) })
  it('a product taken out takes its cell out of every line of a large table', () => {
    const f = (value: string, position: number) => ({ comparisonField: { position, value } }), large = { comparisonProducts: [1, 2, 3].map(position => ({ comparisonProduct: { position } })), comparisonMetrics: [{ comparisonRow: { position: 1, comparisonFields: [f('a', 1), f('b', 2), f('c', 3)] } }] }
    const next = withProduct('PREMIUM_COMPARISON_CAROUSEL', large, 1, null); expect(readAt(next, 'comparisonMetrics[0].comparisonRow.comparisonFields')).toEqual([f('a', 1), f('c', 2)]); expect(readAt(next, 'comparisonProducts[1].comparisonProduct.position')).toBe(2)
  })
})

describe('undo', () => {
  const d = (name: string): Draft => ({ name, modules: [], asins: [] })
  it('letters of one text are one step; another place is another step', () => { let t = startTrack(d('a')); t = step(t, d('ab'), 'name', 100); t = step(t, d('abc'), 'name', 300); t = step(t, d('abc!'), 'x', 400); expect(undo(t).now.name).toBe('abc'); expect(undo(undo(t)).now.name).toBe('a'); expect(redo(undo(t)).now.name).toBe('abc!') })
  it('a new step throws the redo away', () => { let t = step(startTrack(d('a')), d('b'), null, 0); t = step(undo(t), d('c'), null, 9999); expect(t.next).toEqual([]); expect(redo(t)).toBe(t) })
})
it('moves one item', () => { expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']); expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']) })
