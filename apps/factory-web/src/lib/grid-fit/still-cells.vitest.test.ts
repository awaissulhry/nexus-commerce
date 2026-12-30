import { describe, expect, it } from 'vitest'
import type { ColDef } from '@nexus/ui/grid'
import { heldCells, stillCells } from './still-cells'

type Row = { readonly id: string }
/** A page as it is written: its cells are made at every drawing, and hold what the page knew then. */
const drawing = (busy: boolean): ColDef<Row>[] => {
  const Press = () => (busy ? 'Busy' : 'Draft a PO')
  const Name = () => 'name'
  return [{ colId: 'press', cellRenderer: Press }, { colId: 'name', cellRenderer: Name }, { colId: 'plain' }]
}
const says = (column: ColDef<Row> | undefined): unknown => (column!.cellRenderer as (params: unknown) => unknown)({})

describe('the cells of a table stay while the page draws itself again', () => {
  it('each column keeps one part, and it says what the newest drawing says', () => {
    const held = heldCells()
    const first = stillCells(drawing(false), held) as ColDef<Row>[]
    expect(says(first[0])).toBe('Draft a PO')
    const second = stillCells(drawing(true), held) as ColDef<Row>[]
    expect(second[0]!.cellRenderer).toBe(first[0]!.cellRenderer)
    expect(second[1]!.cellRenderer).toBe(first[1]!.cellRenderer)
    expect(says(second[0])).toBe('Busy')
    expect(says(second[1])).toBe('name')
    expect(second[2]).toEqual({ colId: 'plain' })
  })
  it('the grid draws a cell again only when its column differs: a part given anew is a difference, the same part is none', () => {
    const held = heldCells()
    const page = drawing(false)
    const first = stillCells(page, held) as ColDef<Row>[]
    expect(stillCells(page, held)).toEqual(first)
    expect((stillCells(page, held) as ColDef<Row>[])[0]!.context).toBe(first[0]!.context)
    const second = stillCells(drawing(false), held) as ColDef<Row>[]
    expect(second[0]!.context).not.toEqual(first[0]!.context)
    const own = stillCells<Row>([{ colId: 'own', context: { mine: 1 }, cellRenderer: () => 'x' }], held) as ColDef<Row>[]
    expect(own[0]!.context).toMatchObject({ mine: 1, still: { given: 0 } })
  })
  it('held twice (by the shared list, then by its grid), a part given anew is a difference still, with a context of its own too', () => {
    const list = heldCells()
    const grid = heldCells()
    const page = (word: string): ColDef<Row>[] => [{ colId: 'own', context: { mine: 1 }, cellRenderer: () => word }, { colId: 'none', cellRenderer: () => word }]
    const twice = (word: string) => stillCells(stillCells(page(word), list), grid) as ColDef<Row>[]
    const first = twice('Draft 0')
    const second = twice('Draft 1')
    for (const at of [0, 1]) {
      expect(second[at]!.cellRenderer).toBe(first[at]!.cellRenderer)
      expect(says(second[at])).toBe('Draft 1')
      expect(second[at]!.context).not.toEqual(first[at]!.context)
    }
    const same = page('x')
    expect(stillCells(stillCells(same, list), grid)).toEqual(stillCells(stillCells(same, list), grid))
  })
  it('two columns without a name of their own have a part each', () => {
    const made = (word: string) => () => word
    const [one, two] = stillCells<Row>([{ cellRenderer: made('1') }, { cellRenderer: made('2') }], heldCells()) as ColDef<Row>[]
    expect([says(one), says(two)]).toEqual(['1', '2'])
  })
  it('two columns never share a part, though their code is the same; other code is another part', () => {
    const made = (word: string) => () => word
    const [one, two] = stillCells<Row>([{ colId: 'one', cellRenderer: made('1') }, { colId: 'two', cellRenderer: made('2') }], heldCells()) as ColDef<Row>[]
    expect([says(one), says(two)]).toEqual(['1', '2'])
    const held = heldCells()
    const [before] = stillCells<Row>([{ colId: 'one', cellRenderer: () => 'a' }], held) as ColDef<Row>[]
    const [after] = stillCells<Row>([{ colId: 'one', cellRenderer: () => 'b' }], held) as ColDef<Row>[]
    expect(after!.cellRenderer).not.toBe(before!.cellRenderer)
  })
  it('groups of columns too; a part that React or the grid keeps itself is left alone', () => {
    const held = heldCells()
    const memoed = { $$typeof: Symbol.for('react.memo'), type: () => null }
    class Own {
      getGui() {}
    }
    const group = (word: string) => [{ headerName: 'G', children: [{ colId: 'in', cellRenderer: () => word }] }]
    const inside = (defs: unknown) => (defs as { children: ColDef<Row>[] }[])[0]!.children[0]!.cellRenderer
    expect(inside(stillCells(group('x'), held))).toBe(inside(stillCells(group('y'), held)))
    const [memo, own] = stillCells<Row>([{ colId: 'm', cellRenderer: memoed }, { colId: 'o', cellRenderer: Own }], held) as ColDef<Row>[]
    expect(memo!.cellRenderer).toBe(memoed)
    expect(own!.cellRenderer).toBe(Own)
  })
})
