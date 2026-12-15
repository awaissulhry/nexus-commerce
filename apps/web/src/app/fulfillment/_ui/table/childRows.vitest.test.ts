import { describe, expect, it } from 'vitest'
import { childRowId, childRows, isChildNote, type ChildRowsInput } from './childRows'

interface Row { id: string; lines?: number }
const A: Row = { id: 'a', lines: 2 }
const B: Row = { id: 'b' }
const C: Row = { id: 'c', lines: 1 }
const KIDS: Record<string, Row[] | undefined> = { a: [{ id: 'a1' }, { id: 'a2' }] }
const run = (over: Partial<ChildRowsInput<Row>> = {}) => childRows<Row>({
  rows: [A, B, C], rowId: (r) => r.id, open: new Set(), hasChildren: (r) => !!r.lines, childrenOf: (r) => KIDS[r.id], ...over,
})
const ids = (list: readonly (Row | { id: string })[]) => list.map((r) => r.id)

describe('childRows', () => {
  it('closed: the rows as they came', () => {
    expect(run().list).toEqual([A, B, C])
    expect(run().parentOf.size).toBe(0)
  })
  it('open: the children stand right under their parent and know it', () => {
    const out = run({ open: new Set(['a']) })
    expect(ids(out.list)).toEqual(['a', 'a1', 'a2', 'b', 'c'])
    expect([...out.parentOf]).toEqual([['a1', 'a'], ['a2', 'a']])
  })
  it('not read yet: one reading note, left out of the data', () => {
    const out = run({ open: new Set(['c']) })
    expect(out.list[3]).toMatchObject({ kind: 'reading', parentId: 'c', reason: null })
    expect(ids(out.data)).toEqual(['a', 'b', 'c'])
  })
  it('failed: the reason; children already there win over a failed re-read', () => {
    const failed = () => 'The lines could not be read.'
    expect(run({ open: new Set(['c']), failed }).list[3]).toMatchObject({ kind: 'failed', reason: 'The lines could not be read.' })
    expect(run({ open: new Set(['a']), failed }).list.some(isChildNote)).toBe(false)
  })
  it('read and empty: the none note, also when an old failure is still set', () => {
    expect(run({ open: new Set(['c']), childrenOf: () => [], failed: () => 'x' }).list[3]).toMatchObject({ kind: 'none' })
  })
  it('a row without children never opens, whatever the open set says', () => {
    expect(run({ open: new Set(['b', 'gone']) }).list).toEqual([A, B, C])
  })
  it('the same record under another row has its own id', () => {
    expect(childRowId('a', 'b')).not.toBe('b')
  })
})
