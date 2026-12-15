import { describe, expect, it } from 'vitest'
import { childrenOfFamily, familyRows, inFamilyOrder, type FamilyRead } from './families'
import { applyTicks, keepTicks, tickedRows, type TickNode } from './treeTicks'

// Supplier A has lines a1, a2 (and a3, already on a draft: no box); B is closed with line b1; C has nothing to order.
const NODES: TickNode[] = [
  { id: 'A', leaves: ['a1', 'a2'] }, { id: 'a1', leaves: ['a1'] }, { id: 'a2', leaves: ['a2'] }, { id: 'a3', leaves: [] },
  { id: 'B', leaves: ['b1'] }, { id: 'C', leaves: [] },
]
const none = new Set<string>()
const ids = (s: ReadonlySet<string>) => [...s].sort()

describe('ticks of parents and children', () => {
  it('parent only: its children, open or closed, and never one without a box', () => {
    expect(ids(applyTicks(none, NODES, ['A']))).toEqual(['a1', 'a2'])
    expect(ids(applyTicks(none, NODES, ['B']))).toEqual(['b1'])
    expect(tickedRows(new Set(['a1', 'a2']), NODES)).toEqual(['A', 'a1', 'a2'])
  })
  it('child only: that child; the parent\'s box stays off', () => {
    const t = applyTicks(none, NODES, ['a1'])
    expect(ids(t)).toEqual(['a1'])
    expect(tickedRows(t, NODES)).toEqual(['a1'])
  })
  it('both: each product once', () => {
    expect(ids(applyTicks(none, NODES, ['A', 'a1', 'a2']))).toEqual(['a1', 'a2'])
  })
  it('a child unticked under a ticked parent is out, and the parent\'s box goes off', () => {
    const all = new Set(['a1', 'a2'])
    const t = applyTicks(all, NODES, ['A', 'a2'])
    expect(ids(t)).toEqual(['a2'])
    expect(tickedRows(t, NODES)).toEqual(['a2'])
  })
  it('parent unticked: all its children off; the last child ticked turns the parent on', () => {
    expect(ids(applyTicks(new Set(['a1', 'a2', 'b1']), NODES, ['a1', 'a2', 'B']))).toEqual(['b1'])
    expect(tickedRows(applyTicks(new Set(['a1']), NODES, ['a1', 'a2']), NODES)).toContain('A')
  })
  it('ticks that are not drawn now (another page) stay; a row without a box is never on', () => {
    expect(ids(applyTicks(new Set(['z9']), NODES, ['a1']))).toEqual(['a1', 'z9'])
    expect(tickedRows(none, NODES)).toEqual([])
    expect(ids(applyTicks(none, NODES, ['C', 'a3']))).toEqual([])
  })
  it('a line that left the list loses its tick; the same set comes back when nothing changed', () => {
    const t = new Set(['a1', 'a2'])
    expect(ids(keepTicks(t, new Set(['a2'])))).toEqual(['a2'])
    expect(keepTicks(t, new Set(['a1', 'a2', 'x']))).toBe(t)
  })
})

interface R { id: string; p: string | null }
const READ: FamilyRead<R> = { idOf: r => r.id, headOf: r => (r.p ? { id: r.p, sku: r.p, name: r.p, thumbnailUrl: `${r.p}.jpg` } : null) }
const ROWS: R[] = [{ id: 'g-s', p: 'G' }, { id: 'solo', p: null }, { id: 'h-1', p: 'H' }, { id: 'g-m', p: 'G' }]

describe('sizes under their product', () => {
  it('two sizes make a family where the first one stands; one size stays a plain row with the parent\'s photo at hand', () => {
    const rows = familyRows(ROWS, READ)
    expect(rows.map(r => r.id)).toEqual(['family:G', 'solo', 'h-1'])
    expect(childrenOfFamily(rows[0]!, READ).map(r => r.id)).toEqual(['g-s', 'g-m'])
    expect(childrenOfFamily(rows[0]!, READ).every(r => r.kind === 'sku' && r.child)).toBe(true)
    expect(rows[2]).toMatchObject({ kind: 'sku', parentPhoto: 'H.jpg', child: false })
    expect(childrenOfFamily(rows[1]!, READ)).toEqual([])
  })
  it('the flat order keeps a family in one piece', () => {
    expect(inFamilyOrder(ROWS, READ).map(r => r.id)).toEqual(['g-s', 'g-m', 'solo', 'h-1'])
  })
})
