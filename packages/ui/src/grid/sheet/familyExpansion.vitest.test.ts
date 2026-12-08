import { describe, expect, it, vi } from 'vitest'
import { familyExpansionItems, familyRootCount } from './familyExpansion'

type Row = { id: string; parentId: string | null }
const path = (row: Row) => (row.parentId ? [row.parentId, row.id] : [row.id])
const rows: Row[] = [
  { id: 'p1', parentId: null }, { id: 'p1-s', parentId: 'p1' }, { id: 'p1-m', parentId: 'p1' },
  { id: 'p2', parentId: null }, { id: 'p2-l', parentId: 'p2' },
]

describe('families on screen', () => {
  it('counts the root rows the sheet holds', () => {
    expect(familyRootCount(rows, path)).toBe(2)
    expect(familyRootCount(rows.slice(0, 3), path)).toBe(1)
  })
  it('counts nothing without rows or a tree path', () => {
    expect(familyRootCount(null, path)).toBe(0)
    expect(familyRootCount(rows, undefined)).toBe(0)
  })
})

describe('Open all families · Close all families', () => {
  const families = (count: number) => ({ count, onOpenAll: vi.fn(), onCloseAll: vi.fn() })
  it('are offered only while more than one family is on screen (so the studio never shows them)', () => {
    expect(familyExpansionItems(undefined, null)).toEqual([])
    expect(familyExpansionItems(families(1), null)).toEqual([])
    expect(familyExpansionItems(families(2), null).map(item => item.label)).toEqual(['Open all families', 'Close all families'])
  })
  it('run the host\'s open and close', () => {
    const f = families(3)
    const [open, close] = familyExpansionItems(f, null)
    open.onSelect?.(); close.onSelect?.()
    expect(f.onOpenAll).toHaveBeenCalledTimes(1)
    expect(f.onCloseAll).toHaveBeenCalledTimes(1)
  })
  it('say why they wait while the sheet cannot be used', () => {
    const items = familyExpansionItems(families(3), 'The sheet is still loading')
    expect(items.every(item => item.disabled && item.description === 'The sheet is still loading')).toBe(true)
  })
})
